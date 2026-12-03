import type { PanzoomInstance } from '../types'
import type { DiagramInstance } from './diagram-types'

export function bindDiagramControls(container: HTMLElement, getInstance: () => DiagramInstance | undefined, activate: () => void) {
  const tabs = container.closest<HTMLElement>('.diagram-tabs')
  const actions = tabs?.querySelector<HTMLElement>('.tabs-actions')
  const diagram = container.closest<HTMLElement>('.diagram-view')
  const code = tabs?.querySelector<HTMLElement>('.tabs-content > .code-block:not(.diagram-view)')
  if (!tabs || !actions || !diagram || !code)
    return undefined

  const toggleDiagram = tabs.querySelector<HTMLElement>('[data-tab="diagram"]')!
  const toggleCode = tabs.querySelector<HTMLElement>('[data-tab="code"]')!
  const buttons = Array.from(actions.children) as HTMLElement[]
  const fullscreen = code.querySelector<HTMLElement>('.code-header .fullscreen-btn')
  if (fullscreen)
    actions.append(fullscreen)

  const moved = new Map<HTMLElement, Comment>()
  let current: SVGSVGElement | undefined
  let panzoom: PanzoomInstance | undefined

  const sync = () => {
    if (window.matchMedia('print').matches || !diagram.classList.contains('active') || !getInstance())
      return
    const svg = Array.from(container.querySelectorAll<SVGSVGElement>('.diagram-output svg'))
      .find(el => !el.ownerSVGElement && el.getClientRects().length && getComputedStyle(el).visibility === 'visible')
    if (!svg || (svg === current && panzoom))
      return
    const pan = panzoom?.getPan()
    const scale = panzoom?.getScale()
    panzoom?.destroy()
    current = svg
    const next = window.Panzoom?.(svg, {
      maxScale: 6,
      minScale: 0.2,
      step: 0.1,
    })
    panzoom = next
    if (next && scale !== undefined && pan) {
      next.zoom(scale, { animate: false })
      // Panzoom applies its initial pan in a timer; restore the view after it.
      setTimeout(() => {
        if (panzoom === next)
          next.pan(pan.x, pan.y, { animate: false })
      })
    }
  }

  container.addEventListener('wheel', (event) => {
    if (event.ctrlKey && panzoom) {
      event.preventDefault()
      panzoom.zoomWithWheel(event)
    }
  }, { passive: false })

  const switchTo = (show: boolean) => {
    toggleDiagram.classList.toggle('active', show)
    toggleCode.classList.toggle('active', !show)
    diagram.classList.toggle('active', show)
    code.classList.toggle('active', !show)
    buttons.forEach((button) => {
      button.style.display = show ? '' : 'none'
    })
    if (show) {
      moved.forEach((placeholder, button) => placeholder.replaceWith(button))
      moved.clear()
      activate()
    }
    else {
      for (const button of code.querySelectorAll<HTMLElement>('.code-header .action-btn, .copy-icon-btn')) {
        const placeholder = document.createComment('')
        button.replaceWith(placeholder)
        moved.set(button, placeholder)
        actions.insertBefore(button, fullscreen)
      }
    }
  }
  toggleDiagram.addEventListener('click', () => switchTo(true))
  toggleCode.addEventListener('click', () => switchTo(false))
  actions.querySelector('.diagram-zoom-in-btn')?.addEventListener('click', () => panzoom?.zoomIn({ animate: true }))
  actions.querySelector('.diagram-zoom-out-btn')?.addEventListener('click', () => panzoom?.zoomOut({ animate: true }))
  actions.querySelector('.diagram-reset-btn')?.addEventListener('click', () => panzoom?.reset({ animate: true }))
  actions.querySelector('.diagram-download-btn')?.addEventListener('click', () => {
    sync()
    if (!current)
      return
    const svg = getInstance()?.exportSvg?.(current) ?? current.cloneNode(true) as SVGSVGElement
    for (const key of [
      'transform',
      'transform-origin',
      'transition',
      'touch-action',
      'cursor',
      'user-select',
    ])
      svg.style.removeProperty(key)
    const url = URL.createObjectURL(new Blob([
      new XMLSerializer().serializeToString(svg),
    ], { type: 'image/svg+xml' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${(diagram.dataset.filename ?? 'mermaid.mmd').replace(/\.[^./]+$/, '')}.svg`
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  return {
    sync,
    destroy() {
      panzoom?.destroy()
      panzoom = undefined
      current = undefined
    },
  }
}
