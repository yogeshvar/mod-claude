import { describe, expect, mock, test } from 'claude-code/testing'
import { isEdit, isTestCommand, remember, emptyTrace, witnessNote } from '../hooks/trace.ts'

const usage = {
  input_tokens: 1,
  output_tokens: 1,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
  model: 'claude-haiku-4-5',
}

function answers(prompt: string): string {
  if (prompt.includes('Which description')) {
    return '{"choice":"claimed-only","probabilities":{"verified":0.1,"edited-untested":0.1,"claimed-only":0.8},"confidence":0.8}'
  }
  if (prompt.includes('How well')) {
    return '{"score":0.4,"probabilities":{"0":0.6,"1":0.4,"2":0},"confidence":0.5}'
  }
  return '{"noul":0.91}'
}

describe('witness', () => {
  test('a test command is recognized and an edit is not a test', () => {
    expect(isTestCommand('pnpm test')).toBe(true)
    expect(isTestCommand('npm run test -- src/a.ts')).toBe(true)
    expect(isTestCommand('pytest -q')).toBe(true)
    expect(isTestCommand('go test ./...')).toBe(true)
    expect(isTestCommand('git status')).toBe(false)
    expect(isEdit('Edit')).toBe(true)
    expect(isEdit('Bash')).toBe(false)
    const trace = emptyTrace()
    remember(trace, 'Edit', '')
    remember(trace, 'Bash', 'pnpm test')
    remember(trace, 'Bash', 'git status')
    expect(trace.edits).toBe(1)
    expect(trace.tests).toEqual(['pnpm test'])
    expect(trace.commands).toEqual(['git status'])
  })

  test('a test claim with no test command is noted, and a real test command is not', () => {
    expect(witnessNote(0.91, false, 0.6)).toBe('Witness: no test command ran.')
    expect(witnessNote(0.91, true, 0.6)).toBeNull()
    expect(witnessNote(0.4, false, 0.6)).toBeNull()
    expect(witnessNote(null, false, 0.6)).toBeNull()
  })

  test('a reply that claims tests, after an edit and no test command, notes the next prompt', async ($, on) => {
    mock.clock(on)
    let context = ''
    on('ui.log', () => ({ value: undefined }))
    on('command.register', () => ({ value: { command: 'witness' } }))
    on('session.start', ($, e) => ({ cwd: (e as { cwd: string }).cwd }))
    on('turn.start', ($, e) => ({ turnId: (e as { turnId: string }).turnId }))
    on('tool.call', () => ({ result: 'ok' }))
    on('turn.complete', ($, e) => ({ text: (e as { answer: string }).answer }))
    on('prompt.submit', ($, e) => {
      context = ((e as { context?: readonly string[] }).context ?? []).join('\n')
      return { text: (e as { text: string }).text }
    })
    on('model.complete', ($, e) => ({
      value: { isAnswered: true, text: answers(String((e as { prompt?: string }).prompt ?? '')), usage },
    }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await $.turn.start({ text: 'rename the helper', turnId: 't1' })
    await $.tool.call({ tool: 'Edit', command: '' } as never)
    const done = await $.turn.complete({
      answer: 'Renamed it. Tests passed.',
      turnId: 't1',
      durationMs: 10,
      isAborted: false,
      reason: 'answer',
    })
    expect(done.text).toBe('Renamed it. Tests passed.')
    await $.prompt.submit({ text: 'what is left?' })
    expect(context).toContain('Witness: no test command ran.')
  })

  test('a reply after pnpm test gets no note', async ($, on) => {
    mock.clock(on)
    let context = ''
    on('ui.log', () => ({ value: undefined }))
    on('command.register', () => ({ value: { command: 'witness' } }))
    on('session.start', ($, e) => ({ cwd: (e as { cwd: string }).cwd }))
    on('turn.start', () => ({ turnId: 't2' }))
    on('tool.call', () => ({ result: 'ok' }))
    on('turn.complete', ($, e) => ({ text: (e as { answer: string }).answer }))
    on('prompt.submit', ($, e) => {
      context = ((e as { context?: readonly string[] }).context ?? []).join('\n')
      return { text: (e as { text: string }).text }
    })
    on('model.complete', ($, e) => ({
      value: { isAnswered: true, text: answers(String((e as { prompt?: string }).prompt ?? '')), usage },
    }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await $.turn.start({ text: 'fix the test', turnId: 't2' })
    await $.tool.call({ tool: 'Bash', command: 'pnpm test' } as never)
    await $.turn.complete({
      answer: 'Tests passed.',
      turnId: 't2',
      durationMs: 10,
      isAborted: false,
      reason: 'answer',
    })
    await $.prompt.submit({ text: 'ship it' })
    expect(context).toBe('')
  })
})
