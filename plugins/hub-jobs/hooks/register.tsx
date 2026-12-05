import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { HubJob, HubSnapshot, HubVerdict } from '../types'

const PANE = 'hub-jobs'
const TITLE = 'Hub jobs'
const POLL_MS = 3000
const LIMIT = 12

const snapshot = atom(
  { plugin: 'hub-jobs', key: 'snapshot' } as const,
  { now: 0, jobs: [] } as HubSnapshot,
  { shape: 'snapshot-1' },
)

const LOOK: Record<HubVerdict, { label: string; color: string }> = {
  running: { label: '● RUNNING', color: 'cyan' },
  queued: { label: '○ QUEUED', color: 'gray' },
  blocked: { label: '✖ BLOCKED', color: 'red' },
  failed: { label: '✖ FAILED', color: 'red' },
  committed: { label: '✔ COMMITTED', color: 'green' },
  uncommitted: { label: '◐ UNCOMMITTED', color: 'yellow' },
  'no-changes': { label: '∅ NO CHANGES', color: 'yellow' },
  done: { label: '✔ DONE', color: 'green' },
}

const isActive = (v: HubVerdict) => v === 'running' || v === 'queued'

function since(from: number | null | undefined, to: number): string {
  if (!from) return ''
  const s = Math.max(0, Math.round(to - from))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`
}

function outcome(job: HubJob): string {
  switch (job.verdict) {
    case 'committed':
      return `${job.commits} commit${job.commits === 1 ? '' : 's'}, ${job.files ?? 0} file${job.files === 1 ? '' : 's'} on ${job.branch}`
    case 'uncommitted':
      return `${job.dirty} changed file${job.dirty === 1 ? '' : 's'} left uncommitted`
    case 'no-changes':
      return 'exited without changing anything'
    case 'blocked':
      return `${job.commits ? `unfinished work saved: ${job.commits} commit${job.commits === 1 ? '' : 's'}, ${job.files ?? 0} files on ${job.branch}. ` : ''}Stopped at a permission prompt: ${job.blocked ?? ''}`
    case 'failed':
      return job.error ?? `exit code ${job.exitCode}`
    default:
      return ''
  }
}

function cut(text: string, width: number): string {
  return text.length <= width ? text : `${text.slice(0, Math.max(1, width - 1))}…`
}

let polling = false
let known: Record<string, HubVerdict> | undefined

async function poll($: EngineInterface) {
  if (polling) return
  polling = true
  try {
    const script = `${$.plugin.root}/hooks/hubstat.py`
    const r = await $.process.run(['python3', '-I', script, String(LIMIT)], { timeoutMs: 20000 })
    if (r.exitCode !== 0) {
      await update($, snapshot, s => ({ ...s, problem: r.stderr.trim().slice(-300) || `exit ${r.exitCode}` }))
      return
    }
    const next = JSON.parse(r.stdout) as HubSnapshot
    // Toast when a job leaves running/queued, so nobody has to watch the pane.
    if (known) {
      for (const job of next.jobs) {
        const before = known[job.id]
        if (before && isActive(before) && !isActive(job.verdict)) {
          $.ui.toast(`${job.agent} ${LOOK[job.verdict].label}: ${cut(outcome(job), 80)}`)
        }
      }
    }
    known = Object.fromEntries(next.jobs.map(j => [j.id, j.verdict]))
    await update($, snapshot, () => next)
    const running = next.jobs.filter(j => isActive(j.verdict)).length
    const blocked = next.jobs.filter(j => j.verdict === 'blocked' && (next.now - (j.finished ?? 0)) < 3600).length
    $.ui.status(
      running || blocked
        ? `hub: ${running} running${blocked ? `, ${blocked} blocked` : ''}`
        : undefined,
    )
  } catch (err) {
    await update($, snapshot, s => ({ ...s, problem: String(err).slice(0, 300) }))
  } finally {
    polling = false
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'hub', description: 'Show agent-hub jobs in a pane' })
    void poll($)
    $.clock.every(POLL_MS, () => poll($))
    void $.ui.open({ id: PANE, title: TITLE })

    return next(e)
  })

  on('command.run', { command: 'hub' }, async $ => {
    await poll($)
    await $.ui.open({ id: PANE, title: TITLE })

    return { text: 'Hub jobs pane opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const width = Math.max(20, (e.props?.bodyColumns ?? e.viewport?.columns ?? 60) - 2)
    const now = Date.now() / 1000
    const room = Math.max(1, Math.floor(((e.viewport?.rows ?? 24) - 3) / 4))
    const jobs = snap.jobs.slice(0, room)
    const running = snap.jobs.filter(j => isActive(j.verdict)).length

    return (
      <Box flexDirection="column">
        <Text dimColor>
          {running} running · {snap.jobs.length} recent · checked {snap.now ? since(snap.now, now) : '…'} ago
        </Text>
        {snap.problem && <Text color="red">{cut(`hub check failed: ${snap.problem}`, width)}</Text>}
        {snap.now > 0 && jobs.length === 0 && <Text dimColor>No hub jobs yet.</Text>}
        {jobs.map(job => {
          const look = LOOK[job.verdict] ?? LOOK.done
          const active = isActive(job.verdict)
          const time = active ? since(job.started, now) : since(job.started, job.finished ?? now)
          const detail = active ? job.last ?? '' : outcome(job)

          return (
            <Box flexDirection="column" marginTop={1}>
              <Text>
                <Text bold color={look.color}>{look.label}</Text>
                <Text bold> {job.agent}</Text>
                <Text dimColor> {job.repo} · {time}{active ? '' : ' total'} · {job.id}</Text>
              </Text>
              <Text dimColor>{cut(job.task ?? '', width)}</Text>
              {detail !== '' && (
                <Text color={active ? undefined : look.color}>
                  {active ? '› ' : ''}{cut(detail, width * 2)}
                </Text>
              )}
            </Box>
          )
        })}
      </Box>
    )
  })
}
