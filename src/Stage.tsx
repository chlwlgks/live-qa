import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CheckCheck, Maximize, Minimize, ThumbsUp } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useRoom } from './api'
import { Brand, Loading, Offline, Status, homeUrl, niceCode, roomUrl, toast } from './shared'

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
  const [full, setFull] = useState(false)
  useEffect(() => {
    const sync = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      toast('브라우저의 전체 화면 메뉴를 사용해 주세요.')
    }
  }
  if (!data) return <Loading error={error} reload={reload} />
  const { room, questions } = data
  const q = questions[0]
  return (
    <main className={'stage' + (q ? ' showing' : '')}>
      <div className="row spread stage-head">
        <Brand />
        <div className="row">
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
          <h1>{room.title}</h1>
          {q ? (
            <>
              <BigText body={q.body} />
              <div className="row stage-meta">
                {room.voting && (
                  <span>
                    <ThumbsUp />
                    {q.votes}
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
              <p>
                {room.opened
                  ? 'QR 코드를 스캔하거나 참여 코드를 입력해 주세요.'
                  : '질문 접수가 종료되었습니다.'}
              </p>
              <div className="big-code">{niceCode(code)}</div>
            </>
          )}
        </div>
        <aside>
          <div className="project-qr">
            <QRCodeSVG
              size={600}
              level="M"
              marginSize={4}
              value={roomUrl(code)}
              title="질문방 참여 QR 코드"
            />
          </div>
          {q && <b>{niceCode(code)}</b>}
        </aside>
      </div>
      <div className="stage-url">{homeUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}</div>
    </main>
  )
}
