import EmbeddedPostgres from 'embedded-postgres'
import pg from 'pg'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile, readdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'

export const token = () => randomBytes(32).toString('hex')
export const admin = randomUUID()
export const outsider = randomUUID()

export async function database() {
  const server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  const password = token()
  const dir = await mkdtemp(join(tmpdir(), 'qa-'))
  const cluster = new EmbeddedPostgres({
    databaseDir: dir,
    port,
    user: 'postgres',
    password,
    persistent: false,
    authMethod: 'scram-sha-256',
    postgresFlags: ['-h', '127.0.0.1', '-k', dir],
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
    onLog: () => {},
  })
  await cluster.initialise()
  await cluster.start()
  const pool = new pg.Pool({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    password,
    database: 'postgres',
    max: 16,
  })
  const stop = async () => {
    await pool.end()
    await cluster.stop()
  }
  try {
    await pool.query(`
      create role anon; create role authenticated;
      create schema auth; create table auth.users(id uuid primary key);
      insert into auth.users values ('${admin}'), ('${outsider}');
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      create schema realtime;
      create table realtime.signals(payload jsonb,event text,topic text,private boolean);
      create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$
        insert into realtime.signals values($1,$2,$3,$4)
      $$;
    `)
    const migrations = new URL('../supabase/migrations/', import.meta.url)
    for (const file of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) {
      await pool.query(await readFile(new URL(file, migrations), 'utf8'))
    }
    await pool.query('insert into liveqa.admins values($1)', [admin])
  } catch (e) {
    await stop()
    throw e
  }
  async function rpc(name, args = [], user = null) {
    if (!/^qa_(rooms|manage|write|sync)$/.test(name)) throw Error('unknown RPC')
    const client = await pool.connect()
    try {
      await client.query('begin')
      await client.query(user ? 'set local role authenticated' : 'set local role anon')
      if (user) await client.query("select set_config('request.jwt.claim.sub',$1,true)", [user])
      const params = args.map((_, i) => '$' + (i + 1)).join(',')
      const result = await client.query(`select public.${name}(${params}) as result`, args)
      await client.query('commit')
      return result.rows[0].result
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  }
  const manage = (action, code = null, values = {}) => rpc('qa_manage', [action, code, values], admin)
  const sync = (code, key, after = 0, instance = null) =>
    rpc('qa_sync', [code, 'audience', key, after, instance])
  const stats = (code) => rpc('qa_sync', [code, 'admin'], admin)
  return { stop, pool, rpc, manage, sync, stats }
}
