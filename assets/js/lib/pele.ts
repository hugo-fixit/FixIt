import type { PeleConfig } from '../types'

interface PeleModule {
  forgetTextWidths: () => void
  render: (source: string, options: {
    idPrefix: string
    maxWidth: number
    autoDirection?: boolean
    fontFamily: string
    fontFamilyMono?: string
  }) => { svg: string }
}

const originalStyles = new WeakMap<SVGSVGElement, string>()
let sequence = 0

export function exportPeleSvg(svg: SVGSVGElement): SVGSVGElement {
  const originalStyle = originalStyles.get(svg) ?? ''
  const copy = svg.cloneNode(true) as SVGSVGElement
  copy.setAttribute('style', originalStyle)
  copy.removeAttribute('transform')
  copy.style.removeProperty('max-width')
  copy.style.removeProperty('height')

  const originals = [
    svg,
    ...svg.querySelectorAll<SVGElement>('*'),
  ]
  const copies = [
    copy,
    ...copy.querySelectorAll<SVGElement>('*'),
  ]
  copies.forEach((element, index) => {
    const style = getComputedStyle(originals[index])
    for (const { name, value } of element.attributes) {
      if (name !== 'style' && value.includes('var(')) {
        const resolved = style.getPropertyValue(name)
        if (resolved)
          element.setAttribute(name, resolved)
      }
    }
    for (const key of Array.from(element.style)) {
      if (key.startsWith('--'))
        element.style.removeProperty(key)
      else if (element.style.getPropertyValue(key).includes('var('))
        element.style.setProperty(key, style.getPropertyValue(key))
    }
  })

  const background = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  const bounds = svg.viewBox.baseVal
  for (const key of ['x', 'y', 'width', 'height'] as const)
    background.setAttribute(key, String(bounds[key]))
  background.setAttribute('fill', getComputedStyle(svg).backgroundColor)
  background.setAttribute('aria-hidden', 'true')
  copy.prepend(background)
  return copy
}

export async function renderPele(container: HTMLElement, source: string, config: PeleConfig, onRender: (svg: SVGSVGElement) => void) {
  const pele: PeleModule = await import(config.cdn)
  if (!container.hasAttribute('data-mermaid-observed') || !container.clientWidth)
    return
  const idPrefix = `fixit-pele-${++sequence}`
  const host = document.createElement('div')
  host.className = 'pele-output'
  let lastWidth = 0
  let lastFont = ''
  let lastMonoFont: string | undefined
  let pendingFonts: Promise<FontFaceSet> | undefined

  function refresh() {
    const maxWidth = container.clientWidth
    if (!maxWidth || !container.isConnected)
      return
    const style = getComputedStyle(container)
    const fontFamily = config.fontFamily || style.fontFamily
    const fontFamilyMono = style.getPropertyValue('--fi-code-font-family').trim() || undefined
    if (maxWidth === lastWidth && fontFamily === lastFont && fontFamilyMono === lastMonoFont)
      return

    const result = pele.render(source, {
      idPrefix,
      maxWidth,
      autoDirection: config.autoDirection,
      fontFamily,
      fontFamilyMono,
    })
    const fragment = document.createElement('template')
    fragment.innerHTML = result.svg
    const svg = fragment.content.firstElementChild
    if (!(svg instanceof SVGSVGElement))
      throw new TypeError('Pele did not return an SVG diagram')
    originalStyles.set(svg, svg.getAttribute('style') ?? '')
    if (!host.parentElement) {
      container.querySelectorAll(':scope > pre').forEach(layer => layer.remove())
      container.prepend(host)
    }
    host.replaceChildren(svg)
    onRender(svg)
    lastWidth = maxWidth
    lastFont = fontFamily
    lastMonoFont = fontFamilyMono

    svg.getBoundingClientRect()
    const fonts = document.fonts
    if (fonts.status === 'loading' && pendingFonts !== fonts.ready) {
      const ready = fonts.ready
      pendingFonts = ready
      void ready.then(() => {
        if (pendingFonts !== ready || !host.isConnected)
          return
        pendingFonts = undefined
        pele.forgetTextWidths()
        lastWidth = 0
        update()
      })
    }
  }

  function update() {
    try {
      refresh()
    }
    catch (error) {
      console.warn('FixIt Pele refresh failed:', error)
    }
  }

  refresh()
  const observer = new ResizeObserver(update)
  observer.observe(container)
  return {
    refresh: update,
    destroy() {
      pendingFonts = undefined
      observer.disconnect()
    },
  }
}
