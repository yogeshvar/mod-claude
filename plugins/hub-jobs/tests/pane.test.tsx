import { expect, test } from 'claude-code/testing'

const now = 1_800_000_000
const SNAP = {
  now,
  agents: [
    { name: 'grok-a', maxParallel: 1 },
    { name: 'grok-b', maxParallel: 1 },
  ],
  jobs: [
    {
      id: 'j3', agent: 'grok-a', state: 'running', verdict: 'running', task: 'write tests',
      repo: 'lockshelf', branch: 'hub/j3', started: now - 75, finished: null,
      last: 'reading the CLI', log: ['reading README', 'reading the CLI'],
    },
    {
      id: 'j2', agent: 'grok-b', state: 'done', verdict: 'blocked', task: 'update README',
      repo: 'lockshelf', branch: 'hub/j2', started: now - 600, finished: now - 500,
      blocked: 'Write `README.md` was not run', commits: 0, files: 0, log: ['about to write'],
    },
    {
      id: 'j1', agent: 'grok-b', state: 'done', verdict: 'committed', task: 'probe',
      repo: 'probe', branch: 'hub/j1', started: now - 900, finished: now - 880, commits: 1, files: 2, log: ['DONE'],
    },
  ],
}

const PANE = {
  plugin: 'hub-jobs',
  component: 'Pane',
  requestId: 'hub-jobs',
  props: {
    title: 'Hub',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

test('the pane shows counts, workers, jobs and the picked job', async ($, on) => {
  on('command.register', () => ({ value: { command: 'hub' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify(SNAP), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({
    command: 'hub',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 160 },
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /1 running/ }))?.text).toContain('1 running')
    expect((await ui.find({ type: 'Text', text: /1 blocked/ }))?.text).toContain('1 blocked')
    expect(await ui.find({ type: 'Text', text: /grok-a · RUNNING/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /reading the CLI/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('a one-line row above the prompt, and no pane on start', async ($, on) => {
  let opened = 0
  on('command.register', () => ({ value: { command: 'hub' } }))
  on('ui.open', () => { opened += 1; return { value: { isPlaced: true } } })
  on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify({ ...SNAP, now: Date.now() / 1000, jobs: SNAP.jobs.map(j => ({ ...j, started: Date.now() / 1000 - 75, finished: j.finished ? Date.now() / 1000 - 60 : null })) }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'hub', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 160 } })
  expect(opened).toBe(1)

  const ui = await $.ui.mount({
    plugin: 'hub-jobs',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} },
  })
  expect(await ui.find({ type: 'Text', text: /1 running/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /grok-a: .*reading the CLI/ })).toBeTruthy()
  await ui.unmount()
})
