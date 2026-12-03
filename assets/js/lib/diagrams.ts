import type { TabContainerChangedEvent } from '../types'
import type { MermaidConfig } from '../types/third-party'
import type { DiagramInstance, DiagramsConfig } from './diagram-types'
import { eventBus } from '../core/event-bus'
import { bindDiagramControls } from './diagram-controls'
import { DiagramPolicyError } from './diagram-types'
import { renderMermaid } from './mermaid'
import { renderPele } from './pele'

function setupDiagrams(config: DiagramsConfig, mermaid: MermaidConfig) {
  const selector = '[data-diagram-source="mermaid"]'
  const diagrams = new WeakMap<Element, { refresh: () => Promise<void>, preparePrint: () => Promise<void>, destroy: () => void }>()
  const visible = new Set<Element>()
  const print = window.matchMedia('print')
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && diagrams.has(target)) {
        visible.add(target)
        diagrams.get(target)?.refresh()
      }
      else {
        visible.delete(target)
      }
    }
  }, { rootMargin: '200px 0px' })
  const resize = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (visible.has(target))
        diagrams.get(target)?.refresh()
    }
  })

  function attach(container: HTMLElement) {
    if (diagrams.has(container))
      return
    const source = container.querySelector('.diagram-source')?.textContent?.trim()
    const output = container.querySelector<HTMLElement>('.diagram-output')
    if (!source || !output)
      return

    let instance: DiagramInstance | undefined
    let nextEngine = 0
    let running: Promise<void> | undefined
    let pending = false
    const controls = bindDiagramControls(container, () => instance, refresh)
    const canRender = () => diagrams.has(container) && !print.matches && output.clientWidth > 0
      && !container.closest('[hidden], [aria-hidden="true"]') && getComputedStyle(container).visibility !== 'hidden'

    const render = async () => {
      if (instance)
        return instance.refresh()
      while (nextEngine < config.engines.length && canRender()) {
        const engine = config.engines[nextEngine++]
        try {
          instance = engine === 'mermaid'
            ? await renderMermaid(output, source, mermaid)
            : await renderPele(output, source, config.pele, refresh)
        }
        catch (error) {
          console.warn(`FixIt ${engine} render failed:`, error)
          if (error instanceof DiagramPolicyError)
            nextEngine = config.engines.length
          if (nextEngine === config.engines.length) {
            const reason = document.createElement('samp')
            reason.textContent = error instanceof Error
              ? error.message
              : String(error)
            output.replaceChildren(reason)
          }
          continue
        }
        if (diagrams.has(container)) {
          container.dataset.engine = engine
          if (engine === 'pele')
            resize.observe(container)
        }
        return
      }
    }

    async function drain() {
      while (pending && canRender()) {
        pending = false
        try {
          await render()
          if (diagrams.has(container))
            controls?.sync()
        }
        catch (error) {
          console.warn('FixIt diagram refresh failed:', error)
        }
      }
    }

    function refresh() {
      pending = true
      return running ??= drain().finally(() => {
        running = undefined
      })
    }

    diagrams.set(container, {
      refresh,
      async preparePrint() {
        if (!canRender())
          return
        await refresh()
        if (canRender())
          await instance?.preparePrint?.()
      },
      destroy() {
        diagrams.delete(container)
        visible.delete(container)
        observer.unobserve(container)
        resize.unobserve(container)
        controls?.destroy()
      },
    })
    observer.observe(container)
  }

  const discover = (root: ParentNode) => root.querySelectorAll<HTMLElement>(selector).forEach(attach)
  discover(document)

  let printing = false
  async function printPage() {
    if (printing)
      return
    printing = true
    try {
      await Promise.allSettled(Array.from(document.querySelectorAll(selector), el => diagrams.get(el)?.preparePrint()))
      window.print()
    }
    finally {
      printing = false
    }
  }

  document.addEventListener('fixit:request-print', (event) => {
    event.preventDefault()
    void printPage()
  })
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'p' && !event.defaultPrevented && event.cancelable) {
      event.preventDefault()
      void printPage()
    }
  })
  eventBus.on('fixit:content-decrypted', ({ detail }) => discover(detail.target))
  eventBus.on('fixit:re-encrypt', () => {
    document.getElementById('content')?.querySelectorAll(selector).forEach(el => diagrams.get(el)?.destroy())
  })
  const refreshVisible = () => visible.forEach(el => diagrams.get(el)?.refresh())
  eventBus.on('fixit:switch-theme', refreshVisible)
  print.addEventListener('change', ({ matches }) => {
    if (!matches)
      refreshVisible()
  })
  document.addEventListener('tab-container-changed', (event: TabContainerChangedEvent) => {
    const panel = event.panel ?? event.detail?.relatedTarget
    panel?.querySelectorAll(selector).forEach((el) => {
      observer.unobserve(el)
      observer.observe(el)
    })
  })
}

document.addEventListener('DOMContentLoaded', () => {
  if (window.config?.diagrams && window.config.mermaid)
    setupDiagrams(window.config.diagrams, window.config.mermaid)
}, { once: true })
