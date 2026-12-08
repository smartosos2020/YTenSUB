// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { TooltipProvider } from '../src/renderer/src/components/ui/tooltip'
import { VideoCard } from '../src/renderer/src/components/library/VideoCard'

afterEach(cleanup)

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return sources(p)
    return /\.(tsx?|css)$/.test(name) ? [p] : []
  })
}

function lockedCard() {
  return render(
    <TooltipProvider>
      <VideoCard
        thumbnail="https://i.ytimg.com/vi/x/mqdefault.jpg"
        title="Locked video"
        channel="TED"
        locked
        onUnlock={vi.fn()}
        onOpen={vi.fn()}
        star={{ on: false, onAdd: vi.fn() }}
        menu={[{ label: '标记已看完', onSelect: vi.fn() }]}
      />
    </TooltipProvider>
  )
}

describe('片库视频卡片', () => {
  it('锁定卡用普通 filter 模糊缩略图和文字，不用 backdrop-filter', () => {
    const { container, getByRole } = lockedCard()
    expect(getByRole('button', { name: /开通会员解锁/ })).toBeTruthy()
    const thumb = container.querySelector('img')!.closest('.aspect-video')!
    const text = getByRole('button', { name: 'Locked video' }).parentElement!
    expect(thumb.className).toContain('blur-md')
    expect(text.className).toContain('blur-md')
    expect(container.innerHTML).not.toContain('backdrop-blur')
  })

  it('未锁定的卡片不模糊', () => {
    const { container } = render(
      <TooltipProvider>
        <VideoCard thumbnail="t.jpg" title="Open video" channel="TED" onOpen={vi.fn()} />
      </TooltipProvider>
    )
    expect(container.innerHTML).not.toContain('blur-md')
  })

  // Electron 窗口最大化时，页面里只要有成批的 backdrop-filter，滚动后 Chromium 就漏画：
  // 拖滚动条时卡片整片空白闪烁，创作者横条滚动后只剩鼠标下那一个
  it('渲染进程不使用 backdrop-filter', () => {
    const offenders = sources('src/renderer/src').filter((f) =>
      /\bbackdrop-(blur|saturate|brightness|contrast|grayscale|hue-rotate|invert|opacity|sepia)\b|backdrop-filter\s*:/.test(
        readFileSync(f, 'utf8')
      )
    )
    expect(offenders).toEqual([])
  })
})
