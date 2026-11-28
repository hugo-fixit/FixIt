export type DiagramEngine = 'mermaid' | 'pele'

export interface PeleConfig {
  cdn: string
  autoDirection?: boolean
  fontFamily?: string
}

export interface DiagramsConfig {
  engines: DiagramEngine[]
  pele: PeleConfig
}

export interface DiagramInstance {
  refresh: () => Promise<void>
  preparePrint?: () => Promise<void>
  exportSvg?: (svg: SVGSVGElement) => SVGSVGElement
}

export class DiagramPolicyError extends Error {}
