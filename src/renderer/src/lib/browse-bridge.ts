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
}

const EMPTY: BrowseBarState = { url: '', title: '', hasVideo: false, isFav: false }

let state: BrowseBarState = EMPTY
let actions: BrowseBarActions | null = null
const listeners = new Set<() => void>()

function sameState(a: BrowseBarState, b: BrowseBarState): boolean {
  return (
    a.url === b.url &&
    a.title === b.title &&
    a.hasVideo === b.hasVideo &&
    a.isFav === b.isFav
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

/** 有右栏的页面 */
export type SidePage = 'browse' | 'local'

const sideState = new Map<SidePage, boolean>()
const sideToggles = new Map<SidePage, () => void>()
const sideListeners = new Set<() => void>()

/** 发布某页右栏是否收起；值没变时不通知订阅者 */
export function publishSide(page: SidePage, collapsed: boolean): void {
  if (sideState.get(page) === collapsed) return
  sideState.set(page, collapsed)
  for (const listener of sideListeners) listener()
}

/** 注册某页的右栏开关；页面卸载时传 null */
export function registerSideToggle(page: SidePage, toggle: (() => void) | null): void {
  if (toggle) sideToggles.set(page, toggle)
  else sideToggles.delete(page)
}

/** 切换某页右栏；该页没有注册开关时什么都不做 */
export function toggleSide(page: SidePage): void {
  sideToggles.get(page)?.()
}

function subscribeSide(listener: () => void): () => void {
  sideListeners.add(listener)
  return () => sideListeners.delete(listener)
}

/** 订阅某页右栏是否收起；page 为 null 或该页尚未发布时返回 null */
export function useSideCollapsed(page: SidePage | null): boolean | null {
  return useSyncExternalStore(subscribeSide, () => (page ? (sideState.get(page) ?? null) : null))
}
