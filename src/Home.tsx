import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ImageUp, ScanLine, UserRoundCheck } from 'lucide-react'
import { Header, Modal } from './shared'

function Scanner({ close, join }: { close: () => void; join: (s: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [miss, setMiss] = useState('')
  const done = useRef(false)
  async function read(image: HTMLVideoElement | ImageBitmap) {
    const w = image instanceof HTMLVideoElement ? image.videoWidth : image.width
    const h = image instanceof HTMLVideoElement ? image.videoHeight : image.height
    if (!w || !h) return
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 900 / Math.max(w, h))
    canvas.width = w * scale
    canvas.height = h * scale
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const { default: jsQR } = await import('jsqr')
    const qr = jsQR(pixels.data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })
    if (done.current) return
    const match = qr?.data.match(/#\/room\/(\d{6})$/)
    if (match) {
      done.current = true
      join(match[1])
    } else if (qr || !(image instanceof HTMLVideoElement))
      setMiss('질문방 QR 코드를 찾지 못했어요. 다시 시도해 주세요.')
  }
  useEffect(() => {
    let cancelled = false,
      stream: MediaStream | undefined,
      timer: number
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        const el = video.current!
        el.srcObject = stream
        await el.play()
        setReady(true)
        async function tick() {
          if (cancelled || done.current) return
          try {
            await read(el)
          } catch {
            setError('카메라 화면을 읽을 수 없습니다.')
            return
          }
          timer = window.setTimeout(tick, 250)
        }
        void tick()
      } catch {
        if (!cancelled) setError('카메라 권한을 확인하거나 QR 코드 이미지를 선택해 주세요.')
      }
    }
    void start()
    return () => {
      cancelled = true
      done.current = true
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [])
  return (
    <Modal title="QR 코드 스캔" close={close}>
      <video className={ready ? 'reader' : 'hidden'} ref={video} playsInline muted />
      <p className="muted">
        {error || (ready ? '화면 안에 QR 코드를 맞춰 주세요.' : '카메라를 준비하고 있어요.')}
      </p>
      {miss && (
        <p className="error" role="alert">
          {miss}
        </p>
      )}
      <label className="soft wide file">
        <ImageUp />
        이미지에서 불러오기
        <input
          type="file"
          accept="image/*"
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            try {
              const image = await createImageBitmap(f)
              await read(image)
              image.close()
            } catch {
              setMiss('이미지를 읽을 수 없습니다. 다른 이미지를 선택해 주세요.')
            }
          }}
        />
      </label>
      <p className="hint">이미지는 이 기기에서만 처리됩니다.</p>
    </Modal>
  )
}

export function Home() {
  const [code, setCode] = useState('')
  const [position, setPosition] = useState(-1)
  const [error, setError] = useState(false)
  const [scan, setScan] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  function join(value: string) {
    if (!/^\d{6}$/.test(value)) {
      setError(true)
      field.current?.focus()
      return
    }
    location.hash = '/room/' + value
  }
  return (
    <div className="home">
      <Header />
      <main className="join-main">
        <div className="join-box">
          <img className="bubbles" src="./bubbles.svg" alt="" width="272" height="186" />
          <h1>질문방에 참여하기</h1>
          <p className="join-sub">안내받은 6자리 참여 코드를 입력해 주세요.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              join(code)
            }}
          >
            <div className={'digits' + (error ? ' invalid' : '')}>
              {Array.from({ length: 6 }, (_, i) => (
                <span
                  key={i}
                  aria-hidden
                  className={(i === position ? 'active ' : '') + (!code[i] ? 'blank' : '')}
                >
                  {code[i] || ''}
                </span>
              ))}
              <input
                aria-label="6자리 참여 코드"
                aria-invalid={error}
                type="text"
                ref={field}
                autoComplete="one-time-code"
                inputMode="numeric"
                value={code}
                onFocus={() => setPosition(Math.min(code.length, 5))}
                onBlur={() => setPosition(-1)}
                onSelect={(e) => setPosition(Math.min(e.currentTarget.selectionStart ?? code.length, 5))}
                onChange={(e) => {
                  const s = e.target.value.normalize('NFKC').replace(/\D/g, '').slice(0, 6)
                  setCode(s)
                  setPosition(Math.min(s.length, 5))
                  setError(false)
                }}
              />
            </div>
            {error && (
              <p className="error" role="alert">
                숫자 6자리를 모두 입력해 주세요.
              </p>
            )}
            <button className="primary wide enter" type="submit">
              참여하기
              <ArrowRight />
            </button>
          </form>
          <button className="scan" onClick={() => setScan(true)}>
            <ScanLine />
            QR 코드 스캔
          </button>
        </div>
      </main>
      <footer>
        <UserRoundCheck />
        로그인 없이 익명으로 참여할 수 있어요.
      </footer>
      {scan && <Scanner close={() => setScan(false)} join={join} />}
    </div>
  )
}
