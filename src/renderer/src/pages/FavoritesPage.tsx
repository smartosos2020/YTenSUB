import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { LayoutGrid, List, Mic, Pencil, Plus, Search, SearchX, Star, Trash2 } from 'lucide-react'
import { api } from '../api'
import { CefrLevel, CEFR_LEVELS, FAV_TAG_PRESETS, Favorite, Folder, ShadowingResult, ShadowingScript } from '../../../shared/types'
import { relativeDate } from '../../../shared/card-format'
import { cn } from '@renderer/lib/utils'
import EditFavModal from '../components/EditFavModal'
import PageShell from '../components/PageShell'
import Pagination from '../components/Pagination'
import { CreatorAvatar, VideoCard, VIDEO_GRID } from '../components/library/VideoCard'
import { FilterChip } from '../components/library/chips'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { IconButton } from '../components/ui/icon-button'
import { Segmented } from '../components/ui/segmented'
import { EmptyState } from '../components/ui/empty-state'
import { ConfirmDialog } from '../components/ui/alert-dialog'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { openVideoInBrowse } from '../lib/open-video'

type ViewMode = 'grid' | 'list'
/** 分组轴：分类（手动语义）/ 创作者（客观属性，虚拟分组不落库） */
type GroupAxis = 'folder' | 'creator'
/** 难度筛选：all 全部 / none 未评估 / 具体 CEFR 档 */
type LevelFilter = 'all' | 'none' | CefrLevel

const STRATEGY_LABEL: Record<string, string> = {
  'llm-only': '仅 LLM',
  'llm-fallback': 'LLM 优先，本地规则兜底',
  'rules-only': '仅本地规则',
  raw: '直接使用字幕'
}

const GENERATED_BY_LABEL: Record<string, string> = {
  llm: 'LLM',
  rules: '本地规则',
  raw: '原始字幕'
}

/** 各策略期望的生成方式（不一致时提示重新生成） */
const STRATEGY_EXPECT: Record<string, string> = {
  'llm-only': 'llm',
  'llm-fallback': 'llm',
  'rules-only': 'rules',
  raw: 'raw'
}

const LEVEL_FILTER_OPTIONS: { value: LevelFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'none', label: '未评' },
  ...CEFR_LEVELS.map((l) => ({ value: l, label: l }))
]

const PAGE_SIZE = 24

/** 左栏一行：选中 accent-soft 底 + 强调色文字，右侧计数 */
function SideItem({
  selected,
  onClick,
  title,
  count,
  children,
  trailing
}: {
  selected: boolean
  onClick: () => void
  title?: string
  count: number
  children: ReactNode
  trailing?: ReactNode
}): JSX.Element {
  return (
    <div className="group/item relative">
      <button
        type="button"
        title={title}
        aria-pressed={selected}
        onClick={onClick}
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-[13px] outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50',
          selected ? 'bg-brand-soft font-medium text-brand' : 'text-fg-2 hover:bg-hover hover:text-fg',
          trailing && 'pr-9'
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2 truncate">{children}</span>
        <span className={cn('shrink-0 text-xs tabular-nums', selected ? 'text-brand/80' : 'text-fg-3', trailing && 'group-hover/item:invisible')}>
          {count}
        </span>
      </button>
      {trailing && (
        <div className="absolute top-1/2 right-1 hidden -translate-y-1/2 group-hover/item:block focus-within:block">
          {trailing}
        </div>
      )}
    </div>
  )
}

export default function FavoritesPage(): JSX.Element {
  const navigate = useNavigate()
  const [folders, setFolders] = useState<Folder[]>([])
  const [favorites, setFavorites] = useState<Favorite[]>([])
  const [loaded, setLoaded] = useState(false)
  const [selectedFolder, setSelectedFolder] = useState<string | null | undefined>(undefined)
  const [mode, setMode] = useState<ViewMode>('grid')
  const [newFolder, setNewFolder] = useState('')
  // 收藏页内搜索（标题/作者）
  const [search, setSearch] = useState('')
  // 跟读脚本生成中：卡片上显示进度、菜单项置灰
  const [genId, setGenId] = useState<string | null>(null)
  // 已有脚本与当前生成策略不一致时的确认目标
  const [regenTarget, setRegenTarget] = useState<{
    fav: Favorite
    existing: ShadowingScript
    strategy: string
  } | null>(null)
  // 编辑弹窗（分类+难度+标签）/ 删除收藏确认 / 删除分类确认
  const [editTarget, setEditTarget] = useState<Favorite | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Favorite | null>(null)
  const [folderDelTarget, setFolderDelTarget] = useState<Folder | null>(null)
  // 分组轴与筛选
  const [groupAxis, setGroupAxis] = useState<GroupAxis>('folder')
  const [selectedCreator, setSelectedCreator] = useState<string | null | undefined>(undefined)
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all')
  const [tagFilter, setTagFilter] = useState<string[]>([])

  const reload = useCallback(async (): Promise<void> => {
    setFolders(await api.folderList())
    setFavorites(await api.favList()) // 全量加载，分类/创作者/筛选都在前端做
    setLoaded(true)
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  // 后台补估难度：只对有字幕缓存的收藏（freq 离线估，零网络开销）。
  // 每个视频本页只尝试一次（记在 ref 里），排队串行估，整轮结束后统一 reload 一次；
  // 否则每估出一个就 reload → 新数组 → 对剩下所有未评估的再发一轮（O(N²) IPC + 重复请求）
  const levelAttemptedRef = useRef(new Set<string>())
  const levelQueueRef = useRef<string[]>([])
  const levelRunningRef = useRef(false)
  const unmountedRef = useRef(false)
  useEffect(() => {
    unmountedRef.current = false
    return () => {
      unmountedRef.current = true // 离开页面：停止补估
    }
  }, [])
  useEffect(() => {
    for (const f of favorites) {
      if (f.level || levelAttemptedRef.current.has(f.videoId)) continue
      levelAttemptedRef.current.add(f.videoId)
      levelQueueRef.current.push(f.videoId)
    }
    // 已有一轮在跑：新入队的由它顺带处理
    if (levelRunningRef.current || levelQueueRef.current.length === 0) return
    levelRunningRef.current = true
    void (async () => {
      let changed = false
      while (levelQueueRef.current.length > 0 && !unmountedRef.current) {
        const videoId = levelQueueRef.current.shift()!
        const lv = await api.favEstimateLevel(videoId, 'freq', true).catch(() => null)
        if (lv) changed = true
      }
      levelRunningRef.current = false
      if (changed && !unmountedRef.current) void reload()
    })()
  }, [favorites, reload])

  const createFolder = async (): Promise<void> => {
    const name = newFolder.trim()
    if (!name) return
    await api.folderAdd(name)
    setNewFolder('')
    void reload()
  }

  const removeFolder = async (id: string): Promise<void> => {
    await api.folderRemove(id)
    if (selectedFolder === id) setSelectedFolder(undefined)
    void reload()
  }

  const removeFavorite = async (videoId: string): Promise<void> => {
    await api.favRemove(videoId)
    void reload()
  }

  const open = (fav: Favorite): void => {
    openVideoInBrowse(navigate, fav.videoId)
  }

  /** 生成脚本并跳转跟读页；force 时覆盖已有脚本 */
  const generateAndGo = async (vid: string, force = false): Promise<void> => {
    setGenId(vid)
    try {
      const r = (await api.shadowingGenerate(vid, force)) as ShadowingResult
      if ('script' in r) {
        void navigate(`/shadowing?v=${encodeURIComponent(vid)}`)
      } else {
        toast(
          r.error === 'no-llm'
            ? '请先在设置页配置 LLM API'
            : r.error === 'no-captions'
              ? '该视频没有可用字幕，无法生成脚本'
              : `生成失败${'detail' in r && r.detail ? `：${r.detail}` : '，请稍后重试'}`
        )
      }
    } finally {
      setGenId(null)
    }
  }

  /** 跟读入口：未生成则生成后跳转；已生成且生成方式与当前策略不符时先确认 */
  const openShadowing = async (fav: Favorite): Promise<void> => {
    const vid = fav.videoId
    const existing = (await api.shadowingGet(vid)) as ShadowingScript | null
    if (!existing) {
      await generateAndGo(vid)
      return
    }
    const s = await api.settingsGet()
    const strategy = s.shadowingStrategy ?? 'llm-fallback'
    const by = existing.generatedBy
    // 老数据无 generatedBy 也算不一致，提示用户
    const mismatch = by === undefined || by !== STRATEGY_EXPECT[strategy]
    if (mismatch) {
      setRegenTarget({ fav, existing, strategy })
      return
    }
    void navigate(`/shadowing?v=${encodeURIComponent(vid)}`)
  }

  // 分类/创作者计数与头像：收藏变化时一次遍历算好，渲染（含每次搜索按键）只查表
  const { folderCounts, creators, creatorCounts, creatorAvatars } = useMemo(() => {
    const folderCounts = new Map<string | null, number>()
    const creatorCounts = new Map<string, number>()
    const creatorAvatars = new Map<string, string>()
    for (const f of favorites) {
      const fid = f.folderId ?? null
      folderCounts.set(fid, (folderCounts.get(fid) ?? 0) + 1)
      if (!f.channel) continue
      creatorCounts.set(f.channel, (creatorCounts.get(f.channel) ?? 0) + 1)
      if (f.avatar && !creatorAvatars.has(f.channel)) creatorAvatars.set(f.channel, f.avatar)
    }
    return { folderCounts, creators: [...creatorCounts.keys()].sort(), creatorCounts, creatorAvatars }
  }, [favorites])

  const countOf = (folderId: string | null | undefined): number =>
    folderId === undefined ? favorites.length : (folderCounts.get(folderId ?? null) ?? 0)

  // 组合筛选：分组轴（分类/创作者）+ 搜索 + 难度 + 标签（多选"或"）
  const q = search.trim().toLowerCase()
  const filtered = favorites.filter((f) => {
    if (groupAxis === 'folder') {
      if (selectedFolder !== undefined && f.folderId !== (selectedFolder ?? null)) return false
    } else if (selectedCreator !== undefined && f.channel !== selectedCreator) return false
    if (q && !f.title.toLowerCase().includes(q) && !f.channel.toLowerCase().includes(q)) return false
    if (levelFilter === 'none' && f.level) return false
    if (levelFilter !== 'all' && levelFilter !== 'none' && f.level !== levelFilter) return false
    if (tagFilter.length > 0 && !tagFilter.some((t) => (f.tags ?? []).includes(t))) return false
    return true
  })

  // 筛选条上的可选标签：预设 + 收藏里已出现的自定义标签
  const customTagsInUse = [
    ...new Set(favorites.flatMap((f) => f.tags ?? []).filter((t) => !FAV_TAG_PRESETS.includes(t)))
  ]

  // 分页：0 基页码；筛选条件变化时自动回第 1 页（不含 favorites：后台估值 reload 不弹回页码）
  const [page, setPage] = useState(0)
  useEffect(() => setPage(0), [selectedFolder, selectedCreator, levelFilter, tagFilter, search, groupAxis])
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const cur = Math.min(page, pageCount - 1)
  const pageItems = filtered.slice(cur * PAGE_SIZE, cur * PAGE_SIZE + PAGE_SIZE)

  return (
    <PageShell
      v2
      fill
      title={`收藏的视频（${favorites.length}）`}
      desc="按分类或创作者管理，支持难度（CEFR）与内容标签筛选；卡片「⋯」可跟读、编辑分类 / 难度 / 标签"
      actions={
        <>
          <div className="relative w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-3" />
            <Input
              aria-label="搜索收藏视频或作者"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索收藏视频或作者…"
              className="pl-8"
            />
          </div>
          <IconButton label="缩略图" active={mode === 'grid'} onClick={() => setMode('grid')}>
            <LayoutGrid />
          </IconButton>
          <IconButton label="列表" active={mode === 'list'} onClick={() => setMode('list')}>
            <List />
          </IconButton>
        </>
      }
    >
      <div className="flex min-h-0 flex-1 gap-5">
        {/* 左侧窄栏：分类 / 创作者分组 */}
        <aside className="flex w-52 shrink-0 flex-col gap-2 overflow-y-auto pb-6 [scrollbar-width:thin]">
          <Segmented
            ariaLabel="分组方式"
            value={groupAxis}
            onChange={setGroupAxis}
            options={[
              { value: 'folder', label: '分类' },
              { value: 'creator', label: '创作者' }
            ]}
          />
          <nav className="flex flex-col gap-0.5">
            {groupAxis === 'folder' ? (
              <>
                <SideItem selected={selectedFolder === undefined} onClick={() => setSelectedFolder(undefined)} count={countOf(undefined)}>
                  全部
                </SideItem>
                <SideItem selected={selectedFolder === null} onClick={() => setSelectedFolder(null)} count={countOf(null)}>
                  未分类
                </SideItem>
                {folders.map((f) => (
                  <SideItem
                    key={f.id}
                    selected={selectedFolder === f.id}
                    onClick={() => setSelectedFolder(f.id)}
                    title={f.name}
                    count={countOf(f.id)}
                    trailing={
                      <IconButton label="删除分类" className="size-6" onClick={() => setFolderDelTarget(f)}>
                        <Trash2 />
                      </IconButton>
                    }
                  >
                    <span className="truncate">{f.name}</span>
                  </SideItem>
                ))}
              </>
            ) : (
              <>
                <SideItem
                  selected={selectedCreator === undefined}
                  onClick={() => setSelectedCreator(undefined)}
                  count={favorites.length}
                >
                  全部
                </SideItem>
                {creators.map((c) => (
                  <SideItem
                    key={c}
                    selected={selectedCreator === c}
                    onClick={() => setSelectedCreator(c)}
                    title={c}
                    count={creatorCounts.get(c) ?? 0}
                  >
                    <CreatorAvatar name={c} src={creatorAvatars.get(c)} />
                    <span className="truncate">{c}</span>
                  </SideItem>
                ))}
              </>
            )}
          </nav>
          {groupAxis === 'folder' && (
            <div className="mt-1 flex items-center gap-1">
              <Input
                aria-label="新分类名"
                value={newFolder}
                onChange={(e) => setNewFolder(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void createFolder()}
                placeholder="新分类名"
              />
              <IconButton label="新建分类" disabled={!newFolder.trim()} onClick={() => void createFolder()}>
                <Plus />
              </IconButton>
            </div>
          )}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {/* 筛选：难度 + 标签；分页在右 */}
          <div className="flex shrink-0 items-start gap-3">
            <Segmented ariaLabel="难度筛选" value={levelFilter} onChange={setLevelFilter} options={LEVEL_FILTER_OPTIONS} />
            <div role="group" aria-label="标签筛选" className="flex min-w-0 flex-1 flex-wrap gap-1.5">
              {[...FAV_TAG_PRESETS, ...customTagsInUse].map((t) => (
                <FilterChip
                  key={t}
                  selected={tagFilter.includes(t)}
                  onClick={() => setTagFilter((c) => (c.includes(t) ? c.filter((x) => x !== t) : [...c, t]))}
                >
                  {t}
                </FilterChip>
              ))}
            </div>
            <Pagination page={cur} pageCount={pageCount} onChange={setPage} />
          </div>

          <div className="mt-3 min-h-0 flex-1 overflow-y-auto pb-8 [scrollbar-width:thin]">
            {!loaded ? null : filtered.length === 0 ? (
              favorites.length === 0 ? (
                <EmptyState
                  icon={Star}
                  title="还没有收藏，去浏览页收藏视频吧"
                  action={
                    <Button size="sm" variant="secondary" onClick={() => void navigate('/browse')}>
                      去观看
                    </Button>
                  }
                />
              ) : (
                <EmptyState icon={SearchX} title="没有匹配的收藏" />
              )
            ) : (
              <div className={mode === 'grid' ? VIDEO_GRID : 'flex flex-col gap-2'}>
                {pageItems.map((fav) => {
                  const generating = genId === fav.videoId
                  const added = relativeDate(fav.addedAt)
                  return (
                    <VideoCard
                      key={fav.videoId}
                      layout={mode}
                      thumbnail={fav.thumbnail}
                      title={fav.title || fav.videoId}
                      channel={fav.channel}
                      avatar={fav.avatar}
                      level={fav.level}
                      levelTip={fav.levelAuto ? '难度（自动估值）' : '难度（手动定级）'}
                      duration={fav.duration}
                      meta={added ? `收藏于${added}` : null}
                      tags={fav.tags}
                      busy={generating ? '正在生成跟读脚本…' : null}
                      onOpen={() => open(fav)}
                      menu={[
                        {
                          label: generating ? '正在生成跟读脚本…' : '跟读练习',
                          icon: Mic,
                          disabled: generating,
                          onSelect: () => void openShadowing(fav)
                        },
                        { label: '编辑（分类 / 难度 / 标签）', icon: Pencil, onSelect: () => setEditTarget(fav) },
                        { label: '移除', icon: Trash2, danger: true, onSelect: () => setDeleteTarget(fav) }
                      ]}
                    />
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {editTarget && (
        <EditFavModal
          fav={editTarget}
          folders={folders}
          onClose={() => setEditTarget(null)}
          onSaved={() => void reload()}
        />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="移除这个收藏？"
        description={deleteTarget ? `「${deleteTarget.title || deleteTarget.videoId}」将从收藏中移除。` : undefined}
        confirmLabel="移除"
        danger
        onConfirm={() => {
          const t = deleteTarget
          setDeleteTarget(null)
          if (t) void removeFavorite(t.videoId)
        }}
      />

      <ConfirmDialog
        open={folderDelTarget !== null}
        onOpenChange={(o) => !o && setFolderDelTarget(null)}
        title={folderDelTarget ? `删除分类「${folderDelTarget.name}」？` : '删除分类？'}
        description="里面的收藏归入「未分类」"
        confirmLabel="删除"
        danger
        onConfirm={() => {
          const t = folderDelTarget
          setFolderDelTarget(null)
          if (t) void removeFolder(t.id)
        }}
      />

      <Dialog open={regenTarget !== null} onOpenChange={(o) => !o && setRegenTarget(null)}>
        <DialogContent className="ui-v2 max-w-[420px]">
          <DialogHeader>
            <DialogTitle>该视频已有跟读脚本</DialogTitle>
            <DialogDescription>
              {regenTarget && (
                <>
                  脚本由「
                  {GENERATED_BY_LABEL[regenTarget.existing.generatedBy ?? ''] ?? '未知方式（旧版本）'}
                  」生成；当前生成策略为「{STRATEGY_LABEL[regenTarget.strategy]}」。是否按当前策略重新生成？
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="secondary"
              onClick={() => {
                const t = regenTarget
                setRegenTarget(null)
                if (t) void navigate(`/shadowing?v=${encodeURIComponent(t.fav.videoId)}`)
              }}
            >
              继续使用旧脚本
            </Button>
            <Button
              onClick={() => {
                const t = regenTarget
                setRegenTarget(null)
                if (t) void generateAndGo(t.fav.videoId, true)
              }}
            >
              重新生成
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
