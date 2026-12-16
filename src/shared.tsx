import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  LockKeyhole,
  QrCode,
  X,
  WifiOff,
} from 'lucide-react'
import { QRCodeCanvas } from 'qrcode.react'
import { explain, type Room } from './api'
import { animate } from './motion'

export const homeUrl = location.href.split(/[?#]/)[0]
export const roomUrl = (code: string) => homeUrl + '#/room/' + code
export const niceCode = (c: string) => c.slice(0, 3) + ' ' + c.slice(3)
const dateFormat = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'short', day: 'numeric' })
const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' })
export const date = (s: string) => dateFormat.format(new Date(s))
export const time = (s: string) => timeFormat.format(new Date(s))

export function LiveCount({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const previous = useRef(value)
  useLayoutEffect(() => {
    const delta = value - previous.current
    previous.current = value
    if (!delta || !ref.current) return
    const motion = animate(
      ref.current,
      [{ transform: `translateY(${delta > 0 ? 4 : -4}px)`, opacity: 0.55 }, { transform: 'none', opacity: 1 }],
      240,
    )
    return () => motion?.cancel()
  }, [value])
  return <span className="live-count" ref={ref}>{value}</span>
}

export function Brand() {
  return (
    <a className="brand" href="#/" aria-label="실시간 Q&A 홈">
      <img src="./logo.svg" alt="" />
      실시간 Q&amp;A
    </a>
  )
}
export function Header({ children, brandOnly }: { children?: ReactNode; brandOnly?: boolean }) {
  return (
    <header className="top">
      <div className="bar">
        <Brand />
        {!brandOnly && (
          <nav>
            {children ?? (
              <a className="soft small" href="#/admin">
                <LockKeyhole />
                관리자
              </a>
            )}
          </nav>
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
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  async function dismiss() {
    const el = ref.current
    if (!el?.open || el.inert) return
    el.inert = true
    const transitions = el.getAnimations?.() ?? []
    await Promise.allSettled(transitions.map((animation) => animation.finished))
    if (el.open) close()
  }
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        void dismiss()
      }}
      onClick={(e) => {
        if (e.target === ref.current || (e.target as Element).closest('[data-dismiss]')) void dismiss()
      }}
    >
      <div className="dialog-inside">
        <div className="row spread">
          <h2>{title}</h2>
          <button className="circle" data-dismiss aria-label="닫기">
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
      {room.opened ? '질문 받는 중' : '질문 마감'}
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
export function RoomCode({ code }: { code: string }) {
  return (
    <span className="room-code">
      참여 코드 <b>{niceCode(code)}</b>
    </span>
  )
}

export function Share({ room }: { room: Room }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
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
    } catch {
      document.querySelector<HTMLInputElement>('#join-url')?.select()
    }
  }
  return (
    <>
      <button
        className="soft small"
        onClick={() => {
          setCopied(false)
          setOpen(true)
        }}
        aria-label="참여 QR 코드 및 링크 공유"
      >
        <QrCode />
        공유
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
              {copied ? <Check className="success-check" /> : <Copy />}
              {copied ? '복사 완료' : '링크 복사'}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
