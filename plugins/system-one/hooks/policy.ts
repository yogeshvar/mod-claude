export type Tier = 'fast' | 'balanced' | 'deep'
export type Effort = 'low' | 'medium' | 'high'

export type Decision = {
  tier: Tier | null
  effort: Effort | null
  risky: boolean
}

export type Tiers = Record<Tier, string>

export type PolicyConfig = {
  tiers: Tiers
  /** The classifier reports no confidence, so spending less is opt-in. */
  allowDowngrade: boolean
}

export type Routing = {
  model: string | null
  effort: Effort | null
  reason: string
}

export const TIER_ORDER: readonly Tier[] = ['fast', 'balanced', 'deep']
const EFFORT_ORDER: readonly Effort[] = ['low', 'medium', 'high']
/** Above every effort this router asks for, so a session on one of these is not pulled down. */
const ABOVE: Record<string, number> = { xhigh: EFFORT_ORDER.length, max: EFFORT_ORDER.length + 1 }

const ALIAS_IDS: Record<string, string> = {
  haiku: 'claude-haiku-4-5-20251001',
  sonnet: 'claude-sonnet-5',
  opus: 'claude-opus-5',
}

const NOTHING: Routing = { model: null, effort: null, reason: 'no decision' }

export function bareCommand(text: string): boolean {
  return /^\/[^\s/]+$/.test(text.trim())
}

/** Full id for a main-loop rewrite. An alias the Agent tool accepts is refused on turn.step. */
export function requestModelId(model: string): string {
  return ALIAS_IDS[model.trim().toLowerCase()] ?? model
}

export function rankOf(model: string, tiers: Tiers): number | null {
  const lowered = model.toLowerCase()
  for (let index = 0; index < TIER_ORDER.length; index++) {
    const tier = TIER_ORDER[index] as Tier
    const configured = tiers[tier].toLowerCase()
    if (configured && lowered.includes(configured)) return index
  }
  if (lowered.includes('haiku')) return 0
  if (lowered.includes('sonnet')) return 1
  if (lowered.includes('opus')) return 2
  return null
}

export function effortRank(effort: string | number | undefined): number | null {
  if (typeof effort !== 'string') return null
  if (effort in ABOVE) return ABOVE[effort] as number
  const index = EFFORT_ORDER.indexOf(effort as Effort)
  return index === -1 ? null : index
}

/**
 * One slot between prompt.submit and the turn that reads it.
 * A second prompt before the first is taken drops both: routing the wrong prompt is worse than not routing.
 */
export function pendingDecisions(): {
  put(decision: Decision | null): void
  take(): Decision | null
} {
  let held: Decision | null = null
  let waiting = 0
  return {
    put(decision) {
      waiting += 1
      held = waiting === 1 ? decision : null
    },
    take() {
      const out = waiting === 1 ? held : null
      waiting = 0
      held = null
      return out
    },
  }
}

function moveAllowed(wanted: number, current: number | null, config: PolicyConfig, forced: boolean): boolean {
  if (current !== null && wanted === current) return false
  const isDowngrade = current !== null && wanted < current
  if (forced) return !isDowngrade
  if (isDowngrade) return config.allowDowngrade
  return true
}

export function route(
  decision: Decision | null,
  current: { model: string; effort?: string | number },
  config: PolicyConfig,
): Routing {
  if (!decision) return NOTHING

  let tier = decision.tier
  let effort: Effort | null = decision.effort
  const forced = decision.risky
  if (forced) {
    tier = 'deep'
    const raised = effortRank(effort ?? undefined)
    const floor = effortRank('high') as number
    effort = (raised ?? -1) >= floor ? effort : 'high'
  }

  let model: string | null = null
  if (tier) {
    const wantedRank = TIER_ORDER.indexOf(tier)
    const currentRank = rankOf(current.model, config.tiers)
    const wantedModel = config.tiers[tier]
    if (wantedModel && moveAllowed(wantedRank, currentRank, config, forced)) {
      model = wantedModel
    }
  }

  let nextEffort: Effort | null = null
  if (effort && typeof current.effort !== 'number') {
    const currentRank = effortRank(current.effort)
    let wantedRank = effortRank(effort) as number
    if (forced && currentRank !== null) wantedRank = Math.max(wantedRank, currentRank)
    const comparable = current.effort === undefined || currentRank !== null
    if (comparable && wantedRank < EFFORT_ORDER.length && moveAllowed(wantedRank, currentRank, config, forced)) {
      nextEffort = EFFORT_ORDER[wantedRank] as Effort
    }
  }

  if (!model && !nextEffort) {
    const kept = `${current.model}${current.effort === undefined ? '' : `/${current.effort}`}`
    const wanted = `${tier ? config.tiers[tier] : 'same'}${effort ? `/${effort}` : ''}`
    return { model: null, effort: null, reason: `kept ${kept}, wanted ${wanted}` }
  }

  return {
    model,
    effort: nextEffort,
    reason: forced ? 'deep, forced by risk' : `${tier ?? 'same'}${nextEffort ? `/${nextEffort}` : ''}`,
  }
}
