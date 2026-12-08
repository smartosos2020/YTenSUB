import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  AppData,
  Favorite,
  Folder,
  REVIEW_INTERVALS_MS,
  Settings,
  ShadowingScript,
  VocabItem,
  defaultData
} from '../shared/types'
import type { AuthSession } from '../shared/auth-api'
import type { CachedEntitlement } from '../shared/entitlement'
import { CuratedFeedback, normalizeFeedback } from '../shared/curated-feedback'
import { VocabTombstone, addTombstone, normalizeTombstones } from '../shared/sync-merge'

/**
 * 敏感字段落盘编解码（主进程用 Electron safeStorage 的异步 API 实现，测试可注入假实现）。
 * - encrypt 返回 null：当前环境不可加密，按明文落盘（与旧版行为一致）；
 * - decrypt 返回 null：当前环境暂不可解密；抛错：密文无效（来自别的机器/系统账户）；
 *   reencrypt 为 true 表示系统密钥已轮换，应重新加密后落盘。
 */
export interface SecretCodec {
  encrypt(plain: string): Promise<string | null>
  decrypt(encoded: string): Promise<{ plain: string; reencrypt: boolean } | null>
}

const SECRET_PREFIX = 'enc:v1:'

type SecretField = 'llmKey' | 'openSubtitlesKey' | 'authToken'

/** 落盘时需要加密的字段：LLM API Key、OpenSubtitles API Key、账号会话 token */
function secretEntries(data: AppData): Array<[SecretField, string]> {
  const out: Array<[SecretField, string]> = []
  const llmKey = data.settings?.llm?.apiKey
  if (typeof llmKey === 'string' && llmKey) out.push(['llmKey', llmKey])
  const osKey = data.settings?.openSubtitlesApiKey
  if (typeof osKey === 'string' && osKey) out.push(['openSubtitlesKey', osKey])
  const token = data.auth?.token
  if (data.auth && typeof token === 'string' && token) out.push(['authToken', token])
  return out
}

/** 返回替换了敏感字段的深拷贝；fn 返回 null 表示清除该字段（token 清除即整个会话失效） */
function mapSecrets(data: AppData, fn: (value: string, field: SecretField) => string | null): AppData {
  const copy = JSON.parse(JSON.stringify(data)) as AppData
  const llmKey = copy.settings?.llm?.apiKey
  if (typeof llmKey === 'string' && llmKey) copy.settings.llm.apiKey = fn(llmKey, 'llmKey') ?? ''
  const osKey = copy.settings?.openSubtitlesApiKey
  if (typeof osKey === 'string' && osKey) {
    copy.settings.openSubtitlesApiKey = fn(osKey, 'openSubtitlesKey') ?? ''
  }
  const token = copy.auth?.token
  if (copy.auth && typeof token === 'string' && token) {
    const mapped = fn(token, 'authToken')
    copy.auth = mapped ? { ...copy.auth, token: mapped } : null
  }
  return copy
}

/**
 * 单 JSON 文件存储，防抖 + 原子写入 + .bak 备份。
 * 不依赖 electron，方便单元测试（由 main/index.ts 传入 userData 路径）。
 */
export class Store {
  private data: AppData
  private file: string
  private timer: NodeJS.Timeout | null = null
  private codec: SecretCodec | null = null
  /** 明文 → 'enc:v1:' 密文；落盘（同步）只查这张表，加密本身在后台异步完成 */
  private cipherByPlain = new Map<string, string>()
  /** 加密不可用/失败的明文：按旧版行为明文落盘 */
  private plainAllowed = new Set<string>()
  private encrypting = new Map<string, Promise<void>>()
  /** 每个字段上一次落盘的密文：退出时加密还没完成就沿用它，绝不写明文 */
  private lastPersisted = new Map<SecretField, string>()
  /** 定时落盘因等待加密而推迟：加密完成后补一次 */
  private waitingForSecrets = false

  /** 不加密敏感字段（测试/工具用）；主进程用 Store.open 传入 safeStorage 编解码 */
  constructor(file: string) {
    this.file = file
    this.data = this.load()
  }

  /** 打开数据文件并异步解密敏感字段；旧版明文密钥会在下一次落盘时改写为密文 */
  static async open(file: string, codec: SecretCodec | null): Promise<Store> {
    const store = new Store(file)
    store.codec = codec
    await store.decryptLoadedSecrets()
    return store
  }

  /**
   * 读盘后解密 enc:v1: 前缀字段。
   * - 当前环境暂不可解密（codec 返回 null）：保留密文原样，绝不因此清空用户的密钥；
   * - 解密抛错（数据来自别的机器/系统账户）：按未配置处理，不影响其余数据。
   */
  private async decryptLoadedSecrets(): Promise<void> {
    const codec = this.codec
    if (!codec) return
    const decoded = new Map<string, string | null>()
    let rewrite = false
    for (const [field, value] of secretEntries(this.data)) {
      if (!value.startsWith(SECRET_PREFIX)) {
        rewrite = true // 旧版明文：加密后改写
        continue
      }
      this.lastPersisted.set(field, value)
      if (decoded.has(value)) continue
      try {
        const result = await codec.decrypt(value.slice(SECRET_PREFIX.length))
        if (!result) continue
        decoded.set(value, result.plain)
        if (result.reencrypt) rewrite = true
        else this.cipherByPlain.set(result.plain, value)
      } catch {
        decoded.set(value, null)
      }
    }
    if (decoded.size > 0) {
      this.data = mapSecrets(this.data, (value) => (decoded.has(value) ? (decoded.get(value) ?? null) : value))
    }
    this.primeSecrets()
    await this.secretsSettled()
    if (rewrite) this.scheduleSave()
  }

  /** 为当前所有明文敏感字段启动后台加密（已有密文或正在加密的跳过） */
  private primeSecrets(): void {
    if (!this.codec) return
    for (const [, value] of secretEntries(this.data)) this.ensureCipher(value)
  }

  private ensureCipher(plain: string): void {
    const codec = this.codec
    if (!codec || plain.startsWith(SECRET_PREFIX)) return
    if (this.cipherByPlain.has(plain) || this.plainAllowed.has(plain) || this.encrypting.has(plain)) return
    const job = codec
      .encrypt(plain)
      .then(
        (encoded) => {
          if (encoded) this.cipherByPlain.set(plain, SECRET_PREFIX + encoded)
          else this.plainAllowed.add(plain)
        },
        () => {
          this.plainAllowed.add(plain)
        }
      )
      .finally(() => {
        this.encrypting.delete(plain)
        if (this.waitingForSecrets && this.encrypting.size === 0) {
          this.waitingForSecrets = false
          this.scheduleSave()
        }
      })
    this.encrypting.set(plain, job)
  }

  private async secretsSettled(): Promise<void> {
    while (this.encrypting.size > 0) await Promise.all([...this.encrypting.values()])
  }

  /** 等待后台加密完成后落盘（测试与需要确定写入时用） */
  async flushSettled(): Promise<void> {
    this.primeSecrets()
    await this.secretsSettled()
    this.flush()
  }

  /**
   * 落盘编码：已加密的用缓存密文；不可加密的按旧版行为保持明文；
   * 加密尚未完成的（只会出现在刚改完密钥的几毫秒内）沿用该字段上次落盘的密文，没有就不写。
   */
  private encodeSecrets(data: AppData): { encoded: AppData; pending: boolean } {
    if (!this.codec) return { encoded: data, pending: false }
    let pending = false
    const encoded = mapSecrets(data, (value, field) => {
      if (value.startsWith(SECRET_PREFIX)) return value
      const cipher = this.cipherByPlain.get(value)
      if (cipher) return cipher
      if (this.plainAllowed.has(value)) return value
      pending = true
      this.ensureCipher(value)
      return this.lastPersisted.get(field) ?? null
    })
    return { encoded, pending }
  }

  /** 依次尝试主文件和 .bak 备份，都损坏才回退默认值（避免"损坏即全丢"） */
  private load(): AppData {
    for (const f of [this.file, this.file + '.bak']) {
      try {
        const raw = fs.readFileSync(f, 'utf8')
        const parsed = JSON.parse(raw)
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue
        const base = defaultData()
        return {
          ...base,
          ...parsed,
          settings: { ...base.settings, ...(parsed.settings ?? {}) }
        }
      } catch {
        // 文件不存在或损坏，尝试下一份
      }
    }
    return defaultData()
  }

  private scheduleSave(): void {
    if (this.timer) clearTimeout(this.timer)
    // 改动敏感字段后立刻开始后台加密；300ms 防抖期内通常早已完成
    this.primeSecrets()
    this.timer = setTimeout(() => this.write(false), 300)
  }

  /** 立即同步落盘（退出钩子用）；加密未完成的敏感字段沿用上次落盘的密文 */
  flush(): void {
    this.write(true)
  }

  private write(force: boolean): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    try {
      const { encoded, pending } = this.encodeSecrets(this.data)
      if (pending && !force) {
        // 加密完成后由 ensureCipher 的回调重新排定落盘
        this.waitingForSecrets = true
        return
      }
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      const tmp = this.file + '.tmp'
      // 紧凑 JSON：每次改动都整文件同步写，缩进会让体积和耗时都明显变大
      fs.writeFileSync(tmp, JSON.stringify(encoded), 'utf8')
      this.lastPersisted.clear()
      for (const [field, value] of secretEntries(encoded)) {
        if (value.startsWith(SECRET_PREFIX)) this.lastPersisted.set(field, value)
      }
      // 只保留当前值的密文缓存，旧密钥的明文不在内存里长期停留
      const current = new Set(secretEntries(this.data).map(([, value]) => value))
      for (const plain of this.cipherByPlain.keys()) if (!current.has(plain)) this.cipherByPlain.delete(plain)
      for (const plain of this.plainAllowed) if (!current.has(plain)) this.plainAllowed.delete(plain)
      // 上一份完好数据改名为 .bak（只改元数据，不再整份复制）：主文件损坏或缺失时 load 回滚到它
      try {
        if (fs.existsSync(this.file)) fs.renameSync(this.file, this.file + '.bak')
      } catch {
        // 备份失败不阻断写入
      }
      fs.renameSync(tmp, this.file)
    } catch (e) {
      // 写盘失败只记日志：内存数据仍在，下一次 scheduleSave 会重试；
      // 不抛出——定时器回调/退出钩子（window-all-closed）里的异常会打断 app.quit()
      console.error('[ytensub] store 落盘失败:', e)
    }
  }

  // ---------- folders ----------
  listLocalVideoFolders(): string[] {
    return Array.isArray(this.data.localVideoFolders)
      ? this.data.localVideoFolders.filter((folder) => typeof folder === 'string')
      : []
  }

  addLocalVideoFolder(folderPath: string): void {
    this.data.localVideoFolders = [...new Set([...this.listLocalVideoFolders(), folderPath])]
    this.scheduleSave()
  }

  removeLocalVideoFolder(folderPath: string): void {
    this.data.localVideoFolders = this.listLocalVideoFolders().filter((folder) => folder !== folderPath)
    this.scheduleSave()
  }

  listFolders(): Folder[] {
    return [...this.data.folders]
  }

  addFolder(name: string): Folder {
    const folder: Folder = { id: crypto.randomUUID(), name: name.trim() }
    this.data.folders.push(folder)
    this.scheduleSave()
    return folder
  }

  removeFolder(id: string): void {
    this.data.folders = this.data.folders.filter((f) => f.id !== id)
    for (const fav of this.data.favorites) {
      if (fav.folderId === id) fav.folderId = null
    }
    this.scheduleSave()
  }

  // ---------- favorites ----------
  listFavorites(folderId?: string | null): Favorite[] {
    if (folderId === undefined) return [...this.data.favorites]
    return this.data.favorites.filter((f) => f.folderId === folderId)
  }

  addFavorite(fav: Omit<Favorite, 'addedAt'>): Favorite {
    const existing = this.data.favorites.find((f) => f.videoId === fav.videoId)
    if (existing) {
      Object.assign(existing, fav)
      this.scheduleSave()
      return existing
    }
    const item: Favorite = { ...fav, addedAt: Date.now() }
    this.data.favorites.push(item)
    this.scheduleSave()
    return item
  }

  removeFavorite(videoId: string): void {
    this.data.favorites = this.data.favorites.filter((f) => f.videoId !== videoId)
    this.scheduleSave()
  }

  /** 移动收藏到指定分类 */
  moveFavorite(videoId: string, folderId: string | null): void {
    const fav = this.data.favorites.find((f) => f.videoId === videoId)
    if (!fav) return
    fav.folderId = folderId
    this.scheduleSave()
  }

  /** 更新收藏的元数据：难度（level/levelAuto）与内容标签 */
  updateFavoriteMeta(
    videoId: string,
    patch: Partial<Pick<Favorite, 'level' | 'levelAuto' | 'tags'>>
  ): void {
    const fav = this.data.favorites.find((f) => f.videoId === videoId)
    if (!fav) return
    Object.assign(fav, patch)
    this.scheduleSave()
  }

  isFavorite(videoId: string): boolean {
    return this.data.favorites.some((f) => f.videoId === videoId)
  }

  // ---------- vocab ----------
  listVocab(): VocabItem[] {
    return [...this.data.vocab].sort((a, b) => b.addedAt - a.addedAt)
  }

  addVocab(item: Omit<VocabItem, 'id' | 'addedAt'>): VocabItem {
    const key = item.text.trim().toLowerCase()
    const existing = this.data.vocab.find((v) => v.text.trim().toLowerCase() === key)
    if (existing) {
      // 同词再次添加：更新翻译与来源信息，刷新时间
      Object.assign(existing, item, { addedAt: Date.now() })
      this.scheduleSave()
      return existing
    }
    const vocab: VocabItem = { ...item, id: crypto.randomUUID(), addedAt: Date.now() }
    this.data.vocab.push(vocab)
    this.scheduleSave()
    return vocab
  }

  removeVocab(id: string): void {
    const removed = this.data.vocab.find((v) => v.id === id)
    this.data.vocab = this.data.vocab.filter((v) => v.id !== id)
    // 记删除标记：局域网同步时对端据此删除，而不是把这个词合并回来
    if (removed) {
      this.data.vocabTombstones = addTombstone(this.listVocabTombstones(), removed.text, Date.now())
    }
    this.scheduleSave()
  }

  listVocabTombstones(): VocabTombstone[] {
    return normalizeTombstones(this.data.vocabTombstones)
  }

  /** 复习结算：写入新等级并按间隔表算出下次到期时间；同时记一条当日统计 */
  updateVocabReview(id: string, level: number): void {
    const item = this.data.vocab.find((v) => v.id === id)
    if (!item) return
    const lv = Math.max(0, Math.min(REVIEW_INTERVALS_MS.length - 1, level))
    item.reviewLevel = lv
    item.reviewDue = Date.now() + REVIEW_INTERVALS_MS[lv]
    const d = new Date()
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const s = (this.data.stats[day] ??= { reviewed: 0, known: 0 })
    s.reviewed++
    if (lv > 0) s.known++
    this.scheduleSave()
  }

  /** 学习统计（按日） */
  getStats(): AppData['stats'] {
    return { ...this.data.stats }
  }

  // ---------- shadowing ----------
  getShadowing(videoId: string): ShadowingScript | null {
    return this.data.shadowing[videoId] ?? null
  }

  listShadowing(): ShadowingScript[] {
    return Object.values(this.data.shadowing)
  }

  setShadowing(script: ShadowingScript): void {
    this.data.shadowing[script.videoId] = script
    this.scheduleSave()
  }

  /** 数据导入：整体替换（调用方负责校验过结构） */
  replaceAll(data: AppData): void {
    this.data = data
    this.scheduleSave()
  }

  /** 导出当前数据的深拷贝（同步服务用，含敏感字段明文，只在进程内使用） */
  exportAll(): AppData {
    return JSON.parse(JSON.stringify(this.data)) as AppData
  }

  /** 用户备份文件：去掉 API Key、账号会话与权益缓存，备份文件外传不泄露凭据 */
  exportForBackup(): AppData {
    const copy = this.exportAll()
    copy.settings.llm = { ...copy.settings.llm, apiKey: '' }
    copy.settings.openSubtitlesApiKey = ''
    copy.auth = null
    copy.entitlement = null
    return copy
  }

  // ---------- settings ----------
  getSettings(): Settings {
    return this.data.settings
  }

  setSettings(patch: Partial<Settings>): Settings {
    this.data.settings = {
      ...this.data.settings,
      ...patch,
      llm: { ...this.data.settings.llm, ...(patch.llm ?? {}) }
    }
    this.scheduleSave()
    return this.data.settings
  }

  // ---------- auth ----------
  /** 账号会话（邮箱 + token）；null = 未登录 */
  getAuth(): AuthSession | null {
    return this.data.auth
  }

  setAuth(auth: AuthSession | null): void {
    this.data.auth = auth
    this.scheduleSave()
  }

  // ---------- entitlement ----------
  /** 权益本地缓存（离线宽限用）；null = 无缓存 */
  getEntitlement(): CachedEntitlement | null {
    return this.data.entitlement
  }

  setEntitlement(e: CachedEntitlement | null): void {
    this.data.entitlement = e
    this.scheduleSave()
  }

  // ---------- curated feedback ----------
  /** 精选推荐反馈（⑨：不感兴趣/已看完名单） */
  getCuratedFeedback(): CuratedFeedback {
    return this.data.curatedFeedback
  }

  /** 写入时过 normalizeFeedback：去重、限长、过滤非字符串，防坏数据撑大存储 */
  setCuratedFeedback(fb: CuratedFeedback): void {
    this.data.curatedFeedback = normalizeFeedback(fb)
    this.scheduleSave()
  }
}
