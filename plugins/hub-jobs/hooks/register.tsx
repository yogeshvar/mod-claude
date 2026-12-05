import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { HubAgent, HubJob, HubSnapshot, HubVerdict } from '../types'

const PANE = 'hub-jobs'
const TITLE = 'Hub'
const POLL_MS = 3000
const LIMIT = 12

const snapshot = atom(
  { plugin: 'hub-jobs', key: 'snapshot' } as const,
  { now: 0, jobs: [] } as HubSnapshot,
  { shape: 'snapshot-2' },
)
const selected = atom({ plugin: 'hub-jobs', key: 'selected' } as const, '', { shape: 'selected-1' })
const notice = atom({ plugin: 'hub-jobs', key: 'notice' } as const, '', { shape: 'notice-1' })

const LOOK: Record<HubVerdict, { icon: string; word: string; color: string }> = {
  running: { icon: '●', word: 'running', color: 'cyan' },
  queued: { icon: '○', word: 'queued', color: 'gray' },
  blocked: { icon: '✖', word: 'blocked', color: 'red' },
  failed: { icon: '✖', word: 'failed', color: 'red' },
  committed: { icon: '✔', word: 'committed', color: 'green' },
  uncommitted: { icon: '◐', word: 'uncommitted', color: 'yellow' },
  'no-changes': { icon: '∅', word: 'no changes', color: 'yellow' },
  done: { icon: '✔', word: 'done', color: 'green' },
}
const SUMMARY_ORDER: HubVerdict[] = ['running', 'queued', 'blocked', 'failed', 'uncommitted', 'no-changes', 'committed', 'done']

const isActive = (v: HubVerdict) => v === 'running' || v === 'queued'
const lookOf = (v: HubVerdict) => LOOK[v] ?? LOOK.done

function since(from: number | null | undefined, to: number): string {
  if (!from) return ''
  const s = Math.max(0, Math.round(to - from))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`
}

function ago(at: number | null | undefined, now: number): string {
  if (!at) return ''
  const s = Math.max(0, Math.round(now - at))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function outcome(job: HubJob): string {
  const saved = job.commits ? `${plural(job.commits, 'commit')}, ${plural(job.files ?? 0, 'file')}` : ''
  switch (job.verdict) {
    case 'committed':
      return `${saved} on ${job.branch}`
    case 'uncommitted':
      return `${plural(job.dirty ?? 0, 'changed file')} left uncommitted in the worktree`
    case 'no-changes':
      return 'exited without changing anything'
    case 'blocked':
      return `${saved ? `unfinished work saved (${saved}). ` : ''}Stopped at a permission prompt`
    case 'failed':
      return job.error ?? `exit code ${job.exitCode}`
    default:
      return ''
  }
}

function cut(text: string, width: number): string {
  return text.length <= width ? text : `${text.slice(0, Math.max(1, width - 1))}…`
}

function pad(text: string, width: number): string {
  return text.length >= width ? cut(text, width) : text + ' '.repeat(width - text.length)
}

const RECENT_S = 15 * 60

type Part = { text: string; color?: string; dim?: boolean; bold?: boolean }

/** The one-line summary, or null when nothing is running and nothing finished recently. */
function hubLine(snap: HubSnapshot, now: number): Part[] | null {
  const recent = snap.jobs.filter(
    j => isActive(j.verdict) || now - (j.finished ?? j.started ?? 0) < RECENT_S,
  )
  if (recent.length === 0 && !snap.problem) return null
  const parts: Part[] = [{ text: '⬡ hub ', color: 'cyan', bold: true }]
  if (snap.problem) parts.push({ text: '⚠ check failed ', color: 'red' })
  const counts = new Map<HubVerdict, number>()
  for (const j of recent) counts.set(j.verdict, (counts.get(j.verdict) ?? 0) + 1)
  for (const v of SUMMARY_ORDER) {
    const n = counts.get(v)
    if (n) parts.push({ text: `${LOOK[v].icon} ${n} ${LOOK[v].word}  `, color: LOOK[v].color })
  }
  const focus = recent.find(j => isActive(j.verdict)) ?? recent[0]
  if (focus) {
    const detail = isActive(focus.verdict)
      ? `${since(focus.started, now)} ${focus.last || focus.task || ''}`
      : outcome(focus) || lookOf(focus.verdict).word
    parts.push({ text: `│ ${focus.agent}: ${detail.trim()}`, dim: true })
  }
  parts.push({ text: '  /hub', dim: true })
  return parts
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
    // A toast when a job leaves running or queued, so nobody has to watch the pane.
    if (known) {
      for (const job of next.jobs) {
        const before = known[job.id]
        if (before && isActive(before) && !isActive(job.verdict)) {
          const look = lookOf(job.verdict)
          $.ui.toast(`${look.icon} ${job.agent} ${look.word}: ${cut(outcome(job), 80)}`)
        }
      }
    }
    known = Object.fromEntries(next.jobs.map(j => [j.id, j.verdict]))
    await update($, snapshot, () => next)
    const running = next.jobs.filter(j => isActive(j.verdict)).length
    const blocked = next.jobs.filter(j => j.verdict === 'blocked' && next.now - (j.finished ?? 0) < 3600).length
    $.ui.status(
      running || blocked ? `hub: ${running} running${blocked ? `, ${blocked} blocked` : ''}` : undefined,
    )
  } catch (err) {
    await update($, snapshot, s => ({ ...s, problem: String(err).slice(0, 300) }))
  } finally {
    polling = false
  }
}

async function pickedJob($: EngineInterface): Promise<HubJob | undefined> {
  const snap = await read($, snapshot)
  const id = await read($, selected)
  return snap.jobs.find(j => j.id === id) ?? snap.jobs[0]
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'hub', description: 'Show agent-hub jobs in a pane' })
    void poll($)
    $.clock.every(POLL_MS, () => poll($))
    // No pane on start: the one-line row above the prompt carries the status. /hub opens the pane.

    return next(e)
  })

  on('command.run', { command: 'hub' }, async $ => {
    await poll($)
    await $.ui.open({ id: PANE, title: TITLE })

    return {
      text: 'Hub pane opened. In a terminal at least 110 columns wide, /tui fullscreen docks it beside the chat.',
    }
  })

  on('ui.press', async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    if (e.element.startsWith('pick-')) {
      await update($, selected, () => e.element.slice('pick-'.length))
      await update($, notice, () => '')
      return { element: e.element }
    }
    if (e.element === 'close') {
      await $.ui.close({ id: PANE })
      return { element: e.element }
    }
    if (e.element === 'kill') {
      const job = await pickedJob($)
      if (!job || !isActive(job.verdict)) return { element: e.element }
      const r = await $.process
        .run(['hub', 'kill', job.id], { timeoutMs: 15000 })
        .catch(err => ({ exitCode: 1, stdout: '', stderr: String(err) }))
      await update($, notice, () =>
        r.exitCode === 0 ? `Cancelled ${job.agent} ${job.id}.` : `hub kill failed: ${cut(r.stderr.trim(), 120)}`,
      )
      await poll($)
      return { element: e.element }
    }
    return next(e)
  })

  // One line above the prompt, only while a job runs or finished in the last RECENT_S.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const snap = await read($, snapshot)
    const line = hubLine(snap, Date.now() / 1000)
    if (!line) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const room = Math.max(20, e.props.bodyColumns - 2)
    let used = 0
    const parts = line.flatMap(part => {
      const left = room - used
      if (left <= 0) return []
      const text = cut(part.text, left)
      used += text.length
      return [<Text color={part.color} dimColor={part.dim} bold={part.bold}>{text}</Text>]
    })
    return <Box flexDirection="row" paddingX={1}>{parts}</Box>
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const note = await read($, notice)
    const pickedId = await read($, selected)
    const width = Math.max(28, (e.props?.bodyColumns ?? 60) - 2)
    const inner = width - 4
    const now = Date.now() / 1000
    const rowsAvail = e.viewport?.rows ?? 30

    const jobs = snap.jobs
    const picked = jobs.find(j => j.id === pickedId) ?? jobs[0]
    const listRoom = Math.max(3, Math.min(9, rowsAvail - 22))
    const shown = jobs.slice(0, listRoom)

    // Summary chips: a count per verdict, in a fixed order.
    const counts = new Map<HubVerdict, number>()
    for (const j of jobs) counts.set(j.verdict, (counts.get(j.verdict) ?? 0) + 1)
    const chips = SUMMARY_ORDER.filter(v => counts.get(v))

    // Workers: busy slots out of max_parallel.
    const agentList: HubAgent[] =
      snap.agents && snap.agents.length > 0
        ? snap.agents
        : [...new Set(jobs.map(j => j.agent))].map(name => ({ name, maxParallel: 1 }))
    const busy = (name: string) => jobs.filter(j => j.agent === name && isActive(j.verdict)).length

    const agentCol = Math.max(8, ...jobs.map(j => j.agent.length)) + 1
    const pickedLook = picked ? lookOf(picked.verdict) : LOOK.done
    const logLines = picked ? (picked.log ?? []).slice(-Math.max(2, Math.min(6, rowsAvail - 26))) : []

    return (
      <Box flexDirection="column" paddingX={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold>agent-hub</Text>
          <Text dimColor>{snap.now ? `updated ${since(snap.now, now)} ago` : 'loading…'}</Text>
        </Box>

        <Box flexDirection="row" columnGap={2} flexWrap="wrap">
          {chips.length === 0 && <Text dimColor>no jobs in the last 24h</Text>}
          {chips.map(v => (
            <Text color={LOOK[v].color} bold={v === 'running' || v === 'blocked' || v === 'failed'}>
              {LOOK[v].icon} {counts.get(v)} {LOOK[v].word}
            </Text>
          ))}
        </Box>

        {snap.problem && <Text color="red">{cut(`⚠ hub check failed: ${snap.problem}`, width)}</Text>}

        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>WORKERS</Text>
          <Box flexDirection="row" columnGap={2} flexWrap="wrap">
            {agentList.map(a => {
              const n = busy(a.name)
              return (
                <Text>
                  <Text color={n > 0 ? 'cyan' : 'gray'}>{n > 0 ? '●' : '○'}</Text>
                  <Text bold={n > 0}> {a.name}</Text>
                  <Text dimColor>
                    {' '}
                    {n}/{a.maxParallel}
                  </Text>
                </Text>
              )
            })}
          </Box>
        </Box>

        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>
            JOBS{jobs.length > shown.length ? `  (latest ${shown.length} of ${jobs.length})` : ''}
          </Text>
          {shown.length === 0 && <Text dimColor>Start one with: hub run grok-a "..." --repo .</Text>}
          {shown.map((job, i) => {
            const look = lookOf(job.verdict)
            const isPicked = picked?.id === job.id
            const time = isActive(job.verdict) ? since(job.started, now) : ago(job.finished ?? job.started, now)
            const head = `${isPicked ? '›' : ' '}${look.icon} ${pad(job.agent, agentCol)}${pad(job.repo ?? '', 12)} `
            const tail = `${pad(look.word, 12)}${pad(time, 9)}`
            return (
              <Box flexDirection="row" justifyContent="space-between">
                <Button
                  key={`pick-${job.id}`}
                  label={cut(head + (job.task ?? ''), Math.max(12, width - tail.length - 1))}
                  hotkey={i < 9 ? String(i + 1) : undefined}
                  plain
                  dimColor={!isPicked}
                  onPress={() => undefined}
                />
                <Text color={look.color} bold={isPicked}>
                  {tail}
                </Text>
              </Box>
            )
          })}
        </Box>

        {picked && (
          <Box flexDirection="column" marginTop={1} borderStyle="round" borderColor={pickedLook.color} paddingX={1}>
            <Box flexDirection="row" justifyContent="space-between">
              <Text bold color={pickedLook.color}>
                {pickedLook.icon} {picked.agent} · {pickedLook.word.toUpperCase()}
              </Text>
              <Text dimColor>
                {isActive(picked.verdict)
                  ? `${since(picked.started, now)} so far`
                  : `took ${since(picked.started, picked.finished ?? now)}`}
              </Text>
            </Box>
            <Text dimColor>{cut(`${picked.repo} · ${picked.branch} · ${picked.id}`, inner)}</Text>
            <Text>{cut(picked.task ?? '', inner * 2)}</Text>

            {!isActive(picked.verdict) && outcome(picked) !== '' && (
              <Box marginTop={1}>
                <Text color={pickedLook.color}>{cut(outcome(picked), inner * 2)}</Text>
              </Box>
            )}
            {picked.blocked && (
              <Box flexDirection="column">
                <Text color="red">✖ refused: {cut(picked.blocked, (inner - 12) * 2)}</Text>
                <Text dimColor>allow that tool for {picked.agent} in ~/.config/agent-hub/agents.toml</Text>
              </Box>
            )}

            <Box flexDirection="column" marginTop={1}>
              <Text dimColor>{isActive(picked.verdict) ? 'LIVE OUTPUT' : 'LAST OUTPUT'}</Text>
              {logLines.length === 0 && <Text dimColor>nothing yet</Text>}
              {logLines.map((line, i) => {
                const isLast = i === logLines.length - 1
                return (
                  <Text dimColor={!isLast}>
                    {isLast && isActive(picked.verdict) ? '› ' : '  '}
                    {cut(line, (inner - 2) * 2)}
                  </Text>
                )
              })}
            </Box>
          </Box>
        )}

        {note !== '' && <Text color="yellow">{note}</Text>}

        <Box flexDirection="row" columnGap={2} marginTop={1}>
          {picked && isActive(picked.verdict) && <Button key="kill" label="cancel job" hotkey="k" plain onPress={() => undefined} />}
          <Button key="close" label="close" hotkey="x" plain onPress={() => undefined} />
          {!e.props?.isFocused && <Text dimColor>click the pane, then 1-9 to pick a job</Text>}
        </Box>
      </Box>
    )
  })
}
