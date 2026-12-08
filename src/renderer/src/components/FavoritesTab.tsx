import { useEffect, useState, type JSX } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronDown, ChevronRight, LayoutGrid, List, Star } from 'lucide-react'
import { api, FAVS_CHANGED_EVENT } from '../api'
import { openVideoInBrowse } from '../lib/open-video'
import { cn, keepFocus } from '@renderer/lib/utils'
import { Favorite, Folder } from '../../../shared/types'
import { IconButton } from './ui/icon-button'
import { EmptyState } from './ui/empty-state'

interface Group {
  key: string
  name: string
  items: Favorite[]
}

/** 观看页右栏里的收藏列表：按分类分组，组可折叠，网格 / 列表两种展示，点击视频直接打开 */
export default function FavoritesTab(): JSX.Element {
  const [folders, setFolders] = useState<Folder[]>([])
  const [favorites, setFavorites] = useState<Favorite[]>([])
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  // 展示模式：网格（缩略图+标题块，每行两个）/ 列表（前置小缩略图）
  const [mode, setMode] = useState<'grid' | 'list'>('grid')
  const navigate = useNavigate()

  useEffect(() => {
    const load = (): void => {
      void Promise.all([api.folderList(), api.favList()]).then(([fs, favs]) => {
        setFolders(fs)
        setFavorites(favs)
      })
    }
    load()
    window.addEventListener(FAVS_CHANGED_EVENT, load)
    return () => window.removeEventListener(FAVS_CHANGED_EVENT, load)
  }, [])

  const groups: Group[] = [
    ...folders.map((f) => ({
      key: f.id,
      name: f.name,
      items: favorites.filter((v) => v.folderId === f.id)
    })),
    { key: '', name: '未分类', items: favorites.filter((v) => v.folderId === null) }
  ].filter((g) => g.items.length > 0)

  const toggle = (key: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  if (favorites.length === 0) {
    return <EmptyState icon={Star} title="还没有收藏，点标题栏收藏按钮收藏当前视频" />
  }

  return (
    <div className="ui-v2 min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      <div className="flex justify-end gap-0.5 px-1 pb-1">
        <IconButton label="网格" active={mode === 'grid'} onMouseDown={keepFocus} onClick={() => setMode('grid')}>
          <LayoutGrid />
        </IconButton>
        <IconButton label="列表" active={mode === 'list'} onMouseDown={keepFocus} onClick={() => setMode('list')}>
          <List />
        </IconButton>
      </div>
      {groups.map((g) => {
        const open = !collapsed.has(g.key)
        const Arrow = open ? ChevronDown : ChevronRight
        return (
          <section key={g.key} className="mb-1">
            <button
              type="button"
              aria-expanded={open}
              onMouseDown={keepFocus}
              onClick={() => toggle(g.key)}
              className="flex w-full items-center gap-1.5 rounded-[8px] px-2 py-1.5 text-left text-[13px] text-fg-2 outline-none transition-colors duration-150 select-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <Arrow className="size-3.5 shrink-0 text-fg-3" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{g.name}</span>
              <span className="text-xs tabular-nums text-fg-3">{g.items.length}</span>
            </button>
            {open && (
              <div
                className={cn(
                  'px-1 pt-1 pb-2',
                  mode === 'grid' ? 'grid grid-cols-2 gap-2' : 'flex flex-col gap-0.5'
                )}
              >
                {g.items.map((fav) => (
                  <button
                    type="button"
                    key={fav.videoId}
                    onMouseDown={keepFocus}
                    onClick={() => openVideoInBrowse(navigate, fav.videoId)}
                    className={cn(
                      'group min-w-0 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50',
                      mode === 'grid'
                        ? 'overflow-hidden rounded-[10px] border border-line bg-elev hover:border-line-2'
                        : 'flex items-center gap-2 rounded-[8px] p-1.5 hover:bg-hover'
                    )}
                  >
                    <img
                      src={fav.thumbnail}
                      loading="lazy"
                      alt=""
                      className={cn(
                        'aspect-video shrink-0 bg-hover object-cover',
                        mode === 'grid' ? 'block w-full' : 'w-24 rounded-[6px]'
                      )}
                    />
                    <div className={cn('min-w-0', mode === 'grid' && 'px-2 pt-1.5 pb-2')}>
                      <div className="line-clamp-2 text-[13px] leading-snug text-fg">{fav.title}</div>
                      <div className="mt-0.5 truncate text-xs text-fg-3">{fav.channel}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
