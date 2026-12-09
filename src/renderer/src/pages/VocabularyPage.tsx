import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { BookOpen, Download, Layers, PlayCircle, RefreshCw, Search, Trash2, Volume2 } from 'lucide-react'
import { api } from '../api'
import { speakWord } from '../speech'
import { MASTERED_LEVEL, VocabItem } from '../../../shared/types'
import { formatClock } from '../../../shared/sentence-nav'
import PageShell from '../components/PageShell'
import { visualSourceLabel, type VocabVisualResult } from '../../../shared/vocab-visual'
import { useDueCount } from '../hooks/useDueCount'
import { openVideoInBrowse } from '../lib/open-video'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Switch } from '../components/ui/switch'
import { Skeleton } from '../components/ui/skeleton'
import { EmptyState } from '../components/ui/empty-state'
import { IconButton } from '../components/ui/icon-button'
import { ConfirmDialog } from '../components/ui/alert-dialog'
import { Tip } from '../components/ui/tip'

function isMastered(v: VocabItem): boolean {
  return v.reviewLevel !== undefined && v.reviewLevel >= MASTERED_LEVEL
}

const META_BTN =
  'min-w-0 truncate rounded-xs px-1 py-0.5 text-[11px] text-fg-3 transition-colors duration-150 hover:bg-hover hover:text-fg-2 disabled:pointer-events-none'

/** 只给进入视口的卡片取图，避免打开大生词本时瞬间发起大量请求。 */
function VocabVisualThumb({ item, enabled }: { item: VocabItem; enabled: boolean }): JSX.Element | null {
  const hostRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [visual, setVisual] = useState<VocabVisualResult | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!enabled) return
    const node = hostRef.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '180px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [enabled])

  const load = useCallback((refresh = false): void => {
    setLoading(true)
    void api
      .vocabVisualGet({ text: item.text, translation: item.translation, sentence: item.sentence }, refresh)
      .then(setVisual)
      .finally(() => setLoading(false))
  }, [item.text, item.translation, item.sentence])

  useEffect(() => {
    if (enabled && visible) load(false)
  }, [enabled, visible, load])

  if (!enabled) return null
  return (
    <div ref={hostRef} className="flex flex-col">
      <div className="relative grid aspect-[16/10] place-items-center overflow-hidden rounded-t-md bg-hover">
        {!visible || loading ? (
          <span className="text-[11px] text-fg-3">{visible ? '正在匹配图片…' : '等待加载…'}</span>
        ) : visual?.imageDataUrl ? (
          // 照片铺满缩略图；图标完整显示（铺满会把 emoji、符号裁掉一半）。
          // Mulberry 符号多是黑色剪影：垫白底，深色模式下才看得清
          <img
            src={visual.imageDataUrl}
            alt={`${item.text} 的图片释义`}
            draggable={false}
            className={
              visual.source === 'wikipedia'
                ? 'absolute inset-0 size-full object-cover'
                : `absolute inset-0 size-full object-contain p-3${visual.source === 'mulberry' ? ' bg-white' : ''}`
            }
          />
        ) : visual?.emoji ? (
          <span className="text-5xl leading-none" role="img" aria-label={visual.alt}>
            {visual.emoji}
          </span>
        ) : (
          <div className="flex flex-col items-center gap-1.5">
            <span className="text-[11px] text-fg-3">暂无可靠配图</span>
            <Button variant="secondary" size="xs" onClick={() => load(true)}>
              重新匹配
            </Button>
          </div>
        )}
      </div>
      {visual && !loading && (
        <div className="flex items-center justify-between gap-1 px-2 pt-1">
          <button
            type="button"
            className={META_BTN}
            disabled={!visual.sourceUrl}
            title={visual.sourceUrl ? '打开图片来源页' : undefined}
            onClick={() => visual.sourceUrl && void api.openExternal(visual.sourceUrl)}
          >
            {visual.creator || visualSourceLabel(visual.source)}
            {visual.license ? ` · ${visual.license}` : ''}
          </button>
          <button type="button" className={`${META_BTN} inline-flex shrink-0 items-center gap-1`} onClick={() => load(true)}>
            <RefreshCw className="size-3" />
            换一张
          </button>
        </div>
      )}
    </div>
  )
}

/** 导出 CSV（Excel / Anki 均可导入） */
function toCsv(items: VocabItem[]): string {
  const esc = (s: string | number | undefined): string => {
    const v = String(s ?? '')
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v
  }
  const rows = items.map((v) =>
    [v.text, v.phonetic ?? '', v.translation, v.sentence, v.videoTitle, v.timestamp, new Date(v.addedAt).toISOString()]
      .map(esc)
      .join(',')
  )
  return 'word,phonetic,translation,sentence,video,timestamp,addedAt\n' + rows.join('\n')
}

function matches(v: VocabItem, q: string): boolean {
  return [v.text, v.translation, v.sentence, v.videoTitle].some((s) => (s ?? '').toLowerCase().includes(q))
}

function VocabCard({
  item,
  imagesEnabled,
  onOpenSource,
  onDelete
}: {
  item: VocabItem
  imagesEnabled: boolean
  onOpenSource: () => void
  onDelete: () => void
}): JSX.Element {
  return (
    <div className="group relative flex flex-col overflow-hidden rounded-md border border-line bg-panel transition-colors duration-150 hover:border-line-2">
      <VocabVisualThumb item={item} enabled={imagesEnabled} />
      <div className="flex flex-1 flex-col gap-1 px-3 pt-2.5 pb-3">
        <div className="flex items-center gap-1.5">
          <span className="min-w-0 truncate text-[17px] font-semibold text-fg">{item.text}</span>
          <IconButton label="发音" className="size-6" onClick={() => speakWord(item.text)}>
            <Volume2 />
          </IconButton>
          {isMastered(item) && (
            <span className="ml-auto shrink-0 rounded-xs bg-ok-soft px-1.5 py-0.5 text-[11px] font-medium text-ok">
              已掌握
            </span>
          )}
        </div>
        {item.phonetic && <div className="font-mono text-xs text-fg-3">[{item.phonetic}]</div>}
        <div className="text-[13px] leading-relaxed text-fg-2">{item.translation}</div>
        {item.videoId && (
          <Tip label="跳到视频里的这一句">
            <button
              type="button"
              onClick={onOpenSource}
              className="mt-auto flex min-w-0 items-center gap-1.5 self-start rounded-xs pt-1.5 text-left text-[12px] text-fg-3 transition-colors duration-150 hover:text-brand"
            >
              <PlayCircle className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">{item.videoTitle || item.videoId}</span>
              <span className="shrink-0 tabular-nums">{formatClock(item.timestamp)}</span>
            </button>
          </Tip>
        )}
      </div>
      <div className="absolute top-1.5 right-1.5 opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100">
        <IconButton
          label="删除"
          onClick={onDelete}
          className="bg-elev/90 text-fg-2 shadow-[0_1px_3px_rgba(0,0,0,0.25)] hover:bg-danger-soft hover:text-danger"
        >
          <Trash2 />
        </IconButton>
      </div>
    </div>
  )
}

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3'

export default function VocabularyPage(): JSX.Element {
  const navigate = useNavigate()
  const dueCount = useDueCount()
  const [vocab, setVocab] = useState<VocabItem[] | null>(null)
  const [groupByVideo, setGroupByVideo] = useState(true)
  const [imagesEnabled, setImagesEnabled] = useState(true)
  const [query, setQuery] = useState('')
  const [pendingDelete, setPendingDelete] = useState<VocabItem | null>(null)

  const reload = useCallback(async (): Promise<void> => {
    setVocab(await api.vocabList())
  }, [])

  useEffect(() => {
    void reload()
    void api.settingsGet().then((settings) => setImagesEnabled(settings.reviewImages !== false))
  }, [reload])

  const remove = async (id: string): Promise<void> => {
    await api.vocabRemove(id)
    void reload()
  }

  const all = useMemo(() => vocab ?? [], [vocab])
  const q = query.trim().toLowerCase()
  const shown = useMemo(() => (q ? all.filter((v) => matches(v, q)) : all), [all, q])
  const groups = useMemo(
    () =>
      groupByVideo
        ? shown.reduce<Record<string, VocabItem[]>>((acc, item) => {
            const key = item.videoTitle || item.videoId
            ;(acc[key] ??= []).push(item)
            return acc
          }, {})
        : { 全部: shown },
    [shown, groupByVideo]
  )

  const exportCsv = async (): Promise<void> => {
    const saved = await api
      .saveTextFile({ defaultName: 'ytensub-vocab.csv', content: toCsv(all), filterName: 'CSV', ext: 'csv' })
      .catch(() => null)
    if (saved) toast('已导出')
  }

  return (
    <PageShell
      title={`生词本（${all.length}）`}
      desc="收藏的生词与例句，支持 CSV 导出与间隔重复复习"
      actions={
        <>
          <div className="relative w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-3" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索单词、释义或视频"
              aria-label="搜索生词"
              className="pl-8"
            />
          </div>
          <Button size="sm" onClick={() => navigate('/review')}>
            <Layers />
            开始复习（{dueCount}）
          </Button>
        </>
      }
      descActions={
        <>
          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-fg-2">
            <Switch checked={groupByVideo} onCheckedChange={setGroupByVideo} aria-label="按来源视频分组" />
            按来源视频分组
          </label>
          <Tip label="导出为 CSV（Excel / Anki 可导入）">
            <Button variant="ghost" size="sm" disabled={all.length === 0} onClick={() => void exportCsv()}>
              <Download />
              导出 CSV
            </Button>
          </Tip>
        </>
      }
    >
      {vocab === null ? (
        <div className={GRID}>
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-56 rounded-md" />
          ))}
        </div>
      ) : all.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="在浏览页字幕里选中单词，就能加入生词本"
          action={
            <Button size="sm" onClick={() => navigate('/browse')}>
              去观看
            </Button>
          }
        />
      ) : shown.length === 0 ? (
        <EmptyState icon={Search} title="没有匹配的生词" />
      ) : (
        <div className="flex flex-col gap-6">
          {Object.entries(groups).map(([group, items]) => (
            <section key={group} className="flex flex-col gap-2.5">
              <h3 className="flex items-baseline gap-2 text-[13px] font-medium text-fg-2">
                <span className="min-w-0 truncate">{group}</span>
                <span className="shrink-0 text-[12px] text-fg-3 tabular-nums">{items.length}</span>
              </h3>
              <div className={GRID}>
                {items.map((item) => (
                  <VocabCard
                    key={item.id}
                    item={item}
                    imagesEnabled={imagesEnabled}
                    onOpenSource={() => openVideoInBrowse(navigate, item.videoId, item.timestamp)}
                    onDelete={() => setPendingDelete(item)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={`删除生词「${pendingDelete?.text ?? ''}」？`}
        description="删除后需要重新在字幕里收词才能找回。"
        confirmLabel="删除"
        danger
        onConfirm={() => pendingDelete && void remove(pendingDelete.id)}
      />
    </PageShell>
  )
}
