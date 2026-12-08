/**
 * 账号/权益 API 客户端。
 * 契约部分直接复用桌面端 src/shared/auth-api.ts（metro watchFolders 已包含 src/shared），
 * 本文件只保留手机端新增：会话持久化（SecureStore）、偏好缓存、启动预热与会话代号防串写。
 * 权益本地缓存与离线宽限判定在 entitlement.ts。
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  AuthSession,
  CuratedPrefs,
  Entitlement,
  fetchEntitlement,
  getPrefs,
  logout
} from '../../../src/shared/auth-api'
import { cacheEntitlement, saveEntitlementCache } from './entitlement'
import { secretGet, secretSet, SESSION_SLOT } from './secure-store'

export {
  AUTH_API_URL,
  fetchAnnounce,
  fetchEntitlement,
  fetchFilterSensitive,
  fetchProCues,
  getPrefs,
  login,
  logout,
  putPrefs,
  redeemCard,
  requestCode,
  submitChannel
} from '../../../src/shared/auth-api'
export type { AuthSession, CuratedPrefs, Entitlement, Plan } from '../../../src/shared/auth-api'

/* ---------- 以下为手机端新增 ---------- */

/** 读取本地会话；无或数据损坏返回 null */
export async function loadSession(): Promise<AuthSession | null> {
  try {
    const raw = await secretGet(SESSION_SLOT)
    if (!raw) return null
    const s = JSON.parse(raw) as AuthSession
    return s && typeof s.email === 'string' && typeof s.token === 'string' ? s : null
  } catch {
    return null
  }
}

/** 保存/清除本地会话（传 null = 登出清除） */
export async function saveSession(s: AuthSession | null): Promise<void> {
  try {
    await secretSet(SESSION_SLOT, s ? JSON.stringify(s) : null)
  } catch {
    /* 持久化失败不阻塞界面 */
  }
}

/** 内存缓存：启动预热 + 账号页/精选页共用，避免反复读存储/网络 */
export const authCache: { session: AuthSession | null; entitlement: Entitlement | null } = {
  session: null,
  entitlement: null
}

/**
 * 会话代号：每次登录/登出 +1。异步请求发起时记下代号，响应回来时代号变了（期间登出或换号）
 * 就丢弃结果，防止登出后迟到的权益/偏好响应把付费档写回本地。
 */
let sessionGen = 0
let sessionLoaded = false

export function sessionGeneration(): number {
  return sessionGen
}

export function isSessionGeneration(gen: number): boolean {
  return gen === sessionGen
}

/** 当前会话：已知则直接用内存值（登出后立即为 null，不会读到尚未清除的旧存储） */
export async function getSession(): Promise<AuthSession | null> {
  if (sessionLoaded) return authCache.session
  const gen = sessionGen
  const s = await loadSession()
  if (gen === sessionGen && !sessionLoaded) {
    authCache.session = s
    sessionLoaded = true
  }
  return authCache.session
}

/** 登录成功：切换代号、写内存与本地（会话进 SecureStore） */
export async function signIn(session: AuthSession, entitlement: Entitlement): Promise<number> {
  sessionGen++
  sessionLoaded = true
  const gen = sessionGen
  authCache.session = session
  authCache.entitlement = entitlement
  await saveSession(session)
  await saveEntitlementCache(cacheEntitlement(entitlement, Date.now()))
  return gen
}

/**
 * 登出：先切代号并清内存（之后到达的响应全部作废），再尽力吊销服务端会话（不等待、失败忽略），
 * 最后清本地会话/权益/偏好缓存。
 */
export async function signOut(): Promise<void> {
  const known = authCache.session
  sessionGen++
  sessionLoaded = true
  authCache.session = null
  authCache.entitlement = null
  const token = known?.token ?? (await loadSession())?.token
  if (token) void logout(token).catch(() => {})
  await Promise.all([saveSession(null), saveEntitlementCache(null), savePrefsCache(null)])
}

/** 代号仍有效且已登录时写入权益（内存 + 本地缓存）；迟到的响应丢弃。返回是否已应用 */
export async function applyEntitlement(gen: number, e: Entitlement): Promise<boolean> {
  if (!isSessionGeneration(gen) || !authCache.session) return false
  authCache.entitlement = e
  await saveEntitlementCache(cacheEntitlement(e, Date.now()))
  if (!isSessionGeneration(gen)) {
    // 写入期间发生了登出：撤销这次写入
    await saveEntitlementCache(null)
    return false
  }
  return true
}

const PREFS_KEY = 'ytensub:prefs-v1'

/** 读取本地偏好缓存；无或数据损坏返回 null */
export async function loadPrefsCache(): Promise<CuratedPrefs | null> {
  try {
    const raw = await AsyncStorage.getItem(PREFS_KEY)
    if (!raw) return null
    const p = JSON.parse(raw) as CuratedPrefs
    return Array.isArray(p.curatedTags) && typeof p.updatedAt === 'number' ? p : null
  } catch {
    return null
  }
}

/** 保存/清除本地偏好缓存（传 null = 登出清除） */
export async function savePrefsCache(p: CuratedPrefs | null): Promise<void> {
  try {
    if (p) await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(p))
    else await AsyncStorage.removeItem(PREFS_KEY)
  } catch {
    /* 持久化失败不阻塞界面 */
  }
}

/**
 * 从服务器拉偏好并覆盖本地（服务器为准，MVP 简化策略；服务端未存过则不动本地）。失败静默。
 * gen：发起时的会话代号，期间登出则丢弃结果。
 */
export async function pullPrefs(token: string, gen: number = sessionGen): Promise<void> {
  try {
    const r = await getPrefs(token)
    if (!r.prefs || !isSessionGeneration(gen)) return
    await savePrefsCache(r.prefs)
    if (!isSessionGeneration(gen)) await savePrefsCache(null)
  } catch {
    /* 离线时沿用本地偏好 */
  }
}

/** App 启动调用一次：读本地会话，有会话则后台拉权益（成功写缓存）+ 拉偏好；失败静默 */
export async function primeAuth(): Promise<void> {
  const session = await getSession()
  if (!session) return
  const gen = sessionGen
  try {
    const r = await fetchEntitlement(session.token)
    await applyEntitlement(gen, r.entitlement)
  } catch {
    /* 网络不可用时按本地缓存 + 宽限期判定档位（entitlement.ts） */
  }
  await pullPrefs(session.token, gen)
}

/** 测试用：重置会话代号与内存缓存 */
export function __resetAuthForTests(): void {
  sessionGen = 0
  sessionLoaded = false
  authCache.session = null
  authCache.entitlement = null
}
