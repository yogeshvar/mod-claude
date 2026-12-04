import type { Decision, Effort, Tier } from './policy.ts'

/** What the classifier sees. The words name the work, never a model. */
export const TIER_LABEL: Record<Tier, string> = {
  fast: 'mechanical and local',
  balanced: 'ordinary engineering',
  deep: 'hard or high-stakes',
}

export const EFFORT_LABEL: Record<Effort, string> = {
  low: 'little step-by-step reasoning',
  medium: 'ordinary step-by-step reasoning',
  high: 'careful step-by-step reasoning',
}

export const RISK_YES = 'would itself change production, move money, or alter unrestorable data'
export const RISK_NO = 'would not change production, move money, or alter unrestorable data'

const TIER_BY_LABEL = new Map<string, Tier>(
  (Object.entries(TIER_LABEL) as Array<[Tier, string]>).map(([tier, label]) => [label, tier]),
)
const EFFORT_BY_LABEL = new Map<string, Effort>(
  (Object.entries(EFFORT_LABEL) as Array<[Effort, string]>).map(([effort, label]) => [label, effort]),
)

export function decisionFrom(
  tierLabel: string | undefined,
  effortLabel: string | undefined,
  riskLabel: string | undefined,
): Decision | null {
  const tier = tierLabel ? TIER_BY_LABEL.get(tierLabel) ?? null : null
  const effort = effortLabel ? EFFORT_BY_LABEL.get(effortLabel) ?? null : null
  const risky = riskLabel === RISK_YES
  if (!tier && !effort && !risky) return null
  return { tier, effort, risky }
}
