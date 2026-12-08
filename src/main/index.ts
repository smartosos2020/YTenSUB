import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, protocol, safeStorage, session, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { Store, type SecretCodec } from './store'
import { ResourceDownloads } from './resource-downloads'
import { searchResources } from './resource-search'
import type { DownloadSettings } from '../shared/resources'
import { CaptionsCache, CaptionCacheEntry } from './captions-cache'
import { startSyncServer, SyncServer } from './sync'
import { Dict } from './dict'
import { googleTranslateFree, llmChat, llmChatDetailed, llmContextualTranslate, llmTagFavorite, llmTranslate, translateBatch, translateText } from './translate'
import { buildShadowingMessages, fetchEnglishCues, mergeCuesToSentences, parseShadowingResponse, ruleBasedPick, withSceneNumbers } from './shadowing'
import { Favorite, Settings, ShadowingScript, TranslateSource, VocabItem, CefrLevel, CEFR_LEVELS, FAV_TAG_PRESETS, mapYtCategoryToTag, defaultData } from '../shared/types'
import type { AuthSession } from '../shared/auth-api'
import type { CachedEntitlement } from '../shared/entitlement'
import type { CuratedFeedback } from '../shared/curated-feedback'
import { estimateLevelByFreq } from './cefr'
import { CURATED_SNAPSHOT_URL, CURATED_INDEX_URL, CURATED_INC_URL_BASE } from '../shared/curated-config'
import { VocabVisuals, isLikelyConcreteNoun } from './vocab-visuals'
import { UPDATE_URL, INSTALLER_URL } from './update-config'
import type { VocabVisualRequest } from '../shared/vocab-visual'
import type { LocalVideoFile } from '../shared/local-media'
import {
  LOCAL_VIDEO_EXTENSIONS,
  decodeSubtitleBuffer,
  downloadOpenSubtitle,
  parseMediaByteRange,
  readLocalVideo,
  readLocalVideoFolder,
  resolvePlaylistVideo,
  saveDownloadedSubtitle,
  searchOpenSubtitles
} from './local-media'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'ytensub-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

// 单实例：两个实例会同时防抖写同一个 ytensub-data.json（后写覆盖先写），还会各起一个 rqbit 引擎
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) app.quit()

const dataFile = path.join(app.getPath('userData'), 'ytensub-data.json')
const syncTokenFile = path.join(app.getPath('userData'), 'sync-pair-token')
/** 本次会话用户亲自打开过的本地视频路径（字幕下载落盘校验用） */
const allowedLocalMedia = new Set<string>()
/** 本地视频的不透明访问令牌：协议 URL 不暴露路径，webview 里的网页无法猜出并读取本地文件 */
const mediaTokenByPath = new Map<string, string>()
const mediaPathByToken = new Map<string, string>()

function exposeLocalVideo<T extends { path: string; url: string }>(video: T): T {
  const resolved = path.resolve(video.path)
  allowedLocalMedia.add(resolved)
  let token = mediaTokenByPath.get(resolved)
  if (!token) {
    token = randomBytes(18).toString('base64url')
    mediaTokenByPath.set(resolved, token)
    mediaPathByToken.set(token, resolved)
  }
  return { ...video, url: `ytensub-media://video?id=${token}` }
}

function writeSyncToken(token: string): void {
  fs.mkdirSync(path.dirname(syncTokenFile), { recursive: true })
  fs.writeFileSync(syncTokenFile, token, { encoding: 'utf8', mode: 0o600 })
}

function loadOrCreateSyncToken(): string {
  try {
    const token = fs.readFileSync(syncTokenFile, 'utf8').trim()
    if (/^[A-Za-z0-9_-]{40,}$/.test(token)) return token
  } catch {
    // First pairing creates a local token below.
  }
  const token = randomBytes(32).toString('base64url')
  writeSyncToken(token)
  return token
}

// 项目更名为 YTenSUB：把旧 EngLearn 的数据文件迁移过来（新文件已存在则跳过）
function migrateLegacyData(): void {
  if (fs.existsSync(dataFile)) return
  const appData = app.getPath('appData')
  const candidates = [
    path.join(app.getPath('userData'), 'englearn-data.json'),
    path.join(appData, 'englearn', 'englearn-data.json'),
    path.join(appData, 'EngLearn', 'englearn-data.json')
  ]
  for (const old of candidates) {
    try {
      if (!fs.existsSync(old)) continue
      fs.mkdirSync(path.dirname(dataFile), { recursive: true })
      fs.renameSync(old, dataFile)
      return
    } catch {
      // 迁移失败不影响启动
    }
  }
}
if (gotSingleInstanceLock) migrateLegacyData()

/**
 * 敏感字段（LLM/OpenSubtitles API Key、账号 token）落盘加密：Windows 上由 DPAPI 绑定当前系统账户。
 * safeStorage 只能在 app ready 之后使用，所以 Store 在 whenReady 里创建。
 * 用异步 API：同步的 encryptString/decryptString 在 Electron 45 已弃用、46 移除；
 * 旧版同步 API 写下的密文同样能用 decryptStringAsync 解开。
 */
async function secretEncryptionAvailable(): Promise<boolean> {
  try {
    return await safeStorage.isAsyncEncryptionAvailable()
  } catch {
    return false // 检测失败按"暂不可用"处理：保留密文，不能当成密文无效而清掉
  }
}
const secretCodec: SecretCodec = {
  encrypt: async (plain) => {
    if (!(await secretEncryptionAvailable())) return null
    return (await safeStorage.encryptStringAsync(plain)).toString('base64')
  },
  decrypt: async (encoded) => {
    if (!(await secretEncryptionAvailable())) return null
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(encoded, 'base64'))
    return { plain: result, reencrypt: shouldReEncrypt }
  }
}

let store!: Store
const resourceDownloads = new ResourceDownloads({
  binary: app.isPackaged ? path.join(process.resourcesPath, 'engines', 'rqbit.exe')
    : path.join(__dirname, '..', '..', 'resources', 'engines', 'rqbit.exe'),
  dataDirectory: path.join(app.getPath('userData'), 'resource-downloads'),
  defaultDirectory: path.join(app.getPath('downloads'), 'YTenSUB'),
  proxy: () => store.getSettings().proxy
})
// 字幕缓存：独立文件，命中/写入都刷新"最近观看锚点"，LRU 淘汰
const captionsCache = new CaptionsCache(
  path.join(app.getPath('userData'), 'captions-cache.json')
)
// 图片释义是可重建缓存：独立于生词主数据与备份，按总字节 LRU 控制在 10MB。
const vocabVisuals = new VocabVisuals(
  path.join(app.getPath('userData'), 'vocab-visual-cache', 'manifest.json'),
  path.join(app.getPath('userData'), 'vocab-visual-cache', 'images'),
  (url, init) => net.fetch(url, init)
)

let mainWin: BrowserWindow | null = null
// 局域网同步服务实例（设置页开关控制）
let syncServer: SyncServer | null = null

/**
 * 精选内容库：本机管线产出 content-db.json 存在时直接读（采集端永远最新）；
 * 不存在时走"增量索引"远端同步：拉 index.json，全量引导或补增量后落本地缓存。
 * 本次会话首次加载后不再重复请求。
 */
// in-flight Promise 即会话级缓存：并发调用复用同一次远端同步，完成后结果直接复用
let curatedInflight: Promise<unknown[]> | null = null

interface CuratedIndex {
  latest: number
  increments: { ts: number; file: string; count: number }[]
}

/** 精选同步的单次请求超时：net.fetch 在网络挂死时可能永不返回，而同步结果是会话级缓存的 */
const CURATED_FETCH_TIMEOUT_MS = 20_000
const CURATED_SNAPSHOT_TIMEOUT_MS = 60_000

async function fetchJsonWithTimeout<T>(url: string, timeoutMs: number): Promise<T | null> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error('ERR_TIMEOUT'))
    }, timeoutMs)
  })
  try {
    return await Promise.race([
      (async () => {
        const r = await net.fetch(url, { signal: controller.signal })
        if (!r.ok) return null
        return (await r.json()) as T
      })(),
      deadline
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function loadCuratedDb(): Promise<unknown[]> {
  const p = path.join(app.getPath('userData'), 'content-db.json')
  // 采集端：本地管线库永远最新，直接读（不走会话缓存，管线更新即时可见）
  if (fs.existsSync(p)) {
    try {
      return Object.values(JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, unknown>)
    } catch {
      /* 落到远端逻辑 */
    }
  }
  // 非采集端：复用 in-flight Promise，并发调用共享同一次增量同步，完成后会话内直接复用结果
  if (!curatedInflight) curatedInflight = syncCuratedDb()
  return curatedInflight
}

/** 手动刷新远端精选：等当前同步结束后重新检查索引，更新磁盘缓存与会话缓存。 */
async function refreshCuratedDb(): Promise<unknown[]> {
  const localDb = path.join(app.getPath('userData'), 'content-db.json')
  if (fs.existsSync(localDb)) return loadCuratedDb()

  // 前一次同步的每个请求都有超时，这里排队不会无限等待；前一次失败也照样发起刷新
  const previous = curatedInflight
  const refreshed = (previous ?? Promise.resolve([])).catch(() => []).then(() => syncCuratedDb())
  curatedInflight = refreshed
  return refreshed
}

/** 增量索引同步（缓存文件 curated-cache.json = { db, appliedTs }），失败回退本地缓存 */
async function syncCuratedDb(): Promise<unknown[]> {
  const cachePath = path.join(app.getPath('userData'), 'curated-cache.json')
  let cache: { db: Record<string, unknown>; appliedTs: number } | null = null
  try {
    cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'))
  } catch {
    cache = null
  }
  try {
    const index = await fetchJsonWithTimeout<CuratedIndex>(CURATED_INDEX_URL, CURATED_FETCH_TIMEOUT_MS)
    if (index && Array.isArray(index.increments)) {
      const oldestTs = index.increments[0]?.ts ?? 0
      const needBootstrap = !cache || cache.appliedTs < oldestTs
      if (needBootstrap) {
        const db = await fetchJsonWithTimeout<Record<string, unknown>>(
          CURATED_SNAPSHOT_URL,
          CURATED_SNAPSHOT_TIMEOUT_MS
        )
        if (db) cache = { db, appliedTs: index.latest }
      } else if (cache && cache.appliedTs < index.latest) {
        for (const inc of index.increments.filter((i) => i.ts > cache!.appliedTs)) {
          const delta = await fetchJsonWithTimeout<Record<string, unknown>>(
            CURATED_INC_URL_BASE + inc.file,
            CURATED_FETCH_TIMEOUT_MS
          )
          if (!delta) break
          Object.assign(cache.db, delta)
          cache.appliedTs = inc.ts
        }
      }
      if (cache) {
        fs.mkdirSync(path.dirname(cachePath), { recursive: true })
        fs.writeFileSync(cachePath + '.tmp', JSON.stringify(cache), 'utf8')
        fs.renameSync(cachePath + '.tmp', cachePath)
      }
    }
  } catch {
    // 网络失败回退本地缓存
  }
  return readCuratedCache()

  function readCuratedCache(): unknown[] {
    try {
      const c = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as { db: Record<string, unknown> }
      return Object.values(c.db)
    } catch {
      return []
    }
  }
}

/**
 * 收藏自动打标签：YouTube 官方分类免费基线优先，映射不上且配置开启时走 LLM。
 * 手动打过标签的不覆盖。
 */
async function autoTagFav(videoId: string): Promise<void> {
  const fav = store.listFavorites().find((f) => f.videoId === videoId)
  if (!fav || (fav.tags ?? []).length > 0) return // 手动打过标签的不覆盖
  // 免费基线：YouTube 官方分类直接映射为预设标签，不需要 LLM
  const cat = fav.ytCategory ?? captionsCache.get(videoId)?.ytCategory
  const mapped = mapYtCategoryToTag(cat)
  if (mapped) {
    store.updateFavoriteMeta(videoId, { tags: [mapped] })
    return
  }
  // 映射不上 → LLM（需配置且设置开启）
  const s = store.getSettings()
  if (s.autoTag === false) return
  if (!s.llm.baseUrl || !s.llm.apiKey || !s.llm.model) return
  let cues = captionsCache.get(videoId)?.en ?? null
  if (!cues || cues.length === 0) {
    const caps = await fetchEnglishCues(videoId, (u, i) => net.fetch(u, i))
    if (!('cues' in caps)) return
    cues = caps.cues
    captionsCache.put(videoId, { title: caps.title, channel: '', ytCategory: caps.category, en: cues, zh: null })
  }
  const sample = cues.slice(0, 20).map((c) => c.text).join('\n')
  const tags = await llmTagFavorite(fav.title, fav.channel, sample, FAV_TAG_PRESETS, s.llm, (u, i) =>
    net.fetch(u, i)
  )
  if (tags.length > 0) store.updateFavoriteMeta(videoId, { tags })
}

/**
 * 收藏难度估算：freq = 离线词频（免费即时）；llm = 标题+台词样本精估（花 token）。
 * 字幕优先用本地缓存，未命中在线拉取并回写缓存。估值写入 level + levelAuto=true，
 * 手动改过的（levelAuto=false）不会被覆盖。noFetch=true 时缓存未命中直接跳过（收藏页后台批量估值用）。
 */
async function estimateFavLevel(
  videoId: string,
  method?: 'freq' | 'llm',
  noFetch?: boolean
): Promise<CefrLevel | null> {
  const fav = store.listFavorites().find((f) => f.videoId === videoId)
  if (!fav) return null
  if (fav.level && fav.levelAuto === false) return fav.level // 手动定级不覆盖
  const m = method ?? store.getSettings().levelEstimator ?? 'freq'
  let cues = captionsCache.get(videoId)?.en ?? null
  if (!cues || cues.length === 0) {
    if (noFetch) return null // 缓存未命中且禁止抓取：跳过（收藏页后台批量估值用）
    const caps = await fetchEnglishCues(videoId, (u, i) => net.fetch(u, i))
    if (!('cues' in caps)) return null
    cues = caps.cues
    captionsCache.put(videoId, { title: caps.title, channel: '', ytCategory: caps.category, en: cues, zh: null })
  }
  if (m === 'llm') {
    const s = store.getSettings()
    if (!s.llm.baseUrl || !s.llm.apiKey || !s.llm.model) return null
    const sample = cues.slice(0, 30).map((c) => c.text).join('\n')
    const r = await llmChat(
      s.llm,
      [
        {
          role: 'system',
          content:
            '你是英语分级专家。根据视频标题和台词样本判断该视频的 CEFR 难度等级，只返回 A1/A2/B1/B2/C1/C2 之一，不要任何其他内容。'
        },
        { role: 'user', content: `标题：${fav.title}\n台词样本：\n${sample}` }
      ],
      (u, i) => net.fetch(u, i)
    )
    const lv = r?.trim().toUpperCase()
    if (lv && CEFR_LEVELS.includes(lv as CefrLevel)) {
      store.updateFavoriteMeta(videoId, { level: lv as CefrLevel, levelAuto: true })
      return lv as CefrLevel
    }
    return null
  }
  const lv = estimateLevelByFreq(cues, dict)
  if (lv) store.updateFavoriteMeta(videoId, { level: lv, levelAuto: true })
  return lv
}

// 应用主题映射为全局模拟的 prefers-color-scheme：
// YouTube（设备主题模式）跟随系统媒体查询，借此让 guest 页面跟随我们的夜晚/白天
function applyThemeSource(theme: Settings['theme']): void {
  nativeTheme.themeSource = theme === 'day' ? 'light' : theme === 'night' ? 'dark' : 'system'
}

// resources/** 打进 app.asar，dev 与打包版用同一相对路径（Electron 的 fs 可直接读 asar 内文件）
const dictPath = path.join(__dirname, '..', '..', 'resources', 'dict.json')
const dict = new Dict(dictPath)

const TRANSLATOR_ORDER: TranslateSource[] = ['local', 'google', 'llm']

// electron-updater 的更新请求走独立分区会话（其内部常量 NET_SESSION_NAME），不继承 defaultSession 的代理
const UPDATER_SESSION_PARTITION = 'electron-updater'

/** 应用代理设置：defaultSession 覆盖渲染进程与 webview guest（YouTube 页面也走代理）；
 *  updater 分区会话必须单独设，否则用户配了代理更新检查仍直连更新服务器（国内表现为挂死/超时） */
function applyProxy(proxy: string): void {
  const p = proxy.trim()
  const config: { proxyRules: string } | { mode: 'system' } = p
    ? { proxyRules: p }
    : { mode: 'system' }
  void session.defaultSession.setProxy(config)
  void session.fromPartition(UPDATER_SESSION_PARTITION, { cache: false }).setProxy(config)
}

/**
 * 有 LLM 时把“单词+释义+原句”压成 1~3 个可视化英文关键词；
 * 未配置 LLM 时只对词典明确标注的名词查图，避免给抽象动词硬配错误图片。
 */
async function vocabVisualQuery(item: VocabVisualRequest): Promise<string | null> {
  const text = String(item.text ?? '').trim().slice(0, 80)
  const translation = String(item.translation ?? '').trim().slice(0, 500)
  const sentence = String(item.sentence ?? '').trim().slice(0, 500)
  if (!text) return null
  const s = store.getSettings()
  if (!s.llm.baseUrl || !s.llm.apiKey || !s.llm.model) {
    return isLikelyConcreteNoun(text, translation) ? text : null
  }
  const raw = await llmChat(
    s.llm,
    [
      {
        role: 'system',
        content:
          '你为英语生词选择图片检索词。根据当前语境，把词义转成一张清晰、适合学习且不含文字的画面；抽象词要使用具体视觉隐喻，例如 hesitate→person crossroads、fiduciary→trust handshake。只返回 JSON：{"imageable":true或false,"query":"1到3个具体英文关键词"}。只有冠词、介词等无法成像的功能词才 imageable=false；不要输出解释。'
      },
      { role: 'user', content: `单词：${text}\n中文释义：${translation}\n例句：${sentence}` }
    ],
    (url, init) => net.fetch(url, init),
    0.1
  )
  if (!raw) return isLikelyConcreteNoun(text, translation) ? text : null
  try {
    const json = raw.match(/\{[\s\S]*\}/)?.[0]
    if (!json) return null
    const parsed = JSON.parse(json) as { imageable?: boolean; query?: string }
    if (parsed.imageable !== true) return null
    const query = String(parsed.query ?? '')
      .replace(/[^A-Za-z0-9 '-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return query ? query.slice(0, 120) : null
  } catch {
    return isLikelyConcreteNoun(text, translation) ? text : null
  }
}

function registerIpc(): void {
  ipcMain.handle('translate:text', async (_e, text: string) => {
    const s = store.getSettings()
    // 数组顺序即优先级（设置页可上下移调整）
    const enabled = s.enabledTranslators.filter((t) => TRANSLATOR_ORDER.includes(t))
    const attempts: { source: string; reason: string }[] = []
    let llmFailure: string | undefined
    const result = await translateText(text, {
      localLookup: (w) => {
        const hit = dict.lookup(w)
        return hit ? { translation: hit.t, phonetic: hit.p } : null
      },
      googleTranslate: (t) => googleTranslateFree(t, async (u, init) => {
        const response = await net.fetch(u, init)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response
      }),
      llmTranslate: (t) =>
        llmTranslate(t, s.llm, (u, init) => net.fetch(u, init), (reason) => {
          llmFailure = reason
        }),
      enabled,
      onSourceFailure: (source, error) => {
        const detail = error instanceof Error ? error.message : source === 'llm' ? llmFailure : undefined
        // 只保留已知错误码，避免写入请求 URL 或凭据。
        const code = detail?.match(/\b(?:HTTP \d{3}|ERR_[A-Z_]+)\b/)?.[0]
        let reason = code ?? 'empty_response'
        if (!code && detail) {
          if (detail.startsWith('LLM 未配置完整')) reason = 'not_configured'
          else if (detail !== '响应中没有内容') reason = error instanceof SyntaxError ? 'invalid_json' : 'request_error'
        } else if (!detail && source === 'local') {
          reason = 'no_dictionary_match'
        }
        attempts.push({ source, reason })
      }
    })
    if (!result) {
      const dictionaryMiss = attempts.find((attempt) => attempt.reason === 'no_dictionary_match')
      if (dictionaryMiss && dict.size === 0) dictionaryMiss.reason = 'dictionary_unavailable'
      const entry = {
        time: new Date().toISOString(),
        text: text.trim().slice(0, 120),
        enabled,
        attempts
      }
      await fs.promises.appendFile(
        path.join(app.getPath('userData'), 'translation-failures.log'),
        JSON.stringify(entry) + '\n',
        'utf8'
      ).catch(() => {})
    }
    return result
  })

  // 语境释义（弹窗里"语境"按钮按需触发）：单词 + 所在整句一起给 LLM
  ipcMain.handle('translate:context', (_e, text: string, sentence: string) => {
    const s = store.getSettings()
    if (!s.llm.baseUrl || !s.llm.apiKey || !s.llm.model) return null
    return llmContextualTranslate(text, sentence, s.llm, (u, init) => net.fetch(u, init))
  })

  // 字幕整句中译：独立于划词翻译设置，Google 优先，LLM（已配置时）兜底；
  // 进程内缓存，同一视频重复打开或开关切换不重复请求
  const zhLineCache = new Map<string, string>()
  // 缓存上限 1000 条：超限时清掉最旧的一半（Map 按插入序迭代），防长 session 内存膨胀
  const cacheZhLine = (key: string, value: string): void => {
    if (zhLineCache.size >= 1000) {
      const keys = zhLineCache.keys()
      for (let i = 0; i < 500; i++) {
        const k = keys.next()
        if (k.done) break
        zhLineCache.delete(k.value)
      }
    }
    zhLineCache.set(key, value)
  }
  ipcMain.handle('translate:zh-batch', (_e, texts: string[]) => {
    const s = store.getSettings()
    const enabled: TranslateSource[] = ['google']
    if (s.llm.baseUrl && s.llm.apiKey && s.llm.model) enabled.push('llm')
    const translateOne = async (t: string): Promise<string | null> => {
      const hit = zhLineCache.get(t)
      if (hit) return hit
      const r = await translateText(t, {
        localLookup: () => null, // 整句翻译不查单词词典
        googleTranslate: (x) => googleTranslateFree(x, (u, init) => net.fetch(u, init)),
        llmTranslate: (x) => llmTranslate(x, s.llm, (u, init) => net.fetch(u, init)),
        enabled
      })
      if (r?.translation) {
        cacheZhLine(t, r.translation)
        return r.translation
      }
      return null
    }
    const input = Array.isArray(texts) ? texts.map((t) => String(t ?? '').trim()) : []
    return translateBatch(input, translateOne, 4)
  })

  ipcMain.handle('vocab:add', (_e, item: Omit<VocabItem, 'id' | 'addedAt'>) => store.addVocab(item))
  ipcMain.handle('vocab:list', () => store.listVocab())
  ipcMain.handle('vocab:remove', (_e, id: string) => store.removeVocab(id))
  ipcMain.handle('vocab:review', (_e, id: string, level: number) =>
    store.updateVocabReview(id, level)
  )
  ipcMain.handle('vocab:visual', (_e, item: VocabVisualRequest, refresh?: boolean) => {
    const request: VocabVisualRequest = {
      text: String(item?.text ?? '').slice(0, 80),
      translation: String(item?.translation ?? '').slice(0, 1000),
      sentence: String(item?.sentence ?? '').slice(0, 1000)
    }
    return vocabVisuals.get(request, () => vocabVisualQuery(request), refresh === true)
  })
  ipcMain.handle('vocab:visual-cache-size', () => vocabVisuals.sizeBytes)
  ipcMain.handle('vocab:visual-cache-clear', () => vocabVisuals.clear())
  ipcMain.handle('stats:get', () => store.getStats())

  ipcMain.handle('fav:add', (_e, fav: Omit<Favorite, 'addedAt'>) => {
    const added = store.addFavorite(fav)
    // 收藏后自动估难度（有字幕缓存才估，不阻塞收藏动作；手动改过的不会被覆盖）
    if (added.level === undefined || added.level === null) {
      void estimateFavLevel(added.videoId).catch(() => {})
    }
    // 自动打内容标签（LLM 已配置且设置开启时；手动改过的标签不覆盖）
    void autoTagFav(added.videoId).catch(() => {})
    return added
  })
  ipcMain.handle('fav:list', (_e, folderId?: string | null) => store.listFavorites(folderId))
  ipcMain.handle('fav:remove', (_e, videoId: string) => store.removeFavorite(videoId))
  ipcMain.handle('fav:is', (_e, videoId: string) => store.isFavorite(videoId))
  ipcMain.handle('fav:move', (_e, videoId: string, folderId: string | null) =>
    store.moveFavorite(videoId, folderId)
  )
  // 收藏元数据：难度/标签编辑（手动改 level 后 levelAuto 置 false，不再被自动估值覆盖）
  ipcMain.handle(
    'fav:update-meta',
    (_e, videoId: string, patch: Partial<Pick<Favorite, 'level' | 'levelAuto' | 'tags'>>) =>
      store.updateFavoriteMeta(videoId, patch)
  )
  // 手动触发难度估算（编辑弹窗"重新估算"按钮）；method 指定则覆盖设置默认值；
  // noFetch=true 时只用本地字幕缓存（不发起网络抓取，收藏页后台批量估值用）
  ipcMain.handle('fav:estimate-level', (_e, videoId: string, method?: 'freq' | 'llm', noFetch?: boolean) =>
    estimateFavLevel(videoId, method, noFetch)
  )

  ipcMain.handle('folder:add', (_e, name: string) => store.addFolder(name))
  ipcMain.handle('folder:list', () => store.listFolders())
  ipcMain.handle('folder:remove', (_e, id: string) => store.removeFolder(id))

  ipcMain.handle('settings:get', () => store.getSettings())
  ipcMain.handle('settings:set', (_e, patch: Partial<Settings>) => {
    const previousProxy = store.getSettings().proxy ?? ''
    const r = store.setSettings(patch)
    // 主题变更即时反映到全局模拟的 prefers-color-scheme
    if (patch.theme) applyThemeSource(patch.theme)
    // 代理设置即时生效（含 webview 里的 YouTube 页面）；值没变就不重设，避免无关设置改动打断连接
    if (typeof patch.proxy === 'string' && patch.proxy.trim() !== previousProxy.trim()) applyProxy(patch.proxy)
    return r
  })

  // 账号会话：登录/登出落库
  ipcMain.handle('auth:get', () => store.getAuth())
  ipcMain.handle('auth:set', (_e, auth: AuthSession | null) => store.setAuth(auth))

  // 权益本地缓存：在线求证成功后写入，离线时按 graceDays 宽限
  ipcMain.handle('entitlement:get', () => store.getEntitlement())
  ipcMain.handle('entitlement:set', (_e, e: CachedEntitlement | null) => store.setEntitlement(e))

  // 精选推荐反馈（⑨）：本地存储不上云
  ipcMain.handle('curatedFeedback:get', () => store.getCuratedFeedback())
  ipcMain.handle('curatedFeedback:set', (_e, fb: CuratedFeedback) =>
    store.setCuratedFeedback(fb)
  )

  // 自定义标题栏（frame: false）的窗口控制
  ipcMain.on('window:minimize', () => mainWin?.minimize())
  ipcMain.on('window:toggle-maximize', () => {
    if (!mainWin) return
    if (mainWin.isMaximized()) mainWin.unmaximize()
    else mainWin.maximize()
  })
  ipcMain.on('window:close', () => mainWin?.close())

  // 版本与更新：侧栏版本号 + 更新可用提示
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('app:open-external', (_e, value: string) => {
    try {
      const url = new URL(String(value ?? ''))
      if (url.protocol === 'https:' || url.protocol === 'http:') return shell.openExternal(url.toString())
    } catch {
      // 非法 URL 不打开。
    }
    return undefined
  })
  ipcMain.on('update:install', () => {
    if (app.isPackaged && UPDATE_URL) autoUpdater.quitAndInstall()
  })
  // 手动检查更新（点侧栏版本号触发）：返回结果供渲染进程给瞬时反馈
  ipcMain.handle('update:check', async (): Promise<'available' | 'latest' | 'error'> => {
    if (!app.isPackaged || !UPDATE_URL) return 'error'
    try {
      const r = await checkForUpdatesWithTimeout(() => autoUpdater.checkForUpdates())
      const latest = r?.updateInfo?.version
      return latest && latest !== app.getVersion() ? 'available' : 'latest'
    } catch {
      return 'error'
    }
  })
  // Fallback uses the same explicitly configured update service.
  ipcMain.on('update:open-releases', () => {
    if (app.isPackaged && INSTALLER_URL) void shell.openExternal(INSTALLER_URL)
  })

  // 字幕正文抓取：webview 里不带 cookie 的 timedtext 请求会被 YouTube 拖进慢车道（实测 35s+），
  // 主进程 net.fetch 无浏览器指纹，亚秒返回。仅放行 YouTube timedtext 地址，防 SSRF。
  ipcMain.handle('captions:fetch-text', async (_e, url: string) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      const u = new URL(url)
      if (u.protocol !== 'https:') return null
      if (u.hostname !== 'www.youtube.com' || !u.pathname.startsWith('/api/timedtext')) return null
      // redirect:manual——不跟随 3xx，防重定向把请求拐到白名单外的地址（SSRF）
      const r = await net.fetch(url, { redirect: 'manual', signal: controller.signal })
      if (!r.ok) return null
      const text = await r.text()
      return text || null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  })

  // 字幕本地缓存：命中即刷新最近观看锚点；get 未命中返回 null 由渲染进程走在线抓取
  ipcMain.handle('captions:get-cache', (_e, videoId: string) => captionsCache.get(videoId))
  ipcMain.handle(
    'captions:put-cache',
    (_e, videoId: string, entry: Omit<CaptionCacheEntry, 'touchedAt'>) =>
      captionsCache.put(videoId, entry)
  )
  ipcMain.handle('captions:cache-size', () => captionsCache.size)
  ipcMain.handle('captions:clear-cache', () => captionsCache.clear())

  // 精选内容库：采集端直接读本地产物；其余端走 index.json 增量同步（远端快照 + 增量包），
  // 会话内只加载一次（in-flight Promise 缓存），失败回退本地缓存
  ipcMain.handle('curated:list', () => loadCuratedDb())
  ipcMain.handle('curated:refresh', () => refreshCuratedDb())

  // 局域网同步：手机端拉取/推送（生词本 + 跟读脚本）
  ipcMain.handle('sync:start', async () => {
    if (syncServer) return { ip: syncServer.ip, port: syncServer.port, token: syncServer.token }
    syncServer = await startSyncServer(store, loadOrCreateSyncToken())
    return syncServer ? { ip: syncServer.ip, port: syncServer.port, token: syncServer.token } : null
  })
  ipcMain.handle('sync:stop', () => {
    syncServer?.close()
    syncServer = null
  })
  // 重新生成配对码：旧码立即失效（已配对的手机需重新扫码）；服务运行中则用新码重启
  ipcMain.handle('sync:rotate-token', async () => {
    const token = randomBytes(32).toString('base64url')
    writeSyncToken(token)
    if (!syncServer) return null
    syncServer.close()
    syncServer = await startSyncServer(store, token)
    return syncServer ? { ip: syncServer.ip, port: syncServer.port, token: syncServer.token } : null
  })

  // LLM 连通性测试：发一条最小请求并计时
  ipcMain.handle('llm:test', async () => {
    const s = store.getSettings()
    const t0 = Date.now()
    const r = await llmChatDetailed(s.llm, [{ role: 'user', content: 'ping' }], (u, i) =>
      net.fetch(u, i)
    )
    return { ok: r.error === null && r.content !== null, ms: Date.now() - t0 }
  })

  ipcMain.handle('webview:preload-path', () => {
    return 'file:///' + webviewPreloadPath.replace(/\\/g, '/')
  })

  ipcMain.handle('local:pick-video', async (): Promise<LocalVideoFile | null> => {
    if (!mainWin) return null
    const result = await dialog.showOpenDialog(mainWin, {
      title: '选择本地视频',
      filters: [
        { name: '视频文件', extensions: LOCAL_VIDEO_EXTENSIONS },
        { name: '所有文件', extensions: ['*'] }
      ],
      properties: ['openFile']
    })
    const filePath = result.filePaths[0]
    if (result.canceled || !filePath) return null
    return exposeLocalVideo(await readLocalVideo(filePath))
  })

  ipcMain.handle('resources:search', (_event, query: string) => searchResources(query, (url, init) => net.fetch(url, init)))
  ipcMain.handle('resources:snapshot', () => resourceDownloads.snapshot())
  ipcMain.handle('resources:settings', () => resourceDownloads.getSettings())
  ipcMain.handle('resources:configure', (_event, patch: Partial<Omit<DownloadSettings, 'directory'>>) => resourceDownloads.configure(patch))
  ipcMain.handle('resources:directory', async () => {
    if (!mainWin) return null
    const result = await dialog.showOpenDialog(mainWin, { title: '选择下载文件夹', properties: ['openDirectory', 'createDirectory'] })
    return result.canceled || !result.filePaths[0] ? null : resourceDownloads.setDirectory(result.filePaths[0])
  })
  ipcMain.handle('resources:preview', (_event, magnet: string) => resourceDownloads.previewMagnet(magnet))
  ipcMain.handle('resources:cancel-preview', () => resourceDownloads.cancelPreview())
  ipcMain.handle('resources:pick-torrent', async () => {
    if (!mainWin) return null
    const result = await dialog.showOpenDialog(mainWin, {
      title: '添加种子文件', filters: [{ name: 'BitTorrent 种子', extensions: ['torrent'] }], properties: ['openFile']
    })
    if (result.canceled || !result.filePaths[0]) return null
    const stat = await fs.promises.stat(result.filePaths[0])
    if (stat.size > 8 * 1024 * 1024) throw new Error('种子文件超过 8 MB')
    return resourceDownloads.previewTorrent(await fs.promises.readFile(result.filePaths[0]))
  })
  ipcMain.handle('resources:add', (_event, token: string, files: number[]) => resourceDownloads.add(token, files))
  ipcMain.handle('resources:action', (_event, id: string, action: 'pause' | 'start' | 'forget') => resourceDownloads.action(id, action))
  ipcMain.handle('resources:open-folder', async (_event, id: string) => {
    const folder = await resourceDownloads.filePath(id)
    const error = await shell.openPath(folder)
    if (error) throw new Error(error)
  })
  ipcMain.handle('resources:open-video', async (_event, id: string, fileIndex: number) => {
    const filePath = await resourceDownloads.filePath(id, fileIndex)
    const video = exposeLocalVideo(await readLocalVideo(filePath))
    store.addLocalVideoFolder(path.dirname(video.path))
    return video
  })

  ipcMain.handle('local:playlist-list', () =>
    Promise.all(store.listLocalVideoFolders().map(readLocalVideoFolder))
  )

  ipcMain.handle('local:playlist-add-folder', async () => {
    if (!mainWin) return null
    const result = await dialog.showOpenDialog(mainWin, {
      title: '添加视频文件夹',
      properties: ['openDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return null
    const folderPath = await fs.promises.realpath(result.filePaths[0])
    const folder = await readLocalVideoFolder(folderPath)
    if (folder.error) throw new Error(folder.error)
    store.addLocalVideoFolder(folderPath)
    return folder
  })

  ipcMain.handle('local:playlist-remove-folder', (_event, folderPath: string) => {
    store.removeLocalVideoFolder(folderPath)
  })

  ipcMain.handle('local:playlist-open-video', async (_event, filePath: string) => {
    const resolvedPath = await resolvePlaylistVideo(filePath, store.listLocalVideoFolders())
    return exposeLocalVideo(await readLocalVideo(resolvedPath))
  })

  ipcMain.handle('local:pick-subtitle', async () => {
    if (!mainWin) return null
    const result = await dialog.showOpenDialog(mainWin, {
      title: '选择英文字幕',
      filters: [{ name: '字幕文件', extensions: ['srt', 'vtt', 'ass', 'ssa'] }],
      properties: ['openFile']
    })
    const filePath = result.filePaths[0]
    if (result.canceled || !filePath) return null
    const stat = await fs.promises.stat(filePath)
    if (stat.size > 8 * 1024 * 1024) throw new Error('字幕文件过大，已拒绝加载')
    return { fileName: path.basename(filePath), text: decodeSubtitleBuffer(await fs.promises.readFile(filePath)) }
  })

  ipcMain.handle('local:search-subtitles', async (_event, video: LocalVideoFile) => {
    const apiKey = store.getSettings().openSubtitlesApiKey?.trim()
    if (!apiKey) throw new Error('请先在设置中填写 OpenSubtitles API Key')
    return searchOpenSubtitles({
      apiKey,
      hash: video.hash,
      query: String(video.query ?? '').trim().slice(0, 160),
      fileName: path.basename(String(video.name ?? '')).slice(0, 240),
      season: Number.isInteger(video.season) ? video.season : undefined,
      episode: Number.isInteger(video.episode) ? video.episode : undefined,
      userAgent: `YTenSUB v${app.getVersion()}`,
      fetchFn: (url, init) => net.fetch(url, init)
    })
  })

  ipcMain.handle('local:download-subtitle', async (_event, fileId: number, videoPath: string) => {
    const apiKey = store.getSettings().openSubtitlesApiKey?.trim()
    if (!apiKey) throw new Error('请先在设置中填写 OpenSubtitles API Key')
    if (!Number.isInteger(fileId) || fileId <= 0) throw new Error('字幕文件标识无效')
    if (typeof videoPath !== 'string' || !allowedLocalMedia.has(path.resolve(videoPath))) {
      throw new Error('请先选择本地视频')
    }
    const subtitle = await downloadOpenSubtitle({
      apiKey,
      fileId,
      userAgent: `YTenSUB v${app.getVersion()}`,
      fetchFn: (url, init) => net.fetch(url, init)
    })
    try {
      const savedPath = await saveDownloadedSubtitle(path.resolve(videoPath), subtitle)
      return { ...subtitle, savedPath }
    } catch (error) {
      return { ...subtitle, saveError: error instanceof Error ? error.message : String(error) }
    }
  })

  // 通用文本保存（生词 CSV、双语字幕等）：保存对话框 + 写文件，取消返回 null
  ipcMain.handle(
    'file:save-text',
    async (_e, opts: { defaultName: string; content: string; filterName: string; ext: string }) => {
      if (!mainWin) return null
      const r = await dialog.showSaveDialog(mainWin, {
        defaultPath: opts.defaultName,
        filters: [{ name: opts.filterName, extensions: [opts.ext] }]
      })
      if (r.canceled || !r.filePath) return null
      fs.writeFileSync(r.filePath, opts.content, 'utf8')
      return r.filePath
    }
  )

  // 数据备份：导出当前数据文件副本
  ipcMain.handle('data:export', async () => {
    if (!mainWin) return null
    store.flush()
    const r = await dialog.showSaveDialog(mainWin, {
      defaultPath: 'ytensub-backup.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (r.canceled || !r.filePath) return null
    // 备份不含 API Key / 账号会话：备份文件常被拷来拷去，不应携带凭据
    fs.writeFileSync(r.filePath, JSON.stringify(store.exportForBackup(), null, 2), 'utf8')
    return r.filePath
  })

  // 数据恢复：校验结构后整体替换（先留 .bak），渲染进程随后自行 reload
  ipcMain.handle('data:import', async () => {
    if (!mainWin) return null
    const r = await dialog.showOpenDialog(mainWin, {
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile']
    })
    if (r.canceled || r.filePaths.length === 0) return null
    try {
      const parsed = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'))
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        !Array.isArray(parsed.vocab) ||
        !Array.isArray(parsed.favorites) ||
        !Array.isArray(parsed.folders) ||
        typeof parsed.settings !== 'object'
      ) {
        return 'invalid'
      }
      const base = defaultData()
      const current = store.exportAll()
      const importedSettings = { ...base.settings, ...(parsed.settings ?? {}) }
      const importedLlm = { ...base.settings.llm, ...(parsed.settings?.llm ?? {}) }
      const isRecord = (v: unknown): v is Record<string, unknown> =>
        !!v && typeof v === 'object' && !Array.isArray(v)
      store.replaceAll({
        ...base,
        ...parsed,
        // 坏条目直接丢弃，避免渲染进程拿到缺字段的数据崩掉
        vocab: parsed.vocab.filter((v: unknown) => isRecord(v) && typeof v.text === 'string' && typeof v.id === 'string'),
        favorites: parsed.favorites.filter((f: unknown) => isRecord(f) && typeof f.videoId === 'string'),
        folders: parsed.folders.filter((f: unknown) => isRecord(f) && typeof f.id === 'string'),
        settings: {
          ...importedSettings,
          // 新版备份不含密钥：导入时保留本机已配置的；旧版备份带了就用备份里的
          llm: { ...importedLlm, apiKey: importedLlm.apiKey || current.settings.llm.apiKey },
          openSubtitlesApiKey: importedSettings.openSubtitlesApiKey || current.settings.openSubtitlesApiKey
        },
        // 账号会话与权益缓存属于本机登录状态，不随备份迁移
        auth: current.auth,
        entitlement: current.entitlement
      })
      store.flush()
      return 'ok'
    } catch {
      return 'invalid'
    }
  })

  // 真人发音：dictionaryapi.dev 免费接口，查到音频 URL 交给渲染进程播放；进程内有界缓存
  const PRONOUNCE_CACHE_MAX = 1000
  const PRONOUNCE_TIMEOUT_MS = 8_000
  const pronounceCache = new Map<string, string | null>()
  const cachePronounce = (key: string, value: string | null): void => {
    if (pronounceCache.size >= PRONOUNCE_CACHE_MAX) {
      const keys = pronounceCache.keys()
      for (let i = 0; i < Math.floor(PRONOUNCE_CACHE_MAX / 2); i++) {
        const k = keys.next()
        if (k.done) break
        pronounceCache.delete(k.value)
      }
    }
    pronounceCache.set(key, value)
  }
  ipcMain.handle('dict:rank', (_e, word: unknown, lemma: unknown) => {
    const ok = (v: unknown): v is string => typeof v === 'string' && v.length <= 64
    if (!ok(word) || !ok(lemma)) return null
    return dict.freqRank(word) ?? dict.freqRank(lemma)
  })
  ipcMain.handle('dict:pronounce', async (_e, word: string) => {
    const w = String(word ?? '').trim().toLowerCase()
    if (!/^[a-z][a-z'-]*$/.test(w)) return null
    const cached = pronounceCache.get(w)
    if (cached !== undefined) return cached
    let url: string | null = null
    let shouldCache = false
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new Error('ERR_TIMEOUT'))
      }, PRONOUNCE_TIMEOUT_MS)
      timer.unref?.()
    })
    try {
      const outcome = await Promise.race([
        (async () => {
          const res = await net.fetch(
            'https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(w),
            { signal: controller.signal }
          )
          if (res.ok) {
            const data = (await res.json()) as { phonetics?: { audio?: string }[] }[]
            const audio = data?.[0]?.phonetics?.map((p) => p?.audio).find((a) => !!a) ?? null
            return { url: audio, shouldCache: true }
          }
          if (res.status === 404) return { url: null, shouldCache: true }
          return { url: null, shouldCache: false }
        })(),
        deadline
      ])
      url = outcome.url
      shouldCache = outcome.shouldCache
    } catch {
      // 网络失败/超时按无发音处理，且不缓存，避免网络恢复后永久失声
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
    if (shouldCache) cachePronounce(w, url)
    return url
  })

  // 跟读脚本：读取已生成结果
  ipcMain.handle('shadowing:get', (_e, videoId: string) => store.getShadowing(videoId))
  ipcMain.handle('shadowing:list', () => store.listShadowing())

  /**
   * 跟读脚本生成：主进程直接拉字幕（不依赖浏览页），LLM 精选清洗句子，
   * Google 批量出中文释义，写库后返回。已生成过且未指定 force 时直接返回缓存。
   * 进行中的同 videoId 请求复用同一 Promise（in-flight 去重），防渲染进程重复触发。
   */
  const shadowingInflight = new Map<string, ReturnType<typeof generateShadowing>>()
  ipcMain.handle('shadowing:generate', (_e, videoId: string, force?: boolean) => {
    const vid = String(videoId ?? '').trim()
    const inflight = shadowingInflight.get(vid)
    if (inflight) return inflight
    const p = generateShadowing(vid, force)
    shadowingInflight.set(vid, p)
    const done = (): void => {
      if (shadowingInflight.get(vid) === p) shadowingInflight.delete(vid)
    }
    p.then(done, done)
    return p
  })

  async function generateShadowing(vid: string, force?: boolean) {
    if (!vid) return { error: 'no-captions' }
    const existing = store.getShadowing(vid)
    if (existing && !force) return { script: existing }

    // 优先用字幕缓存（浏览页打开过的视频直接命中，省掉在线抓取）
    const cachedCaps = captionsCache.get(vid)
    const caps = cachedCaps
      ? { title: cachedCaps.title, cues: cachedCaps.en }
      : await fetchEnglishCues(vid, (u, init) => net.fetch(u, init))
    if (!caps || !('cues' in caps)) return { error: 'no-captions' }

    // 碎片 cue 先合并成完整句子：LLM 精选和规则兜底都在句子上工作，效果好得多
    const sentences = mergeCuesToSentences(caps.cues)
    if (sentences.length === 0) return { error: 'no-captions' }

    const s = store.getSettings()
    const strategy = s.shadowingStrategy ?? 'llm-fallback'
    let picked: { i: number; text: string }[] = []
    let generatedBy: 'llm' | 'rules' | 'raw' = 'rules'
    let llmError: string | undefined

    // 管道策略：raw 直接用全部字幕句；rules-only 用本地规则；llm-only 失败即报错；llm-fallback 失败回落规则
    if (strategy === 'raw') {
      picked = sentences.map((unit, i) => ({ i, text: unit.text }))
      generatedBy = 'raw'
    } else if (strategy !== 'rules-only') {
      const llmReady = s.llm.baseUrl && s.llm.apiKey && s.llm.model
      if (!llmReady) {
        llmError = 'LLM 未配置完整'
        if (strategy === 'llm-only') return { error: 'no-llm' }
      } else {
        const r = await llmChatDetailed(s.llm, buildShadowingMessages(sentences), (u, init) =>
          net.fetch(u, init)
        )
        if (r.error) {
          llmError = r.error
          console.error('[ytensub] 跟读脚本 LLM 调用失败:', r.error)
        } else if (r.content) {
          picked = parseShadowingResponse(r.content, sentences.length)
          if (picked.length === 0) {
            llmError = 'LLM 输出无法解析'
            console.error('[ytensub] 跟读脚本 LLM 输出解析失败:', r.content.slice(0, 200))
          }
        }
        if (picked.length > 0) generatedBy = 'llm'
      }
      if (picked.length === 0 && strategy === 'llm-only')
        return { error: 'llm-failed', detail: llmError }
    }
    if (picked.length === 0 && strategy !== 'raw') {
      picked = ruleBasedPick(sentences)
      generatedBy = 'rules'
      if (picked.length === 0) return { error: 'llm-failed', detail: llmError }
    }

    // 中文释义：Google 优先，LLM 兜底（与字幕中译同链）
    const translateOne = async (t: string): Promise<string | null> => {
      const r = await translateText(t, {
        localLookup: () => null,
        googleTranslate: (x) => googleTranslateFree(x, (u, init) => net.fetch(u, init)),
        llmTranslate: (x) => llmTranslate(x, s.llm, (u, init) => net.fetch(u, init)),
        enabled: ['google', 'llm']
      })
      return r?.translation ?? null
    }
    const zh = await translateBatch(
      picked.map((p) => p.text),
      translateOne,
      4
    )

    // 场景分组：连续序号为同一场景，断开开新场景，保持叙事延续性
    const scenes = withSceneNumbers(picked)

    const script: ShadowingScript = {
      videoId: vid,
      title: caps.title,
      generatedAt: Date.now(),
      generatedBy,
      llmError,
      items: picked.map((p, idx) => {
        const unit = sentences[p.i]
        return {
          text: p.text,
          zh: zh[idx] ?? null,
          start: unit.start,
          dur: Math.max(1, unit.end - unit.start),
          scene: scenes[idx]
        }
      })
    }
    store.setShadowing(script)
    return { script }
  }
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'YTenSUB',
    // 窗口/任务栏图标：asar 内路径对 dev 与打包版一致（resources/** 会被打进 app.asar）
    icon: path.join(__dirname, '..', '..', 'resources', 'icon.png'),
    autoHideMenuBar: true,
    // 无边框窗口：标题栏由渲染进程自绘（含最小化/最大化/关闭按钮）
    frame: false,
    backgroundColor: '#0f0f0f',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      webviewTag: true,
      contextIsolation: true
    }
  })
  mainWin = win
  win.on('closed', () => {
    mainWin = null
  })
  // 最大化状态推给渲染进程，用于切换 最大化/还原 图标
  win.on('maximize', () => win.webContents.send('window:maximize-changed', true))
  win.on('unmaximize', () => win.webContents.send('window:maximize-changed', false))

  // 主窗口只允许停留在应用自己的页面：拖入文件/被诱导跳转都会让外部页面拿到 preload 暴露的 window.api
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppPageUrl(url)) event.preventDefault()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL + '/#/browse')
  } else {
    win.loadFile(rendererIndexPath, { hash: '/browse' })
  }
}

const rendererIndexPath = path.join(__dirname, '..', 'renderer', 'index.html')
const webviewPreloadPath = path.join(__dirname, '..', 'preload', 'webview-preload.js')

function isAppPageUrl(url: string): boolean {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) return url === devUrl || url.startsWith(devUrl.replace(/\/+$/, '') + '/')
  const indexUrl = pathToFileURL(rendererIndexPath).href
  return url === indexUrl || url.startsWith(indexUrl + '#') || url.startsWith(indexUrl + '?')
}

function openExternalHttp(value: string): void {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' || url.protocol === 'http:') void shell.openExternal(url.toString())
  } catch {
    // 非法 URL 不打开。
  }
}

/**
 * 统一加固所有 webContents（主窗口与 webview guest）：
 * - 禁止应用内弹新窗口（新窗口会继承带 preload 的配置）：主窗口的外链交给系统浏览器，guest 弹窗直接拒绝；
 * - webview 只能以固定的 preload 与安全的 webPreferences 挂载，且只能加载 http(s) 页面。
 */
function hardenWebContents(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (contents.getType() !== 'webview') openExternalHttp(url)
      return { action: 'deny' }
    })
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      const src = String(params.src ?? '')
      if (src && src !== 'about:blank' && !/^https?:\/\//i.test(src)) {
        event.preventDefault()
        return
      }
      webPreferences.preload = webviewPreloadPath
      webPreferences.nodeIntegration = false
      webPreferences.nodeIntegrationInSubFrames = false
      webPreferences.contextIsolation = true
      webPreferences.sandbox = true
      webPreferences.webSecurity = true
      webPreferences.allowRunningInsecureContent = false
    })
  })
}

// 再次启动应用时聚焦已有窗口（第二个实例在拿不到单实例锁时已退出）
app.on('second-instance', () => {
  if (!mainWin) return
  if (mainWin.isMinimized()) mainWin.restore()
  mainWin.focus()
})

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return
  try {
    store = await Store.open(dataFile, secretCodec)
  } catch (e) {
    // 兜底：不解密也要能启动（密文字段原样保留，不会被覆盖成空）
    console.error('[ytensub] 打开数据文件时解密失败:', e)
    store = new Store(dataFile)
  }
  applyThemeSource(store.getSettings().theme)
  hardenWebContents()
  // 与 electron-builder 的 appId 一致：Windows 任务栏分组/通知才用应用图标而不是 Electron 默认图标
  if (process.platform === 'win32') app.setAppUserModelId('com.ytensub.app')
  protocol.handle('ytensub-media', async (request) => {
    const token = new URL(request.url).searchParams.get('id')
    if (!token) return new Response('Bad request', { status: 400 })
    const resolvedPath = mediaPathByToken.get(token)
    if (!resolvedPath) return new Response('Not found', { status: 404 })
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 })
    }

    let stat: fs.Stats
    try {
      stat = await fs.promises.stat(resolvedPath)
      if (!stat.isFile()) return new Response('Not found', { status: 404 })
    } catch {
      return new Response('Not found', { status: 404 })
    }

    const range = parseMediaByteRange(request.headers.get('range'), stat.size)
    const headers = new Headers()
    headers.set('Access-Control-Allow-Origin', '*')
    headers.set('Access-Control-Allow-Headers', 'Range')
    headers.set('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Length, Content-Range')
    headers.set('Accept-Ranges', 'bytes')
    headers.set('Cache-Control', 'no-store')
    const extension = path.extname(resolvedPath).slice(1).toLowerCase()
    const mediaTypes: Record<string, string> = {
      mp4: 'video/mp4',
      m4v: 'video/x-m4v',
      webm: 'video/webm',
      mov: 'video/quicktime',
      mkv: 'video/x-matroska',
      avi: 'video/x-msvideo'
    }
    headers.set('Content-Type', mediaTypes[extension] ?? 'application/octet-stream')

    if (range === null) {
      headers.set('Content-Range', `bytes */${stat.size}`)
      return new Response(null, { status: 416, headers })
    }

    const start = range?.start ?? 0
    // Chromium treats the end of an open-ended stream as the end of playback.
    // Keep the requested range intact and stream it with backpressure.
    const end = range?.end ?? stat.size - 1
    headers.set('Content-Length', String(end - start + 1))
    if (range) headers.set('Content-Range', `bytes ${start}-${end}/${stat.size}`)
    if (request.method === 'HEAD') {
      return new Response(null, { status: range ? 206 : 200, headers })
    }
    const stream = fs.createReadStream(resolvedPath, { start, end })
    return new Response(Readable.toWeb(stream) as unknown as BodyInit, {
      status: range ? 206 : 200,
      headers
    })
  })
  Menu.setApplicationMenu(null)
  registerIpc()
  createWindow()
  // 代理设置（启动时从存储加载；目标用户需要自备网络环境时配）
  applyProxy(store.getSettings().proxy ?? '')
  // Only packaged builds with an explicit update service may contact the update provider.
  if (app.isPackaged && UPDATE_URL) setupAutoUpdater()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// updater 全事件写日志到 userData/updater.log（更新失败时排查用）
function logUpdater(msg: string): void {
  const line = `${new Date().toISOString()} ${msg}\n`
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'updater.log'), line)
  } catch {
    /* 日志失败不影响主流程 */
  }
}

// electron-updater 用 Electron net 栈发请求，其内部的 socket 超时只对 Node http 生效：
// 网络挂死时检查 promise 永不 settle；且 checkForUpdatesPromise 去重
// 会让后续所有检查复用同一个挂死 promise，表现为"检查更新永远没反应"。包一层超时兜底，
// 超时后重置内部去重 promise，下次检查才能重新发起。
const UPDATE_CHECK_TIMEOUT_MS = 20_000

function checkForUpdatesWithTimeout<T>(check: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      ;(autoUpdater as unknown as { checkForUpdatesPromise: unknown }).checkForUpdatesPromise = null
      reject(new Error(`update check timed out after ${UPDATE_CHECK_TIMEOUT_MS / 1000}s`))
    }, UPDATE_CHECK_TIMEOUT_MS)
    timer.unref()
  })
  return Promise.race([check(), timeout]).finally(() => clearTimeout(timer))
}

// 自动更新（R2 generic provider，releases/latest.yml）：静默检查，下载完成后提示重启安装；安装只由用户点按钮触发，退出时不自动装
function setupAutoUpdater(): void {
  logUpdater(`checkForUpdatesAndNotify (app v${app.getVersion()})`)
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = false
  checkForUpdatesWithTimeout(() => autoUpdater.checkForUpdatesAndNotify()).catch((e) =>
    logUpdater(`check error: ${String(e)}`)
  )
  // 定时重查（4 小时）：启动时若撞上边缘缓存拿到"无更新"，运行中也能自愈
  const timer = setInterval(() => {
    logUpdater('periodic re-check')
    checkForUpdatesWithTimeout(() => autoUpdater.checkForUpdates()).catch((e) =>
      logUpdater(`periodic check error: ${String(e)}`)
    )
  }, 4 * 3600 * 1000)
  timer.unref()
  // 更新状态推给渲染进程：侧栏版本号旁的下载图标据此显示进度
  autoUpdater.on('checking-for-update', () => logUpdater('checking-for-update'))
  autoUpdater.on('update-not-available', () => logUpdater('update-not-available'))
  autoUpdater.on('update-available', (info) => {
    logUpdater(`update-available: v${info.version}`)
    mainWin?.webContents.send('update:available')
  })
  autoUpdater.on('download-progress', (p) => {
    logUpdater(
      `download-progress: ${Math.round(p.percent)}% (${Math.round(p.bytesPerSecond / 1024)}KB/s, ${Math.round(p.transferred / 1048576)}MB/${Math.round(p.total / 1048576)}MB)`
    )
    mainWin?.webContents.send('update:progress', Math.round(p.percent))
  })
  autoUpdater.on('update-downloaded', (info) => {
    logUpdater(`update-downloaded: v${info.version}`)
    mainWin?.webContents.send('update:downloaded')
  })
  autoUpdater.on('error', (e) => {
    logUpdater(`error: ${String(e)}`)
    mainWin?.webContents.send('update:error', String(e))
  })
}

app.on('window-all-closed', () => {
  if (!store) {
    app.quit()
    return
  }
  store.flush()
  captionsCache.flush()
  vocabVisuals.flush()
  if (process.platform !== 'darwin') app.quit()
})

let resourceShutdownComplete = false
let resourceShutdownStarted = false
app.on('before-quit', (event) => {
  // 未拿到单实例锁的第二个实例从未加载数据：不能把它的空/旧缓存写回磁盘
  if (!gotSingleInstanceLock || !store) return
  store.flush()
  captionsCache.flush()
  vocabVisuals.flush()
  if (!resourceShutdownComplete) {
    event.preventDefault()
    if (resourceShutdownStarted) return
    resourceShutdownStarted = true
    void resourceDownloads.stop().finally(() => {
      resourceShutdownComplete = true
      app.quit()
    })
  }
})
