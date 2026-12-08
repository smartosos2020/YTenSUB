// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MantineProvider } from '@mantine/core'
import { DEFAULT_SETTINGS } from '../src/shared/types'

// api.ts 在模块加载时读取 window.api：必须先装好 mock 再动态 import App
const apiMock = {
  settingsGet: vi.fn(async () => ({ ...DEFAULT_SETTINGS })),
  settingsSet: vi.fn(async (p: unknown) => p),
  vocabList: vi.fn(async () => []),
  vocabAdd: vi.fn(async (v: unknown) => v),
  vocabRemove: vi.fn(async () => undefined),
  vocabReview: vi.fn(async () => undefined),
  vocabVisualGet: vi.fn(async () => null),
  vocabVisualCacheSize: vi.fn(async () => 0),
  vocabVisualCacheClear: vi.fn(async () => undefined),
  localPlaylistList: vi.fn(async () => []),
  localPickVideo: vi.fn(async () => ({
    path: 'C:\\video\\episode.mp4', url: 'ytensub-media://test', name: 'episode.mp4',
    query: 'episode', extension: 'mp4', size: 1024, hash: null,
    sidecarSubtitle: { fileName: 'episode.srt', text: '1\n00:00:00,000 --> 00:10:00,000\nHello world\n' }
  })),
  favList: vi.fn(async () => []),
  favAdd: vi.fn(async (f: unknown) => f),
  favRemove: vi.fn(async () => undefined),
  favIs: vi.fn(async () => false),
  favMove: vi.fn(async () => undefined),
  favUpdateMeta: vi.fn(async () => undefined),
  favEstimateLevel: vi.fn(async () => null),
  folderList: vi.fn(async () => []),
  folderAdd: vi.fn(async () => undefined),
  folderRemove: vi.fn(async () => undefined),
  translate: vi.fn(async () => null),
  translateZhBatch: vi.fn(async (t: string[]) => t.map(() => null)),
  dictPronounce: vi.fn(async () => null),
  shadowingGet: vi.fn(async () => null),
  shadowingList: vi.fn(async () => []),
  shadowingGenerate: vi.fn(async () => ({ error: 'no-captions' })),
  llmTest: vi.fn(async () => ({ ok: false, ms: 1 })),
  translateContext: vi.fn(async () => null),
  syncStart: vi.fn(async () => null),
  syncStop: vi.fn(async () => {}),
  syncRotateToken: vi.fn(async () => null),
  statsGet: vi.fn(async () => ({})),
  captionsFetchText: vi.fn(async () => null),
  captionsGetCache: vi.fn(async () => null),
  captionsPutCache: vi.fn(async () => {}),
  captionsCacheSize: vi.fn(async () => 0),
  captionsClearCache: vi.fn(async () => {}),
  appVersion: vi.fn(async () => '0.0.0-test'),
  updateInstall: vi.fn(),
  updateCheck: vi.fn(async () => 'latest' as const),
  updateOpenReleases: vi.fn(),
  openExternal: vi.fn(async () => undefined),
  onUpdateAvailable: vi.fn(() => () => {}),
  onUpdateDownloaded: vi.fn(() => () => {}),
  onUpdateProgress: vi.fn(() => () => {}),
  onUpdateError: vi.fn(() => () => {}),
  saveTextFile: vi.fn(async () => null),
  dataExport: vi.fn(async () => null),
  dataImport: vi.fn(async () => null),
  windowMinimize: vi.fn(),
  windowToggleMaximize: vi.fn(),
  windowClose: vi.fn(),
  onWindowMaximizeChanged: vi.fn(() => () => {}),
  getWebviewPreloadPath: vi.fn(async () => 'file:///mock/preload.js'),
  authGet: vi.fn(async () => null),
  authSet: vi.fn(async () => undefined),
  entitlementGet: vi.fn(async () => null),
  entitlementSet: vi.fn(async () => undefined)
}
;(window as unknown as { api: unknown }).api = apiMock

// jsdom 没有 matchMedia
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia
}

// jsdom 没有 ResizeObserver（设置页的 Mantine SegmentedControl 需要）
if (!('ResizeObserver' in globalThis)) {
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
}

vi.mock('../src/renderer/src/hooks/useLocalAudioFallback', () => ({
  useLocalAudioFallback: () => ({ kind: 'idle' })
}))

const { act, cleanup, fireEvent, render, within } = await import('@testing-library/react')
const { default: App } = await import('../src/renderer/src/App')
const { VOCAB_CHANGED_EVENT } = await import('../src/renderer/src/api')

beforeEach(() => {
  window.location.hash = '/browse'
  localStorage.clear()
  vi.clearAllMocks()
})
afterEach(cleanup)

describe('App 冒烟', () => {
  it('切换菜单只暂停本地视频，返回后保留同一个播放器、进度和字幕', async () => {
    const view = render(<MantineProvider><App /></MantineProvider>)
    expect(view.getByRole('banner')).toBeTruthy()
    expect(view.getByRole('navigation', { name: '主菜单' })).toBeTruthy()
    await act(async () => { fireEvent.click(view.getByRole('link', { name: '本地' })) })
    // 本地页按路由懒加载：等页面块加载完再点
    const openButton = await view.findByRole('button', { name: '打开视频' })
    await act(async () => { fireEvent.click(openButton) })
    fireEvent.click(view.getByRole('button', { name: /开始播放/ }))
    const video = view.container.querySelector('video')!
    let paused = false
    const pause = vi.fn(() => { paused = true })
    Object.defineProperties(video, {
      paused: { configurable: true, get: () => paused },
      pause: { configurable: true, value: pause }
    })
    video.currentTime = 137.5
    fireEvent.timeUpdate(video)

    for (const menu of ['浏览', '收藏']) {
      await act(async () => { fireEvent.click(view.getByRole('link', { name: menu })) })
      expect(video.isConnected).toBe(true)
      expect(video.paused).toBe(true)
      expect((view.container.querySelector('.local-holder') as HTMLElement).style.display).toBe('none')
      await act(async () => { fireEvent.click(view.getByRole('link', { name: '本地' })) })
      expect(view.container.querySelector('video')).toBe(video)
      expect(video.currentTime).toBe(137.5)
      expect(video.paused).toBe(true)
      expect(view.container.querySelector('.caption-line')?.textContent).toBe('Hello world')
      expect(view.container.querySelector('.local-file-info')?.textContent).toContain('episode.srt')
    }
    expect(apiMock.localPickVideo).toHaveBeenCalledOnce()
    expect(pause).toHaveBeenCalledTimes(2)
    view.unmount()
    expect(video.isConnected).toBe(false)
  })

  it('title-bar 右栏 toggles the local side panel', async () => {
    const view = render(<MantineProvider><App /></MantineProvider>)
    await act(async () => { fireEvent.click(view.getByRole('link', { name: '本地' })) })
    await view.findByRole('button', { name: '打开视频' })
    const toggle = view.getByRole('button', { name: '右栏' })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    await act(async () => { fireEvent.click(toggle) })
    expect(localStorage.getItem('ytensub:local-side-collapsed')).toBe('1')
    expect(view.getByRole('button', { name: '右栏' }).getAttribute('aria-pressed')).toBe('false')
    expect(view.queryByRole('button', { name: '收起右栏' })).toBeNull()
  })

  it('离开浏览页后，隐藏的 BrowsePage 不再劫持全局快捷键与侧键导航', async () => {
    const view = render(<MantineProvider><App /></MantineProvider>)
    await act(async () => { await Promise.resolve() })
    const webview = view.container.querySelector('webview') as unknown as HTMLElement & {
      executeJavaScript: ReturnType<typeof vi.fn>
      goBack: ReturnType<typeof vi.fn>
    }
    expect(webview).toBeTruthy()
    webview.executeJavaScript = vi.fn(async () => undefined)
    webview.goBack = vi.fn()

    // 在浏览页激活时：空格和 Alt+← 正常触发 webview
    fireEvent.keyDown(document.body, { key: ' ' })
    fireEvent.keyDown(document.body, { key: 'ArrowLeft', altKey: true })
    expect(webview.executeJavaScript).toHaveBeenCalledTimes(1)
    expect(webview.goBack).toHaveBeenCalledTimes(1)

    // 切到收藏页（BrowsePage 以 display:none 保持挂载）
    await act(async () => { fireEvent.click(view.getByRole('link', { name: '收藏' })) })
    webview.executeJavaScript.mockClear()
    webview.goBack.mockClear()

    fireEvent.keyDown(document.body, { key: ' ' })
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' })
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    fireEvent.keyDown(document.body, { key: 'ArrowLeft', altKey: true })
    fireEvent.mouseUp(document.body, { button: 3 })
    expect(webview.executeJavaScript).not.toHaveBeenCalled()
    expect(webview.goBack).not.toHaveBeenCalled()

    // 切回浏览页后快捷键恢复生效
    await act(async () => { fireEvent.click(view.getByRole('link', { name: '浏览' })) })
    fireEvent.keyDown(document.body, { key: ' ' })
    expect(webview.executeJavaScript).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('观看页右栏有 字幕 / 本片生词 / 收藏夹 三个页签，各自显示空状态', async () => {
    const view = render(<MantineProvider><App /></MantineProvider>)
    await act(async () => { await Promise.resolve() })
    const pane = within(view.getByRole('complementary', { name: '观看页右栏' }))
    expect(pane.getAllByRole('tab').map((t) => t.textContent)).toEqual(['字幕', '本片生词', '收藏夹'])
    expect(pane.getByRole('tab', { name: '字幕' }).getAttribute('aria-selected')).toBe('true')
    // 鼠标按下即切换，且不抢焦点（defaultPrevented），点完页签播控快捷键仍然生效
    let notPrevented = true
    await act(async () => { notPrevented = fireEvent.mouseDown(pane.getByRole('tab', { name: '收藏夹' })) })
    expect(notPrevented).toBe(false)
    expect(pane.getByRole('tab', { name: '收藏夹' }).getAttribute('aria-selected')).toBe('true')
    expect(await pane.findByText('还没有收藏，点标题栏收藏按钮收藏当前视频')).toBeTruthy()
    await act(async () => { fireEvent.mouseDown(pane.getByRole('tab', { name: '本片生词' })) })
    expect(pane.getByText('这个视频还没有收过生词')).toBeTruthy()
    // 切句条在右栏底部，三个页签共用
    expect(pane.getByRole('button', { name: '单句循环当前字幕' })).toBeTruthy()
    view.unmount()
  })

  it('浏览页按 R 切换单句循环；焦点在地址栏时按 r 不触发', async () => {
    const view = render(<MantineProvider><App /></MantineProvider>)
    await act(async () => { await Promise.resolve() })
    const loop = view.getByRole('button', { name: '单句循环当前字幕' })
    expect(loop.getAttribute('aria-pressed')).toBe('false')

    const address = view.getByLabelText('地址栏') as HTMLInputElement
    address.focus()
    fireEvent.keyDown(address, { key: 'r' })
    expect(loop.getAttribute('aria-pressed')).toBe('false')
    address.blur()

    fireEvent.keyDown(document.body, { key: 'r' })
    expect(loop.getAttribute('aria-pressed')).toBe('true')
    expect(loop.getAttribute('aria-label')).toBe('关闭单句循环')
    view.unmount()
  })

  it('浏览页播放键：页面里没有视频时保持"播放"，离开视频页回到"播放"', async () => {
    const view = render(<MantineProvider><App /></MantineProvider>)
    await act(async () => { await Promise.resolve() })
    const webview = view.container.querySelector('webview') as unknown as HTMLElement & {
      executeJavaScript: ReturnType<typeof vi.fn>
    }
    Object.assign(webview, { insertCSS: vi.fn(async () => '') })
    expect(view.getByRole('button', { name: '播放' })).toBeTruthy()

    // 首页 / 搜索页：切换脚本找不到 video，播放键不变
    webview.executeJavaScript = vi.fn(async () => false)
    await act(async () => { fireEvent.keyDown(document.body, { key: ' ' }) })
    expect(view.getByRole('button', { name: '播放' })).toBeTruthy()

    // 视频页：切换生效；随后导航离开视频页，播放键回到"播放"
    webview.executeJavaScript = vi.fn(async () => true)
    await act(async () => { fireEvent.keyDown(document.body, { key: ' ' }) })
    expect(view.getByRole('button', { name: '暂停' })).toBeTruthy()
    await act(async () => {
      webview.dispatchEvent(Object.assign(new Event('ipc-message'), {
        channel: 'ytensub', args: [{ kind: 'page', videoId: null, url: 'https://www.youtube.com/' }]
      }))
    })
    expect(view.getByRole('button', { name: '播放' })).toBeTruthy()
    view.unmount()
  })

  it('同一视频再次从收藏打开：webview 重新加载该视频，且不重挂载（保留 webview 历史）', async () => {
    const favA = {
      videoId: 'AAAAAAAAAAA', title: 'Video A', channel: 'Ch', thumbnail: '',
      folderId: null, addedAt: 0, level: 'B1'
    }
    apiMock.favList.mockImplementation(async () => [favA] as never[])
    try {
      const view = render(<MantineProvider><App /></MantineProvider>)
      await act(async () => { await Promise.resolve() })
      const webview = view.container.querySelector('webview') as unknown as HTMLElement
      let currentUrl = 'https://www.youtube.com/'
      const loadURL = vi.fn(async (url: string) => { currentUrl = url })
      Object.assign(webview, {
        loadURL,
        getURL: () => currentUrl,
        isLoading: () => false,
        insertCSS: vi.fn(async () => ''),
        executeJavaScript: vi.fn(async () => undefined)
      })
      await act(async () => { webview.dispatchEvent(new Event('dom-ready')) })

      const openFromFavorites = async (): Promise<void> => {
        await act(async () => { fireEvent.click(view.getByRole('link', { name: '收藏' })) })
        const title = await view.findByText('Video A')
        await act(async () => { fireEvent.click(title) })
      }

      await openFromFavorites()
      expect(loadURL).toHaveBeenCalledTimes(1)
      expect(loadURL).toHaveBeenLastCalledWith('https://www.youtube.com/watch?v=AAAAAAAAAAA')

      // 在 YouTube 里点了推荐视频 B，地址栏查询串仍是 ?v=A：再次打开 A 必须重新加载
      currentUrl = 'https://www.youtube.com/watch?v=BBBBBBBBBBB'
      await openFromFavorites()
      expect(loadURL).toHaveBeenCalledTimes(2)
      expect(loadURL).toHaveBeenLastCalledWith('https://www.youtube.com/watch?v=AAAAAAAAAAA')
      expect(view.container.querySelector('webview')).toBe(webview)

      // 正在看 A 时再点 A：不重载、不打断播放
      await openFromFavorites()
      expect(loadURL).toHaveBeenCalledTimes(2)
      view.unmount()
    } finally {
      apiMock.favList.mockImplementation(async () => [])
    }
  })

  it('在收藏页的地址栏输入关键词回车：切到浏览页并在原 webview 加载搜索页', async () => {
    const view = render(<MantineProvider><App /></MantineProvider>)
    await act(async () => { await Promise.resolve() })
    const webview = view.container.querySelector('webview') as unknown as HTMLElement
    expect(webview).toBeTruthy()
    const loadURL = vi.fn(async () => undefined)
    Object.assign(webview, {
      loadURL,
      getURL: () => 'https://www.youtube.com/',
      isLoading: () => false,
      insertCSS: vi.fn(async () => ''),
      executeJavaScript: vi.fn(async () => undefined)
    })
    await act(async () => { webview.dispatchEvent(new Event('dom-ready')) })

    await act(async () => { fireEvent.click(view.getByRole('link', { name: '收藏' })) })
    const address = view.getByPlaceholderText('搜索 YouTube 或粘贴视频链接') as HTMLInputElement
    expect(address.value).toBe('')
    await act(async () => {
      fireEvent.focus(address)
      fireEvent.change(address, { target: { value: 'hello' } })
      fireEvent.keyDown(address, { key: 'Enter' })
    })

    expect(view.getByRole('link', { name: '浏览' }).getAttribute('aria-current')).toBe('page')
    expect(loadURL).toHaveBeenCalledWith('https://www.youtube.com/results?search_query=hello')
    expect(view.container.querySelectorAll('webview')).toHaveLength(1)
    expect(view.container.querySelector('webview')).toBe(webview)
    view.unmount()
  })

  it('不在浏览页时后退按钮不可用', async () => {
    const view = render(<MantineProvider><App /></MantineProvider>)
    await act(async () => { await Promise.resolve() })
    expect((view.getByRole('button', { name: '后退' }) as HTMLButtonElement).disabled).toBe(false)

    await act(async () => { fireEvent.click(view.getByRole('link', { name: '收藏' })) })
    expect((view.getByRole('button', { name: '后退' }) as HTMLButtonElement).disabled).toBe(true)
    view.unmount()
  })

  it('设置页只回写变化的键：不覆盖别处改过的设置，文本框失焦才写盘', async () => {
    window.location.hash = '/settings'
    try {
      const view = render(<MantineProvider><App /></MantineProvider>)
      const proxy = await view.findByPlaceholderText(/留空 = 直连/)
      await act(async () => { await Promise.resolve() })
      apiMock.settingsSet.mockClear()

      // 主进程设置存储：settingsSet 按补丁合并（与 store.setSettings 一致）
      let stored = { ...DEFAULT_SETTINGS }
      apiMock.settingsGet.mockImplementation(async () => ({ ...stored }))
      apiMock.settingsSet.mockImplementation(async (patch: unknown) => {
        stored = { ...stored, ...(patch as Partial<typeof stored>) }
        return stored
      })
      // 标题栏字幕开关在别处改了设置：设置页收到广播刷新，不会再把旧快照整份写回
      stored = { ...stored, showCaptions: false }
      await act(async () => { window.dispatchEvent(new Event('ytensub:settings-changed')) })
      await act(async () => { fireEvent.click(view.getByRole('button', { name: /白天/ })) })
      expect(apiMock.settingsSet).toHaveBeenCalledTimes(1)
      expect(apiMock.settingsSet).toHaveBeenLastCalledWith({ theme: 'day' })

      // 逐字输入代理：不逐键写盘（避免半截代理地址被反复应用），失焦后一次写入
      for (const value of ['1', '127', '127.0.0.1:7890']) {
        fireEvent.change(proxy, { target: { value } })
      }
      expect(apiMock.settingsSet).toHaveBeenCalledTimes(1)
      await act(async () => { fireEvent.blur(proxy) })
      expect(apiMock.settingsSet).toHaveBeenCalledTimes(2)
      expect(apiMock.settingsSet).toHaveBeenLastCalledWith({ proxy: '127.0.0.1:7890' })
      expect((proxy as HTMLInputElement).value).toBe('127.0.0.1:7890')
      expect(stored.showCaptions).toBe(false)
      expect(stored.proxy).toBe('127.0.0.1:7890')
      view.unmount()
    } finally {
      apiMock.settingsGet.mockImplementation(async () => ({ ...DEFAULT_SETTINGS }))
      apiMock.settingsSet.mockImplementation(async (p: unknown) => p)
    }
  })

  it('空地址栏回车只切到浏览页，不加载任何网址', async () => {
    const view = render(<MantineProvider><App /></MantineProvider>)
    await act(async () => { await Promise.resolve() })
    const webview = view.container.querySelector('webview') as unknown as HTMLElement
    const loadURL = vi.fn(async () => undefined)
    Object.assign(webview, {
      loadURL,
      getURL: () => 'https://www.youtube.com/watch?v=ZZZZZZZZZZZ',
      isLoading: () => false,
      insertCSS: vi.fn(async () => ''),
      executeJavaScript: vi.fn(async () => undefined)
    })
    await act(async () => { webview.dispatchEvent(new Event('dom-ready')) })

    await act(async () => { fireEvent.click(view.getByRole('link', { name: '收藏' })) })
    const address = view.getByPlaceholderText('搜索 YouTube 或粘贴视频链接')
    await act(async () => {
      fireEvent.focus(address)
      fireEvent.keyDown(address, { key: 'Enter' })
    })
    expect(view.getByRole('link', { name: '浏览' }).getAttribute('aria-current')).toBe('page')
    expect(loadURL).not.toHaveBeenCalledWith('https://www.youtube.com')
    expect(loadURL).not.toHaveBeenCalled()
    view.unmount()
  })

  it('复习项显示到期角标，生词变化事件后重算', async () => {
    apiMock.vocabList.mockImplementation(
      async () =>
        [{ translation: '', text: 'a' }, { translation: '', text: 'b', reviewDue: 0 }, { translation: '', text: 'c', reviewDue: Date.now() + 1e9 }] as never[]
    )
    try {
      const view = render(<MantineProvider><App /></MantineProvider>)
      await act(async () => { await Promise.resolve() })
      expect(view.getByRole('link', { name: /复习/ }).textContent).toContain('2')

      apiMock.vocabList.mockImplementation(
        async () =>
          [{ translation: '', text: 'a', reviewDue: Date.now() + 1e9 }, { translation: '', text: 'c', reviewDue: Date.now() + 1e9 }] as never[]
      )
      await act(async () => { window.dispatchEvent(new Event(VOCAB_CHANGED_EVENT)) })
      expect(view.getByRole('link', { name: /复习/ }).textContent).not.toMatch(/\d/)
      view.unmount()
    } finally {
      apiMock.vocabList.mockImplementation(async () => [])
    }
  })

  it('标题栏收起按钮让主菜单带 data-collapsed，且侧栏内没有第二个收起按钮', async () => {
    const view = render(<MantineProvider><App /></MantineProvider>)
    await act(async () => { await Promise.resolve() })
    const nav = view.getByRole('navigation', { name: '主菜单' })
    expect(nav.getAttribute('data-collapsed')).not.toBe('true')
    expect(view.getAllByRole('button', { name: '收起菜单' })).toHaveLength(1)
    await act(async () => { fireEvent.click(view.getByRole('button', { name: '收起菜单' })) })
    expect(view.getByRole('navigation', { name: '主菜单' }).getAttribute('data-collapsed')).toBe('true')
    view.unmount()
  })

  it('版本按钮显示版本号；点击手动检查：已是最新、重复点击被忽略、3 秒后消隐', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const view = render(<MantineProvider><App /></MantineProvider>)
      await act(async () => { await Promise.resolve() })
      const btn = view.getByRole('button', { name: 'v0.0.0-test' })
      let resolve: (v: 'latest') => void = () => {}
      apiMock.updateCheck.mockImplementationOnce(() => new Promise((r) => { resolve = r as never }) as never)
      await act(async () => { fireEvent.click(btn) })
      expect(view.getByText('检查中…')).toBeTruthy()
      await act(async () => { fireEvent.click(btn) })
      expect(apiMock.updateCheck).toHaveBeenCalledTimes(1)
      await act(async () => { resolve('latest') })
      expect(view.getByText('已是最新')).toBeTruthy()
      await act(async () => { vi.advanceTimersByTime(3000) })
      expect(view.queryByText('已是最新')).toBeNull()
      apiMock.updateCheck.mockRejectedValueOnce(new Error('x'))
      await act(async () => { fireEvent.click(btn) })
      expect(view.getByText('检查失败')).toBeTruthy()
      view.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('下载中版本按钮禁用不检查；就绪后显示新版就绪，点击安装', async () => {
    let onAvail: () => void = () => {}
    let onProg: (p: number) => void = () => {}
    let onDone: () => void = () => {}
    apiMock.onUpdateAvailable.mockImplementation(((cb: () => void) => { onAvail = cb; return () => {} }) as never)
    apiMock.onUpdateProgress.mockImplementation(((cb: (p: number) => void) => { onProg = cb; return () => {} }) as never)
    apiMock.onUpdateDownloaded.mockImplementation(((cb: () => void) => { onDone = cb; return () => {} }) as never)
    try {
      const view = render(<MantineProvider><App /></MantineProvider>)
      await act(async () => { await Promise.resolve() })
      await act(async () => { onAvail() })
      await act(async () => { onProg(40) })
      const btn = view.getByRole('button', { name: 'v0.0.0-test' })
      expect(btn.getAttribute('aria-disabled')).toBe('true')
      await act(async () => { fireEvent.click(btn) })
      expect(apiMock.updateCheck).not.toHaveBeenCalled()
      await act(async () => { onDone() })
      const ready = view.getByRole('button', { name: '新版就绪' })
      await act(async () => { fireEvent.click(ready) })
      expect(apiMock.updateInstall).toHaveBeenCalledTimes(1)
      view.unmount()
    } finally {
      apiMock.onUpdateAvailable.mockImplementation((() => () => {}) as never)
      apiMock.onUpdateProgress.mockImplementation((() => () => {}) as never)
      apiMock.onUpdateDownloaded.mockImplementation((() => () => {}) as never)
    }
  })

  it('没有更新在进行时的更新错误被忽略；下载中失败显示重试，重试得到 latest 后消失', async () => {
    let onAvail: () => void = () => {}
    let onErr: () => void = () => {}
    apiMock.onUpdateAvailable.mockImplementation(((cb: () => void) => {
      onAvail = cb
      return () => {}
    }) as never)
    apiMock.onUpdateError.mockImplementation(((cb: () => void) => {
      onErr = cb
      return () => {}
    }) as never)
    try {
      const view = render(<MantineProvider><App /></MantineProvider>)
      await act(async () => { await Promise.resolve() })
      await act(async () => { onErr() })
      expect(view.getByRole('button', { name: 'v0.0.0-test' })).toBeTruthy()
      await act(async () => { onAvail() })
      await act(async () => { onErr() })
      const btn = view.getByRole('button', { name: 'v0.0.0-test' })
      expect(btn.className).toContain('text-danger')
      apiMock.updateCheck.mockResolvedValueOnce('latest' as never)
      await act(async () => { fireEvent.click(btn) })
      expect(view.getByRole('button', { name: 'v0.0.0-test' }).className).not.toContain('text-danger')
      view.unmount()
    } finally {
      apiMock.onUpdateAvailable.mockImplementation((() => () => {}) as never)
      apiMock.onUpdateError.mockImplementation((() => () => {}) as never)
    }
  })
})
