/**
 * 敏感凭据（账号 token、局域网配对 token）存 expo-secure-store（Android Keystore 加密）。
 *  - 首次读取时把旧 AsyncStorage 明文值迁移过去并删除明文副本；
 *  - 原生模块不存在（未重新打包的旧 dev client）或 Keystore 异常时回退 AsyncStorage，不崩溃。
 * SecureStore 键只允许 [A-Za-z0-9._-]，所以与旧 AsyncStorage 键分开命名。
 */
import AsyncStorage from '@react-native-async-storage/async-storage'

interface SecureBackend {
  getItemAsync(key: string): Promise<string | null>
  setItemAsync(key: string, value: string): Promise<void>
  deleteItemAsync(key: string): Promise<void>
}

let backend: SecureBackend | null | undefined

function loadBackend(): SecureBackend | null {
  if (backend !== undefined) return backend
  try {
    // 延迟 require：旧 dev client 没有 ExpoSecureStore 原生模块时，模块顶层 requireNativeModule 会抛错
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-secure-store') as SecureBackend
    backend = typeof mod?.getItemAsync === 'function' ? mod : null
  } catch {
    backend = null
  }
  return backend
}

/** 测试注入：传 null 模拟原生模块不可用 */
export function __setSecureBackendForTests(b: SecureBackend | null | undefined): void {
  backend = b
}

export interface SecretSlot {
  /** SecureStore 键（仅字母数字 . - _） */
  secureKey: string
  /** 旧版 AsyncStorage 明文键（迁移来源 / 回退存储） */
  legacyKey: string
}

/** 读取凭据：优先 SecureStore；顺带迁移旧明文值 */
export async function secretGet(slot: SecretSlot): Promise<string | null> {
  const ss = loadBackend()
  if (ss) {
    try {
      const v = await ss.getItemAsync(slot.secureKey)
      if (v !== null) return v
      const legacy = await AsyncStorage.getItem(slot.legacyKey)
      if (legacy === null) return null
      await ss.setItemAsync(slot.secureKey, legacy)
      await AsyncStorage.removeItem(slot.legacyKey)
      return legacy
    } catch {
      /* Keystore 异常：回退明文存储继续可用 */
    }
  }
  return AsyncStorage.getItem(slot.legacyKey)
}

/** 写入/清除凭据（null = 清除）；成功写入 SecureStore 后总会删掉明文副本 */
export async function secretSet(slot: SecretSlot, value: string | null): Promise<void> {
  const ss = loadBackend()
  if (ss) {
    try {
      if (value === null) await ss.deleteItemAsync(slot.secureKey)
      else await ss.setItemAsync(slot.secureKey, value)
      await AsyncStorage.removeItem(slot.legacyKey)
      return
    } catch {
      // 回退 AsyncStorage；顺手删掉 SecureStore 里可能残留的旧值，避免它遮住新的明文值
      await ss.deleteItemAsync(slot.secureKey).catch(() => {})
    }
  }
  if (value === null) await AsyncStorage.removeItem(slot.legacyKey)
  else await AsyncStorage.setItem(slot.legacyKey, value)
}

export const SESSION_SLOT: SecretSlot = { secureKey: 'ytensub.auth-v1', legacyKey: 'ytensub:auth-v1' }
export const SYNC_TOKEN_SLOT: SecretSlot = { secureKey: 'ytensub.sync-token', legacyKey: 'ytensub:sync-token' }
