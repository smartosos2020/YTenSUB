import { Fragment, Suspense, lazy, useEffect, useRef, useState, type JSX } from 'react'
import { HashRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { api, SETTINGS_CHANGED_EVENT } from './api'
import { applyTheme } from './theme'
import { pullPrefsToSettings, syncEntitlementCache } from './lib/account-sync'
import { usePersistentState } from './hooks/usePersistentState'
import BrowsePage from './pages/BrowsePage'
import DownloadIcon from './components/icons/DownloadIcon'
import TitleBar from './components/TitleBar'
import { TooltipProvider } from './components/ui/tooltip'
import SidebarToggleIcon from './components/SidebarToggleIcon'
import PlayIcon from './components/icons/PlayIcon'
import StarOutlineIcon from './components/icons/StarOutlineIcon'
import BookIcon from './components/icons/BookIcon'
import RepeatIcon from './components/icons/RepeatIcon'
import GearIcon from './components/icons/GearIcon'
import CompassIcon from './components/icons/CompassIcon'
import UserIcon from './components/icons/UserIcon'
import LocalVideoIcon from './components/icons/LocalVideoIcon'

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

const PAGE_FALLBACK = <div className="page">加载中…</div>

const NAV_ITEMS: { to: string; label: string; icon: JSX.Element; dividerBefore?: boolean }[] = [
  { to: '/browse', label: '浏览', icon: <PlayIcon /> },
  { to: '/curated', label: '精选', icon: <CompassIcon /> },
  { to: '/favorites', label: '收藏', icon: <StarOutlineIcon /> },
  { to: '/resources', label: '资源', icon: <DownloadIcon />, dividerBefore: true },
  { to: '/local', label: '本地', icon: <LocalVideoIcon /> },
  { to: '/vocabulary', label: '生词', icon: <BookIcon />, dividerBefore: true },
  { to: '/review', label: '复习', icon: <RepeatIcon /> },
  { to: '/profile', label: '我的', icon: <UserIcon /> }
]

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
    <main className="content">
      <div className="browse-holder" style={{ display: onBrowse ? 'flex' : 'none' }}>
        <BrowsePage isActive={onBrowse} />
      </div>
      {(hasVisitedCurated || onCurated) && (
        <div className="curated-holder" style={{ display: onCurated ? 'flex' : 'none' }}>
          <Suspense fallback={PAGE_FALLBACK}>
            <CuratedPage isActive={onCurated} />
          </Suspense>
        </div>
      )}
      {(hasVisitedLocal || onLocal) && (
        <div className="local-holder" style={{ display: onLocal ? 'flex' : 'none' }}>
          <Suspense fallback={PAGE_FALLBACK}>
            <LocalPage isActive={onLocal} openRequest={location.state ?? undefined} />
          </Suspense>
        </div>
      )}
      {(hasVisitedResources || onResources) && (
        <div className="resources-holder" style={{ display: onResources ? 'flex' : 'none' }}>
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
  // 版本号与更新状态（electron-updater 事件）：下载中显示百分比，就绪/失败可点击
  const [appVersion, setAppVersion] = useState('')
  const [updateState, setUpdateState] = useState<
    'none' | 'downloading' | 'downloaded' | 'error'
  >('none')
  const [updatePct, setUpdatePct] = useState(0)
  // 手动检查更新（点版本号）的瞬时反馈文案
  const [checkHint, setCheckHint] = useState('')
  const checkTimerRef = useRef<number | null>(null)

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

  /** 点版本号手动检查更新：瞬时反馈 3 秒后自动消隐 */
  const manualCheck = async (): Promise<void> => {
    if (checkHint === '检查中…') return
    setCheckHint('检查中…')
    const r = await api.updateCheck()
    // available 时 update:available 事件会接管（出下载按钮），这里只反馈无更新/失败
    setCheckHint(r === 'available' ? '发现新版本' : r === 'latest' ? '已是最新' : '检查失败')
    if (checkTimerRef.current) window.clearTimeout(checkTimerRef.current)
    checkTimerRef.current = window.setTimeout(() => setCheckHint(''), 3000)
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
    const offError = api.onUpdateError(() => setUpdateState('error'))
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
        <div className="app">
          <TitleBar
            showCaptions={showCaptions}
            onToggleCaptions={() => void api.settingsSet({ showCaptions: !showCaptions })}
            navCollapsed={collapsed}
            onToggleNav={toggleSidebar}
          />
          <div className="app-body">
            <div
              className={collapsed ? 'sidebar-frame collapsed' : 'sidebar-frame'}
              onTransitionEnd={finishSidebarResize}
            >
              <nav className="sidebar" aria-label="主菜单">
                {NAV_ITEMS.map((item) => (
                  <Fragment key={item.to}>
                    {item.dividerBefore && <hr className="sidebar-divider" />}
                    <NavLink to={item.to} title={item.label}>
                      <span className="nav-icon">{item.icon}</span>
                      <span className="nav-label">{item.label}</span>
                    </NavLink>
                  </Fragment>
                ))}
                <button
                  type="button"
                  className="sidebar-toggle"
                  aria-expanded={!collapsed}
                  aria-label={collapsed ? '展开菜单' : '收起菜单'}
                  title={collapsed ? '展开菜单' : '收起菜单'}
                  onClick={toggleSidebar}
                >
                  <span className="nav-icon"><SidebarToggleIcon mirrored={collapsed} /></span>
                </button>
                <NavLink to="/settings" title="设置" aria-label="设置">
                  <span className="nav-icon"><GearIcon /></span>
                </NavLink>
                <div className="sidebar-foot">
                  <button
                    type="button"
                    className={`version ${updateState}`}
                    style={
                      updateState === 'downloading'
                        ? ({ '--pct': updatePct } as React.CSSProperties)
                        : undefined
                    }
                    title={
                      updateState === 'downloaded'
                        ? '更新已就绪，点击重启安装'
                        : updateState === 'error'
                          ? '更新失败，点击重试'
                          : updateState === 'downloading'
                            ? `正在下载更新… ${updatePct}%`
                            : '点击检查更新'
                    }
                    aria-disabled={updateState === 'downloading'}
                    onClick={() => {
                      if (updateState === 'downloaded') api.updateInstall()
                      else if (updateState !== 'downloading') void manualCheck()
                    }}
                  >
                    {updateState === 'downloaded' ? '新版就绪' : `v${appVersion}`}
                  </button>
                  {checkHint && <span className="version-hint">{checkHint}</span>}
                </div>
              </nav>
            </div>
            <MainArea />
          </div>
        </div>
      </TooltipProvider>
    </HashRouter>
  )
}
