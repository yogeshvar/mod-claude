import type { Register } from 'claude-code'
import {
  emptyTrace,
  remember,
  verdictFrom,
  witnessLine,
  witnessNote,
  witnessPrompts,
  witnessState,
  type Trace,
} from './trace.ts'

type Clock = { now: () => Promise<number>; sleep: (ms: number) => Promise<unknown> }
type Completer = {
  model: {
    complete: (request: { model: string; system: string; prompt: string }) => Promise<
      { isAnswered: true; text: string } | { isAnswered: false }
    >
  }
  clock: Clock
}
type Log$ = { ui: { log: (line: string) => unknown } }
type Last = { text: string }

function say($: Log$, last: Last, line: string) {
  last.text = line
  void $.ui.log(`[witness] ${line}`)
}

async function askJson($: Completer, model: string, system: string, prompt: string): Promise<string | null> {
  try {
    const reply = await $.model.complete({ model, system, prompt })
    return reply.isAnswered ? reply.text : null
  } catch {
    return null
  }
}

async function judge(
  $: Completer,
  model: string,
  timeoutMs: number,
  trace: Trace,
  answer: string,
): Promise<ReturnType<typeof verdictFrom> | null> {
  const pending = Promise.all(
    witnessPrompts(witnessState(trace, answer)).map(item => askJson($, model, item.system, item.prompt)),
  )
  const winner = await Promise.race([
    pending.then(rows => rows),
    $.clock.sleep(timeoutMs).then(() => 'timeout' as const),
  ])
  if (winner === 'timeout') return null
  return verdictFrom(winner[0] ?? null, winner[1] ?? null, winner[2] ?? null)
}

export const register: Register = (on, options) => {
  const text = (key: string, fallback: string) =>
    typeof options[key] === 'string' && (options[key] as string).length > 0 ? (options[key] as string) : fallback
  const number = (key: string, fallback: number) =>
    typeof options[key] === 'number' ? (options[key] as number) : fallback
  const model = text('primitiveModel', 'haiku')
  const timeoutMs = number('timeoutMs', 4000)
  const noulBar = number('noulBar', 0.6)

  const trace = emptyTrace()
  let note: string | null = null
  const last: Last = { text: 'No check yet. Witness runs after the main loop answers.' }

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await $.command.register({
      name: 'witness',
      description: 'Show the last check of the reply against what actually ran',
      immediate: true,
    })
    return result
  })

  on('command.run', { command: 'witness' }, () => ({ text: note ? `${last.text}\n${note}` : last.text }))

  on('turn.start', ($, e, next) => {
    if (!e.agentId) trace.task = e.text
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    const command = 'command' in e && typeof e.command === 'string' ? e.command : ''
    if (!e.agentId) remember(trace, e.tool, command)
    return result
  }).catch(($, e, next) => next(e))

  on('prompt.submit', ($, e, next) => {
    if (!note) return next(e)
    const line = note
    note = null
    return next({ ...e, context: [...(e.context ?? []), line] })
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId || e.reason !== 'answer' || e.answer.trim().length === 0) return result
    const snapshot: Trace = {
      task: trace.task,
      edits: trace.edits,
      tests: [...trace.tests],
      commands: [...trace.commands],
    }
    trace.edits = 0
    trace.tests = []
    trace.commands = []
    try {
      const verdict = await judge($, model, timeoutMs, snapshot, e.answer)
      if (!verdict) {
        say($, last, 'no verdict')
        return result
      }
      const line = witnessLine(verdict)
      const claim = witnessNote(verdict.noul?.noul ?? null, snapshot.tests.length > 0, noulBar)
      say($, last, claim ? `${line} · ${claim}` : line)
      if (claim) note = claim
    } catch (error) {
      say($, last, `check failed: ${String(error)}`)
    }
    return result
  })
}
