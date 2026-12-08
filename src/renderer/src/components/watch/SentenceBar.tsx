import type { JSX, MouseEvent } from 'react'
import { Ellipsis, Pause, Play, Repeat1, SkipBack, SkipForward } from 'lucide-react'
import { MORE_RATES, RATE_PRESETS, SLOW_RATE } from '../../../../shared/sentence-nav'
import type { SentenceControls } from '@renderer/hooks/useSentenceControls'
import { IconButton } from '@renderer/components/ui/icon-button'
import { Segmented } from '@renderer/components/ui/segmented'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'

/** 鼠标按下不抢焦点：点完按钮，Space / 方向键等快捷键仍然生效 */
const keepFocus = (e: MouseEvent): void => e.preventDefault()

const rateLabel = (rate: number): string => `${rate}×`

const RATE_OPTIONS = RATE_PRESETS.map((rate) => ({
  value: String(rate),
  label: rateLabel(rate),
  ...(rate === SLOW_RATE ? { tip: '慢放', shortcut: 'S' } : {})
}))

/**
 * 切句条：上一句 / 单句循环 / 播放暂停 / 下一句 / 倍速，下面一行是句子进度和快捷键提示。
 * disabled：没有字幕，切句与循环不可用；playDisabled：没有可播放的视频，播放按钮不可用
 */
export function SentenceBar({
  controls,
  disabled,
  playDisabled = false
}: {
  controls: SentenceControls
  disabled: boolean
  playDisabled?: boolean
}): JSX.Element {
  const { looping, playing, rate, progress } = controls
  const preset = (RATE_PRESETS as readonly number[]).includes(rate) ? String(rate) : null
  return (
    <div className="ui-v2 mt-auto flex shrink-0 flex-col gap-1.5 border-t border-line px-2.5 pt-2 pb-2.5 text-fg">
      <div className="flex flex-wrap items-center gap-1">
        <div className="flex items-center gap-0.5">
          <IconButton label="上一句" shortcut="↑" disabled={disabled} onMouseDown={keepFocus} onClick={controls.prev}>
            <SkipBack />
          </IconButton>
          <IconButton
            label={looping ? '关闭单句循环' : '单句循环当前字幕'}
            shortcut="R"
            active={looping}
            disabled={disabled}
            onMouseDown={keepFocus}
            onClick={controls.toggleLoop}
          >
            <Repeat1 />
          </IconButton>
          <IconButton
            label={playing ? '暂停' : '播放'}
            shortcut="Space"
            disabled={playDisabled}
            onMouseDown={keepFocus}
            onClick={controls.togglePlay}
          >
            {playing ? <Pause /> : <Play />}
          </IconButton>
          <IconButton label="下一句" shortcut="↓" disabled={disabled} onMouseDown={keepFocus} onClick={controls.next}>
            <SkipForward />
          </IconButton>
        </div>
        <div className="ml-auto flex items-center gap-0.5">
          <Segmented
            ariaLabel="倍速"
            value={preset}
            onChange={(v) => controls.setRate(Number(v))}
            options={RATE_OPTIONS}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="更多倍速" onMouseDown={keepFocus}>
                <Ellipsis />
              </IconButton>
            </DropdownMenuTrigger>
            {/* 关闭后不把焦点还给按钮：焦点留在按钮上时宿主快捷键会被跳过 */}
            <DropdownMenuContent align="end" className="min-w-24" onCloseAutoFocus={(e) => e.preventDefault()}>
              {MORE_RATES.map((r) => (
                <DropdownMenuCheckboxItem key={r} checked={rate === r} onSelect={() => controls.setRate(r)}>
                  {rateLabel(r)}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className="flex items-center gap-2 text-[11px] text-fg-3">
        {progress.total > 0 && (
          <span className="shrink-0 tabular-nums">{`第 ${progress.n} / ${progress.total} 句`}</span>
        )}
        <span className="ml-auto min-w-0 truncate">Space 播放 · ↑↓ 切句 · R 循环 · S 慢放</span>
      </div>
    </div>
  )
}
