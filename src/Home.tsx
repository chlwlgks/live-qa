import { useRef, useState, type CSSProperties } from 'react'
import { ArrowRight } from 'lucide-react'
import { Header } from './shared'

export function Home() {
  const [code, setCode] = useState('')
  const [position, setPosition] = useState(0)
  const [error, setError] = useState(false)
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
          <form
            onSubmit={(e) => {
              e.preventDefault()
              join(code)
            }}
          >
            <div
              className={'digits' + (error ? ' invalid' : '')}
              style={{ '--slot': position } as CSSProperties}
            >
              {Array.from({ length: 6 }, (_, i) => (
                <span
                  key={i}
                  aria-hidden
                  className={(i === position ? 'active ' : '') + (!code[i] ? 'blank' : '')}
                >
                  {code[i] && <span key={code[i]}>{code[i]}</span>}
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
                onSelect={(e) => setPosition(Math.min(e.currentTarget.selectionStart ?? code.length, 5))}
                onChange={(e) => {
                  const s = e.target.value.normalize('NFKC').replace(/\D/g, '').slice(0, 6)
                  setCode(s)
                  setPosition(Math.min(s.length, 5))
                  setError(false)
                }}
              />
            </div>
            <p className="error" role="alert" aria-hidden={!error}>
              <span>숫자 6자리를 모두 입력해 주세요.</span>
            </p>
            <button className="primary wide enter" type="submit">
              참여하기
              <ArrowRight />
            </button>
          </form>
        </div>
      </main>
    </div>
  )
}
