import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CheckCheck, Maximize, Minimize, ThumbsUp } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useQuestionMotion } from './useQuestionMotion'
import { useStageList } from './useStageList'
import { useRoom } from './api'
import { Brand, Loading, Offline, Status, homeUrl, niceCode, roomUrl } from './shared'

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
  const rows = useQuestionMotion<HTMLOListElement>(list.rows)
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
          <h1>{room.title}</h1>
          {list.active ? (
            <>
              <div className="row spread list-summary">
                <strong>미답변 질문 {list.count}개</strong>
                <span>{list.popular ? '공감순' : '최신순'}</span>
              </div>
              <ol className="stage-list" ref={rows} start={list.first + 1}>
                {list.rows.map((item, i) => (
                  <li key={item.id}>
                    <b>{String(list.first + i + 1).padStart(2, '0')}</b>
                    <p>{item.body}</p>
                    {room.voting && <span><ThumbsUp />{item.votes}</span>}
                  </li>
                ))}
              </ol>
              {!list.count && (
                <div className="stage-empty">
                  {room.opened ? 'QR 코드를 스캔해 질문을 남겨 주세요.' : '남은 질문이 없습니다.'}
                </div>
              )}
              {list.pages > 1 && <div className="stage-page">{list.page + 1} / {list.pages}</div>}
            </>
          ) : q ? (
            <>
              <BigText key={q.id} body={q.body} />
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
              {!room.opened && <p>지금은 새 질문을 받지 않습니다.</p>}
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
          {(q || list.active) && <b>{niceCode(code)}</b>}
        </aside>
      </div>
      <div className="stage-url">{homeUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}</div>
    </main>
  )
}
