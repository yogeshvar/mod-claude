export type HubVerdict =
  | 'running'
  | 'queued'
  | 'blocked'
  | 'committed'
  | 'uncommitted'
  | 'no-changes'
  | 'failed'
  | 'done'

export type HubJob = {
  id: string
  agent: string
  state: string
  verdict: HubVerdict
  task?: string
  repo?: string
  branch?: string
  started?: number | null
  finished?: number | null
  last?: string
  blocked?: string | null
  commits?: number | null
  files?: number | null
  dirty?: number | null
  error?: string | null
  exitCode?: number | null
}

export type HubSnapshot = {
  now: number
  jobs: HubJob[]
  problem?: string
}

declare module 'claude-code' {
  interface PluginState {
    'hub-jobs': { snapshot: Shaped<HubSnapshot> }
  }
}
