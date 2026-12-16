declare module "@atech/utils/cases.js" {
  export interface CaseIndex { tree: { version: number; nodes: any[] }; root: any; directory(parent: any, name: string, key?: any): any; leaf(parent: any, target: any): void; resolve(paths: string[][]): any[] }
  export function executionNodes(nodes: any[], selectedPaths: Set<string>, scope?: string): any[]
  export function executionCaseNodeIds(nodes: any[]): string[]
}
declare module "@atech/utils/time.js" {
  export interface Deadline { timeoutMs: number; elapsedMs(): number; remainingMs(limit?: number): number; sleep(intervalMs: number): void; restart(): void }
}
declare module "@atech/utils/wait.js" {
  export interface PollerOptions { intervalMs?: number; debug?: (message: string) => void; isFatal?: (error: any) => boolean }
}
