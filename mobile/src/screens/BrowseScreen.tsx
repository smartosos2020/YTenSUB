import React, { useCallback, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Alert, Animated, AppState, Easing, Linking, PanResponder, PermissionsAndroid, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { WebView, WebViewMessageEvent, WebViewNavigation } from 'react-native-webview'
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import Star from 'lucide-react-native/icons/star'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { SentenceCapsule } from '../components/SentenceCapsule'
import { WatchDivider } from '../components/WatchDivider'
import { loadWatchPrefs, saveWatchPrefs, WATCH_PREFS_KEY } from '../lib/watch-prefs'
import CaptionList from '../components/CaptionList'
import { LookupSheet, LookupSheetHandle } from '../components/LookupSheet'
import { LookupSession, markReplayed, openLookup, shouldResume } from '../lib/lookup'
import { createSentenceController, cycleRate, type PlayerPort } from '../../../src/shared/sentence-nav'
import { rateScript } from '../../../src/shared/player-scripts'
import { alignCuesToEn, Cue, findActiveCueIndex, parseCaptionText } from '../../../src/shared/captions'
import { EXIT_FULLSCREEN_SCRIPT, extractScript, FULLSCREEN_REPORT_SCRIPT, PAUSE_SCRIPT, PLAY_DIAG_SCRIPT, PLAY_SCRIPT, PROBE_SCRIPT, QUALITY_LOW_SCRIPT, QUALITY_RESTORE_SCRIPT, seekScript, VISIBILITY_SPOOF } from '../lib/extract'
import { fetchProCues, getSession } from '../lib/auth'
import { loadAvailableCaptions } from '../../../src/shared/caption-loader'
import { capcacheGet, capcachePut } from '../lib/capcache'
import { lemmatize } from '../lib/lemma'
import { favList, favToggle, onFavoritesChanged, storageErrorMessage, VocabItem } from '../lib/storage'
import {
  ExtractPayload,
  isGoogleAuthUrl,
  isYouTubeUrl,
  navigationDecision,
  parseBridgeMessage,
  watchUrl
} from '../lib/webview-bridge'
import { useTheme } from '../lib/theme'
import { applyWebThemeScript, colorSchemeSpoofScript, themeSwitchAction } from '../lib/web-theme'
import { BgPlayer, onMediaAction } from '../../modules/bg-player'

const HOME = 'https://www.youtube.com'

// 桌面 UA：拿桌面版 watch 页面，行为与桌面端提取链路一致
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
// Google 登录页专用 UA：普通安卓版 Chrome（无 wv 标记）。Google 会拒绝内嵌 WebView 特征的
// UA 登录（"浏览器不被信任"），只有进入 accounts.google.com 时临时切换，登录完成切回桌面 UA
const GOOGLE_UA =
  'Mozilla/5.0 (Linux; Android 14; PJX110) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.71 Mobile Safari/537.36'

/** 外部打开视频的请求：nonce 每次递增，同一视频重复打开也能触发 */
export interface OpenVideoRequest {
  videoId: string
  nonce: number
  /** 可选：从这一秒开始播（学习页"跳到视频这一句"） */
  startSec?: number
}

/** 给外层（返回键）用的方法 */
export interface BrowseHandle {
  /** 网页后退一页 */
  goBack(): void
  /** 退出网页全屏（视频继续播放） */
  exitFullscreen(): void
  /** 关闭查词面板（走与下拉关闭相同的结算） */
  closeSheet(): void
}

interface Props {
  vocab: VocabItem[]
  onVocabChanged: () => void
  /** 外部请求打开的视频（精选/收藏页联动）；消费后回调清空 */
  openRequest?: OpenVideoRequest | null
  onVideoHandled?: () => void
  /** 网页能否后退（来自 WebView 导航状态），供返回键判断 */
  onCanGoBackChange?: (can: boolean) => void
  /** 网页是否处于全屏视频（页面 fullscreenchange 经桥上报；导航时先归零再向页面确认） */
  onFullscreenChange?: (fs: boolean) => void
  /** 查词面板开 / 关变化，供返回键判断 */
  onSheetOpenChange?: (open: boolean) => void
  ref?: React.Ref<BrowseHandle>
}

/** 竖屏浏览页：上部 WebView 播放视频，下部滚动字幕（点词翻译、点行 seek） */
export default function BrowseScreen({ vocab, onVocabChanged, openRequest, onVideoHandled, onCanGoBackChange, onFullscreenChange, onSheetOpenChange, ref }: Props): React.JSX.Element {
  const wvRef = useRef<WebView>(null)
  const sheetRef = useRef<LookupSheetHandle>(null)
  useImperativeHandle(
    ref,
    () => ({
      goBack: () => wvRef.current?.goBack(),
      exitFullscreen: () => wvRef.current?.injectJavaScript(EXIT_FULLSCREEN_SCRIPT),
      closeSheet: () => sheetRef.current?.close()
    }),
    []
  )
  // 网页全屏：本屏也要知道（全屏时隐藏切句胶囊），同时继续上报给外层
  const [fullscreen, setFullscreen] = useState(false)
  const reportFullscreen = useCallback(
    (fs: boolean): void => {
      setFullscreen(fs)
      onFullscreenChange?.(fs)
    },
    [onFullscreenChange]
  )
  const onNavigationStateChange = useCallback(
    (nav: WebViewNavigation): void => {
      onCanGoBackChange?.(nav.canGoBack)
      // 导航后全屏状态归零；SPA 换视频时全屏可能还在，再让页面报一次实际状态
      reportFullscreen(false)
      wvRef.current?.injectJavaScript(FULLSCREEN_REPORT_SCRIPT)
    },
    [onCanGoBackChange, reportFullscreen]
  )
  // 受控 source：只在需要换页时改；WebView 内部导航不会回写这里，所以另用 urlRef 判断是否过期
  const [url, setUrlState] = useState(HOME)
  const urlRef = useRef(HOME)
  const setUrl = useCallback((next: string): void => {
    urlRef.current = next
    setUrlState(next)
  }, [])
  const [videoId, setVideoId] = useState('')
  const videoIdRef = useRef('')
  const [videoTitle, setVideoTitle] = useState('')
  const [videoChannel, setVideoChannel] = useState('')
  // 播放进度只进 ref（250ms 一次的 tick 不触发渲染）；界面只关心当前句下标
  const timeRef = useRef(0)
  const [cues, setCuesState] = useState<Cue[]>([])
  const cuesRef = useRef<Cue[]>([])
  const [activeIdx, setActiveIdx] = useState(-1)
  /** 按当前进度重算当前句；下标不变不触发渲染 */
  const updateActive = useCallback((): void => {
    const idx = findActiveCueIndex(cuesRef.current, timeRef.current)
    setActiveIdx((prev) => (prev === idx ? prev : idx))
  }, [])
  // 切句控制器：只建一次；播放器指令全部走 WebView 的 injectJavaScript，端口经 ref 读最新状态
  const [controller] = useState(() => {
    const port: PlayerPort = {
      seek: (t) => wvRef.current?.injectJavaScript(seekScript(t)),
      togglePlay: () => wvRef.current?.injectJavaScript(pausedRef.current ? PLAY_SCRIPT : PAUSE_SCRIPT),
      setRate: (r) => wvRef.current?.injectJavaScript(rateScript(r))
    }
    return createSentenceController(port)
  })
  const sentenceState = useSyncExternalStore(controller.subscribe, controller.getState)
  const setCues = useCallback((next: Cue[]): void => {
    cuesRef.current = next
    setCuesState(next)
    controller.setCues(next)
    updateActive()
  }, [controller, updateActive])
  const [zhLines, setZhLines] = useState<(string | null)[] | null>(null)
  const [session, setSessionState] = useState<LookupSession | null>(null)
  const sessionRef = useRef<LookupSession | null>(null)
  const setSession = useCallback(
    (next: LookupSession | null): void => {
      const wasOpen = sessionRef.current !== null
      sessionRef.current = next
      setSessionState(next)
      if (wasOpen !== (next !== null)) onSheetOpenChange?.(next !== null)
    },
    [onSheetOpenChange]
  )
  const [paused, setPaused] = useState(true)
  // 字幕区收缩：收缩后网页区占满剩余空间
  const [subsCollapsed, setSubsCollapsed] = useState(false)
  // 双语/英文切换（传给 CaptionList）
  const [showZh, setShowZh] = useState(true)
  // 当前视频是否已收藏
  const [isFav, setIsFav] = useState(false)
  const { colors, p, dark } = useTheme()
  // 网页跟随应用外观：开机注入伪装 prefers-color-scheme（可见性补丁在前、原样不动）；
  // 改这个 prop 只更新原生字段、不会重载页面，下一次整页加载才生效
  const beforeContentScript = useMemo(() => VISIBILITY_SPOOF + '\n' + colorSchemeSpoofScript(dark), [dark])
  const darkRef = useRef(dark)
  darkRef.current = dark
  const assertWebTheme = useCallback((): void => {
    wvRef.current?.injectJavaScript(applyWebThemeScript(darkRef.current))
  }, [])
  // 运行中切换模式：不在视频页就整页刷新（原生颜色）；在视频页不刷新，探测明暗，不一致时套反色滤镜
  const prevDarkRef = useRef(dark)
  React.useEffect(() => {
    const action = themeSwitchAction(prevDarkRef.current, dark, videoIdRef.current !== '')
    prevDarkRef.current = dark
    if (action === 'assert') {
      assertWebTheme()
      return
    }
    // 稍等一拍：让原生先收到按新模式生成的开机注入脚本，再整页刷新
    const t = setTimeout(() => wvRef.current?.reload(), 50)
    return () => clearTimeout(t)
  }, [dark, assertWebTheme])
  // YouTube 站内换视频（SPA 导航）后 YouTube 可能重设主题属性，再断言一次
  React.useEffect(() => {
    if (videoId) assertWebTheme()
  }, [videoId, assertWebTheme])
  // 扩缩箭头旋转动画（0=指下/展开，1=旋转180°/收起）
  const chevAnim = useRef(new Animated.Value(0)).current
  // 展开时网页/字幕各保留至少 10%；收起仍允许网页占满，重新展开恢复拖动位置。
  const playerH = useRef(new Animated.Value(240)).current
  const rootH = useRef(0)
  const barH = useRef(0)
  const expandedRatio = useRef<number | null>(null)
  const collapsedRef = useRef(false)
  const dragStartH = useRef(240)

  const expandedHeight = (): number => {
    const available = Math.max(0, rootH.current - barH.current)
    return Math.min(available * 0.9, Math.max(available * 0.1, expandedRatio.current === null ? 240 : available * expandedRatio.current))
  }
  const resizeLayout = (): void => {
    if (rootH.current <= 0 || barH.current <= 0) return
    playerH.stopAnimation()
    playerH.setValue(collapsedRef.current ? Math.max(0, rootH.current - barH.current) : expandedHeight())
  }
  // 偏好：英/双、网页高度占比、折叠；经 ref 取最新值，保存失败静默
  const showZhRef = useRef(true)
  const prefsTouched = useRef(false)
  const savePrefs = (): void => {
    prefsTouched.current = true
    void saveWatchPrefs(
      { showZh: showZhRef.current, ratio: expandedRatio.current, collapsed: collapsedRef.current },
      (v) => AsyncStorage.setItem(WATCH_PREFS_KEY, v)
    )
  }
  const savePrefsRef = useRef(savePrefs)
  savePrefsRef.current = savePrefs
  const dividerPan = useMemo(() => PanResponder.create({
    // Only the middle handle owns the drag; the arrow and option buttons retain their taps.
    onMoveShouldSetPanResponder: (_, g) => rootH.current > barH.current && barH.current > 0 &&
      Math.abs(g.dy) > 4 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderGrant: () => {
      playerH.stopAnimation(value => { dragStartH.current = value })
      collapsedRef.current = false
      setSubsCollapsed(false)
    },
    onPanResponderMove: (_, g) => {
      const available = Math.max(0, rootH.current - barH.current)
      if (!available) return
      const height = Math.min(available * 0.9, Math.max(available * 0.1, dragStartH.current + g.dy))
      expandedRatio.current = height / available
      playerH.setValue(height)
    },
    onPanResponderRelease: () => savePrefsRef.current(),
    onPanResponderTerminationRequest: () => false
  }), [playerH])
  const lastExtractRef = useRef('')
  const captionJobRef = useRef(0)
  const extractRequestRef = useRef(0)
  const captionAttempts = useRef(0)
  const captionTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // 精选/收藏页联动：每个打开请求带 nonce。WebView 内部跳转不会更新受控 url，
  // 所以目标与受控 url 相同（state 已过期）时改用注入脚本显式导航，避免 React 跳过更新。
  const openNonce = openRequest?.nonce
  React.useEffect(() => {
    if (!openRequest) return
    onVideoHandled?.()
    const base = watchUrl(openRequest.videoId)
    if (!base) return
    const start = openRequest.startSec !== undefined ? Math.max(0, Math.floor(openRequest.startSec)) : undefined
    const target = start !== undefined ? `${base}&t=${start}s` : base
    lastExtractRef.current = '' // Reopening the same favorite must retry a previous failed load.
    captionJobRef.current++
    if (captionTimer.current) clearTimeout(captionTimer.current)
    if (videoIdRef.current === openRequest.videoId) {
      // 已在播该视频：探针下一拍会重新加载字幕；带起播秒数时直接跳过去
      if (start !== undefined) controller.seekTo(start)
      return
    }
    if (urlRef.current !== target) setUrl(target)
    else wvRef.current?.injectJavaScript(`location.assign(${JSON.stringify(target)});true;`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openNonce])

  React.useEffect(() => () => {
    captionJobRef.current++
    if (captionTimer.current) clearTimeout(captionTimer.current)
  }, [])

  const requestLiveCaptions = useCallback(function requestLiveCaptions(job: number): void {
    if (captionJobRef.current !== job || !lastExtractRef.current || captionAttempts.current >= 3) return
    if (captionTimer.current) clearTimeout(captionTimer.current)
    captionAttempts.current++
    const requestId = ++extractRequestRef.current
    BgPlayer.log(`captions live attempt=${captionAttempts.current} video=${lastExtractRef.current}`)
    wvRef.current?.injectJavaScript(extractScript(requestId))
    // A not-yet-ready WebView may not deliver a response at all; do not leave the first attempt stuck.
    captionTimer.current = setTimeout(() => requestLiveCaptions(job), 12_000)
  }, [])

  const retryLiveCaptions = useCallback((job: number): void => {
    if (captionTimer.current) clearTimeout(captionTimer.current)
    if (captionJobRef.current !== job || captionAttempts.current >= 3) return
    captionTimer.current = setTimeout(() => requestLiveCaptions(job), 1200 * captionAttempts.current)
  }, [requestLiveCaptions])
  // 后台续播状态：用户在前台主动暂停过则为 true；play 注入限流
  const userPausedRef = useRef(true)
  const lastPlayInjectRef = useRef(0)

  // BgPlayer.update 在服务未就绪时返回 false：500ms 后补一次，只补一次不循环
  const updateBg = (playing: boolean, title: string): void => {
    if (!BgPlayer.update(playing, title)) {
      setTimeout(() => BgPlayer.update(playing, title), 500)
    }
  }

  // 实验：播放中保持亮屏（息屏播放的前置验证——先看长播放时音频流是否稳定）
  React.useEffect(() => {
    // 退到后台时 activity 可能已不可用，调用会被拒绝：吞掉，避免未处理的 Promise 报错
    if (!paused && videoId) activateKeepAwakeAsync('player').catch(() => {})
    else deactivateKeepAwake('player').catch(() => {})
    return () => {
      deactivateKeepAwake('player').catch(() => {})
    }
  }, [paused, videoId])

  // 后台播放：有视频即拉起前台服务（媒体卡片）；暂停不杀服务（通知可恢复播放），
  // 唤醒锁随播放状态在服务内收放。通知/锁屏的播放键经 onMediaAction 驱动 WebView
  const notifPermAsked = useRef(false)
  React.useEffect(() => {
    if (!videoId) {
      BgPlayer.stop()
      return
    }
    const start = (): void => {
      BgPlayer.start()
      updateBg(!pausedRef.current, titleRef.current)
    }
    // Android 13+ 前台服务通知需要运行时权限，只在首次播放时请求
    if (!notifPermAsked.current && Platform.OS === 'android' && Platform.Version >= 33) {
      notifPermAsked.current = true
      void PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS' as never).finally(start)
    } else {
      start()
    }
    return () => {
      BgPlayer.stop()
    }
  }, [videoId])

  // 播放状态/标题同步到媒体卡片（依赖 ref 镜像避免 effect 连锁）
  const pausedRef = useRef(true)
  const titleRef = useRef('')
  pausedRef.current = paused
  titleRef.current = videoTitle
  React.useEffect(() => {
    if (videoId) updateBg(!paused, videoTitle)
  }, [paused, videoTitle, videoId])

  // 后台降画质：进后台/息屏时压到 144p（省视频流流量），回前台恢复原清晰度；
  // 后台期间不刷新字幕高亮，回前台时按最新进度补算一次
  React.useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      wvRef.current?.injectJavaScript(s === 'active' ? QUALITY_RESTORE_SCRIPT : QUALITY_LOW_SCRIPT)
      if (s === 'active') updateActive()
    })
    return () => sub.remove()
  }, [updateActive])

  // 媒体卡片/锁屏按钮：原生侧走音频焦点通道直接控制 WebView（后台页面 JS 冻结，注入无效）。
  // 这里只同步"用户主动暂停"标记，让息屏自动续播不顶回
  React.useEffect(
    () =>
      onMediaAction((action) => {
        BgPlayer.log('js-received ' + action + ' appState=' + AppState.currentState)
        userPausedRef.current = action === 'pause'
      }),
    []
  )

  /** 生词词元集合：字幕高亮 + 弹窗"已收藏"判断 */
  const knownLemmas = useMemo(() => new Set(vocab.map((v) => lemmatize(v.text))), [vocab])

  // 扩缩箭头：收起时旋转 180°，200ms 过渡
  React.useEffect(() => {
    Animated.timing(chevAnim, { toValue: subsCollapsed ? 1 : 0, duration: 200, useNativeDriver: true }).start()
  }, [subsCollapsed, chevAnim])
  const chevSpin = chevAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] })

  /** 字幕区扩缩：player 高度 250ms 缓出动画（开始快收尾慢）；布局未量到时不做动画 */
  const toggleSubs = (): void => {
    const next = !collapsedRef.current
    collapsedRef.current = next
    setSubsCollapsed(next)
    savePrefs()
    if (rootH.current > 0 && barH.current > 0) {
      Animated.timing(playerH, {
        toValue: next ? Math.max(0, rootH.current - barH.current) : expandedHeight(),
        duration: 250,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false
      }).start()
    } else {
      playerH.setValue(240)
    }
  }

  const onShowZhChange = (v: boolean): void => {
    showZhRef.current = v
    setShowZh(v)
    savePrefs()
  }

  // 挂载时读偏好并直接套用（不播放动画）；异步进行，不阻塞 WebView 挂载。
  // 用户在读完之前已操作过则放弃套用
  React.useEffect(() => {
    let alive = true
    void loadWatchPrefs(() => AsyncStorage.getItem(WATCH_PREFS_KEY)).then((prefs) => {
      if (!alive || prefsTouched.current) return
      expandedRatio.current = prefs.ratio
      collapsedRef.current = prefs.collapsed
      showZhRef.current = prefs.showZh
      setSubsCollapsed(prefs.collapsed)
      setShowZh(prefs.showZh)
      chevAnim.setValue(prefs.collapsed ? 1 : 0)
      resizeLayout()
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 换视频时查一次是否已收藏；收藏页取消收藏后也重新查（观看页常驻，星标不能停在旧状态）
  const [favVersion, setFavVersion] = useState(0)
  React.useEffect(() => onFavoritesChanged(() => setFavVersion((n) => n + 1)), [])
  React.useEffect(() => {
    if (!videoId) {
      setIsFav(false)
      return
    }
    let alive = true
    void favList()
      .then((list) => {
        if (alive) setIsFav(list.some((f) => f.videoId === videoId))
      })
      .catch(() => {
        /* 读取失败：星标保持未收藏态，点击时会提示错误 */
      })
    return () => {
      alive = false
    }
  }, [videoId, favVersion])

  /** 悬浮星标：收藏/取消收藏当前视频；存储失败提示用户（不假装成功） */
  const onFavPress = (): void => {
    if (!videoId) return
    favToggle({ videoId, title: videoTitle, channel: videoChannel })
      .then(setIsFav)
      .catch((e) => Alert.alert('收藏失败', storageErrorMessage(e, '收藏')))
  }

  /** 抓取字幕正文（RN 侧全局 fetch，无 cookie 无浏览器指纹），失败静默。
   *  地址已在 webview-bridge 校验为 https://www.youtube.com/api/timedtext */
  const fetchText = async (u: string | null): Promise<string | null> => {
    if (!u) return null
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      const r = await fetch(u, { signal: controller.signal })
      if (!r.ok) return null
      const t = await r.text()
      return t || null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  const handleExtract = useCallback(async (p: ExtractPayload, requestId: number): Promise<void> => {
    const job = captionJobRef.current
    if (requestId !== extractRequestRef.current) return
    if (captionTimer.current) clearTimeout(captionTimer.current)
    if (!p.ok || !p.videoId) {
      retryLiveCaptions(job)
      return
    }
    if (p.videoId !== lastExtractRef.current) {
      retryLiveCaptions(job)
      return
    }
    let zhUrl = p.zhBaseUrl ?? null
    if (!zhUrl && p.enBaseUrl) {
      const u = new URL(p.enBaseUrl)
      u.searchParams.set('tlang', 'zh-Hans') // 无自带中文轨时用 YouTube 机翻轨
      zhUrl = u.toString()
    }
    const [enText, zhText] = await Promise.all([fetchText(p.enBaseUrl ?? null), fetchText(zhUrl)])
    if (captionJobRef.current !== job || requestId !== extractRequestRef.current) return
    const en = parseCaptionText(enText)
    const zh = parseCaptionText(zhText)
    setCues(en)
    setZhLines(en.length && zh.length ? alignCuesToEn(en, zh) : null)
    setVideoTitle(p.title ?? '')
    setVideoChannel(p.channel ?? '')
    BgPlayer.log(`captions live result=${en.length} video=${p.videoId}`)
    if (!en.length) retryLiveCaptions(job)
    // 写入本地字幕缓存：下次打开同视频秒出（空字幕不写，留给下次重试）
    void capcachePut(p.videoId, {
      title: p.title ?? '',
      en,
      zh: zh.length > 0 ? zh : null
    }).catch(() => {})
  }, [retryLiveCaptions, setCues])

  const onMessage = useCallback(
    (e: WebViewMessageEvent): void => {
      // 信任边界：只接受 YouTube 页面发来的、形状正确的消息（广告 iframe/其他网站的伪造消息直接丢弃）
      const msg = parseBridgeMessage(e.nativeEvent.url, e.nativeEvent.data)
      if (!msg) return
      if (msg.kind === 'tick') {
        const tickId = msg.videoId ?? ''
        if (tickId !== lastExtractRef.current) controller.newVideo()
        controller.onTick({ time: msg.time, rate: msg.rate, paused: msg.paused })
        timeRef.current = msg.time
        if (pausedRef.current !== msg.paused) setPaused(msg.paused)
        if (AppState.currentState !== 'active') {
          // 后台：不刷新字幕界面（息屏时不做无用渲染）
          if (__DEV__) console.log('[bg-tick]', JSON.stringify({ t: msg.time, paused: msg.paused, ended: msg.ended }))
          // 后台续播：YouTube 在息屏/切后台时会自行暂停，这里顶回去；
          // 用户在前台主动暂停过的不顶（尊重用户意愿）；已播完的不顶（否则从头循环播放、一直持有唤醒锁）
          if (msg.paused && !msg.ended && !userPausedRef.current) {
            const now = Date.now()
            if (now - lastPlayInjectRef.current > 800) {
              lastPlayInjectRef.current = now
              if (__DEV__) console.log('[bg-resume] inject play')
              wvRef.current?.injectJavaScript(PLAY_DIAG_SCRIPT)
            }
          }
        } else {
          updateActive()
          // 前台期间的暂停视为用户主动行为
          userPausedRef.current = msg.paused
        }
        const id = msg.videoId ?? ''
        videoIdRef.current = id
        setVideoId((prev) => (prev === id ? prev : id))
        // 每次导航建立独立任务：缓存 → Worker → 可重试的在线提取。
        if (id !== lastExtractRef.current) {
          lastExtractRef.current = id
          const job = ++captionJobRef.current
          extractRequestRef.current++
          captionAttempts.current = 0
          if (captionTimer.current) clearTimeout(captionTimer.current)
          setCues([])
          setZhLines(null)
          setVideoChannel('') // 新视频的频道名等提取回调回填
          if (!id) return
          const isCurrent = (): boolean => captionJobRef.current === job
          void loadAvailableCaptions({
            readCache: () => capcacheGet(id),
            readRemote: async () => {
              const session = await getSession()
              if (!session || !isCurrent()) return null
              const en = await fetchProCues(session.token, id)
              if (!en.length || !isCurrent()) return null
              BgPlayer.log(`captions worker result=${en.length} video=${id}`)
              const favorite = (await favList().catch(() => [])).find(item => item.videoId === id)
              const entry = { title: favorite?.title ?? '', en, zh: null, touchedAt: Date.now() }
              void capcachePut(id, entry).catch(() => {})
              return entry
            },
            isCurrent
          }).then((hit) => {
            if (!isCurrent()) return
            if (hit) {
              setCues(hit.en)
              setZhLines(hit.en.length && hit.zh?.length ? alignCuesToEn(hit.en, hit.zh) : null)
              setVideoTitle(hit.title)
            } else {
              requestLiveCaptions(job)
            }
          })
        }
      } else if (msg.kind === 'extract') {
        void handleExtract(msg.payload, msg.requestId)
      } else if (msg.kind === 'fullscreen') {
        reportFullscreen(msg.active)
      } else if (msg.kind === 'dbg' && __DEV__) {
        // 页面诊断回执只在开发构建输出
        console.log('[dbg]', msg.msg)
        BgPlayer.log('page ' + msg.msg)
      }
    },
    [controller, handleExtract, reportFullscreen, requestLiveCaptions, setCues, updateActive]
  )

  /**
   * 顶层导航：只允许 https 的 YouTube / Google（含登录）；其他链接交给外部浏览器。
   * 登录 UA 切换：进入 Google 登录域用安卓 Chrome UA，回到 YouTube 恢复桌面 UA。
   */
  const [ua, setUa] = useState(DESKTOP_UA)
  const onShouldStart = useCallback(
    (req: ShouldStartLoadRequest): boolean => {
      // iOS 会对子 frame 也回调；只管顶层导航（Android 对 http(s) 子 frame 不回调）
      if (req.isTopFrame === false) return true
      const decision = navigationDecision(req.url)
      if (decision === 'external') {
        void Linking.openURL(req.url).catch(() => {})
        return false
      }
      if (decision === 'block') return false
      const isGoogleAuth = isGoogleAuthUrl(req.url)
      if (isGoogleAuth && ua !== GOOGLE_UA) {
        setUa(GOOGLE_UA)
        setUrl(req.url)
        return false
      }
      if (!isGoogleAuth && ua === GOOGLE_UA && isYouTubeUrl(req.url)) {
        // Google 登录完成回到 YouTube 时同步受控 source；否则切换 UA 可能重新加载旧的
        // accounts.google.com 地址，表现为验证完成后又跳回登录页。
        setUrl(req.url)
        setUa(DESKTOP_UA)
        return false
      }
      return true
    },
    [ua, setUrl]
  )

  // 字幕区回调保持稳定引用：字幕行 memo 化后不会因父组件渲染而全部重绘
  const onCaptionWord = useCallback(
    (word: string, cueIdx: number): void => {
      wvRef.current?.injectJavaScript(PAUSE_SCRIPT) // 点词暂停；面板关闭时按打开前状态恢复
      const c = cues[cueIdx]
      setSession(
        openLookup(
          sessionRef.current,
          word,
          c ? { idx: cueIdx, start: c.start, text: c.text } : null,
          { time: timeRef.current, paused: pausedRef.current }
        )
      )
    },
    [cues, setSession]
  )
  const onLookupReplay = useCallback((): void => {
    const s = sessionRef.current
    if (!s) return
    wvRef.current?.injectJavaScript(seekScript(s.time))
    setSession(markReplayed(s))
  }, [setSession])
  const onLookupClosed = useCallback((): void => {
    const s = sessionRef.current
    if (!s) return
    if (shouldResume(s)) wvRef.current?.injectJavaScript(PLAY_SCRIPT)
    setSession(null)
  }, [setSession])
  const onCaptionSeek = useCallback((t: number): void => controller.seekTo(t), [controller])
  const capsuleVisible = videoId !== '' && !subsCollapsed && !fullscreen

  return (
    <View
      style={[styles.container, { backgroundColor: colors.bg }]}
      onLayout={(e) => {
        rootH.current = e.nativeEvent.layout.height
        resizeLayout()
      }}
    >
      {/* 顶部区域即 WebView（用 YouTube 自带播放控件）；高度由扩缩动画驱动，期间 WebView 持续 resize 属预期 */}
      <Animated.View style={[styles.player, { height: playerH }]}>
        <WebView
          ref={wvRef}
          source={{ uri: url }}
          userAgent={ua}
          originWhitelist={['https://*']}
          thirdPartyCookiesEnabled
          onShouldStartLoadWithRequest={onShouldStart}
          onNavigationStateChange={onNavigationStateChange}
          injectedJavaScriptBeforeContentLoaded={beforeContentScript}
          injectedJavaScript={PROBE_SCRIPT}
          onMessage={onMessage}
          onLoadEnd={assertWebTheme}
          webviewDebuggingEnabled={__DEV__}
          style={{ backgroundColor: p.bg }}
          mediaPlaybackRequiresUserAction={false}
          allowsFullscreenVideo
          javaScriptEnabled
        />
        {/* 收藏星标：视频右上角，有视频时才显示 */}
        {videoId !== '' && (
          <TouchableOpacity
            accessibilityLabel={isFav ? '取消收藏' : '收藏'}
            style={[styles.fab, { backgroundColor: p.glass, borderColor: p.line }]}
            activeOpacity={0.8}
            onPress={onFavPress}
          >
            <Star size={18} color={isFav ? p.accent : p.fg2} fill={isFav ? p.accent : 'none'} />
          </TouchableOpacity>
        )}
      </Animated.View>
      {/* 字幕选项栏：左=扩缩，右=日夜切换 + 双语/英文 */}
      <View
        style={[styles.optBar, { backgroundColor: p.panel, borderBottomColor: p.line }]}
        onLayout={(e) => {
          barH.current = e.nativeEvent.layout.height
          resizeLayout()
        }}
      >
        <WatchDivider
          collapsed={subsCollapsed}
          onToggleCollapsed={toggleSubs}
          showZh={showZh}
          onShowZhChange={onShowZhChange}
          panHandlers={dividerPan.panHandlers}
          chevronRotate={chevSpin}
        />
      </View>
      {/* 字幕区常挂载：player 高度动画时字幕区被挤压/释放（overflow 隐藏） */}
      <View style={styles.subsArea}>
        <CaptionList
          cues={cues}
          zhLines={zhLines}
          activeIdx={activeIdx}
          knownLemmas={knownLemmas}
          onWord={onCaptionWord}
          onSeek={onCaptionSeek}
          showZh={showZh}
          vocab={vocab}
          bottomInset={capsuleVisible ? 72 : 12}
        />
      </View>
      {capsuleVisible && (
        <SentenceCapsule
          state={sentenceState}
          disabled={cues.length === 0}
          onPrev={controller.prev}
          onToggleLoop={controller.toggleLoop}
          onTogglePlay={controller.togglePlay}
          onNext={controller.next}
          onCycleRate={() => controller.setRate(cycleRate(sentenceState.rate))}
        />
      )}
      <LookupSheet
        ref={sheetRef}
        session={session}
        videoId={videoId}
        videoTitle={videoTitle}
        vocab={vocab}
        onVocabChanged={onVocabChanged}
        onReplay={onLookupReplay}
        onClosed={onLookupClosed}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  player: { backgroundColor: '#000', flexShrink: 0 },
  subsArea: { flex: 1, overflow: 'hidden' },
  optBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 3,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  fab: {
    position: 'absolute',
    // 让开 YouTube 顶栏（约 60dp，右端是登录 / 头像按钮）
    top: 64,
    right: 8,
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  }
})
