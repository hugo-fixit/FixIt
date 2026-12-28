const USER_INTERACTION_EVENTS = [
  'wheel',
  'touchstart',
  'keydown',
  'pointerdown',
] as const
const STABILIZE_TIMEOUT = 10000

let initialized = false

/**
 * Keep the URL hash target aligned while lazy content (Mermaid diagrams,
 * images, fonts) changes page layout after the browser jumps to the anchor.
 *
 * The browser scrolls to the fragment before lazy content renders; when a
 * diagram above the target expands, the scroll offset becomes stale. Re-align
 * on body size changes until layout settles, the user takes over, or timeout.
 */
export function initHashScroll(): void {
  if (initialized)
    return
  initialized = true

  let $target: HTMLElement | null = null
  let resizeObserver: ResizeObserver | null = null
  let timeoutId: number | null = null

  const stop = () => {
    $target = null
    resizeObserver?.disconnect()
    resizeObserver = null
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId)
      timeoutId = null
    }
    USER_INTERACTION_EVENTS.forEach(type => window.removeEventListener(type, stop))
  }

  const align = (behavior: ScrollBehavior) => {
    if (!$target?.isConnected || !$target.getClientRects().length)
      return
    const marginTop = Number.parseFloat(getComputedStyle($target).scrollMarginTop) || 0
    const top = window.scrollY + $target.getBoundingClientRect().top - marginTop
    if (Math.abs(top - window.scrollY) > 1)
      window.scrollTo({ top, behavior })
  }

  const start = (hash: string, behavior: ScrollBehavior) => {
    stop()
    let id = hash.startsWith('#')
      ? hash.slice(1)
      : hash
    if (!id)
      return
    try {
      id = decodeURIComponent(id)
    }
    catch {
      // Fall back to the raw fragment when it is not valid percent-encoding.
    }
    $target = document.getElementById(id)
    if (!$target)
      return
    // Initial fragment navigation should jump immediately; hashchange already
    // starts a native smooth scroll, so only re-align smoothly on layout shifts.
    if (behavior === 'instant')
      align(behavior)
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => align(behavior))
      resizeObserver.observe(document.body)
    }
    USER_INTERACTION_EVENTS.forEach(type => window.addEventListener(type, stop, { passive: true }))
    timeoutId = window.setTimeout(stop, STABILIZE_TIMEOUT)
  }

  const scrollBehavior: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'instant'
    : 'smooth'

  start(location.hash, 'instant')
  window.addEventListener('hashchange', () => start(location.hash, scrollBehavior))
}
