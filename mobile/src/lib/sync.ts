import { normalizeTombstones, VocabTombstone } from '../../../src/shared/sync-merge'
import {
  shadowingMerge,
  ShadowingItem,
  shadowingList,
  ShadowingScript,
  VocabItem,
  vocabMergeRemote,
  vocabSnapshot
} from './storage'

/** 与桌面端 SyncPayload 同构（version 保持 1；vocabTombstones 为可选扩展字段） */
interface SyncPayload {
  version: number
  exportedAt: number
  vocab: VocabItem[]
  shadowing: ShadowingScript[]
  vocabTombstones?: VocabTombstone[]
}

/** 对端返回 401：配对码已轮换/失效，需要重新扫码 */
export class SyncAuthError extends Error {
  constructor() {
    super('配对已失效，请在电脑端重新显示配对码并扫码')
    this.name = 'SyncAuthError'
  }
}

/** 对端数据格式不对：本地数据保持不动 */
export class SyncPayloadError extends Error {
  constructor(detail: string) {
    super(`电脑端返回的数据格式不正确（${detail}），本地数据未改动`)
    this.name = 'SyncPayloadError'
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const str = (v: unknown, max = 10_000): string => (typeof v === 'string' ? v.slice(0, max) : '')

/** 单条生词：必需字段缺失/类型不对即丢弃；可选展示字段缺省补空，避免界面对 undefined 调方法崩溃 */
function sanitizeVocabItem(v: unknown): VocabItem | null {
  if (!isObj(v)) return null
  if (typeof v.id !== 'string' || !v.id || v.id.length > 200) return null
  if (typeof v.text !== 'string' || !v.text.trim() || v.text.length > 200) return null
  if (!finite(v.addedAt)) return null
  if (v.reviewLevel !== undefined && !finite(v.reviewLevel)) return null
  if (v.reviewDue !== undefined && !finite(v.reviewDue)) return null
  const item: VocabItem = {
    id: v.id,
    text: v.text,
    translation: str(v.translation),
    videoId: str(v.videoId, 64),
    videoTitle: str(v.videoTitle, 500),
    timestamp: finite(v.timestamp) ? v.timestamp : 0,
    sentence: str(v.sentence),
    addedAt: v.addedAt
  }
  if (typeof v.phonetic === 'string') item.phonetic = v.phonetic.slice(0, 200)
  if (v.reviewLevel !== undefined) item.reviewLevel = Math.max(0, Math.min(5, Math.floor(v.reviewLevel as number)))
  if (v.reviewDue !== undefined) item.reviewDue = v.reviewDue as number
  return item
}

function sanitizeShadowingItem(v: unknown): ShadowingItem | null {
  if (!isObj(v) || typeof v.text !== 'string') return null
  const item: ShadowingItem = {
    start: finite(v.start) ? v.start : 0,
    dur: finite(v.dur) ? v.dur : 0,
    text: v.text
  }
  if (typeof v.zh === 'string') item.zh = v.zh
  if (finite(v.scene)) item.scene = v.scene
  return item
}

function sanitizeScript(v: unknown): ShadowingScript | null {
  if (!isObj(v)) return null
  if (typeof v.videoId !== 'string' || !/^[\w-]{11}$/.test(v.videoId)) return null
  if (!finite(v.generatedAt) || !Array.isArray(v.items)) return null
  const items = v.items.map(sanitizeShadowingItem).filter((i): i is ShadowingItem => i !== null)
  const script: ShadowingScript = {
    videoId: v.videoId,
    title: str(v.title, 500),
    generatedAt: v.generatedAt,
    items
  }
  if (v.generatedBy === 'llm' || v.generatedBy === 'rules' || v.generatedBy === 'raw') script.generatedBy = v.generatedBy
  return script
}

/**
 * 校验从电脑拉到的载荷：顶层结构不对直接抛 SyncPayloadError（本地不写）；
 * 单条坏数据丢弃（与桌面端 sanitizeIncomingVocab 同规则），墓碑经 normalizeTombstones 过滤。
 */
export function validateSyncPayload(raw: unknown): {
  vocab: VocabItem[]
  shadowing: ShadowingScript[]
  tombstones: VocabTombstone[]
} {
  if (!isObj(raw)) throw new SyncPayloadError('不是对象')
  if (raw.version !== undefined && raw.version !== 1) throw new SyncPayloadError(`未知版本 ${String(raw.version)}`)
  if (raw.vocab !== undefined && !Array.isArray(raw.vocab)) throw new SyncPayloadError('vocab 不是数组')
  if (raw.shadowing !== undefined && !Array.isArray(raw.shadowing)) throw new SyncPayloadError('shadowing 不是数组')
  if (raw.vocabTombstones !== undefined && !Array.isArray(raw.vocabTombstones)) {
    throw new SyncPayloadError('vocabTombstones 不是数组')
  }
  const vocab = ((raw.vocab as unknown[] | undefined) ?? [])
    .map(sanitizeVocabItem)
    .filter((v): v is VocabItem => v !== null)
  const shadowing = ((raw.shadowing as unknown[] | undefined) ?? [])
    .map(sanitizeScript)
    .filter((s): s is ShadowingScript => s !== null)
  return { vocab, shadowing, tombstones: normalizeTombstones(raw.vocabTombstones) }
}

/** RN/Hermes 兼容的带超时 JSON 请求（覆盖发起请求与正文解析全过程） */
async function fetchJsonWithTimeout<T>(url: string, init: RequestInit, timeoutMs = 10_000): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error('请求超时'))
    }, timeoutMs)
  })
  try {
    return await Promise.race([
      (async () => {
        const r = await fetch(url, { ...init, signal: controller.signal })
        if (r.status === 401) throw new SyncAuthError()
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return (await r.json()) as T
      })(),
      deadline
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** 规范化用户输入为 http://ip:port */
export function normalizeAddr(input: string): string | null {
  let t = input.trim()
  if (!t) return null
  if (!/^https?:\/\//.test(t)) t = 'http://' + t
  try {
    const u = new URL(t)
    if (!u.hostname) return null
    if (!u.port) u.port = '47832'
    return u.origin
  } catch {
    return null
  }
}

/**
 * 从电脑拉取：先校验载荷，再与本地原子合并后写回（生词双向合并 + 双方删除墓碑，跟读脚本取新）。
 * 载荷格式不对 / 本地读取失败时抛错，本地数据不动。
 */
export async function pullFromDesktop(
  base: string,
  token: string | null
): Promise<{ vocab: number; shadowing: number }> {
  const raw = await fetchJsonWithTimeout<unknown>(base + '/export', {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  })
  const payload = validateSyncPayload(raw)
  const merged = await vocabMergeRemote(payload.vocab, payload.tombstones)
  const shadowing = await shadowingMerge(payload.shadowing)
  return { vocab: merged.length, shadowing }
}

/** 推送到电脑：发本地全量 + 删除墓碑，电脑端合并（返回合并后的总数） */
export async function pushToDesktop(
  base: string,
  token: string | null
): Promise<{ vocab: number; shadowing: number }> {
  const snapshot = await vocabSnapshot()
  const payload: SyncPayload = {
    version: 1,
    exportedAt: Date.now(),
    vocab: snapshot.vocab,
    shadowing: await shadowingList(),
    vocabTombstones: snapshot.tombstones
  }
  const r = await fetchJsonWithTimeout<unknown>(base + '/import', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(payload)
  })
  const res = isObj(r) ? r : {}
  return {
    vocab: finite(res.vocab) ? res.vocab : snapshot.vocab.length,
    shadowing: finite(res.shadowing) ? res.shadowing : payload.shadowing.length
  }
}
