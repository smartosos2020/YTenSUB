/**
 * expo-file-system/legacy 内存 mock：仅供 vitest node 环境使用（见 vitest.config.ts 的 resolve.alias）。
 * 实现 docstore / vocabVisual 用到的子集，并支持注入读写失败。
 */
const files = new Map<string, string>()
const dirs = new Set<string>()

const DEFAULT_DOC_DIR = 'file:///data/user/0/com.ytensub.mobile/files/'
const DEFAULT_CACHE_DIR = 'file:///data/user/0/com.ytensub.mobile/cache/'

export let documentDirectory: string | null = DEFAULT_DOC_DIR
export let cacheDirectory: string | null = DEFAULT_CACHE_DIR

type PathPredicate = ((path: string) => boolean) | null

/** 模拟下载的响应：body 写入目标文件，长度即文件大小 */
export interface MockDownload {
  status: number
  mimeType?: string
  headers?: Record<string, string>
  body: string
}

export const __fs = {
  files,
  failRead: null as PathPredicate,
  failWrite: null as PathPredicate,
  failMove: null as PathPredicate,
  /** createDownloadResumable 的下载请求记录（url + 请求头） */
  downloads: [] as Array<{ url: string; headers: Record<string, string> }>,
  /** 下载处理函数；未设置时下载失败 */
  onDownload: null as ((url: string) => MockDownload | Promise<MockDownload>) | null,
  reset(): void {
    files.clear()
    dirs.clear()
    documentDirectory = DEFAULT_DOC_DIR
    cacheDirectory = DEFAULT_CACHE_DIR
    __fs.failRead = null
    __fs.failWrite = null
    __fs.failMove = null
    __fs.downloads = []
    __fs.onDownload = null
  },
  setDocumentDirectory(dir: string | null): void {
    documentDirectory = dir
  }
}

export async function getInfoAsync(uri: string): Promise<{ exists: boolean; isDirectory: boolean; uri: string; size?: number }> {
  if (files.has(uri)) return { exists: true, isDirectory: false, uri, size: files.get(uri)!.length }
  if (dirs.has(uri)) return { exists: true, isDirectory: true, uri }
  return { exists: false, isDirectory: false, uri }
}

export async function readAsStringAsync(uri: string): Promise<string> {
  if (__fs.failRead?.(uri)) throw new Error(`EIO: read ${uri}`)
  const v = files.get(uri)
  if (v === undefined) throw new Error(`ENOENT: ${uri}`)
  return v
}

export async function writeAsStringAsync(uri: string, contents: string): Promise<void> {
  if (__fs.failWrite?.(uri)) throw new Error(`ENOSPC: write ${uri}`)
  files.set(uri, contents)
}

export async function moveAsync({ from, to }: { from: string; to: string }): Promise<void> {
  if (__fs.failMove?.(to)) throw new Error(`EIO: move ${from} -> ${to}`)
  const v = files.get(from)
  if (v === undefined) throw new Error(`ENOENT: ${from}`)
  files.set(to, v)
  files.delete(from)
}

export async function deleteAsync(uri: string): Promise<void> {
  files.delete(uri)
}

export async function makeDirectoryAsync(uri: string): Promise<void> {
  dirs.add(uri)
}

export function createDownloadResumable(
  url: string,
  fileUri: string,
  options: { headers?: Record<string, string> } = {},
  callback?: (progress: { totalBytesWritten: number; totalBytesExpectedToWrite: number }) => void
): { downloadAsync: () => Promise<{ uri: string; status: number; headers: Record<string, string>; mimeType: string | null }>; cancelAsync: () => Promise<void> } {
  return {
    async downloadAsync() {
      __fs.downloads.push({ url, headers: options.headers ?? {} })
      if (!__fs.onDownload) throw new Error(`no download handler for ${url}`)
      const r = await __fs.onDownload(url)
      files.set(fileUri, r.body)
      callback?.({ totalBytesWritten: r.body.length, totalBytesExpectedToWrite: r.body.length })
      return { uri: fileUri, status: r.status, headers: r.headers ?? {}, mimeType: r.mimeType ?? null }
    },
    async cancelAsync() {}
  }
}
