import { PureComponent, createRef, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CheckCheck, Maximize, Minimize, ThumbsUp } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { QuestionList } from './QuestionList'
import { useStageList } from './useStageList'
import { useRoom } from './api'
import { animate } from './motion'
import { Brand, LiveCount, Loading, Offline, Status, homeUrl, niceCode, roomUrl } from './shared'

type CodeProps = { code: string; mode: 'join' | 'list' | 'question' }

// Move the QR image independently so the question is fitted just once at its final width.
class StageCode extends PureComponent<CodeProps> {
  private qr = createRef<HTMLDivElement>()
  private motion?: Animation

  getSnapshotBeforeUpdate(prev: CodeProps) {
    return prev.mode === this.props.mode ? null : this.qr.current!.getBoundingClientRect()
  }

  componentDidUpdate(_prev: CodeProps, _state: unknown, before: DOMRect | null) {
    const qr = this.qr.current
    if (!before || !qr) return
    this.motion?.cancel()
    const after = qr.getBoundingClientRect()
    const x = before.left - after.left
    const y = before.top - after.top
    if (!after.width || (!x && !y && before.width === after.width)) return
    this.motion = animate(
      qr,
      [{ transform: `translate(${x}px, ${y}px) scale(${before.width / after.width})` }, { transform: 'none' }],
      480,
    )
  }

  render() {
    const { code, mode } = this.props
    return (
      <aside>
        <div className="project-qr" ref={this.qr}>
          <QRCodeSVG
            size={600}
            level="M"
            marginSize={4}
            value={roomUrl(code)}
            title="질문방 참여 QR 코드"
          />
        </div>
        {mode !== 'join' && <b>{niceCode(code)}</b>}
      </aside>
    )
  }
}

function BigText({ body }: { body: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    function fit() {
      let lo = 14,
        hi = Math.round(Math.min(innerWidth * 0.066, innerHeight * 0.116))
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2)
        el.style.fontSize = mid + 'px'
        if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) hi = mid - 1
        else lo = mid
      }
      el.style.fontSize = lo + 'px'
    }
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    fit()
    return () => observer.disconnect()
  }, [body])
  return (
    <div className="big-text" ref={ref}>
      <p>{body.replace(/\s+/g, ' ')}</p>
    </div>
  )
}

export function Stage({ code }: { code: string }) {
  const { data, error, retrying, reload } = useRoom(code, 'stage')
  const list = useStageList(data)
  const [fullError, setFullError] = useState(false)
  const [full, setFull] = useState(false)
  useEffect(() => {
    const sync = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  async function fullscreen() {
    setFullError(false)
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      setFullError(true)
    }
  }
  if (!data) return <Loading error={error} reload={reload} />
  const { room, questions } = data
  const q = questions.find((item) => item.id === room.selected)
  const mode = list.active ? 'list' : q ? 'question' : 'join'
  return (
    <main className={'stage' + (list.active ? ' showing listing' : q ? ' showing' : '')}>
      <div className="row spread stage-head">
        <Brand />
        <div className="row">
          {fullError && <span className="error" role="alert">브라우저의 전체 화면 메뉴를 사용해 주세요.</span>}
          <Status room={room} />
          {document.fullscreenEnabled && (
            <button
              className="circle"
              aria-label={full ? '전체 화면 종료' : '전체 화면'}
              onClick={() => void fullscreen()}
            >
              {full ? <Minimize /> : <Maximize />}
            </button>
          )}
        </div>
      </div>
      {retrying && <Offline retry={reload} />}
      <div className="projection">
        <div className="projection-main">
          <h1 key={mode}>{room.title}</h1>
          {list.active ? (
            <>
              <div className="row spread list-summary">
                <strong>미답변 질문 <LiveCount value={list.count} />개</strong>
                <span>{list.popular ? '공감순' : '최신순'}</span>
              </div>
              <QuestionList items={list.rows} start={list.first + 1}>
                {list.rows.map((item, i) => (
                  <li key={item.id}>
                    <b>{String(list.first + i + 1).padStart(2, '0')}</b>
                    <p>{item.body}</p>
                    {room.voting && <span><ThumbsUp /><LiveCount value={item.votes} /></span>}
                  </li>
                ))}
              </QuestionList>
              {!list.count && (
                <div className="stage-empty">
                  {room.opened ? 'QR 코드를 스캔해 질문을 남겨 주세요.' : '남은 질문이 없습니다.'}
                </div>
              )}
              {list.pages > 1 && <div className="stage-page"><LiveCount value={list.page + 1} /> / {list.pages}</div>}
            </>
          ) : q ? (
            <>
              <BigText key={q.id} body={q.body} />
              <div className="row stage-meta">
                {room.voting && (
                  <span>
                    <ThumbsUp />
                    <LiveCount value={q.votes} />
                  </span>
                )}
                {q.answered && (
                  <span className="green">
                    <CheckCheck />
                    답변 완료
                  </span>
                )}
              </div>
            </>
          ) : (
            <>
              {!room.opened && <p>지금은 새 질문을 받지 않습니다.</p>}
              <div className="big-code">{niceCode(code)}</div>
            </>
          )}
        </div>
        <StageCode code={code} mode={mode} />
      </div>
      <div className="stage-url">{homeUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}</div>
    </main>
  )
}
