import React, { useEffect, useState, type JSX } from 'react'
import ReactDOM from 'react-dom/client'
import { createTheme, MantineProvider } from '@mantine/core'
import App from './App'
import { api, SETTINGS_CHANGED_EVENT } from './api'
import { applyTheme, readThemeCache, resolveTheme } from './theme'
import { loadLemmatizer } from './lemma'
// 样式总入口：Tailwind、Inter、Mantine（mantine 层）、旧样式表（legacy 层）
import './styles/index.css'

// Mantine 主题：主色用应用 accent 绿（夜间荧光绿），字体跟随界面等宽
const mantineTheme = createTheme({
  primaryColor: 'ytGreen',
  colors: {
    ytGreen: [
      '#e6fff5',
      '#d0fdea',
      '#a9fbd6',
      '#7ff9c1',
      '#5df7ad',
      '#00ff9f',
      '#00e68f',
      '#00cc7e',
      '#00b36d',
      '#00995e'
    ]
  },
  fontFamily:
    "'Cascadia Code', 'JetBrains Mono', Consolas, 'Courier New', 'Microsoft YaHei', monospace",
  defaultRadius: 'md'
})

// 上次应用的主题（没有则跟随系统 + 蓝色）：首帧前就写好，避免启动时明暗/强调色跳变
const initialTheme = readThemeCache() ?? { theme: 'system' as const, accent: 'blue' }

/** 应用主题（夜/日/跟随系统）同步到 Mantine 的 colorScheme */
function Root(): JSX.Element {
  const [scheme, setScheme] = useState<'dark' | 'light'>(() =>
    resolveTheme(initialTheme.theme) === 'night' ? 'dark' : 'light'
  )
  useEffect(() => {
    const sync = (): void => {
      // 应用 night/day → Mantine dark/light
      void api.settingsGet().then((s) =>
        setScheme(resolveTheme(s.theme) === 'night' ? 'dark' : 'light')
      )
    }
    sync()
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', sync)
    window.addEventListener(SETTINGS_CHANGED_EVENT, sync)
    return () => {
      mq.removeEventListener('change', sync)
      window.removeEventListener(SETTINGS_CHANGED_EVENT, sync)
    }
  }, [])
  return (
    <MantineProvider theme={mantineTheme} forceColorScheme={scheme}>
      <App />
    </MantineProvider>
  )
}

// 首帧前先写好主题变量，新外壳的 --yt-* 颜色第一帧就有值；
// App 读到用户设置后再按实际选择重新应用
applyTheme(initialTheme.theme, initialTheme.accent)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
)

// 词形库（约 3MB）单独成块：首屏渲染排队后立即后台加载，就绪后字幕高亮自动按词元重算
void loadLemmatizer().catch(() => {})
