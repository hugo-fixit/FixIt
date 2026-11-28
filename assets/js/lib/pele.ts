import type { DiagramInstance, PeleConfig } from './diagram-types'
import { DiagramPolicyError } from './diagram-types'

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

let sequence = 0

function exportSvg(svg: SVGSVGElement, originalStyle: string): SVGSVGElement {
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

export async function renderPele(host: HTMLElement, source: string, config: PeleConfig, requestRefresh: () => void): Promise<DiagramInstance> {
  const idPrefix = `fixit-pele-${++sequence}`
  let lastWidth: number | undefined
  let lastFont: string | undefined
  let lastMonoFont: string | undefined
  let pendingFonts: Promise<FontFaceSet> | undefined
  let originalStyle = ''

  const refresh = async () => {
    const maxWidth = host.clientWidth
    if (!maxWidth || host.closest('[hidden], [aria-hidden="true"]') || getComputedStyle(host).visibility === 'hidden')
      return

    const style = getComputedStyle(host)
    const fontFamily = config.fontFamily || style.fontFamily
    const fontFamilyMono = style.getPropertyValue('--fi-code-font-family').trim() || undefined
    if (maxWidth === lastWidth && fontFamily === lastFont && fontFamilyMono === lastMonoFont)
      return

    const pele: PeleModule = await import(new URL(config.cdn, document.baseURI).href)
    try {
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
      originalStyle = svg.getAttribute('style') ?? ''
      host.replaceChildren(svg)
      lastWidth = maxWidth
      lastFont = fontFamily
      lastMonoFont = fontFamilyMono

      // Layout starts downloads for the faces actually used by the SVG, including styled labels.
      svg.getBoundingClientRect()
      const fonts = host.ownerDocument.fonts
      if (fonts?.status === 'loading' && pendingFonts !== fonts.ready) {
        const ready = fonts.ready
        pendingFonts = ready
        void ready.then(() => {
          if (pendingFonts !== ready || !host.isConnected)
            return
          pendingFonts = undefined
          pele.forgetTextWidths()
          lastWidth = undefined
          requestRefresh()
        })
      }
    }
    catch (error) {
      if (error instanceof RangeError || (error instanceof Error && 'code' in error && error.code === 'limit'))
        throw new DiagramPolicyError(error.message, { cause: error })
      throw error
    }
  }

  await refresh()
  return {
    refresh,
    exportSvg: svg => exportSvg(svg, originalStyle),
  }
}
