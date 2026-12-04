import { describe, expect, mock, test } from 'claude-code/testing'
import { EFFORT_LABEL, RISK_NO, RISK_YES, TIER_LABEL, decisionFrom } from '../hooks/classify.ts'
import { bareCommand, pendingDecisions, requestModelId, route, type PolicyConfig } from '../hooks/policy.ts'
import { briefContext, briefLine, parseChoice, parseNoul, parseScore, readChoice, readNoul, readScore, taskBrief } from '../hooks/primitives.ts'

const policy: PolicyConfig = {
  tiers: { fast: 'haiku', balanced: 'sonnet', deep: 'opus' },
  allowDowngrade: false,
}

const open: PolicyConfig = { ...policy, allowDowngrade: true }

function answerFor(labels: readonly string[]): string | undefined {
  const joined = labels.join('\n')
  if (joined.includes(TIER_LABEL.fast)) return TIER_LABEL.fast
  if (joined.includes(EFFORT_LABEL.low)) return EFFORT_LABEL.low
  if (joined.includes(RISK_NO)) return RISK_NO
  return undefined
}

function world(on: (event: string, matcher?: unknown, hook?: (...args: never[]) => unknown) => void) {
  const clock = mock.clock(on)
  const seen: { model?: string; effort?: string | number; classify: number } = { classify: 0 }
  on('ui.log', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: (e as { name: string }).name } }))
  on('model.classify', ($, e) => {
    seen.classify += 1
    return { value: answerFor((e as { labels: readonly string[] }).labels) }
  })
  on('model.complete', () => ({ value: { isAnswered: false } }))
  on('prompt.submit', ($, e) => ({ text: (e as { text: string }).text }))
  on('agent.spawn', ($, e) => {
    const event = e as { model?: string; parentModel: string }
    seen.model = event.model ?? event.parentModel
    return { model: seen.model, agentId: 'agent-1' }
  })
  on('turn.step', async function* ($, e) {
    const event = e as { model: string; effort?: string | number; turnId: string; index: number }
    seen.model = event.model
    seen.effort = event.effort
    return {
      turnId: event.turnId,
      index: event.index,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn',
      usage: null,
    }
  })
  return { clock, seen }
}

const spawnBase = {
  tool_use_id: 'tool-1',
  prompt: 'rename this local variable',
  description: 'rename',
  subagentType: 'general-purpose',
  provider: { plugin: 'engine', tier: 'core' as const },
  parentModel: 'custom-small',
  background: false,
  fork: false,
}

describe('system-one', () => {
  test('a higher tier is applied and a lower tier is kept unless downgrade is allowed', () => {
    const up = route({ tier: 'deep', effort: 'high', risky: false }, { model: 'claude-haiku-4-5', effort: 'low' }, policy)
    expect(up.model).toBe('opus')
    expect(up.effort).toBe('high')

    const down = route(
      { tier: 'fast', effort: 'low', risky: false },
      { model: 'claude-opus-5', effort: 'high' },
      policy,
    )
    expect(down.model).toBeNull()
    expect(down.effort).toBeNull()

    const allowed = route(
      { tier: 'fast', effort: 'low', risky: false },
      { model: 'claude-opus-5', effort: 'high' },
      open,
    )
    expect(allowed.model).toBe('haiku')
    expect(allowed.effort).toBe('low')
  })

  test('risk forces deep and does not pull max down', () => {
    const raised = route({ tier: 'fast', effort: 'low', risky: true }, { model: 'claude-haiku-4-5', effort: 'low' }, policy)
    expect(raised.model).toBe('opus')
    expect(raised.effort).toBe('high')

    const held = route({ tier: 'fast', effort: 'low', risky: true }, { model: 'claude-opus-5[1m]', effort: 'max' }, policy)
    expect(held.model).toBeNull()
    expect(held.effort).toBeNull()
    expect(held.reason).toContain('kept')
  })

  test('a bare slash command is skipped and a command with text is not', () => {
    expect(bareCommand('/simplify')).toBe(true)
    expect(bareCommand('/simplify the hook')).toBe(false)
    expect(bareCommand('  /system-one  ')).toBe(true)
  })

  test('a second prompt before the first is taken drops both', () => {
    const pending = pendingDecisions()
    const decision = { tier: 'fast' as const, effort: 'low' as const, risky: false }
    pending.put(decision)
    pending.put(decision)
    expect(pending.take()).toBeNull()
  })

  test('an alias resolves to a full id and a 1M opus id stays when the tier is already deep', () => {
    expect(requestModelId('haiku')).toBe('claude-haiku-4-5-20251001')
    expect(requestModelId('claude-sonnet-5')).toBe('claude-sonnet-5')
    const same = route({ tier: 'deep', effort: null, risky: false }, { model: 'claude-opus-5[1m]', effort: 'high' }, policy)
    expect(same.model).toBeNull()
  })

  test('labels become a decision only when one of them is known', () => {
    expect(decisionFrom(TIER_LABEL.fast, EFFORT_LABEL.low, RISK_NO)).toEqual({
      tier: 'fast',
      effort: 'low',
      risky: false,
    })
    expect(decisionFrom(undefined, undefined, undefined)).toBeNull()
    expect(decisionFrom('nope', 'nope', RISK_YES)).toEqual({ tier: null, effort: null, risky: true })
  })

  test('fast and low raise an unset effort and an unranked subagent, and leave the main model', async ($, on) => {
    const { seen } = world(on)
    await $.prompt.submit({ text: 'rename this local variable' })
    const step = $.turn.step({
      turnId: 'turn-1',
      index: 0,
      model: 'claude-opus-5',
      messageCount: 2,
    })
    for await (const _chunk of step) {
      void _chunk
    }
    expect(seen.effort).toBe('low')
    expect(seen.model).toBe('claude-opus-5')

    await $.agent.spawn(spawnBase)
    expect(seen.model).toBe('haiku')
  })

  test('a classification past the budget leaves the turn unchanged', async ($, on) => {
    const clock = mock.clock(on)
    const seen: { effort?: string | number } = {}
    on('ui.log', () => ({ value: undefined }))
    on('model.classify', async () => {
      await clock.sleep(5_000)
      return { value: TIER_LABEL.fast }
    })
    on('model.complete', () => ({ value: { isAnswered: false } }))
    on('prompt.submit', ($, e) => ({ text: (e as { text: string }).text }))
    on('turn.step', async function* ($, e) {
      const event = e as { effort?: string | number; turnId: string; index: number }
      seen.effort = event.effort
      return {
        turnId: event.turnId,
        index: event.index,
        answer: '',
        toolUses: [],
        stopReason: 'end_turn',
        usage: null,
      }
    })

    const pending = $.prompt.submit({ text: 'rename this local variable' })
    await clock.settle()
    await clock.advance(800)
    await pending
    const step = $.turn.step({
      turnId: 'turn-2',
      index: 0,
      model: 'claude-opus-5',
      effort: 'high',
      messageCount: 2,
    })
    for await (const _chunk of step) {
      void _chunk
    }
    expect(seen.effort).toBe('high')
  })

  test('each primitive parses on its own and reads only its own answer', () => {
    const choice = parseChoice('Which team :: billing=Payment | technical=Bugs :: the API returns 500s')
    expect(choice?.criteria.technical).toBe('Bugs')
    expect(parseChoice('just a question')).toBeNull()
    expect(
      readChoice('{"choice":"technical","probabilities":{"billing":0,"technical":1},"confidence":0.9}', [
        'billing',
        'technical',
      ]),
    ).toMatchObject({ choice: 'technical', confidence: 0.9 })

    const score = parseScore('How frustrated :: Calm | Angry :: the ticket')
    expect(score?.criteria).toEqual(['Calm', 'Angry'])
    expect(readScore('{"score":0.4,"probabilities":{"0":0.6,"1":0.4},"confidence":0.5}', ['Calm', 'Angry'])?.score).toBe(
      0.4,
    )

    expect(parseNoul('The message is urgent :: down for 20 minutes')?.state).toBe('down for 20 minutes')
    expect(parseScore('How frustrated :: Calm | Angry :: the ticket')).not.toBeNull()
    expect(readNoul('{"noul":0.99}')?.noul).toBe(0.99)
    expect(readNoul('{"noul":2}')).toBeNull()
  })

  test('a prompt carries the three answers as JSON the person does not type', async ($, on) => {
    mock.clock(on)
    let context = ''
    const usage = {
      input_tokens: 1,
      output_tokens: 1,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      model: 'claude-haiku-4-5',
    }
    on('ui.log', () => ({ value: undefined }))
    on('command.register', () => ({ value: { command: 'x' } }))
    on('model.classify', () => ({ value: TIER_LABEL.balanced }))
    on('model.complete', ($, e) => {
      const prompt = String((e as { prompt?: string }).prompt ?? '')
      const text = prompt.includes('What kind of work')
        ? '{"choice":"edit","probabilities":{"answer":0.1,"edit":0.8,"investigate":0.1},"confidence":0.7}'
        : prompt.includes('step-by-step')
          ? '{"score":1,"probabilities":{"0":0.2,"1":0.7,"2":0.1},"confidence":0.6}'
          : '{"noul":0.04}'
      return { value: { isAnswered: true, text, usage } }
    })
    on('prompt.submit', ($, e) => {
      const event = e as { text: string; context?: readonly string[] }
      context = (event.context ?? []).join('\n')
      return { text: event.text }
    })
    await $.prompt.submit({ text: 'rename this local variable' })
    const brief = taskBrief(
      '{"choice":"edit","probabilities":{"answer":0.1,"edit":0.8,"investigate":0.1},"confidence":0.7}',
      '{"score":1,"probabilities":{"0":0.2,"1":0.7,"2":0.1},"confidence":0.6}',
      '{"noul":0.04}',
    )
    expect(brief).not.toBeNull()
    expect(context).toContain(JSON.stringify(brief))
    expect(briefContext(brief!).startsWith('A fast pre-pass')).toBe(true)
    expect(briefLine(brief!)).toBe('choice edit, confidence 0.70 · score 1.00, confidence 0.60 · noul 0.04')
  })

  test('/choice asks Claude once and prints the option', async ($, on) => {
    mock.clock(on)
    let prompts = 0
    on('ui.log', () => ({ value: undefined }))
    on('command.register', ($, e) => ({ value: { command: (e as { name: string }).name } }))
    on('model.classify', () => ({ value: undefined }))
    on('model.complete', () => {
      prompts += 1
      return {
        value: {
          isAnswered: true,
          text: '{"choice":"technical","probabilities":{"billing":0.1,"technical":0.9},"confidence":0.8}',
          usage: {
            input_tokens: 1,
            output_tokens: 1,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
            model: 'claude-haiku-4-5',
          },
        },
      }
    })
    on('session.start', ($, e) => ({ cwd: (e as { cwd: string }).cwd }))
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    const result = await $.command.run({
      command: 'choice',
      args: 'Which team :: billing=Payment | technical=Bugs :: the API returns 500s',
      origin: { kind: 'composer' },
      presentation: { isFullscreen: true, columns: 120 },
    })
    expect(prompts).toBe(1)
    expect(result.text).toContain('choice technical')
    expect(result.text).toContain('confidence 0.80')
  })

  test('a fork and a resume are not classified', async ($, on) => {
    const { seen } = world(on)
    await $.agent.spawn({ ...spawnBase, fork: true, tool_use_id: 'fork-1' })
    await $.agent.spawn({ ...spawnBase, resume: { agentId: 'agent-9' }, tool_use_id: 'resume-1' })
    expect(seen.classify).toBe(0)
  })
})
