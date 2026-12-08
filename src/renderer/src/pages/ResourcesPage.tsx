import { useCallback, useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronRight,
  FilePlus,
  FolderOpen,
  Loader2,
  Magnet,
  Play,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  X
} from 'lucide-react'
import { api } from '../api'
import type { DownloadSettings, DownloadTask, ResourcePreview, ResourceResult } from '../../../shared/resources'
import { isCompletedDownload } from '../../../shared/resources'
import { cn } from '@renderer/lib/utils'
import PageShell from '../components/PageShell'
import { usePersistentState } from '../hooks/usePersistentState'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { IconButton } from '../components/ui/icon-button'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import { ConfirmDialog } from '../components/ui/alert-dialog'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': Error: /, '')
}

export function resourceSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

const isVideo = (name: string): boolean => /\.(mp4|m4v|webm|mov|mkv|avi)$/i.test(name)

const NOTE = 'text-xs leading-relaxed text-fg-3'
const CARD = 'rounded-md border border-line bg-panel'

/** 进度条：原生 <progress>（保留 value/max 语义），外观按规范着色 */
const PROGRESS =
  'h-1.5 w-full appearance-none overflow-hidden rounded-full [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-hover-2 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-brand [&::-webkit-progress-value]:transition-[width] [&::-webkit-progress-value]:duration-300'

/** 带加载态的图标按钮 */
function LoadingIconButton({
  label,
  loading,
  disabled,
  onClick,
  children
}: {
  label: string
  loading?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}): JSX.Element {
  return (
    <IconButton label={label} disabled={disabled || loading} onClick={onClick}>
      {loading ? <Loader2 className="animate-spin" /> : children}
    </IconButton>
  )
}

function DirectoryRow({ directory, disabled, onChange }: { directory?: string; disabled?: boolean; onChange: () => void }): JSX.Element {
  return (
    <div className="flex items-center gap-2 rounded-sm bg-hover px-2.5 py-1.5 text-xs text-fg-2">
      <FolderOpen className="size-3.5 shrink-0 text-fg-3" />
      <span className="min-w-0 flex-1 truncate" title={directory}>
        {directory}
      </span>
      <Button size="xs" variant="ghost" disabled={disabled} onClick={onChange}>
        更改位置
      </Button>
    </div>
  )
}

function LimitField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }): JSX.Element {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs text-fg-2">
        {label}
      </label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        max={1000000}
        step={1}
        value={value}
        onChange={(e) => {
          const n = Math.floor(Number(e.currentTarget.value))
          onChange(Number.isFinite(n) ? Math.max(0, Math.min(1000000, n)) : 0)
        }}
      />
    </div>
  )
}

export default function ResourcesPage({ isActive = true }: { isActive?: boolean }): JSX.Element {
  const navigate = useNavigate()
  const [query, setQuery] = usePersistentState<string>('ytensub:resource-query', '')
  const [tab, setTab] = useState<'search' | 'active' | 'completed'>('search')
  const [results, setResults] = useState<ResourceResult[]>([])
  const [searched, setSearched] = useState(false)
  const [searching, setSearching] = useState(false)
  const [tasks, setTasks] = useState<DownloadTask[]>([])
  const [settings, setSettings] = useState<DownloadSettings | null>(null)
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [magnetOpen, setMagnetOpen] = useState(false)
  const [magnet, setMagnet] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [preview, setPreview] = useState<ResourcePreview | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const [adding, setAdding] = useState(false)
  const [busyTask, setBusyTask] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [draft, setDraft] = useState<DownloadSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [forgetTarget, setForgetTarget] = useState<DownloadTask | null>(null)
  const previewRequest = useRef(0)
  const mounted = useRef(true)

  const refresh = useCallback(async (): Promise<void> => {
    const snapshot = await api.resourceSnapshot()
    if (!mounted.current) return
    setSettings(snapshot.settings)
    setTasks(snapshot.tasks)
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; void api.resourceCancelPreview().catch(() => {}) }
  }, [])

  useEffect(() => {
    if (!isActive) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async (): Promise<void> => {
      try { await refresh() } catch (e) { if (!cancelled && mounted.current) setError(message(e)) }
      if (!cancelled) timer = setTimeout(() => { void tick() }, 2500)
    }
    void tick()
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [isActive, refresh])

  const search = async (): Promise<void> => {
    if (!query.trim() || searching) return
    setError(''); setSearching(true); setSearched(true); setResults([])
    try { setResults(await api.resourceSearch(query.trim())) } catch (e) { setError(message(e)) }
    finally { setSearching(false) }
  }

  const prepare = async (uri?: string): Promise<void> => {
    const request = ++previewRequest.current
    setError(''); setMagnetOpen(false); setPreviewOpen(true); setPreparing(true); setPreview(null)
    try {
      const result = uri ? await api.resourcePreview(uri) : await api.resourcePickTorrent()
      if (request !== previewRequest.current || !mounted.current) return
      if (!result) { setPreviewOpen(false); return }
      setPreview(result)
      setSelected(result.files.filter((file) => isVideo(file.name)).map((file) => file.index))
    } catch (e) {
      if (request === previewRequest.current) { setPreviewOpen(false); setError(message(e)) }
    } finally { if (request === previewRequest.current) setPreparing(false) }
  }

  const closePreview = (): void => {
    if (adding) return
    ++previewRequest.current
    setPreviewOpen(false); setPreparing(false)
    void api.resourceCancelPreview().catch(() => {})
  }

  const chooseDirectory = async (): Promise<void> => {
    try { const result = await api.resourcePickDirectory(); if (result) setSettings(result) } catch (e) { setError(message(e)) }
  }

  const add = async (): Promise<void> => {
    if (!preview || !selected.length || adding) return
    setAdding(true); setError('')
    try {
      await api.resourceAdd(preview.token, selected)
      setPreviewOpen(false); setTab('active'); await refresh()
    } catch (e) { setError(message(e)) } finally { setAdding(false) }
  }

  const action = async (id: string, operation: 'pause' | 'start' | 'forget'): Promise<void> => {
    setBusyTask(id); setError('')
    try { await api.resourceAction(id, operation); await refresh() } catch (e) { setError(message(e)) }
    finally { setBusyTask(null) }
  }

  const play = async (id: string, index: number): Promise<void> => {
    setBusyTask(id); setError('')
    try {
      const video = await api.resourceOpenVideo(id, index)
      void navigate('/local', { state: { downloadedVideo: video, downloadRequest: crypto.randomUUID() } })
    } catch (e) { setError(message(e)) } finally { setBusyTask(null) }
  }

  const saveSettings = async (): Promise<void> => {
    if (!draft) return
    setSaving(true); setError('')
    try {
      const saved = await api.resourceConfigure({ downloadLimitKB: draft.downloadLimitKB, uploadLimitKB: draft.uploadLimitKB, seedAfterDownload: draft.seedAfterDownload })
      setSettings(saved); setSettingsOpen(false)
    } catch (e) { setError(message(e)) } finally { setSaving(false) }
  }

  const activeCount = tasks.filter((task) => !isCompletedDownload(task)).length
  const completedCount = tasks.filter(isCompletedDownload).length
  const shownTasks = tasks.filter((task) => tab === 'completed' ? isCompletedDownload(task) : !isCompletedDownload(task))
  const errorText = error ? <p role="alert" className="text-xs text-danger">{error}</p> : null

  const taskStatus = (task: DownloadTask): string =>
    task.state === 'initializing'
      ? isCompletedDownload(task) ? '已完成 · 正在校验本地文件' : '正在校验本地文件'
      : task.finished
        ? task.state === 'live' ? '做种中' : '已完成'
        : ({ live: task.downloadSpeed > 0 ? '下载中' : task.peers ? '已连接节点，等待数据' : '正在寻找节点', paused: '已暂停', error: '下载出错' })[task.state]

  return (
    <PageShell
      v2
      title="资源"
      desc="搜索视频资源，选择文件下载，完成后直接播放。"
      actions={
        <>
          <IconButton label="添加磁力" onClick={() => setMagnetOpen(true)}><Magnet /></IconButton>
          <IconButton label="添加种子" onClick={() => void prepare()}><FilePlus /></IconButton>
          <IconButton label="下载设置" disabled={!settings} onClick={() => { setDraft(settings); setSettingsOpen(true) }}><Settings /></IconButton>
        </>
      }
    >
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
        <TabsList aria-label="资源视图">
          <TabsTrigger value="search">搜索</TabsTrigger>
          <TabsTrigger value="active">下载中 ({activeCount})</TabsTrigger>
          <TabsTrigger value="completed">已完成 ({completedCount})</TabsTrigger>
        </TabsList>
      </Tabs>

      {error && (
        <div role="alert" className="mt-3 flex items-start gap-2 rounded-sm bg-danger-soft px-3 py-2 text-[13px] text-danger">
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <button type="button" aria-label="关闭提示" className="shrink-0 rounded-xs p-0.5 hover:bg-danger/10" onClick={() => setError('')}>
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {tab === 'search' ? (
        <div className="mt-4 flex flex-col gap-3">
          <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); void search() }}>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-3" />
              <Input
                aria-label="搜索视频资源"
                placeholder="剧名、关键词或具体季集，例如 Young Sheldon S01E02"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                maxLength={160}
                className="h-9 pl-8"
              />
            </div>
            <Button type="submit" disabled={!query.trim() || searching}>
              {searching && <Loader2 className="animate-spin" />}
              搜索
            </Button>
          </form>
          <p className={NOTE}>来源：The Pirate Bay · 结果按做种人数排序。搜索具体集数时会匹配季集。</p>
          {!searched && <p className="py-10 text-center text-[13px] text-fg-2">输入剧名或关键词开始搜索，也可以添加磁力链接或种子文件。</p>}
          {searched && !searching && !results.length && !error && (
            <p className="py-10 text-center text-[13px] text-fg-2">没有找到匹配的视频资源，可尝试英文剧名、具体季集或整季名称。</p>
          )}
          <div className="flex flex-col gap-2">
            {results.map((result) => (
              <article key={result.id} className={cn(CARD, 'flex items-center gap-3 px-3.5 py-2.5')}>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <strong className="truncate text-[13px] font-medium text-fg" title={result.name}>{result.name}</strong>
                  <small className="text-xs text-fg-3">
                    {resourceSize(result.size)} · 做种 {result.seeders} · 下载 {result.leechers}
                    {result.added > 0 ? ` · ${new Date(result.added).toLocaleDateString()}` : ''}
                  </small>
                </div>
                <Button size="xs" variant="ghost" onClick={() => void api.openExternal(result.sourceUrl).catch((e) => setError(message(e)))}>来源</Button>
                <Button size="xs" onClick={() => void prepare(result.magnet)}>下载</Button>
              </article>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-xs text-fg-2">
            <FolderOpen className="size-3.5 shrink-0 text-fg-3" />
            <span className="min-w-0 flex-1 truncate" title={settings?.directory}>保存位置：{settings?.directory ?? '正在读取…'}</span>
            <LoadingIconButton
              label="刷新"
              loading={refreshing}
              onClick={async () => {
                setRefreshing(true); try { await refresh() } catch (e) { setError(message(e)) } finally { setRefreshing(false) }
              }}
            >
              <RefreshCw />
            </LoadingIconButton>
          </div>
          {!shownTasks.length && (
            <p className="py-10 text-center text-[13px] text-fg-2">
              {tab === 'completed' ? '还没有已完成的下载。' : '暂无下载任务，可从搜索结果添加。'}
            </p>
          )}
          {shownTasks.map((task) => {
            const files = task.files.filter((file) => file.selected)
            return (
              <article key={task.id} className={cn(CARD, 'flex flex-col gap-2.5 p-3.5')}>
                <div className="flex items-center gap-2">
                  <strong className="min-w-0 flex-1 truncate text-[13px] font-medium text-fg" title={task.name}>{task.name}</strong>
                  {task.state !== 'initializing' && (!task.finished || settings?.seedAfterDownload) && (
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={busyTask !== null}
                      onClick={() => void action(task.id, task.state === 'paused' || task.state === 'error' ? 'start' : 'pause')}
                    >
                      {task.state === 'paused' || task.state === 'error' ? task.finished ? '继续做种' : '继续' : '暂停'}
                    </Button>
                  )}
                  <IconButton label="打开文件夹" disabled={busyTask !== null} onClick={() => void api.resourceOpenFolder(task.id).catch((e) => setError(message(e)))}>
                    <FolderOpen />
                  </IconButton>
                  <IconButton label="删除任务（保留已下载文件）" disabled={busyTask !== null} onClick={() => setForgetTarget(task)} className="hover:text-danger">
                    <Trash2 />
                  </IconButton>
                </div>
                <progress
                  className={PROGRESS}
                  aria-label={`${task.name} ${task.state === 'initializing' ? '本地校验进度' : '下载进度'}`}
                  max={Math.max(1, task.total)}
                  value={task.finished ? Math.max(1, task.total) : task.downloaded}
                />
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-2 tabular-nums">
                  <span className={cn(task.state === 'error' && 'text-danger')}>{taskStatus(task)}</span>
                  <span>{task.state === 'initializing' ? '已校验 ' : ''}{resourceSize(task.downloaded)} / {resourceSize(task.total)}</span>
                  {task.state !== 'initializing' && (
                    <>
                      <span>↓ {resourceSize(task.downloadSpeed)}/s · ↑ {resourceSize(task.uploadSpeed)}/s</span>
                      <span>节点 {task.peers}</span>
                    </>
                  )}
                </div>
                {task.state === 'live' && !task.finished && task.downloadSpeed === 0 && (
                  <p className={NOTE}>
                    已发现 {task.discoveredPeers ?? task.peers} 个节点 · 连接中 {task.connectingPeers ?? 0} · 连接失败 {task.failedPeers ?? 0}。
                    {task.peers ? '已连接的节点暂未提供所选文件的数据。' : '正在通过 Tracker 和 DHT 寻找可用节点。'}
                  </p>
                )}
                {task.error && <p className="text-xs text-danger">{task.error}</p>}
                <details className="group/files">
                  <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-xs text-xs text-fg-2 select-none hover:text-fg [&::-webkit-details-marker]:hidden">
                    <ChevronRight className="size-3.5 transition-transform duration-150 group-open/files:rotate-90" />
                    文件列表（{files.length}）
                  </summary>
                  <div className="mt-2 flex flex-col gap-0.5">
                    {files.map((file) => (
                      <div key={file.index} className="flex h-8 items-center gap-2 rounded-sm px-2 text-xs hover:bg-hover">
                        <span className="min-w-0 flex-1 truncate text-fg" title={file.name}>{file.name}</span>
                        <small className="shrink-0 text-fg-3 tabular-nums">{resourceSize(file.size)}</small>
                        {isVideo(file.name) && (
                          <LoadingIconButton
                            label={task.state === 'initializing' ? '校验后播放' : file.completed ? '播放' : '下载后播放'}
                            disabled={task.state === 'initializing' || !file.completed || busyTask !== null}
                            loading={busyTask === task.id}
                            onClick={() => void play(task.id, file.index)}
                          >
                            <Play />
                          </LoadingIconButton>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              </article>
            )
          })}
        </div>
      )}

      <Dialog open={magnetOpen} onOpenChange={setMagnetOpen}>
        <DialogContent className="ui-v2 max-w-[440px]">
          <DialogHeader>
            <DialogTitle>添加磁力链接</DialogTitle>
          </DialogHeader>
          <Input aria-label="磁力链接" placeholder="magnet:?xt=urn:btih:…" value={magnet} onChange={(event) => setMagnet(event.currentTarget.value)} />
          <DialogFooter>
            <Button disabled={!magnet.trim()} onClick={() => void prepare(magnet)}>获取文件列表</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={previewOpen} onOpenChange={(o) => { if (!o) closePreview() }}>
        <DialogContent
          className="ui-v2 max-w-[600px]"
          showClose={!adding}
          onInteractOutside={(e) => { if (adding) e.preventDefault() }}
          onEscapeKeyDown={(e) => { if (adding) e.preventDefault() }}
        >
          <DialogHeader>
            <DialogTitle>选择下载文件</DialogTitle>
          </DialogHeader>
          {preparing ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center text-[13px] text-fg-2">
              <Loader2 className="size-5 animate-spin text-fg-3" />
              <p>正在获取文件列表，磁力链接可能需要等待节点响应…</p>
            </div>
          ) : preview && (
            <div className="flex min-w-0 flex-col gap-3">
              <strong className="truncate text-[13px] font-medium text-fg" title={preview.name}>{preview.name}</strong>
              <DirectoryRow directory={settings?.directory} disabled={adding} onChange={() => void chooseDirectory()} />
              <div className="flex gap-1">
                <Button size="xs" variant="ghost" disabled={adding} onClick={() => setSelected(preview.files.filter((file) => isVideo(file.name)).map((file) => file.index))}>只选视频</Button>
                <Button size="xs" variant="ghost" disabled={adding} onClick={() => setSelected(preview.files.map((file) => file.index))}>全选</Button>
                <Button size="xs" variant="ghost" disabled={adding} onClick={() => setSelected([])}>清空</Button>
              </div>
              <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto rounded-sm border border-line p-1">
                {preview.files.map((file) => (
                  <label key={file.index} className="flex h-8 cursor-pointer items-center gap-2 rounded-xs px-2 text-xs hover:bg-hover has-[:disabled]:cursor-default">
                    <input
                      type="checkbox"
                      className="size-3.5 shrink-0 accent-brand"
                      aria-label={file.name}
                      checked={selected.includes(file.index)}
                      disabled={adding}
                      onChange={(event) => setSelected(event.currentTarget.checked ? [...selected, file.index] : selected.filter((index) => index !== file.index))}
                    />
                    <span className="min-w-0 flex-1 truncate text-fg">{file.name}</span>
                    <small className="shrink-0 text-fg-3 tabular-nums">{resourceSize(file.size)}</small>
                  </label>
                ))}
              </div>
              <p className={NOTE}>
                已选 {selected.length} 个文件，共 {resourceSize(preview.files.filter((file) => selected.includes(file.index)).reduce((total, file) => total + file.size, 0))}
              </p>
            </div>
          )}
          {errorText}
          <DialogFooter>
            <Button variant="secondary" disabled={adding} onClick={closePreview}>取消</Button>
            {!preparing && (
              <Button disabled={!preview || !selected.length || adding} onClick={() => void add()}>
                {adding && <Loader2 className="animate-spin" />}
                开始下载
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={settingsOpen} onOpenChange={(o) => { if (!o && !saving) setSettingsOpen(false) }}>
        <DialogContent className="ui-v2 max-w-[440px]" showClose={!saving}>
          <DialogHeader>
            <DialogTitle>下载设置</DialogTitle>
          </DialogHeader>
          {draft && (
            <div className="flex flex-col gap-3">
              <DirectoryRow directory={settings?.directory} onChange={() => void chooseDirectory()} />
              <LimitField label="下载限速（KB/s，0 为不限速）" value={draft.downloadLimitKB} onChange={(v) => setDraft({ ...draft, downloadLimitKB: v })} />
              <LimitField label="上传限速（KB/s，0 为不限速）" value={draft.uploadLimitKB} onChange={(v) => setDraft({ ...draft, uploadLimitKB: v })} />
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-fg">
                <input
                  type="checkbox"
                  className="size-3.5 accent-brand"
                  checked={draft.seedAfterDownload}
                  onChange={(event) => setDraft({ ...draft, seedAfterDownload: event.currentTarget.checked })}
                />
                下载完成后继续做种
              </label>
              <p className={NOTE}>非零限速至少为 64 KB/s。搜索沿用应用代理；P2P 支持 SOCKS5 代理，HTTP 代理不用于 P2P。</p>
              <p className={NOTE}>下载过程中也可能上传已有分片。关闭应用会停止任务；再次打开资源页后可继续。</p>
              {errorText}
            </div>
          )}
          <DialogFooter>
            <Button disabled={saving || !draft} onClick={() => void saveSettings()}>
              {saving && <Loader2 className="animate-spin" />}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={forgetTarget !== null}
        onOpenChange={(o) => !o && setForgetTarget(null)}
        title="删除这个下载任务？"
        description={forgetTarget ? `「${forgetTarget.name}」将从列表中删除，已下载的文件保留。` : '已下载的文件保留。'}
        confirmLabel="删除任务"
        danger
        onConfirm={() => {
          const t = forgetTarget
          setForgetTarget(null)
          if (t) void action(t.id, 'forget')
        }}
      />
    </PageShell>
  )
}
