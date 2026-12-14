import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CircleHelp,
  Copy,
  Download,
  LockKeyhole,
  QrCode,
  X,
  WifiOff,
} from 'lucide-react'
import { QRCodeCanvas } from 'qrcode.react'
import { explain, type Room } from './api'

export const homeUrl = location.href.split(/[?#]/)[0]
export const roomUrl = (code: string) => homeUrl + '#/room/' + code
export const niceCode = (c: string) => c.slice(0, 3) + ' ' + c.slice(3)
export const date = (s: string) =>
  new Date(s).toLocaleDateString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric' })
export const time = (s: string) =>
  new Date(s).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })
export const toast = (text: string) => window.dispatchEvent(new CustomEvent('notice', { detail: text }))

export function Notices() {
  const [text, set] = useState('')
  useEffect(() => {
    let timeout: number
    const listener = (e: Event) => {
      set((e as CustomEvent<string>).detail)
      clearTimeout(timeout)
      timeout = window.setTimeout(() => set(''), 3200)
    }
    window.addEventListener('notice', listener)
    return () => {
      window.removeEventListener('notice', listener)
      clearTimeout(timeout)
    }
  }, [])
  return (
    <div className={'toast' + (text ? ' on' : '')} role="status">
      {text}
    </div>
  )
}
export function Brand() {
  return (
    <a className="brand" href="#/" aria-label="실시간 Q&A 홈">
      <img src="./logo.svg" alt="" />
      실시간 Q&amp;A
    </a>
  )
}
export function Header({ children }: { children?: ReactNode }) {
  const [help, setHelp] = useState(false)
  return (
    <header className="top">
      <div className="bar">
        <Brand />
        <nav>
          {children ?? (
            <>
              <button className="plain help" onClick={() => setHelp(true)} aria-label="이용 방법">
                <CircleHelp />
                <span>이용 방법</span>
              </button>
              <a className="soft small" href="#/admin">
                <LockKeyhole />
                관리자
              </a>
            </>
          )}
        </nav>
        {help && (
          <Modal title="이용 방법" close={() => setHelp(false)}>
            <ol className="steps">
              {[
                ['질문방에 참여하세요', '발표 화면의 QR 코드를 스캔하거나 6자리 참여 코드를 입력하세요.'],
                [
                  '익명으로 질문하세요',
                  '이름이나 연락처를 쓰지 마세요. 사전 승인 방식의 방에서는 승인 후에 질문이 공개됩니다.',
                ],
                [
                  '궁금한 질문에 공감하세요',
                  '엄지 버튼을 누르면 한 표가 더해집니다. 다시 누르면 취소할 수 있어요.',
                ],
              ].map(([title, desc], i) => (
                <li key={title}>
                  <span>{i + 1}</span>
                  <div>
                    <b>{title}</b>
                    <p>{desc}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="callout">
              이 브라우저에 질문방별 무작위 참여 키를 저장해 내 질문과 공감을 구분합니다. 관리자에게
              이름이나 키는 표시되지 않습니다.
            </p>
            <button className="primary wide" onClick={() => setHelp(false)}>
              확인
            </button>
          </Modal>
        )}
      </div>
    </header>
  )
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialog-inside">
        <div className="row spread">
          <h2>{title}</h2>
          <button className="circle" onClick={close} aria-label="닫기">
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Status({ room }: { room: Room }) {
  return (
    <span className={'status' + (room.opened ? '' : ' ended')}>
      <i />
      {room.opened ? '접수 중' : '접수 종료'}
    </span>
  )
}
export function Back({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="plain" href={href}>
      <ArrowLeft />
      {children}
    </a>
  )
}
export function Loading({
  error = '',
  reload,
  back = '#/',
}: {
  error?: string
  reload?: () => void
  back?: string
}) {
  return (
    <>
      <Header />
      <main className="center page">
        {error ? (
          <section className="panel narrow center-text">
            <h2>{error === 'ROOM_NOT_FOUND' ? '참여 코드 확인' : '연결 확인'}</h2>
            <p className="muted">{explain(Error(error))}</p>
            <div className="row centered">
              <a className="soft" href={back}>
                돌아가기
              </a>
              {reload && error !== 'ROOM_NOT_FOUND' && (
                <button className="primary" onClick={reload}>
                  다시 시도
                </button>
              )}
            </div>
          </section>
        ) : (
          <div role="status" aria-label="불러오는 중" className="spinner" />
        )}
      </main>
    </>
  )
}
export function Offline({ retry }: { retry: () => void }) {
  return (
    <button className="offline" onClick={retry}>
      <WifiOff />
      연결을 복구하고 있어요. 다시 시도
    </button>
  )
}
export function Share({ room, compact = false }: { room: Room; compact?: boolean }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [png, setPng] = useState('')
  const link = roomUrl(room.code)
  useEffect(() => {
    if (!open) return
    let url = '',
      disposed = false
    const frame = requestAnimationFrame(() => {
      canvas.current?.toBlob((blob) => {
        if (!blob || disposed) return
        url = URL.createObjectURL(blob)
        setPng(url)
      }, 'image/png')
    })
    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      if (url) URL.revokeObjectURL(url)
      setPng('')
    }
  }, [open, link])
  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      document.querySelector<HTMLInputElement>('#join-url')?.select()
    }
  }
  return (
    <>
      <button
        className={compact ? 'plain code-btn' : 'soft small'}
        onClick={() => setOpen(true)}
        aria-label="참여 QR 코드 및 링크 공유"
      >
        <QrCode />
        {compact ? niceCode(room.code) : '공유'}
        {compact && <ChevronRight />}
      </button>
      {open && (
        <Modal close={() => setOpen(false)} title="질문방 공유">
          <div className="qr-panel">
            <QRCodeCanvas
              hidden={!!png}
              value={link}
              size={820}
              level="M"
              marginSize={4}
              ref={canvas}
              title="질문방 참여 QR 코드"
            />
            {png && <img src={png} alt="질문방 참여 QR 코드" />}
            <span>{room.title}</span>
            <b>{niceCode(room.code)}</b>
          </div>
          <input
            id="join-url"
            className="field link"
            readOnly
            onFocus={(e) => e.target.select()}
            value={link}
            aria-label="참여 링크"
          />
          <div className="row equal">
            <a className="soft" href={png || undefined} download={'live-qa-' + room.code + '.png'}>
              <Download />
              QR 저장
            </a>
            <button className="primary" onClick={copy}>
              {copied ? <Check /> : <Copy />}
              {copied ? '복사 완료' : '링크 복사'}
            </button>
          </div>
          <p className="hint center-text">휴대폰에서는 QR 이미지를 길게 눌러 저장할 수도 있어요.</p>
        </Modal>
      )}
    </>
  )
}
