// Explicitly opt in to one temporary room. Always delete that specific room.
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const url = process.env.VITE_SUPABASE_URL
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
const file = readFileSync('.private/admin.txt', 'utf8')
assert.ok(file.includes('· ' + new URL(url).hostname.split('.')[0]))
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
const guest = createClient(url, key, options),
  admin = createClient(url, key, options)
const { error } = await admin.auth.signInWithPassword({
  email: 'admin@live-qa.example.com',
  password: file.match(/비밀번호  (\S+)/)[1],
})
if (error) throw Error(error.message)
const count = process.argv.includes('--audience') ? 300 : 2
const tokens = Array.from({ length: count }, () => randomBytes(32).toString('hex'))
async function call(client, name, params = {}) {
  const { data, error, status } = await client.rpc(name, params).abortSignal(AbortSignal.timeout(15000))
  if (error) throw Error(name + ' ' + status + ' ' + error.message)
  return data
}
const title = '연동 확인 · ' + randomBytes(4).toString('hex')
const { code } = await call(admin, 'qa_manage', { p_action: 'create', p_data: { title, moderated: true } })
let channel, instance
const adminSync = () => call(admin, 'qa_sync', { p_code: code, p_mode: 'admin' })
const stage = () => call(guest, 'qa_sync', { p_code: code, p_mode: 'stage' })
const read = (token, after = 0) =>
  call(guest, 'qa_sync', { p_code: code, p_token: token, p_after: after, p_instance: instance })
const manage = (p_action, data = {}) =>
  call(admin, 'qa_manage', { p_action, p_code: code, p_data: { ...data, instance } })
const write = (p_token, p_action, p_data) =>
  call(guest, 'qa_write', { p_code: code, p_instance: instance, p_token, p_action, p_data })
let received = 0
async function wave(name, fn) {
  const samples = []
  const results = await Promise.allSettled(
    tokens.map(async (t, i) => {
      await delay(i * (count === 2 ? 10 : Math.ceil(5100 / count)))
      const start = performance.now()
      const r = await fn(t, i)
      samples.push(performance.now() - start)
      return r
    }),
  )
  samples.sort((a, b) => a - b)
  console.log(
    name,
    samples.length + '/' + count,
    'p95',
    Math.round(samples[Math.floor(samples.length * 0.95)]),
    'ms',
  )
  const failure = results.find((r) => r.status === 'rejected')
  if (failure) throw failure.reason
  return results.map((r) => r.value)
}
try {
  const first = await adminSync()
  instance = first.room.instance
  assert.equal(first.room.title, title)
  const forbidden = await guest.rpc('qa_rooms')
  assert.ok(forbidden.error)
  channel = guest.channel('qa-' + instance).on('broadcast', { event: 'refresh' }, () => received++)
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 5500)
    channel.subscribe((s, e) => {
      console.log('channel', s, e?.message?.slice(0, 120) ?? '')
      if (s === 'SUBSCRIBED') {
        clearTimeout(timer)
        resolve()
      }
    })
  })
  const initial = await wave('join', (t) => read(t))
  assert.equal((await adminSync()).visitors, count)
  const { id } = await write(tokens[0], 'ask', { body: '승인 및 화면 전환 확인' })
  assert.equal((await read(tokens[1])).questions.length, 0)
  assert.equal((await read(tokens[0])).questions[0].state, 'pending')
  await manage('publish', { id })
  await write(tokens[1], 'vote', { id, value: true })
  await write(tokens[1], 'vote', { id, value: true })
  await manage('show', { id })
  const check = await stage()
  assert.equal(check.questions[0].votes, 1)
  assert.equal(check.room.selected, id)
  await manage('answer', { id, value: true })
  await manage('intake', { value: false })
  const all = await wave('sync', (t, i) => read(t, initial[i].rev))
  assert.ok(all.every((r) => !r.room.opened && r.questions[0].answered && r.questions[0].votes === 1))
  await assert.rejects(write(tokens[1], 'ask', { body: '마감' }), /CLOSED/)
  await manage('intake', { value: true })
  await manage('hide', { id })
  assert.equal((await stage()).questions.length, 0)
  await manage('delete', { id })
  assert.equal((await adminSync()).questions.length, 0)
  if (!received) await delay(1800)
  console.log('moderation, vote, stage, intake, delete ok. Realtime refresh:', received)
  assert.ok(received > 0, 'Realtime signal missing')
} finally {
  if (channel) await guest.removeChannel(channel)
  if (!instance) instance = (await adminSync()).room.instance
  await manage('delete_room', { confirm: code })
  const list = await call(admin, 'qa_rooms')
  assert.ok(!list.find((r) => r.code === code))
  console.log('Temporary room removed')
  await admin.auth.signOut({ scope: 'local' })
}
