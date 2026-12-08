import { useEffect, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import type { LocalVideoFolder } from '../../../shared/local-media'
import { api } from '../api'
import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FolderOpen,
  FolderPlus,
  Loader2,
  Play,
  RefreshCw,
  X
} from 'lucide-react'
import { cn, keepFocus } from '@renderer/lib/utils'
import { IconButton } from './ui/icon-button'

interface Props {
  currentPath?: string
  openingPath: string | null
  onPlay: (filePath: string) => void
  actionsContainer: HTMLSpanElement | null
  refreshContainer: HTMLSpanElement | null
  onShowPlaylist: () => void
}

export default function LocalPlaylist({ currentPath, openingPath, onPlay, actionsContainer, refreshContainer, onShowPlaylist }: Props): JSX.Element {
  const [folders, setFolders] = useState<LocalVideoFolder[]>([])
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    void api.localPlaylistList()
      .then((result) => { if (alive) setFolders(result) })
      .catch(() => { if (alive) setError('无法读取播放列表，请点击刷新重试') })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [currentPath])

  const refresh = async (): Promise<void> => {
    onShowPlaylist()
    setBusy(true)
    setError('')
    try {
      setFolders(await api.localPlaylistList())
    } catch {
      setError('无法读取播放列表，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const addFolder = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const folder = await api.localPlaylistAddFolder()
      if (!folder) return
      setFolders((previous) => [...previous.filter((item) => item.path !== folder.path), folder])
      setCollapsed((previous) => {
        const next = new Set(previous)
        next.delete(folder.path)
        return next
      })
      onShowPlaylist()
    } catch {
      setError('无法添加文件夹，请检查路径和读取权限')
    } finally {
      setBusy(false)
    }
  }

  const removeFolder = async (folderPath: string): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await api.localPlaylistRemoveFolder(folderPath)
      setFolders((previous) => previous.filter((folder) => folder.path !== folderPath))
    } catch {
      setError('移出播放列表失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const toggleFolder = (folderPath: string): void => {
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (next.has(folderPath)) next.delete(folderPath)
      else next.add(folderPath)
      return next
    })
  }

  return (
    <div className="local-playlist ui-v2 flex min-h-0 min-w-0 flex-1 flex-col">
      {actionsContainer && createPortal(
        <IconButton label="添加文件夹" disabled={busy} onMouseDown={keepFocus} onClick={() => void addFolder()}>
          <FolderPlus />
        </IconButton>,
        actionsContainer
      )}
      {refreshContainer && createPortal(
        <IconButton label="刷新播放列表" disabled={busy} onMouseDown={keepFocus} onClick={() => void refresh()}>
          <RefreshCw className={busy ? 'animate-spin' : undefined} />
        </IconButton>,
        refreshContainer
      )}
      {error && <Message tone="error">{error}</Message>}
      {busy && <Message tone="busy">正在读取文件夹…</Message>}
      <div className="local-playlist-folders min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {!busy && !folders.length && <Message tone="empty">添加视频所在的文件夹，点击视频即可播放</Message>}
        {folders.map((folder) => {
          const open = !collapsed.has(folder.path)
          const Arrow = open ? ChevronDown : ChevronRight
          return (
            <section className="local-playlist-folder mb-1" key={folder.path}>
              <div className="local-playlist-folder-header flex items-center gap-0.5">
                <button
                  type="button"
                  className="local-playlist-folder-toggle flex min-w-0 flex-1 items-center gap-1.5 rounded-[8px] px-2 py-1.5 text-left text-[13px] text-fg-2 outline-none transition-colors duration-150 hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-ring/50"
                  aria-expanded={open}
                  onMouseDown={keepFocus}
                  title={folder.path}
                  onClick={() => toggleFolder(folder.path)}
                >
                  <Arrow className="size-3.5 shrink-0 text-fg-3" aria-hidden />
                  <b className="min-w-0 flex-1 truncate font-medium">{folder.name}</b>
                  <small className="text-xs tabular-nums text-fg-3">{folder.videos.length}</small>
                </button>
                <IconButton
                  label="移出播放列表"
                  aria-label={`将 ${folder.name} 移出播放列表`}
                  disabled={busy}
                  className="local-playlist-remove text-fg-3"
                  onClick={() => void removeFolder(folder.path)}
                >
                  <X />
                </IconButton>
              </div>
              {open && (
                <div className="local-playlist-videos pl-3">
                  {folder.error && <Message tone="error">{folder.error}</Message>}
                  {!folder.error && !folder.videos.length && <Message tone="empty">此文件夹中没有支持的视频文件</Message>}
                  {folder.videos.map((video) => {
                    const current = currentPath === video.path
                    return (
                      <button
                        type="button"
                        key={video.path}
                        className={cn(
                          'local-playlist-video flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-xs outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default',
                          current ? 'selected bg-brand-soft text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg disabled:hover:bg-transparent'
                        )}
                        aria-current={current ? 'true' : undefined}
                        disabled={openingPath !== null}
                        title={video.name}
                        onMouseDown={keepFocus}
                        onClick={() => onPlay(video.path)}
                      >
                        <Play className={cn('size-3 shrink-0', current ? 'fill-current text-brand-text' : 'text-fg-3')} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{video.name}</span>
                        {openingPath === video.path && (
                          <small className="inline-flex shrink-0 items-center gap-1 text-fg-3">
                            <Loader2 className="size-3 animate-spin" aria-hidden />
                            打开中…
                          </small>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}

/** 列表里的提示语：错误（role=alert）/ 读取中（role=status）/ 空 */
function Message({ tone, children }: { tone: 'error' | 'busy' | 'empty'; children: string }): JSX.Element {
  const Icon = tone === 'error' ? CircleAlert : tone === 'busy' ? Loader2 : FolderOpen
  return (
    <p
      className={cn(
        'local-playlist-message mx-2 my-2.5 flex items-start gap-1.5 text-xs leading-relaxed',
        tone === 'error' ? 'text-danger' : 'text-fg-3'
      )}
      role={tone === 'error' ? 'alert' : tone === 'busy' ? 'status' : undefined}
    >
      <Icon className={cn('mt-0.5 size-3.5 shrink-0', tone === 'busy' && 'animate-spin')} aria-hidden />
      {children}
    </p>
  )
}
