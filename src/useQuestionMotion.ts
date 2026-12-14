import { useLayoutEffect, useRef } from 'react'
import type { Question } from './api'

// React can reinsert existing cards when sorting. Only a new ID should fade in.
export function useQuestionMotion<T extends HTMLElement = HTMLDivElement>(items: Question[]) {
  const list = useRef<T>(null)
  const previous = useRef<Question[]>([])

  useLayoutEffect(() => {
    const before = previous.current
    previous.current = items
    const container = list.current
    if (!container || !items.length || items.every((q, i) => q.id === before[i]?.id)) return
    if (!container.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const positions = new Map(before.map((q, i) => [q.id, i]))
    const moving = []
    for (let i = 0; i < items.length; i++) {
      const from = positions.get(items[i].id)
      if (from === i) continue
      const card = container.children[i]
      const bounds = card.getBoundingClientRect()
      if (bounds.top > innerHeight) break
      if (bounds.bottom < 0) continue
      moving.push({ card, from, i })
    }

    // Keep movement local even when hundreds of questions reverse order.
    for (const { card, from, i } of moving) {
      const fresh = from === undefined
      const dy = fresh ? 8 : Math.sign(from - i) * 6
      card.animate(
        [{ transform: `translateY(${dy}px)`, opacity: fresh ? 0 : 0.62 }, { transform: 'none', opacity: 1 }],
        {
          duration: fresh ? 390 : 340,
          delay: fresh ? Math.min(i, 4) * 28 : 0,
          fill: 'backwards',
          easing: 'cubic-bezier(0.22, 0.8, 0.25, 1)',
        },
      )
    }
  }, [items])

  return list
}
