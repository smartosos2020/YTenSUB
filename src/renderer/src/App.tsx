import { Suspense, lazy, useEffect, useRef, useState, type CSSProperties, type JSX } from 'react'
import { Loader2 } from 'lucide-react'
import { Toaster } from 'sonner'
import { HashRouter, Route, Routes, useLocation } from 'react-router-dom'
import { api, SETTINGS_CHANGED_EVENT } from './api'
import { applyTheme } from './theme'
import { pullPrefsToSettings, syncEntitlementCache } from './lib/account-sync'
import { usePersistentState } from './hooks/usePersistentState'
import BrowsePage from './pages/BrowsePage'
import TitleBar from './components/TitleBar'
import NavRail from './components/NavRail'
import { TooltipProvider } from './components/ui/tooltip'
import { useDueCount } from './hooks/useDueCount'

// 浏览页常驻且是首屏，静态打包；其余页面按路由拆包，首次进入时才加载
const FavoritesPage = lazy(() => import('./pages/FavoritesPage'))
const CuratedPage = lazy(() => import('./pages/CuratedPage'))
const VocabularyPage = lazy(() => import('./pages/VocabularyPage'))
const ReviewPage = lazy(() => import('./pages/ReviewPage'))
const ShadowingPage = lazy(() => import('./pages/ShadowingPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
const ProfilePage = lazy(() => import('./pages/ProfilePage'))
const LocalPage = lazy(() => import('./pages/LocalPage'))
const ResourcesPage = lazy(() => import('./pages/ResourcesPage'))

/** 页面块加载中：居中转圈（不出现裸的"加载中…"文字） */
// Toast 配色跟随应用主题：sonner 默认浅色，改读设计变量后夜间/白天自动切换
const TOASTER_COLORS = {
  '--normal-bg': 'var(--yt-elev)',
  '--normal-text': 'var(--yt-fg)',
  '--normal-border': 'var(--yt-line-2)'
} as CSSProperties

const PAGE_FALLBACK = (
  <div className="ui-v2 flex min-h-0 flex-1 items-center justify-center bg-app text-fg-3">
    <Loader2 className="size-5 animate-spin" aria-label="加载中" />
  </div>
)

/**
 * Browse 页常驻挂载；本地页首次访问后保留播放器，离开时仅暂停。
 * 打开视频走"打开命令"（location.state 带 nonce，见 lib/open-video），
 * BrowsePage 自己 loadURL，不再靠 key 重挂载（重挂载会丢 webview 历史，且同一视频再次打开无效）。
 * 懒加载页面各自包一层 Suspense：加载中只影响该页，不会把常驻的浏览页/本地播放器换成 fallback。
 */
function MainArea(): JSX.Element {
  const location = useLocation()
  const onBrowse = location.pathname === '/' || location.pathname === '/browse'
  const onCurated = location.pathname === '/curated'
  const onLocal = location.pathname === '/local'
  const onResources = location.pathname === '/resources'
  const [hasVisitedResources, setHasVisitedResources] = useState(onResources)
  useEffect(() => { if (onResources) setHasVisitedResources(true) }, [onResources])
  const [hasVisitedCurated, setHasVisitedCurated] = useState(onCurated)
  const [hasVisitedLocal, setHasVisitedLocal] = useState(onLocal)
  useEffect(() => {
    if (onCurated) setHasVisitedCurated(true)
  }, [onCurated])
  useEffect(() => {
    if (onLocal) setHasVisitedLocal(true)
  }, [onLocal])
  return (
    <main className="app-content flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-tl-[8px] border-t border-line bg-app">
      <div className="browse-holder min-h-0 flex-1 flex-col" style={{ display: onBrowse ? 'flex' : 'none' }}>
        <BrowsePage isActive={onBrowse} />
      </div>
      {(hasVisitedCurated || onCurated) && (
        <div className="curated-holder min-h-0 flex-1" style={{ display: onCurated ? 'flex' : 'none' }}>
          <Suspense fallback={PAGE_FALLBACK}>
            <CuratedPage isActive={onCurated} />
          </Suspense>
        </div>
      )}
      {(hasVisitedLocal || onLocal) && (
        <div className="local-holder min-h-0 flex-1" style={{ display: onLocal ? 'flex' : 'none' }}>
          <Suspense fallback={PAGE_FALLBACK}>
            <LocalPage isActive={onLocal} openRequest={location.state ?? undefined} />
          </Suspense>
        </div>
      )}
      {(hasVisitedResources || onResources) && (
        <div className="resources-holder min-h-0 min-w-0 flex-1" style={{ display: onResources ? 'flex' : 'none' }}>
          <Suspense fallback={PAGE_FALLBACK}>
            <ResourcesPage isActive={onResources} />
          </Suspense>
        </div>
      )}
      {!onBrowse && !onCurated && !onLocal && !onResources && (
        <Suspense fallback={PAGE_FALLBACK}>
          <Routes>
            <Route path="/favorites" element={<FavoritesPage />} />
            <Route path="/vocabulary" element={<VocabularyPage />} />
            <Route path="/review" element={<ReviewPage />} />
            <Route path="/shadowing" element={<ShadowingPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Routes>
        </Suspense>
      )}
    </main>
  )
}

export default function App(): JSX.Element {
  const [collapsed, setCollapsed] = usePersistentState<boolean>('ytensub:nav-collapsed', false)
  const sidebarResizeTimerRef = useRef<number | null>(null)
  // 字幕浮层总开关（标题栏，默认开）
  const [showCaptions, setShowCaptions] = useState(true)
  // 更新状态（electron-updater 事件）：下载中显示百分比，就绪/失败可点击
  const [updateState, setUpdateState] = useState<
    'none' | 'downloading' | 'downloaded' | 'error'
  >('none')
  const [updatePct, setUpdatePct] = useState(0)
  const [appVersion, setAppVersion] = useState('')
  const [checkHint, setCheckHint] = useState('')
  const checkHintRef = useRef('')
  const checkTimerRef = useRef<number | null>(null)
  const dueCount = useDueCount()

  const toggleSidebar = (): void => {
    const browseBody = document.querySelector<HTMLElement>('.browse-body')
    if (browseBody) {
      browseBody.style.setProperty('--browse-body-width', `${browseBody.getBoundingClientRect().width}px`)
      browseBody.classList.add('sidebar-resizing')
      if (sidebarResizeTimerRef.current !== null) window.clearTimeout(sidebarResizeTimerRef.current)
      sidebarResizeTimerRef.current = window.setTimeout(() => {
        browseBody.classList.remove('sidebar-resizing')
        browseBody.style.removeProperty('--browse-body-width')
        sidebarResizeTimerRef.current = null
      }, 260)
    }
    setCollapsed(!collapsed)
  }

  /** 点版本号手动检查更新：瞬时反馈 3 秒后自动消隐 */
  const manualCheck = async (): Promise<void> => {
    if (checkHintRef.current === '检查中…') return
    const show = (text: string): void => {
      checkHintRef.current = text
      setCheckHint(text)
    }
    show('检查中…')
    let r: string
    try {
      r = await api.updateCheck()
    } catch {
      r = 'failed'
    }
    // 'available' 由 onUpdateAvailable 事件接管；'latest' 时清掉失败态
    if (r === 'latest') setUpdateState((s) => (s === 'error' ? 'none' : s))
    show(r === 'available' ? '发现新版本' : r === 'latest' ? '已是最新' : '检查失败')
    if (checkTimerRef.current) window.clearTimeout(checkTimerRef.current)
    checkTimerRef.current = window.setTimeout(() => show(''), 3000)
  }

  const finishSidebarResize = (event: React.TransitionEvent<HTMLElement>): void => {
    if (event.target !== event.currentTarget || event.propertyName !== 'width') return
    const browseBody = document.querySelector<HTMLElement>('.browse-body.sidebar-resizing')
    if (!browseBody) return
    browseBody.classList.remove('sidebar-resizing')
    browseBody.style.removeProperty('--browse-body-width')
    if (sidebarResizeTimerRef.current !== null) {
      window.clearTimeout(sidebarResizeTimerRef.current)
      sidebarResizeTimerRef.current = null
    }
  }

  useEffect(() => {
    const syncTheme = (): void =>
      void api.settingsGet().then((s) => {
        applyTheme(s.theme, s.accentColor)
        setShowCaptions(s.showCaptions ?? true)
      })
    syncTheme()
    // 跟随系统模式下，系统明暗变化时重新解析
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', syncTheme)
    window.addEventListener(SETTINGS_CHANGED_EVENT, syncTheme)
    return () => {
      mq.removeEventListener('change', syncTheme)
      window.removeEventListener(SETTINGS_CHANGED_EVENT, syncTheme)
    }
  }, [])

  useEffect(() => {
    void api.appVersion().then((v) => setAppVersion(String(v)))
    const offAvailable = api.onUpdateAvailable(() => {
      setUpdateState('downloading')
      setUpdatePct(0)
    })
    const offProgress = api.onUpdateProgress((p) => setUpdatePct(p))
    const offDownloaded = api.onUpdateDownloaded(() => setUpdateState('downloaded'))
    const offError = api.onUpdateError(() =>
      // 没有更新在进行时（离线启动、定时复查失败）的错误不是用户关心的：忽略
      setUpdateState((s) => (s === 'downloading' || s === 'downloaded' ? 'error' : s))
    )
    return () => {
      offAvailable()
      offProgress()
      offDownloaded()
      offError()
    }
  }, [])

  // 启动时账号同步（有 session 才跑）：在线拉权益落缓存，失败静默（离线靠 graceDays 宽限）；
  // 再把远端偏好（服务器为准）回写本地设置
  useEffect(() => {
    void (async () => {
      const auth = await api.authGet()
      if (!auth) return
      await syncEntitlementCache(auth.token)
      await pullPrefsToSettings(auth.token)
    })()
  }, [])

  return (
    <HashRouter>
      {/* 全应用共用一个 Tooltip 计时器：在相邻按钮间移动时提示无需再等待 */}
      <TooltipProvider delayDuration={300}>
        <div className="flex h-screen flex-col bg-app text-fg">
          <TitleBar
            showCaptions={showCaptions}
            onToggleCaptions={() => void api.settingsSet({ showCaptions: !showCaptions })}
            navCollapsed={collapsed}
            onToggleNav={toggleSidebar}
          />
          <div className="flex min-h-0 flex-1 bg-app">
            <NavRail
              dueCount={dueCount}
              collapsed={collapsed}
              onTransitionEnd={finishSidebarResize}
              version={appVersion}
              hint={checkHint}
              update={{
                state: updateState,
                pct: updatePct,
                onClick: () => {
                  if (updateState === 'downloaded') api.updateInstall()
                  else void manualCheck()
                }
              }}
            />
            <MainArea />
          </div>
        </div>
        <div className="ui-v2">
          <Toaster position="bottom-center" style={TOASTER_COLORS} />
        </div>
      </TooltipProvider>
    </HashRouter>
  )
}
