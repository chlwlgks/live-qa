// Local PostgreSQL only. Do not point this burst test at a hosted service.
import assert from 'node:assert/strict'
import { database, token } from './db.mjs'
const db = await database()
const clients = Array.from({ length: 300 }, token)
async function batch(label, fn) {
  const start = performance.now()
  const samples = []
  const results = await Promise.all(
    clients.map(async (t, i) => {
      const value = await fn(t, i)
      samples.push(performance.now() - start)
      return value
    }),
  )
  samples.sort((a, b) => a - b)
  console.log(
    `${label}: ${results.length} ok, p95 ${Math.ceil(samples[284])} ms, last ${Math.ceil(samples.at(-1))} ms`,
  )
  return results
}
try {
  const { code } = await db.manage('create', null, { title: 'local load' })
  const joins = await batch('join', (key) => db.sync(code, key))
  const { room } = joins[0]
  const post = (key, action, data) => db.rpc('qa_write', [code, room.instance, key, action, data])
  const qs = await batch('ask', (key, i) => post(key, 'ask', { body: `익명 질문 ${i}` }))
  assert.equal(new Set(qs.map((q) => q.id)).size, 300)
  await batch('vote', (key) => post(key, 'vote', { id: qs[0].id, value: true }))
  const stats = await db.stats(code)
  assert.equal(stats.visitors, 300)
  assert.equal(stats.authors, 300)
  assert.equal(stats.voters, 300)
  assert.equal(stats.questions.find((q) => q.id === qs[0].id).votes, 300)
  const reads = await batch('poll', (key) => db.sync(code, key, stats.rev, room.instance))
  assert.ok(reads.every((x) => JSON.stringify(x) === '{}'))
  await db.manage('intake', code, { instance: room.instance, value: false })
  const closed = await batch('status', (key) => db.sync(code, key, stats.rev, room.instance))
  assert.ok(closed.every((x) => !x.room.opened && x.questions.length === 0))
} finally {
  await db.stop()
}
