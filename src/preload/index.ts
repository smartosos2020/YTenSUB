import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'
import { Favorite, Settings, ShadowingScript, VocabItem } from '../shared/types'
import type { AuthSession } from '../shared/auth-api'
import type { CachedEntitlement } from '../shared/entitlement'
import type { CuratedFeedback } from '../shared/curated-feedback'
import type { DownloadSettings, DownloadSnapshot, ResourcePreview, ResourceResult } from '../shared/resources'
import type { CaptionCacheEntry } from '../main/captions-cache'
import type { VocabVisualRequest, VocabVisualResult } from '../shared/vocab-visual'
import type {
  DownloadedSubtitle,
  LocalSubtitleFile,
  LocalVideoFile,
  LocalVideoFolder,
  OnlineSubtitleCandidate
} from '../shared/local-media'

const api = {
  resourceSearch: (query: string): Promise<ResourceResult[]> => ipcRenderer.invoke('resources:search', query),
  resourceSnapshot: (): Promise<DownloadSnapshot> => ipcRenderer.invoke('resources:snapshot'),
  resourceSettings: (): Promise<DownloadSettings> => ipcRenderer.invoke('resources:settings'),
  resourceConfigure: (patch: Partial<Omit<DownloadSettings, 'directory'>>): Promise<DownloadSettings> => ipcRenderer.invoke('resources:configure', patch),
  resourcePickDirectory: (): Promise<DownloadSettings | null> => ipcRenderer.invoke('resources:directory'),
  resourcePreview: (magnet: string): Promise<ResourcePreview> => ipcRenderer.invoke('resources:preview', magnet),
  resourceCancelPreview: (): Promise<void> => ipcRenderer.invoke('resources:cancel-preview'),
  resourcePickTorrent: (): Promise<ResourcePreview | null> => ipcRenderer.invoke('resources:pick-torrent'),
  resourceAdd: (token: string, files: number[]): Promise<void> => ipcRenderer.invoke('resources:add', token, files),
  resourceAction: (id: string, action: 'pause' | 'start' | 'forget'): Promise<void> => ipcRenderer.invoke('resources:action', id, action),
  resourceOpenFolder: (id: string): Promise<void> => ipcRenderer.invoke('resources:open-folder', id),
  resourceOpenVideo: (id: string, index: number): Promise<LocalVideoFile> => ipcRenderer.invoke('resources:open-video', id, index),
  translate: (text: string) => ipcRenderer.invoke('translate:text', text),
  translateZhBatch: (texts: string[]) => ipcRenderer.invoke('translate:zh-batch', texts),

  vocabAdd: (item: Omit<VocabItem, 'id' | 'addedAt'>) => ipcRenderer.invoke('vocab:add', item),
  vocabList: () => ipcRenderer.invoke('vocab:list'),
  vocabRemove: (id: string) => ipcRenderer.invoke('vocab:remove', id),
  vocabVisualGet: (item: VocabVisualRequest, refresh?: boolean): Promise<VocabVisualResult | null> =>
    ipcRenderer.invoke('vocab:visual', item, refresh),
  vocabVisualCacheSize: (): Promise<number> => ipcRenderer.invoke('vocab:visual-cache-size'),
  vocabVisualCacheClear: (): Promise<void> => ipcRenderer.invoke('vocab:visual-cache-clear'),

  favAdd: (fav: Omit<Favorite, 'addedAt'>) => ipcRenderer.invoke('fav:add', fav),
  favList: (folderId?: string | null) => ipcRenderer.invoke('fav:list', folderId),
  favRemove: (videoId: string) => ipcRenderer.invoke('fav:remove', videoId),
  favIs: (videoId: string) => ipcRenderer.invoke('fav:is', videoId),
  favMove: (videoId: string, folderId: string | null) =>
    ipcRenderer.invoke('fav:move', videoId, folderId),
  favUpdateMeta: (
    videoId: string,
    patch: Partial<Pick<Favorite, 'level' | 'levelAuto' | 'tags'>>
  ) => ipcRenderer.invoke('fav:update-meta', videoId, patch),
  favEstimateLevel: (videoId: string, method?: 'freq' | 'llm', noFetch?: boolean): Promise<string | null> =>
    ipcRenderer.invoke('fav:estimate-level', videoId, method, noFetch),

  folderAdd: (name: string) => ipcRenderer.invoke('folder:add', name),
  folderList: () => ipcRenderer.invoke('folder:list'),
  folderRemove: (id: string) => ipcRenderer.invoke('folder:remove', id),

  settingsGet: () => ipcRenderer.invoke('settings:get'),
  settingsSet: (patch: Partial<Settings>) => ipcRenderer.invoke('settings:set', patch),

  authGet: (): Promise<AuthSession | null> => ipcRenderer.invoke('auth:get'),
  authSet: (auth: AuthSession | null) => ipcRenderer.invoke('auth:set', auth),

  entitlementGet: (): Promise<CachedEntitlement | null> => ipcRenderer.invoke('entitlement:get'),
  entitlementSet: (e: CachedEntitlement | null) => ipcRenderer.invoke('entitlement:set', e),

  curatedFeedbackGet: (): Promise<CuratedFeedback> => ipcRenderer.invoke('curatedFeedback:get'),
  curatedFeedbackSet: (fb: CuratedFeedback) => ipcRenderer.invoke('curatedFeedback:set', fb),

  vocabReview: (id: string, level: number) => ipcRenderer.invoke('vocab:review', id, level),
  saveTextFile: (opts: { defaultName: string; content: string; filterName: string; ext: string }) =>
    ipcRenderer.invoke('file:save-text', opts),
  dataExport: () => ipcRenderer.invoke('data:export'),
  dataImport: () => ipcRenderer.invoke('data:import'),
  dictRank: (word: string, lemma: string): Promise<number | null> =>
    ipcRenderer.invoke('dict:rank', word, lemma),
  dictPronounce: (word: string) => ipcRenderer.invoke('dict:pronounce', word),
  shadowingGet: (videoId: string) => ipcRenderer.invoke('shadowing:get', videoId),
  /** 所有已生成的跟读脚本（跟读页脚本列表） */
  shadowingList: (): Promise<ShadowingScript[]> => ipcRenderer.invoke('shadowing:list'),
  shadowingGenerate: (videoId: string, force?: boolean) =>
    ipcRenderer.invoke('shadowing:generate', videoId, force),
  llmTest: () => ipcRenderer.invoke('llm:test'),
  translateContext: (text: string, sentence: string): Promise<string | null> =>
    ipcRenderer.invoke('translate:context', text, sentence),
  captionsFetchText: (url: string): Promise<string | null> =>
    ipcRenderer.invoke('captions:fetch-text', url),
  captionsGetCache: (videoId: string): Promise<CaptionCacheEntry | null> =>
    ipcRenderer.invoke('captions:get-cache', videoId),
  captionsPutCache: (videoId: string, entry: Omit<CaptionCacheEntry, 'touchedAt'>) =>
    ipcRenderer.invoke('captions:put-cache', videoId, entry),
  captionsCacheSize: (): Promise<number> => ipcRenderer.invoke('captions:cache-size'),
  captionsClearCache: () => ipcRenderer.invoke('captions:clear-cache'),
  localPickVideo: (): Promise<LocalVideoFile | null> => ipcRenderer.invoke('local:pick-video'),
  localPlaylistList: (): Promise<LocalVideoFolder[]> => ipcRenderer.invoke('local:playlist-list'),
  localPlaylistAddFolder: (): Promise<LocalVideoFolder | null> => ipcRenderer.invoke('local:playlist-add-folder'),
  localPlaylistRemoveFolder: (folderPath: string): Promise<void> =>
    ipcRenderer.invoke('local:playlist-remove-folder', folderPath),
  localPlaylistOpenVideo: (filePath: string): Promise<LocalVideoFile> =>
    ipcRenderer.invoke('local:playlist-open-video', filePath),
  localPickSubtitle: (): Promise<LocalSubtitleFile | null> => ipcRenderer.invoke('local:pick-subtitle'),
  localSearchSubtitles: (video: LocalVideoFile): Promise<OnlineSubtitleCandidate[]> =>
    ipcRenderer.invoke('local:search-subtitles', video),
  localDownloadSubtitle: (fileId: number, videoPath: string): Promise<DownloadedSubtitle> =>
    ipcRenderer.invoke('local:download-subtitle', fileId, videoPath),
  syncStart: (): Promise<{ ip: string; port: number; token: string } | null> =>
    ipcRenderer.invoke('sync:start'),
  syncStop: () => ipcRenderer.invoke('sync:stop'),
  /** 作废旧配对码并生成新码：已配对的手机需重新扫码。同步服务运行中时返回新的连接信息 */
  syncRotateToken: (): Promise<{ ip: string; port: number; token: string } | null> =>
    ipcRenderer.invoke('sync:rotate-token'),
  curatedList: (): Promise<unknown[]> => ipcRenderer.invoke('curated:list'),
  curatedRefresh: (): Promise<unknown[]> => ipcRenderer.invoke('curated:refresh'),
  statsGet: (): Promise<Record<string, { reviewed: number; known: number }>> =>
    ipcRenderer.invoke('stats:get'),
  appVersion: () => ipcRenderer.invoke('app:version'),
  updateInstall: () => ipcRenderer.send('update:install'),
  onUpdateAvailable: (cb: () => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('update:available', listener)
    return () => {
      ipcRenderer.removeListener('update:available', listener)
    }
  },
  onUpdateDownloaded: (cb: () => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('update:downloaded', listener)
    return () => {
      ipcRenderer.removeListener('update:downloaded', listener)
    }
  },
  onUpdateProgress: (cb: (percent: number) => void) => {
    const listener = (_e: IpcRendererEvent, v: number): void => cb(v)
    ipcRenderer.on('update:progress', listener)
    return () => {
      ipcRenderer.removeListener('update:progress', listener)
    }
  },
  onUpdateError: (cb: (msg: string) => void) => {
    const listener = (_e: IpcRendererEvent, v: string): void => cb(v)
    ipcRenderer.on('update:error', listener)
    return () => {
      ipcRenderer.removeListener('update:error', listener)
    }
  },
  updateCheck: (): Promise<'available' | 'latest' | 'error'> =>
    ipcRenderer.invoke('update:check'),
  updateOpenReleases: () => ipcRenderer.send('update:open-releases'),
  openExternal: (url: string) => ipcRenderer.invoke('app:open-external', url),

  // 自定义标题栏的窗口控制
  windowMinimize: () => ipcRenderer.send('window:minimize'),
  windowToggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
  windowClose: () => ipcRenderer.send('window:close'),
  onWindowMaximizeChanged: (cb: (maximized: boolean) => void) => {
    const listener = (_e: IpcRendererEvent, v: boolean): void => cb(v)
    ipcRenderer.on('window:maximize-changed', listener)
    return () => {
      ipcRenderer.removeListener('window:maximize-changed', listener)
    }
  },

  getWebviewPreloadPath: () => ipcRenderer.invoke('webview:preload-path')
}

export type YTenSubApi = typeof api

contextBridge.exposeInMainWorld('api', api)
