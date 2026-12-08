import { formatSubtitleGloss } from '../../../shared/subtitle-gloss'
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import type { WebviewTag } from 'electron'
import { api, SETTINGS_CHANGED_EVENT, VOCAB_CHANGED_EVENT } from '../api'
import { Cue, findActiveCueIndex, parseCaptionText, toBilingualSrt } from '../../../shared/captions'
import { EXTRACT_SCRIPT } from '../../../shared/extract'
import { fetchProCues } from '../../../shared/auth-api'
import { loadAvailableCaptions } from '../../../shared/caption-loader'
import { CaptionPosition, CaptionTexture, Favorite, Theme, VocabItem } from '../../../shared/types'
import { countOccurrences } from '../../../shared/word-tags'
import type { PlayerPort } from '../../../shared/sentence-nav'
import { rateScript } from '../../../shared/player-scripts'
import { toKnownLemmas, findSavedByLemma, lemmatize, useLemmaVersion } from '../lemma'
import { browseUrlFromParams, readOpenVideoNonce } from '../lib/open-video'
import { publishBrowseBar, publishSide, registerBrowseActions, registerSideToggle } from '../lib/browse-bridge'
import { mapsEqual, setsEqual, useStableByContent } from '../lib/stable'
import { captionFontCss } from '../caption-fonts'
import { registerGuestAudio } from '../guest-audio'
import { useSidePanel, type SideTab } from '../hooks/useSidePanel'
import { useGuestTheme } from '../hooks/useGuestTheme'
import { toast } from 'sonner'
import { useZhSubtitles } from '../hooks/useZhSubtitles'
import { useAppFullscreen } from '../hooks/useAppFullscreen'
import { useBackForwardNav } from '../hooks/useBackForwardNav'
import { useSentenceControls } from '../hooks/useSentenceControls'
import { useWatchShortcuts } from '../hooks/useWatchShortcuts'
import SubtitlePanel, { WordSelection } from '../components/SubtitlePanel'
import { SentenceBar } from '../components/watch/SentenceBar'
import { SidePane } from '../components/watch/SidePane'
import { VideoVocabTab } from '../components/watch/VideoVocabTab'
import { videoVocab } from '../lib/video-vocab'
import { Minimize } from 'lucide-react'
import FavoritesTab from '../components/FavoritesTab'
import CaptionOverlay from '../components/CaptionOverlay'
import { normalizeCaptionPosition } from '../lib/caption-position'
import TranslatePopup from '../components/TranslatePopup'

interface VideoInfo {
  videoId: string
  title: string
  channel: string
  /** 时长（秒），0/undefined 表示未知 */
  duration?: number
  /** 创作者头像 URL */
  avatar?: string
  /** YouTube 官方分类（自动打标签用） */
  category?: string
}

interface HostMessage {
  kind: 'page' | 'time' | 'guest-mousedown' | 'esc' | 'word' | 'key'
  videoId?: string | null
  url?: string
  time?: number
  /** time 消息附带的播放倍速与暂停状态 */
  rate?: number
  paused?: boolean
  /** key：webview 聚焦时转发的快捷键（小写 r / s） */
  key?: string
  /** guest 划词：选中文本、语境（所在块文本）、guest 视口坐标 */
  text?: string
  sentence?: string
  rect?: { x: number; y: number; width: number; height: number }
}

/** 切换播放 / 暂停；返回页面里是否有 video */
const TOGGLE_PLAY_SCRIPT =
  '(() => { const v = document.querySelector("video"); if (!v) return false; if (v.paused) void v.play(); else v.pause(); return true })()'

function toUrl(input: string): string {
  const s = input.trim()
  if (!s) return 'https://www.youtube.com'
  if (/^https?:\/\//.test(s)) return s
  return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(s)
}

export default function BrowsePage({ isActive = true }: { isActive?: boolean } = {}): JSX.Element {
  const isActiveRef = useRef(isActive)
  isActiveRef.current = isActive
  const [searchParams] = useSearchParams()
  const location = useLocation()
  // "打开视频"命令的一次性 nonce（收藏/精选等页面跳转时带上，见 lib/open-video）
  const openNonce = readOpenVideoNonce(location.state)
  const initialUrl = browseUrlFromParams(searchParams)

  const [preloadPath, setPreloadPath] = useState<string | null>(null)
  // src 仅用于 webview 初次挂载；之后所有导航走 loadURL，
  // 否则把 guest 上报的 URL 回写 src 会把 SPA 导航变成整页重载。
  // 唯一例外：webview 还没挂载（preload 路径未就绪）时收到打开命令，直接改初始 src
  const [src, setSrc] = useState(initialUrl)
  // 当前地址：发布给标题栏的地址栏显示（随 guest 导航更新）
  const [addressInput, setAddressInput] = useState(initialUrl)
  const [video, setVideo] = useState<VideoInfo | null>(null)
  const [cues, setCues] = useState<Cue[]>([])
  // 播放时钟（guest 每 300ms 上报）只写 ref；state 里只放当前句序号，换句时才重渲染
  const timeRef = useRef(0)
  const cuesRef = useRef<Cue[]>([])
  const [activeIdx, setActiveIdx] = useState(-1)
  const activeIdxRef = useRef(-1)
  // 翻译弹窗打开时的播放时间（加入生词本时记录出处）
  const [popupTime, setPopupTime] = useState(0)
  const [hasCaptions, setHasCaptions] = useState(true)
  /** 字幕提取进行中（列表显示骨架代替空状态文案） */
  const [extracting, setExtracting] = useState(false)
  const [isFav, setIsFav] = useState(false)
  const [selection, setSelection] = useState<WordSelection | null>(null)
  const occurrences = useMemo(
    () => (selection ? countOccurrences(cues, selection.text, lemmatize) : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cues, selection?.text]
  )
  // 悬停取词状态：弹窗是否由悬停触发（离开字幕自动关）、鼠标是否在弹窗上、关闭倒计时
  const popupFromHoverRef = useRef(false)
  const popupHoverRef = useRef(false)
  const hoverCloseTimerRef = useRef<number | null>(null)
  const [captionOpacity, setCaptionOpacity] = useState(0.72)
  const [showCaptions, setShowCaptions] = useState(true)
  const [captionFontSize, setCaptionFontSize] = useState(20)
  const [captionZhSize, setCaptionZhSize] = useState(16)
  const [captionFont, setCaptionFont] = useState('default')
  const [captionWeight, setCaptionWeight] = useState(400)
  const [captionShadow, setCaptionShadow] = useState(true)
  // 悬停取词开关（设置页"取词行为"控制）
  const [hoverTranslate, setHoverTranslate] = useState(false)
  const [captionTexture, setCaptionTexture] = useState<CaptionTexture>('solid')
  const [captionPosition, setCaptionPosition] = useState<CaptionPosition | null>(null)
  const saveCaptionPosition = useCallback((p: CaptionPosition | null): void => {
    setCaptionPosition(p)
    void api.settingsSet({ captionPosition: p })
  }, [])
  // 生词本：vocabWords 供字幕橙色高亮（已掌握的满级单词不再高亮）；
  // 列表本身供翻译弹窗判断"已添加"→显示删除按钮
  const [vocabList, setVocabList] = useState<VocabItem[]>([])
  // 词形库延迟加载完成后重算词元派生数据
  const lemmaVersion = useLemmaVersion()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- lemmaVersion：词形库就绪后重算
  const knownLemmas = useMemo(() => toKnownLemmas(vocabList), [vocabList, lemmaVersion])
  const glossMap = useMemo(
    () => new Map(vocabList.map((item) => [lemmatize(item.text), formatSubtitleGloss(item.translation)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 同上
    [vocabList, lemmaVersion]
  )
  // 内容不变时沿用旧引用：生词广播（复习、他页增删）不应让整张字幕列表的 memo 失效
  const vocabWords = useStableByContent(knownLemmas, setsEqual)
  const savedTranslations = useStableByContent(glossMap, mapsEqual)
  // 右栏"本片生词"：当前视频收过的词，按出现时间排
  const currentVideoId = video?.videoId ?? null
  const thisVideoVocab = useMemo(() => videoVocab(vocabList, currentVideoId), [vocabList, currentVideoId])
  // 应用主题：useGuestTheme 同步到 YouTube guest 页面
  const [theme, setTheme] = useState<Theme>('night')

  const wvRef = useRef<WebviewTag | null>(null)
  // onMsg 闭包需要最新 video：无视频（首页/搜索页）划词时不弹翻译
  const videoRef = useRef<VideoInfo | null>(null)
  useEffect(() => {
    videoRef.current = video
  }, [video])

  const { sideTab, setSideTab, sideCollapsed, toggleSide, sideWidth, startSideResize } =
    useSidePanel()
  const { themeRef, applyGuestTheme } = useGuestTheme(wvRef, theme)
  const { showZh, setShowZh, zhLines, zhLoading, toggleZh, resetZh, loadZhNative, hasZhNative, zhOffset, adjustZhOffset } =
    useZhSubtitles(cues)
  const { fsMode, fsModeRef, fsIgnoreLeaveRef, enterFs, exitFs } = useAppFullscreen(wvRef)
  useBackForwardNav(wvRef, isActive)

  // 弹窗打开时视频是否原本在播（promise：暂停的 executeJavaScript 往返可能还没返回），关闭弹窗时据此恢复
  const resumeOnCloseRef = useRef<Promise<boolean> | null>(null)
  const popupOpenRef = useRef(false)
  // 悬停字幕暂停：取词时不让字幕跑走；hoverWasPlayingRef 为悬停暂停前的播放状态（同为 promise）
  const hoverPauseRef = useRef(false)
  const hoverWasPlayingRef = useRef<Promise<boolean> | null>(null)
  // 已离开字幕/关闭弹窗、等暂停结果决定是否恢复播放的结算；期间再次悬停/开弹窗会接管它
  const pendingResumeRef = useRef<Promise<boolean> | null>(null)

  /** 暂停 guest 视频，resolve 暂停前是否在播 */
  const pauseGuestVideo = useCallback((): Promise<boolean> => {
    const wv = wvRef.current
    if (!wv) return Promise.resolve(false)
    return wv
      .executeJavaScript(
        '(() => { const v = document.querySelector("video"); if (!v) return false; const wasPlaying = !v.paused; v.pause(); return wasPlaying })()'
      )
      .then((r) => !!r)
      .catch(() => false)
  }, [])

  const playGuestVideo = useCallback((): void => {
    wvRef.current
      ?.executeJavaScript('(() => { const v = document.querySelector("video"); if (v) void v.play() })()')
      .catch(() => {})
  }, [])

  /** 等暂停前的播放状态落定后再决定是否恢复；期间被新的悬停/弹窗接管则不恢复 */
  const resumeWhenSettled = useCallback(
    (wasPlaying: Promise<boolean>): void => {
      pendingResumeRef.current = wasPlaying
      void wasPlaying.then((was) => {
        if (pendingResumeRef.current !== wasPlaying) return
        pendingResumeRef.current = null
        if (was && !hoverPauseRef.current && !popupOpenRef.current) playGuestVideo()
      })
    },
    [playGuestVideo]
  )

  /** 暂停 guest 视频；若上一轮恢复尚未结算，接管它（任一在播即视为原本在播） */
  const pauseTakingOverPending = useCallback((): Promise<boolean> => {
    const pending = pendingResumeRef.current
    pendingResumeRef.current = null
    const paused = pauseGuestVideo()
    return pending ? Promise.all([pending, paused]).then(([a, b]) => a || b) : paused
  }, [pauseGuestVideo])

  /**
   * 打开翻译弹窗；首次打开时暂停视频并记住播放状态。
   * 若悬停字幕已把视频暂停（取词场景），以悬停前的播放状态为准。
   */
  const openSelection = useCallback(
    (sel: WordSelection): void => {
      popupFromHoverRef.current = false // 点击/划选路径：弹窗为常驻，不随鼠标离开关闭
      const firstOpen = !popupOpenRef.current
      popupOpenRef.current = true
      setSelection(sel)
      setPopupTime(timeRef.current)
      if (!firstOpen) return
      if (hoverPauseRef.current) {
        resumeOnCloseRef.current = hoverWasPlayingRef.current ?? Promise.resolve(false)
        return
      }
      // 直接保存 promise：弹窗在暂停往返返回前就被关掉时也能正确恢复
      resumeOnCloseRef.current = pauseTakingOverPending()
    },
    [pauseTakingOverPending]
  )

  /** 悬停取词：悬停 300ms 弹翻译（与点击同一弹窗、同一暂停逻辑）；标记为悬停弹出，离开字幕自动关 */
  const hoverWord = useCallback(
    (word: string, rect: DOMRect, sentence: string): void => {
      openSelection({ text: word, rect, sentence })
      popupFromHoverRef.current = true
      // 词间移动重开弹窗时取消可能存在的关闭倒计时
      if (hoverCloseTimerRef.current) {
        window.clearTimeout(hoverCloseTimerRef.current)
        hoverCloseTimerRef.current = null
      }
    },
    [openSelection]
  )

  /**
   * 关闭翻译弹窗；只有打开前在播的视频才恢复播放。
   * 关闭时结算悬停状态：鼠标仍停在字幕上则转为悬停暂停，离开字幕时再恢复。
   */
  const closeSelection = useCallback((): void => {
    if (!popupOpenRef.current) return
    popupOpenRef.current = false
    setSelection(null)
    const shouldResume = resumeOnCloseRef.current ?? Promise.resolve(false)
    resumeOnCloseRef.current = null
    const stillHovering = !!document.querySelector('.caption-line:hover')
    hoverPauseRef.current = stillHovering
    if (stillHovering) {
      hoverWasPlayingRef.current = shouldResume
      return
    }
    hoverWasPlayingRef.current = null
    resumeWhenSettled(shouldResume)
  }, [resumeWhenSettled])

  /** 悬停到字幕：暂停播放，方便取词（弹窗已打开时不重复处理） */
  const onCaptionEnter = useCallback((): void => {
    // 移回字幕：取消悬停弹窗的关闭倒计时
    if (hoverCloseTimerRef.current) {
      window.clearTimeout(hoverCloseTimerRef.current)
      hoverCloseTimerRef.current = null
    }
    if (popupOpenRef.current || hoverPauseRef.current) return
    hoverPauseRef.current = true
    // 保存 promise 而非等它返回再写：mouseleave 可能先于暂停往返到达
    hoverWasPlayingRef.current = pauseTakingOverPending()
  }, [pauseTakingOverPending])

  /** 离开字幕：恢复播放；弹窗打开时保持暂停，等弹窗关闭统一结算。
   *  悬停触发的弹窗：离开字幕 400ms 后自动关闭并恢复播放（移入弹窗则取消） */
  const onCaptionLeave = useCallback((): void => {
    if (popupOpenRef.current) {
      if (popupFromHoverRef.current) {
        if (hoverCloseTimerRef.current) window.clearTimeout(hoverCloseTimerRef.current)
        hoverCloseTimerRef.current = window.setTimeout(() => {
          hoverCloseTimerRef.current = null
          if (!popupHoverRef.current) closeSelection()
        }, 400)
      }
      return
    }
    if (!hoverPauseRef.current) return
    hoverPauseRef.current = false
    const wasPlaying = hoverWasPlayingRef.current ?? Promise.resolve(false)
    hoverWasPlayingRef.current = null
    resumeWhenSettled(wasPlaying)
  }, [resumeWhenSettled, closeSelection])

  useEffect(() => {
    api.getWebviewPreloadPath().then(setPreloadPath)
  }, [])

  // 字幕浮层透明度/字号/字体、中文字幕开关与主题：从设置加载，设置保存后即时刷新
  useEffect(() => {
    const load = (): void => {
      api.settingsGet().then((s) => {
        setCaptionOpacity(s.captionOpacity ?? 0.72)
        setShowCaptions(s.showCaptions ?? true)
        setShowZh(s.showZhSubtitle ?? false)
        setTheme(s.theme ?? 'night')
        setCaptionFontSize(s.captionFontSize ?? 20)
        setCaptionFont(s.captionFont ?? 'default')
        setCaptionZhSize(s.captionZhSize ?? 16)
        setCaptionWeight(s.captionWeight ?? 400)
        setCaptionShadow(s.captionShadow ?? true)
        setCaptionTexture(s.captionTexture ?? 'solid')
        setCaptionPosition(normalizeCaptionPosition(s.captionPosition))
        setHoverTranslate(s.hoverTranslate ?? false)
      })
    }
    load()
    window.addEventListener(SETTINGS_CHANGED_EVENT, load)
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, load)
  }, [setShowZh])

  // 生词本：加载一次，增删生词后（含生词本页删除）经事件刷新
  useEffect(() => {
    const load = (): void => {
      api
        .vocabList()
        .then((list: VocabItem[]) => setVocabList(list))
        .catch(() => {})
    }
    load()
    window.addEventListener(VOCAB_CHANGED_EVENT, load)
    return () => window.removeEventListener(VOCAB_CHANGED_EVENT, load)
  }, [])

  // 提取任务序号：快速连切视频时作废旧请求，旧结果不得覆盖新视频状态
  const extractJobRef = useRef(0)
  useEffect(() => () => { extractJobRef.current++ }, [])

  const extract = useCallback(
    async (wv: WebviewTag, videoId: string): Promise<void> => {
      const job = ++extractJobRef.current
      const isCurrent = (): boolean => extractJobRef.current === job
      setExtracting(true)
      try {
        // The player owns subtitle loading, so favorites, curated cards and direct URLs behave alike.
        const cached = await loadAvailableCaptions({
          readCache: () => api.captionsGetCache(videoId),
          readRemote: async () => {
            const auth = await api.authGet()
            if (!auth || !isCurrent()) return null
            const en = await fetchProCues(auth.token, videoId)
            if (!en.length || !isCurrent()) return null
            const favorite = (await api.favList() as Favorite[]).find(item => item.videoId === videoId)
            const entry = {
              title: favorite?.title ?? '', channel: favorite?.channel ?? '', duration: favorite?.duration,
              ytCategory: favorite?.ytCategory, en, zh: null, touchedAt: Date.now()
            }
            void api.captionsPutCache(videoId, entry).catch(() => {})
            return entry
          },
          isCurrent
        })
        if (extractJobRef.current !== job) return
        if (cached) {
          const favorite = await api.favIs(videoId).catch(() => false)
          if (!isCurrent()) return
          loadZhNative(cached.zh ?? [])
          setVideo({ videoId, title: cached.title, channel: cached.channel, duration: cached.duration, avatar: cached.avatar, category: cached.ytCategory })
          setHasCaptions(cached.en.length > 0)
          setCues(cached.en)
          setIsFav(favorite)
          return
        }
        for (let attempt = 0; attempt < 3; attempt++) {
          if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 1200 * attempt))
          if (!isCurrent()) return
          try {
            const res = await wv.executeJavaScript(EXTRACT_SCRIPT)
            if (extractJobRef.current !== job) return
            if (res?.ok && res.videoId === videoId) {
              // 字幕正文走主进程抓取（guest 里会被 YouTube 拖慢 35s+），英中两路并行
              let zhUrl: string | null = res.zhBaseUrl ?? null
              if (!zhUrl && res.enBaseUrl) {
                const u = new URL(res.enBaseUrl)
                u.searchParams.set('tlang', 'zh-Hans') // 无自带中文轨时用 YouTube 机翻轨
                zhUrl = u.toString()
              }
              const [enText, zhText] = await Promise.all([
                res.enBaseUrl ? api.captionsFetchText(res.enBaseUrl) : Promise.resolve(null),
                zhUrl ? api.captionsFetchText(zhUrl) : Promise.resolve(null)
              ])
              if (extractJobRef.current !== job) return
              const parsed = parseCaptionText(enText)
              if (!parsed.length && attempt < 2) continue
              if (res.hasCaptions && parsed.length === 0) {
                console.warn('[ytensub] 字幕解析为空')
              }
              const zhParsed = parseCaptionText(zhText)
              loadZhNative(zhParsed)
              setVideo({ videoId: res.videoId, title: res.title, channel: res.channel, duration: res.duration, avatar: res.channelAvatar, category: res.ytCategory })
              setHasCaptions(res.hasCaptions)
              setCues(parsed)
              const favorite = await api.favIs(res.videoId).catch(() => false)
              if (!isCurrent()) return
              setIsFav(favorite)
              // 写入本地缓存：下次打开同视频秒出（空字幕不写，留给下次重试）
              void api
                .captionsPutCache(res.videoId, {
                  title: res.title,
                  channel: res.channel,
                  duration: res.duration,
                  avatar: res.channelAvatar,
                  ytCategory: res.ytCategory,
                  en: parsed,
                  zh: zhParsed.length > 0 ? zhParsed : null
                })
                .catch(() => {})
              return
            } else {
              if (extractJobRef.current !== job) return
              if (attempt < 2) continue
              setVideo(null)
              setCues([])
              resetZh()
            }
          } catch {
            if (extractJobRef.current !== job) return
            if (attempt < 2) continue
            setVideo(null)
            setCues([])
            resetZh()
          }
        }
      } finally {
        // 只有当前任务能清除提取状态（已被新视频作废的旧任务不碰）
        if (extractJobRef.current === job) setExtracting(false)
      }
    },
    [resetZh, loadZhNative]
  )

  /** Esc：先关翻译弹窗，其次退出应用级全屏。宿主与 guest 的按键都会走到这里，两次调用幂等 */
  const handleEscape = useCallback((): void => {
    if (popupOpenRef.current) closeSelection()
    else if (fsModeRef.current) exitFs()
  }, [closeSelection, exitFs, fsModeRef])

  /** 跳转到指定时间并播放 */
  const seek = useCallback((t: number): void => {
    wvRef.current?.executeJavaScript(
      `(() => { const v = document.querySelector("video"); if (v) { v.currentTime = ${JSON.stringify(t)}; void v.play(); } })()`
    )
  }, [])

  // 切句、单句循环、倍速与播放 / 暂停：共用的句子控制器，guest 时钟经 onTick 驱动循环回跳
  const port: PlayerPort = {
    seek,
    togglePlay: () => {
      wvRef.current
        ?.executeJavaScript(TOGGLE_PLAY_SCRIPT)
        .then((hasVideo) => {
          // 首页 / 搜索页没有视频，切换落空：播放键回到"播放"（视频页由时钟 tick 校正）
          if (!hasVideo) onTick({ time: timeRef.current, paused: true })
        })
        .catch(() => {})
    },
    setRate: (rate) => {
      wvRef.current?.executeJavaScript(rateScript(rate)).catch(() => {})
    }
  }
  const controls = useSentenceControls(cues, port)
  const { onTick, newVideo, toggleLoop, toggleSlow, seekTo } = controls
  // 上一次 page 消息的视频：换视频时控制器关循环、倍速回到 1×
  const pageVideoIdRef = useRef<string | null | undefined>(undefined)
  // 还没进视频页：播放键显示"播放"（控制器默认按在播处理）
  useEffect(() => {
    onTick({ time: 0, paused: true })
  }, [onTick])

  /** 按当前时钟重算当前句；只有序号变化才 setState（页面隐藏时不算，回到页面再补算） */
  const syncActiveIdx = useCallback((): void => {
    const idx = findActiveCueIndex(cuesRef.current, timeRef.current)
    if (idx === activeIdxRef.current) return
    activeIdxRef.current = idx
    setActiveIdx(idx)
  }, [])
  useEffect(() => {
    cuesRef.current = cues
    syncActiveIdx()
  }, [cues, syncActiveIdx])
  useEffect(() => {
    if (isActive) syncActiveIdx()
  }, [isActive, syncActiveIdx])

  // webview attach 并 dom-ready 之前调用 loadURL/getURL 会同步抛错：先排队，dom-ready 后补发
  const wvReadyRef = useRef(false)
  const pendingUrlRef = useRef<string | null>(null)
  const loadInWebview = useCallback((url: string): void => {
    const wv = wvRef.current
    if (!wv) {
      setSrc(url) // webview 尚未挂载：作为初始地址
      return
    }
    if (!wvReadyRef.current) {
      pendingUrlRef.current = url
      return
    }
    try {
      void wv.loadURL(url).catch(() => {})
    } catch {
      pendingUrlRef.current = url
    }
  }, [])

  // "打开视频"命令：nonce 变化即加载（同一视频中途被 YouTube 内导航带走后再次打开也生效）。
  // 走 loadURL 而非重挂载 webview，保留 webview 的后退/前进历史
  const handledOpenRef = useRef<string | null>(openNonce)
  useEffect(() => {
    if (!openNonce || handledOpenRef.current === openNonce) return
    handledOpenRef.current = openNonce
    const url = browseUrlFromParams(searchParams)
    closeSelection()
    const wv = wvRef.current
    if (wv && wvReadyRef.current) {
      // 目标视频正显示在 webview 里（且没指定起播时间）：保持原样，不打断播放
      try {
        const cur = new URL(wv.getURL())
        const target = new URL(url)
        const vid = target.searchParams.get('v')
        if (vid && !target.searchParams.get('t') && cur.pathname === '/watch' && cur.searchParams.get('v') === vid) return
      } catch {
        /* 取不到当前地址：照常加载 */
      }
    }
    setAddressInput(url)
    loadInWebview(url)
  }, [openNonce, searchParams, closeSelection, loadInWebview])

  // 原声片段播放（跟读页通过 guest-audio 桥调用）：seek 到句首播放，定时到句尾暂停
  const segmentTimerRef = useRef<number | null>(null)
  const pendingSegmentRef = useRef<{ videoId: string; start: number; dur: number } | null>(null)

  const playSegmentNow = useCallback(
    (start: number, dur: number): void => {
      const wv = wvRef.current
      if (!wv) return
      // 经控制器跳转：单句循环开着时随之改循环这一句，不会被拉回原来那句
      seekTo(start)
      if (segmentTimerRef.current) window.clearTimeout(segmentTimerRef.current)
      segmentTimerRef.current = window.setTimeout(() => {
        segmentTimerRef.current = null
        wv
          .executeJavaScript('(() => { const v = document.querySelector("video"); if (v) v.pause() })()')
          .catch(() => {})
      }, Math.max(0.3, dur) * 1000)
    },
    [seekTo]
  )

  const stopSegment = useCallback((): void => {
    if (segmentTimerRef.current) {
      window.clearTimeout(segmentTimerRef.current)
      segmentTimerRef.current = null
    }
    wvRef.current
      ?.executeJavaScript('(() => { const v = document.querySelector("video"); if (v) v.pause() })()')
      .catch(() => {})
  }, [])

  // 注册原声桥：当前视频相符直接播，否则先加载目标视频（page 消息回来后播待发片段）
  useEffect(
    () =>
      registerGuestAudio({
        playSegment: (vid, start, dur) => {
          if (video?.videoId === vid) {
            playSegmentNow(start, dur)
          } else {
            pendingSegmentRef.current = { videoId: vid, start, dur }
            loadInWebview(`https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`)
          }
        },
        stop: stopSegment
      }),
    [video?.videoId, playSegmentNow, stopSegment, loadInWebview]
  )

  // webview 事件接线（ipc-message / dom-ready / 原生全屏拦截）
  useEffect(() => {
    const wv = wvRef.current
    if (!wv) return
    const onMsg = (e: Event): void => {
      const ev = e as unknown as { channel: string; args: HostMessage[] }
      if (ev.channel !== 'ytensub') return
      const msg = ev.args[0]
      if (msg.kind === 'page') {
        if (msg.url) setAddressInput(msg.url)
        applyGuestTheme(themeRef.current) // SPA 导航后重新断言主题
        const pageVideoId = msg.videoId ?? null
        if (pageVideoId !== pageVideoIdRef.current) {
          pageVideoIdRef.current = pageVideoId
          newVideo()
        }
        if (msg.videoId) {
          void extract(wv, msg.videoId)
          // 跟读页请求的原声片段：等的就是这个视频，加载完成后补播
          const pending = pendingSegmentRef.current
          if (pending && pending.videoId === msg.videoId) {
            pendingSegmentRef.current = null
            window.setTimeout(() => playSegmentNow(pending.start, pending.dur), 1200)
          }
        } else {
          extractJobRef.current++ // 离开视频页：作废进行中的提取任务
          setExtracting(false)
          setVideo(null)
          setCues([])
          resetZh()
          onTick({ time: 0, paused: true }) // 非视频页不再上报时钟：播放键回到"播放"
        }
      } else if (msg.kind === 'time' && typeof msg.time === 'number') {
        timeRef.current = msg.time
        // 当前句序号只在换句时重渲染；浏览页隐藏（display:none）时不算，切回时补算
        if (isActiveRef.current) syncActiveIdx()
        // 句子控制器：单句循环回跳、句子进度、倍速与播放状态。页面隐藏时循环照常生效，
        // 句子进度变化（每换一句）仍会让隐藏的页面重渲染一次
        onTick({
          time: msg.time,
          rate: typeof msg.rate === 'number' ? msg.rate : undefined,
          paused: typeof msg.paused === 'boolean' ? msg.paused : undefined
        })
      } else if (msg.kind === 'key') {
        // webview 聚焦时 R / S 只进 guest，由 preload 转发回来（仅浏览页激活时响应）
        if (!isActiveRef.current) return
        if (msg.key === 'r') toggleLoop()
        else if (msg.key === 's') toggleSlow()
      } else if (msg.kind === 'guest-mousedown') {
        closeSelection()
      } else if (msg.kind === 'esc') {
        // webview 获得焦点时按键只进 guest，由 preload 转发回来
        handleEscape()
      } else if (msg.kind === 'word' && msg.text && msg.rect) {
        // guest 页面划词（评论区等）：guest 视口坐标 + webview 在宿主中的偏移 = 宿主坐标
        if (!videoRef.current) return // 首页/搜索页划词：无视频语境，不弹翻译
        const wvBox = wv.getBoundingClientRect()
        const r = msg.rect
        openSelection({
          text: msg.text,
          sentence: msg.sentence || msg.text,
          rect: new DOMRect(wvBox.left + r.x, wvBox.top + r.y, r.width, r.height)
        })
      }
    }
    // 隐藏 YouTube 原生字幕 + 应用级全屏的播放器样式（同时隐藏会遮挡播放器的页面元素）；
    // guest 页面滚动条样式由 useGuestTheme 按主题注入
    const onDomReady = (): void => {
      wvReadyRef.current = true
      // webview 就绪前收到的打开命令：此时补发
      const pendingUrl = pendingUrlRef.current
      if (pendingUrl) {
        pendingUrlRef.current = null
        loadInWebview(pendingUrl)
      }
      wv
        .insertCSS(
          '.caption-window, .ytp-caption-window-container { display: none !important; }' +
            'body.el-fs #movie_player { position: fixed !important; inset: 0 !important; z-index: 2147483646 !important; width: 100vw !important; height: 100vh !important; background: #000 !important; }' +
            'body.el-fs .html5-video-container, body.el-fs #movie_player video { width: 100% !important; height: 100% !important; }' +
            'body.el-fs #secondary, body.el-fs #chat, body.el-fs #masthead-container { display: none !important; }'
        )
        .catch(() => {})
      // 整页加载后同步应用主题（SPA 导航不触发 dom-ready，由 page 消息覆盖）
      applyGuestTheme(themeRef.current)
    }
    // 原生全屏会把 webview 扩展到整个窗口、盖住宿主层的字幕浮层，
    // 因此立即退出原生全屏，改为应用级全屏
    const onEnterFs = (): void => {
      fsIgnoreLeaveRef.current = true
      wv
        .executeJavaScript('if (document.fullscreenElement) void document.exitFullscreen()')
        .catch(() => {})
      enterFs()
    }
    const onLeaveFs = (): void => {
      if (fsIgnoreLeaveRef.current) {
        fsIgnoreLeaveRef.current = false
        return
      }
      exitFs()
    }
    wv.addEventListener('ipc-message', onMsg)
    wv.addEventListener('dom-ready', onDomReady)
    wv.addEventListener('enter-html-full-screen', onEnterFs)
    wv.addEventListener('leave-html-full-screen', onLeaveFs)
    return () => {
      wv.removeEventListener('ipc-message', onMsg)
      wv.removeEventListener('dom-ready', onDomReady)
      wv.removeEventListener('enter-html-full-screen', onEnterFs)
      wv.removeEventListener('leave-html-full-screen', onLeaveFs)
    }
  }, [
    extract,
    preloadPath,
    closeSelection,
    openSelection,
    enterFs,
    exitFs,
    handleEscape,
    resetZh,
    applyGuestTheme,
    themeRef,
    fsIgnoreLeaveRef,
    playSegmentNow,
    syncActiveIdx,
    loadInWebview,
    onTick,
    newVideo,
    toggleLoop,
    toggleSlow
  ])

  // Escape：先关翻译弹窗，其次退出应用级全屏（仅浏览页激活时响应）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!isActiveRef.current) return
      if (e.key !== 'Escape') return
      handleEscape()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [handleEscape])

  // 播控快捷键（宿主侧）：Space 播放/暂停，←/→ 快退快进 5s，↑/↓ 上/下一句，R 单句循环，S 慢放。
  // 仅浏览页激活时生效；webview 聚焦时按键进 guest（R / S 由 preload 转发），输入框/按钮聚焦时不劫持
  useWatchShortcuts({
    active: isActive,
    handlers: {
      'toggle-play': controls.togglePlay,
      // 经控制器跳转：单句循环开着时随之改循环落点那句
      'back-5': () => seekTo(Math.max(0, timeRef.current - 5)),
      'forward-5': () => seekTo(timeRef.current + 5),
      prev: controls.prev,
      next: controls.next,
      'toggle-loop': toggleLoop,
      'toggle-slow': toggleSlow
    }
  })

  /** 导出双语字幕（SRT）：英文行 + 当前中文行（如有）。引用稳定，字幕面板 memo 才有效 */
  const videoTitle = video?.title
  const videoId = video?.videoId
  const exportSubs = useCallback(async (): Promise<void> => {
    if (cues.length === 0) return
    const saved = await api
      .saveTextFile({
        defaultName: `${videoTitle || videoId || 'subtitles'}.srt`,
        content: toBilingualSrt(cues, showZh ? zhLines : null),
        filterName: 'SRT 字幕',
        ext: 'srt'
      })
      .catch(() => null)
    if (saved) toast('已导出')
  }, [cues, showZh, zhLines, videoTitle, videoId])

  // 标题栏（地址栏、星标、右栏开关）：状态经 browse-bridge 发布给标题栏
  const hasVideo = video !== null
  useEffect(() => {
    publishBrowseBar({ url: addressInput, title: videoTitle ?? '', hasVideo, isFav })
  }, [addressInput, videoTitle, hasVideo, isFav])

  // 右栏开关：状态与操作按页经 browse-bridge 交给标题栏
  useEffect(() => {
    publishSide('browse', sideCollapsed)
  }, [sideCollapsed])
  useEffect(() => {
    registerSideToggle('browse', toggleSide)
    return () => registerSideToggle('browse', null)
  }, [toggleSide])

  // 标题栏按钮的操作：经 videoRef 读最新的 video，只在 loadInWebview 变化时重新注册
  useEffect(() => {
    registerBrowseActions({
      back: () => wvRef.current?.goBack(),
      forward: () => wvRef.current?.goForward(),
      reload: () => wvRef.current?.reload(),
      open: (input) => {
        const url = toUrl(input)
        setAddressInput(url)
        loadInWebview(url)
      },
      removeFav: async () => {
        const video = videoRef.current
        if (!video) return
        await api.favRemove(video.videoId)
        setIsFav(false)
      },
      addToFolder: async (folderId) => {
        const video = videoRef.current
        if (!video) return
        await api.favAdd({
          videoId: video.videoId,
          title: video.title,
          channel: video.channel,
          thumbnail: `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`,
          folderId,
          duration: video.duration,
          avatar: video.avatar,
          ytCategory: video.category
        })
        setIsFav(true)
      }
    })
    return () => registerBrowseActions(null)
  }, [loadInWebview])

  // 清空字幕与重置序号是两次渲染：中间那次不能把旧序号交给子组件
  const safeActiveIdx = activeIdx < cues.length ? activeIdx : -1
  return (
    <div className="browse-page flex h-full flex-col">
      <div className="browse-body flex min-h-0 flex-1 [&.sidebar-resizing]:w-(--browse-body-width) [&.sidebar-resizing]:flex-auto">
        <div className="video-wrap relative flex min-w-0 flex-1">
          {preloadPath && (
            <webview
              ref={(el) => {
                wvRef.current = el as unknown as WebviewTag | null
              }}
              src={src}
              preload={preloadPath}
              className="webview min-w-0 flex-1"
            />
          )}
          <CaptionOverlay
            cues={cues}
            activeIdx={safeActiveIdx}
            hidden={!showCaptions}
            opacity={captionOpacity}
            fontSize={captionFontSize}
            zhSize={captionZhSize}
            fontFamily={captionFontCss(captionFont)}
            weight={captionWeight}
            shadow={captionShadow}
            texture={captionTexture}
            showZh={showZh}
            zhLines={zhLines}
            knownWords={vocabWords}
            savedTranslations={savedTranslations}
            onWordSelect={openSelection}
            onWordHover={hoverTranslate ? hoverWord : undefined}
            onCaptionEnter={onCaptionEnter}
            onCaptionLeave={onCaptionLeave}
            position={captionPosition}
            onPositionChange={saveCaptionPosition}
          />
        </div>
        <SidePane
          collapsed={sideCollapsed}
          width={sideWidth}
          onResizeStart={startSideResize}
          tab={sideTab}
          onTabChange={(v) => setSideTab(v as SideTab)}
          ariaLabel="观看页右栏"
          tabs={[
            {
              value: 'subs',
              label: '字幕',
              content: (
                <SubtitlePanel
                  cues={cues}
                  windowed
                  activeIdx={safeActiveIdx}
                  hasCaptions={hasCaptions}
                  onSeek={seekTo}
                  onWordSelect={openSelection}
                  onWordHover={hoverTranslate ? hoverWord : undefined}
                  showZh={showZh}
                  zhLines={zhLines}
                  zhLoading={zhLoading}
                  onShowZhChange={toggleZh}
                  knownWords={vocabWords}
                  savedTranslations={savedTranslations}
                  hasZhNative={hasZhNative}
                  zhOffset={zhOffset}
                  onZhOffset={adjustZhOffset}
                  onExport={exportSubs}
                  loading={extracting}
                />
              )
            },
            {
              value: 'vocab',
              label: '本片生词',
              content: <VideoVocabTab items={thisVideoVocab} onSeek={seekTo} onOpenWord={openSelection} />
            },
            { value: 'favs', label: '收藏夹', content: <FavoritesTab /> }
          ]}
          // 切句条：固定在右栏底部，三个页签共用
          footer={<SentenceBar controls={controls} disabled={cues.length === 0} />}
        />
      </div>
      {selection && video && (
        <TranslatePopup
          key={selection.text}
          text={selection.text}
          rect={selection.rect}
          sentence={selection.sentence}
          video={{ videoId: video.videoId, title: video.title }}
          time={popupTime}
          savedItem={findSavedByLemma(vocabList, selection.text)}
          occurrences={occurrences}
          onClose={closeSelection}
          onEnter={() => {
            // 移入弹窗：取消悬停弹窗的关闭倒计时
            popupHoverRef.current = true
            if (hoverCloseTimerRef.current) {
              window.clearTimeout(hoverCloseTimerRef.current)
              hoverCloseTimerRef.current = null
            }
          }}
          onLeave={() => {
            popupHoverRef.current = false
            // 悬停弹窗且鼠标既不在字幕也不在弹窗上：关闭
            if (popupFromHoverRef.current && !document.querySelector('.caption-line:hover')) {
              closeSelection()
            }
          }}
        />
      )}
      {fsMode && (
        <div className="ui-v2 fixed top-3 right-3 z-[200]">
          <button
            type="button"
            className="fs-exit inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-line bg-glass px-3 text-[13px] text-fg opacity-80 shadow-[0_4px_16px_rgba(0,0,0,0.25)] outline-none transition-opacity duration-150 hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4"
            onClick={exitFs}
          >
            <Minimize />
            退出全屏 (Esc)
          </button>
        </div>
      )}
    </div>
  )
}
