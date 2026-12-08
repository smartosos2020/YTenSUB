import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { applyTheme, readThemeCache } from './theme'
import { loadLemmatizer } from './lemma'
// 样式总入口：Tailwind、Inter、基础样式
import './styles/index.css'

// 上次应用的主题（没有则跟随系统 + 蓝色）：首帧前就写好，避免启动时明暗/强调色跳变
const initialTheme = readThemeCache() ?? { theme: 'system' as const, accent: 'blue' }

// 首帧前先写好主题变量，--yt-* 颜色第一帧就有值；
// App 读到用户设置后再按实际选择重新应用（并跟随系统明暗变化）
applyTheme(initialTheme.theme, initialTheme.accent)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)

// 词形库（约 3MB）单独成块：首屏渲染排队后立即后台加载，就绪后字幕高亮自动按词元重算
void loadLemmatizer().catch(() => {})
