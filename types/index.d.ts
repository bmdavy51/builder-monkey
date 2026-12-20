export type Mood = 'idle' | 'listening' | 'thinking' | 'working' | 'talking'

export type CallState = {
  mood: Mood
  /** Whose words the speech bubble shows. */
  who: 'none' | 'you' | 'claude'
  text: string
  /** The tool being used while the monkey is on the tools. */
  tool: string
  /** Hidden with /monkey. */
  hidden: boolean
}

/** What the app last asked of the overlay, for /monkey-check. */
export type Seen = {
  count: number
  surface: string
  maxColumns: number
  floatRows: number
  floatColumns: number
}

/** The prompt improver's state. */
export type ImproverView =
  | { kind: 'idle' }
  | { kind: 'working'; source: string }
  | { kind: 'ready'; source: string; improved: string }
  | { kind: 'error'; message: string }

/** One usage ring: how much of a limit is still left, 0 to 100. */
export type Ring = { label: string; left: number }

declare module 'claude-code' {
  interface PluginState {
    'builder-monkey': {
      call: Shaped<CallState>
      frame: number
      seen: Seen
      view: ImproverView
      draft: string
      concise: boolean
      rings: Ring[]
      /** Non-zero while the Concise dot bounces: which press it bounces for. */
      bounce: number
      /** The ULTIMATE EXTREME CRAZY SWARM, on or off. */
      swarm: boolean
    }
  }
}
