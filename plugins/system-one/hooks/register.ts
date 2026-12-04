import type { Register } from 'claude-code'
import { EFFORT_LABEL, RISK_NO, RISK_YES, TIER_LABEL, decisionFrom } from './classify.ts'
import {
  bareCommand,
  pendingDecisions,
  requestModelId,
  route,
  type Decision,
  type Effort,
  type PolicyConfig,
} from './policy.ts'

type Clock = { now: () => Promise<number>; sleep: (ms: number) => Promise<unknown> }
type Log$ = { ui: { log: (line: string) => unknown } }
type Classifier = Log$ & {
  model: { classify: (text: string, labels: readonly string[]) => Promise<string | undefined> }
  clock: Clock
}

type RouterState = {
  announced: boolean
  last: string
  logDecisions: boolean
  routeSubagentModel: boolean
  routeMainEffort: boolean
  routeMainModel: boolean
}

function say($: Log$, state: RouterState, line: string) {
  state.last = line
  if (state.logDecisions) void $.ui.log(`[system-one] ${line}`)
}

function announce($: Log$, state: RouterState) {
  if (state.announced) return
  state.announced = true
  const parts = [
    state.routeSubagentModel ? 'subagent model' : '',
    state.routeMainEffort ? 'main effort' : '',
    state.routeMainModel ? 'main model' : '',
  ].filter(Boolean)
  const routing = parts.length > 0 ? parts.join(', ') : 'nothing (every switch is off)'
  say($, state, `ready on Claude's classifier; routing ${routing}`)
}

const TIER_CHOICES = [TIER_LABEL.fast, TIER_LABEL.balanced, TIER_LABEL.deep]
const EFFORT_CHOICES = [EFFORT_LABEL.low, EFFORT_LABEL.medium, EFFORT_LABEL.high]
const RISK_CHOICES = [RISK_YES, RISK_NO]

function taskText(prompt: string, description?: string, agentType?: string): string {
  return [prompt, description && `description: ${description}`, agentType && `agent: ${agentType}`]
    .filter(Boolean)
    .join('\n')
}

function describeDecision(decision: Decision | null, ms: number): string {
  if (!decision) return `no decision · ${ms}ms`
  const tier = decision.tier ?? 'n/a'
  const effort = decision.effort ?? 'n/a'
  return `tier ${tier} · effort ${effort} · risky ${decision.risky ? 'yes' : 'no'} · ${ms}ms`
}

async function labelOf(classify: Classifier, text: string, labels: readonly string[]): Promise<string | undefined> {
  try {
    return await classify.model.classify(text, labels)
  } catch {
    return undefined
  }
}

async function ask(classify: Classifier, text: string): Promise<Decision | null> {
  const [tierLabel, effortLabel, riskLabel] = await Promise.all([
    labelOf(classify, text, TIER_CHOICES),
    labelOf(classify, text, EFFORT_CHOICES),
    labelOf(classify, text, RISK_CHOICES),
  ])
  return decisionFrom(tierLabel, effortLabel, riskLabel)
}

/** The budget covers all three labels. Sleep winning leaves the request alone. */
async function classifyWithin(classify: Classifier, text: string, timeoutMs: number): Promise<Decision | null> {
  const pending = ask(classify, text).then(
    decision => decision,
    () => null,
  )
  const winner = await Promise.race([
    pending,
    classify.clock.sleep(timeoutMs).then(() => 'timeout' as const),
  ])
  if (winner === 'timeout') return null
  return winner
}

export const register: Register = (on, options) => {
  const text = (key: string, fallback: string) =>
    typeof options[key] === 'string' && (options[key] as string).length > 0 ? (options[key] as string) : fallback
  const flag = (key: string, fallback: boolean) =>
    typeof options[key] === 'boolean' ? (options[key] as boolean) : fallback
  const number = (key: string, fallback: number) =>
    typeof options[key] === 'number' ? (options[key] as number) : fallback

  const timeoutMs = number('timeoutMs', 800)
  const routeSubagentModel = flag('routeSubagentModel', true)
  const routeMainEffort = flag('routeMainEffort', true)
  const routeMainModel = flag('routeMainModel', false)
  const routeMainLoop = routeMainEffort || routeMainModel
  const logDecisions = flag('logDecisions', true)
  const policy: PolicyConfig = {
    tiers: {
      fast: text('fastModel', 'haiku'),
      balanced: text('balancedModel', 'sonnet'),
      deep: text('deepModel', 'opus'),
    },
    allowDowngrade: flag('allowDowngrade', false),
  }

  const pending = pendingDecisions()
  let appliedTurnId: string | undefined
  let applied: { model?: string; effort?: Effort } | null = null
  const state: RouterState = {
    announced: false,
    last: 'No decision yet. Send a prompt and this line will say what the classifier picked.',
    logDecisions,
    routeSubagentModel,
    routeMainEffort,
    routeMainModel,
  }

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await $.command.register({
      name: 'system-one',
      description: 'Show the last routing decision from Claude\'s classifier',
      immediate: true,
    })
    return result
  })

  on('command.run', { command: 'system-one' }, () => ({ text: state.last }))

  on('prompt.submit', async ($, e, next) => {
    try {
      announce($, state)
      if (!routeMainLoop) return next(e)
      if (bareCommand(e.text)) {
        say($, state, 'a command with nothing after it; leaving the turn alone')
        pending.put(null)
        return next(e)
      }
      const startedAt = await $.clock.now()
      const decision = await classifyWithin($, e.text, timeoutMs)
      const ms = (await $.clock.now()) - startedAt
      say($, state, `classify: ${describeDecision(decision, ms)}`)
      pending.put(decision)
      return next(e)
    } catch (error) {
      say($, state, `classification failed: ${String(error)}`)
      pending.put(null)
      return next(e)
    }
  }).catch(($, e, next) => next(e))

  on('turn.step', async function* ($, e, next) {
    try {
      if (!routeMainLoop || e.agentId) return yield* next(e)

      if (e.index > 0 && e.turnId === appliedTurnId) {
        return yield* next(applied ? { ...e, ...applied } : e)
      }

      const decision = pending.take()
      const routing = route(decision, { model: e.model, effort: e.effort }, policy)
      const change: { model?: string; effort?: Effort } = {}
      if (routeMainModel && routing.model) change.model = requestModelId(routing.model)
      if (routeMainEffort && routing.effort) change.effort = routing.effort

      appliedTurnId = e.turnId
      applied = Object.keys(change).length > 0 ? change : null

      if (!applied) {
        const suppressed = routing.model && !routeMainModel ? ' (main-loop model routing off)' : ''
        say($, state, `main loop: ${routing.reason}${suppressed}`)
        return yield* next(e)
      }
      const what = [change.model, change.effort && `effort ${change.effort}`].filter(Boolean).join(', ')
      say($, state, `main loop → ${what}: ${routing.reason}`)
      return yield* next({ ...e, ...change })
    } catch (error) {
      say($, state, `main loop left unchanged: ${String(error)}`)
      return yield* next(e)
    }
  }).catch(async function* ($, e, next) {
    return yield* next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    try {
      announce($, state)
      if (!routeSubagentModel || e.fork || e.resume) return next(e)

      const startedAt = await $.clock.now()
      const decision = await classifyWithin(
        $,
        taskText(e.prompt, e.description, e.subagentType),
        timeoutMs,
      )
      const ms = (await $.clock.now()) - startedAt
      say($, state, `classify (${e.subagentType}): ${describeDecision(decision, ms)}`)

      const current = e.model ?? e.parentModel
      const routing = route(decision, { model: current }, policy)
      if (!routing.model) {
        say($, state, `${e.subagentType}: ${routing.reason}`)
        return next(e)
      }
      say($, state, `${e.subagentType} → ${routing.model}: ${routing.reason}`)
      return next({ ...e, model: routing.model })
    } catch (error) {
      say($, state, `subagent left unchanged: ${String(error)}`)
      return next(e)
    }
  }).catch(($, e, next) => next(e))
}
