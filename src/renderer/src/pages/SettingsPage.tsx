import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import QRCode from 'qrcode'
import {
  ActionIcon,
  Button,
  PasswordInput,
  SegmentedControl,
  Select,
  Slider,
  Switch,
  TextInput
} from '@mantine/core'
import { api, SETTINGS_CHANGED_EVENT } from '../api'
import { applyTheme, ACCENTS } from '../theme'
import { CAPTION_FONTS, captionFontCss } from '../caption-fonts'
import { Cue } from '../../../shared/captions'
import { CaptionTexture, DEFAULT_SETTINGS, LlmSettings, MASTERED_LEVEL, Settings, ShadowingStrategy, Theme, TranslateResult, TranslateSource, VocabItem } from '../../../shared/types'
import { toKnownLemmas, findSavedByLemma, useLemmaVersion } from '../lemma'
import CaptionOverlay from '../components/CaptionOverlay'
import TranslatePopup from '../components/TranslatePopup'
import { WordSelection } from '../components/SubtitlePanel'
import MoonIcon from '../components/icons/MoonIcon'
import SunIcon from '../components/icons/SunIcon'
import AutoIcon from '../components/icons/AutoIcon'
import VolumeIcon from '../components/icons/VolumeIcon'
import BookIcon from '../components/icons/BookIcon'
import SearchIcon from '../components/icons/SearchIcon'
import PageShell from '../components/PageShell'

const TRANSLATORS: { key: TranslateSource; label: string; hint: string }[] = [
  { key: 'local', label: '本地离线词典', hint: '内置常用词库，毫秒级即时查词' },
  { key: 'google', label: 'Google 翻译', hint: '免费云端接口，覆盖短语与完整长句' },
  { key: 'llm', label: 'LLM 大模型 API', hint: 'OpenAI 兼容接口，语境理解与口语化翻译' }
]

/** LLM 服务商预设：选中即填入 baseUrl/model；Ollama 不校验 key，占位即可 */
const LLM_PRESETS: { key: string; label: string; baseUrl: string; model: string; hint: string }[] = [
  {
    key: 'ollama',
    label: 'Ollama',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:7b',
    hint: '本地运行，无需真实 API Key；模型名按本机已拉取的填写'
  },
  {
    key: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    hint: 'platform.deepseek.com 充值按量计费，成本极低'
  },
  {
    key: 'gemini',
    label: 'Google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    model: 'gemini-2.5-flash',
    hint: 'Google AI Studio 免费申请 API Key'
  }
]

const THEMES: { key: Theme; label: string; desc: string; icon: JSX.Element }[] = [
  { key: 'night', label: '夜晚', desc: '深色护眼，适合夜间观影', icon: <MoonIcon /> },
  { key: 'day', label: '白天', desc: '明亮通透，适合白天使用', icon: <SunIcon /> },
  { key: 'system', label: '跟随系统', desc: '随系统外观自动切换', icon: <AutoIcon /> }
]

type SettingsTab = 'all' | 'appearance' | 'caption' | 'translate' | 'llm' | 'data'

const TABS: { key: SettingsTab; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'appearance', label: '外观' },
  { key: 'caption', label: '字幕排版' },
  { key: 'translate', label: '翻译管道' },
  { key: 'llm', label: 'LLM 模型' },
  { key: 'data', label: '数据维护' }
]

const WEIGHTS = [
  { value: '400', label: '常规' },
  { value: '500', label: '适中' },
  { value: '700', label: '加粗' },
  { value: '800', label: '特粗' }
]

/** 预览舞台的样本字幕：文本固定，组件与事件全是真实字幕浮层 */
const SAMPLE_CUES: Cue[] = [
  { start: 0, dur: 600, text: 'The quick brown fox jumps over the lazy dog.' }
]
const SAMPLE_ZH = ['敏捷的棕色狐狸跳过了那只懒狗。']
const noop = (): void => {}

/** 设置补丁：只含变化的键；llm 可只给部分字段（主进程按字段合并） */
type SettingsPatch = Omit<Partial<Settings>, 'llm'> & { llm?: Partial<LlmSettings> }

/** 合并两个补丁（后者优先，llm 按字段合并）；不产生值为 undefined 的键 */
function mergePatch(a: SettingsPatch, b: SettingsPatch): SettingsPatch {
  const out: SettingsPatch = { ...a, ...b }
  if (a.llm || b.llm) out.llm = { ...a.llm, ...b.llm }
  return out
}

/** 从补丁里去掉已写盘的键（llm 按字段去） */
function omitPatch(draft: SettingsPatch, saved: SettingsPatch): SettingsPatch {
  const out: SettingsPatch = { ...draft }
  for (const k of Object.keys(saved) as (keyof SettingsPatch)[]) {
    if (k !== 'llm') delete out[k]
  }
  if (saved.llm && out.llm) {
    const llm = { ...out.llm }
    for (const k of Object.keys(saved.llm) as (keyof LlmSettings)[]) delete llm[k]
    if (Object.keys(llm).length > 0) out.llm = llm
    else delete out.llm
  }
  return out
}

function applyPatch(s: Settings, p: SettingsPatch): Settings {
  return { ...s, ...p, llm: { ...s.llm, ...p.llm } }
}

/** 文本框防抖写盘间隔（失焦立即写） */
const TEXT_SAVE_DELAY = 600

export default function SettingsPage(): JSX.Element {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [tab, setTab] = useState<SettingsTab>('all')
  const [saveFlash, setSaveFlash] = useState(false)
  const [dataMsg, setDataMsg] = useState('')
  const [vocabList, setVocabList] = useState<VocabItem[] | null>(null)
  const [favCount, setFavCount] = useState<number | null>(null)
  const [captionCacheCount, setCaptionCacheCount] = useState<number | null>(null)
  const [visualCacheBytes, setVisualCacheBytes] = useState<number | null>(null)
  // 学习统计（按日）：今日复习次数/认识率
  const [stats, setStats] = useState<Record<string, { reviewed: number; known: number }>>({})
  // 手机同步服务地址（开启后显示，如 http://192.168.0.10:47832）
  const [syncAddr, setSyncAddr] = useState('')
  const [syncQr, setSyncQr] = useState('')
  // 应用更新：手动检查入口与状态文案（失败只给文案，绝不自动打开浏览器）
  const [appVersion, setAppVersion] = useState('')
  const [updateMsg, setUpdateMsg] = useState('')
  const [updateChecking, setUpdateChecking] = useState(false)

  /** 手动检查更新：available 时后台自动下载，就绪后由侧栏图标触发安装 */
  const checkUpdate = async (): Promise<void> => {
    if (updateChecking) return
    setUpdateChecking(true)
    setUpdateMsg('检查中…')
    const r = await api.updateCheck()
    setUpdateChecking(false)
    setUpdateMsg(
      r === 'available'
        ? '发现新版本，正在后台下载；就绪后点侧栏图标重启安装'
        : r === 'latest'
          ? '已是最新版本'
          : '检查失败：网络异常。可在「网络代理」配置代理后重试'
    )
  }

  /** 显示同步服务地址与配对二维码 */
  const showSyncInfo = async (r: { ip: string; port: number; token: string }): Promise<boolean> => {
    const baseUrl = `http://${r.ip}:${r.port}`
    setSyncAddr(baseUrl)
    setSyncQr('')
    try {
      setSyncQr(
        await QRCode.toDataURL(JSON.stringify({ type: 'ytensub-sync', version: 1, baseUrl, token: r.token }), {
          margin: 1,
          width: 220
        })
      )
      return true
    } catch {
      setDataMsg('配对码生成失败，请重试')
      return false
    }
  }

  /** 开启局域网同步服务，失败提示 */
  const startSync = async (): Promise<void> => {
    const r = await api.syncStart()
    if (!r) {
      setDataMsg('同步服务启动失败（端口被占用或无局域网）')
      return
    }
    await showSyncInfo(r)
  }

  // 重新生成配对码：旧码立即失效（手机丢失/配对码外泄时用），已配对的手机需重新扫码
  const [confirmRotate, setConfirmRotate] = useState(false)
  const [syncRotating, setSyncRotating] = useState(false)
  const rotateSyncToken = async (): Promise<void> => {
    if (syncRotating) return
    setSyncRotating(true)
    try {
      const r = await api.syncRotateToken()
      setConfirmRotate(false)
      if (!r) {
        setSyncAddr('')
        setSyncQr('')
        setDataMsg('旧配对码已作废；同步服务未运行，重新点击「显示手机配对码」获取新码')
        return
      }
      if (await showSyncInfo(r)) setDataMsg('已生成新配对码，旧码已失效：已配对的手机需重新扫码')
    } catch {
      setDataMsg('重新生成配对码失败，请重试')
    } finally {
      setSyncRotating(false)
    }
  }
  // 预览舞台取词弹窗
  const [selection, setSelection] = useState<WordSelection | null>(null)
  // 管道测试器
  const [pipeText, setPipeText] = useState('')
  const [pipeTesting, setPipeTesting] = useState(false)
  const [pipeResult, setPipeResult] = useState<{
    translation: string
    source: string
    ms: number
  } | null>(null)
  // LLM 连通性测试
  const [llmTestState, setLlmTestState] = useState<'idle' | 'testing' | 'ok' | 'fail'>('idle')
  const [llmMs, setLlmMs] = useState(0)
  const [confirmReset, setConfirmReset] = useState(false)
  // 自定义预设可被点选：override 优先于由 baseUrl 推导的结果
  const [presetOverride, setPresetOverride] = useState<string | null>(null)

  // 尚未写盘的本地改动（滑杆拖动中 / 文本框防抖中）：外部广播刷新设置时叠加在最新值之上，不被冲掉
  const draftRef = useRef<SettingsPatch>({})
  const draftTimerRef = useRef<number | null>(null)
  // 本地改动序号：刷新请求发出后又有本地改动，则丢弃这次（可能过期的）刷新结果，
  // 本地改动写盘后会再广播一次，届时再刷新
  const localSeqRef = useRef(0)
  const saveFlashTimerRef = useRef<number | null>(null)

  /** 立即写盘一组改动：只发变化的键，绝不回写整份（可能过期的）设置快照 */
  const persist = useCallback((patch: SettingsPatch): void => {
    draftRef.current = omitPatch(draftRef.current, patch)
    // 主进程 settings:set 对 llm 按字段合并，部分 llm 字段可直接下发
    void api.settingsSet(patch as Partial<Settings>).then(() => {
      setSaveFlash(true)
      if (saveFlashTimerRef.current !== null) window.clearTimeout(saveFlashTimerRef.current)
      saveFlashTimerRef.current = window.setTimeout(() => setSaveFlash(false), 1200)
    })
  }, [])

  /** 只改本地状态（预览），不写盘 */
  const applyLocal = useCallback((patch: SettingsPatch): void => {
    localSeqRef.current++
    setSettings((s) => (s ? applyPatch(s, patch) : s))
  }, [])

  /** 写盘所有防抖中的文本改动（失焦 / 离开页面时调用） */
  const flushDrafts = useCallback((): void => {
    if (draftTimerRef.current !== null) {
      window.clearTimeout(draftTimerRef.current)
      draftTimerRef.current = null
    }
    const draft = draftRef.current
    if (Object.keys(draft).length > 0) persist(draft)
  }, [persist])

  useEffect(() => {
    api.settingsGet().then(setSettings)
    // 其他地方改了设置（标题栏字幕开关、浏览页中文字幕开关、精选偏好等）：刷新本地显示
    const refresh = (): void => {
      const seq = localSeqRef.current
      void api.settingsGet().then((fresh) => {
        if (seq !== localSeqRef.current) return
        setSettings(applyPatch(fresh, draftRef.current))
      })
    }
    window.addEventListener(SETTINGS_CHANGED_EVENT, refresh)
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, refresh)
  }, [])

  // 离开页面：防抖中的文本改动立即写盘，不丢最后几个字
  useEffect(
    () => () => {
      flushDrafts()
      if (saveFlashTimerRef.current !== null) window.clearTimeout(saveFlashTimerRef.current)
    },
    [flushDrafts]
  )

  const lemmaVersion = useLemmaVersion()
  // 预览舞台的生词高亮与真实字幕一致：满级"已掌握"的词不再高亮
  // eslint-disable-next-line react-hooks/exhaustive-deps -- lemmaVersion：词形库就绪后重算
  const knownWords = useMemo(() => toKnownLemmas(vocabList ?? []), [vocabList, lemmaVersion])

  useEffect(() => {
    api.vocabList().then((l: VocabItem[]) => setVocabList(l)).catch(() => {})
    api.favList().then((l: unknown[]) => setFavCount(l.length)).catch(() => {})
    api.captionsCacheSize().then(setCaptionCacheCount).catch(() => {})
    api.vocabVisualCacheSize().then(setVisualCacheBytes).catch(() => {})
    api.statsGet().then(setStats).catch(() => {})
    api.appVersion().then((v) => setAppVersion(String(v))).catch(() => {})
  }, [])

  if (!settings) return <div className="page">加载中…</div>

  const vocabCount = vocabList?.length ?? null
  // 统计卡：已掌握数（满级）+ 今日复习/认识率
  const masteredCount = vocabList
    ? vocabList.filter((v) => (v.reviewLevel ?? 0) >= MASTERED_LEVEL).length
    : null
  const todayKey = (() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })()
  const today = stats[todayKey] ?? { reviewed: 0, known: 0 }
  const todayStats = {
    reviewed: today.reviewed,
    rate: today.reviewed > 0 ? `${Math.round((today.known / today.reviewed) * 100)}%` : '-'
  }

  /** 开关/选择类：本地即时生效 + 立即写盘（只发变化的键），并广播让浏览页等即时应用 */
  const update = (patch: SettingsPatch): void => {
    applyLocal(patch)
    persist(patch)
  }

  /** 滑杆拖动中：只更新本地预览，松手（onChangeEnd）才写盘，避免每帧一次 IPC + 广播 */
  const preview = (patch: SettingsPatch): void => {
    draftRef.current = mergePatch(draftRef.current, patch)
    applyLocal(patch)
  }

  /** 文本输入：本地即时显示，防抖写盘（代理/API Key 等不会按半截输入反复生效） */
  const edit = (patch: SettingsPatch): void => {
    preview(patch)
    if (draftTimerRef.current !== null) window.clearTimeout(draftTimerRef.current)
    draftTimerRef.current = window.setTimeout(flushDrafts, TEXT_SAVE_DELAY)
  }

  const toggle = (key: TranslateSource): void => {
    const enabled = settings.enabledTranslators.includes(key)
      ? settings.enabledTranslators.filter((k) => k !== key)
      : [...settings.enabledTranslators, key]
    update({ enabledTranslators: enabled })
  }

  const applyPreset = (key: string): void => {
    const p = LLM_PRESETS.find((x) => x.key === key)
    if (!p) return
    setPresetOverride(null) // 选了真实预设：交还给 baseUrl 推导
    // 用户手动改过的模型名不被预设覆盖：仅当模型为空、或仍是某预设默认值时才替换
    const isPresetModel = LLM_PRESETS.some((x) => x.model === settings.llm.model)
    const model = settings.llm.model && !isPresetModel ? settings.llm.model : p.model
    update({
      llm: {
        baseUrl: p.baseUrl,
        model,
        apiKey: p.key === 'ollama' ? settings.llm.apiKey || 'ollama' : settings.llm.apiKey
      }
    })
  }

  const flashDataMsg = (msg: string): void => {
    setDataMsg(msg)
    setTimeout(() => setDataMsg(''), 2000)
  }

  const exportData = async (): Promise<void> => {
    const r = await api.dataExport()
    if (typeof r === 'string') flashDataMsg('已导出')
  }

  /** 导入成功后数据已整体替换，重载渲染进程让所有页面读新数据 */
  const importData = async (): Promise<void> => {
    const r = await api.dataImport()
    if (r === 'ok') window.location.reload()
    else if (r === 'invalid') flashDataMsg('文件无效')
  }

  const activePresetDerived =
    LLM_PRESETS.find((p) => p.baseUrl === settings.llm.baseUrl)?.key ?? 'custom'
  const activePreset = presetOverride ?? activePresetDerived
  const show = (key: Exclude<SettingsTab, 'all'>): boolean => tab === 'all' || tab === key

  /** 管道测试器：走完整翻译链，显示命中引擎与耗时 */
  const testPipe = async (): Promise<void> => {
    const t = pipeText.trim()
    if (!t || pipeTesting) return
    setPipeTesting(true)
    setPipeResult(null)
    try {
      const t0 = Date.now()
      const r = (await api.translate(t)) as TranslateResult | null
      const ms = Date.now() - t0
      const SRC: Record<string, string> = { local: '本地离线词典', google: 'Google 翻译', llm: 'LLM 大模型' }
      setPipeResult(r ? { translation: r.translation, source: SRC[r.source] ?? r.source, ms } : null)
    } catch {
      setPipeResult(null)
    } finally {
      setPipeTesting(false)
    }
  }

  const runLlmTest = async (): Promise<void> => {
    setLlmTestState('testing')
    try {
      const r = (await api.llmTest()) as { ok: boolean; ms: number }
      setLlmMs(r.ms)
      setLlmTestState(r.ok ? 'ok' : 'fail')
    } catch {
      // 主进程报错（IPC 异常等）也落到失败态，不卡在 testing
      setLlmTestState('fail')
    }
  }

  return (
    <PageShell
      title="偏好设置"
      desc="配置外观主题、字幕排版、翻译管道与本地 LLM 大模型推理服务"
      descActions={
        <>
          <span className={saveFlash ? 'save-badge flash' : 'save-badge'}>
            {saveFlash ? '✓ 已保存' : '实时保存生效'}
          </span>
          <SegmentedControl
            size="xs"
            value={tab}
            onChange={(v) => setTab(v as SettingsTab)}
            data={TABS.map((t) => ({ value: t.key, label: t.label }))}
          />
        </>
      }
    >
      <div className="settings-body">
          {show('appearance') && (
            <div className="settings-group">
              <div className="group-head">
                <span className="group-title">外观与通用偏好</span>
                <span className="card-note">主题即时生效</span>
              </div>
              <section className="settings-card">
              <div className="field-label">界面主题</div>
              <div className="theme-cards">
                {THEMES.map((t) => (
                  <button
                    key={t.key}
                    className={settings.theme === t.key ? 'theme-card selected' : 'theme-card'}
                    onClick={() => {
                      applyTheme(t.key, settings.accentColor)
                      update({ theme: t.key })
                    }}
                  >
                    {settings.theme === t.key && <span className="theme-check">✓</span>}
                    <span className="theme-card-icon">{t.icon}</span>
                    <span className="theme-card-name">{t.label}</span>
                    <span className="theme-card-desc">{t.desc}</span>
                  </button>
                ))}
              </div>
              <div className="card-divider" />
              <div className="accent-row">
                <span className="engine-info">
                  <span className="engine-name">主题强调色</span>
                  <span className="engine-hint">影响高亮重点、生词标记与状态提示的主色调</span>
                </span>
                <span className="accent-dots">
                  {ACCENTS.map((a) => (
                    <button
                      key={a.key}
                      className={settings.accentColor === a.key ? 'accent-dot selected' : 'accent-dot'}
                      style={{ background: a.dot, color: a.dot }}
                      title={a.label}
                      onClick={() => {
                        applyTheme(settings.theme, a.key)
                        update({ accentColor: a.key })
                      }}
                    />
                  ))}
                </span>
              </div>
              <div className="card-divider" />
              <div className="field-label">取词行为</div>
              <div className="behavior-row">
                <span className="behavior-icon">
                  <VolumeIcon />
                </span>
                <span className="engine-info">
                  <span className="engine-name">查词后自动朗读发音</span>
                  <span className="engine-hint">翻译弹窗打开即播放单词发音</span>
                </span>
                <Switch
                  checked={settings.autoSpeakOnLookup}
                  onChange={(e) => update({ autoSpeakOnLookup: e.currentTarget.checked })}
                />
              </div>
              <div className="behavior-row">
                <span className="behavior-icon">
                  <BookIcon />
                </span>
                <span className="engine-info">
                  <span className="engine-name">查词后自动加入生词本</span>
                  <span className="engine-hint">翻译成功即收藏，无需再点按钮</span>
                </span>
                <Switch
                  checked={settings.autoCollectWord}
                  onChange={(e) => update({ autoCollectWord: e.currentTarget.checked })}
                />
              </div>
              <div className="behavior-row">
                <span className="behavior-icon">
                  <SearchIcon />
                </span>
                <span className="engine-info">
                  <span className="engine-name">悬停取词</span>
                  <span className="engine-hint">鼠标悬停字幕单词 300ms 自动弹出翻译，扫过不触发</span>
                </span>
                <Switch
                  checked={settings.hoverTranslate}
                  onChange={(e) => update({ hoverTranslate: e.currentTarget.checked })}
                />
              </div>
              <div className="behavior-row">
                <span className="behavior-icon" aria-hidden="true">🖼️</span>
                <span className="engine-info">
                  <span className="engine-name">复习时显示图片释义</span>
                  <span className="engine-hint">优先开源图标，再从 Openverse / Wikimedia 匹配；图片缓存最多 10 MB</span>
                </span>
                <Switch
                  checked={settings.reviewImages !== false}
                  onChange={(e) => update({ reviewImages: e.currentTarget.checked })}
                />
              </div>
              <div className="card-divider" />
              <PasswordInput
                label="OpenSubtitles API Key"
                labelProps={{ className: 'field-label' }}
                value={settings.openSubtitlesApiKey ?? ''}
                onChange={(e) => edit({ openSubtitlesApiKey: e.currentTarget.value })}
                onBlur={flushDrafts}
                placeholder="在 opensubtitles.com 的 API Consumers 页面创建"
                description="用于按本地视频文件 Hash 搜索英文字幕；视频文件不会上传"
              />
              <div className="card-divider" />
              <div className="field-label">网络代理</div>
              <TextInput
                value={settings.proxy ?? ''}
                onChange={(e) => edit({ proxy: e.currentTarget.value })}
                onBlur={flushDrafts}
                placeholder="留空 = 直连/跟随系统；例如 127.0.0.1:7890 或 socks5://127.0.0.1:1080"
                description="访问 YouTube 需要自备网络环境时，在此配置代理（保存即时生效）"
              />
              </section>
            </div>
          )}

          {show('translate') && (
            <div className="settings-group">
              <div className="group-head">
                <span className="group-title">翻译管道与回退策略</span>
                <span className="card-note">按序号自上而下逐级回退</span>
              </div>
              <section className="settings-card">
              <div className="pipe">
                <span className="pipe-chip">
                  <b>1</b> 本地离线词典
                </span>
                <span className="pipe-arrow">→</span>
                <span className="pipe-chip">
                  <b>2</b> Google 翻译
                </span>
                <span className="pipe-arrow">→</span>
                <span className="pipe-chip">
                  <b>3</b> LLM 大模型 API
                </span>
              </div>
              {(() => {
                const enabledOrder = settings.enabledTranslators.filter((t) =>
                  TRANSLATORS.some((x) => x.key === t)
                )
                const disabledList = TRANSLATORS.map((t) => t.key).filter(
                  (k) => !enabledOrder.includes(k)
                )
                const moveEngine = (key: TranslateSource, dir: -1 | 1): void => {
                  const arr = [...enabledOrder]
                  const i = arr.indexOf(key)
                  const j = i + dir
                  if (i < 0 || j < 0 || j >= arr.length) return
                  ;[arr[i], arr[j]] = [arr[j], arr[i]]
                  update({ enabledTranslators: arr })
                }
                return [...enabledOrder, ...disabledList].map((key) => {
                  const t = TRANSLATORS.find((x) => x.key === key)!
                  const idx = enabledOrder.indexOf(key)
                  const enabled = idx >= 0
                  return (
                    <div key={key} className={enabled ? 'engine-row' : 'engine-row off'}>
                      <span className="engine-num">{enabled ? idx + 1 : '–'}</span>
                      <span className="engine-info">
                        <span className="engine-name">{t.label}</span>
                        <span className="engine-hint">{t.hint}</span>
                      </span>
                      {enabled && (
                        <span className="engine-arrows">
                          <ActionIcon
                            variant="subtle"
                            size="sm"
                            title="上移"
                            disabled={idx === 0}
                            onClick={() => moveEngine(key, -1)}
                          >
                            ↑
                          </ActionIcon>
                          <ActionIcon
                            variant="subtle"
                            size="sm"
                            title="下移"
                            disabled={idx === enabledOrder.length - 1}
                            onClick={() => moveEngine(key, 1)}
                          >
                            ↓
                          </ActionIcon>
                        </span>
                      )}
                      <Switch checked={enabled} onChange={() => toggle(key)} />
                    </div>
                  )
                })
              })()}
              <div className="card-divider" />
              <div className="field-label">管道测试</div>
              <div className="pipe-test">
                <TextInput
                  value={pipeText}
                  onChange={(e) => setPipeText(e.currentTarget.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void testPipe()}
                  placeholder="输入单词或句子，回车测试"
                  style={{ flex: 1 }}
                />
                <Button variant="light" loading={pipeTesting} onClick={() => void testPipe()}>
                  测试
                </Button>
              </div>
              {pipeResult && (
                <div className="pipe-result">
                  <div className="pipe-result-meta">
                    命中引擎：{pipeResult.source} · {pipeResult.ms}ms
                  </div>
                  <div className="pipe-result-text">{pipeResult.translation}</div>
                </div>
              )}
              <div className="card-divider" />
              <div className="field-label">跟读脚本生成策略</div>
              <Select
                value={settings.shadowingStrategy}
                onChange={(v) =>
                  v && update({ shadowingStrategy: v as ShadowingStrategy })
                }
                data={[
                  { value: 'llm-fallback', label: 'LLM 优先，本地规则兜底（推荐）' },
                  { value: 'llm-only', label: '仅 LLM（质量最佳，需配置 API）' },
                  { value: 'rules-only', label: '仅本地规则（免费离线，质量较低）' },
                  { value: 'raw', label: '直接使用字幕（不提炼，保留完整语境）' }
                ]}
                allowDeselect={false}
              />
              <div className="card-divider" />
              <div className="behavior-row">
                <span className="engine-info">
                  <span className="engine-name">收藏难度用 LLM 精估</span>
                  <span className="engine-hint">
                    关闭时用离线词频估算（免费即时）；开启后收藏视频时自动调用 LLM 定级（花 token 更准）
                  </span>
                </span>
                <Switch
                  checked={settings.levelEstimator === 'llm'}
                  onChange={(e) =>
                    update({ levelEstimator: e.currentTarget.checked ? 'llm' : 'freq' })
                  }
                />
              </div>
              <div className="behavior-row">
                <span className="engine-info">
                  <span className="engine-name">自动标签 LLM 兜底</span>
                  <span className="engine-hint">
                    收藏时始终先按 YouTube 官方分类自动打标签（免费）；此开关只控制映射不上时是否用 LLM 判断（需已配置）
                  </span>
                </span>
                <Switch
                  checked={settings.autoTag}
                  onChange={(e) => update({ autoTag: e.currentTarget.checked })}
                />
              </div>
              </section>
            </div>
          )}

          {show('caption') && (
            <div className="settings-group">
              <div className="group-head">
                <span className="group-title">字幕排版</span>
                <span className="card-note">即时同步至右侧舞台</span>
              </div>
              <section className="settings-card">
              <div className="field-2col">
                <div>
                  <div className="field-label">原文字号（{settings.captionFontSize}px）</div>
                  <Slider
                    min={14}
                    max={32}
                    step={1}
                    value={settings.captionFontSize}
                    onChange={(v) => preview({ captionFontSize: v })}
                    onChangeEnd={(v) => update({ captionFontSize: v })}
                    label={(v) => `${v}px`}
                  />
                </div>
                <div>
                  <div className="field-label">中文字号（{settings.captionZhSize}px）</div>
                  <Slider
                    min={12}
                    max={28}
                    step={1}
                    value={settings.captionZhSize}
                    onChange={(v) => preview({ captionZhSize: v })}
                    onChangeEnd={(v) => update({ captionZhSize: v })}
                    label={(v) => `${v}px`}
                  />
                </div>
              </div>
              <div className="field-2col">
                <div>
                  <div className="field-label">英文字幕字重</div>
                  <SegmentedControl
                    value={String(settings.captionWeight)}
                    onChange={(v) => update({ captionWeight: Number(v) })}
                    data={WEIGHTS}
                    fullWidth
                  />
                </div>
                <div>
                  <div className="field-label">
                    浮层背景透明度（{Math.round(settings.captionOpacity * 100)}%）
                  </div>
                  <Slider
                    min={0.2}
                    max={1}
                    step={0.05}
                    value={settings.captionOpacity}
                    onChange={(v) => preview({ captionOpacity: v })}
                    onChangeEnd={(v) => update({ captionOpacity: v })}
                    label={(v) => `${Math.round(v * 100)}%`}
                  />
                </div>
              </div>
              <div className="field-2col">
                <div>
                  <div className="field-label">字体族</div>
                  <Select
                    value={settings.captionFont}
                    onChange={(v) => v && update({ captionFont: v })}
                    data={CAPTION_FONTS.map((f) => ({ value: f.key, label: f.label }))}
                    allowDeselect={false}
                  />
                </div>
                <div>
                  <div className="field-label">浮层边框质感</div>
                  <Select
                    value={settings.captionTexture}
                    onChange={(v) =>
                      v && update({ captionTexture: v as CaptionTexture })
                    }
                    data={[
                      { value: 'solid', label: '纯色（默认）' },
                      { value: 'glass', label: '毛玻璃' },
                      { value: 'none', label: '无边框纯文字' }
                    ]}
                    allowDeselect={false}
                  />
                </div>
              </div>
              <div className="behavior-row">
                <span className="engine-info">
                  <span className="engine-name">文字阴影</span>
                  <span className="engine-hint">复杂画面背景下提升字幕可读性</span>
                </span>
                <Switch
                  checked={settings.captionShadow}
                  onChange={(e) => update({ captionShadow: e.currentTarget.checked })}
                />
              </div>
              </section>
            </div>
          )}

          {show('llm') && (
            <div className="settings-group">
              <div className="group-head">
                <span className="group-title">大模型配置（LLM API）</span>
                <span className="card-note">支持 OpenAI 兼容协议</span>
              </div>
              <section className="settings-card">
              <div className="field-label">服务商预设</div>
              <div className="preset-grid">
                {LLM_PRESETS.map((p) => (
                  <button
                    key={p.key}
                    className={activePreset === p.key ? 'preset-card active' : 'preset-card'}
                    onClick={() => applyPreset(p.key)}
                  >
                    <span className="preset-name">{p.label}</span>
                    <span className="preset-model">{p.model}</span>
                    {activePreset === p.key && <span className="preset-check">✓</span>}
                  </button>
                ))}
                <button
                  className={activePreset === 'custom' ? 'preset-card active' : 'preset-card'}
                  onClick={() => setPresetOverride('custom')}
                  title="手动填写下方字段"
                >
                  <span className="preset-name">自定义</span>
                  <span className="preset-model">custom model</span>
                  {activePreset === 'custom' && <span className="preset-check">✓</span>}
                </button>
              </div>
              {activePreset !== 'custom' && (
                <div className="preset-hint">{LLM_PRESETS.find((p) => p.key === activePreset)?.hint}</div>
              )}
              <div className="card-divider" />
              <div className="field-2col">
                <TextInput
                  label="Base URL"
                  labelProps={{ className: 'field-label' }}
                  value={settings.llm.baseUrl}
                  onChange={(e) =>
                    edit({ llm: { baseUrl: e.currentTarget.value } })
                  }
                  onBlur={flushDrafts}
                  placeholder="https://api.openai.com/v1"
                />
                <TextInput
                  label="模型"
                  labelProps={{ className: 'field-label' }}
                  value={settings.llm.model}
                  onChange={(e) =>
                    edit({ llm: { model: e.currentTarget.value } })
                  }
                  onBlur={flushDrafts}
                  placeholder="gpt-4o-mini"
                />
              </div>
              <PasswordInput
                label="API Key"
                labelProps={{ className: 'field-label' }}
                value={settings.llm.apiKey}
                onChange={(e) =>
                  edit({ llm: { apiKey: e.currentTarget.value } })
                }
                onBlur={flushDrafts}
                placeholder="sk-..."
              />
              <div className="card-divider" />
              <div className="llm-test-row">
                <Button
                  variant="light"
                  loading={llmTestState === 'testing'}
                  onClick={() => void runLlmTest()}
                >
                  测试接口连通性
                </Button>
                {llmTestState === 'ok' && (
                  <span className="llm-test-ok">连接正常 · {llmMs}ms</span>
                )}
                {llmTestState === 'fail' && (
                  <span className="llm-test-fail">连接失败，请检查配置与网络</span>
                )}
              </div>
              </section>
            </div>
          )}

          {show('data') && (
            <div className="settings-group">
              <div className="group-head">
                <span className="group-title">数据维护与同步</span>
                <span className="card-note">支持 JSON 备份与 CSV 生词导出</span>
              </div>
              <section className="settings-card">
              <div className="stat-grid">
                <div className="stat-tile">
                  <div className="stat-num">{vocabCount ?? '-'}</div>
                  <div className="stat-label">生词积累（词）</div>
                </div>
                <div className="stat-tile">
                  <div className="stat-num">{masteredCount ?? '-'}</div>
                  <div className="stat-label">已掌握（词）</div>
                </div>
                <div className="stat-tile">
                  <div className="stat-num">{todayStats.reviewed}</div>
                  <div className="stat-label">今日复习（次）</div>
                </div>
                <div className="stat-tile">
                  <div className="stat-num">{todayStats.rate}</div>
                  <div className="stat-label">今日认识率</div>
                </div>
                <div className="stat-tile">
                  <div className="stat-num">{favCount ?? '-'}</div>
                  <div className="stat-label">精读收藏（部）</div>
                </div>
                <div className="stat-tile">
                  <div className="stat-num">{captionCacheCount ?? '-'}</div>
                  <div className="stat-label">字幕缓存（部）</div>
                </div>
                <div className="stat-tile">
                  <div className="stat-num">
                    {visualCacheBytes === null ? '-' : `${(visualCacheBytes / 1048576).toFixed(1)} MB`}
                  </div>
                  <div className="stat-label">生词图片缓存</div>
                </div>
              </div>
              <div className="card-divider" />
              <div className="data-row">
                <Button variant="default" onClick={() => void exportData()}>
                  导出数据（JSON）
                </Button>
                <Button
                  variant="default"
                  title="从备份文件恢复（导入后自动重载）"
                  onClick={() => void importData()}
                >
                  导入数据
                </Button>
                <Button
                  variant="default"
                  title="清空本地字幕缓存（不影响生词/收藏），下次打开视频会重新抓取"
                  onClick={() =>
                    void api.captionsClearCache().then(() => {
                      setCaptionCacheCount(0)
                      setDataMsg('字幕缓存已清除')
                    })
                  }
                >
                  清除字幕缓存
                </Button>
                <Button
                  variant="default"
                  title="清空可重建的图片释义缓存，不影响生词和复习进度"
                  onClick={() =>
                    void api.vocabVisualCacheClear().then(() => {
                      setVisualCacheBytes(0)
                      setDataMsg('生词图片缓存已清除')
                    })
                  }
                >
                  清除图片缓存
                </Button>
                {dataMsg && <span className="saved-hint">{dataMsg}</span>}
              </div>
              {/* 手机同步：局域网服务 + 一次性配对码；保存的配对信息可跨重启复用 */}
              <div className="data-row">
                {!syncAddr ? (
                  <Button variant="default" onClick={() => void startSync()}>
                    显示手机配对码
                  </Button>
                ) : (
                  <>
                    <div className="saved-hint">
                      手机打开「与电脑同步」→「扫码配对」，并确保两台设备在同一 WiFi。
                      <div><code>{syncAddr}</code></div>
                      {syncQr && <img src={syncQr} alt="手机同步配对码" width={180} height={180} />}
                    </div>
                    {!confirmRotate ? (
                      <Button
                        variant="default"
                        title="作废当前配对码并生成新码（手机丢失或配对码外泄时使用）"
                        onClick={() => setConfirmRotate(true)}
                      >
                        重新生成配对码
                      </Button>
                    ) : (
                      <span className="reset-confirm">
                        旧配对码将立即失效，已配对的手机需要重新扫码。确定？
                        <Button color="red" loading={syncRotating} onClick={() => void rotateSyncToken()}>
                          确认重新生成
                        </Button>
                        <Button variant="default" onClick={() => setConfirmRotate(false)}>
                          取消
                        </Button>
                      </span>
                    )}
                    <Button
                      variant="subtle"
                      onClick={() => {
                        void api.syncStop()
                        setSyncAddr('')
                        setSyncQr('')
                        setConfirmRotate(false)
                      }}
                    >
                      关闭
                    </Button>
                  </>
                )}
              </div>
              {/* 应用更新：手动检查入口；失败只给文案不自动跳浏览器，发布页链接需用户显式点击 */}
              <div className="data-row">
                <Button
                  variant="default"
                  loading={updateChecking}
                  onClick={() => void checkUpdate()}
                >
                  检查更新{appVersion ? `（当前 v${appVersion}）` : ''}
                </Button>
                {updateMsg && <span className="saved-hint">{updateMsg}</span>}
                <Button
                  variant="subtle"
                  title="用浏览器手动下载最新安装包"
                  onClick={() => api.updateOpenReleases()}
                >
                  发布页手动下载
                </Button>
              </div>
              {/* 危险操作：原地两段确认，不弹系统对话框 */}
              <div className="data-row danger-zone">
                {!confirmReset ? (
                  <Button variant="subtle" color="red" onClick={() => setConfirmReset(true)}>
                    恢复默认设置
                  </Button>
                ) : (
                  <span className="reset-confirm">
                    确定恢复默认设置？（生词/收藏不受影响）
                    <Button
                      color="red"
                      onClick={() => {
                        void api.settingsSet(DEFAULT_SETTINGS).then(() => window.location.reload())
                      }}
                    >
                      确认重置
                    </Button>
                    <Button variant="default" onClick={() => setConfirmReset(false)}>
                      取消
                    </Button>
                  </span>
                )}
              </div>
              <div className="card-footnote">生词 CSV 导出在生词本页面工具条</div>
              </section>
            </div>
          )}
        {/* 右侧实时预览舞台：字幕设置即时渲染；固定在第 1 行与首个分区卡片对齐 */}
        <aside className="settings-stage">
          <div className="group-head">
            <span className="group-title">字幕预览舞台</span>
            <span className="card-note">LIVE PREVIEW</span>
          </div>
          <div className="stage-card">
            <div className="stage-screen">
              {/* 真实字幕浮层组件：文本固定，悬停/点词/翻译弹窗与浏览页行为一致 */}
              <CaptionOverlay
                cues={SAMPLE_CUES}
                time={1}
                opacity={settings.captionOpacity}
                fontSize={settings.captionFontSize}
                zhSize={settings.captionZhSize}
                fontFamily={captionFontCss(settings.captionFont)}
                weight={settings.captionWeight}
                shadow={settings.captionShadow}
                texture={settings.captionTexture}
                showZh
                zhLines={SAMPLE_ZH}
                knownWords={knownWords}
                onWordSelect={setSelection}
                onCaptionEnter={noop}
                onCaptionLeave={noop}
                inline
              />
            </div>
            <div className="stage-meta">
              字号 {settings.captionFontSize}px · 透明度 {Math.round(settings.captionOpacity * 100)}%
              · 悬停/点击单词试试
            </div>
          </div>
        </aside>
      </div>
      {selection && (
        <TranslatePopup
          key={selection.text}
          text={selection.text}
          rect={selection.rect}
          sentence={selection.sentence}
          video={{ videoId: 'preview-stage', title: '字幕预览舞台' }}
          time={0}
          savedItem={findSavedByLemma(vocabList ?? [], selection.text)}
          onClose={() => setSelection(null)}
        />
      )}
    </PageShell>
  )
}
