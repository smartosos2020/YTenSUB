/**
 * 权益本地缓存与离线宽限（D5）。
 * 判定规则（宽限期、付费档必须有会话等）直接复用桌面端 src/shared/entitlement.ts，
 * 本文件只保留手机端新增：AsyncStorage 持久化。
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import type { CachedEntitlement } from '../../../src/shared/entitlement'

export {
  cacheEntitlement,
  effectiveCachedPlan,
  FREE_DAILY_QUOTA,
  isPaidPlan,
  sessionPlan
} from '../../../src/shared/entitlement'
export type { CachedEntitlement } from '../../../src/shared/entitlement'

/* ---------- 以下为手机端新增 ---------- */

const ENTITLEMENT_KEY = 'ytensub:entitlement-v1'

/** 读取本地权益缓存；无或数据损坏返回 null */
export async function loadEntitlementCache(): Promise<CachedEntitlement | null> {
  try {
    const raw = await AsyncStorage.getItem(ENTITLEMENT_KEY)
    if (!raw) return null
    const c = JSON.parse(raw) as CachedEntitlement
    return typeof c.plan === 'string' && typeof c.verifiedAt === 'number' ? c : null
  } catch {
    return null
  }
}

/** 保存/清除本地权益缓存（传 null = 登出清除） */
export async function saveEntitlementCache(c: CachedEntitlement | null): Promise<void> {
  try {
    if (c) await AsyncStorage.setItem(ENTITLEMENT_KEY, JSON.stringify(c))
    else await AsyncStorage.removeItem(ENTITLEMENT_KEY)
  } catch {
    /* 持久化失败不阻塞界面 */
  }
}
