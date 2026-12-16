import { useEffect, useMemo, useState } from 'react'
import type { Snapshot } from './api'

const size = 5
const interval = 10000

export function useStageList(data?: Snapshot) {
  const room = data?.room
  const active = !!room?.listMode && room.selected == null
  const popular = !!room?.voting && room.listSort !== 'latest'
  const questions = data?.questions
  const items = useMemo(() => {
    if (!active || !questions) return []
    return questions
      .filter((q) => q.state === 'published' && !q.answered)
      .sort((a, b) => (popular ? b.votes - a.votes : 0) || b.id - a.id)
  }, [active, questions, popular])
  const pages = Math.max(1, Math.ceil(items.length / size))
  // Both screens follow the same start time without writing a page change every ten seconds.
  const start = room?.rotateFrom && pages > 1 ? Date.parse(room.rotateFrom) : 0
  const [, tick] = useState(0)
  useEffect(() => {
    if (!start) return
    let timer: number
    function schedule() {
      const delay = interval - ((Date.now() - start) % interval)
      timer = window.setTimeout(() => {
        tick((n) => n + 1)
        schedule()
      }, delay)
    }
    schedule()
    return () => clearTimeout(timer)
  }, [start])
  const offset = start ? Math.max(0, Math.floor((Date.now() - start) / interval)) : 0
  const page = (Math.min(room?.listPage ?? 0, pages - 1) + offset) % pages
  const first = page * size
  return { active, popular, page, pages, first, count: items.length, rows: items.slice(first, first + size) }
}
