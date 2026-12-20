import { atom, read, update } from 'claude-code'
import type { Register, RenderChildren, SessionContextUsage, SessionRateLimit } from 'claude-code'

import type { CallState, ImproverView, Mood, Ring, Seen } from '../types'

// The monkey floats over the chat, just above the message box on the right,
// drawn from half-block characters: each character cell is two pixels.

const OLD_PANE = 'builder-monkey'

const INITIAL: CallState = { mood: 'idle', who: 'none', text: '', tool: '', hidden: false }
// Change the tag when CallState's fields change.
const call = atom({ plugin: 'builder-monkey', key: 'call' } as const, INITIAL, {
  shape: 'call-2',
})
// The animation's frame, ticked by a timer while the monkey is shown.
const frame = atom({ plugin: 'builder-monkey', key: 'frame' } as const, 0)
const NOT_SEEN: Seen = { count: 0, surface: '', maxColumns: 0, floatRows: 0, floatColumns: 0 }
const seen = atom({ plugin: 'builder-monkey', key: 'seen' } as const, NOT_SEEN)

// ---------------------------------------------------------------- the sprite

const PALETTE = {
  K: '#2b1a10', // outline
  B: '#7a4a2a', // fur
  F: '#eab98c', // face
  W: '#ffffff', // eye shine
  E: '#151515', // eye
  M: '#3a1410', // open mouth
  R: '#d94a5a', // tongue
  Y: '#ffcc00', // hard hat
  y: '#d9a400', // hard hat shade
  w: '#fff6c2', // hard hat shine
  O: '#ff7a00', // hi-vis vest
  S: '#e6eef0', // reflective strip
  G: '#3b4a5a', // shirt
  L: '#5a3a1e', // tool belt
  J: '#2f4f7f', // jeans
  N: '#3a2a1a', // boots
  H: '#c08a4a', // hammer handle
  h: '#b4bac2', // hammer head
  Z: '#ffe14d', // spark
  z: '#ffa94d', // spark, deeper
  A: '#8fd3ff', // sound wave
  D: '#ffffff', // thinking dot
} as const
const COLOUR: Record<string, string | undefined> = PALETTE

// 16 x 22, the builder monkey with its mouth shut.
const SPRITE = [
  '.....KKKKKK.....',
  '....KYwKKYYK....',
  '...KYYYKKYYyK...',
  'KKYYYYYYYYYYYyKK',
  'KyyyyyyyyyyyyyyK',
  '.KKKKKKKKKKKKKK.',
  '..KBBBBBBBBBBK..',
  'KFKBFFFBBFFFBKFK',
  'KFKFEWFFFFEWFKFK',
  'KKKFEEFFFFEEFKKK',
  '..KFFFFKKFFFFK..',
  '..KFKFFFFFFKFK..',
  '...KFKKKKKKFK...',
  '....KKFFFFKK....',
  '..KBKOOGGOOKBK..',
  '.KBBKSSGGSSKBBK.',
  '.KBBKOOGGOOKBBK.',
  '.KFFKOOOOOOKFFK.',
  '..KKKLLYYLLKKK..',
  '....KJJKKJJK....',
  '...KNNK..KNNK...',
  '...KKKK..KKKK...',
]

// Overlays, each a list of rows and where row 0 goes on the sprite.
const MOUTH_OPEN = { y: 11, rows: ['..KFKMMMMMMKFK..', '...KFKMRRMKFK...'] }
const EYES_SHUT = { y: 8, rows: ['KFKFFFFFFFFFFKFK', 'KKKFKKFFFFKKFKKK'] }

// The hammer, drawn in front of the monkey: raised, and brought down.
const HAMMER_UP = {
  x: 14,
  y: 10,
  rows: [
    'KKKKK',
    'KhhhK',
    'KKHKK',
    '..H..',
    '..H..',
    '..H..',
    '.KHK.',
    'FFHK.', // the hand round the handle
    'KKK..',
  ],
}
const HAMMER_DOWN = {
  x: 13,
  y: 14,
  rows: ['....KKK', '....KhK', '....KhK', 'HHHHKhK', '....KhK', '....KhK', '....KKK'],
}

type Layer = { x?: number; y: number; rows: string[] }

const W = 24
const H = 26
type Grid = (string | undefined)[][]

function blank(): Grid {
  return Array.from({ length: H }, () => new Array<string | undefined>(W).fill(undefined))
}

/** Paints rows of palette letters onto the grid at (ox, oy); '.' is clear. */
function paint(grid: Grid, rows: string[], ox: number, oy: number): void {
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const fill = COLOUR[row.charAt(x)]
      const line = grid[oy + y]
      if (fill && line && ox + x >= 0 && ox + x < W) line[ox + x] = fill
    }
  })
}

function layer(grid: Grid, l: Layer, sx: number, sy: number): void {
  paint(grid, l.rows, sx + (l.x ?? 0), sy + l.y)
}

function dots(grid: Grid, points: [number, number][], letter: keyof typeof PALETTE): void {
  for (const [x, y] of points) {
    const line = grid[y]
    if (line && x >= 0 && x < W) line[x] = PALETTE[letter]
  }
}

const NEAR: [number, number][] = [[2, 11], [1, 12], [2, 13], [21, 11], [22, 12], [21, 13]]
const FAR: [number, number][] = [[0, 10], [0, 11], [0, 12], [0, 13], [0, 14], [23, 10], [23, 11], [23, 12], [23, 13], [23, 14]]
const THINK: [number, number][] = [[9, 1], [12, 1], [15, 1]]

// Each working frame: a hop up and to one side with the hammer raised, then
// down on the spot with the hammer striking and sparks flying.
const WORK = [
  { dx: -1, dy: -3, isStrike: false },
  { dx: 0, dy: 0, isStrike: true },
  { dx: 1, dy: -3, isStrike: false },
  { dx: 0, dy: 0, isStrike: true },
]

/** The picture for one mood at one frame. */
export function compose(mood: Mood, f: number): Grid {
  const grid = blank()
  let dx = 0
  let dy = 0
  let isStrike = false
  if (mood === 'idle') dy = Math.floor(f / 4) % 2
  if (mood === 'listening') dy = Math.floor(f / 3) % 2
  if (mood === 'thinking') dy = Math.floor(f / 2) % 2
  if (mood === 'talking') dy = f % 2 === 0 ? -1 : 0
  if (mood === 'working') {
    const step = WORK[f % WORK.length] ?? WORK[0]!
    dx = step.dx
    dy = step.dy
    isStrike = step.isStrike
  }
  const sx = 4 + dx
  const sy = 4 + dy

  paint(grid, SPRITE, sx, sy)
  if (mood === 'talking' && f % 2 === 0) layer(grid, MOUTH_OPEN, sx, sy)
  if (mood !== 'working' && f % 20 === 19) layer(grid, EYES_SHUT, sx, sy)
  layer(grid, isStrike ? HAMMER_DOWN : HAMMER_UP, sx, sy)

  if (mood === 'working' && isStrike) {
    dots(grid, f % 4 === 1 ? [[23, 17], [21, 16], [23, 24]] : [[22, 16], [23, 19], [21, 24]], 'Z')
    dots(grid, f % 4 === 1 ? [[22, 15]] : [[23, 15]], 'z')
  }
  if (mood === 'listening') dots(grid, f % 2 === 0 ? NEAR : FAR, 'A')
  if (mood === 'thinking') dots(grid, THINK.slice(0, (f % 4) + 0), 'D')

  return grid
}

export type Run = { text: string; color?: string; background?: string }

/** Two pixel rows to one row of text: the upper pixel is ▀'s ink, the lower its background. */
export function toRows(grid: Grid): Run[][] {
  const out: Run[][] = []
  for (let y = 0; y < grid.length; y += 2) {
    const top = grid[y] ?? []
    const bottom = grid[y + 1] ?? []
    const runs: Run[] = []
    for (let x = 0; x < W; x++) {
      const a = top[x]
      const b = bottom[x]
      let cell: Run
      if (a && b) cell = a === b ? { text: '█', color: a } : { text: '▀', color: a, background: b }
      else if (a) cell = { text: '▀', color: a }
      else if (b) cell = { text: '▄', color: b }
      else cell = { text: ' ' }
      const last = runs[runs.length - 1]
      if (last && last.color === cell.color && last.background === cell.background && last.text.endsWith(cell.text)) {
        last.text += cell.text
      } else {
        runs.push(cell)
      }
    }
    out.push(runs)
  }
  return out
}

// The desktop draws the monkey as an SVG, animated by CSS inside it, so it
// moves smoothly with no redraws; the terminal gets the half-block version.

function svgRects(rows: string[], ox: number, oy: number): string {
  let out = ''
  rows.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      const ch = row.charAt(x)
      let run = 1
      while (x + run < row.length && row.charAt(x + run) === ch) run++
      const fill = COLOUR[ch]
      if (fill) out += `<rect x="${ox + x}" y="${oy + y}" width="${run}" height="1" fill="${fill}"/>`
      x += run
    }
  })
  return out
}

function svgDots(points: [number, number][], fill: string): string {
  return points.map(([x, y]) => `<rect x="${x}" y="${y}" width="1" height="1" fill="${fill}"/>`).join('')
}

const SVG_BODY = svgRects(SPRITE, 4, 4)
const SVG_MOUTH = svgRects(MOUTH_OPEN.rows, 4, 4 + MOUTH_OPEN.y)
const SVG_LIDS = svgRects(EYES_SHUT.rows, 4, 4 + EYES_SHUT.y)
const SVG_UP = svgRects(HAMMER_UP.rows, 4 + HAMMER_UP.x, 4 + HAMMER_UP.y)
const SVG_DOWN = svgRects(HAMMER_DOWN.rows, 4 + HAMMER_DOWN.x, 4 + HAMMER_DOWN.y)
const SVG_SPARKS =
  svgDots([[23, 17], [21, 16], [23, 24], [22, 16], [23, 19]], PALETTE.Z) + svgDots([[22, 15], [21, 24]], PALETTE.z)

const SVG_KEYFRAMES =
  '@keyframes bob{0%{transform:translateY(0)}50%{transform:translateY(1px)}}' +
  '@keyframes pulse{0%{opacity:1}50%{opacity:0}}' +
  '@keyframes blink{0%,92%,100%{opacity:0}93%,97%{opacity:1}}' +
  // Building: hop up and to one side, land, hop to the other side, land.
  '@keyframes hop{0%{transform:translate(-1px,-3px)}25%{transform:translate(0,0)}50%{transform:translate(1px,-3px)}75%{transform:translate(0,0)}}' +
  '@keyframes raised{0%{opacity:1}25%{opacity:0}50%{opacity:1}75%{opacity:0}}' +
  '@keyframes struck{0%{opacity:0}25%{opacity:1}50%{opacity:0}75%{opacity:1}}'

const SVG_MOTION: Record<Mood, string> = {
  idle: '.body{animation:bob 1.8s steps(1) infinite}',
  listening:
    '.body{animation:bob 2.4s steps(1) infinite}' +
    '.near{animation:pulse .9s steps(1) infinite}' +
    '.far{animation:pulse .9s steps(1) infinite;animation-delay:.45s}',
  thinking:
    '.body{animation:bob 1.2s steps(1) infinite}' +
    '.dot{animation:pulse 1.2s steps(1) infinite}' +
    '.d1{animation-delay:.3s}.d2{animation-delay:.6s}',
  working:
    '.body{animation:hop .6s steps(1) infinite}' +
    '.up{animation:raised .6s steps(1) infinite}' +
    '.down,.spark{animation:struck .6s steps(1) infinite}' +
    '.lids{animation:none}',
  talking:
    '.body{animation:bob .5s steps(1) infinite}' +
    '.mouth{animation:pulse .26s steps(1) infinite}',
}

/** The animated SVG for one mood; the same mood always gives the same markup. */
export function scene(mood: Mood): string {
  const extras: Record<Mood, string> = {
    idle: '',
    listening: `<g class="near">${svgDots(NEAR, PALETTE.A)}</g><g class="far">${svgDots(FAR, PALETTE.A)}</g>`,
    thinking: THINK.map(([x, y], i) => `<g class="dot d${i}">${svgDots([[x, y]], PALETTE.D)}</g>`).join(''),
    working: `<g class="spark">${SVG_SPARKS}</g>`,
    talking: '',
  }
  const style = SVG_KEYFRAMES + '.lids{opacity:0;animation:blink 4.5s infinite}.down,.spark,.mouth{opacity:0}' + SVG_MOTION[mood]
  const mouth = mood === 'talking' ? `<g class="mouth" style="opacity:1">${SVG_MOUTH}</g>` : ''

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges">` +
    `<style>${style}</style>` +
    `<g class="body">${SVG_BODY}${mouth}<g class="lids">${SVG_LIDS}</g>` +
    `<g class="up">${SVG_UP}</g><g class="down">${SVG_DOWN}</g></g>` +
    extras[mood] +
    '</svg>'
  )
}

// ---------------------------------------------------------------- the swarm
// The ULTIMATE EXTREME CRAZY SWARM: a whole crew of monkeys going off at once,
// jumping, spinning, flipping and shaking, hats cycling through every colour,
// hammers and sparks flying. Frantic doubles the pace while Claude works.

const SWARM_MOVES = ['jump', 'spin', 'shake', 'flip'] as const
export const SWARM_SIZE = 9

export function swarmScene(isFrantic: boolean): string {
  const pace = isFrantic ? 0.5 : 1
  const t = (s: number) => `${(s * pace).toFixed(2)}s`
  const style =
    '@keyframes jump{0%,100%{transform:translateY(0) rotate(0)}50%{transform:translateY(-7px) rotate(-12deg)}}' +
    '@keyframes spin{0%{transform:translateY(0) rotate(0)}50%{transform:translateY(-5px) rotate(180deg)}100%{transform:translateY(0) rotate(360deg)}}' +
    '@keyframes shake{0%,100%{transform:translate(-2px,0) rotate(-9deg)}50%{transform:translate(2px,-3px) rotate(9deg)}}' +
    '@keyframes flip{0%,100%{transform:scaleX(1) translateY(0)}50%{transform:scaleX(-1) translateY(-5px)}}' +
    '@keyframes rave{from{filter:hue-rotate(0deg)}to{filter:hue-rotate(360deg)}}' +
    '@keyframes raised{0%,49%{opacity:1}50%,100%{opacity:0}}' +
    '@keyframes struck{0%,49%{opacity:0}50%,100%{opacity:1}}' +
    '.c{transform-box:fill-box;transform-origin:50% 60%}' +
    `.jump{animation:jump ${t(0.5)} ease-in-out infinite}` +
    `.spin{animation:spin ${t(0.9)} linear infinite}` +
    `.shake{animation:shake ${t(0.22)} steps(2) infinite}` +
    `.flip{animation:flip ${t(0.7)} steps(2) infinite}` +
    `.rave{animation:rave ${t(1.6)} linear infinite}` +
    `.up{animation:raised ${t(0.3)} steps(1) infinite}` +
    `.down,.spark{animation:struck ${t(0.3)} steps(1) infinite}`
  let crew = ''
  for (let i = 0; i < SWARM_SIZE; i++) {
    const move = SWARM_MOVES[(i * 3 + 1) % SWARM_MOVES.length]!
    const delay = `animation-delay:-${((i * 0.37) % 1).toFixed(2)}s`
    const y = i % 2 === 0 ? 0 : 3
    crew +=
      `<g transform="translate(${i * 20},${y})"><g class="rave" style="${delay}"><g class="c ${move}" style="${delay}">` +
      `${SVG_BODY}<g class="up" style="${delay}">${SVG_UP}</g><g class="down" style="${delay}">${SVG_DOWN}</g>` +
      `<g class="spark" style="${delay}">${SVG_SPARKS}</g></g></g></g>`
  }
  const width = (SWARM_SIZE - 1) * 20 + W
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -10 ${width} ${H + 13}" shape-rendering="crispEdges">` +
    `<style>${style}</style>${crew}</svg>`
  )
}

/** The terminal's swarm: monkeys side by side, each at its own beat. */
export function swarmRows(f: number, count: number): Run[][] {
  const crew = Array.from({ length: count }, (_: unknown, i: number) =>
    toRows(compose(i % 3 === 1 ? 'talking' : 'working', f + i)),
  )
  return crew[0]!.map((_, y) => crew.flatMap(rows => rows[y] ?? []))
}

// ---------------------------------------------------------------- the words

const LABEL: Record<Mood, string> = {
  idle: 'On smoko',
  listening: 'Listening…',
  thinking: 'Having a think…',
  working: 'On the tools',
  talking: 'Talking',
}

/** What the person said, without the notes the app wraps around it. */
export function spoken(text: string): string {
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** A reply as plain words: markdown marks dropped, whitespace folded. */
export function plain(text: string): string {
  return text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/[*_`#>|]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The last `n` characters, with an ellipsis when cut. */
export function tail(text: string, n: number): string {
  return text.length > n ? '…' + text.slice(-n).replace(/^\S*\s/, '') : text
}

/** What changes on screen at a frame, so the timer redraws only when it would. */
function look(mood: Mood, f: number): string {
  const blink = mood !== 'working' && f % 20 === 19
  if (mood === 'idle') return `${Math.floor(f / 4) % 2}${blink}`
  if (mood === 'listening') return `${Math.floor(f / 3) % 2}${f % 2}${blink}`
  return `${f}`
}

// ---------------------------------------------------------------- the prompt improver
// Improve prompt, the Concise toggle and the usage rings, merged in from the
// prompt-improver mod; they share the band with the monkey.

const view = atom({ plugin: 'builder-monkey', key: 'view' } as const, { kind: 'idle' } as ImproverView)
const draft = atom({ plugin: 'builder-monkey', key: 'draft' } as const, '')
const concise = atom({ plugin: 'builder-monkey', key: 'concise' } as const, false)
const rings = atom({ plugin: 'builder-monkey', key: 'rings' } as const, [] as Ring[])
const bounce = atom({ plugin: 'builder-monkey', key: 'bounce' } as const, 0)
const swarm = atom({ plugin: 'builder-monkey', key: 'swarm' } as const, false)

const SYSTEM = `You rewrite a user's draft prompt (written for an AI coding/assistant) into a better prompt.
Rules:
- Keep the user's intent, language, and voice. Never invent requirements, file names, or facts.
- Make the goal explicit, remove ambiguity and filler, and add useful structure (steps, constraints, desired output) only when it clearly helps.
- If key information is missing, add a short "Ask me about anything unclear before starting." line rather than guessing.
- Keep it concise: no longer than needed.
Output ONLY the improved prompt text, with no preamble, quotes, or explanation.`

const CONCISE_NOTE = 'Answer concisely.'

// What the SWARM button turns on: the person's standing request, sent with
// each prompt, to fan the work out across parallel agents that coordinate.
export const SWARM_NOTE = `SWARM MODE is on: the user pressed the SWARM button, which is their explicit request for multi-agent orchestration on this prompt.
- Split the task into as many independent pieces as it genuinely divides into, and run them at the same time: parallel subagents (Agent tool, all launched in ONE message), or a Workflow when the job is big enough to need one.
- Give each agent a tight brief: its goal, its files/area, what done looks like, and what the others are doing so they don't collide.
- Make them coordinate: agents report findings back and you relay what one needs to another with SendMessage; for shared state, have them read and append to one shared notes file in the scratchpad.
- Never give two agents the same files to write. Keep sequential or tiny work (a handful of tool calls) yourself rather than spawning agents for it.
- When they finish, verify and merge their results, then give one combined answer.`

// Neon gradient: violet -> hot pink -> cyan
const STOPS: [number, number, number][] = [
  [139, 92, 246],
  [236, 72, 153],
  [34, 211, 238],
]
const VIOLET = '#8b5cf6'
const PINK = '#ec4899'
const MINT = '#34d399'
const AMBER = '#fbbf24'
const RED = '#f87171'

function colorAt(t: number): string {
  const x = Math.min(Math.max(t, 0), 1) * (STOPS.length - 1)
  const i = Math.min(Math.floor(x), STOPS.length - 2)
  const f = x - i
  const a = STOPS[i]!
  const b = STOPS[i + 1]!
  const hex = (k: number) => Math.round(a[k]! + (b[k]! - a[k]!) * f).toString(16).padStart(2, '0')
  return `#${hex(0)}${hex(1)}${hex(2)}`
}

// A little ring that empties as the limit is used up.
const GLYPHS = ['○', '◔', '◑', '◕', '●']
const glyphFor = (left: number) => GLYPHS[Math.min(4, Math.max(0, Math.round(left / 25)))]!
const ringColor = (left: number) => (left > 50 ? MINT : left > 20 ? AMBER : RED)

function toRings(limits: readonly SessionRateLimit[], context: SessionContextUsage): Ring[] {
  const out: Ring[] = []
  for (const l of limits) {
    const label = l.kind === 'five_hour' ? '5h' : l.kind === 'seven_day' ? 'week' : l.kind.replace(/_/g, ' ')
    out.push({ label, left: Math.max(0, Math.min(100, Math.round(100 - l.percentUsed))) })
  }
  if (context.percent !== undefined) {
    out.push({ label: 'ctx', left: Math.max(0, Math.min(100, 100 - context.percent)) })
  }
  return out
}

// A smooth rainbow that flows along the top edge of the message box while
// Improve works: a soft glow under a thin bright line, the colours sliding.
const RAINBOW_STOPS = ['#ff4d6d', '#ffa94d', '#ffe14d', '#4dd97a', '#4db8ff', '#8b5cf6']
// Two full rainbows side by side, slid left by one rainbow's width and
// looped, so the colours flow without a seam. CSS keyframes, as the monkey's
// own moves use, since the app runs those.
const RAINBOW_BAND = [...RAINBOW_STOPS, ...RAINBOW_STOPS, RAINBOW_STOPS[0]!]
export const RAINBOW =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 4" preserveAspectRatio="none">' +
  '<style>' +
  '@keyframes flow{from{transform:translateX(0)}to{transform:translateX(-1000px)}}' +
  '.flow{animation:flow 2.4s linear infinite}' +
  '</style>' +
  '<defs><linearGradient id="g" x1="0" x2="2000" y1="0" y2="0" gradientUnits="userSpaceOnUse">' +
  RAINBOW_BAND.map((c, i) => `<stop offset="${(i / (RAINBOW_BAND.length - 1)).toFixed(4)}" stop-color="${c}"/>`).join('') +
  '</linearGradient></defs>' +
  '<g class="flow">' +
  '<rect x="0" y="0" width="2000" height="4" fill="url(#g)"/>' +
  '</g>' +
  '</svg>'

// The Concise toggle's dot. A press makes it hop once with a squash and a
// settle; the press's number rides in the markup, so each press is a new
// drawing and the hop plays from the start.
export function conciseDot(isOn: boolean, press: number): string {
  const hop =
    press > 0
      ? '@keyframes hop{0%{transform:translateY(0) scale(1,1)}14%{transform:translateY(0) scale(1.3,.7)}' +
        '42%{transform:translateY(-8px) scale(.85,1.15)}68%{transform:translateY(0) scale(1.2,.8)}' +
        '82%{transform:translateY(-2px) scale(.95,1.05)}100%{transform:translateY(0) scale(1,1)}}' +
        '.d{animation:hop .62s cubic-bezier(.3,.7,.4,1) 1 both}'
      : ''
  const mark = isOn
    ? `<circle cx="8" cy="15" r="5" fill="${MINT}"/><circle cx="6.4" cy="13.4" r="1.4" fill="#ffffff" opacity=".7"/>`
    : '<circle cx="8" cy="15" r="4.2" fill="none" stroke="#8a8f98" stroke-width="1.6"/>'
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 21" width="16" height="21">' +
    `<!-- press ${press} -->` +
    `<style>.d{transform-origin:8px 20px;transform-box:view-box}${hop}</style>` +
    `<g class="d">${mark}</g>` +
    '</svg>'
  )
}

const same = (a: readonly Ring[], b: readonly Ring[]) =>
  a.length === b.length && a.every((r, i) => r.label === b[i]!.label && r.left === b[i]!.left)

// ---------------------------------------------------------------- the hooks

export const register: Register = on => {
  // The reply so far in this turn, and when the overlay last heard of it.
  let reply = ''
  let lastPush = 0
  let tick = 0
  let lastLook = ''
  let timer: { cancel: () => void } | undefined
  let presses = 0

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'monkey',
      description: 'Show or hide the builder monkey',
    })
    await $.command.register({
      name: 'swarm',
      description: 'Unleash (or cage) the ULTIMATE EXTREME CRAZY SWARM of builder monkeys',
    })
    await $.command.register({
      name: 'monkey-check',
      description: 'Say whether the app has asked the builder monkey to draw',
    })
    // The first version drew a whole pane; the monkey floats now.
    await $.ui.close({ id: OLD_PANE }).catch(() => undefined)

    const saved = await $.store.get('concise')
    await update($, concise, () => saved === true)
    const swarming = await $.store.get('swarm')
    await update($, swarm, () => swarming === true)
    const usage = await $.session.usage()
    await update($, rings, () => toRings(usage.rateLimits, usage.context))

    timer?.cancel()
    timer = $.clock.every(250, async () => {
      tick = (tick + 1) % 1_000_000
      if (await read($, swarm)) {
        await update($, frame, () => tick)
        return
      }
      const s = await read($, call)
      if (s.hidden) return
      const now = look(s.mood, tick)
      if (now === lastLook) return
      lastLook = now
      await update($, frame, () => tick)
    })

    return next(e)
  })

  on('command.run', { command: 'monkey' }, async $ => {
    await $.ui.close({ id: OLD_PANE }).catch(() => undefined)
    const s = await update($, call, (now): CallState => ({ ...now, hidden: !now.hidden }))

    return { text: s.hidden ? 'The builder monkey is on smoko (hidden). /monkey brings it back.' : 'The builder monkey is back on site.' }
  })

  on('command.run', { command: 'swarm' }, async $ => {
    const isOn = await update($, swarm, now => !now)
    await $.store.set('swarm', isOn)
    return { text: isOn ? '🐒🐒🐒 ULTIMATE EXTREME CRAZY SWARM UNLEASHED 🐒🐒🐒 (/swarm to cage them)' : 'The swarm is back in its cage.' }
  })

  on('command.run', { command: 'monkey-check' }, async $ => {
    const s = await read($, seen)
    const c = await read($, call)
    if (s.count === 0) {
      return { text: `The app has not asked the monkey to draw since the mod loaded (hidden: ${c.hidden}). It draws in the band above the message box.` }
    }
    return {
      text: `Asked to draw ${s.count} times on ${s.surface}. Band: ${s.maxColumns} columns wide, up to ${s.floatRows} rows. Mood: ${c.mood}, hidden: ${c.hidden}.`,
    }
  })

  on('prompt.submit', async ($, e, next) => {
    if (!e.command && !e.isMeta) {
      const said = spoken(e.text)
      if (said) {
        reply = ''
        await update($, call, (now): CallState => ({ ...now, mood: 'listening', who: 'you', text: tail(said, 120), tool: '' }))
      }
    }

    // "Answer concisely" and the swarm's orders, handed to the model with each
    // prompt while their toggles are on.
    if (e.command || e.isMeta || e.text.trim() === '') return next(e)
    const notes: string[] = []
    if (await read($, swarm)) notes.push(SWARM_NOTE)
    if (await read($, concise)) notes.push(CONCISE_NOTE)
    if (notes.length === 0) return next(e)
    return next({ ...e, context: [...(e.context ?? []), ...notes] })
  }).catch(($, e, next) => next(e))

  // Keep the rings current whenever a usage figure moves.
  on('session.measure', async ($, e, next) => {
    const fresh = toRings(e.rateLimits, e.context)
    const current = await read($, rings)
    if (!same(current, fresh)) {
      await update($, rings, () => fresh)
    }
    return next(e)
  })

  on('prompt.change', async ($, e, next) => {
    const current = await read($, view)
    await update($, draft, () => e.text)
    // Drop a stale suggestion once the person edits the draft away from it.
    if (
      (current.kind === 'ready' && e.text !== current.source && e.text !== current.improved) ||
      (current.kind === 'error' && e.origin.kind !== 'plugin')
    ) {
      await update($, view, (): ImproverView => ({ kind: 'idle' }))
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId) return yield* next(e)

    const stream = next(e)
    for await (const chunk of stream) {
      if (chunk.kind === 'thinking') {
        const s = await read($, call)
        if (s.mood !== 'thinking' && s.mood !== 'talking') {
          await update($, call, (now): CallState => ({ ...now, mood: 'thinking', tool: '' }))
        }
      } else if (chunk.kind === 'text') {
        reply += chunk.text
        const at = Date.now()
        if (at - lastPush > 150) {
          lastPush = at
          const words = tail(plain(reply), 120)
          await update($, call, (now): CallState => ({ ...now, mood: 'talking', who: 'claude', text: words, tool: '' }))
        }
      } else if (chunk.kind === 'tool') {
        await update($, call, (now): CallState => ({ ...now, mood: 'working', tool: chunk.name }))
      }
      yield chunk
    }
    if (reply) {
      const words = tail(plain(reply), 120)
      await update($, call, (now): CallState => ({ ...now, who: 'claude', text: words }))
    }

    return stream.result
  })

  on('tool.call', async ($, e, next) => {
    if (!e.agentId) {
      await update($, call, (now): CallState => ({ ...now, mood: 'working', tool: e.tool })).catch(() => undefined)
    }

    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    if (!e.agentId) {
      reply = ''
      await update($, call, (now): CallState => ({ ...now, mood: 'idle', tool: '' }))
    }

    return next(e)
  })

  // The band directly above the message box: drawn on every surface, with
  // nothing to open. The monkey stands at its right end, bubble beside it.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const s = await read($, call)
    const before = await read($, seen)
    if (before.count < 1_000_000) {
      const now: Seen = {
        count: before.count + 1,
        surface: e.surface,
        maxColumns: e.props.bodyColumns,
        floatRows: e.props.maxRows,
        floatColumns: 0,
      }
      // Kept quietly: a write here would redraw this row again.
      void $.state.set({ plugin: 'builder-monkey', key: 'seen' }, now).catch(() => undefined)
    }
    const els = $.ui.resolve(e)
    const { Box, Button, Text } = els

    // ---- The prompt improver's row, hidden while Claude is working.
    const current = await read($, view)
    const isConcise = await read($, concise)
    const ringList = await read($, rings)
    const bouncing = await read($, bounce)
    const isSwarm = await read($, swarm)

    // Every letter its own color, left to right across the gradient.
    const glow = (label: string) => {
      const chars = [...label]
      return chars.map((ch, i) => (
        <Text bold color={colorAt(chars.length > 1 ? i / (chars.length - 1) : 0)}>
          {ch}
        </Text>
      ))
    }

    const improve = async () => {
      const box = await $.prompt.read()
      const source = box.text
      if (source.trim() === '') {
        $.ui.toast('Type your prompt first, then press Improve.')
        return
      }
      await update($, view, (): ImproverView => ({ kind: 'working', source }))
      const r = await $.model.complete({
        model: 'haiku',
        system: SYSTEM,
        prompt: `Draft prompt:\n\n${source}`,
        effort: 'low',
        maxTokens: 2048,
        timeoutMs: 30000,
      })
      if (r.isAnswered && r.text.trim() !== '') {
        await update($, view, (): ImproverView => ({ kind: 'ready', source, improved: r.text.trim() }))
      } else {
        await update($, view, (): ImproverView => ({ kind: 'error', message: 'Could not improve this one. Try again.' }))
      }
    }

    const accept = async (improved: string) => {
      await $.prompt.fill({ text: improved, mode: 'replace' })
      await update($, view, (): ImproverView => ({ kind: 'idle' }))
    }

    const toggleConcise = async () => {
      const isOn = !isConcise
      // Bounce the dot, then let it rest once the hop is over.
      const press = ++presses
      await update($, bounce, () => press)
      $.clock.after(700, () => update($, bounce, n => (n === press ? 0 : n)))
      await update($, concise, () => isOn)
      await $.store.set('concise', isOn)
      $.ui.toast(isOn ? 'Concise mode on: Claude will answer briefly.' : 'Concise mode off.')
    }

    const toggleSwarm = async () => {
      const isOn = await update($, swarm, now => !now)
      await $.store.set('swarm', isOn)
      $.ui.toast(isOn ? '🐒 ULTIMATE EXTREME CRAZY SWARM UNLEASHED' : 'The swarm is back in its cage.')
    }

    const swarmButton = (
      <Button key="swarm" plain onPress={toggleSwarm}>
        <Text size="footnote" weight="medium" hover={{ scope: 'swarm', underline: true }}>
          <Text>🐒 </Text>
          {isSwarm ? <Text dimColor>Cage swarm</Text> : glow('SWARM')}
        </Text>
      </Button>
    )

    const SEP = <Text dimColor size="footnote">·</Text>

    const improveButton = (label: string) => (
      <Button key="improve" plain onPress={improve}>
        <Text size="footnote" weight="medium" hover={{ scope: 'improve', underline: true }}>
          <Text color={PINK}>✦ </Text>
          {glow(label)}
        </Text>
      </Button>
    )

    // Where the surface draws Svg the dot is a little drawing that bounces on
    // a press; the terminal keeps the ● / ○ glyph.
    const conciseToggle =
      e.surface !== 'terminal' && 'Svg' in els ? (
        <Button key="concise" label={isConcise ? 'Concise on' : 'Concise off'} plain onPress={toggleConcise}>
          <Box flexDirection="row" alignItems="flex-end" gap={0}>
            <els.Svg source={conciseDot(isConcise, bouncing)} alt="" width={16} height={21} />
            <Text size="footnote" color={isConcise ? MINT : undefined} dimColor={!isConcise} hover={{ scope: 'concise', dimColor: false, underline: true }}>
              Concise
            </Text>
          </Box>
        </Button>
      ) : (
        <Button key="concise" plain onPress={toggleConcise}>
          <Text size="footnote" color={isConcise ? MINT : undefined} dimColor={!isConcise} hover={{ scope: 'concise', dimColor: false, underline: true }}>
            {isConcise ? '● Concise' : '○ Concise'}
          </Text>
        </Button>
      )

    // Little rings: how much of each limit is left.
    const ringEls = ringList.map(r => (
      <Text key={`ring-${r.label}`} size="footnote" tabular>
        <Text color={ringColor(r.left)}>{glyphFor(r.left)} </Text>
        <Text dimColor>{r.label} </Text>
        <Text>{r.left}%</Text>
      </Text>
    ))

    const row = (left: RenderChildren[]) => {
      const lead: RenderChildren[] = []
      left.forEach((part, i) => {
        if (i > 0) lead.push(SEP)
        lead.push(part)
      })
      const children: RenderChildren[] = [
        <Box key="lead" gap={1} alignItems="center">
          {lead}
        </Box>,
      ]
      if (ringEls.length > 0) {
        children.push(
          <Box key="rings" gap={2} alignItems="center">
            {ringEls}
          </Box>,
        )
      }
      return (
        <Box width="100%" justifyContent="space-between" alignItems="center">
          {children}
        </Box>
      )
    }

    let tools: RenderChildren = null
    if (!e.props.isWorking) {
      if (current.kind === 'working') {
        tools = row([
          <Text size="footnote" dimColor italic>
            ✦ Improving…
          </Text>,
          conciseToggle,
          swarmButton,
        ])
      } else if (current.kind === 'ready') {
        tools = (
          <Box flexDirection="column" gap={1}>
            <Box flexDirection="column">
              <Text size="caption" color={VIOLET} weight="semibold">
                SUGGESTED
              </Text>
              <Text maxLines={8}>{current.improved}</Text>
            </Box>
            {row([
              <Button key="use" plain onPress={() => accept(current.improved)}>
                <Text size="footnote" weight="semibold" color={MINT} hover={{ scope: 'use', underline: true }}>
                  ↵ Use it
                </Text>
              </Button>,
              <Button key="retry" plain onPress={improve}>
                <Text size="footnote" dimColor hover={{ scope: 'retry', dimColor: false, underline: true }}>
                  ↻ Retry
                </Text>
              </Button>,
              <Button key="dismiss" plain onPress={() => update($, view, (): ImproverView => ({ kind: 'idle' }))}>
                <Text size="footnote" dimColor hover={{ scope: 'dismiss', dimColor: false, underline: true }}>
                  ✕ Dismiss
                </Text>
              </Button>,
              conciseToggle,
              swarmButton,
            ])}
          </Box>
        )
      } else if (current.kind === 'error') {
        tools = row([
          <Text size="footnote" color={RED}>
            ⚠ Couldn't improve that
          </Text>,
          improveButton('Retry'),
          conciseToggle,
          swarmButton,
        ])
      } else {
        tools = row([improveButton('Improve prompt'), conciseToggle, swarmButton])
      }
    }

    if (s.hidden && tools === null && !isSwarm) return next(e)

    // ---- The monkey.

    const words = s.mood === 'working' ? `🔨 ${LABEL.working}${s.tool ? `: ${s.tool}` : ''}` : s.text
    const accent = s.mood === 'working' ? '#ffcc00' : s.who === 'you' ? '#8fd3ff' : '#ff7a00'
    const who = s.mood === 'working' ? 'Monkey' : s.who === 'you' ? 'You' : 'Claude'
    // The speaker's colour, deep enough to read on frosted glass.
    const ink = s.mood === 'working' ? '#a16207' : s.who === 'you' ? '#1f6f99' : '#c2410c'
    // The terminal has no see-through colours or blur: it keeps the solid bubble.
    const isGlass = e.surface !== 'terminal'
    const room = e.props.bodyColumns || 60
    const bubbleWidth = Math.min(34, room - W - 40)
    const hasBubble = s.mood !== 'idle' && words !== '' && bubbleWidth >= 16

    let art
    if (e.surface !== 'terminal' && 'Svg' in els) {
      art = <els.Svg source={scene(s.mood)} alt={`Builder monkey: ${LABEL[s.mood]}`} width={96} height={104} isInteractive />
    } else {
      const f = await read($, frame)
      art = (
        <Box flexDirection="column">
          {toRows(compose(s.mood, f)).map(runs => (
            <Text wrap="clip">
              {runs.map(run => (
                <Text {...(run.color ? { color: run.color } : {})} {...(run.background ? { backgroundColor: run.background } : {})}>
                  {run.text}
                </Text>
              ))}
            </Text>
          ))}
        </Box>
      )
    }

    const monkey = s.hidden ? null : (
      <Box key="monkey" flexDirection="row" justifyContent="flex-end" alignItems="flex-end" gap={1}>
        {hasBubble &&
          (isGlass ? (
            // Liquid glass: a see-through frosted tint, a bright rim, a soft
            // sheen along the top and a faint glow of the speaker's colour.
            <Box key="glass" flexDirection="column" width={bubbleWidth} borderStyle="round" borderColor="#ffffffd9" backgroundColor="#ffffff38" paddingX={1}>
              <Box position="absolute" top={0} left={1} right={1} height={1} blur={1} backgroundColor="#ffffff99" />
              <Box position="absolute" bottom={0} right={1} width={10} height={1} blur={1.6} backgroundColor={`${accent}66`} />
              <Text bold color={ink}>
                {who}
              </Text>
              <Text color="#0f2a33" maxLines={3}>
                {words}
              </Text>
            </Box>
          ) : (
            <Box key="solid" flexDirection="column" width={bubbleWidth} borderStyle="round" borderColor={accent} backgroundColor="#1e1f24" paddingX={1}>
              <Text bold color={accent}>
                {who}
              </Text>
              <Text color="#f2f2f2" maxLines={3}>
                {words}
              </Text>
            </Box>
          ))}
        {art}
      </Box>
    )

    // While Improve works, the rainbow runs along the message box's top edge.
    let rainbow: RenderChildren = null
    if (current.kind === 'working') {
      rainbow =
        e.surface !== 'terminal' && 'Svg' in els ? (
          <Box key="rainbow" width="100%">
            <els.Svg source={RAINBOW} alt="" height={4} isInteractive />
          </Box>
        ) : (
          <Box key="rainbow" width="100%">
            <Text wrap="clip">
              {Array.from({ length: Math.max(8, (e.props.bodyColumns || 60) - 1) }, (_: unknown, i: number) => (
                <Text color={colorAt(i / Math.max(8, (e.props.bodyColumns || 60) - 1))}>━</Text>
              ))}
            </Text>
          </Box>
        )
    }

    // The swarm, across the whole band above everything else.
    let swarmRow: RenderChildren = null
    if (isSwarm) {
      const title = (
        <Text key="swarm-title" bold>
          {glow('🐒 ULTIMATE EXTREME CRAZY SWARM 🐒')}
        </Text>
      )
      if (e.surface !== 'terminal' && 'Svg' in els) {
        swarmRow = (
          <Box key="swarm-row" width="100%" flexDirection="column" alignItems="center">
            {title}
            <els.Svg source={swarmScene(e.props.isWorking)} alt="The ULTIMATE EXTREME CRAZY SWARM" height={90} isInteractive />
          </Box>
        )
      } else {
        const f = await read($, frame)
        const count = Math.max(1, Math.min(6, Math.floor(((e.props.bodyColumns || 60) - 2) / W)))
        swarmRow = (
          <Box key="swarm-row" width="100%" flexDirection="column">
            {title}
            {swarmRows(f, count).map(runs => (
              <Text wrap="clip">
                {runs.map(run => (
                  <Text {...(run.color ? { color: run.color } : {})} {...(run.background ? { backgroundColor: run.background } : {})}>
                    {run.text}
                  </Text>
                ))}
              </Text>
            ))}
          </Box>
        )
      }
    }

    // Improver and usage on the left, the monkey at the right end.
    return (
      <Box width="100%" flexDirection="column">
        {swarmRow}
        <Box width="100%" flexDirection="row" alignItems="flex-end" gap={2}>
          <Box key="tools" flexDirection="column" flexGrow={1} flexShrink={1}>
            {tools}
          </Box>
          {monkey}
        </Box>
        {rainbow}
      </Box>
    )
  })
}
