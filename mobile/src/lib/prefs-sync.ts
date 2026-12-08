/**
 * 精选偏好上传控制（纯逻辑，便于单测）。
 * 只有用户真实修改筛选时才生成新的 updatedAt 并上传；从本地缓存/服务器载入偏好时
 * 不经过这里，因此不会用 Date.now() 覆盖其他设备更新的偏好。
 */
import type { CuratedPrefs } from '../../../src/shared/auth-api'

export interface PrefsUploaderDeps {
  /** 立即写本地缓存（切回精选页时重新载入能看到最新选择） */
  saveLocal: (prefs: CuratedPrefs) => Promise<void>
  /** 上传（内部自行判断会话/付费档）；失败由这里吞掉 */
  upload: (prefs: CuratedPrefs) => Promise<void>
  now?: () => number
  delayMs?: number
}

export interface PrefsUploader {
  /** 用户修改了水平/标签：写本地并防抖上传，返回新偏好 */
  userChanged(level: string | null, tags: string[]): CuratedPrefs
  /** 卸载时取消尚未发出的上传 */
  dispose(): void
}

export function createPrefsUploader(deps: PrefsUploaderDeps): PrefsUploader {
  const now = deps.now ?? Date.now
  const delayMs = deps.delayMs ?? 1000
  let timer: ReturnType<typeof setTimeout> | null = null
  return {
    userChanged(level, tags) {
      const prefs: CuratedPrefs = { curatedLevel: level, curatedTags: [...tags], updatedAt: now() }
      void deps.saveLocal(prefs).catch(() => {})
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        void deps.upload(prefs).catch(() => {})
      }, delayMs)
      return prefs
    },
    dispose() {
      if (timer) clearTimeout(timer)
      timer = null
    }
  }
}
