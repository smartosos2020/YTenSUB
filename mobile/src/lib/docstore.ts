/**
 * 大集合（生词本 / 收藏 / 跟读脚本）的持久化：一份 JSON 文档一个文件。
 *
 * 为什么不放 AsyncStorage：旧版 AsyncStorage（SQLite）单值超过 ~2MB 时读取直接抛
 * CursorWindow 异常（约 4000 个生词），旧代码把“读失败”当成“空列表”再整表写回，
 * 一次加词就会把整本生词清空。这里的规则：
 *  - 区分“没有数据”与“读取/解析失败、形状不对”；后者抛 StorageReadError，
 *    调用方的读-改-写必须中止，绝不覆盖；原始内容另存一份备份；
 *  - 文件写入原子化：先写 .tmp，再 rename 覆盖（Android rename 原子替换）；
 *  - 首次读取时从旧 AsyncStorage 键一次性迁移，迁移成功写盘后才删除旧键；
 *  - 文件系统不可用（documentDirectory 为空）时回退到原 AsyncStorage 键（同样严格校验）。
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as FileSystem from 'expo-file-system/legacy'

/** 读取失败（IO 异常 / JSON 损坏 / 数据形状不对）：调用方必须中止写入 */
export class StorageReadError extends Error {
  readonly store: string
  readonly reason: 'io' | 'corrupt'
  constructor(store: string, reason: 'io' | 'corrupt', cause?: unknown) {
    super(
      reason === 'io'
        ? `${store} 读取失败${cause instanceof Error ? `：${cause.message}` : ''}`
        : `${store} 数据损坏，已备份原始内容`
    )
    this.name = 'StorageReadError'
    this.store = store
    this.reason = reason
  }
}

export function isStorageReadError(e: unknown): e is StorageReadError {
  return e instanceof StorageReadError
}

export interface DocSpec<T> {
  /** 文件名主干（ytensub-data/<name>.json） */
  name: string
  /** 迁移来源 / 无文件系统时的回退存储键 */
  legacyKey: string
  /** 校验并转换已解析的 JSON；形状不对返回 null（按损坏处理） */
  parse: (value: unknown) => T | null
  /** 没有任何数据时的初值 */
  empty: () => T
  /** 写盘形态（缺省直接 JSON 化 value） */
  serialize?: (value: T) => unknown
}

const DATA_DIR_NAME = 'ytensub-data/'
let dirReady: string | null = null

function dataDir(): string | null {
  const base = FileSystem.documentDirectory
  return base ? `${base}${DATA_DIR_NAME}` : null
}

async function ensureDir(dir: string): Promise<void> {
  if (dirReady === dir) return
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true })
  dirReady = dir
}

/** 文件不存在返回 null；存在但读不出来抛错（由调用方包装成 StorageReadError） */
async function readFileIfExists(path: string): Promise<string | null> {
  const info = await FileSystem.getInfoAsync(path)
  if (!info.exists) return null
  return FileSystem.readAsStringAsync(path)
}

function parseText<T>(spec: DocSpec<T>, text: string): T | null {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  return spec.parse(json)
}

/** 损坏数据另存一份（同一来源只保留第一份，避免每次读取都追加备份）；备份失败不影响抛错 */
async function backupCorrupt(spec: DocSpec<unknown>, source: 'file' | 'legacy', raw: string): Promise<void> {
  try {
    const dir = dataDir()
    if (dir) {
      await ensureDir(dir)
      const path = `${dir}${spec.name}.corrupt-${source}.json`
      if (!(await FileSystem.getInfoAsync(path)).exists) await FileSystem.writeAsStringAsync(path, raw)
    } else {
      const key = `${spec.legacyKey}:corrupt-backup`
      if ((await AsyncStorage.getItem(key)) === null) await AsyncStorage.setItem(key, raw)
    }
  } catch {
    /* 备份尽力而为：原值本身也不会被覆盖 */
  }
}

async function parseOrThrow<T>(spec: DocSpec<T>, raw: string, source: 'file' | 'legacy'): Promise<T> {
  const value = parseText(spec, raw)
  if (value !== null) return value
  await backupCorrupt(spec as DocSpec<unknown>, source, raw)
  throw new StorageReadError(spec.name, 'corrupt')
}

async function readLegacy<T>(spec: DocSpec<T>): Promise<{ value: T; found: boolean }> {
  let raw: string | null
  try {
    raw = await AsyncStorage.getItem(spec.legacyKey)
  } catch (e) {
    // 典型：旧值 > 2MB 触发 CursorWindow 异常。不能当成空列表，否则下一次写入会清空数据
    throw new StorageReadError(spec.name, 'io', e)
  }
  // 与旧实现一致：null / 空串 = 从未存过
  if (raw === null || raw === '') return { value: spec.empty(), found: false }
  return { value: await parseOrThrow(spec, raw, 'legacy'), found: true }
}

/**
 * 读取文档。无数据返回 spec.empty()；读取失败 / 数据损坏抛 StorageReadError。
 * 调用方应在 serialized(key) 内调用，保证读-改-写原子性。
 */
export async function readDoc<T>(spec: DocSpec<T>): Promise<T> {
  const dir = dataDir()
  if (!dir) return (await readLegacy(spec)).value

  const path = `${dir}${spec.name}.json`
  let text: string | null
  try {
    text = await readFileIfExists(path)
  } catch (e) {
    throw new StorageReadError(spec.name, 'io', e)
  }
  if (text !== null) return parseOrThrow(spec, text, 'file')

  // 主文件不存在：可能是 iOS 回退路径“删旧再移动”的中间态，.tmp 是完整的新版本
  try {
    const tmp = await readFileIfExists(`${path}.tmp`)
    const fromTmp = tmp === null ? null : parseText(spec, tmp)
    if (fromTmp !== null) return fromTmp
  } catch {
    /* tmp 读不到就继续走迁移 */
  }

  // 一次性迁移：旧 AsyncStorage 键 → 文件；写盘成功才删旧键（失败下次再迁移）
  const legacy = await readLegacy(spec)
  if (legacy.found) {
    try {
      await writeDoc(spec, legacy.value)
    } catch {
      /* 写文件失败：数据仍在旧键里，本次照常返回 */
    }
  }
  return legacy.value
}

/** 原子写入：.tmp → rename 覆盖。失败抛错，由调用方提示用户 */
export async function writeDoc<T>(spec: DocSpec<T>, value: T): Promise<void> {
  const text = JSON.stringify(spec.serialize ? spec.serialize(value) : value)
  const dir = dataDir()
  if (!dir) {
    await AsyncStorage.setItem(spec.legacyKey, text)
    return
  }
  await ensureDir(dir)
  const path = `${dir}${spec.name}.json`
  const tmp = `${path}.tmp`
  await FileSystem.writeAsStringAsync(tmp, text)
  try {
    // Android: File.renameTo → rename(2)，目标存在时原子替换
    await FileSystem.moveAsync({ from: tmp, to: path })
  } catch {
    // iOS 等目标存在即失败的平台：删旧再移（中间态由 readDoc 读取 .tmp 兜底）
    await FileSystem.deleteAsync(path, { idempotent: true })
    await FileSystem.moveAsync({ from: tmp, to: path })
  }
  // 文件已是唯一数据源：清掉迁移前的旧键（失败无碍，文件优先）
  await AsyncStorage.removeItem(spec.legacyKey).catch(() => {})
}

/** 测试用：重置目录缓存 */
export function __resetDocstoreForTests(): void {
  dirReady = null
}
