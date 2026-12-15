export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

export function animate(element: Element, frames: Keyframe[], duration: number, delay = 0) {
  if (!element.animate || reducedMotion.matches) return
  return element.animate(frames, {
    duration,
    delay,
    fill: 'backwards',
    easing: 'cubic-bezier(0.22, 0.8, 0.25, 1)',
  })
}
