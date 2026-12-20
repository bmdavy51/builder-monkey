import { expect, mock, test } from 'claude-code/testing'

const CELL = {
  plugin: 'builder-monkey',
  component: 'AbovePrompt',
  requestId: 'builder-monkey',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 20,
    bodyColumns: 90,
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

test('the monkey stands in the band above the message box, as SVG on the desktop', async $ => {
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })

  expect(await ui.find({ type: 'Svg' })).toBeDefined()
  // Idle: no speech bubble.
  expect(await ui.find({ type: 'Text', text: /^You$/ })).toBeUndefined()
  await ui.unmount()
})

test('what the person says shows in the bubble while the monkey listens', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.prompt.submit({
    text: 'Put a hard hat on it <system-reminder>app note</system-reminder>',
    wait: false,
    origin: { kind: 'composer' },
  })
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /^You$/ }))?.text).toBe('You')
  expect((await ui.find({ type: 'Text', text: /hard hat/ }))?.text).toBe('Put a hard hat on it')
  await ui.unmount()
})

test('a tool call puts the monkey on the tools', async ($, on) => {
  on('tool.call', () => ({ result: {} }))

  await $.tool.call({ tool: 'Bash', command: 'ls' })
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /On the tools/ }))?.text).toContain('Bash')
  await ui.unmount()
})

test('the bubble is liquid glass on the desktop and solid on the terminal', async ($, on) => {
  on('tool.call', () => ({ result: {} }))
  await $.tool.call({ tool: 'Bash', command: 'ls' })

  const desk = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await desk.find({ key: 'glass' })).toBeDefined()
  expect(await desk.find({ key: 'solid' })).toBeUndefined()
  await desk.unmount()

  const term = await $.ui.mount({ ...CELL, surface: 'terminal' })
  expect(await term.find({ key: 'solid' })).toBeDefined()
  expect(await term.find({ key: 'glass' })).toBeUndefined()
  await term.unmount()
})

test('the terminal draws the monkey in half blocks', async $ => {
  const ui = await $.ui.mount({ ...CELL, surface: 'terminal' })

  expect(await ui.find({ type: 'Text', text: /▀|▄|█/ })).toBeDefined()
  await ui.unmount()
})

test('a survey keeps the band', async $ => {
  const ui = await $.ui.mount({ ...CELL, props: { ...CELL.props, hasSurvey: true }, surface: 'desktop' })

  expect(await ui.find({ type: 'Svg' })).toBeUndefined()
  await ui.unmount()
})

test('no bubble where there is no room for it', async ($, on) => {
  on('tool.call', () => ({ result: {} }))

  await $.tool.call({ tool: 'Bash', command: 'ls' })
  const ui = await $.ui.mount({ ...CELL, props: { ...CELL.props, bodyColumns: 30 }, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /On the tools/ })).toBeUndefined()
  await ui.unmount()
})

test('the prompt improver shares the band: Improve and Concise on the left', async $ => {
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })

  expect(await ui.find({ key: 'improve' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /Concise/ }))?.text).toBe('Concise')
  expect(await ui.find({ type: 'Svg' })).toBeDefined()
  await ui.unmount()
})

test('while Claude works the improver steps aside and the monkey stays', async $ => {
  const ui = await $.ui.mount({ ...CELL, props: { ...CELL.props, isWorking: true }, surface: 'desktop' })

  expect(await ui.find({ key: 'improve' })).toBeUndefined()
  expect(await ui.find({ type: 'Svg' })).toBeDefined()
  await ui.unmount()
})

test('Concise on hands the model "Answer concisely." with the prompt', async ($, on) => {
  let context: readonly string[] = []
  on('store.set', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.submit', (_, e) => {
    context = e.context ?? []
    return { text: e.text }
  })

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await ui.press({ key: 'concise' })
  await ui.unmount()
  await $.prompt.submit({ text: 'fix the build', wait: false, origin: { kind: 'composer' } })

  expect(context).toContain('Answer concisely.')
})

test('SWARM on hands the model its orders to fan out across agents; off, nothing', async ($, on) => {
  let context: readonly string[] = []
  on('store.set', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.submit', (_, e) => {
    context = e.context ?? []
    return { text: e.text }
  })

  await $.prompt.submit({ text: 'refactor the app', wait: false, origin: { kind: 'composer' } })
  expect(context.some(c => c.includes('SWARM MODE'))).toBe(false)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await ui.press({ key: 'swarm' })
  await ui.unmount()
  await $.prompt.submit({ text: 'refactor the app', wait: false, origin: { kind: 'composer' } })
  expect(context.some(c => c.includes('SWARM MODE') && c.includes('parallel subagents'))).toBe(true)
})

test('while Improve works a rainbow runs along the message box', async ($, on) => {
  on('state.get', ($, e, next) =>
    e.plugin === 'builder-monkey' && e.key === 'view'
      ? { value: { value: { kind: 'working', source: 'make it better' }, version: 1 } }
      : next(e),
  )

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await ui.find({ key: 'rainbow' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /Improving/ }))?.text).toContain('Improving')
  await ui.unmount()
})

test('no rainbow when Improve is not running', async $ => {
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await ui.find({ key: 'rainbow' })).toBeUndefined()
  await ui.unmount()
})


test('pressing Concise bounces its dot once, then it rests', async ($, on) => {
  const clock = mock.clock(on)
  on('store.set', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  const dot = async () => {
    const all = await ui.findAll({ type: 'Svg' })
    return all.map(s => String(s.props.source ?? '')).find(src => src.includes('press ')) ?? ''
  }
  expect(await dot()).not.toContain('@keyframes hop')

  await ui.press({ key: 'concise' })
  expect(await dot()).toContain('@keyframes hop')
  expect(await dot()).toContain('#34d399')

  await clock.advance(800)
  expect(await dot()).not.toContain('@keyframes hop')
  await ui.unmount()
})

test('the terminal keeps the ● / ○ Concise glyph', async $ => {
  const ui = await $.ui.mount({ ...CELL, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /Concise/ }))?.text).toBe('○ Concise')
  await ui.unmount()
})

test('pressing SWARM unleashes the ULTIMATE EXTREME CRAZY SWARM, and again cages it', async ($, on) => {
  on('store.set', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await ui.find({ key: 'swarm-row' })).toBeUndefined()

  await ui.press({ key: 'swarm' })
  expect(await ui.find({ key: 'swarm-row' })).toBeDefined()
  const svgs = await ui.findAll({ type: 'Svg' })
  expect(svgs.some(s => String(s.props.source ?? '').includes('@keyframes rave'))).toBe(true)

  await ui.press({ key: 'swarm' })
  expect(await ui.find({ key: 'swarm-row' })).toBeUndefined()
  await ui.unmount()
})

test('the terminal swarm is a row of half-block monkeys', async ($, on) => {
  on('store.set', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...CELL, surface: 'terminal' })
  await ui.press({ key: 'swarm' })
  expect(await ui.find({ key: 'swarm-row' })).toBeDefined()
  expect(await ui.find({ type: 'Svg' })).toBeUndefined()
  await ui.unmount()
})
