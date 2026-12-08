import AsyncStorage from '@react-native-async-storage/async-storage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __setSecureBackendForTests, secretGet, secretSet, SESSION_SLOT, SYNC_TOKEN_SLOT } from '../src/lib/secure-store'
import {
  __resetAuthForTests,
  applyEntitlement,
  authCache,
  getSession,
  loadPrefsCache,
  loadSession,
  pullPrefs,
  savePrefsCache,
  sessionGeneration,
  signIn,
  signOut,
  type CuratedPrefs,
  type Entitlement
} from '../src/lib/auth'
import { loadEntitlementCache, sessionPlan, cacheEntitlement } from '../src/lib/entitlement'
import { __resetAsyncStorage } from './mocks/async-storage'

function memorySecureStore() {
  const map = new Map<string, string>()
  return {
    map,
    getItemAsync: vi.fn(async (k: string) => map.get(k) ?? null),
    setItemAsync: vi.fn(async (k: string, v: string) => {
      map.set(k, v)
    }),
    deleteItemAsync: vi.fn(async (k: string) => {
      map.delete(k)
    })
  }
}

const ent: Entitlement = { plan: 'pro', expiresAt: Date.now() + 86_400_000, graceDays: 7 }
const originalFetch = globalThis.fetch

beforeEach(() => {
  __resetAsyncStorage()
  __resetAuthForTests()
})

afterEach(() => {
  __setSecureBackendForTests(undefined)
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

describe('凭据存储（SecureStore + 迁移 + 回退）', () => {
  it('首次读取把明文 token 迁入 SecureStore 并删除明文', async () => {
    const ss = memorySecureStore()
    __setSecureBackendForTests(ss)
    await AsyncStorage.setItem('ytensub:sync-token', 'pair-token')
    expect(await secretGet(SYNC_TOKEN_SLOT)).toBe('pair-token')
    expect(ss.map.get('ytensub.sync-token')).toBe('pair-token')
    expect(await AsyncStorage.getItem('ytensub:sync-token')).toBeNull()
    expect(await secretGet(SYNC_TOKEN_SLOT)).toBe('pair-token')
  })

  it('原生模块不可用时回退 AsyncStorage，不崩溃', async () => {
    __setSecureBackendForTests(null)
    await secretSet(SESSION_SLOT, 'v')
    expect(await AsyncStorage.getItem('ytensub:auth-v1')).toBe('v')
    expect(await secretGet(SESSION_SLOT)).toBe('v')
    await secretSet(SESSION_SLOT, null)
    expect(await secretGet(SESSION_SLOT)).toBeNull()
  })

  it('Keystore 异常时写入回退明文，并清掉可能遮住新值的旧密文', async () => {
    const ss = memorySecureStore()
    ss.map.set('ytensub.auth-v1', 'old')
    ss.setItemAsync.mockRejectedValueOnce(new Error('keystore'))
    __setSecureBackendForTests(ss)
    await secretSet(SESSION_SLOT, 'new')
    expect(ss.map.has('ytensub.auth-v1')).toBe(false)
    expect(await secretGet(SESSION_SLOT)).toBe('new')
  })

  it('会话保存进 SecureStore，不再写明文键', async () => {
    const ss = memorySecureStore()
    __setSecureBackendForTests(ss)
    await signIn({ email: 'a@b.c', token: 'tok' }, ent)
    expect(await AsyncStorage.getItem('ytensub:auth-v1')).toBeNull()
    expect(JSON.parse(ss.map.get('ytensub.auth-v1')!)).toEqual({ email: 'a@b.c', token: 'tok' })
    expect(await loadSession()).toEqual({ email: 'a@b.c', token: 'tok' })
  })
})

describe('登出与迟到响应', () => {
  it('登出尽力调用服务端 logout（不等待），本地立即清空', async () => {
    __setSecureBackendForTests(null)
    let release: () => void = () => {}
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method} ${url} ${(init?.headers as Record<string, string>)?.Authorization}`)
      await new Promise<void>((r) => {
        release = r
      })
      return new Response('{}', { status: 500 })
    }) as unknown as typeof fetch

    await signIn({ email: 'a@b.c', token: 'tok' }, ent)
    await savePrefsCache({ curatedLevel: 'B1', curatedTags: [], updatedAt: 1 })
    await signOut() // 网络请求挂起也不阻塞本地登出
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatch(/^POST .*\/auth\/logout Bearer tok$/)
    expect(authCache.session).toBeNull()
    expect(await getSession()).toBeNull()
    expect(await loadSession()).toBeNull()
    expect(await loadEntitlementCache()).toBeNull()
    expect(await loadPrefsCache()).toBeNull()
    release()
  })

  it('登出后才到达的权益/偏好响应被丢弃，付费档不会写回', async () => {
    __setSecureBackendForTests(null)
    await signIn({ email: 'a@b.c', token: 'tok' }, ent)
    const gen = sessionGeneration()
    await signOut()
    expect(await applyEntitlement(gen, { ...ent, plan: 'pro_plus' })).toBe(false)
    expect(await loadEntitlementCache()).toBeNull()

    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ prefs: { curatedLevel: 'C1', curatedTags: [], updatedAt: 9 } }), { status: 200 })
    ) as unknown as typeof fetch
    await pullPrefs('tok', gen)
    expect(await loadPrefsCache()).toBeNull()
  })

  it('付费档必须有会话：宽限期内的缓存在登出后按 free', () => {
    const cache = cacheEntitlement(ent, Date.now())
    expect(sessionPlan(true, cache, Date.now())).toBe('pro')
    expect(sessionPlan(false, cache, Date.now())).toBe('free')
  })
})

describe('读回数据校验', () => {
  it('会话：无数据 / 坏 JSON / 缺字段 → null', async () => {
    expect(await loadSession()).toBeNull()
    await AsyncStorage.setItem('ytensub:auth-v1', 'not json')
    expect(await loadSession()).toBeNull()
    await AsyncStorage.setItem('ytensub:auth-v1', JSON.stringify({ email: 1, token: 't' }))
    expect(await loadSession()).toBeNull()
  })

  it('偏好缓存：保存后可读回；形状不符 → null', async () => {
    expect(await loadPrefsCache()).toBeNull()
    const p: CuratedPrefs = { curatedLevel: 'B1', curatedTags: ['科技'], updatedAt: 1 }
    await savePrefsCache(p)
    expect(await loadPrefsCache()).toEqual(p)
    await AsyncStorage.setItem('ytensub:prefs-v1', JSON.stringify({ curatedTags: 'not-array', updatedAt: 1 }))
    expect(await loadPrefsCache()).toBeNull()
  })
})
