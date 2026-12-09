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
 * 人工核对过的常见概念：[emoji, 中文核心词]。释义里出现任一核心词（| 分隔）才用，
 * 这样 bank 释义是“河岸”、fire 是“解雇”、man 存成 manned 的“有人驾驶的”时都不会配错图。
 */
const HAND_EMOJI: Record<string, [string, string]> = {
  apple: ['🍎', '苹果'], banana: ['🍌', '蕉'], orange: ['🍊', '橘|桔|柑|橙'], lemon: ['🍋', '柠檬'],
  grape: ['🍇', '葡萄'], watermelon: ['🍉', '西瓜'], strawberry: ['🍓', '草莓'], cherry: ['🍒', '樱桃'],
  peach: ['🍑', '桃'], pear: ['🍐', '梨'], pineapple: ['🍍', '菠萝|凤梨|波萝'], avocado: ['🥑', '鳄梨|牛油果'],
  bread: ['🍞', '面包'], cheese: ['🧀', '酪|芝士|起司'], egg: ['🥚', '蛋|卵'], rice: ['🍚', '米|稻'],
  pizza: ['🍕', '比萨|披萨|匹萨'], hamburger: ['🍔', '汉堡'], cake: ['🍰', '蛋糕|糕'],
  coffee: ['☕', '咖啡'], tea: ['🍵', '茶'], beer: ['🍺', '啤酒'], wine: ['🍷', '酒'], water: ['💧', '水'],
  dog: ['🐕', '狗|犬'], cat: ['🐈', '猫'], mouse: ['🐁', '老鼠'], rabbit: ['🐇', '兔'], fox: ['🦊', '狐'],
  bear: ['🐻', '熊'], panda: ['🐼', '熊猫'], lion: ['🦁', '狮'], tiger: ['🐅', '虎'], horse: ['🐎', '马'],
  cow: ['🐄', '牛'], pig: ['🐖', '猪'], sheep: ['🐑', '羊'], monkey: ['🐒', '猴|猿'], elephant: ['🐘', '象'],
  giraffe: ['🦒', '长颈鹿'], chicken: ['🐔', '鸡'], duck: ['🦆', '鸭'], bird: ['🐦', '鸟'], eagle: ['🦅', '鹰'],
  fish: ['🐟', '鱼'], whale: ['🐋', '鲸'], dolphin: ['🐬', '海豚'], shark: ['🦈', '鲨'], octopus: ['🐙', '章鱼'],
  butterfly: ['🦋', '蝴蝶|蝶'], bee: ['🐝', '蜂'], ant: ['🐜', '蚁'], spider: ['🕷️', '蜘蛛'],
  sun: ['☀️', '太阳|日光|阳光'], moon: ['🌙', '月'], star: ['⭐', '星'], cloud: ['☁️', '云'],
  rain: ['🌧️', '雨'], snow: ['❄️', '雪'], fire: ['🔥', '火'], tree: ['🌳', '树'], flower: ['🌸', '花'],
  leaf: ['🍃', '叶'], mountain: ['⛰️', '山'], ocean: ['🌊', '海'], earth: ['🌍', '地球|世界'],
  house: ['🏠', '房|住宅|屋'], school: ['🏫', '学校'], hospital: ['🏥', '医院'], bank: ['🏦', '银行'],
  hotel: ['🏨', '旅馆|酒店|宾馆|饭店'], church: ['⛪', '教堂|教会'], factory: ['🏭', '工厂'],
  car: ['🚗', '汽车|轿车|车'], bus: ['🚌', '公共汽车|巴士|公交'], train: ['🚆', '火车|列车'],
  airplane: ['✈️', '飞机'], bicycle: ['🚲', '自行车|单车|脚踏车'], motorcycle: ['🏍️', '摩托'],
  ship: ['🚢', '船|舰'], phone: ['📱', '电话|手机'], computer: ['💻', '电脑|计算机'], keyboard: ['⌨️', '键盘'],
  camera: ['📷', '相机|照相|摄影'], television: ['📺', '电视'], radio: ['📻', '收音机|无线电|电台'],
  book: ['📖', '书'], newspaper: ['📰', '报纸'], pencil: ['✏️', '铅笔'], pen: ['🖊️', '笔'],
  scissors: ['✂️', '剪'], key: ['🔑', '钥匙'], lock: ['🔒', '锁'], clock: ['🕐', '钟'], watch: ['⌚', '手表'],
  calendar: ['📅', '日历'], money: ['💰', '钱|货币|金额'], gift: ['🎁', '礼物|赠品'], balloon: ['🎈', '气球'],
  football: ['⚽', '足球|橄榄球'], basketball: ['🏀', '篮球'], baseball: ['⚾', '棒球'], tennis: ['🎾', '网球'],
  guitar: ['🎸', '吉他'], piano: ['🎹', '钢琴'],
  doctor: ['🧑‍⚕️', '医生|大夫'], teacher: ['🧑‍🏫', '教师|老师|导师'], student: ['🧑‍🎓', '学生'],
  farmer: ['🧑‍🌾', '农'], cook: ['🧑‍🍳', '厨|烹'], police: ['👮', '警'],
  baby: ['👶', '婴|宝宝|宝贝'], child: ['🧒', '孩|儿童'], man: ['👨', '男'], woman: ['👩', '女'],
  family: ['👪', '家庭|家人|家族'], friend: ['🧑‍🤝‍🧑', '朋友|友'],
  eye: ['👁️', '眼'], ear: ['👂', '耳'], nose: ['👃', '鼻'], mouth: ['👄', '嘴|口'], hand: ['✋', '手'],
  foot: ['🦶', '脚|足'], heart: ['❤️', '心'], brain: ['🧠', '脑'],
  happy: ['😊', '快乐|幸福|高兴|愉快|开心'], sad: ['😢', '悲|伤心|忧|难过'], angry: ['😠', '生气|愤怒|发怒|气愤'],
  afraid: ['😨', '怕|恐惧'], surprised: ['😮', '惊'], tired: ['😴', '累|疲|困'], sick: ['🤒', '病|不舒服|恶心'],
  run: ['🏃', '跑'], walk: ['🚶', '走|步行|散步'], swim: ['🏊', '游'], dance: ['💃', '舞'],
  sleep: ['🛌', '睡|眠'], eat: ['🍽️', '吃|食|餐'], drink: ['🥤', '喝|饮'],
  write: ['✍️', '写'], read: ['📖', '读|阅'], listen: ['👂', '听'], speak: ['🗣️', '说|讲|发言'],
  think: ['🤔', '想|思考|认为|考虑'], laugh: ['😂', '笑'], cry: ['😭', '哭']
}

/** 手工表命中且释义里有核心词；释义里没有中文时无从核对，照用 */
function handEmoji(word: string, translation: string): string | undefined {
  const hit = HAND_EMOJI[word]
  if (!hit) return undefined
  const text = cjkText(translation)
  if (!CJK.test(text)) return hit[0]
  return hit[1].split('|').some((k) => text.includes(k)) ? hit[0] : undefined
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
  const hand = handEmoji(w, translation)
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

/** 多个标题用“|”合成一次请求（匿名最多 50 个） */
const titleList = (titles: string | string[]): string => (Array.isArray(titles) ? titles : [titles]).map((t) => t.trim()).join('|')

export function wikipediaPageUrl(words: string | string[]): string {
  const params = new URLSearchParams({
    redirects: '1',
    titles: titleList(words),
    prop: 'pageimages|langlinks|pageprops',
    piprop: 'name',
    pilimit: 'max',
    lllang: 'zh',
    // langlinks 的条数上限按整批算（默认 10）：批量查询必须放开
    lllimit: 'max',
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

export function zhVariantUrl(zhTitles: string | string[]): string {
  const params = new URLSearchParams({ titles: titleList(zhTitles), prop: 'info', inprop: 'varianttitles' })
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

/** 图片授权查询：中文维基的词条首图要在中文维基查（本地文件只有那里有） */
export function wikipediaImageInfoUrl(imageFiles: string | string[], wiki: 'en' | 'zh' = 'en'): string {
  const params = new URLSearchParams({
    titles: (Array.isArray(imageFiles) ? imageFiles : [imageFiles]).map((f) => `File:${f}`).join('|'),
    prop: 'imageinfo',
    iiprop: 'url|extmetadata',
    iiurlwidth: '512',
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl'
  })
  return `https://${wiki}.wikipedia.org/w/api.php?${WIKI_PARAMS}&${params}`
}

// ---------------------------------------------------------------- 中文释义反查中文维基

/**
 * 名词义项（按释义里的顺序，≥2 字，最多 limit 个）：英文词条配不上图时拿去查中文维基。
 * 释义没有词性标记时取全部义项；“…的 / …地”是形容词、副词，不要。
 */
export function nounSenses(translation: string, limit = 4): string[] {
  const marks = [...translation.matchAll(POS_MARK)]
  const segments: string[] = []
  if (marks.length === 0) segments.push(translation)
  marks.forEach((m, i) => {
    if (POS_MAP[m[2].toLowerCase()] !== 'n') return
    const start = (m.index ?? 0) + m[0].length
    segments.push(translation.slice(start, marks[i + 1]?.index ?? translation.length))
  })
  const out: string[] = []
  for (const segment of segments) {
    const terms = zhTerms(segment)
    for (const term of terms) {
      // zhTerms 给“…的”同时留了词干：词干也不要
      const adjective = /[的地]$/.test(term) || terms.includes(`${term}的`) || terms.includes(`${term}地`)
      if (Array.from(term).length < 2 || adjective || out.includes(term)) continue
      out.push(term)
      if (out.length >= limit) return out
    }
  }
  return out
}

/** 粗略的单复数归一：pillars → pillar，boxes → box，pennies → penny */
function singular(token: string): string {
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`
  if (token.length > 4 && /(?:s|x|z|ch|sh)es$/.test(token)) return token.slice(0, -2)
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1)
  return token
}

const englishTokens = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(singular)

/**
 * 中文词条的英文版名里出现了这个生词（整词，容许单复数）：
 * Bond (finance) / Budget deficits / Space probe 都算；括注里的词不算（Bond (finance) 不能配 finance）。
 */
export function englishTitleMentions(enTitle: string, word: string): boolean {
  const title = englishTokens(enTitle.replace(/\s*\([^)]*\)/g, ' '))
  const target = englishTokens(word)
  if (target.length === 0 || title.length < target.length) return false
  for (let i = 0; i + target.length <= title.length; i++) {
    if (target.every((t, j) => title[i + j] === t)) return true
  }
  return false
}

/** 用中文义项查中文维基：繁简自动转换、跟随重定向，带英文版名与首图 */
export function zhSensePageUrl(senses: string | string[]): string {
  const params = new URLSearchParams({
    redirects: '1',
    converttitles: '1',
    titles: titleList(senses),
    prop: 'pageimages|langlinks|pageprops',
    piprop: 'name',
    pilimit: 'max',
    lllang: 'en',
    lllimit: 'max',
    ppprop: 'disambiguation'
  })
  return `https://zh.wikipedia.org/w/api.php?${WIKI_PARAMS}&${params}`
}

/**
 * 图片在中文维基被多少个条目使用（只数条目）：用来认出侧栏、导航模板里的图标。
 * fulimit 按整批算，被大量使用的图会把额度用光，调用方要看有没有 continue。
 */
export function zhFileUsageUrl(imageFiles: string[]): string {
  const params = new URLSearchParams({
    titles: imageFiles.map((f) => `File:${f}`).join('|'),
    prop: 'fileusage',
    fuprop: 'pageid',
    funamespace: '0',
    fulimit: 'max'
  })
  return `https://zh.wikipedia.org/w/api.php?${WIKI_PARAMS}&${params}`
}

/** 词条首图被这么多条目用过，就是模板里的图标或插图，不代表这个词条（真首图一般只有 1–3 个条目用） */
export const ZH_IMAGE_MAX_USES = 10

export interface ZhSensePage {
  pageId: number
  imageFile: string
  enTitle: string
}

/** 中文词条存在、不是消歧义页、有首图、有英文版，才返回 */
export function parseZhSensePage(body: unknown): ZhSensePage | null {
  const page = (body as { query?: { pages?: Array<Record<string, unknown>> } } | null)?.query?.pages?.[0]
  if (!page || page.missing || typeof page.pageid !== 'number') return null
  if ((page.pageprops as Record<string, unknown> | undefined)?.disambiguation !== undefined) return null
  const imageFile = typeof page.pageimage === 'string' ? page.pageimage : ''
  const en = (page.langlinks as Array<{ lang?: string; title?: string }> | undefined)?.find((l) => l.lang === 'en')
  if (!imageFile || !en?.title) return null
  return { pageId: page.pageid, imageFile, enTitle: en.title }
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
