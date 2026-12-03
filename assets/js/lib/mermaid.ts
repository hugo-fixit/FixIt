import type { MermaidConfig, MermaidRuntimeModule } from '../types/third-party'
import type { DiagramInstance } from './diagram-types'
import { isDarkMode } from '../utils/theme'

let runtime: Promise<MermaidRuntimeModule> | undefined
let renderQueue = Promise.resolve()
let nextId = 0

async function loadModule<T>(url: string): Promise<T> {
  const mod = await import(url)
  return mod.default ?? mod
}

async function loadMermaid(config: MermaidConfig): Promise<MermaidRuntimeModule> {
  const mermaid = await loadModule<MermaidRuntimeModule>(config.cdn || 'https://cdn.jsdelivr.net/npm/mermaid/dist/mermaid.esm.min.mjs')
  mermaid.startOnLoad = false

  if (config.zenuml && mermaid.registerExternalDiagrams) {
    try {
      await mermaid.registerExternalDiagrams([await loadModule(config.zenuml)])
    }
    catch (error) {
      console.warn('FixIt Mermaid ZenUML registration failed:', error)
    }
  }
  if (config.layoutLoaders?.length && mermaid.registerLayoutLoaders) {
    const urls = [
      ...new Set(config.layoutLoaders),
    ]
    const results = await Promise.allSettled(urls.map(url => loadModule<unknown>(url)))
    for (const [index, result] of results.entries()) {
      try {
        if (result.status === 'rejected')
          throw result.reason
        const loaders = result.value
        mermaid.registerLayoutLoaders(Array.isArray(loaders)
          ? loaders
          : [loaders])
      }
      catch (error) {
        console.warn('FixIt Mermaid layout loader failed:', urls[index], error)
      }
    }
  }

  window.mermaid = mermaid
  return mermaid
}

function withRenderLock(task: () => Promise<void>): Promise<void> {
  renderQueue = renderQueue.then(task, task)
  return renderQueue
}

export async function renderMermaid(host: HTMLElement, source: string, config: MermaidConfig): Promise<DiagramInstance> {
  const mermaid = await (runtime ??= loadMermaid(config))
  const layers = document.createElement('div')
  layers.className = 'mermaid-layers'

  function createLayer(className: string, theme: string, darkMode = false) {
    const element = document.createElement('div')
    element.className = className
    layers.append(element)

    let rendered: Promise<void> | undefined
    const render = () => rendered ??= withRenderLock(async () => {
      mermaid.initialize({
        startOnLoad: false,
        suppressErrorRendering: true,
        theme,
        darkMode,
        ...(config.securityLevel && { securityLevel: config.securityLevel }),
        ...(config.look && { look: config.look }),
        ...(config.layout && { layout: config.layout }),
        ...(config.fontFamily && { fontFamily: config.fontFamily, altFontFamily: config.fontFamily }),
      })

      const target = document.createElement('div')
      target.className = 'mermaid-render-target'
      if (host.clientWidth)
        target.style.width = `${host.clientWidth}px`
      document.body.append(target)
      try {
        const result = await mermaid.render(`fixit-mermaid-${++nextId}`, source, target)
        if (!result.svg?.trim())
          throw new Error('Mermaid returned an empty diagram')
        element.innerHTML = result.svg
        element.dataset.processed = 'true'
        try {
          result.bindFunctions?.(element)
        }
        catch (error) {
          console.warn('FixIt Mermaid interaction binding failed:', error)
        }
      }
      finally {
        target.remove()
      }
    }).catch((error) => {
      rendered = undefined
      throw error
    })
    return { element, render }
  }

  const [lightTheme = 'default', darkTheme = lightTheme] = config.themes ?? ['default', 'dark']
  const light = createLayer('mermaid', lightTheme)
  const dark = createLayer('mermaid-dark', darkTheme, true)
  const neutral = createLayer('mermaid-neutral', 'neutral')
  const screenLayer = () => isDarkMode()
    ? dark
    : light
  const refresh = async () => {
    const active = screenLayer()
    await active.render()
    light.element.classList.toggle('is-active', active === light)
    dark.element.classList.toggle('is-active', active === dark)
  }

  host.append(layers)
  try {
    await refresh()
    if (window.matchMedia('screen and (min-width: 961px)').matches) {
      const prepareNeutral = () => {
        if (host.isConnected && host.clientWidth)
          void neutral.render().catch(error => console.warn('FixIt Mermaid print layer unavailable:', error))
      }
      if (typeof window.requestIdleCallback === 'function')
        window.requestIdleCallback(prepareNeutral)
      else
        window.setTimeout(prepareNeutral, 80)
    }
    return { refresh, preparePrint: neutral.render }
  }
  catch (error) {
    layers.remove()
    throw error
  }
}
