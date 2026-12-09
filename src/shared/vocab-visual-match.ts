/**
 * 生词卡配图的选图规则：桌面端与手机端共用的唯一实现（纯函数，不联网）。
 *
 * 顺序：手工 emoji 表 → CLDR emoji 关键词 → Mulberry 符号 → 维基百科词条首图。
 * 每一步都要用卡片上的中文释义核对，宁可不配图也不配一张和词义无关的图。
 * 联网下载与缓存由各端自己实现（src/main/vocab-visuals.ts、mobile/src/lib/vocabVisual.ts）。
 *
 * 数据表 vocab-visual-data.json 由 scripts/gen-vocab-visual-data.mjs 生成：
 * CLDR 关键词（Unicode License v3）与 Mulberry Symbols 文件名（CC BY-SA 4.0，固定提交）。
 */
import data from './vocab-visual-data.json'

export interface VisualAttribution {
  creator: string
  license: string
  licenseUrl: string
  sourceUrl: string
}

export const NOTO_ATTRIBUTION: VisualAttribution = {
  creator: 'Google Noto Emoji',
  license: 'Apache 2.0',
  licenseUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
  sourceUrl: 'https://github.com/googlefonts/noto-emoji'
}

export const MULBERRY_ATTRIBUTION: VisualAttribution = {
  creator: 'Mulberry Symbols (Steve Lee)',
  license: 'CC BY-SA 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  sourceUrl: 'https://mulberrysymbols.org'
}

/** 不联网就能确定的候选：emoji（Noto 图）与 Mulberry 符号 */
export interface OfflineVisualCandidate {
  source: 'noto' | 'mulberry'
  /** noto：去掉 FE0F 的码位串（emoji_u 后缀）；mulberry：符号文件名（不含 .svg） */
  id: string
  alt: string
  emoji?: string
}

/**
 * 人工核对过的常见概念：命中直接用，不再核对释义。
 * 只放含义稳定的词，避免把一词多义的抽象词错误映射成 emoji。
 */
const HAND_EMOJI: Record<string, string> = {
  apple: '🍎', banana: '🍌', orange: '🍊', lemon: '🍋', grape: '🍇', watermelon: '🍉',
  strawberry: '🍓', cherry: '🍒', peach: '🍑', pear: '🍐', pineapple: '🍍', avocado: '🥑',
  bread: '🍞', cheese: '🧀', egg: '🥚', rice: '🍚', pizza: '🍕', hamburger: '🍔', cake: '🍰',
  coffee: '☕', tea: '🍵', beer: '🍺', wine: '🍷', water: '💧',
  dog: '🐕', cat: '🐈', mouse: '🐁', rabbit: '🐇', fox: '🦊', bear: '🐻', panda: '🐼',
  lion: '🦁', tiger: '🐅', horse: '🐎', cow: '🐄', pig: '🐖', sheep: '🐑', monkey: '🐒',
  elephant: '🐘', giraffe: '🦒',
  chicken: '🐔', duck: '🦆', bird: '🐦', eagle: '🦅', fish: '🐟', whale: '🐋', dolphin: '🐬',
  shark: '🦈', octopus: '🐙', butterfly: '🦋', bee: '🐝', ant: '🐜', spider: '🕷️',
  sun: '☀️', moon: '🌙', star: '⭐', cloud: '☁️', rain: '🌧️', snow: '❄️', fire: '🔥',
  tree: '🌳', flower: '🌸', leaf: '🍃', mountain: '⛰️', ocean: '🌊', earth: '🌍',
  house: '🏠', school: '🏫', hospital: '🏥', bank: '🏦', hotel: '🏨', church: '⛪', factory: '🏭',
  car: '🚗', bus: '🚌', train: '🚆', airplane: '✈️', bicycle: '🚲', motorcycle: '🏍️', ship: '🚢',
  phone: '📱', computer: '💻', keyboard: '⌨️', camera: '📷', television: '📺', radio: '📻',
  book: '📖', newspaper: '📰', pencil: '✏️', pen: '🖊️', scissors: '✂️', key: '🔑', lock: '🔒',
  clock: '🕐', watch: '⌚', calendar: '📅', money: '💰', gift: '🎁', balloon: '🎈',
  football: '⚽', basketball: '🏀', baseball: '⚾', tennis: '🎾', guitar: '🎸', piano: '🎹',
  doctor: '🧑‍⚕️', teacher: '🧑‍🏫', student: '🧑‍🎓', farmer: '🧑‍🌾', cook: '🧑‍🍳', police: '👮',
  baby: '👶', child: '🧒', man: '👨', woman: '👩', family: '👪', friend: '🧑‍🤝‍🧑',
  eye: '👁️', ear: '👂', nose: '👃', mouth: '👄', hand: '✋', foot: '🦶', heart: '❤️', brain: '🧠',
  happy: '😊', sad: '😢', angry: '😠', afraid: '😨', surprised: '😮', tired: '😴', sick: '🤒',
  run: '🏃', walk: '🚶', swim: '🏊', dance: '💃', sleep: '🛌', eat: '🍽️', drink: '🥤',
  write: '✍️', read: '📖', listen: '👂', speak: '🗣️', think: '🤔', laugh: '😂', cry: '😭'
}

/** 一个英文词命中太多 emoji（如 face）时只认名称完全一致的，避免随手挑一个 */
const GENERIC_EMOJI_LIMIT = 8

export function notoId(emoji: string): string {
  return Array.from(emoji)
    .map((c) => c.codePointAt(0)!)
    .filter((cp) => cp !== 0xfe0f)
    .map((cp) => cp.toString(16))
    .join('_')
}

export function notoSvgUrl(id: string): string {
  return `https://raw.githubusercontent.com/googlefonts/noto-emoji/main/2D/svg/emoji_u${id}.svg`
}

export function notoPngUrl(id: string): string {
  return `https://raw.githubusercontent.com/googlefonts/noto-emoji/main/2D/png/128/emoji_u${id}.png`
}

export function mulberrySvgUrl(name: string): string {
  return `https://raw.githubusercontent.com/mulberrysymbols/mulberry-symbols/${data.mulberryCommit}/EN/${encodeURIComponent(name)}.svg`
}

// ---------------------------------------------------------------- 释义解析

export type PartOfSpeech = 'n' | 'v' | 'adj' | 'adv' | 'other'

/** 词性标记：n. / v. vt. vi. / a. adj. / adv. ad. 等（词典释义用逗号或分号分隔各义项） */
const POS_MARK = /(^|[\s;；,，(（])(n|vt|vi|v|aux|a|adj|adv|ad|prep|conj|pron|int|interj|num|art|abbr)\./gi
const POS_MAP: Record<string, PartOfSpeech> = {
  n: 'n', v: 'v', vt: 'v', vi: 'v', aux: 'v', a: 'adj', adj: 'adj', adv: 'adv', ad: 'adv'
}
/** 学科标签：[化]、[计] 等 */
const DOMAIN_TAG = /\[[^\]]*\]|【[^】]*】/g
const CJK = /[㐀-鿿]/
const TERM_SPLIT = /[\s,，;；、/|()（）<>《》"“”'‘’.。:：!！?？…~～-]+/

export function translationPos(translation: string): Set<PartOfSpeech> {
  const pos = new Set<PartOfSpeech>()
  for (const m of translation.matchAll(POS_MARK)) pos.add(POS_MAP[m[2].toLowerCase()] ?? 'other')
  if (/名词/.test(translation)) pos.add('n')
  if (/动词/.test(translation)) pos.add('v')
  if (/形容词/.test(translation)) pos.add('adj')
  return pos
}

function cjkText(translation: string): string {
  return translation.replace(DOMAIN_TAG, ' ')
}

/** 释义里的中文义项（“生气的”同时保留“生气”） */
export function zhTerms(translation: string): string[] {
  const terms = new Set<string>()
  const text = cjkText(translation).replace(POS_MARK, '$1 ')
  for (const raw of text.split(TERM_SPLIT)) {
    const term = Array.from(raw).filter((c) => CJK.test(c)).join('')
    if (!term) continue
    terms.add(term)
    const stem = term.replace(/[的地得]$/, '')
    if (stem && stem !== term) terms.add(stem)
  }
  return [...terms]
}

/**
 * 中文关键词与释义的重叠数：关键词（≥2 字）出现在释义里，或某个完整义项出现在关键词里，
 * 都算一处重叠。单字关键词（如“脸”）只在它本身就是一个义项时才算，避免“脸”命中“脸色”。
 */
export function zhOverlap(keywords: string[], translation: string): number {
  const text = cjkText(translation)
  const terms = zhTerms(translation)
  let count = 0
  for (const k of keywords) {
    if (!k) continue
    if ((Array.from(k).length >= 2 && text.includes(k)) || terms.some((t) => k.includes(t))) count++
  }
  return count
}

// ---------------------------------------------------------------- emoji

interface EmojiEntry {
  emoji: string
  enName: string
  zhName: string
  zh: string[]
}

let emojiIndex: Map<string, EmojiEntry[]> | null = null

function emojiByKeyword(): Map<string, EmojiEntry[]> {
  if (emojiIndex) return emojiIndex
  emojiIndex = new Map()
  for (const [emoji, enKeywords, enName, zhKeywords, zhName] of data.emoji as string[][]) {
    const entry: EmojiEntry = { emoji, enName, zhName, zh: zhKeywords.split('|').filter(Boolean) }
    for (const k of enKeywords.split('|')) {
      if (!k) continue
      const list = emojiIndex.get(k)
      if (list) list.push(entry)
      else emojiIndex.set(k, [entry])
    }
  }
  return emojiIndex
}

export function emojiCandidates(word: string, translation: string): OfflineVisualCandidate[] {
  const w = word.trim().toLowerCase()
  if (!w) return []
  const out: OfflineVisualCandidate[] = []
  const hand = HAND_EMOJI[w]
  if (hand) out.push({ source: 'noto', id: notoId(hand), alt: word.trim(), emoji: hand })

  const entries = emojiByKeyword().get(w) ?? []
  const terms = zhTerms(translation)
  const generic = entries.length > GENERIC_EMOJI_LIMIT
  const scored: Array<{ entry: EmojiEntry; score: number }> = []
  for (const entry of entries) {
    const overlap = zhOverlap(entry.zh, translation)
    if (overlap === 0) continue
    const exactEn = entry.enName === w
    const exactZh = terms.includes(entry.zhName)
    if (generic && !exactEn && !exactZh) continue
    const score = (exactEn ? 4 : 0) + (exactZh ? 3 : 0) + overlap - Array.from(entry.emoji).length * 0.01
    scored.push({ entry, score })
  }
  scored.sort((a, b) => b.score - a.score)
  for (const { entry } of scored) {
    const id = notoId(entry.emoji)
    if (out.some((c) => c.id === id)) continue
    out.push({ source: 'noto', id, alt: word.trim(), emoji: entry.emoji })
  }
  return out
}

// ---------------------------------------------------------------- Mulberry

interface MulberryEntry {
  name: string
  /** 名称里的单词（去掉编号与“, to”） */
  tokens: string[]
  verb: boolean
  numbered: boolean
}

let mulberryIndex: Map<string, MulberryEntry[]> | null = null

function mulberryByHead(): Map<string, MulberryEntry[]> {
  if (mulberryIndex) return mulberryIndex
  mulberryIndex = new Map()
  for (const name of data.mulberry as string[]) {
    const spaced = name.replace(/_/g, ' ').toLowerCase()
    const verb = /,\s*to\s*$/.test(spaced)
    const words = spaced.replace(/,\s*to\s*$/, '').split(/[\s,]+/).filter(Boolean)
    const tokens = words.filter((t) => !/^\d+$/.test(t))
    if (tokens.length === 0) continue
    const entry: MulberryEntry = { name, tokens, verb, numbered: tokens.length !== words.length }
    const list = mulberryIndex.get(tokens[0])
    if (list) list.push(entry)
    else mulberryIndex.set(tokens[0], [entry])
  }
  return mulberryIndex
}

/**
 * Mulberry 没有中文关键词，改用词性核对：动词符号（名字带“, to”）要求释义里有动词，
 * 其他符号要求有名词或形容词；释义完全没有词性标记时放行（中文关键词核对做不了，靠英文完全一致）。
 */
export function mulberryCandidates(word: string, translation: string): OfflineVisualCandidate[] {
  const w = word.trim().toLowerCase()
  const parts = w.split(/\s+/).filter(Boolean)
  if (parts.length === 0) return []
  const pos = translationPos(translation)
  const posOk = (e: MulberryEntry): boolean =>
    pos.size === 0 || (e.verb ? pos.has('v') : pos.has('n') || pos.has('adj'))
  const scored: Array<{ entry: MulberryEntry; score: number }> = []
  for (const entry of mulberryByHead().get(parts[0]) ?? []) {
    // 只认名称与生词完全一致的符号（可带编号）：带修饰词的会配错，如 flag → flag_Afghanistan、spring → spring_onions
    if (!posOk(entry) || entry.tokens.join(' ') !== parts.join(' ')) continue
    scored.push({ entry, score: entry.numbered ? 1 : 2 })
  }
  scored.sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name, 'en', { numeric: true }))
  return scored.map(({ entry }) => ({
    source: 'mulberry' as const,
    id: entry.name,
    alt: entry.tokens.join(' ')
  }))
}

/** 不联网的候选，按优先顺序：emoji（手工表 + CLDR）→ Mulberry */
export function offlineVisualCandidates(word: string, translation: string): OfflineVisualCandidate[] {
  return [...emojiCandidates(word, translation), ...mulberryCandidates(word, translation)]
}

// ---------------------------------------------------------------- 维基百科

/** 只给名词查维基百科；释义完全没有词性标记时也查（靠中文词条名核对） */
export function wikipediaEligible(translation: string): boolean {
  const pos = translationPos(translation)
  return pos.size === 0 || pos.has('n')
}

const WIKI_PARAMS = 'action=query&format=json&formatversion=2&origin=*'

export function wikipediaPageUrl(word: string): string {
  const params = new URLSearchParams({
    redirects: '1',
    titles: word.trim(),
    prop: 'pageimages|langlinks|pageprops',
    piprop: 'name',
    lllang: 'zh',
    ppprop: 'disambiguation'
  })
  return `https://en.wikipedia.org/w/api.php?${WIKI_PARAMS}&${params}`
}

export interface WikipediaPage {
  pageId: number
  title: string
  imageFile: string
  zhTitle: string
}

/** 词条存在、不是消歧义页、有首图、有中文版，才返回 */
export function parseWikipediaPage(body: unknown): WikipediaPage | null {
  const page = (body as { query?: { pages?: Array<Record<string, unknown>> } } | null)?.query?.pages?.[0]
  if (!page || page.missing || typeof page.pageid !== 'number') return null
  if ((page.pageprops as Record<string, unknown> | undefined)?.disambiguation !== undefined) return null
  const imageFile = typeof page.pageimage === 'string' ? page.pageimage : ''
  const zh = (page.langlinks as Array<{ lang?: string; title?: string }> | undefined)?.find((l) => l.lang === 'zh')
  if (!imageFile || !zh?.title) return null
  return { pageId: page.pageid, title: String(page.title ?? ''), imageFile, zhTitle: zh.title }
}

export function zhVariantUrl(zhTitle: string): string {
  const params = new URLSearchParams({ titles: zhTitle, prop: 'info', inprop: 'varianttitles' })
  return `https://zh.wikipedia.org/w/api.php?${WIKI_PARAMS}&${params}`
}

/** 中文词条名转简体（腳手架 → 脚手架）；拿不到就用原名 */
export function parseZhVariant(body: unknown, fallback: string): string {
  const page = (body as { query?: { pages?: Array<{ varianttitles?: Record<string, string> }> } } | null)?.query?.pages?.[0]
  return page?.varianttitles?.['zh-cn'] || page?.varianttitles?.['zh-hans'] || fallback
}

/** 中文词条名与释义核对：词条名出现在释义里，或某个 ≥2 字的义项出现在词条名里 */
export function wikipediaTitleMatches(zhTitle: string, translation: string): boolean {
  const title = zhTitle.replace(/\s*[(（][^)）]*[)）]\s*$/, '').trim()
  if (!title || !CJK.test(title)) return false
  if (cjkText(translation).includes(title)) return true
  return zhTerms(translation).some((t) => Array.from(t).length >= 2 && title.includes(t))
}

export function wikipediaImageInfoUrl(imageFile: string): string {
  const params = new URLSearchParams({
    titles: `File:${imageFile}`,
    prop: 'imageinfo',
    iiprop: 'url|extmetadata',
    iiurlwidth: '512',
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl'
  })
  return `https://en.wikipedia.org/w/api.php?${WIKI_PARAMS}&${params}`
}

export interface WikipediaImage {
  imageUrl: string
  creator?: string
  license: string
  licenseUrl?: string
  sourceUrl?: string
}

function cleanText(value: unknown): string {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/** 只接受自由授权（公有领域 / CC0 / CC BY 系列） */
export function parseWikipediaImage(body: unknown): WikipediaImage | null {
  type Info = { thumburl?: string; url?: string; descriptionurl?: string; extmetadata?: Record<string, { value?: unknown }> }
  const info = (body as { query?: { pages?: Array<{ imageinfo?: Info[] }> } } | null)?.query?.pages?.[0]?.imageinfo?.[0]
  const imageUrl = info?.thumburl || info?.url
  if (!info || !imageUrl) return null
  const meta = info.extmetadata ?? {}
  const license = cleanText(meta.LicenseShortName?.value)
  if (!/(?:public domain|cc0|cc[ -]by|^pd\b)/i.test(license)) return null
  return {
    imageUrl,
    creator: cleanText(meta.Artist?.value) || undefined,
    license,
    licenseUrl: cleanText(meta.LicenseUrl?.value) || undefined,
    sourceUrl: info.descriptionurl
  }
}
