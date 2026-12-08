import {
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
} from 'react'
import { Button, TextInput } from '@mantine/core'
import { formatSubtitleGloss } from '../../../shared/subtitle-gloss'
import {
  Cue,
  parseExternalSubtitle,
  toBilingualSrt
} from '../../../shared/captions'
import type { PlayerPort } from '../../../shared/sentence-nav'
import type { LocalVideoFile, OnlineSubtitleCandidate } from '../../../shared/local-media'
import { formatSubtitleSearchQuery } from '../../../shared/local-media'
import type { CaptionPosition, CaptionTexture, VocabItem } from '../../../shared/types'
import { toast } from 'sonner'
import { api, SETTINGS_CHANGED_EVENT, VOCAB_CHANGED_EVENT } from '../api'
import { captionFontCss } from '../caption-fonts'
import { countOccurrences } from '../../../shared/word-tags'
import { findSavedByLemma, lemmatize, toKnownLemmas, useLemmaVersion } from '../lemma'
import { mapsEqual, setsEqual, useStableByContent } from '../lib/stable'
import CaptionOverlay from '../components/CaptionOverlay'
import { normalizeCaptionPosition } from '../lib/caption-position'
import SubtitlePanel, { WordSelection } from '../components/SubtitlePanel'
import { SentenceBar } from '../components/watch/SentenceBar'
import TranslatePopup from '../components/TranslatePopup'
import LocalPlaylist from '../components/LocalPlaylist'
import PlayerIconButton from '../components/PlayerIconButton'
import FolderOpenIcon from '../components/icons/FolderOpenIcon'
import CaptionIcon from '../components/icons/CaptionIcon'
import SearchIcon from '../components/icons/SearchIcon'
import FullscreenIcon from '../components/icons/FullscreenIcon'
import { publishSide, registerSideToggle } from '../lib/browse-bridge'
import { useSidePanel } from '../hooks/useSidePanel'
import { useZhSubtitles } from '../hooks/useZhSubtitles'
import { useLocalAudioFallback } from '../hooks/useLocalAudioFallback'
import { useSentenceControls } from '../hooks/useSentenceControls'
import { useWatchShortcuts } from '../hooks/useWatchShortcuts'

function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+': Error: /, '')
}

function fileSize(bytes: number): string {
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

/** 桌面端本地视频播放器，选中的在线字幕自动保存到视频目录的 dSub 文件夹。 */
export default function LocalPage({ isActive = true, openRequest }: {
  isActive?: boolean
  openRequest?: { downloadedVideo: LocalVideoFile; downloadRequest: string }
}): JSX.Element {
  const openedDownloadRef = useRef<string | null>(null)
  const activeRef = useRef(isActive)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const videoWrapRef = useRef<HTMLDivElement | null>(null)
  const resumeOnCloseRef = useRef(false)
  const hoverPausedRef = useRef(false)
  const popupOpenRef = useRef(false)
  const popupFromHoverRef = useRef(false)
  const popupHoverRef = useRef(false)
  const captionHoverRef = useRef(false)
  const hoverCloseTimerRef = useRef<number | null>(null)
  const videoClickTimerRef = useRef<number | null>(null)
  const clickPlaybackRef = useRef<{ video: HTMLVideoElement; paused: boolean } | null>(null)
  const pendingSeekRef = useRef<number | null>(null)
  const currentMediaRef = useRef<LocalVideoFile | null>(null)
  const videoOpenRequestRef = useRef(0)
  const [openingVideoPath, setOpeningVideoPath] = useState<string | null>(null)
  const [playlistActions, setPlaylistActions] = useState<HTMLSpanElement | null>(null)
  const [playlistRefresh, setPlaylistRefresh] = useState<HTMLSpanElement | null>(null)
  const { sideTab, setSideTab, sideCollapsed, toggleSide, sideWidth, startSideResize } =
    useSidePanel('ytensub:local-side')
  // 右栏开关交给标题栏的「右栏」按钮
  useEffect(() => {
    publishSide('local', sideCollapsed)
  }, [sideCollapsed])
  useEffect(() => {
    registerSideToggle('local', toggleSide)
    return () => registerSideToggle('local', null)
  }, [toggleSide])
  const [media, setMedia] = useState<LocalVideoFile | null>(null)
  const [query, setQuery] = useState('')
  const [cues, setCues] = useState<Cue[]>([])
  const [subtitleName, setSubtitleName] = useState('')
  const [subtitleOffset, setSubtitleOffset] = useState(0)
  const [time, setTime] = useState(0)
  const [searching, setSearching] = useState(false)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [candidates, setCandidates] = useState<OnlineSubtitleCandidate[]>([])
  const [resultsExpanded, setResultsExpanded] = useState(false)
  const [status, setStatus] = useState('选择一集本地视频开始学习')
  const [selection, setSelection] = useState<WordSelection | null>(null)
  const occurrences = useMemo(
    () => (selection ? countOccurrences(cues, selection.text, lemmatize) : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cues, selection?.text]
  )
  const [vocabList, setVocabList] = useState<VocabItem[]>([])
  const [captionOpacity, setCaptionOpacity] = useState(0.72)
  const [showCaptions, setShowCaptions] = useState(true)
  const [hoverTranslate, setHoverTranslate] = useState(false)
  const [captionFontSize, setCaptionFontSize] = useState(20)
  const [captionZhSize, setCaptionZhSize] = useState(16)
  const [captionFont, setCaptionFont] = useState('default')
  const [captionWeight, setCaptionWeight] = useState(400)
  const [captionShadow, setCaptionShadow] = useState(true)
  const [captionTexture, setCaptionTexture] = useState<CaptionTexture>('solid')
  const [captionPosition, setCaptionPosition] = useState<CaptionPosition | null>(null)
  const saveCaptionPosition = useCallback((p: CaptionPosition | null): void => {
    setCaptionPosition(p)
    void api.settingsSet({ captionPosition: p })
  }, [])
  const [localVolume, setLocalVolume] = useState(1)
  const [localMuted, setLocalMuted] = useState(false)
  const [playbackRequested, setPlaybackRequested] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const audioState = useLocalAudioFallback(videoRef, media?.url ?? null, playbackRequested)

  const shiftedCues = useMemo(
    () => cues.map((cue) => ({ ...cue, start: Math.max(0, cue.start + subtitleOffset) })),
    [cues, subtitleOffset]
  )
  // 词形库延迟加载完成后重算；内容不变时沿用旧引用，字幕行 memo 不因生词广播全部失效
  const lemmaVersion = useLemmaVersion()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- lemmaVersion：词形库就绪后重算
  const knownLemmas = useMemo(() => toKnownLemmas(vocabList), [vocabList, lemmaVersion])
  const glossMap = useMemo(
    () => new Map(vocabList.map((item) => [lemmatize(item.text), formatSubtitleGloss(item.translation)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 同上
    [vocabList, lemmaVersion]
  )
  const knownWords = useStableByContent(knownLemmas, setsEqual)
  const savedTranslations = useStableByContent(glossMap, mapsEqual)
  const {
    showZh,
    setShowZh,
    zhLines,
    zhLoading,
    toggleZh,
    resetZh,
    hasZhNative,
    zhOffset,
    adjustZhOffset
  } = useZhSubtitles(shiftedCues)

  // 视频还没加载（未开始播放）时先开始播放，加载后再跳
  const seek = useCallback((nextTime: number): void => {
    const target = Math.max(0, nextTime)
    const video = videoRef.current
    if (!video || video.readyState === 0) {
      pendingSeekRef.current = target
      setPlaybackRequested(true)
      return
    }
    video.currentTime = target
    setTime(video.currentTime)
  }, [])

  // 切句、单句循环、倍速与播放 / 暂停：与观看页共用的句子控制器，<video> 事件经 onTick 驱动
  const port: PlayerPort = {
    seek,
    togglePlay: () => {
      const video = videoRef.current
      // 未开始播放：等同点"开始播放"
      if (!video) {
        if (currentMediaRef.current) setPlaybackRequested(true)
        return
      }
      // 用户亲手切换（同单击画面）：取消悬停取词 / 查词卡挂起的自动恢复
      hoverPausedRef.current = false
      resumeOnCloseRef.current = false
      if (video.paused) void video.play().catch(() => {})
      else video.pause()
    },
    setRate: (rate) => {
      if (videoRef.current) videoRef.current.playbackRate = rate
    }
  }
  const controls = useSentenceControls(shiftedCues, port)
  const { onTick, newVideo } = controls
  // 还没有 <video> 时切句条显示"播放"（控制器默认按在播处理）
  useEffect(() => {
    onTick({ time: 0, paused: true })
  }, [onTick])

  useEffect(() => {
    const videoRequests = videoOpenRequestRef
    const loadSettings = (): void => {
      void api.settingsGet().then((settings) => {
        setCaptionOpacity(settings.captionOpacity ?? 0.72)
        setShowCaptions(settings.showCaptions ?? true)
        setHoverTranslate(settings.hoverTranslate ?? false)
        setShowZh(settings.showZhSubtitle ?? false)
        setCaptionFontSize(settings.captionFontSize ?? 20)
        setCaptionZhSize(settings.captionZhSize ?? 16)
        setCaptionFont(settings.captionFont ?? 'default')
        setCaptionWeight(settings.captionWeight ?? 400)
        setCaptionShadow(settings.captionShadow ?? true)
        setCaptionTexture(settings.captionTexture ?? 'solid')
        setCaptionPosition(normalizeCaptionPosition(settings.captionPosition))
      })
    }
    const loadVocab = (): void => {
      void api.vocabList().then(setVocabList).catch(() => {})
    }
    loadSettings()
    loadVocab()
    window.addEventListener(SETTINGS_CHANGED_EVENT, loadSettings)
    window.addEventListener(VOCAB_CHANGED_EVENT, loadVocab)
    return () => {
      currentMediaRef.current = null
      videoRequests.current++
      window.removeEventListener(SETTINGS_CHANGED_EVENT, loadSettings)
      window.removeEventListener(VOCAB_CHANGED_EVENT, loadVocab)
    }
  }, [setShowZh])

  const cancelHoverClose = useCallback((): void => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current)
      hoverCloseTimerRef.current = null
    }
  }, [])

  const cancelVideoClick = useCallback((): void => {
    if (videoClickTimerRef.current !== null) {
      window.clearTimeout(videoClickTimerRef.current)
      videoClickTimerRef.current = null
    }
  }, [])

  useEffect(() => () => {
    cancelHoverClose()
    cancelVideoClick()
  }, [cancelHoverClose, cancelVideoClick])

  useLayoutEffect(() => {
    activeRef.current = isActive
    if (isActive) return
    // 隐藏页面保留 video 与字幕，只清理可能触发自动恢复的临时交互。
    cancelHoverClose()
    cancelVideoClick()
    clickPlaybackRef.current = null
    popupOpenRef.current = false
    popupFromHoverRef.current = false
    popupHoverRef.current = false
    captionHoverRef.current = false
    hoverPausedRef.current = false
    resumeOnCloseRef.current = false
    setSelection(null)
    videoRef.current?.pause()
    if (document.fullscreenElement === videoWrapRef.current) {
      void document.exitFullscreen().catch(() => {})
    }
  }, [isActive, cancelHoverClose, cancelVideoClick])

  const applySubtitle = useCallback((fileName: string, text: string): boolean => {
    const parsed = parseExternalSubtitle(text)
    if (!parsed.length) {
      setStatus(`无法解析字幕：${fileName}`)
      return false
    }
    setCues(parsed)
    setSubtitleName(fileName)
    setSubtitleOffset(0)
    resetZh()
    setStatus(`已加载 ${parsed.length} 句英文字幕`)
    return true
  }, [resetZh])

  const downloadCandidate = useCallback(async (
    candidate: OnlineSubtitleCandidate,
    target: LocalVideoFile | null = media
  ): Promise<void> => {
    if (!target) return
    setDownloadingId(candidate.id)
    try {
      const subtitle = await api.localDownloadSubtitle(candidate.fileId, target.path)
      if (currentMediaRef.current !== target) return
      if (!applySubtitle(subtitle.fileName, subtitle.text)) return
      setResultsExpanded(false)
      const saved = subtitle.savedPath
        ? '字幕已加载，已自动保存到 dSub 文件夹'
        : `字幕已加载，自动保存失败：${subtitle.saveError ?? '未知错误'}`
      setStatus(saved + (subtitle.remaining !== undefined
        ? `；本日匿名下载剩余 ${subtitle.remaining} 次`
        : ''))
    } catch (error) {
      if (currentMediaRef.current === target) setStatus(errorMessage(error))
    } finally {
      if (currentMediaRef.current === target) setDownloadingId(null)
    }
  }, [applySubtitle, media])

  const searchOnline = useCallback(async (
    target: LocalVideoFile | null = media,
    targetQuery: string = query
  ): Promise<void> => {
    if (!target || searching) return
    setSearching(true)
    setCandidates([])
    setStatus('正在按文件 Hash 与剧集信息搜索英文字幕…')
    try {
      const results = await api.localSearchSubtitles({ ...target, query: targetQuery.trim() || formatSubtitleSearchQuery(target) })
      if (currentMediaRef.current !== target) return
      setCandidates(results)
      setResultsExpanded(results.length > 0)
      if (!results.length) {
        setStatus('没有找到匹配字幕，可修改剧名后重试或选择本地字幕')
        return
      }
      const exact = results.find((item) => item.exactMatch)
      setStatus(exact ? '找到文件 Hash 精确匹配，正在加载…' : `找到 ${results.length} 个候选，请选择版本`)
      if (exact && cues.length === 0) await downloadCandidate(exact, target)
    } catch (error) {
      if (currentMediaRef.current === target) setStatus(errorMessage(error))
    } finally {
      if (currentMediaRef.current === target) setSearching(false)
    }
  }, [cues.length, downloadCandidate, media, query, searching])

  const loadVideo = useCallback(async (picked: LocalVideoFile, autoplay: boolean): Promise<void> => {
    cancelHoverClose()
    cancelVideoClick()
    popupOpenRef.current = false
    popupFromHoverRef.current = false
    popupHoverRef.current = false
    captionHoverRef.current = false
    clickPlaybackRef.current = null
    if (currentMediaRef.current?.path === picked.path && videoRef.current?.readyState) {
      videoRef.current.currentTime = 0
      if (autoplay) void videoRef.current.play()
    }
    currentMediaRef.current = picked
    setMedia(picked)
    setSearching(false)
    setDownloadingId(null)
    setPlaybackRequested(autoplay)
    pendingSeekRef.current = null
    // 新视频：关单句循环、倍速回到 1×；还没开始播放，<video> 的 play 事件会再报告播放状态
    newVideo()
    onTick({ time: 0, paused: true })
    hoverPausedRef.current = false
    resumeOnCloseRef.current = false
    setSelection(null)
    setQuery(formatSubtitleSearchQuery(picked))
    setCues([])
    setCandidates([])
    setResultsExpanded(false)
    setSubtitleName('')
    setSubtitleOffset(0)
    setTime(0)
    resetZh()
    if (picked.sidecarSubtitle) {
      applySubtitle(picked.sidecarSubtitle.fileName, picked.sidecarSubtitle.text)
      return
    }
    const settings = await api.settingsGet()
    if (currentMediaRef.current !== picked) return
    setStatus(settings.openSubtitlesApiKey
      ? '未发现同名字幕；点击“在线找英文字幕”可手动搜索'
      : '未发现同名字幕；可选择本地字幕，或在设置中填写 OpenSubtitles API Key')
  }, [cancelHoverClose, cancelVideoClick, applySubtitle, resetZh, newVideo, onTick])

  useEffect(() => {
    const request = openRequest
    if (!isActive || !request?.downloadedVideo || !request.downloadRequest || openedDownloadRef.current === request.downloadRequest) return
    openedDownloadRef.current = request.downloadRequest
    ++videoOpenRequestRef.current
    void loadVideo(request.downloadedVideo, true).catch((error) => setStatus(errorMessage(error)))
  }, [openRequest, isActive, loadVideo])

  const openVideo = async (): Promise<void> => {
    const request = ++videoOpenRequestRef.current
    setOpeningVideoPath(null)
    try {
      const picked = await api.localPickVideo()
      if (picked && videoOpenRequestRef.current === request) await loadVideo(picked, false)
    } catch (error) {
      if (videoOpenRequestRef.current === request) setStatus(errorMessage(error))
    }
  }

  const openPlaylistVideo = async (filePath: string): Promise<void> => {
    const request = ++videoOpenRequestRef.current
    setOpeningVideoPath(filePath)
    setStatus('正在打开视频…')
    try {
      const picked = await api.localPlaylistOpenVideo(filePath)
      if (videoOpenRequestRef.current === request) await loadVideo(picked, true)
    } catch (error) {
      if (videoOpenRequestRef.current === request) setStatus(`打开视频失败：${errorMessage(error)}`)
    } finally {
      if (videoOpenRequestRef.current === request) setOpeningVideoPath(null)
    }
  }

  const openSubtitle = async (): Promise<void> => {
    const picked = await api.localPickSubtitle()
    if (picked) applySubtitle(picked.fileName, picked.text)
  }

  const openSelection = useCallback((next: WordSelection): void => {
    if (!activeRef.current) return
    cancelHoverClose()
    popupFromHoverRef.current = false
    const video = videoRef.current
    if (!popupOpenRef.current) {
      resumeOnCloseRef.current = video ? !video.paused || hoverPausedRef.current : false
      hoverPausedRef.current = false
      video?.pause()
    }
    popupOpenRef.current = true
    setSelection(next)
  }, [cancelHoverClose])

  const hoverWord = useCallback((word: string, rect: DOMRect, sentence: string): void => {
    if (!activeRef.current) return
    openSelection({ text: word, rect, sentence })
    popupFromHoverRef.current = true
  }, [openSelection])

  const closeSelection = useCallback((): void => {
    cancelHoverClose()
    if (!popupOpenRef.current) return
    popupOpenRef.current = false
    popupFromHoverRef.current = false
    popupHoverRef.current = false
    setSelection(null)
    const shouldResume = resumeOnCloseRef.current
    resumeOnCloseRef.current = false
    if (captionHoverRef.current) {
      hoverPausedRef.current = shouldResume
    } else if (shouldResume && activeRef.current) {
      void videoRef.current?.play().catch(() => {})
    }
  }, [cancelHoverClose])

  // Esc：有查词卡时关闭（仅本页激活时）；全屏交给原生 Esc
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && activeRef.current && popupOpenRef.current) closeSelection()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [closeSelection])

  // 原生控制条自行处理点击；画面单击与双击全屏分别处理。
  const isVideoPicture = (event: MouseEvent<HTMLVideoElement>): boolean => {
    const video = event.currentTarget
    return event.target === video &&
      (event.detail === 0 || event.clientY < video.getBoundingClientRect().bottom - 64)
  }

  const onVideoMouseDown = (event: MouseEvent<HTMLVideoElement>): void => {
    if (!isVideoPicture(event)) return
    // 弹窗的 document mousedown 会关闭并恢复播放，先记住点击时的真实状态。
    clickPlaybackRef.current = { video: event.currentTarget, paused: event.currentTarget.paused }
  }

  const onVideoClick = (event: MouseEvent<HTMLVideoElement>): void => {
    if (!isVideoPicture(event) || event.detail > 1) return
    const video = event.currentTarget
    const paused = clickPlaybackRef.current?.video === video ? clickPlaybackRef.current.paused : video.paused
    clickPlaybackRef.current = null
    cancelVideoClick()
    videoClickTimerRef.current = window.setTimeout(() => {
      videoClickTimerRef.current = null
      if (videoRef.current !== video || !activeRef.current) return
      hoverPausedRef.current = false
      resumeOnCloseRef.current = false
      if (paused) void video.play().catch(() => {})
      else video.pause()
    }, 250)
  }

  useEffect(() => {
    const player = videoWrapRef.current
    const onFullscreenChange = (): void => {
      setIsFullscreen(document.fullscreenElement === player)
      closeSelection()
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange)
      if (document.fullscreenElement === player) void document.exitFullscreen().catch(() => {})
    }
  }, [closeSelection])

  const toggleFullscreen = async (): Promise<void> => {
    const player = videoWrapRef.current
    if (!player) return
    try {
      if (document.fullscreenElement === player) await document.exitFullscreen()
      else await player.requestFullscreen()
    } catch (error) {
      setStatus(`全屏切换失败：${errorMessage(error)}`)
    }
  }

  const onCaptionEnter = (): void => {
    if (!activeRef.current) return
    captionHoverRef.current = true
    cancelHoverClose()
    const video = videoRef.current
    if (!video || video.paused || popupOpenRef.current) return
    hoverPausedRef.current = true
    video.pause()
  }

  const onCaptionLeave = (): void => {
    if (!activeRef.current) return
    captionHoverRef.current = false
    if (popupOpenRef.current) {
      if (popupFromHoverRef.current) {
        cancelHoverClose()
        hoverCloseTimerRef.current = window.setTimeout(() => {
          hoverCloseTimerRef.current = null
          if (!popupHoverRef.current) closeSelection()
        }, 400)
      }
      return
    }
    if (!hoverPausedRef.current) return
    hoverPausedRef.current = false
    void videoRef.current?.play().catch(() => {})
  }

  /** <video> 的时钟、倍速与播放状态 → 字幕时间与句子控制器（单句循环回跳在控制器里） */
  const updateTime = (): void => {
    const video = videoRef.current
    if (!video) return
    setTime(video.currentTime)
    onTick({ time: video.currentTime, rate: video.playbackRate, paused: video.paused })
  }

  // 快捷键与观看页相同；焦点在 <video> 上时 Space、←、→ 交给原生控件
  useWatchShortcuts({
    active: isActive,
    handlers: {
      // 没有打开视频：没有可播放的东西（同切句条的播放键禁用）
      'toggle-play': () => {
        if (media) controls.togglePlay()
      },
      // 经控制器跳转：单句循环开着时随之改循环落点那句
      'back-5': () => {
        if (videoRef.current) controls.seekTo(Math.max(0, videoRef.current.currentTime - 5))
      },
      'forward-5': () => {
        if (videoRef.current) controls.seekTo(videoRef.current.currentTime + 5)
      },
      prev: controls.prev,
      next: controls.next,
      'toggle-loop': controls.toggleLoop,
      'toggle-slow': controls.toggleSlow
    }
  })

  const adjustEnglishOffset = (delta: number): void => {
    setSubtitleOffset((value) => Math.min(10, Math.max(-10, Math.round((value + delta) * 10) / 10)))
  }

  const updateLocalVolume = (value: number): void => {
    const volume = Math.min(1, Math.max(0, value))
    setLocalVolume(volume)
    if (volume > 0 && localMuted) setLocalMuted(false)
    if (videoRef.current) {
      videoRef.current.volume = volume
      if (volume > 0) videoRef.current.muted = false
    }
  }

  const toggleLocalMute = (): void => {
    const muted = !localMuted
    setLocalMuted(muted)
    if (videoRef.current) videoRef.current.muted = muted
  }

  const exportSubtitles = async (): Promise<void> => {
    if (!cues.length) return
    const saved = await api
      .saveTextFile({
        defaultName: `${media?.name ?? 'subtitles'}.srt`,
        content: toBilingualSrt(shiftedCues, showZh ? zhLines : null),
        filterName: 'SRT 字幕',
        ext: 'srt'
      })
      .catch(() => null)
    if (saved) toast('已导出')
  }

  return (
    <div className="local-page">
      <div className="local-toolbar">
        <PlayerIconButton label="打开视频" onClick={() => void openVideo()}><FolderOpenIcon /></PlayerIconButton>
        <span className="local-playlist-actions" ref={setPlaylistActions} />
        <PlayerIconButton label="选择本地字幕" disabled={!media} onClick={() => void openSubtitle()}>
          <CaptionIcon />
        </PlayerIconButton>
        {media && (
          <>
            <TextInput
              size="xs"
              className="local-query"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') void searchOnline() }}
              aria-label="字幕搜索词"
              placeholder="剧名与季集，如 Young Sheldon S01E02"
            />
            <PlayerIconButton label="在线找英文字幕" loading={searching} onClick={() => void searchOnline()}>
              <SearchIcon />
            </PlayerIconButton>
            {candidates.length > 0 && (
              <Button
                size="xs"
                variant="subtle"
                aria-expanded={resultsExpanded}
                aria-controls="local-subtitle-results"
                onClick={() => setResultsExpanded((expanded) => !expanded)}
              >
                {resultsExpanded ? '收起字幕列表' : `展开字幕列表（${candidates.length}）`}
              </Button>
            )}
          </>
        )}
        <span className="local-status" title={status}>{status}</span>
      </div>

      <div className="local-body">
        <div className="local-main">
          <div className="local-video-wrap" ref={videoWrapRef}>
            {media && playbackRequested ? (
              <video
                ref={videoRef}
                className="local-video"
                src={media.url}
                controls
                controlsList="nofullscreen"
                autoPlay
                preload="metadata"
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget
                  video.volume = localVolume
                  video.muted = localMuted
                  if (pendingSeekRef.current !== null) {
                    video.currentTime = pendingSeekRef.current
                    pendingSeekRef.current = null
                  }
                }}
                onTimeUpdate={updateTime}
                onSeeked={updateTime}
                onRateChange={updateTime}
                onPlay={(event) => {
                  if (!activeRef.current) event.currentTarget.pause()
                  updateTime()
                }}
                onPause={updateTime}
                onMouseDown={onVideoMouseDown}
                onClick={onVideoClick}
                onDoubleClick={(event) => {
                  if (!isVideoPicture(event)) return
                  event.preventDefault()
                  cancelVideoClick()
                  clickPlaybackRef.current = null
                  void toggleFullscreen()
                }}
                onError={() => setStatus('当前格式/编码无法直接播放；首版建议使用 MP4（H.264/AAC）或 WebM')}
              />
            ) : media ? (
              <button className="local-empty" onClick={() => setPlaybackRequested(true)}>
                <span aria-hidden="true">▶</span>
                <b>开始播放</b>
              </button>
            ) : (
              <button className="local-empty" onClick={() => void openVideo()}>
                <span aria-hidden="true">▶</span>
                <b>打开本地视频</b>
              </button>
            )}
            {media && (
              <CaptionOverlay
                cues={shiftedCues}
                time={time}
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
                knownWords={knownWords}
                savedTranslations={savedTranslations}
                onWordSelect={openSelection}
                onWordHover={hoverTranslate ? hoverWord : undefined}
                onCaptionEnter={onCaptionEnter}
                onCaptionLeave={onCaptionLeave}
                position={captionPosition}
                onPositionChange={saveCaptionPosition}
              />
            )}
            {media && playbackRequested && (
              <PlayerIconButton
                className="local-fullscreen-button"
                label={isFullscreen ? '退出全屏' : '全屏'}
                onClick={() => void toggleFullscreen()}
              >
                <FullscreenIcon exit={isFullscreen} />
              </PlayerIconButton>
            )}
            {selection && media && (
              <TranslatePopup
                key={`${selection.text}:${selection.rect.left}`}
                text={selection.text}
                rect={selection.rect}
                sentence={selection.sentence}
                video={{ videoId: `local:${media.hash ?? media.name}`, title: media.name }}
                time={time}
                savedItem={findSavedByLemma(vocabList, selection.text)}
                occurrences={occurrences}
                onClose={closeSelection}
                onEnter={() => {
                  popupHoverRef.current = true
                  cancelHoverClose()
                }}
                onLeave={() => {
                  popupHoverRef.current = false
                  if (popupFromHoverRef.current && !captionHoverRef.current) closeSelection()
                }}
              />
            )}
          </div>

          {media && (
            <div className="local-file-info">
              <span title={media.path}>{media.name}</span>
              <span>{fileSize(media.size)}</span>
              <span>{media.hash ? `Hash ${media.hash}` : '文件过小，无法计算 Hash'}</span>
              {audioState.kind !== 'idle' && (
                <span
                  className={`local-audio-state ${audioState.kind}`}
                  title={audioState.kind === 'error' ? audioState.detail : audioState.label}
                >
                  🔊 {audioState.label}
                </span>
              )}
              {audioState.kind === 'fallback' && (
                <span className="local-volume-control">
                  <button
                    type="button"
                    title={localMuted ? '取消静音' : '静音'}
                    aria-label={localMuted ? '取消静音' : '静音'}
                    onClick={toggleLocalMute}
                  >
                    {localMuted || localVolume === 0 ? '🔇' : localVolume < 0.5 ? '🔉' : '🔊'}
                  </button>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={Math.round(localVolume * 100)}
                    aria-label="兼容音频音量"
                    title={`音量 ${Math.round(localVolume * 100)}%`}
                    onChange={(event) => updateLocalVolume(Number(event.currentTarget.value) / 100)}
                  />
                  <b>{localMuted ? 0 : Math.round(localVolume * 100)}%</b>
                </span>
              )}
              {subtitleName && <span>字幕：{subtitleName}</span>}
              {cues.length > 0 && (
                <span className="local-offset">
                  英文偏移
                  <button onClick={() => adjustEnglishOffset(-0.5)}>−0.5s</button>
                  <b>{subtitleOffset > 0 ? '+' : ''}{subtitleOffset.toFixed(1)}s</b>
                  <button onClick={() => adjustEnglishOffset(0.5)}>+0.5s</button>
                </span>
              )}
            </div>
          )}

          {candidates.length > 0 && resultsExpanded && (
            <div className="local-results" id="local-subtitle-results" aria-label="在线英文字幕候选">
              {candidates.map((candidate, index) => (
                <button
                  key={candidate.id}
                  className={index === 0 ? 'local-result recommended' : 'local-result'}
                  disabled={downloadingId !== null}
                  onClick={() => void downloadCandidate(candidate)}
                >
                  <span>
                    <b title={candidate.fileName}>
                      {index === 0 && <strong className="local-recommended">推荐</strong>}
                      {candidate.exactMatch ? '精确匹配 · ' : ''}{candidate.fileName}
                    </b>
                    <small title={candidate.release}>
                      {candidate.release || 'OpenSubtitles'}{candidate.hearingImpaired ? ' · 听障字幕' : ''}
                    </small>
                    <small className="local-match-reasons" title={candidate.matchReasons.join(' · ')}>
                      {candidate.matchReasons.join(' · ')}
                    </small>
                  </span>
                  <em>{downloadingId === candidate.id ? '加载中…' : `${candidate.downloads} 下载`}</em>
                </button>
              ))}
            </div>
          )}
        </div>

        <aside
          id="local-side-panel"
          className="side-panel local-side"
          style={{ width: sideCollapsed ? 0 : sideWidth, borderLeftWidth: sideCollapsed ? 0 : undefined }}
          aria-label="本地视频右栏"
        >
          {!sideCollapsed && <div className="side-resizer" title="拖拽调整宽度" onMouseDown={startSideResize} />}
          <div className="side-panel-inner" style={{ width: sideWidth }}>
            <div className="side-tabs" role="tablist" aria-label="本地视频右栏标签">
              <button
                id="local-subs-tab"
                role="tab"
                aria-selected={sideTab === 'subs'}
                aria-controls="local-subs-panel"
                className={sideTab === 'subs' ? 'selected' : ''}
                onClick={() => setSideTab('subs')}
              >字幕</button>
              <div className={`local-playlist-tab${sideTab === 'playlist' ? ' selected' : ''}`}>
                <button
                  id="local-playlist-tab"
                  role="tab"
                  aria-selected={sideTab === 'playlist'}
                  aria-controls="local-playlist-panel"
                  onClick={() => setSideTab('playlist')}
                >播放列表</button>
                <span className="local-playlist-refresh" ref={setPlaylistRefresh} />
              </div>
            </div>
            <div
              id="local-subs-panel"
              className="local-tab-panel"
              role="tabpanel"
              aria-labelledby="local-subs-tab"
              hidden={sideTab !== 'subs'}
              onMouseEnter={() => {
                captionHoverRef.current = true
                cancelHoverClose()
              }}
              onMouseLeave={onCaptionLeave}
            >
              <SubtitlePanel
                key={JSON.stringify([media?.url, subtitleName])}
                cues={shiftedCues}
                windowed
                time={time}
                hasCaptions={!!media}
                onSeek={controls.seekTo}
                onWordSelect={openSelection}
                onWordHover={hoverTranslate ? hoverWord : undefined}
                showZh={showZh}
                zhLines={zhLines}
                zhLoading={zhLoading}
                onShowZhChange={toggleZh}
                knownWords={knownWords}
                savedTranslations={savedTranslations}
                hasZhNative={hasZhNative}
                zhOffset={zhOffset}
                onZhOffset={adjustZhOffset}
                onExport={exportSubtitles}
              />
            </div>
            <div id="local-playlist-panel" className="local-tab-panel" role="tabpanel" aria-labelledby="local-playlist-tab" hidden={sideTab !== 'playlist'}>
              <LocalPlaylist
                currentPath={media?.path}
                openingPath={openingVideoPath}
                onPlay={(filePath) => void openPlaylistVideo(filePath)}
                actionsContainer={playlistActions}
                refreshContainer={playlistRefresh}
                onShowPlaylist={() => {
                  setSideTab('playlist')
                  if (sideCollapsed) toggleSide()
                }}
              />
            </div>
            {/* 切句条：固定在右栏底部，字幕 / 播放列表两个页签共用 */}
            <SentenceBar controls={controls} disabled={shiftedCues.length === 0} playDisabled={!media} />
          </div>
        </aside>
      </div>
    </div>
  )
}
