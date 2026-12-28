export interface PeleConfig {
  cdn: string
  autoDirection?: boolean
  fontFamily?: string
}

export interface DiagramsConfig {
  engines: ('mermaid' | 'pele')[]
  pele?: PeleConfig
  mermaidBootstrap?: string
}

export interface MermaidConfig {
  wrapper?: boolean
  cdn?: string
  themes?: string[]
  securityLevel?: string
  handDrawn?: boolean
  htmlLabels?: boolean
  fontFamily?: string
  layout?: string
}

export interface MermaidWarning {
  code?: string
  message?: string
}

export interface MermaidRenderResult {
  svg?: string
  bindFunctions?: (element: Element) => void
  warnings?: MermaidWarning[]
}

export type MermaidRenderErrorSvg = (error: unknown, options?: { version?: string }) => string

export interface MermaidRenderOptions {
  config?: Record<string, unknown>
}

export interface MermaidPreloadRequest {
  types?: string[]
  themes?: string[]
}

export interface MermaidRuntimeModule {
  initialize: (config: Record<string, unknown>) => void
  render: (id: string, source: string, options?: MermaidRenderOptions) => Promise<MermaidRenderResult>
  detectType?: (text: string) => string
  preload?: (request: MermaidPreloadRequest) => Promise<void>
}

export interface MermaidModuleExports {
  default?: MermaidRuntimeModule
  renderErrorSvg?: MermaidRenderErrorSvg
}

export interface MermaidRuntime {
  mermaid: MermaidRuntimeModule
  config: MermaidConfig
  renderErrorSvg?: MermaidRenderErrorSvg
}

export interface PanzoomTransform {
  x: number
  y: number
  scale: number
}

export interface PanzoomInstance {
  destroy: () => void
  getPan: () => { x: number, y: number }
  getScale: () => number
  pan: (x: number, y: number, options?: { animate?: boolean, force?: boolean }) => void
  zoom: (scale: number, options?: { animate?: boolean, force?: boolean }) => void
  zoomIn: (options?: { animate?: boolean }) => void
  zoomOut: (options?: { animate?: boolean }) => void
  zoomWithWheel: (event: WheelEvent) => void
  reset: (options?: { animate?: boolean }) => void
}
