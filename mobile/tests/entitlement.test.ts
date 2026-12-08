import AsyncStorage from '@react-native-async-storage/async-storage'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  cacheEntitlement,
  effectiveCachedPlan,
  loadEntitlementCache,
  saveEntitlementCache
} from '../src/lib/entitlement'
import { __resetAsyncStorage } from './mocks/async-storage'

// 宽限/档位规则在根仓库 tests/entitlement.test.ts 测（共享 src/shared/entitlement.ts）；
// 这里只测手机端的 AsyncStorage 持久化（内存 mock，见 vitest.config.ts alias）。

const NOW = 1_790_000_000_000

function cache(plan: 'free' | 'pro' | 'pro_plus', verifiedAt: number, graceDays = 7) {
  return cacheEntitlement({ plan, expiresAt: null, graceDays }, verifiedAt)
}

describe('loadEntitlementCache / saveEntitlementCache（内存 mock AsyncStorage）', () => {
  beforeEach(() => __resetAsyncStorage())

  it('保存后可读回；传 null 清除', async () => {
    const c = cache('pro', NOW)
    await saveEntitlementCache(c)
    expect(await loadEntitlementCache()).toEqual(c)
    await saveEntitlementCache(null)
    expect(await loadEntitlementCache()).toBeNull()
  })

  it('无缓存 / 坏 JSON / 缺字段 → null', async () => {
    expect(await loadEntitlementCache()).toBeNull()
    await AsyncStorage.setItem('ytensub:entitlement-v1', 'not json')
    expect(await loadEntitlementCache()).toBeNull()
    await AsyncStorage.setItem('ytensub:entitlement-v1', JSON.stringify({ plan: 1 }))
    expect(await loadEntitlementCache()).toBeNull()
  })

  it('读回的缓存可直接参与宽限判定', async () => {
    await saveEntitlementCache(cache('pro_plus', NOW - 8 * 86_400_000))
    expect(effectiveCachedPlan(await loadEntitlementCache(), NOW)).toBe('free')
  })
})
