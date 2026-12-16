import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { admin, outsider, database, token } from './db.mjs'

let db
before(async () => {
  db = await database()
})
after(async () => {
  await db?.stop()
})

async function create(options = {}) {
  const { code } = await db.manage('create', null, { title: '테스트', ...options })
  assert.match(code, /^\d{6}$/)
  const { room } = await db.stats(code)
  const { instance } = room
  const manage = (action, data = {}) => db.manage(action, code, { instance, ...data })
  const write = (key, action, data) => db.rpc('qa_write', [code, instance, key, action, data])
  const sync = (key, after = 0) => db.sync(code, key, after, instance)
  const stage = () => db.rpc('qa_sync', [code, 'stage'])
  return { room, code, manage, write, sync, stage }
}

test('비로그인·일반 로그인 모두 관리 차단, 테이블 직접 조회 및 변경 차단', async () => {
  for (const role of [null, outsider]) {
    await assert.rejects(db.rpc('qa_rooms', [], role), /permission denied|ADMIN_REQUIRED/)
    await assert.rejects(
      db.rpc('qa_manage', ['create', null, { title: 'x' }], role),
      /permission denied|ADMIN_REQUIRED/,
    )
    await assert.rejects(db.rpc('qa_sync', ['000000', 'admin'], role), /ADMIN_REQUIRED/)
  }
  const q = await db.pool.query(
    "select has_schema_privilege('anon','liveqa','usage') as a,has_schema_privilege('authenticated','liveqa','usage') as b",
  )
  assert.deepEqual(q.rows[0], { a: false, b: false })
  await assert.rejects(db.manage('create', null, { title: '  ' }), /INVALID_ROOM/)
  assert.deepEqual(await db.rpc('qa_rooms', [], admin), [])
})

test('승인 전 비공개, 관리자·공개·발표 범위 구분, 숨김·복구·답변·영구 삭제', async () => {
  const { code, manage, write, sync, stage } = await create({ moderated: true })
  const a = token(),
    b = token()
  await sync(a)
  const start = await sync(b)
  const { id } = await write(a, 'ask', { body: '승인 전 노출 금지' })
  const waiting = await sync(a)
  assert.equal(waiting.questions[0].state, 'pending')
  assert.equal((await sync(b)).questions.length, 0)
  assert.equal((await stage()).questions.length, 0)
  await assert.rejects(manage('show', { id }), /BAD_REQUEST/)
  await assert.rejects(write(b, 'vote', { id, value: true }), /QUESTION_NOT_FOUND/)
  const view = await db.stats(code)
  assert.equal(view.visitors, 2)
  assert.equal(view.authors, 1)
  assert.equal(view.questions.length, 1)
  assert.doesNotMatch(JSON.stringify(view), new RegExp(a + '|actor|fingerprint|token'))
  await manage('publish', { id })
  const delta = await sync(b, start.rev)
  assert.equal(delta.full, false)
  assert.equal(delta.questions[0].mine, false)
  assert.deepEqual(await sync(b, delta.rev), {})
  await manage('show', { id })
  await manage('answer', { id, value: true })
  assert.equal((await stage()).room.listMode, true)
  assert.deepEqual((await stage()).questions, [])
  await manage('hide', { id })
  assert.equal((await stage()).room.selected, null)
  assert.equal((await sync(a)).questions.length, 0)
  assert.equal((await sync(b, delta.rev)).full, true)
  await manage('publish', { id })
  await manage('answer', { id, value: false })
  assert.equal((await sync(a)).questions[0].answered, false)
  await manage('delete', { id })
  assert.equal((await db.stats(code)).questions.length, 0)
  const events = await db.pool.query('select * from realtime.signals')
  assert.ok(events.rowCount > 0)
  assert.ok(events.rows.every((e) => e.event === 'refresh' && JSON.stringify(e.payload) === '{}'))
})

test('질문 길이·도배·공감 중복·취소·접수 상태·질문방별 설정', async () => {
  const { code, room, sync, write, manage } = await create()
  const a = token(),
    b = token()
  await assert.rejects(sync('abc'), /INVALID_DEVICE/)
  await sync(a)
  await sync(b)
  for (const body of ['  ', '\n\t', '가'.repeat(301), null, {}])
    await assert.rejects(write(a, 'ask', { body }), /INVALID_QUESTION/)
  const { id } = await write(a, 'ask', { body: '<b>안녕</b>' })
  await assert.rejects(write(a, 'ask', { body: '<b>안녕</b>' }), /DUPLICATE/)
  const vote = (value) => write(b, 'vote', { id, value })
  await Promise.all([vote(true), vote(true), vote(true)])
  assert.equal((await sync(a)).questions[0].votes, 1)
  assert.equal((await sync(b)).questions[0].voted, true)
  await manage('edit', { ...room, title: '변경', voting: false })
  assert.equal((await sync(a)).questions[0].votes, 0)
  await assert.rejects(vote(false), /VOTING_OFF/)
  await manage('edit', room)
  await manage('intake', { value: false })
  await assert.rejects(write(b, 'ask', { body: '질문' }), /CLOSED/)
  await assert.rejects(vote(false), /CLOSED/)
  await manage('intake', { value: true })
  await db.pool.query('update liveqa.visitors set voted=null where room=$1', [code])
  await vote(false)
  assert.equal((await sync(a)).questions[0].votes, 0)
  await write(b, 'ask', { body: '질문' })
  assert.equal((await db.stats(code)).authors, 2)
})

test('방 간 접근 차단 및 삭제 확인, 연결 데이터 정리', async () => {
  const first = await create(),
    other = await create()
  const a = token()
  await first.sync(a)
  await other.sync(a)
  const { id } = await first.write(a, 'ask', { body: '다른 방에 보이면 안 됨' })
  await first.write(a, 'vote', { id, value: true })
  await assert.rejects(other.manage('show', { id }), /QUESTION_NOT_FOUND/)
  await assert.rejects(other.write(a, 'vote', { id, value: true }), /QUESTION_NOT_FOUND/)
  await assert.rejects(first.manage('delete_room', { confirm: '틀림' }), /BAD_REQUEST/)
  await first.manage('delete_room', { confirm: first.code })
  await assert.rejects(first.sync(a), /ROOM_NOT_FOUND/)
  assert.equal((await other.sync(a)).questions.length, 0)
  assert.equal((await db.pool.query('select from liveqa.votes where question=$1', [id])).rowCount, 0)
  assert.equal((await db.pool.query('select from liveqa.visitors where room=$1', [first.code])).rowCount, 0)
})

test('기존 안내 문구는 공개하지 않고 생성·수정 시 전달된 문구는 무시한다', async () => {
  const { code, room, manage, sync, stage } = await create({ note: '입력' })
  assert.equal('note' in room, false)
  const stored = async () => (await db.pool.query('select note from liveqa.rooms where code=$1', [code])).rows[0].note
  assert.equal(await stored(), '')
  await db.pool.query("update liveqa.rooms set note='기존' where code=$1", [code])
  await manage('edit', { title: '수정', moderated: false, voting: true, note: '변경' })
  assert.equal(await stored(), '기존')
  for (const view of [await sync(token()), await stage(), await db.stats(code)]) {
    assert.equal(view.room.title, '수정')
    assert.equal('note' in view.room, false)
  }
})

test('발표 목록은 공개 미답변만 표시하고 개별 답변 후 목록으로 복귀', async () => {
  const { manage, write, sync, stage } = await create({ moderated: true })
  const ids = []
  for (let i = 0; i < 9; i++) {
    const key = token()
    await sync(key)
    const { id } = await write(key, 'ask', { body: '질문 ' + i })
    ids.push(id)
    if (i !== 8) await manage('publish', { id })
  }
  await manage('hide', { id: ids[7] })
  await manage('answer', { id: ids[6], value: true })
  assert.deepEqual((await stage()).questions, [])
  const settings = { mode: 'list', page: 1, sort: 'latest', auto: true }
  await assert.rejects(manage('screen', { ...settings, page: -1 }), /BAD_REQUEST/)
  await manage('screen', settings)
  const list = await stage()
  assert.deepEqual(list.questions.map((q) => q.id), ids.slice(0, 6).reverse())
  assert.equal(list.room.listPage, 1)
  assert.equal(list.room.listSort, 'latest')
  assert.ok(list.room.rotateFrom)
  await manage('show', { id: ids[0] })
  assert.deepEqual((await stage()).questions.map((q) => q.id), [ids[0]])
  await manage('answer', { id: ids[1], value: true })
  assert.equal((await stage()).room.selected, ids[0])
  await manage('answer', { id: ids[0], value: true })
  const back = await stage()
  assert.equal(back.room.selected, null)
  assert.deepEqual(back.questions.map((q) => q.id), ids.slice(2, 6).reverse())
  await manage('screen', { mode: 'join' })
  assert.deepEqual((await stage()).questions, [])
  assert.equal((await stage()).room.rotateFrom, null)
})

test('연속 등록, 유사 질문 차단, 30초 후 한 자리만 복구, 승인 대기 없음', async () => {
  const { code, room, sync, write } = await create()
  assert.ok(!('questionLimit' in room))
  const a = token(), b = token()
  await sync(a)
  await sync(b)
  const ask = (body) => write(a, 'ask', { body })
  const first = await ask('AI 강의는 언제인가요?')
  await assert.rejects(ask('ai강의는  언제인가요!!!'), /DUPLICATE/)
  await ask('강의 장소는 어디인가요?')
  await ask('과제도 있나요?')
  await assert.rejects(ask('추가 질문'), /QUESTION_LIMIT:[1-9]/)
  const questions = (await db.stats(code)).questions
  assert.equal(questions.length, 3)
  assert.ok(questions.every((q) => q.state === 'published'))
  await db.pool.query("update liveqa.visitors set ask_times[3]=now()-interval '31 seconds' where room=$1 and cardinality(ask_times)=3", [code])
  await assert.rejects(ask('AI강의는언제인가요'), /DUPLICATE/)
  await db.pool.query("update liveqa.questions set created=now()-interval '121 seconds' where id=$1", [first.id])
  await ask('AI강의는언제인가요')
  await assert.rejects(ask('추가 질문'), /QUESTION_LIMIT/)
  await write(b, 'ask', { body: 'AI강의는언제인가요' })
})

test('동시 등록 시에도 3개까지만 허용하고 방별 한도 설정은 무시', async () => {
  const { room, sync, write, manage } = await create({ questionLimit: 2 })
  const a = token()
  await sync(a)
  const ask = (i) => write(a, 'ask', { body: '질문 ' + i })
  const results = await Promise.allSettled([1, 2, 3, 4].map(ask))
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3)
  for (const r of results) if (r.status === 'rejected') assert.match(r.reason.message, /QUESTION_LIMIT/)
  await manage('edit', { ...room, questionLimit: 5 })
  await assert.rejects(ask(5), /QUESTION_LIMIT/)
  assert.equal((await sync(a)).questions.length, 3)
})

test('질문방 복제는 질문 상태를 유지하고 공감 수와 참여 기록을 초기화한다', async () => {
  const original = await create({ moderated: true })
  const key = token()
  await original.sync(key)
  const { id } = await original.write(key, 'ask', { body: '공개 질문' })
  await original.manage('publish', { id })
  await original.write(key, 'vote', { id, value: true })
  await original.manage('answer', { id, value: true })
  const hidden = await original.write(key, 'ask', { body: '숨김 질문' })
  await original.manage('hide', { id: hidden.id })
  await original.write(key, 'ask', { body: '대기 질문' })
  const before = await db.stats(original.code)
  const settings = { title: '복사본', moderated: true, instance: original.room.instance }
  await assert.rejects(db.rpc('qa_manage', ['duplicate', original.code, settings], outsider), /ADMIN_REQUIRED/)
  await assert.rejects(original.manage('duplicate', { title: '복사본', instance: admin }), /ROOM_NOT_FOUND/)
  const { code } = await original.manage('duplicate', settings)
  const copy = await db.stats(code)
  assert.notEqual(code, original.code)
  assert.notEqual(copy.room.instance, original.room.instance)
  assert.equal(copy.room.moderated, true)
  assert.deepEqual([copy.visitors, copy.authors, copy.voters], [0, 0, 0])
  const content = ({ id, ...rest }) => rest
  assert.equal(before.questions.at(-1).votes, 1)
  assert.deepEqual(copy.questions.map(content), before.questions.map(q => ({ ...content(q), votes: 0 })))
  const audience = await db.sync(code, key)
  assert.equal(audience.questions.length, 1)
  const question = audience.questions[0]
  assert.notEqual(question.id, id)
  assert.deepEqual([question.mine, question.voted, question.votes], [false, false, 0])
  const vote = (value) =>
    db.rpc('qa_write', [code, copy.room.instance, key, 'vote', { id: question.id, value }])
  await vote(false)
  await vote(true)
  await vote(true)
  assert.equal((await db.stats(code)).questions.at(-1).votes, 1)
  await db.pool.query("update liveqa.visitors set voted=now()-interval '1 second' where room=$1", [code])
  await vote(false)
  assert.equal((await db.stats(code)).questions.at(-1).votes, 0)
  await db.manage('delete', code, { instance: copy.room.instance, id: question.id })
  assert.deepEqual(await db.stats(original.code), before)
})
