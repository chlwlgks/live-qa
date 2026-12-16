import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
  CheckCheck,
  Download,
  EyeOff,
  MessageCircleQuestion,
  Monitor,
  MonitorOff,
  Pause,
  Play,
  Search,
  Settings2,
  ThumbsUp,
  Trash2,
  Undo2,
} from 'lucide-react'
import { explain, manage, useRoom, type Question, type Snapshot } from './api'
import { Back, LiveCount, Loading, Modal, Offline, RoomCode, Share, Status, time } from './shared'
import { useStageList } from './useStageList'
import { SortChips } from './SortChips'
import { QuestionList } from './QuestionList'
import { animate } from './motion'
import { Editor } from './Admin'

const filters = ['전체', '승인 대기', '미답변', '답변 완료', '숨김'] as const
const stateLabel = (q: Question) =>
  q.state === 'hidden' ? '숨김' : q.state === 'pending' ? '승인 대기' : q.answered ? '답변 완료' : '미답변'
function download({ questions, room }: Snapshot) {
  const timestamp = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: '2-digit', second: '2-digit',
  })
  const rows = [
    ['등록 시간 (한국)', '질문', '공개 상태', '답변 완료', '공감 수'],
    ...questions.map((q) => [
      timestamp.format(new Date(q.created)),
      q.body,
      q.state === 'published' ? '공개' : stateLabel(q),
      q.answered ? '예' : '아니요',
      String(q.votes),
    ]),
  ]
  const csv = rows
    .map((row) =>
      row
        .map((s) => '"' + (/^[\s\u0000-\u001f]*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"')
        .join(','),
    )
    .join('\r\n')
  const link = document.createElement('a')
  link.download = 'live-qa-' + room.code + '.csv'
  link.href = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=UTF-8' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
export function Control({ code, head, denied }: { code: string; head: ReactNode; denied: () => void }) {
  const { data, error, retrying, reload } = useRoom(code, 'admin')
  const list = useStageList(data)
  const [editing, setEditing] = useState(false),
    [pending, setPending] = useState(false)
  const [deleting, setDeleting] = useState<Question | 'room' | null>(null)
  const [confirm, setConfirm] = useState(''),
    [failure, setFailure] = useState('')
  const [term, setTerm] = useState(''),
    [filter, setFilter] = useState('전체'),
    [sort, setSort] = useState('최신순')
  const controls = useRef<HTMLElement>(null)
  const previousSize = useRef<DOMRect>(null)
  useLayoutEffect(() => {
    const panel = controls.current
    if (!panel) return
    const before = previousSize.current
    const after = panel.getBoundingClientRect()
    previousSize.current = after
    if (!before || before.width !== after.width || before.height === after.height) return
    const motion = animate(
      panel,
      [{ height: before.height + 'px', overflow: 'clip' }, { height: after.height + 'px', overflow: 'clip' }],
      320,
    )
    if (!motion) return
    return () => {
      if (motion.playState === 'running') previousSize.current = panel.getBoundingClientRect()
      motion.cancel()
    }
  }, [list.active, data?.room.selected])
  useEffect(() => {
    if (error === 'ADMIN_REQUIRED') denied()
  }, [error, denied])
  const query = term.trim().toLowerCase()
  const visible = useMemo(() => {
    if (!data?.questions) return []
    return data.questions
      .filter(
        (q) => (filter === '전체' || stateLabel(q) === filter) && (!query || q.body.toLowerCase().includes(query)),
      )
      .sort((a, b) => (sort === '공감순' ? b.votes - a.votes : 0) || b.id - a.id)
  }, [data?.questions, filter, query, sort])
  const { counts, totalVotes, answered } = useMemo(() => {
    const counts = { 전체: data?.questions.length ?? 0, '승인 대기': 0, 미답변: 0, '답변 완료': 0, 숨김: 0 }
    let totalVotes = 0, answered = 0
    for (const q of data?.questions ?? []) {
      counts[stateLabel(q)]++
      totalVotes += q.votes
      if (q.answered) answered++
    }
    return { counts, totalVotes, answered }
  }, [data?.questions])
  if (!data) return <Loading error={error} reload={reload} back="#/admin" />
  const { room, questions, visitors, authors, voters } = data
  const selected = questions.find((q) => q.id === room.selected)
  async function run(action: string, args: Record<string, unknown> = {}) {
    if (pending) return
    setPending(true)
    setFailure('')
    try {
      await manage(action, room, args)
      if (action === 'delete_room') {
        location.hash = '/admin'
        return
      }
      setDeleting(null)
      reload()
    } catch (e) {
      setFailure(explain(e))
    } finally {
      setPending(false)
    }
  }
  function showList(page = 0, order = room.listSort ?? 'votes', auto = !!room.rotateFrom) {
    void run('screen', { mode: 'list', page, sort: order, auto })
  }
  function cancelDelete() {
    setFailure('')
    setDeleting(null)
  }
  function remove(target: Question | 'room') {
    setConfirm('')
    setFailure('')
    setDeleting(target)
  }
  return (
    <>
      {head}
      <main className="shell dashboard control">
        <Back href="#/admin">질문방 목록</Back>
        {retrying && <Offline retry={reload} />}
        <div className="room-heading">
          <div className="row">
            <Status room={room} />
            <RoomCode code={room.code} />
          </div>
          <h1>{room.title}</h1>
        </div>
        {!deleting && failure && <p className="error" role="alert">{failure}</p>}
        <div className="row actions">
          <button
            className={room.opened ? 'soft' : 'primary'}
            disabled={pending}
            onClick={() => void run('intake', { value: !room.opened })}
          >
            {room.opened ? <Pause /> : <Play />}
            {room.opened ? '질문 받기 중지' : '질문 받기'}
          </button>
          <button className="soft" onClick={() => setEditing(true)}>
            <Settings2 />방 설정
          </button>
          <Share room={room} />
          <a
            className="primary stage-open"
            href={'#/screen/' + code}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Monitor />
            발표 화면
          </a>
        </div>
        <section className="panel stats" aria-label="질문방 통계">
          {([
            ['참여 기기', visitors],
            ['전체 질문', questions.length],
            ['답변 완료', answered],
            ['공감 수', totalVotes],
          ] as const).map(([label, n]) => (
            <div key={label}>
              <span>{label}</span>
              <b><LiveCount value={n} /></b>
            </div>
          ))}
        </section>
        <p className="footnote">
          질문 작성 {authors}대 · 공감 참여 {voters}대 · 누적 참여는 브라우저 기준입니다.
        </p>
        <section className="panel screen-controls" aria-label="발표 화면 설정" ref={controls}>
          <div className="row spread">
            <b>발표 화면</b>
            <div className="segment" role="group" aria-label="발표 화면 모드">
              <button disabled={pending} aria-pressed={!selected && !list.active}
                onClick={() => void run('screen', { mode: 'join' })}>참여 안내</button>
              <button disabled={pending} aria-pressed={list.active}
                onClick={() => showList()}>질문 목록</button>
            </div>
          </div>
          {list.active && (
            <div className="row spread screen-tools">
              {room.voting ? (
                <SortChips
                  disabled={pending}
                  popular={list.popular}
                  onChange={(popular) => showList(0, popular ? 'votes' : 'latest')}
                />
              ) : <span>최신순</span>}
              <div className="row">
                <button className="circle" aria-label="발표 이전 페이지" disabled={pending || list.pages === 1}
                  onClick={() => showList((list.page + list.pages - 1) % list.pages)}>
                  <ChevronLeft />
                </button>
                <span>{list.page + 1} / {list.pages}</span>
                <button className="circle" aria-label="발표 다음 페이지" disabled={pending || list.pages === 1}
                  onClick={() => showList((list.page + 1) % list.pages)}>
                  <ChevronRight />
                </button>
              </div>
              <label className="row">
                <input type="checkbox" checked={!!room.rotateFrom} disabled={pending}
                  onChange={(e) => showList(list.page, room.listSort, e.target.checked)} />
                10초마다 자동 넘김
              </label>
            </div>
          )}
          {selected && (
            <div className="on-air row">
              <Monitor />
              <div className="grow">
                <b>발표 중</b>
                <p>{selected.body}</p>
              </div>
              {!selected.answered && (
                <button className="primary small" disabled={pending}
                  onClick={() => void run('answer', { id: selected.id, value: true })}>답변 완료</button>
              )}
              <button className="soft small" disabled={pending} onClick={() => void run('clear')}>
                표시 해제
              </button>
            </div>
          )}
        </section>
        <div className="row spread list-title">
          <h2>질문 관리</h2>
          <button className="plain" onClick={() => download(data)} disabled={!questions.length}>
            <Download />
            CSV 저장
          </button>
        </div>
        <div className="row tools">
          <div className="search grow">
            <Search />
            <input
              type="search"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="질문 검색"
              aria-label="질문 검색"
            />
          </div>
          <div className="question-sort">
            <select className="soft" aria-label="질문 정렬" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option>최신순</option>
              <option>공감순</option>
            </select>
            <ChevronDown aria-hidden="true" />
          </div>
        </div>
        <div className="tabs filters" role="group" aria-label="질문 상태">
          {filters.map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f} <LiveCount value={counts[f]} />
            </button>
          ))}
        </div>
        <QuestionList items={visible}>
          {visible.map((q) => {
            const live = q.id === room.selected,
              published = q.state === 'published'
            return (
              <article key={q.id} className={'panel admin-q' + (live ? ' selected' : '')}>
                <div className="row meta">
                  <span
                    className={
                      'badge ' +
                      (!published ? (q.state === 'pending' ? 'amber' : 'grey') : q.answered ? 'green' : '')
                    }
                  >
                    {stateLabel(q)}
                  </span>
                  <time dateTime={q.created}>{time(q.created)}</time>
                  <span className="row">
                    <ThumbsUp />
                    <LiveCount value={q.votes} />
                  </span>
                </div>
                <p className="body">{q.body}</p>
                <div className="row q-actions">
                  {!published ? (
                    <button
                      className="primary small"
                      disabled={pending}
                      onClick={() => void run('publish', { id: q.id })}
                    >
                      {q.state === 'pending' ? <Check /> : <Undo2 />}
                      {q.state === 'pending' ? '승인' : '다시 공개'}
                    </button>
                  ) : (
                    <>
                      <button
                        className={live ? 'primary small' : 'soft small'}
                        disabled={pending}
                        onClick={() => void run(live ? 'clear' : 'show', { id: q.id })}
                      >
                        {live ? <MonitorOff /> : <Monitor />}
                        {live ? '표시 해제' : '화면에 띄우기'}
                      </button>
                      <button
                        className="soft small"
                        disabled={pending}
                        onClick={() => void run('answer', { id: q.id, value: !q.answered })}
                      >
                        {q.answered ? <Undo2 /> : <CheckCheck />}
                        {q.answered ? '답변 취소' : '답변 완료'}
                      </button>
                    </>
                  )}
                  <div className="row edge">
                    {q.state !== 'hidden' && (
                      <button
                        className="icon"
                        title="숨기기"
                        aria-label="숨기기"
                        disabled={pending}
                        onClick={() => void run('hide', { id: q.id })}
                      >
                        <EyeOff />
                      </button>
                    )}
                    <button
                      className="icon danger"
                      title="질문 삭제"
                      aria-label="질문 삭제"
                      onClick={() => remove(q)}
                    >
                      <Trash2 />
                    </button>
                  </div>
                </div>
              </article>
            )
          })}
          {!visible.length && (
            <div className="empty">
              <MessageCircleQuestion />
              <h3>{!questions.length ? '아직 받은 질문이 없어요.' : '조건에 맞는 질문이 없어요.'}</h3>
              <p>
                {!questions.length
                  ? '참여 링크나 QR 코드를 공유해 보세요.'
                  : '다른 필터를 선택하거나 검색어를 바꿔 보세요.'}
              </p>
            </div>
          )}
        </QuestionList>
        <div className="bottom-row">
          <button className="plain danger" onClick={() => remove('room')}>
            <Trash2 />
            질문방 삭제
          </button>
        </div>
        {editing && <Editor room={room} close={() => setEditing(false)} saved={reload} />}
        {deleting && (
          <Modal
            close={cancelDelete}
            title={deleting === 'room' ? '질문방을 삭제할까요?' : '질문을 삭제할까요?'}
          >
            {deleting === 'room' ? (
              <>
                <p className="note">
                  <b>{room.title}</b>의 모든 질문과 공감, 참여 기록이 삭제됩니다. 되돌릴 수 없습니다.
                </p>
                <label>
                  참여 코드 <b>{room.code}</b> 입력
                  <input
                    className="field"
                    aria-label="삭제 확인 참여 코드"
                    inputMode="numeric"
                    maxLength={6}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                  />
                </label>
              </>
            ) : (
              <>
                <p className="callout body">{deleting.body}</p>
                <p className="muted">공감도 함께 삭제되며 복구할 수 없습니다.</p>
              </>
            )}
            {failure && <p className="error">{failure}</p>}
            <div className="row equal">
              <button className="soft" data-dismiss>
                취소
              </button>
              <button
                className="destructive"
                disabled={pending || (deleting === 'room' && confirm !== room.code)}
                onClick={() =>
                  deleting === 'room'
                    ? void run('delete_room', { confirm })
                    : void run('delete', { id: deleting.id })
                }
              >
                삭제
              </button>
            </div>
          </Modal>
        )}
      </main>
    </>
  )
}
