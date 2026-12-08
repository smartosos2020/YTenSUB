import { useSyncExternalStore } from 'react'

/**
 * 浏览页与标题栏之间的桥。
 * 浏览页常驻挂载，地址栏和浏览页专属开关在标题栏：浏览页发布状态、注册操作，标题栏订阅状态、调用操作。
 */

/** 标题栏需要的浏览页状态 */
export interface BrowseBarState {
  url: string
  title: string
  hasVideo: boolean
  isFav: boolean
  sideCollapsed: boolean
}

/** 标题栏可调用的浏览页操作 */
export interface BrowseBarActions {
  back(): void
  forward(): void
  reload(): void
  /** 网址直接打开，其余按关键词搜索（toUrl + loadInWebview，webview 未就绪时排队） */
  open(input: string): void
  removeFav(): Promise<void>
  addToFolder(folderId: string | null): Promise<void>
  toggleSide(): void
}

const EMPTY: BrowseBarState = { url: '', title: '', hasVideo: false, isFav: false, sideCollapsed: false }

let state: BrowseBarState = EMPTY
let actions: BrowseBarActions | null = null
const listeners = new Set<() => void>()

function sameState(a: BrowseBarState, b: BrowseBarState): boolean {
  return (
    a.url === b.url &&
    a.title === b.title &&
    a.hasVideo === b.hasVideo &&
    a.isFav === b.isFav &&
    a.sideCollapsed === b.sideCollapsed
  )
}

/** 发布浏览页状态；内容没变时不通知订阅者 */
export function publishBrowseBar(s: BrowseBarState): void {
  if (sameState(state, s)) return
  state = { ...s }
  for (const listener of listeners) listener()
}

/** 注册浏览页操作；浏览页卸载时传 null */
export function registerBrowseActions(a: BrowseBarActions | null): void {
  actions = a
}

/** 当前注册的浏览页操作（浏览页未挂载时为 null） */
export function browseActions(): BrowseBarActions | null {
  return actions
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): BrowseBarState {
  return state
}

/** 订阅浏览页状态 */
export function useBrowseBar(): BrowseBarState {
  return useSyncExternalStore(subscribe, getSnapshot)
}
