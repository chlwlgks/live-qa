import { useRef, type PointerEvent } from 'react'

type Props = {
  popular: boolean
  onChange: (popular: boolean) => void
  disabled?: boolean
}

export function SortChips({ popular, onChange, disabled }: Props) {
  const drag = useRef<{ id: number; start: number; width: number } | null>(null)

  function start(e: PointerEvent<HTMLButtonElement>) {
    if (disabled || !e.isPrimary || e.button !== 0) return
    const width = e.currentTarget.getBoundingClientRect().width
    drag.current = { id: e.pointerId, start: e.clientX, width }
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId || !e.buttons || disabled) return
    const dx = e.clientX - d.start
    // Capture only once sliding starts, so taps still reach the native buttons.
    if (!e.currentTarget.hasPointerCapture(d.id)) {
      if (Math.abs(dx) < 4) return
      e.currentTarget.setPointerCapture(d.id)
      e.currentTarget.dataset.dragging = ''
    }
    const progress = Math.max(0, Math.min(1, (popular ? 0 : 1) + dx / d.width))
    e.currentTarget.style.setProperty('--drag', progress * 100 + '%')
  }

  function finish(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    if (e.type === 'lostpointercapture' && e.target !== e.currentTarget) return
    drag.current = null
    e.currentTarget.style.removeProperty('--drag')
    delete e.currentTarget.dataset.dragging
    if (e.type !== 'pointerup' || disabled) return
    const distance = (e.clientX - d.start) * (popular ? 1 : -1)
    if (distance > d.width / 2) onChange(!popular)
  }

  return (
    <div
      className="segment sort-chips"
      role="group"
      aria-label="질문 정렬"
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={finish}
      onPointerLeave={finish}
      onLostPointerCapture={finish}
    >
      {['공감순', '최신순'].map((label, i) => (
        <button
          key={label}
          disabled={disabled}
          aria-pressed={popular === (i === 0)}
          onPointerDown={popular === (i === 0) ? start : undefined}
          onClick={() => onChange(i === 0)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
