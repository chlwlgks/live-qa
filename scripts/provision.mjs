// Run once after applying the schema to a new, dedicated Supabase project.
// Only the publishable key goes to Vite. Never print or store the server key.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import assert from 'node:assert/strict'

const ref = process.argv[2]
assert.match(ref || '', /^[a-z]{20}$/, 'pnpm provision <project-ref>')
const cli = (...args) =>
  execFileSync(process.env.SUPABASE_BIN || 'supabase', [...args, '-o', 'json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
const project = JSON.parse(cli('projects', 'list')).find((p) => p.id === ref)
assert.ok(
  project?.name === 'live-qa' && project.status === 'ACTIVE_HEALTHY',
  'Expected a healthy live-qa project',
)
const keys = JSON.parse(cli('projects', 'api-keys', '--project-ref', ref, '--reveal'))
const publishable = keys.find((k) => k.type === 'publishable')?.api_key
const secret = keys.find((k) => k.type === 'secret')?.api_key
assert.ok(
  publishable?.startsWith('sb_publishable_') && secret?.startsWith('sb_secret_'),
  'Missing project keys',
)
const url = `https://${ref}.supabase.co`
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
const db = createClient(url, secret, options)
const email = 'admin@live-qa.example.com'
const file = '.private/admin.txt'
mkdirSync('.private', { recursive: true, mode: 0o700 })
if (!existsSync(file)) {
  const pass = randomBytes(18).toString('base64url') + '!a7'
  writeFileSync(
    file,
    `실시간 Q&A 관리자 · ${ref}\n비밀번호  ${pass}\n\n관리자 화면에서 이 비밀번호로 로그인한 후 변경해 주세요.\n초기 비밀번호는 변경 후 사용할 수 없습니다. 이 파일을 공유하거나 Git에 올리지 마세요.\n`,
    { mode: 0o600, flag: 'wx' },
  )
}
const info = readFileSync(file, 'utf8')
assert.ok(info.includes('· ' + ref), 'Credential file belongs to a different project')
const password = info.match(/비밀번호  (\S+)/)[1]
let {
  data: { user },
  error,
} = await db.auth.admin.createUser({ email, password, email_confirm: true })
const check = createClient(url, publishable, options)
if (error && !['email_exists', 'user_already_exists'].includes(error.code)) throw Error(error.message)
const result = await check.auth.signInWithPassword({ email, password })
if (result.error) throw Error(result.error.message)
const id = result.data.user.id
assert.match(id, /^[a-f0-9-]{36}$/)
assert.ok(!user || user.id === id)
cli(
  'db',
  'query',
  '--linked',
  '--project-ref',
  ref,
  `insert into liveqa.admins(user_id) values ('${id}') on conflict do nothing`,
)
const rooms = await check.rpc('qa_rooms')
if (rooms.error) throw Error(rooms.error.message)
await check.auth.signOut({ scope: 'local' })
const env = `VITE_SUPABASE_URL=${url}\nVITE_SUPABASE_PUBLISHABLE_KEY=${publishable}\n`
if (existsSync('.env.local'))
  assert.equal(readFileSync('.env.local', 'utf8'), env, 'Different environment file')
else writeFileSync('.env.local', env, { mode: 0o600, flag: 'wx' })
console.log('Admin verified. Public settings saved in .env.local. Initial password in .private/admin.txt.')
