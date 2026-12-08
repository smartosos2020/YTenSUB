import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react'
import QRCode from 'qrcode'
import { toast } from 'sonner'
import {
  ArrowRight,
  BookPlus,
  Bot,
  Captions,
  Check,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Image as ImageIcon,
  ImageOff,
  Info,
  Languages,
  Loader2,
  LocateFixed,
  MonitorSmartphone,
  Moon,
  MousePointer2,
  Palette,
  QrCode,
  RefreshCw,
  RotateCcw,
  Sun,
  Trash2,
  Upload,
  Volume2,
  X,
  type LucideIcon
} from 'lucide-react'
import { api, SETTINGS_CHANGED_EVENT } from '../api'
import { applyTheme, ACCENTS } from '../theme'
import { CAPTION_FONTS, captionFontCss } from '../caption-fonts'
import { Cue } from '../../../shared/captions'
import { dayKey } from '../../../shared/review'
import {
  CaptionTexture,
  DEFAULT_SETTINGS,
  LlmSettings,
  MASTERED_LEVEL,
  Settings,
  ShadowingStrategy,
  Theme,
  TranslateResult,
  TranslateSource,
  VocabItem
} from '../../../shared/types'
import { toKnownLemmas, findSavedByLemma, useLemmaVersion } from '../lemma'
import CaptionOverlay from '../components/CaptionOverlay'
import TranslatePopup from '../components/TranslatePopup'
import { WordSelection } from '../components/SubtitlePanel'
import PageShell from '../components/PageShell'
import { cn } from '@renderer/lib/utils'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { IconButton } from '../components/ui/icon-button'
import { Segmented } from '../components/ui/segmented'
import { Select } from '../components/ui/select'
import { Slider } from '../components/ui/slider'
import { Switch } from '../components/ui/switch'
import { Skeleton } from '../components/ui/skeleton'
import { Tip } from '../components/ui/tip'
import { ConfirmDialog } from '../components/ui/alert-dialog'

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

const THEMES: { key: Theme; label: string; desc: string; icon: LucideIcon }[] = [
  { key: 'night', label: '夜晚', desc: '深色护眼，适合夜间观影', icon: Moon },
  { key: 'day', label: '白天', desc: '明亮通透，适合白天使用', icon: Sun },
  { key: 'system', label: '跟随系统', desc: '随系统外观自动切换', icon: MonitorSmartphone }
]

type SectionKey = 'appearance' | 'caption' | 'translate' | 'llm' | 'data' | 'about'

/** 左侧分区导航（顺序即页面顺序） */
const SECTIONS: { key: SectionKey; label: string; icon: LucideIcon }[] = [
  { key: 'appearance', label: '外观', icon: Palette },
  { key: 'caption', label: '字幕', icon: Captions },
  { key: 'translate', label: '翻译', icon: Languages },
  { key: 'llm', label: 'LLM', icon: Bot },
  { key: 'data', label: '数据', icon: Database },
  { key: 'about', label: '关于', icon: Info }
]

const WEIGHTS: { value: string; label: string }[] = [
  { value: '400', label: '常规' },
  { value: '500', label: '适中' },
  { value: '700', label: '加粗' },
  { value: '800', label: '特粗' }
]

const SHADOWING_STRATEGIES: { value: ShadowingStrategy; label: string }[] = [
  { value: 'llm-fallback', label: 'LLM 优先，本地规则兜底（推荐）' },
  { value: 'llm-only', label: '仅 LLM（质量最佳，需配置 API）' },
  { value: 'rules-only', label: '仅本地规则（免费离线，质量较低）' },
  { value: 'raw', label: '直接使用字幕（不提炼，保留完整语境）' }
]

const TEXTURES: { value: CaptionTexture; label: string }[] = [
  { value: 'solid', label: '纯色（默认）' },
  { value: 'glass', label: '毛玻璃' },
  { value: 'none', label: '无边框纯文字' }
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

/** 分区：标题 + 一句说明 + 内容卡片 */
function Section({
  id,
  title,
  note,
  sectionRef,
  children
}: {
  id: SectionKey
  title: string
  note: string
  sectionRef: (el: HTMLElement | null) => void
  children: ReactNode
}): JSX.Element {
  return (
    <section id={`settings-${id}`} ref={sectionRef} aria-labelledby={`settings-${id}-title`} className="flex flex-col gap-3 pb-8">
      <div className="flex items-baseline gap-2">
        <h3 id={`settings-${id}-title`} className="text-[15px] font-semibold text-fg">
          {title}
        </h3>
        <span className="text-xs text-fg-3">{note}</span>
      </div>
      {children}
    </section>
  )
}

/** 设置卡片：行之间细线分隔 */
function Card({ title, children }: { title?: string; children: ReactNode }): JSX.Element {
  return (
    <div className="flex flex-col">
      {title && <div className="mb-1.5 px-1 text-xs font-medium text-fg-3">{title}</div>}
      <div className="divide-y divide-line rounded-lg border border-line bg-panel">{children}</div>
    </div>
  )
}

/** 一行设置：图标 + 名称 + 说明，右侧控件 */
function Row({
  icon: Icon,
  title,
  hint,
  children
}: {
  icon?: LucideIcon
  title: ReactNode
  hint?: ReactNode
  children?: ReactNode
}): JSX.Element {
  return (
    <div className="flex min-h-[52px] items-center gap-3 px-4 py-3">
      {Icon && (
        <span className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-hover text-fg-2" aria-hidden>
          <Icon className="size-4" />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] font-medium text-fg">{title}</span>
        {hint && <span className="text-xs leading-relaxed text-fg-2">{hint}</span>}
      </div>
      {children}
    </div>
  )
}

/** 标签在上、控件在下的字段 */
function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }): JSX.Element {
  return (
    <div className={cn('flex min-w-0 flex-col gap-2 px-4 py-3', className)}>
      <span className="text-[13px] font-medium text-fg">{label}</span>
      {children}
      {hint && <span className="text-xs leading-relaxed text-fg-2">{hint}</span>}
    </div>
  )
}

/** 开关行：名称即开关的可访问名称 */
function SwitchRow({
  icon,
  title,
  hint,
  checked,
  onChange
}: {
  icon?: LucideIcon
  title: string
  hint: ReactNode
  checked: boolean
  onChange: (v: boolean) => void
}): JSX.Element {
  return (
    <Row icon={icon} title={title} hint={hint}>
      <Switch aria-label={title} checked={checked} onCheckedChange={onChange} />
    </Row>
  )
}

/** 密钥输入：默认遮挡，右侧按钮切换显示 */
function SecretInput({
  value,
  onChange,
  onBlur,
  placeholder,
  ariaLabel
}: {
  value: string
  onChange: (v: string) => void
  onBlur: () => void
  placeholder: string
  ariaLabel: string
}): JSX.Element {
  const [visible, setVisible] = useState(false)
  return (
    <div className="relative">
      <Input
        type={visible ? 'text' : 'password'}
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        className="pr-9"
        spellCheck={false}
        autoComplete="off"
      />
      <IconButton
        label={visible ? '隐藏' : '显示'}
        className="absolute top-0.5 right-0.5"
        onClick={() => setVisible((v) => !v)}
      >
        {visible ? <EyeOff /> : <Eye />}
      </IconButton>
    </div>
  )
}

function Spinner(): JSX.Element {
  return <Loader2 className="size-3.5 animate-spin" aria-hidden />
}

/** 加载骨架：与页面结构同形，避免裸"加载中…" */
function SettingsSkeleton(): JSX.Element {
  return (
    <div className="flex min-h-0 flex-1 gap-6" aria-busy="true" aria-label="正在读取设置">
      <div className="flex w-[132px] shrink-0 flex-col gap-1.5">
        {SECTIONS.map((s) => (
          <Skeleton key={s.key} className="h-8" />
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-[136px] rounded-lg" />
        <Skeleton className="h-[52px] rounded-lg" />
        <Skeleton className="h-[52px] rounded-lg" />
      </div>
      <Skeleton className="h-[300px] w-[300px] shrink-0 rounded-lg max-[1150px]:hidden" />
    </div>
  )
}

export default function SettingsPage(): JSX.Element {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [saveFlash, setSaveFlash] = useState(false)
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
  // 危险操作确认
  const [confirmImport, setConfirmImport] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [confirmRotate, setConfirmRotate] = useState(false)
  const [syncRotating, setSyncRotating] = useState(false)
  // 左侧导航：当前分区（滚动联动）
  const [active, setActive] = useState<SectionKey>('appearance')
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const sectionEls = useRef<Partial<Record<SectionKey, HTMLElement | null>>>({})
  // 点导航平滑滚动期间不跟随滚动改高亮，滚动停下后恢复
  const navLockRef = useRef(false)
  const navUnlockTimerRef = useRef<number | null>(null)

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
          : '检查失败：网络异常。可在下方「网络代理」配置代理后重试'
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
      toast.error('配对码生成失败，请重试')
      return false
    }
  }

  /** 开启局域网同步服务，失败提示 */
  const startSync = async (): Promise<void> => {
    const r = await api.syncStart()
    if (!r) {
      toast.error('同步服务启动失败（端口被占用或无局域网）')
      return
    }
    await showSyncInfo(r)
  }

  // 重新生成配对码：旧码立即失效（手机丢失/配对码外泄时用），已配对的手机需重新扫码
  const rotateSyncToken = async (): Promise<void> => {
    if (syncRotating) return
    setSyncRotating(true)
    try {
      const r = await api.syncRotateToken()
      setConfirmRotate(false)
      if (!r) {
        setSyncAddr('')
        setSyncQr('')
        toast('旧配对码已作废；同步服务未运行，重新点击「显示手机配对码」获取新码')
        return
      }
      if (await showSyncInfo(r)) toast.success('已生成新配对码，旧码已失效：已配对的手机需重新扫码')
    } catch {
      toast.error('重新生成配对码失败，请重试')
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
      if (navUnlockTimerRef.current !== null) window.clearTimeout(navUnlockTimerRef.current)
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

  /** 平滑滚动期间每次滚动都顺延解锁；停下 150ms 后恢复滚动联动 */
  const armNavUnlock = (ms: number): void => {
    if (navUnlockTimerRef.current !== null) window.clearTimeout(navUnlockTimerRef.current)
    navUnlockTimerRef.current = window.setTimeout(() => {
      navLockRef.current = false
      navUnlockTimerRef.current = null
    }, ms)
  }

  /** 滚动联动：顶部越过的最后一个分区为当前分区；滚到底时高亮最后一个（"关于"较短，顶不到顶部） */
  const onScroll = (): void => {
    if (navLockRef.current) {
      armNavUnlock(150)
      return
    }
    const el = scrollRef.current
    if (!el) return
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) {
      setActive(SECTIONS[SECTIONS.length - 1].key)
      return
    }
    const top = el.getBoundingClientRect().top
    let cur: SectionKey = SECTIONS[0].key
    for (const s of SECTIONS) {
      const node = sectionEls.current[s.key]
      if (node && node.getBoundingClientRect().top - top <= 72) cur = s.key
    }
    setActive(cur)
  }

  /** 点导航：高亮立即切换，内容区平滑滚到该分区顶部 */
  const jumpTo = (key: SectionKey): void => {
    setActive(key)
    const el = scrollRef.current
    const node = sectionEls.current[key]
    if (!el || !node) return
    navLockRef.current = true
    armNavUnlock(400)
    const top = el.scrollTop + node.getBoundingClientRect().top - el.getBoundingClientRect().top
    el.scrollTo?.({ top, behavior: 'smooth' })
  }

  const saveBadge = (
    <span
      aria-live="polite"
      className={cn(
        'inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-xs transition-colors duration-150',
        saveFlash ? 'bg-ok-soft text-ok' : 'bg-hover text-fg-3'
      )}
    >
      {saveFlash ? (
        <>
          <Check className="size-3" aria-hidden />
          已保存
        </>
      ) : (
        '实时保存生效'
      )}
    </span>
  )

  if (!settings) {
    return (
      <PageShell fill title="偏好设置" desc="配置外观主题、字幕排版、翻译管道与本地 LLM 大模型推理服务" descActions={saveBadge}>
        <SettingsSkeleton />
      </PageShell>
    )
  }

  const vocabCount = vocabList?.length ?? null
  // 统计卡：已掌握数（满级）+ 今日复习/认识率
  const masteredCount = vocabList
    ? vocabList.filter((v) => (v.reviewLevel ?? 0) >= MASTERED_LEVEL).length
    : null
  const today = stats[dayKey(Date.now())] ?? { reviewed: 0, known: 0 }
  const todayStats = {
    reviewed: today.reviewed,
    rate: today.reviewed > 0 ? `${Math.round((today.known / today.reviewed) * 100)}%` : '-'
  }

  /** 开关/选择类：本地即时生效 + 立即写盘（只发变化的键），并广播让浏览页等即时应用 */
  const update = (patch: SettingsPatch): void => {
    applyLocal(patch)
    persist(patch)
  }

  /** 滑杆拖动中：只更新本地预览，松手才写盘，避免每帧一次 IPC + 广播 */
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

  const exportData = async (): Promise<void> => {
    const r = await api.dataExport()
    if (typeof r === 'string') toast.success('已导出')
  }

  /** 导入成功后数据已整体替换，重载渲染进程让所有页面读新数据 */
  const importData = async (): Promise<void> => {
    const r = await api.dataImport()
    if (r === 'ok') window.location.reload()
    else if (r === 'invalid') toast.error('文件无效')
  }

  const activePresetDerived =
    LLM_PRESETS.find((p) => p.baseUrl === settings.llm.baseUrl)?.key ?? 'custom'
  const activePreset = presetOverride ?? activePresetDerived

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

  // 翻译链：启用的按顺序在前，停用的排在最后
  const enabledOrder = settings.enabledTranslators.filter((t) => TRANSLATORS.some((x) => x.key === t))
  const disabledList = TRANSLATORS.map((t) => t.key).filter((k) => !enabledOrder.includes(k))
  const moveEngine = (key: TranslateSource, dir: -1 | 1): void => {
    const arr = [...enabledOrder]
    const i = arr.indexOf(key)
    const j = i + dir
    if (i < 0 || j < 0 || j >= arr.length) return
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
    update({ enabledTranslators: arr })
  }

  const sectionRef = (key: SectionKey) => (el: HTMLElement | null) => {
    sectionEls.current[key] = el
  }

  const stat = (value: ReactNode, label: string): JSX.Element => (
    <div className="flex flex-col gap-0.5 rounded-md bg-hover px-3 py-2.5">
      <span className="text-[18px] leading-tight font-semibold text-fg tabular-nums">{value}</span>
      <span className="text-xs text-fg-2">{label}</span>
    </div>
  )

  return (
    <PageShell
      fill
      title="偏好设置"
      desc="配置外观主题、字幕排版、翻译管道与本地 LLM 大模型推理服务"
      descActions={saveBadge}
      bodyClassName="flex-row gap-6"
    >
      {/* 左侧分区导航：点击平滑定位，滚动时跟随高亮 */}
      <nav aria-label="设置分区" className="flex w-[132px] shrink-0 flex-col gap-0.5">
        {SECTIONS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            aria-current={active === key ? 'true' : undefined}
            onClick={() => jumpTo(key)}
            className={cn(
              'flex h-8 items-center gap-2 rounded-sm px-2.5 text-left text-[13px] outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50',
              active === key ? 'bg-brand-soft font-medium text-brand' : 'text-fg-2 hover:bg-hover hover:text-fg'
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            {label}
          </button>
        ))}
      </nav>

      {/* 一页连续滚动的设置内容 */}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        data-testid="settings-scroll"
        className="min-h-0 min-w-0 flex-1 overflow-y-auto pr-1 [scrollbar-width:thin]"
      >
        <Section id="appearance" title="外观" note="主题即时生效" sectionRef={sectionRef('appearance')}>
          <Card>
            <Field label="界面主题">
              <div className="grid grid-cols-3 gap-2" role="group" aria-label="界面主题">
                {THEMES.map(({ key, label, desc, icon: Icon }) => {
                  const on = settings.theme === key
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        applyTheme(key, settings.accentColor)
                        update({ theme: key })
                      }}
                      className={cn(
                        'relative flex flex-col items-start gap-1 rounded-md border px-3 py-2.5 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50',
                        on ? 'border-brand bg-brand-soft' : 'border-line-2 hover:bg-hover'
                      )}
                    >
                      {on && <Check className="absolute top-2 right-2 size-3.5 text-brand" aria-hidden />}
                      <Icon className={cn('size-4', on ? 'text-brand' : 'text-fg-2')} aria-hidden />
                      <span className="text-[13px] font-medium text-fg">{label}</span>
                      <span className="text-xs text-fg-2">{desc}</span>
                    </button>
                  )
                })}
              </div>
            </Field>
            <Row title="主题强调色" hint="影响高亮重点、生词标记与状态提示的主色调">
              <div className="flex items-center gap-2.5" role="group" aria-label="主题强调色">
                {ACCENTS.map((a) => {
                  const on = settings.accentColor === a.key
                  return (
                    <Tip key={a.key} label={a.label}>
                      <button
                        type="button"
                        aria-label={a.label}
                        aria-pressed={on}
                        onClick={() => {
                          applyTheme(settings.theme, a.key)
                          update({ accentColor: a.key })
                        }}
                        className="size-[18px] rounded-full outline-offset-2 transition-transform duration-150 hover:scale-110 focus-visible:outline-2"
                        style={{
                          background: a.dot,
                          outline: on ? `2px solid ${a.dot}` : undefined,
                          outlineOffset: 2
                        }}
                      />
                    </Tip>
                  )
                })}
              </div>
            </Row>
            <SwitchRow
              icon={ImageIcon}
              title="复习时显示图片释义"
              hint="优先开源图标，再从 Openverse / Wikimedia 匹配；图片缓存最多 10 MB"
              checked={settings.reviewImages !== false}
              onChange={(v) => update({ reviewImages: v })}
            />
          </Card>
        </Section>

        <Section id="caption" title="字幕" note="即时同步至右侧预览" sectionRef={sectionRef('caption')}>
          <Card title="浮层样式">
            <div className="grid grid-cols-2 divide-x divide-line">
              <Field label={`原文字号（${settings.captionFontSize}px）`}>
                <Slider
                  aria-label="原文字号"
                  min={14}
                  max={32}
                  step={1}
                  value={[settings.captionFontSize]}
                  onValueChange={([v]) => preview({ captionFontSize: v })}
                  onValueCommit={([v]) => update({ captionFontSize: v })}
                />
              </Field>
              <Field label={`中文字号（${settings.captionZhSize}px）`}>
                <Slider
                  aria-label="中文字号"
                  min={12}
                  max={28}
                  step={1}
                  value={[settings.captionZhSize]}
                  onValueChange={([v]) => preview({ captionZhSize: v })}
                  onValueCommit={([v]) => update({ captionZhSize: v })}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 divide-x divide-line">
              <Field label="英文字幕字重">
                <Segmented
                  ariaLabel="英文字幕字重"
                  value={String(settings.captionWeight)}
                  onChange={(v) => update({ captionWeight: Number(v) })}
                  options={WEIGHTS}
                />
              </Field>
              <Field label={`浮层背景透明度（${Math.round(settings.captionOpacity * 100)}%）`}>
                <Slider
                  aria-label="浮层背景透明度"
                  min={0.2}
                  max={1}
                  step={0.05}
                  value={[settings.captionOpacity]}
                  onValueChange={([v]) => preview({ captionOpacity: v })}
                  onValueCommit={([v]) => update({ captionOpacity: v })}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 divide-x divide-line">
              <Field label="字体族">
                <Select
                  ariaLabel="字体族"
                  value={settings.captionFont}
                  onChange={(v) => update({ captionFont: v })}
                  options={CAPTION_FONTS.map((f) => ({ value: f.key, label: f.label }))}
                />
              </Field>
              <Field label="浮层边框质感">
                <Select
                  ariaLabel="浮层边框质感"
                  value={settings.captionTexture}
                  onChange={(v) => update({ captionTexture: v })}
                  options={TEXTURES}
                />
              </Field>
            </div>
            <SwitchRow
              title="文字阴影"
              hint="复杂画面背景下提升字幕可读性"
              checked={settings.captionShadow}
              onChange={(v) => update({ captionShadow: v })}
            />
            <Row
              icon={LocateFixed}
              title="字幕位置"
              hint={
                settings.captionPosition
                  ? '观看页拖动过字幕浮层；恢复后回到画面底部居中'
                  : '当前在默认位置（画面底部居中）；观看页可拖动浮层改位置'
              }
            >
              <Button
                size="sm"
                variant="secondary"
                disabled={!settings.captionPosition}
                onClick={() => {
                  update({ captionPosition: null })
                  toast.success('字幕位置已恢复默认')
                }}
              >
                <RotateCcw />
                恢复默认位置
              </Button>
            </Row>
          </Card>
          <Card title="取词行为">
            <SwitchRow
              icon={MousePointer2}
              title="悬停取词"
              hint="鼠标悬停字幕单词 300ms 自动弹出翻译，扫过不触发"
              checked={settings.hoverTranslate}
              onChange={(v) => update({ hoverTranslate: v })}
            />
            <SwitchRow
              icon={Volume2}
              title="查词后自动朗读发音"
              hint="翻译弹窗打开即播放单词发音"
              checked={settings.autoSpeakOnLookup}
              onChange={(v) => update({ autoSpeakOnLookup: v })}
            />
            <SwitchRow
              icon={BookPlus}
              title="查词后自动加入生词本"
              hint="翻译成功即收藏，无需再点按钮"
              checked={settings.autoCollectWord}
              onChange={(v) => update({ autoCollectWord: v })}
            />
          </Card>
          <Card title="本地视频字幕">
            <Field label="OpenSubtitles API Key" hint="用于按本地视频文件 Hash 搜索英文字幕；视频文件不会上传">
              <SecretInput
                ariaLabel="OpenSubtitles API Key"
                value={settings.openSubtitlesApiKey ?? ''}
                onChange={(v) => edit({ openSubtitlesApiKey: v })}
                onBlur={flushDrafts}
                placeholder="在 opensubtitles.com 的 API Consumers 页面创建"
              />
            </Field>
          </Card>
        </Section>

        <Section id="translate" title="翻译" note="按序号自上而下逐级回退" sectionRef={sectionRef('translate')}>
          <Card>
            {/* 当前生效的回退链：随启停与排序实时变化 */}
            <div className="flex flex-wrap items-center gap-1.5 px-4 py-3" aria-label="当前翻译链">
              {enabledOrder.length === 0 ? (
                <span className="text-xs text-danger">没有启用任何翻译引擎，查词将无法翻译</span>
              ) : (
                enabledOrder.map((key, i) => (
                  <span key={key} className="flex items-center gap-1.5">
                    {i > 0 && <ArrowRight className="size-3.5 text-fg-3" aria-hidden />}
                    <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-hover px-2.5 text-xs text-fg">
                      <b className="font-semibold text-brand tabular-nums">{i + 1}</b>
                      {TRANSLATORS.find((t) => t.key === key)?.label}
                    </span>
                  </span>
                ))
              )}
            </div>
            {[...enabledOrder, ...disabledList].map((key) => {
              const t = TRANSLATORS.find((x) => x.key === key)!
              const idx = enabledOrder.indexOf(key)
              const enabled = idx >= 0
              return (
                <div key={key} className="flex min-h-[52px] items-center gap-3 px-4 py-3">
                  <span
                    className={cn(
                      'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
                      enabled ? 'bg-brand-soft text-brand' : 'bg-hover text-fg-3'
                    )}
                  >
                    {enabled ? idx + 1 : '–'}
                  </span>
                  <div className={cn('flex min-w-0 flex-1 flex-col gap-0.5', !enabled && 'opacity-60')}>
                    <span className="text-[13px] font-medium text-fg">{t.label}</span>
                    <span className="text-xs text-fg-2">{t.hint}</span>
                  </div>
                  {enabled && (
                    <span className="flex items-center gap-0.5">
                      <IconButton label="上移" disabled={idx === 0} onClick={() => moveEngine(key, -1)}>
                        <ChevronUp />
                      </IconButton>
                      <IconButton
                        label="下移"
                        disabled={idx === enabledOrder.length - 1}
                        onClick={() => moveEngine(key, 1)}
                      >
                        <ChevronDown />
                      </IconButton>
                    </span>
                  )}
                  <Switch aria-label={t.label} checked={enabled} onCheckedChange={() => toggle(key)} />
                </div>
              )
            })}
            <Field label="管道测试">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  void testPipe()
                }}
              >
                <Input
                  aria-label="管道测试文本"
                  value={pipeText}
                  onChange={(e) => setPipeText(e.currentTarget.value)}
                  placeholder="输入单词或句子，回车测试"
                />
                <Button type="submit" size="sm" variant="secondary" disabled={pipeTesting || !pipeText.trim()}>
                  {pipeTesting && <Spinner />}
                  测试
                </Button>
              </form>
              {pipeResult && (
                <div className="flex flex-col gap-1 rounded-md bg-hover px-3 py-2.5">
                  <span className="text-xs text-fg-3">
                    命中引擎：{pipeResult.source} · {pipeResult.ms}ms
                  </span>
                  <span className="text-[13px] text-fg">{pipeResult.translation}</span>
                </div>
              )}
            </Field>
          </Card>
        </Section>

        <Section id="llm" title="LLM" note="支持 OpenAI 兼容协议" sectionRef={sectionRef('llm')}>
          <Card title="模型配置">
            <Field
              label="服务商预设"
              hint={activePreset !== 'custom' ? LLM_PRESETS.find((p) => p.key === activePreset)?.hint : undefined}
            >
              <div className="grid grid-cols-4 gap-2" role="group" aria-label="服务商预设">
                {[...LLM_PRESETS.map((p) => ({ key: p.key, label: p.label, model: p.model })), { key: 'custom', label: '自定义', model: 'custom model' }].map(
                  (p) => {
                    const on = activePreset === p.key
                    const card = (
                      <button
                        key={p.key}
                        type="button"
                        aria-pressed={on}
                        onClick={() => (p.key === 'custom' ? setPresetOverride('custom') : applyPreset(p.key))}
                        className={cn(
                          'relative flex min-w-0 flex-col items-start gap-0.5 rounded-md border px-3 py-2 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50',
                          on ? 'border-brand bg-brand-soft' : 'border-line-2 hover:bg-hover'
                        )}
                      >
                        {on && <Check className="absolute top-2 right-2 size-3.5 text-brand" aria-hidden />}
                        <span className="text-[13px] font-medium text-fg">{p.label}</span>
                        <span className="max-w-full truncate text-xs text-fg-2">{p.model}</span>
                      </button>
                    )
                    return p.key === 'custom' ? (
                      <Tip key={p.key} label="手动填写下方字段">
                        {card}
                      </Tip>
                    ) : (
                      card
                    )
                  }
                )}
              </div>
            </Field>
            <div className="grid grid-cols-2 divide-x divide-line">
              <Field label="Base URL">
                <Input
                  aria-label="Base URL"
                  value={settings.llm.baseUrl}
                  onChange={(e) => edit({ llm: { baseUrl: e.currentTarget.value } })}
                  onBlur={flushDrafts}
                  placeholder="https://api.openai.com/v1"
                  spellCheck={false}
                />
              </Field>
              <Field label="模型">
                <Input
                  aria-label="模型"
                  value={settings.llm.model}
                  onChange={(e) => edit({ llm: { model: e.currentTarget.value } })}
                  onBlur={flushDrafts}
                  placeholder="gpt-4o-mini"
                  spellCheck={false}
                />
              </Field>
            </div>
            <Field label="API Key">
              <SecretInput
                ariaLabel="API Key"
                value={settings.llm.apiKey}
                onChange={(v) => edit({ llm: { apiKey: v } })}
                onBlur={flushDrafts}
                placeholder="sk-..."
              />
            </Field>
            <div className="flex items-center gap-3 px-4 py-3">
              <Button
                size="sm"
                variant="secondary"
                disabled={llmTestState === 'testing'}
                onClick={() => void runLlmTest()}
              >
                {llmTestState === 'testing' && <Spinner />}
                测试接口连通性
              </Button>
              {llmTestState === 'ok' && <span className="text-xs text-ok">连接正常 · {llmMs}ms</span>}
              {llmTestState === 'fail' && <span className="text-xs text-danger">连接失败，请检查配置与网络</span>}
            </div>
          </Card>
          <Card title="用到 LLM 的功能">
            <Row title="跟读脚本生成策略" hint="收藏页生成跟读脚本时使用">
              <Select
                ariaLabel="跟读脚本生成策略"
                className="w-[260px]"
                value={settings.shadowingStrategy}
                onChange={(v) => update({ shadowingStrategy: v })}
                options={SHADOWING_STRATEGIES}
              />
            </Row>
            <SwitchRow
              title="收藏难度用 LLM 精估"
              hint="关闭时用离线词频估算（免费即时）；开启后收藏视频时自动调用 LLM 定级（花 token 更准）"
              checked={settings.levelEstimator === 'llm'}
              onChange={(v) => update({ levelEstimator: v ? 'llm' : 'freq' })}
            />
            <SwitchRow
              title="自动标签 LLM 兜底"
              hint="收藏时始终先按 YouTube 官方分类自动打标签（免费）；此开关只控制映射不上时是否用 LLM 判断（需已配置）"
              checked={settings.autoTag}
              onChange={(v) => update({ autoTag: v })}
            />
          </Card>
        </Section>

        <Section id="data" title="数据" note="支持 JSON 备份与 CSV 生词导出" sectionRef={sectionRef('data')}>
          <Card>
            <div className="grid grid-cols-4 gap-2 px-4 py-3">
              {stat(vocabCount ?? '-', '生词积累（词）')}
              {stat(masteredCount ?? '-', '已掌握（词）')}
              {stat(todayStats.reviewed, '今日复习（次）')}
              {stat(todayStats.rate, '今日认识率')}
              {stat(favCount ?? '-', '精读收藏（部）')}
              {stat(captionCacheCount ?? '-', '字幕缓存（部）')}
              {stat(visualCacheBytes === null ? '-' : `${(visualCacheBytes / 1048576).toFixed(1)} MB`, '生词图片缓存')}
            </div>
            <Row title="备份与恢复" hint="备份不含 API Key 和账号登录信息；生词 CSV 导出在生词本页面工具条">
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="secondary" onClick={() => void exportData()}>
                  <Download />
                  导出数据（JSON）
                </Button>
                <Tip label="从备份文件恢复（导入后自动重载）">
                  <Button size="sm" variant="secondary" onClick={() => setConfirmImport(true)}>
                    <Upload />
                    导入数据
                  </Button>
                </Tip>
              </div>
            </Row>
            <Row title="缓存" hint="只清可重建的缓存，生词、收藏和复习进度不受影响">
              <div className="flex shrink-0 gap-2">
                <Tip label="清空本地字幕缓存（不影响生词/收藏），下次打开视频会重新抓取">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      void api.captionsClearCache().then(() => {
                        setCaptionCacheCount(0)
                        toast.success('字幕缓存已清除')
                      })
                    }
                  >
                    <Trash2 />
                    清除字幕缓存
                  </Button>
                </Tip>
                <Tip label="清空可重建的图片释义缓存，不影响生词和复习进度">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      void api.vocabVisualCacheClear().then(() => {
                        setVisualCacheBytes(0)
                        toast.success('生词图片缓存已清除')
                      })
                    }
                  >
                    <ImageOff />
                    清除图片缓存
                  </Button>
                </Tip>
              </div>
            </Row>
            {/* 手机同步：局域网服务 + 一次性配对码；保存的配对信息可跨重启复用 */}
            <Row icon={QrCode} title="手机同步" hint="手机打开「与电脑同步」→「扫码配对」，并确保两台设备在同一 WiFi。">
              {!syncAddr && (
                <Button size="sm" variant="secondary" onClick={() => void startSync()}>
                  显示手机配对码
                </Button>
              )}
            </Row>
            {syncAddr && (
              <div className="flex items-start gap-4 px-4 py-3">
                <div className="flex size-[180px] shrink-0 items-center justify-center rounded-md bg-white p-1.5">
                  {syncQr ? (
                    <img src={syncQr} alt="手机同步配对码" width={168} height={168} />
                  ) : (
                    <Skeleton className="size-[168px] bg-black/10" />
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-3">
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-fg-3">同步服务地址</span>
                    <code className="text-[13px] text-fg select-all">{syncAddr}</code>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Tip label="作废当前配对码并生成新码（手机丢失或配对码外泄时使用）">
                      <Button size="sm" variant="secondary" disabled={syncRotating} onClick={() => setConfirmRotate(true)}>
                        {syncRotating ? <Spinner /> : <RefreshCw />}
                        重新生成配对码
                      </Button>
                    </Tip>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        void api.syncStop()
                        setSyncAddr('')
                        setSyncQr('')
                        setConfirmRotate(false)
                      }}
                    >
                      <X />
                      关闭
                    </Button>
                  </div>
                </div>
              </div>
            )}
            <Row title="恢复默认设置" hint="所有设置项回到初始值；生词、收藏和学习记录不受影响">
              <Button size="sm" variant="ghost" className="text-danger hover:bg-danger-soft hover:text-danger" onClick={() => setConfirmReset(true)}>
                <RotateCcw />
                恢复默认设置
              </Button>
            </Row>
          </Card>
        </Section>

        <Section id="about" title="关于" note="版本与网络" sectionRef={sectionRef('about')}>
          <Card>
            <Row title="YTenSUB" hint={appVersion ? `当前版本 v${appVersion}` : '当前版本 -'}>
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="secondary" disabled={updateChecking} onClick={() => void checkUpdate()}>
                  {updateChecking ? <Spinner /> : <RefreshCw />}
                  检查更新{appVersion ? `（当前 v${appVersion}）` : ''}
                </Button>
                <Tip label="用浏览器手动下载最新安装包">
                  <Button size="sm" variant="ghost" onClick={() => api.updateOpenReleases()}>
                    <ExternalLink />
                    发布页手动下载
                  </Button>
                </Tip>
              </div>
            </Row>
            {updateMsg && (
              <div role="status" className="px-4 py-2.5 text-xs text-fg-2">
                {updateMsg}
              </div>
            )}
            <Field label="网络代理" hint="访问 YouTube 需要自备网络环境时，在此配置代理（保存即时生效）">
              <Input
                aria-label="网络代理"
                value={settings.proxy ?? ''}
                onChange={(e) => edit({ proxy: e.currentTarget.value })}
                onBlur={flushDrafts}
                placeholder="留空 = 直连/跟随系统；例如 127.0.0.1:7890 或 socks5://127.0.0.1:1080"
                spellCheck={false}
              />
            </Field>
          </Card>
        </Section>
      </div>

      {/* 右侧实时预览舞台：字幕设置即时渲染；窄窗口隐藏 */}
      <aside aria-label="字幕预览" className="flex w-[300px] shrink-0 flex-col gap-3 max-[1150px]:hidden">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[15px] font-semibold text-fg">字幕预览</h3>
          <span className="text-xs text-fg-3">实时预览</span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 rounded-lg border border-line bg-panel p-3">
          {/* 真实字幕浮层组件：文本固定，点词/翻译弹窗与浏览页行为一致；
              舞台撑满右栏高度，大字号也放得下，字号调整不改变舞台高度 */}
          <div className="relative flex min-h-[240px] flex-1 flex-col items-center justify-center overflow-hidden rounded-md bg-black px-4 py-6">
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
          <div className="text-center text-xs text-fg-3">
            字号 {settings.captionFontSize}px · 透明度 {Math.round(settings.captionOpacity * 100)}% · 点击单词试试
          </div>
        </div>
      </aside>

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

      <ConfirmDialog
        open={confirmImport}
        onOpenChange={setConfirmImport}
        title="从备份文件导入数据？"
        description="选好文件后，将用备份整体替换当前的生词、收藏、分类、学习记录和设置（本机的 API Key 和登录状态保留），完成后应用自动重载。建议先导出一份当前数据。"
        confirmLabel="选择备份文件"
        onConfirm={() => {
          setConfirmImport(false)
          void importData()
        }}
      />
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        danger
        title="恢复默认设置？"
        description="所有设置项回到初始值，包括 LLM 与 OpenSubtitles 的 API Key、网络代理、精选水平与标签、字幕浮层位置。生词、收藏和学习记录不受影响。"
        confirmLabel="恢复默认"
        onConfirm={() => {
          void api.settingsSet(DEFAULT_SETTINGS).then(() => window.location.reload())
        }}
      />
      <ConfirmDialog
        open={confirmRotate}
        onOpenChange={setConfirmRotate}
        danger
        title="重新生成配对码？"
        description="旧配对码将立即失效，已配对的手机需要重新扫码。"
        confirmLabel="重新生成"
        onConfirm={() => void rotateSyncToken()}
      />
    </PageShell>
  )
}
