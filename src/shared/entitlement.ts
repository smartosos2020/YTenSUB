/**
 * 权益本地缓存与离线宽限（D5）：
 * 在线时以服务端 /me/entitlement 为准；网络失败时，verifiedAt 距现在不超过
 * graceDays 天就信任缓存档位，超过则回落 free（fail closed）。
 * 桌面端与手机端共用的唯一实现（纯函数）；缓存的持久化各端自管
 * （桌面主进程 store / 手机 mobile/src/lib/entitlement.ts 的 AsyncStorage）。
 */
import type { Entitlement, Plan } from './auth-api'

export interface CachedEntitlement extends Entitlement {
  /** 最近一次成功向服务端求证的时间（ms） */
  verifiedAt: number
}

/** 免费用户每天可看的精选部数（按 rankCurated 排序取前 N） */
export const FREE_DAILY_QUOTA = 3

export function cacheEntitlement(e: Entitlement, now: number): CachedEntitlement {
  return { ...e, verifiedAt: now }
}

/** 当前可用档位：无缓存/超宽限期 → free */
export function effectiveCachedPlan(cache: CachedEntitlement | null, now: number): Plan {
  if (!cache || cache.plan === 'free') return 'free'
  if (now - cache.verifiedAt > cache.graceDays * 86_400_000) return 'free'
  return cache.plan
}

export function isPaidPlan(plan: Plan): boolean {
  return plan !== 'free'
}

/**
 * 付费档必须有登录会话：没有会话时（登出后、会话丢失/读取失败），
 * 宽限期内的旧缓存也一律按 free，防止换号或丢会话后继承上一个账号的付费档。
 */
export function sessionPlan(hasSession: boolean, cache: CachedEntitlement | null, now: number): Plan {
  return hasSession ? effectiveCachedPlan(cache, now) : 'free'
}
