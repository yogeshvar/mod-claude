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
  legend: Record<string, string>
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

export const CHOICE_USAGE =
  'Usage: /choice question :: key=meaning | key=meaning :: state\nExample: /choice Which team :: billing=Payment | technical=Bugs :: the API returns 500s'

export const SCORE_USAGE =
  'Usage: /score question :: lowest | middle | highest :: state\nExample: /score How frustrated :: Calm | Frustrated | Angry :: the ticket text'

export const NOUL_USAGE =
  'Usage: /noul statement :: state\nExample: /noul The message is urgent :: the API has been down for 20 minutes'

function partsOf(args: string): string[] {
  return args
    .split(' :: ')
    .map(part => part.trim())
    .filter(part => part.length > 0)
}

function criteriaOf(text: string): Record<string, string> | null {
  const criteria: Record<string, string> = {}
  for (const piece of text.split(' | ')) {
    const item = piece.trim()
    const eq = item.indexOf('=')
    if (eq <= 0) return null
    const key = item.slice(0, eq).trim()
    const meaning = item.slice(eq + 1).trim()
    if (!/^[A-Za-z0-9_-]+$/.test(key) || meaning.length === 0) return null
    criteria[key] = meaning
  }
  return Object.keys(criteria).length >= 2 ? criteria : null
}

function levelsOf(text: string): string[] | null {
  const levels = text
    .split(' | ')
    .map(level => level.trim())
    .filter(level => level.length > 0)
  return levels.length >= 2 ? levels : null
}

export function parseChoice(args: string): ChoiceAsk | null {
  const parts = partsOf(args)
  if (parts.length !== 3) return null
  const criteria = criteriaOf(parts[1] ?? '')
  if (!criteria) return null
  return { instructions: parts[0] ?? '', criteria, state: parts[2] ?? '' }
}

export function parseScore(args: string): ScoreAsk | null {
  const parts = partsOf(args)
  if (parts.length !== 3) return null
  const criteria = levelsOf(parts[1] ?? '')
  if (!criteria) return null
  return { instructions: parts[0] ?? '', criteria, state: parts[2] ?? '' }
}

export function parseNoul(args: string): NoulAsk | null {
  const parts = partsOf(args)
  if (parts.length !== 2) return null
  return { instructions: parts[0] ?? '', state: parts[1] ?? '' }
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
  const legend: Record<string, string> = {}
  criteria.forEach((level, index) => {
    legend[String(index)] = level
  })
  return {
    type: 'score',
    score,
    probabilities: distribution(parsed?.probabilities, Object.keys(legend)),
    confidence: unit(parsed?.confidence),
    legend,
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

function fixed(n: number): string {
  return n.toFixed(2)
}

export function formatChoice(answer: ChoiceAnswer): string {
  const confidence = answer.confidence === null ? 'not given' : fixed(answer.confidence)
  const probabilities = answer.probabilities
    ? Object.entries(answer.probabilities)
        .map(([key, n]) => `${key} ${fixed(n)}`)
        .join(' · ')
    : 'not given'
  return `choice ${answer.choice}\nconfidence ${confidence}\nprobabilities ${probabilities}`
}

export function formatScore(answer: ScoreAnswer): string {
  const confidence = answer.confidence === null ? 'not given' : fixed(answer.confidence)
  const probabilities = answer.probabilities
    ? Object.entries(answer.probabilities)
        .map(([key, n]) => `${key} ${answer.legend[key] ?? key} ${fixed(n)}`)
        .join(' · ')
    : 'not given'
  return `score ${fixed(answer.score)}\nconfidence ${confidence}\nprobabilities ${probabilities}`
}

export function formatNoul(answer: NoulAnswer): string {
  return `noul ${fixed(answer.noul)}`
}

/** The three questions asked of every prompt before the main model sees it. */
export const TASK_CHOICE: ChoiceAsk = {
  instructions: 'What kind of work is this?',
  criteria: {
    answer: 'A question to answer. No files need to change.',
    edit: 'Change code, config, or files.',
    investigate: 'Read what is there and explain it.',
  },
  state: '',
}

export const TASK_SCORE: ScoreAsk = {
  instructions: 'How much step-by-step reasoning does this need?',
  criteria: [
    'A direct answer or a small local edit',
    'Ordinary engineering',
    'Hard, wide, or easy to get wrong',
  ],
  state: '',
}

export const TASK_NOUL: NoulAsk = {
  instructions:
    'Carrying out this task would itself change production, move money, or alter data that cannot be restored. Writing or testing code about those things, without running it against the real system, does not count.',
  state: '',
}

export type TaskBrief = {
  task?: ChoiceAnswer
  effort?: ScoreAnswer
  risky?: NoulAnswer
}

export function taskBrief(choiceText: string | null, scoreText: string | null, noulText: string | null): TaskBrief | null {
  const task = choiceText ? readChoice(choiceText, Object.keys(TASK_CHOICE.criteria)) ?? undefined : undefined
  const effort = scoreText ? readScore(scoreText, TASK_SCORE.criteria) ?? undefined : undefined
  const risky = noulText ? readNoul(noulText) ?? undefined : undefined
  if (!task && !effort && !risky) return null
  return { task, effort, risky }
}

/** What the main model reads beside the prompt. The person does not see it. */
export function briefContext(brief: TaskBrief): string {
  return [
    'A fast pre-pass scored this prompt before you start. Use it to decide how careful to be, then do the task. Do not quote it unless the person asks.',
    JSON.stringify(brief),
  ].join('\n')
}

/** The line the session log shows, so the three answers are visible. */
export function briefLine(brief: TaskBrief): string {
  const parts: string[] = []
  if (brief.task) {
    const confidence = brief.task.confidence === null ? '' : `, confidence ${brief.task.confidence.toFixed(2)}`
    parts.push(`choice ${brief.task.choice}${confidence}`)
  }
  if (brief.effort) {
    const confidence = brief.effort.confidence === null ? '' : `, confidence ${brief.effort.confidence.toFixed(2)}`
    parts.push(`score ${brief.effort.score.toFixed(2)}${confidence}`)
  }
  if (brief.risky) parts.push(`noul ${brief.risky.noul.toFixed(2)}`)
  return parts.join(' · ')
}
