/** 主题模式的纯函数（不依赖 react-native，便于在 node 下测试） */
export type ThemeMode = 'system' | 'dark' | 'light'

/** 读取存储值：'dark' | 'light' 原样返回，其余（含 null）一律跟随系统 */
export function parseStoredMode(v: string | null): ThemeMode {
  return v === 'dark' || v === 'light' ? v : 'system'
}

/** 解析实际明暗：跟随系统时，系统值未知（null / undefined）按夜间 */
export function resolveDark(mode: ThemeMode, system: 'dark' | 'light' | null | undefined): boolean {
  if (mode === 'system') return system !== 'light'
  return mode === 'dark'
}

/** 启动时读取存储的主题；读取失败按跟随系统 */
export async function loadStoredMode(read: () => Promise<string | null>): Promise<ThemeMode> {
  try {
    return parseStoredMode(await read())
  } catch {
    return 'system'
  }
}

/** 传给 Appearance.setColorScheme 的值：跟随系统用 'unspecified'（RN 0.86 不接受 null） */
export function nativeScheme(mode: ThemeMode): 'dark' | 'light' | 'unspecified' {
  return mode === 'system' ? 'unspecified' : mode
}
