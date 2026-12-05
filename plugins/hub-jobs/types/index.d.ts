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
  worktree?: string
  started?: number | null
  finished?: number | null
  last?: string
  log?: string[]
  blocked?: string | null
  commits?: number | null
  files?: number | null
  dirty?: number | null
  error?: string | null
  exitCode?: number | null
}

export type HubAgent = { name: string; maxParallel: number }

export type HubSnapshot = {
  now: number
  jobs: HubJob[]
  agents?: HubAgent[]
  problem?: string
}

declare module 'claude-code' {
  interface PluginState {
    'hub-jobs': {
      snapshot: Shaped<HubSnapshot>
      selected: Shaped<string>
      notice: Shaped<string>
    }
  }
}
