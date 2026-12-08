import { useState, type JSX, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import { api } from '../api'
import { CEFR_LEVELS, CefrLevel, FAV_TAG_PRESETS, Favorite, Folder } from '../../../shared/types'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { IconButton } from './ui/icon-button'
import { Segmented } from './ui/segmented'
import { FilterChip } from './library/chips'

interface Props {
  fav: Favorite
  folders: Folder[]
  onClose: () => void
  /** 保存后由父组件刷新列表 */
  onSaved: () => void
}

function Field({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-fg-3">{label}</h3>
      {children}
    </section>
  )
}

const LEVEL_OPTIONS = [
  { value: 'none', label: '未评估' },
  ...CEFR_LEVELS.map((l) => ({ value: l, label: l }))
]

/** 编辑收藏：分类 + 难度（CEFR，可重新估算）+ 内容标签（预设/自定义，多选） */
export default function EditFavModal({ fav, folders, onClose, onSaved }: Props): JSX.Element {
  const [folderId, setFolderId] = useState<string | null>(fav.folderId)
  const [level, setLevel] = useState<CefrLevel | ''>(fav.level ?? '')
  const [tags, setTags] = useState<string[]>(fav.tags ?? [])
  const [newTag, setNewTag] = useState('')
  const [newFolder, setNewFolder] = useState('')
  // 弹窗里新建的分类：立即创建并选中（取消也不撤销，同旧版）
  const [createdFolders, setCreatedFolders] = useState<Folder[]>([])
  const [estimating, setEstimating] = useState(false)
  const [estMsg, setEstMsg] = useState('')

  const toggleTag = (t: string): void =>
    setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]))

  const addCustomTag = (): void => {
    const t = newTag.trim()
    if (!t || tags.includes(t)) return
    setTags([...tags, t])
    setNewTag('')
  }

  const reEstimate = async (): Promise<void> => {
    setEstimating(true)
    setEstMsg('')
    try {
      const lv = await api.favEstimateLevel(fav.videoId)
      if (lv && CEFR_LEVELS.includes(lv as CefrLevel)) {
        setLevel(lv as CefrLevel)
        setEstMsg('已重新估算（手动保存后生效；手动选定的等级不会被自动估值覆盖）')
      } else {
        setEstMsg('估算失败：该视频没有可用字幕（或 LLM 未配置）')
      }
    } finally {
      setEstimating(false)
    }
  }

  const save = async (): Promise<void> => {
    const manualLevel = level !== (fav.level ?? '')
    await api.favUpdateMeta(fav.videoId, {
      level: level === '' ? null : level,
      // 手动改过难度 → 标记为手动；没改则沿用原标记（估值仍可更新）
      levelAuto: manualLevel ? false : fav.levelAuto,
      tags
    })
    if (folderId !== fav.folderId) await api.favMove(fav.videoId, folderId)
    onSaved()
    onClose()
  }

  const customTags = tags.filter((t) => !FAV_TAG_PRESETS.includes(t))
  const allFolders = [...folders, ...createdFolders.filter((c) => !folders.some((f) => f.id === c.id))]

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="ui-v2 max-w-[480px]">
        <DialogHeader>
          <DialogTitle>编辑收藏</DialogTitle>
          <DialogDescription className="truncate" title={fav.title}>
            {fav.title || fav.videoId}
          </DialogDescription>
        </DialogHeader>

        <Field label="难度（CEFR）">
          <Segmented
            ariaLabel="难度"
            value={level === '' ? 'none' : level}
            onChange={(v) => setLevel(v === 'none' ? '' : (v as CefrLevel))}
            options={LEVEL_OPTIONS}
          />
          <div className="flex flex-wrap items-center gap-2">
            {fav.levelAuto && fav.level && (
              <span className="text-xs text-fg-3">当前为自动估值（{fav.level}）</span>
            )}
            <Button size="xs" variant="secondary" disabled={estimating} onClick={() => void reEstimate()}>
              {estimating ? '估算中…' : '重新估算'}
            </Button>
          </div>
          {estMsg && <p className="text-xs text-fg-2">{estMsg}</p>}
        </Field>

        <Field label="内容标签">
          <div className="flex flex-wrap gap-1.5">
            {FAV_TAG_PRESETS.map((t) => (
              <FilterChip key={t} selected={tags.includes(t)} onClick={() => toggleTag(t)}>
                {t}
              </FilterChip>
            ))}
            {customTags.map((t) => (
              <button
                key={t}
                type="button"
                title="点击移除自定义标签"
                onClick={() => toggleTag(t)}
                className="flex h-7 items-center gap-1 rounded-full bg-brand pr-2 pl-3 text-xs font-medium text-white outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {t}
                <X className="size-3" />
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addCustomTag()}
              placeholder="自定义标签…"
              className="w-48"
            />
            <IconButton label="添加标签" disabled={!newTag.trim()} onClick={addCustomTag}>
              <Plus />
            </IconButton>
          </div>
        </Field>

        <Field label="分类">
          <div className="flex flex-wrap gap-1.5">
            <FilterChip selected={folderId === null} onClick={() => setFolderId(null)}>
              未分类
            </FilterChip>
            {allFolders.map((f) => (
              <FilterChip key={f.id} selected={folderId === f.id} onClick={() => setFolderId(f.id)}>
                {f.name}
              </FilterChip>
            ))}
          </div>
          <Input
            value={newFolder}
            onChange={(e) => setNewFolder(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newFolder.trim()) {
                void api.folderAdd(newFolder.trim()).then((f) => {
                  setCreatedFolders((cur) => [...cur, f])
                  setFolderId(f.id)
                  setNewFolder('')
                })
              }
            }}
            placeholder="新建分类…（回车创建）"
            className="w-48"
          />
        </Field>

        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button onClick={() => void save()}>保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
