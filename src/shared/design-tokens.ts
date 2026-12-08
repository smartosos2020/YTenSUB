export type Scheme = 'night' | 'day'
export type AccentKey = 'blue' | 'green' | 'purple' | 'orange' | 'pink' | 'red'
export type Platform = 'desktop' | 'mobile'

export interface Palette {
  bg: string
  panel: string
  elev: string
  glass: string
  line: string
  line2: string
  fg: string
  fg2: string
  fg3: string
  accent: string
  accentSoft: string
  accentText: string
  gloss: string
  ok: string
  okSoft: string
  danger: string
  dangerSoft: string
  hover: string
  hover2: string
}

export const ACCENT_KEYS: AccentKey[] = ['blue', 'green', 'purple', 'orange', 'pink', 'red']

export const ACCENT_LABELS: Record<AccentKey, string> = {
  blue: '蓝色',
  green: '绿色',
  purple: '紫色',
  orange: '橙色',
  pink: '粉色',
  red: '红色'
}

export const DEFAULT_ACCENT: AccentKey = 'blue'

interface AccentDef {
  fill: [number, number, number]
  fillHex: string
  text: string
}

const ACCENTS: Record<Scheme, Record<AccentKey, AccentDef>> = {
  night: {
    blue: { fill: [10, 132, 255], fillHex: '#0a84ff', text: '#5aa9ff' },
    green: { fill: [48, 209, 88], fillHex: '#30d158', text: '#4cd964' },
    purple: { fill: [191, 90, 242], fillHex: '#bf5af2', text: '#d08cf5' },
    orange: { fill: [255, 159, 10], fillHex: '#ff9f0a', text: '#ffb340' },
    pink: { fill: [255, 55, 95], fillHex: '#ff375f', text: '#ff6482' },
    red: { fill: [255, 69, 58], fillHex: '#ff453a', text: '#ff6961' }
  },
  day: {
    blue: { fill: [0, 122, 255], fillHex: '#007aff', text: '#0066d6' },
    green: { fill: [36, 138, 61], fillHex: '#248a3d', text: '#1f7a35' },
    purple: { fill: [137, 68, 171], fillHex: '#8944ab', text: '#7a3b9a' },
    orange: { fill: [201, 52, 0], fillHex: '#c93400', text: '#b02e00' },
    pink: { fill: [211, 15, 69], fillHex: '#d30f45', text: '#b80d3c' },
    red: { fill: [215, 0, 21], fillHex: '#d70015', text: '#b80012' }
  }
}

type BasePalette = Omit<Palette, 'accent' | 'accentSoft' | 'accentText'>

const NIGHT: BasePalette = {
  bg: '#0b0c10',
  panel: '#121419',
  elev: '#1b1d24',
  glass: 'rgba(22,24,30,0.88)',
  line: 'rgba(255,255,255,0.08)',
  line2: 'rgba(255,255,255,0.14)',
  fg: '#f5f5f7',
  fg2: '#a1a1a8',
  fg3: '#64646c',
  gloss: '#ffb340',
  ok: '#30d158',
  okSoft: 'rgba(48,209,88,0.16)',
  danger: '#ff453a',
  dangerSoft: 'rgba(255,69,58,0.16)',
  hover: 'rgba(255,255,255,0.06)',
  hover2: 'rgba(255,255,255,0.1)'
}

const DAY: BasePalette = {
  bg: '#ececf0',
  panel: '#ffffff',
  elev: '#ffffff',
  glass: 'rgba(255,255,255,0.92)',
  line: 'rgba(0,0,0,0.08)',
  line2: 'rgba(0,0,0,0.14)',
  fg: '#1d1d1f',
  fg2: '#6e6e73',
  fg3: '#a1a1a6',
  gloss: '#c26a00',
  ok: '#34c759',
  okSoft: 'rgba(52,199,89,0.14)',
  danger: '#ff3b30',
  dangerSoft: 'rgba(255,59,48,0.1)',
  hover: 'rgba(0,0,0,0.04)',
  hover2: 'rgba(0,0,0,0.07)'
}

const DAY_MOBILE_BG = '#f2f2f6'

function resolveAccent(accent: string): AccentKey {
  return (ACCENT_KEYS as string[]).includes(accent) ? (accent as AccentKey) : DEFAULT_ACCENT
}

export function palette(scheme: Scheme, accent: string, platform: Platform = 'desktop'): Palette {
  const key = resolveAccent(accent)
  const def = ACCENTS[scheme][key]
  const base = scheme === 'night' ? NIGHT : DAY
  const alpha = scheme === 'night' ? 0.16 : 0.1
  const [r, g, b] = def.fill
  return {
    ...base,
    bg: scheme === 'day' && platform === 'mobile' ? DAY_MOBILE_BG : base.bg,
    accent: def.fillHex,
    accentSoft: `rgba(${r},${g},${b},${alpha})`,
    accentText: def.text
  }
}

export function accentSwatch(accent: AccentKey): string {
  return ACCENTS.night[accent].fillHex
}

export function paletteCssVars(p: Palette): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const [name, value] of Object.entries(p)) {
    const kebab = name.replace(/([a-z])([A-Z])/g, '$1-$2').replace(/([a-z])(\d)/g, '$1-$2').toLowerCase()
    vars[`--yt-${kebab}`] = value
  }
  return vars
}

export const LEVEL_COLORS: Record<'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2', string> = {
  A1: '#14a37f',
  A2: '#14a37f',
  B1: '#0a84ff',
  B2: '#5e5ce6',
  C1: '#bf5af2',
  C2: '#bf5af2'
}

export const RADIUS = { xs: 6, sm: 9, md: 12, lg: 16, xl: 24, full: 999 } as const
export const FONT_SIZE = {
  xs: 11,
  sm: 12,
  base: 13.5,
  md: 15,
  lg: 17,
  xl: 21,
  title: 26,
  mobileTitle: 30
} as const
export const MOTION = { fast: 150, base: 250 } as const
