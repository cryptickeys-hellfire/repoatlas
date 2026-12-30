const EASE = 'cubic-bezier(.16, 1, .3, 1)'

/**
 * Draws each section's rule and lifts its contents into place, the first time it is seen.
 * Nothing is hidden in the stylesheet, so a section can never be left invisible.
 */
export function playEntrance(root: HTMLElement) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const enter = (panel: Element, order: number) => {
    const delay = Math.min(order, 4) * 80
    panel.animate({ backgroundSize: ['0 2px', '100% 2px'] }, { duration: 900, delay, easing: EASE, fill: 'backwards' })
    for (const child of panel.children) child.animate({ opacity: [0, 1], translate: ['0 24px', '0 0'] }, { duration: 700, delay: delay + 60, easing: EASE, fill: 'backwards' })
  }
  const later: Element[] = []
  let order = 0
  // Sections already on screen start before the first paint, so they don't flash.
  for (const panel of root.querySelectorAll('.panel')) { if (panel.getBoundingClientRect().top < window.innerHeight) enter(panel, order++); else later.push(panel) }
  const observer = new IntersectionObserver((entries) => entries.filter((entry) => entry.isIntersecting).forEach((entry, index) => { observer.unobserve(entry.target); enter(entry.target, index) }))
  later.forEach((panel) => observer.observe(panel))
  return () => observer.disconnect()
}
