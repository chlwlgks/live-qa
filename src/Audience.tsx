import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  CheckCheck,
  Clock3,
  LockKeyhole,
  MessageCircleQuestion,
  Send,
  ThumbsUp,
} from 'lucide-react'
import { explain, useRoom, write, type Question } from './api'
import { Header, LiveCount, Loading, Offline, RoomCode, Share, Status, time } from './shared'
import { SortChips } from './SortChips'
import { QuestionList } from './QuestionList'

export function Audience({ code }: { code: string }) {
  const { data, error, retrying, reload } = useRoom(code, 'audience')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [voteError, setVoteError] = useState<{ id: number; message: string } | null>(null)
  const [sending, setSending] = useState<number[]>([])
  const [until, setUntil] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const [mine, setMine] = useState(false)
  const [popular, setPopular] = useState(true)
  const [warning, setWarning] = useState('')
  const tabs = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const group = tabs.current
    if (!group) return
    const active = group.querySelector<HTMLButtonElement>('[aria-pressed="true"]')!
    const align = () => {
      group.style.setProperty('--left', active.offsetLeft + 'px')
      group.style.setProperty('--width', active.offsetWidth + 'px')
    }
    align()
    // The counts can change the width of either tab while the room is open.
    const observer = new ResizeObserver(align)
    for (const button of group.children) observer.observe(button)
    return () => observer.disconnect()
  }, [mine, !!data])
  useEffect(() => {
    if (!until) return
    function tick() {
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1000))
      setSeconds(left)
      if (!left) setUntil(0)
    }
    tick()
    const t = setInterval(tick, 500)
    return () => clearInterval(t)
  }, [until])
  const questions = data?.questions ?? []
  const filtered = questions
    .filter((q) => (mine ? q.mine : q.state === 'published'))
    .sort((a, b) => (popular && data?.room.voting ? b.votes - a.votes : 0) || b.id - a.id)
  if (!data) return <Loading error={error} reload={reload} />
  const { room } = data
  const visible = countVisible(questions)
  async function submit() {
    if (!text.trim() || busy || seconds) return
    setBusy(true)
    setWarning('')
    try {
      const { state } = await write(room, 'ask', { body: text.trim() })
      setText('')
      if (state === 'pending') setMine(true)
    } catch (e) {
      const limit = e instanceof Error && /^QUESTION_LIMIT:(\d+)$/.exec(e.message)
      if (limit) setUntil(Date.now() + Number(limit[1]) * 1000)
      else setWarning(explain(e))
    } finally {
      setBusy(false)
      reload()
    }
  }
  async function vote(q: Question) {
    if (sending.includes(q.id)) return
    setVoteError(null)
    setSending((prev) => [...prev, q.id])
    try {
      await write(room, 'vote', { id: q.id, value: !q.voted })
    } catch (e) {
      setVoteError({ id: q.id, message: explain(e) })
    } finally {
      reload()
      setSending((prev) => prev.filter((id) => id !== q.id))
    }
  }
  return (
    <>
      <Header brandOnly />
      <main className="shell audience">
        {retrying && <Offline retry={reload} />}
        <section className="room-heading">
          <div className="row spread">
            <Status room={room} />
            <div className="row room-share">
              <RoomCode code={room.code} />
              <Share room={room} />
            </div>
          </div>
          <h1>{room.title}</h1>
        </section>
        {room.opened ? (
          <form
            className="panel composer"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <label className="row" htmlFor="question">
              익명 질문
            </label>
            <textarea
              id="question"
              value={text}
              rows={3}
              maxLength={300}
              readOnly={busy}
              placeholder="궁금한 내용을 자유롭게 적어 주세요."
              onChange={(e) => {
                setText(e.target.value)
                setWarning('')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey))
                  void submit()
              }}
            />
            {seconds > 0 && (
              <p className="hint" role="status">30초에 질문을 3개까지 등록할 수 있어요.</p>
            )}
            {warning && (
              <p className="error" role="alert">
                {warning}
              </p>
            )}
            <div className="row spread">
              <span className="hint">{text.length} / 300</span>
              <button className="primary" disabled={!text.trim() || busy || !!seconds}>
                {seconds ? <Clock3 /> : <Send />}
                {busy ? '등록 중' : seconds ? seconds + '초 후 등록' : '질문 등록'}
              </button>
            </div>
          </form>
        ) : (
          <div className="panel closed">
            <LockKeyhole />
            <div>
              <b>지금은 새 질문을 받지 않아요.</b>
              <p>이미 공개된 질문은 계속 볼 수 있어요.</p>
            </div>
          </div>
        )}
        {room.opened && room.moderated && (
          <p className="footnote">관리자가 승인한 질문만 공개됩니다.</p>
        )}
        <div className="row spread question-bar">
          <div className="tabs" role="group" aria-label="질문 범위" ref={tabs}>
            <button aria-pressed={!mine} onClick={() => setMine(false)}>
              전체 질문 <LiveCount value={visible} />
            </button>
            <button aria-pressed={mine} onClick={() => setMine(true)}>
              내 질문 <LiveCount value={questions.filter((q) => q.mine).length} />
            </button>
          </div>
          {room.voting && <SortChips popular={popular} onChange={setPopular} />}
        </div>
        <QuestionList items={filtered}>
          {filtered.map((q) => (
            <article className={'panel question' + (q.answered ? ' answered' : '')} key={q.id}>
              <div className="grow">
                <div className="row meta">
                  <span>{q.mine ? '내 질문' : '익명'}</span>
                  <time dateTime={q.created}>{time(q.created)}</time>
                  {q.answered && (
                    <span className="badge green">
                      <CheckCheck />
                      답변 완료
                    </span>
                  )}
                  {q.state === 'pending' && (
                    <span className="badge amber">
                      <Clock3 />
                      승인 대기
                    </span>
                  )}
                </div>
                <p className="body">{q.body}</p>
                {voteError?.id === q.id && <p className="error" role="alert">{voteError.message}</p>}
              </div>
              {room.voting && q.state === 'published' && (
                <button
                  className="vote"
                  aria-pressed={q.voted}
                  aria-label={`공감${q.voted ? ' 취소' : ''} ${q.votes}표`}
                  onClick={() => void vote(q)}
                  disabled={!room.opened || sending.includes(q.id)}
                >
                  <ThumbsUp />
                  <LiveCount value={q.votes} />
                </button>
              )}
            </article>
          ))}
          {!filtered.length && (
            <div className="empty">
              <MessageCircleQuestion />
              <h3>{mine ? '아직 등록한 질문이 없어요.' : '아직 공개된 질문이 없어요.'}</h3>
              {room.opened && <p>궁금한 점을 익명으로 남겨 보세요.</p>}
            </div>
          )}
        </QuestionList>
      </main>
    </>
  )
}
function countVisible(questions: Question[]) {
  return questions.filter((q) => q.state === 'published').length
}
