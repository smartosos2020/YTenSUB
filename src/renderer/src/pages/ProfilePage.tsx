import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Crown, GraduationCap, Loader2, LogOut, Megaphone, RefreshCw, Send } from 'lucide-react'
import { api } from '../api'
import { AuthSession, Entitlement, Plan, fetchAnnounce, fetchEntitlement, login, logout as revokeSession, redeemCard, requestCode, submitChannel } from '../../../shared/auth-api'
import { CachedEntitlement, cacheEntitlement, isPaidPlan, sessionPlan } from '../../../shared/entitlement'
import { hueOf } from '../../../shared/card-format'
import { pullPrefsToSettings, schedulePrefsPush } from '../lib/account-sync'
import { CefrLevel } from '../../../shared/types'
import PageShell from '../components/PageShell'
import LevelTestModal from '../components/LevelTestModal'
import { cn } from '@renderer/lib/utils'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Skeleton } from '../components/ui/skeleton'

/** 权益档位展示文案 */
const PLAN_LABEL: Record<Plan, string> = { free: '免费', pro: 'pro', pro_plus: 'pro+' }

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** 分组：标题 + 一句说明 + 内容 */
function Section({ title, note, children }: { title: string; note: string; children: ReactNode }): JSX.Element {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <h3 className="text-[15px] font-semibold text-fg">{title}</h3>
        <span className="text-xs text-fg-3">{note}</span>
      </div>
      {children}
    </section>
  )
}

/** 标签在上、控件在下的字段 */
function Field({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <span className="text-[13px] font-medium text-fg">{label}</span>
      {children}
    </div>
  )
}

function Spinner(): JSX.Element {
  return <Loader2 className="size-3.5 animate-spin" aria-hidden />
}

/** 档位药丸：免费灰、pro 强调色、pro+ 金色带皇冠 */
function PlanBadge({ plan }: { plan: Plan }): JSX.Element {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1 rounded-full px-2 text-xs font-semibold',
        plan === 'free' && 'bg-hover-2 text-fg-2',
        plan === 'pro' && 'bg-brand-soft text-brand',
        plan === 'pro_plus' && 'bg-[#ffd60a]/15 text-[#d4a106]'
      )}
    >
      {plan === 'pro_plus' && <Crown className="size-3" aria-hidden />}
      {PLAN_LABEL[plan]}
    </span>
  )
}

/**
 * 我的：账号卡 → 会员卡 → 英语水平 → 自定义频道订阅 → 公告。
 * 会话（auth）与权益缓存落库持久化（离线按 graceDays 宽限）；页面展示用内存态 entitlement。
 * 操作反馈走 Toast（成功 / 失败直接展示 Error.message）。
 */
export default function ProfilePage(): JSX.Element {
  const [auth, setAuth] = useState<AuthSession | null>(null)
  const [entitlement, setEntitlement] = useState<Entitlement | null>(null)
  // 权益在线获取失败（未拿到过结果）：不再显示加载占位，改为「获取失败」
  const [entFailed, setEntFailed] = useState(false)
  const [authEmail, setAuthEmail] = useState('')
  const [authCode, setAuthCode] = useState('')
  const [codeSending, setCodeSending] = useState(false)
  const [codeCooldown, setCodeCooldown] = useState(0)
  const [loggingIn, setLoggingIn] = useState(false)
  const [cardCode, setCardCode] = useState('')
  const [redeeming, setRedeeming] = useState(false)
  const [entRefreshing, setEntRefreshing] = useState(false)
  // 本地权益缓存：在线权益拉不到（离线）时按宽限期算付费功能闸门
  const [cachedEnt, setCachedEnt] = useState<CachedEntitlement | null>(null)
  // 自定义频道订阅（C1，pro 起）
  const [channelHandle, setChannelHandle] = useState('')
  const [channelSubmitting, setChannelSubmitting] = useState(false)
  // 服务端公告（购买卡密指引等，作者管理页可改）：空串 = 不显示
  const [announce, setAnnounce] = useState('')
  // 词汇量定级向导（⑩）弹层开关
  const [levelTestOpen, setLevelTestOpen] = useState(false)
  // 会话代次：登录/登出各 +1。登出前发出的权益请求晚于登出返回时，
  // 不得把（付费）权益写回缓存/界面，否则换号或登出后仍继承付费档
  const sessionGenRef = useRef(0)
  // 页面卸载后不再更新界面（请求本身照常完成，缓存写入仍受会话代次保护）
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])
  /** 捕获当前会话代次；返回的函数判断结果是否仍属于当前会话 */
  const sessionGuard = (): (() => boolean) => {
    const gen = sessionGenRef.current
    return () => gen === sessionGenRef.current
  }

  useEffect(() => {
    api.entitlementGet()
      .then((c) => setCachedEnt(c))
      .catch(() => {})
    // 公告：失败静默，就当没有
    fetchAnnounce()
      .then((r) => setAnnounce(r.text))
      .catch(() => {})
    const current = sessionGuard()
    api.authGet()
      .then((a: AuthSession | null) => {
        if (!current()) return
        setAuth(a)
        if (!a) return
        // 已登录：进页面即拉一次权益并落缓存；失败只提示，不影响页面其他功能
        fetchEntitlement(a.token)
          .then((r) => {
            if (!current()) return // 期间已登出/换号：丢弃
            if (aliveRef.current) setEntitlement(r.entitlement)
            void api.entitlementSet(cacheEntitlement(r.entitlement, Date.now()))
          })
          .catch((e) => {
            if (current() && aliveRef.current) {
              setEntFailed(true)
              toast.error(errText(e))
            }
          })
      })
      .catch(() => {})
  }, [])

  // 发送验证码成功后的 60s 重发倒计时
  useEffect(() => {
    if (codeCooldown <= 0) return
    const t = setTimeout(() => setCodeCooldown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [codeCooldown])

  /** 发送登录验证码：成功后进入 60s 重发倒计时 */
  const sendAuthCode = async (): Promise<void> => {
    const em = authEmail.trim()
    if (!em || codeSending || codeCooldown > 0) return
    setCodeSending(true)
    try {
      const r = await requestCode(em)
      setCodeCooldown(60)
      // DEV_MODE 下服务端直接回传验证码，联调时免查邮箱
      if (r.devCode) toast.success(`验证码已发送（开发模式：${r.devCode}）`, { duration: 20_000 })
      else toast.success('验证码已发送，请查收邮箱')
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setCodeSending(false)
    }
  }

  /** 验证码登录：成功即落库会话与权益缓存，并拉远端偏好（服务器为准）应用到本地 */
  const doLogin = async (): Promise<void> => {
    const em = authEmail.trim()
    const code = authCode.trim()
    if (!em || !code || loggingIn) return
    setLoggingIn(true)
    try {
      const r = await login(em, code)
      sessionGenRef.current++ // 新会话：作废旧会话残留的请求
      const session: AuthSession = { email: em, token: r.token }
      await api.authSet(session)
      await api.entitlementSet(cacheEntitlement(r.entitlement, Date.now()))
      setAuth(session)
      setEntitlement(r.entitlement)
      setAuthCode('')
      toast.success('登录成功')
      // 远端有同步过的偏好则覆盖本地（静默失败，不影响登录结果）
      await pullPrefsToSettings(r.token)
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setLoggingIn(false)
    }
  }

  /** 手动刷新权益：成功同步写本地缓存 */
  const refreshEnt = async (): Promise<void> => {
    if (!auth || entRefreshing) return
    setEntRefreshing(true)
    const current = sessionGuard()
    try {
      const r = await fetchEntitlement(auth.token)
      if (!current()) return
      await api.entitlementSet(cacheEntitlement(r.entitlement, Date.now()))
      if (!current() || !aliveRef.current) return
      setEntitlement(r.entitlement)
      toast.success('权益已刷新')
    } catch (e) {
      if (current() && aliveRef.current) {
        setEntFailed(true)
        toast.error(errText(e))
      }
    } finally {
      if (aliveRef.current) setEntRefreshing(false)
    }
  }

  /** 兑换卡密：成功提示兑换后的新档位，并写入权益缓存 */
  const redeem = async (): Promise<void> => {
    const code = cardCode.trim()
    if (!auth || !code || redeeming) return
    setRedeeming(true)
    const current = sessionGuard()
    try {
      const r = await redeemCard(auth.token, code)
      if (!current()) return // 兑换期间已登出：权益归旧账号，不写回本地
      await api.entitlementSet(cacheEntitlement(r.entitlement, Date.now()))
      if (!aliveRef.current) return
      setEntitlement(r.entitlement)
      setCardCode('')
      toast.success(`兑换成功，当前档位：${PLAN_LABEL[r.entitlement.plan]}`)
    } catch (e) {
      if (current() && aliveRef.current) toast.error(errText(e))
    } finally {
      if (aliveRef.current) setRedeeming(false)
    }
  }

  /**
   * 登出：清除落库会话、权益缓存与内存态权益（防止换号继承宽限期内的付费档），
   * 再尽力吊销服务端会话（fire-and-forget：网络失败不影响、也不阻塞本地登出）
   */
  const logout = async (): Promise<void> => {
    const token = auth?.token
    sessionGenRef.current++ // 先作废进行中的权益请求，避免其晚到后写回付费权益
    await api.authSet(null)
    await api.entitlementSet(null)
    setAuth(null)
    setEntitlement(null)
    setEntFailed(false)
    setCachedEnt(null)
    setAuthCode('')
    setCardCode('')
    if (token) void revokeSession(token).catch(() => {})
  }

  // 生效档位：在线以服务端拉到的权益为准；拉不到（离线）回落本地缓存宽限，且必须有会话
  const effectivePlan: Plan = entitlement?.plan ?? sessionPlan(auth !== null, cachedEnt, Date.now())
  const canSubmitChannel = auth !== null && isPaidPlan(effectivePlan)

  /** 提交自定义频道（pro 起，服务端强制）：pending=待审核，approved=已在库 */
  const submitChannelHandle = async (): Promise<void> => {
    const h = channelHandle.trim()
    if (!auth || !h || channelSubmitting || !canSubmitChannel) return
    setChannelSubmitting(true)
    try {
      const r = await submitChannel(auth.token, h)
      setChannelHandle('')
      toast.success(r.status === 'approved' ? '该频道已在库中' : '已提交，待审核')
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setChannelSubmitting(false)
    }
  }

  /** 定级结果应用到精选推荐：写本地设置；登录且付费档时防抖上云（复用 account-sync 现有逻辑） */
  const applyLevel = async (lv: CefrLevel): Promise<void> => {
    const s = await api.settingsGet()
    await api.settingsSet({ curatedLevel: lv })
    schedulePrefsPush(lv, s.curatedTags ?? [])
    setLevelTestOpen(false)
    toast.success(`已应用到精选推荐：${lv}`)
  }

  return (
    <PageShell title="我的" desc="账号登录、会员权益与订阅管理">
      <div className="flex w-full max-w-[720px] flex-col gap-6">
        <Section title="账号" note="邮箱验证码登录，无需密码">
          {!auth ? (
            <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
              <Field label="邮箱">
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void sendAuthCode()
                  }}
                >
                  <Input
                    aria-label="邮箱"
                    type="email"
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.currentTarget.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="secondary"
                    className="min-w-[104px]"
                    disabled={codeSending || !authEmail.trim() || codeCooldown > 0}
                  >
                    {codeSending && <Spinner />}
                    {codeCooldown > 0 ? `重发（${codeCooldown}s）` : '发送验证码'}
                  </Button>
                </form>
              </Field>
              <Field label="验证码">
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void doLogin()
                  }}
                >
                  <Input
                    aria-label="验证码"
                    value={authCode}
                    onChange={(e) => setAuthCode(e.currentTarget.value)}
                    placeholder="邮件中的 6 位验证码"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                  />
                  <Button type="submit" size="sm" className="min-w-[104px]" disabled={loggingIn || !authCode.trim()}>
                    {loggingIn && <Spinner />}
                    登录
                  </Button>
                </form>
              </Field>
            </div>
          ) : (
            <div className="flex items-center gap-3 rounded-lg border border-line bg-panel px-4 py-3.5">
              <span
                aria-hidden
                className="flex size-10 shrink-0 items-center justify-center rounded-full text-[15px] font-semibold text-white"
                style={{ background: `hsl(${hueOf(auth.email)} 55% 45%)` }}
              >
                {auth.email.slice(0, 1).toUpperCase()}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[14px] font-medium text-fg">{auth.email}</span>
                <span className="text-xs text-fg-2">当前登录账号</span>
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="text-danger hover:bg-danger-soft hover:text-danger"
                onClick={() => void logout()}
              >
                <LogOut />
                登出
              </Button>
            </div>
          )}
        </Section>

        {auth && (
          <Section title="会员" note="卡密兑换会员时长">
            <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
              <div className="flex items-center gap-3 px-4 py-3.5">
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex items-center gap-2 text-[13px] text-fg">
                    当前权益
                    {entitlement ? (
                      <PlanBadge plan={entitlement.plan} />
                    ) : entFailed ? (
                      <span className="text-xs text-fg-3">获取失败</span>
                    ) : (
                      <Skeleton className="h-5 w-12 rounded-full" aria-label="正在获取权益" />
                    )}
                  </div>
                  <span className="text-xs text-fg-2">
                    到期时间：
                    {entitlement?.expiresAt ? new Date(entitlement.expiresAt).toLocaleString() : '—'}
                  </span>
                </div>
                <Button size="sm" variant="secondary" disabled={entRefreshing} onClick={() => void refreshEnt()}>
                  {entRefreshing ? <Spinner /> : <RefreshCw />}
                  刷新权益
                </Button>
              </div>
              <Field label="卡密兑换">
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void redeem()
                  }}
                >
                  <Input
                    aria-label="卡密"
                    value={cardCode}
                    onChange={(e) => setCardCode(e.currentTarget.value)}
                    placeholder="输入卡密，兑换会员时长"
                    spellCheck={false}
                  />
                  <Button type="submit" size="sm" className="min-w-[80px]" disabled={redeeming || !cardCode.trim()}>
                    {redeeming && <Spinner />}
                    兑换
                  </Button>
                </form>
              </Field>
            </div>
          </Section>
        )}

        {/* ⑩ 词汇量定级向导：24 词估出 CEFR 等级，应用到精选推荐 */}
        <Section title="英语水平" note="词汇量定级">
          <div className="flex items-center gap-3 rounded-lg border border-line bg-panel px-4 py-3.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-hover text-fg-2" aria-hidden>
              <GraduationCap className="size-4" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[13px] font-medium text-fg">英语水平测试</span>
              <span className="text-xs text-fg-2">24 个词估出你的 CEFR 等级，用于精选推荐</span>
            </div>
            <Button size="sm" variant="secondary" onClick={() => setLevelTestOpen(true)}>
              开始测试
            </Button>
          </div>
        </Section>

        {/* C1 自定义频道订阅（pro 起）：审核通过后随下次内容更新进入精选推荐 */}
        <Section title="自定义频道订阅" note="pro 及以上可用">
          <div className="flex flex-col gap-2.5 rounded-lg border border-line bg-panel px-4 py-3.5">
            <span className="text-xs text-fg-2">提交你想看的 YouTube 频道，审核通过后随下次内容更新进入精选推荐</span>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                void submitChannelHandle()
              }}
            >
              <Input
                aria-label="频道"
                value={channelHandle}
                onChange={(e) => setChannelHandle(e.currentTarget.value)}
                placeholder="@频道名 或频道链接"
                disabled={!canSubmitChannel}
                spellCheck={false}
              />
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                className="min-w-[80px]"
                disabled={channelSubmitting || !canSubmitChannel || !channelHandle.trim()}
              >
                {channelSubmitting ? <Spinner /> : <Send />}
                提交
              </Button>
            </form>
            {!canSubmitChannel && (
              <span className="text-xs text-fg-3">
                {auth ? 'pro 及以上可用，兑换卡密升级后即可提交' : 'pro 及以上可用，请先登录'}
              </span>
            )}
          </div>
        </Section>

        {/* 服务端公告（页面最下方）：空串不渲染，文案原样输出支持换行 */}
        {announce && (
          <div role="note" className="flex items-start gap-2.5 rounded-lg bg-brand-soft px-4 py-3 text-[13px] leading-relaxed text-fg">
            <Megaphone className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
            <span className="min-w-0 whitespace-pre-wrap">{announce}</span>
          </div>
        )}
      </div>
      {levelTestOpen && (
        <LevelTestModal onApply={(lv) => void applyLevel(lv)} onClose={() => setLevelTestOpen(false)} />
      )}
    </PageShell>
  )
}
