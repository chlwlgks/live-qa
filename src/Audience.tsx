import { useEffect, useState } from 'react'
import {
  CheckCheck,
  Clock3,
  LockKeyhole,
  MessageCircleQuestion,
  Send,
  ShieldCheck,
  ThumbsUp,
} from 'lucide-react'
import { explain, useRoom, write, type Question } from './api'
import { Header, Loading, Offline, Share, Status, time, toast } from './shared'

export function Audience({ code }: { code: string }) {
  const { data, error, retrying, reload } = useRoom(code, 'audience')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState<number[]>([])
  const [until, setUntil] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const [mine, setMine] = useState(false)
  const [popular, setPopular] = useState(true)
  const [warning, setWarning] = useState('')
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
  if (!data) return <Loading error={error} reload={reload} />
  const { room, questions } = data
  const filtered = questions
    .filter((q) => !mine || q.mine)
    .sort((a, b) => (popular && room.voting ? b.votes - a.votes : 0) || b.id - a.id)
  const visible = countVisible(questions)
  async function submit() {
    if (!text.trim() || busy || seconds) return
    setBusy(true)
    setWarning('')
    try {
      const { state } = await write(room, 'ask', { body: text.trim() })
      setText('')
      setUntil(Date.now() + room.cooldown * 1000)
      if (state === 'pending') setMine(true)
      toast(
        state === 'pending'
          ? '승인을 기다리고 있어요. 내 질문에서 확인할 수 있습니다.'
          : '질문이 등록됐어요.',
      )
    } catch (e) {
      setWarning(explain(e))
    } finally {
      setBusy(false)
      reload()
    }
  }
  async function vote(q: Question) {
    if (sending.includes(q.id)) return
    setSending((prev) => [...prev, q.id])
    try {
      await write(room, 'vote', { id: q.id, value: !q.voted })
    } catch (e) {
      toast(explain(e))
    } finally {
      reload()
      setSending((prev) => prev.filter((id) => id !== q.id))
    }
  }
  return (
    <>
      <Header>
        <Share room={room} />
      </Header>
      <main className="shell audience">
        {retrying && <Offline retry={reload} />}
        <section className="room-heading">
          <div className="row spread">
            <Status room={room} />
            <Share room={room} compact />
          </div>
          <h1>{room.title}</h1>
          {room.note && <p className="note">{room.note}</p>}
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
              <ShieldCheck />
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
            {warning && (
              <p className="error" role="alert">
                {warning}
              </p>
            )}
            <div className="row spread">
              <span className="hint">{text.length} / 300</span>
              <button className="primary" disabled={!text.trim() || busy || !!seconds}>
                <Send />
                {busy ? '등록 중' : seconds ? seconds + '초 후 등록' : '질문 등록'}
              </button>
            </div>
          </form>
        ) : (
          <div className="panel closed">
            <LockKeyhole />
            <div>
              <b>질문 접수가 종료됐어요.</b>
              <p>지금까지 공개된 질문은 계속 볼 수 있습니다.</p>
            </div>
          </div>
        )}
        {room.opened && (
          <p className="footnote">
            {room.moderated ? '관리자가 승인한 질문만 공개됩니다. ' : ''}이름과 연락처 등 개인정보는 적지
            마세요.
          </p>
        )}
        <div className="row spread question-bar">
          <div className="tabs">
            <button aria-pressed={!mine} onClick={() => setMine(false)}>
              전체 질문 <span>{visible}</span>
            </button>
            <button aria-pressed={mine} onClick={() => setMine(true)}>
              내 질문 <span>{questions.filter((q) => q.mine).length}</span>
            </button>
          </div>
          {room.voting && (
            <div className="segment">
              {['공감순', '최신순'].map((s, i) => (
                <button key={s} aria-pressed={popular === (i === 0)} onClick={() => setPopular(i === 0)}>
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="stack">
          {filtered
            .filter((q) => mine || q.state === 'published')
            .map((q) => (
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
                    {q.votes}
                  </button>
                )}
              </article>
            ))}
          {!(mine ? filtered.length : visible) && (
            <div className="empty">
              <MessageCircleQuestion />
              <h3>{mine ? '아직 등록한 질문이 없어요.' : '아직 공개된 질문이 없어요.'}</h3>
              {room.opened && <p>궁금한 점을 익명으로 남겨 보세요.</p>}
            </div>
          )}
        </div>
      </main>
    </>
  )
}
function countVisible(questions: Question[]) {
  return questions.filter((q) => q.state === 'published').length
}
