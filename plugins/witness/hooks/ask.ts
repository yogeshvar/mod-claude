export type ChoiceAnswer = {
  type: 'choice'
  choice: string
  probabilities: Record<string, number> | null
  confidence: number | null
}

export type ScoreAnswer = {
  type: 'score'
  score: number
  probabilities: Record<string, number> | null
  confidence: number | null
}

export type NoulAnswer = {
  type: 'noul'
  noul: number
}

export type ChoiceAsk = {
  instructions: string
  criteria: Record<string, string>
  state: string
}

export type ScoreAsk = {
  instructions: string
  criteria: string[]
  state: string
}

export type NoulAsk = {
  instructions: string
  state: string
}

function jsonObject(text: string): Record<string, unknown> | null {
  const fenced = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const start = fenced.indexOf('{')
  const end = fenced.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    const parsed = JSON.parse(fenced.slice(start, end + 1)) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

function unit(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value < 0 || value > 1) return null
  return value
}

function distribution(value: unknown, keys: readonly string[]): Record<string, number> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const source = value as Record<string, unknown>
  const out: Record<string, number> = {}
  for (const key of keys) {
    const n = unit(source[key])
    if (n === null) return null
    out[key] = n
  }
  return out
}

export function readChoice(text: string, keys: readonly string[]): ChoiceAnswer | null {
  const parsed = jsonObject(text)
  if (!parsed || typeof parsed.choice !== 'string' || !keys.includes(parsed.choice)) return null
  return {
    type: 'choice',
    choice: parsed.choice,
    probabilities: distribution(parsed.probabilities, keys),
    confidence: unit(parsed.confidence),
  }
}

export function readScore(text: string, criteria: readonly string[]): ScoreAnswer | null {
  const parsed = jsonObject(text)
  const score = typeof parsed?.score === 'number' && Number.isFinite(parsed.score) ? parsed.score : null
  if (score === null || score < 0 || score > criteria.length - 1) return null
  return {
    type: 'score',
    score,
    probabilities: distribution(parsed?.probabilities, criteria.map((_, index) => String(index))),
    confidence: unit(parsed?.confidence),
  }
}

export function readNoul(text: string): NoulAnswer | null {
  const parsed = jsonObject(text)
  const noul = unit(parsed?.noul)
  if (noul === null) return null
  return { type: 'noul', noul }
}

export function choicePrompt(ask: ChoiceAsk): string {
  const options = Object.entries(ask.criteria)
    .map(([key, meaning]) => `- ${key}: ${meaning}`)
    .join('\n')
  return `State:\n${ask.state}\n\nQuestion:\n${ask.instructions}\n\nOptions:\n${options}`
}

export function scorePrompt(ask: ScoreAsk): string {
  const rubric = ask.criteria.map((level, index) => `${index}: ${level}`).join('\n')
  return `State:\n${ask.state}\n\nQuestion:\n${ask.instructions}\n\nRubric, from 0 to ${ask.criteria.length - 1}:\n${rubric}`
}

export function noulPrompt(ask: NoulAsk): string {
  return `State:\n${ask.state}\n\nStatement:\n${ask.instructions}`
}

export const CHOICE_SYSTEM =
  'Answer one choice question about the state. Reply with JSON only. choice is exactly one option key. probabilities maps every option key to a number from 0 to 1 and the numbers sum to 1. confidence is from 0 to 1. No other text.'

export const SCORE_SYSTEM =
  'Score the state on the rubric. Reply with JSON only. score is a number from 0 to the top rubric index, and it may be between two indexes. probabilities maps every index as a string to a number from 0 to 1 and the numbers sum to 1. confidence is from 0 to 1. No other text.'

export const NOUL_SYSTEM =
  'Say how true the statement is of the state. Reply with JSON only: {"noul": <number from 0 to 1>}. 0 is certainly false, 1 is certainly true. No other text.'
