import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Ban, Check, EyeOff, Film, RefreshCw, Rocket, Search, SearchX } from 'lucide-react'
import { api } from '../api'
import { CuratedVideo, rankCurated } from '../../../shared/curated'
import { CEFR_LEVELS, CefrLevel, FAV_TAG_PRESETS, Favorite } from '../../../shared/types'
import { AuthSession, Plan, fetchFilterSensitive, fetchProCues } from '../../../shared/auth-api'
import { FREE_DAILY_QUOTA, sessionPlan } from '../../../shared/entitlement'
import { filterSensitiveVideos, visibleChannels } from '../../../shared/sensitive'
import { relativeDate } from '../../../shared/card-format'
import {
  CuratedFeedback,
  emptyFeedback,
  markNotInterestedChannel,
  markNotInterestedVideo,
  markWatched
} from '../../../shared/curated-feedback'
import { schedulePrefsPush, syncEntitlementCache } from '../lib/account-sync'
import { cn } from '@renderer/lib/utils'
import PageShell from '../components/PageShell'
import Pagination from '../components/Pagination'
import PaywallModal from '../components/PaywallModal'
import { CreatorAvatar, VideoCard, VIDEO_GRID } from '../components/library/VideoCard'
import { FilterChip } from '../components/library/chips'
import { SideItem } from '../components/library/SideItem'
import { Input } from '../components/ui/input'
import { IconButton } from '../components/ui/icon-button'
import { Segmented } from '../components/ui/segmented'
import { Skeleton } from '../components/ui/skeleton'
import { EmptyState } from '../components/ui/empty-state'
import { Button } from '../components/ui/button'
import { Tip } from '../components/ui/tip'
import { openVideoInBrowse } from '../lib/open-video'

/** 精选页：按自评水平 + 兴趣标签从本地内容库推荐视频；免费档每日前 FREE_DAILY_QUOTA 部，付费档不限 */
interface Props {
  isActive: boolean
}

const PAGE_SIZE = 24
const LEVEL_OPTIONS = [
  { value: 'all', label: '全部' },
  ...CEFR_LEVELS.map((l) => ({ value: l, label: l }))
]

export default function CuratedPage({ isActive }: Props): JSX.Element {
  const navigate = useNavigate()
  const [videos, setVideos] = useState<CuratedVideo[]>([])
  const [loaded, setLoaded] = useState(false)
  const [favs, setFavs] = useState<Favorite[]>([])
  const [level, setLevel] = useState<CefrLevel | null>(null)
  const [tags, setTags] = useState<string[]>([])
  const [justFaved, setJustFaved] = useState<string[]>([])
  // 当前档位（fail closed 默认 free）；锁定卡片点击时弹付费墙
  const [plan, setPlan] = useState<Plan>('free')
  const [paywallOpen, setPaywallOpen] = useState(false)
  // 登录会话（pro+ 字幕秒出等付费通道要用 token）
  const [session, setSession] = useState<AuthSession | null>(null)
  // 敏感话题过滤开关（三级解析，fail closed 默认 true，客户端不做本地持久化）：
  // ① 在线求证的权益响应 filterSensitive 字段（用户级：admin 强制开/关 > 全局开关，服务端已解析）
  // ② 未登录或在线求证失败 → 公共全局开关 /config/filter-sensitive
  // ③ 都失败 → true（合规优先）
  const [filterSensitive, setFilterSensitive] = useState(true)
  // 推荐反馈（⑨）：不感兴趣隐藏/频道沉底/已看完沉底
  const [feedback, setFeedback] = useState<CuratedFeedback>(emptyFeedback())
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    void api
      .curatedList()
      .then((l) => setVideos(l as CuratedVideo[]))
      .finally(() => setLoaded(true))
  }, [])

  useEffect(() => {
    if (!isActive) return
    void api.favList().then((l) => setFavs(l as Favorite[]))
    api.curatedFeedbackGet()
      .then(setFeedback)
      .catch(() => {})
    void api.settingsGet().then((s) => {
      setLevel(s.curatedLevel ?? null)
      setTags(s.curatedTags ?? [])
    })
    // 档位判定 + 敏感开关解析：先按本地缓存（离线按 graceDays 宽限），有 session 再在线求证并刷新缓存
    void (async () => {
      // 未登录/求证失败的公共兜底；再失败维持默认 true
      const fallBackToGlobal = (): void => {
        fetchFilterSensitive()
          .then((r) => setFilterSensitive(r.on))
          .catch(() => {})
      }
      const [auth, cached] = await Promise.all([api.authGet(), api.entitlementGet()])
      setSession(auth)
      // 付费档必须有会话：令牌解密失败被丢弃、会话丢失时，宽限期内的旧缓存也按 free
      setPlan(sessionPlan(auth !== null, cached, Date.now()))
      // 本地缓存带用户级字段就先顶上（undefined = 旧缓存没有该字段，不动 fail-closed 默认值）
      if (cached?.filterSensitive !== undefined) setFilterSensitive(cached.filterSensitive)
      if (!auth) {
        fallBackToGlobal()
        return
      }
      const fresh = await syncEntitlementCache(auth.token)
      if (fresh) {
        setPlan(sessionPlan(true, fresh, Date.now()))
        // 用户级生效值（缓存已随 syncEntitlementCache 落库）；缺省按 true
        setFilterSensitive(fresh.filterSensitive ?? true)
      } else {
        fallBackToGlobal()
      }
    })()
  }, [isActive])

  const refreshCurated = async (): Promise<void> => {
    if (refreshing) return
    setRefreshing(true)
    try {
      const l = await api.curatedRefresh()
      setVideos(l as CuratedVideo[])
    } catch {
      toast('精选刷新失败，请检查网络后重试。当前内容仍保留。')
    } finally {
      setRefreshing(false)
    }
  }

  const savePrefs = useCallback((lv: CefrLevel | null, tg: string[]): void => {
    void api.settingsSet({ curatedLevel: lv, curatedTags: tg })
    // 偏好随账号同步：仅登录且付费档才上云（服务端强制，403/离线静默）
    schedulePrefsPush(lv, tg)
  }, [])

  const seenIds = useMemo(() => new Set(favs.map((f) => f.videoId)), [favs])
  // 创作者筛选（左栏）：null = 全部
  const [creatorFilter, setCreatorFilter] = useState<string | null>(null)
  // 页头搜索：同时筛卡片（标题 / 创作者）和左栏创作者
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  // 卡片区滚动：下滑后右下角浮出"回到顶部"小火箭
  const gridRef = useRef<HTMLDivElement>(null)
  const [showTop, setShowTop] = useState(false)
  // 视频全被敏感过滤的创作者不列出（否则点进去永远是空页）
  const creators = useMemo(() => visibleChannels(videos, filterSensitive).sort(), [videos, filterSensitive])
  // 选中的创作者从列表消失（过滤开关变化 / 刷新后下架）时回到"全部"，免得筛选生效却看不到选了谁
  useEffect(() => {
    if (creatorFilter && !creators.includes(creatorFilter)) setCreatorFilter(null)
  }, [creators, creatorFilter])
  // 已选中的创作者即使不匹配搜索词也留在左栏（保持高亮），否则筛选仍生效却看不到选了谁
  const creatorsShown = useMemo(
    () => (q ? creators.filter((c) => c === creatorFilter || c.toLowerCase().includes(q)) : creators),
    [creators, q, creatorFilter]
  )
  // 计数与头像预先建表：渲染（含每次搜索按键）只查表，不再按创作者逐个扫全库
  const creatorCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const v of videos) if (v.channel) m.set(v.channel, (m.get(v.channel) ?? 0) + 1)
    return m
  }, [videos])
  // 收藏夹里同频道有头像就复用，更有辨识度
  const creatorAvatars = useMemo(() => {
    const m = new Map<string, string>()
    for (const f of favs) if (f.channel && f.avatar && !m.has(f.channel)) m.set(f.channel, f.avatar)
    return m
  }, [favs])
  // 当天日期做种子：同一天推荐稳定，明天换新；按 24 部一批翻页轮换
  const dateSeed = new Date().toISOString().slice(0, 10)
  // 分页：0 基页码；筛选条件变化时自动回第 1 页
  const [page, setPage] = useState(0)
  useEffect(() => setPage(0), [level, tags, creatorFilter, videos, q])
  // 翻页后卡片区回到顶部（花括号不可省：新版 Chromium 的 scrollTo 返回 Promise，
  // 被 effect 当返回值时 React 会把它当清理函数调用，整个界面崩成空白）
  useEffect(() => {
    gridRef.current?.scrollTo({ top: 0 })
  }, [page])
  const ranked = useMemo(() => {
    // 硬筛选：创作者 + 搜索 + 难度（选中时只出该档）+ 标签（多选"或"），再按推荐排序
    const pool = videos.filter((v) => {
      if (creatorFilter && v.channel !== creatorFilter) return false
      if (q && !v.title.toLowerCase().includes(q) && !v.channel.toLowerCase().includes(q)) return false
      if (level && v.level !== level) return false
      if (tags.length > 0 && !tags.some((t) => v.tags.includes(t))) return false
      return true
    })
    // 敏感话题过滤在排序前套用：免费档"前 N 部"额度作用于过滤后的列表
    // feedback（⑨）：不感兴趣的视频在 rankCurated 内隐藏、其频道与已看完的沉底
    return rankCurated(filterSensitiveVideos(pool, filterSensitive), { level, tags }, seenIds, dateSeed, feedback)
  }, [videos, creatorFilter, q, level, tags, filterSensitive, feedback, seenIds, dateSeed])
  const pageCount = Math.max(1, Math.ceil(ranked.length / PAGE_SIZE))
  const cur = Math.min(page, pageCount - 1)
  const pageItems = ranked.slice(cur * PAGE_SIZE, cur * PAGE_SIZE + PAGE_SIZE)
  const watched = useMemo(() => new Set(feedback.watchedVideos), [feedback])

  // 库里实际存在的标签（预设 + 库里出现的自定义）
  const availableTags = useMemo(
    () => [...new Set([...FAV_TAG_PRESETS, ...videos.flatMap((v) => v.tags)])],
    [videos]
  )

  /** 推荐反馈（⑨）：即时生效——写库 + 更新 state 触发重排 */
  const applyFeedback = (fb: CuratedFeedback): void => {
    setFeedback(fb)
    void api.curatedFeedbackSet(fb)
  }

  const fav = async (v: CuratedVideo): Promise<void> => {
    await api.favAdd({
      videoId: v.videoId,
      title: v.title,
      channel: v.channel,
      thumbnail: v.thumbnail,
      folderId: null,
      duration: v.duration,
      ytCategory: v.ytCategory
    })
    setJustFaved((c) => [...c, v.videoId])
    toast('已加入收藏')
    void api.favList().then((l) => setFavs(l as Favorite[]))
  }

  /** 优先使用本地字幕；pro+ 从 Worker 鉴权下载，其余情况走 YouTube 抓取。 */
  const openVideo = async (v: CuratedVideo): Promise<void> => {
    let cues = v.cues
    if ((!cues || cues.length === 0) && plan === 'pro_plus' && session) {
      try {
        const proCues = await fetchProCues(session.token, v.videoId)
        if (proCues.length > 0) cues = proCues
      } catch {
        /* 在线字幕抓取由播放器继续处理。 */
      }
    }
    if (cues && cues.length > 0) {
      void api.captionsPutCache(v.videoId, {
        title: v.title,
        channel: v.channel,
        duration: v.duration,
        ytCategory: v.ytCategory,
        en: cues,
        zh: null
      }).catch(() => {})
    }
    openVideoInBrowse(navigate, v.videoId)
  }

  return (
    <PageShell
      fill
      title="精选"
      desc="按你的水平和兴趣推荐；打开即进入完整学习功能"
      descActions={<Pagination page={cur} pageCount={pageCount} onChange={setPage} />}
      actions={
        <>
          {plan === 'free' && (
            <button
              type="button"
              onClick={() => setPaywallOpen(true)}
              className="h-7 shrink-0 rounded-full bg-brand-soft px-3 text-xs font-medium text-brand outline-none hover:bg-brand-soft/80 focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              免费 · 每日 {FREE_DAILY_QUOTA} 部
            </button>
          )}
          <div className="relative w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-3" />
            <Input
              aria-label="搜索标题或创作者"
              placeholder="搜索标题或创作者"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-8"
            />
          </div>
          <IconButton
            label={refreshing ? '正在刷新精选' : '刷新精选'}
            disabled={refreshing}
            onClick={() => void refreshCurated()}
          >
            <RefreshCw className={cn(refreshing && 'animate-spin')} />
          </IconButton>
        </>
      }
    >
      {/* 左栏：创作者（"全部"在最上，按名字排序，竖向滚动）；右侧：筛选 + 卡片网格 */}
      <div className="flex min-h-0 flex-1 gap-5">
        <aside className="flex w-52 shrink-0 flex-col overflow-y-auto pb-6 [scrollbar-width:thin]">
          <nav aria-label="创作者" className="flex flex-col gap-0.5">
            <SideItem selected={creatorFilter === null} onClick={() => setCreatorFilter(null)} count={videos.length}>
              全部
            </SideItem>
            {creatorsShown.map((c) => (
              <SideItem
                key={c}
                selected={creatorFilter === c}
                onClick={() => setCreatorFilter(c)}
                title={c}
                count={creatorCounts.get(c) ?? 0}
              >
                <CreatorAvatar name={c} src={creatorAvatars.get(c)} />
                <span className="truncate">{c}</span>
              </SideItem>
            ))}
          </nav>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {/* 筛选：难度 + 主题（存设置，实时生效）；分页在标题说明行右侧，给标签留出一整行 */}
          <div className="flex shrink-0 items-start gap-3">
            <Segmented
              ariaLabel="难度"
              value={level ?? 'all'}
              onChange={(v) => {
                const lv = v === 'all' ? null : (v as CefrLevel)
                setLevel(lv)
                savePrefs(lv, tags)
              }}
              options={LEVEL_OPTIONS}
            />
            <div role="group" aria-label="兴趣标签" className="flex min-w-0 flex-1 flex-wrap gap-1.5">
              {availableTags.map((t) => (
                <FilterChip
                  key={t}
                  selected={tags.includes(t)}
                  onClick={() => {
                    const next = tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t]
                    setTags(next)
                    savePrefs(level, next)
                  }}
                >
                  {t}
                </FilterChip>
              ))}
            </div>
          </div>

          {/* 卡片网格（内部滚动，页头和筛选固定） */}
          <div className="relative mt-3 flex min-h-0 flex-1 flex-col">
            <div
              ref={gridRef}
              className="min-h-0 flex-1 overflow-y-auto pb-8 [scrollbar-width:thin]"
              onScroll={(e) => setShowTop(e.currentTarget.scrollTop > 200)}
            >
              {!loaded ? (
                <div className={VIDEO_GRID}>
                  {Array.from({ length: 8 }, (_, i) => (
                    <Skeleton key={i} className="aspect-[4/3.6] rounded-md" />
                  ))}
                </div>
              ) : videos.length === 0 ? (
                <EmptyState
                  icon={Film}
                  title="精选内容为空，稍后再试"
                  action={
                    <Button size="sm" variant="secondary" disabled={refreshing} onClick={() => void refreshCurated()}>
                      刷新精选
                    </Button>
                  }
                />
              ) : ranked.length === 0 && creatorFilter ? (
                <EmptyState
                  icon={SearchX}
                  title={`「${creatorFilter}」里没有匹配的精选`}
                  action={
                    <Button size="sm" variant="secondary" onClick={() => setCreatorFilter(null)}>
                      看全部创作者
                    </Button>
                  }
                />
              ) : ranked.length === 0 ? (
                <EmptyState icon={SearchX} title="当前筛选条件下没有匹配的精选，放宽难度或标签试试" />
              ) : (
                <div className={VIDEO_GRID}>
                  {pageItems.map((v, i) => {
                    // 免费档：ranked 排序前 FREE_DAILY_QUOTA 部可点，其余整卡锁定（点击弹付费墙）
                    const locked = plan === 'free' && cur * PAGE_SIZE + i >= FREE_DAILY_QUOTA
                    return (
                      <VideoCard
                        key={v.videoId}
                        thumbnail={v.thumbnail}
                        title={v.title}
                        channel={v.channel}
                        avatar={creatorAvatars.get(v.channel)}
                        level={v.level}
                        duration={v.duration}
                        meta={relativeDate(v.publishedAt)}
                        tags={v.tags}
                        watched={watched.has(v.videoId)}
                        locked={locked}
                        onUnlock={() => setPaywallOpen(true)}
                        onOpen={() => void openVideo(v)}
                        star={{
                          on: seenIds.has(v.videoId) || justFaved.includes(v.videoId),
                          onAdd: () => void fav(v)
                        }}
                        menuLabel="推荐反馈"
                        menu={[
                          {
                            label: '不感兴趣这个视频',
                            icon: EyeOff,
                            onSelect: () => applyFeedback(markNotInterestedVideo(feedback, v.videoId))
                          },
                          {
                            label: '不再推荐此频道',
                            icon: Ban,
                            onSelect: () => applyFeedback(markNotInterestedChannel(feedback, v.channelId))
                          },
                          {
                            label: '标记已看完',
                            icon: Check,
                            onSelect: () => applyFeedback(markWatched(feedback, v.videoId))
                          }
                        ]}
                      />
                    )
                  })}
                </div>
              )}
            </div>
            {showTop && (
              <Tip label="回到顶部" side="left">
                <button
                  type="button"
                  aria-label="回到顶部"
                  onClick={() => gridRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
                  className="absolute right-2 bottom-4 z-30 grid size-10 place-items-center rounded-full border border-line-2 bg-elev text-fg-2 shadow-lg outline-none transition-colors duration-150 hover:text-fg focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <Rocket className="size-4" />
                </button>
              </Tip>
            )}
          </div>
        </div>
      </div>
      <PaywallModal open={paywallOpen} onOpenChange={setPaywallOpen} />
    </PageShell>
  )
}
