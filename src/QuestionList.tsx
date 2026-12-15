import { Component, type ReactNode } from 'react'
import type { Question } from './api'
import { animate, reducedMotion } from './motion'

type Props = {
  items: Question[]
  children: ReactNode
  start?: number
}

type Positions = Map<number, number>

// Read the actual on-screen positions before React moves the nodes. This also
// captures a partially completed sort, wrapped text and the current scroll.
export class QuestionList extends Component<Props> {
  private list: HTMLElement | null = null
  private motions: Animation[] = []
  private attach = (node: HTMLElement | null) => {
    this.list = node
  }

  private visible(items: Question[]) {
    const positions: Positions = new Map()
    if (!this.list || reducedMotion.matches) return positions
    for (let i = 0; i < items.length; i++) {
      const { top, bottom } = this.list.children[i].getBoundingClientRect()
      if (top > innerHeight) break
      if (bottom >= 0) positions.set(items[i].id, top)
    }
    return positions
  }

  getSnapshotBeforeUpdate(prev: Props) {
    const { items } = this.props
    if (items.length === prev.items.length && items.every((q, i) => q.id === prev.items[i].id)) return null
    return this.visible(prev.items)
  }

  componentDidMount() {
    this.move(new Map())
  }

  componentDidUpdate(prev: Props, _state: unknown, before: Positions | null) {
    if (before) this.move(before, prev.items)
  }

  private move(before: Positions, previous?: Question[]) {
    this.motions.forEach((motion) => motion.cancel())
    this.motions = []
    if (!this.list || reducedMotion.matches) return
    const { items, start } = this.props
    const indices = new Map(previous?.map((q, i) => [q.id, i]))
    const introDelay = !previous && start === undefined ? 115 : 0
    const after = this.visible(items)
    let entering = 0
    for (let i = 0; i < items.length; i++) {
      const { id } = items[i]
      const top = after.get(id)
      if (top === undefined || top === before.get(id)) continue
      const from = indices.get(id)
      const fresh = from === undefined
      const delta = (before.get(id) ?? top) - top
      // A long jump across many rows would obscure unrelated questions.
      const local =
        !fresh && Math.abs(from - i) <= 1 && delta !== 0 && Math.abs(delta) <= Math.min(320, innerHeight * 0.45)
      const dy = local ? delta : !fresh && from < i ? -12 : 12
      const opacity = fresh ? 0 : local ? 1 : 0.72
      const zIndex = local && dy > 0 ? 1 : 0
      const motion = animate(
        this.list.children[i],
        [
          { transform: `translateY(${dy}px)`, opacity, zIndex },
          { transform: 'none', opacity: 1, zIndex },
        ],
        local ? 400 : 340,
        fresh ? introDelay + Math.min(entering++, 4) * 32 : 0,
      )
      if (motion) this.motions.push(motion)
    }
  }

  render() {
    const { children, start } = this.props
    return start === undefined ? (
      <div className="stack" ref={this.attach}>{children}</div>
    ) : (
      <ol className="stage-list" ref={this.attach} start={start}>{children}</ol>
    )
  }
}
