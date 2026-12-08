import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useColorScheme } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { DEFAULT_ACCENT, palette, type Palette } from '../../../src/shared/design-tokens'
import { parseStoredMode, resolveDark, type ThemeMode } from './theme-mode'

export { parseStoredMode, resolveDark }
export type { ThemeMode }

/** 旧页面使用的色板键，值映射自共享规范 */
export interface ThemeColors {
  bg: string
  bar: string
  card: string
  activeCard: string
  text: string
  subtext: string
  accent: string
  border: string
}

function toColors(p: Palette): ThemeColors {
  return {
    bg: p.bg,
    bar: p.panel,
    card: p.elev,
    activeCard: p.accentSoft,
    text: p.fg,
    subtext: p.fg2,
    accent: p.accent,
    border: p.line
  }
}

interface ThemeCtx {
  dark: boolean
  mode: ThemeMode
  setMode: (m: ThemeMode) => void
  colors: ThemeColors
  p: Palette
}

const THEME_KEY = 'ytensub:theme'

// 手机暂无强调色设置，固定蓝色
const NIGHT_P = palette('night', DEFAULT_ACCENT, 'mobile')
const DAY_P = palette('day', DEFAULT_ACCENT, 'mobile')

const Ctx = createContext<ThemeCtx>({
  dark: true,
  mode: 'system',
  setMode: () => {},
  colors: toColors(NIGHT_P),
  p: NIGHT_P
})

/** 主题 Provider：默认跟随系统，选择持久化到 AsyncStorage（system | dark | light） */
export function ThemeProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const system = useColorScheme()
  // 读取存储前按"跟随系统"渲染，避免先闪一下夜间
  const [mode, setModeState] = useState<ThemeMode>('system')

  useEffect(() => {
    void AsyncStorage.getItem(THEME_KEY)
      .then((v) => setModeState(parseStoredMode(v)))
      .catch(() => {})
  }, [])

  const setMode = useCallback((m: ThemeMode): void => {
    setModeState(m)
    void AsyncStorage.setItem(THEME_KEY, m).catch(() => {})
  }, [])

  const dark = resolveDark(mode, system === 'dark' || system === 'light' ? system : null)
  const value = useMemo<ThemeCtx>(() => {
    const p = dark ? NIGHT_P : DAY_P
    return { dark, mode, setMode, colors: toColors(p), p }
  }, [dark, mode, setMode])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useTheme(): ThemeCtx {
  return useContext(Ctx)
}
