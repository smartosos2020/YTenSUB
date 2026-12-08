import React, { useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import Crown from 'lucide-react-native/icons/crown'
import GraduationCap from 'lucide-react-native/icons/graduation-cap'
import LogOut from 'lucide-react-native/icons/log-out'
import Megaphone from 'lucide-react-native/icons/megaphone'
import RefreshCw from 'lucide-react-native/icons/refresh-cw'
import {
  applyEntitlement,
  authCache,
  AuthSession,
  CuratedPrefs,
  Entitlement,
  fetchAnnounce,
  fetchEntitlement,
  getSession,
  isSessionGeneration,
  loadPrefsCache,
  login,
  Plan,
  pullPrefs,
  putPrefs,
  redeemCard,
  requestCode,
  savePrefsCache,
  sessionGeneration,
  signIn,
  signOut,
  submitChannel
} from '../lib/auth'
import { isPaidPlan, loadEntitlementCache, sessionPlan } from '../lib/entitlement'
import { ThemeMode, useTheme } from '../lib/theme'
import { LEVEL_COLORS } from '../../../src/shared/design-tokens'
import { hueOf } from '../../../src/shared/card-format'
import { estimateLevelFromAnswers, LevelAnswer, LEVEL_TEST_WORDS } from '../../../src/shared/level-test'
import { Btn } from '../components/Btn'
import { FullScreen } from '../components/FullScreen'

/** 档位显示名 */
const PLAN_LABEL: Record<Entitlement['plan'], string> = { free: '免费', pro: 'pro', pro_plus: 'pro+' }

/** pro+ 金色（会员专属色，不随强调色变化）：夜间亮金、白天深金保证对比度 */
const GOLD = { night: '#ffd60a', day: '#8a6d00', soft: 'rgba(255,214,10,0.18)' }

const THEME_MODES: { value: ThemeMode; label: string }[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'dark', label: '夜间' },
  { value: 'light', label: '白天' }
]

/** 到期时间本地化；null = 从未付费显示 — */
function fmtExpires(at: number | null): string {
  return at ? new Date(at).toLocaleString('zh-CN', { hour12: false }) : '—'
}

/** 卡片：标题（可带右侧小字）+ 内容；几何尺寸日夜一致，只换颜色 */
function Card({ title, side, children }: { title: string; side?: string; children: React.ReactNode }): React.JSX.Element {
  const { p } = useTheme()
  return (
    <View style={[styles.card, { backgroundColor: p.panel, borderColor: p.line }]}>
      <View style={styles.cardHead}>
        <Text style={[styles.cardTitle, { color: p.fg }]}>{title}</Text>
        {side ? <Text style={[styles.cardSide, { color: p.fg3 }]}>{side}</Text> : null}
      </View>
      {children}
    </View>
  )
}

/** 输入框：日夜同尺寸 */
function Field(props: React.ComponentProps<typeof TextInput>): React.JSX.Element {
  const { p } = useTheme()
  return (
    <TextInput
      placeholderTextColor={p.fg3}
      {...props}
      style={[
        styles.input,
        { backgroundColor: p.hover, borderColor: p.line, color: p.fg },
        props.editable === false && styles.inputDisabled,
        props.style
      ]}
    />
  )
}

/**
 * 我的：账号 → 会员 → 外观 → 水平测试 → 自定义频道订阅（pro 起）→ 公告 → 页底退出登录。
 * tab 切换重新挂载即重新读 authCache / 权益缓存，无需额外刷新动作。
 */
export default function MyScreen(): React.JSX.Element {
  const { p, dark, mode, setMode } = useTheme()
  const [session, setSession] = useState<AuthSession | null>(authCache.session)
  const [entitlement, setEntitlement] = useState<Entitlement | null>(authCache.entitlement)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [cardCode, setCardCode] = useState('')
  const [countdown, setCountdown] = useState(0)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  // 当前生效档位（含离线宽限）：挂载时从本地缓存算；登录/兑换/刷新后同步更新
  const [plan, setPlan] = useState<Plan>('free')
  // 自定义频道订阅（独立 busy/msg，与账号卡互不影响）
  const [channel, setChannel] = useState('')
  const [channelBusy, setChannelBusy] = useState(false)
  const [channelMsg, setChannelMsg] = useState<{ text: string; ok: boolean } | null>(null)
  // 服务端公告（空串 = 不显示）
  const [announce, setAnnounce] = useState('')
  // 词汇量定级向导（⑩）
  const [testOpen, setTestOpen] = useState(false)
  const [testIdx, setTestIdx] = useState(0)
  const [answers, setAnswers] = useState<LevelAnswer[]>([])

  // 挂载时按本地缓存+宽限期定档位（付费档必须有登录会话）；顺带补齐启动预热尚未完成时的会话
  React.useEffect(() => {
    let alive = true
    void (async () => {
      const s = await getSession()
      const c = await loadEntitlementCache()
      if (!alive) return
      setSession(s)
      if (s && authCache.entitlement) setEntitlement(authCache.entitlement)
      setPlan(sessionPlan(s !== null, c, Date.now()))
    })()
    return () => {
      alive = false
    }
  }, [])

  // 挂载时拉服务端公告；失败静默（当作没有公告）
  React.useEffect(() => {
    fetchAnnounce()
      .then((r) => setAnnounce(r.text))
      .catch(() => {})
  }, [])

  /** 自定义频道订阅可用：已登录且 pro 及以上 */
  const canSubmitChannel = session !== null && isPaidPlan(plan)

  // 发送验证码后的 60s 倒计时
  React.useEffect(() => {
    if (countdown <= 0) return
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [countdown])

  /** 统一包一层异步执行：busy 开关 + 错误直接展示 Error.message */
  const run = async (fn: () => Promise<void>): Promise<void> => {
    const gen = sessionGeneration()
    setBusy(true)
    setMsg(null)
    try {
      await fn()
    } catch (e) {
      // 期间已登出：迟到的错误不再显示
      if (isSessionGeneration(gen)) setMsg({ text: e instanceof Error ? e.message : String(e), ok: false })
    } finally {
      setBusy(false)
    }
  }

  const onSendCode = (): void => {
    const addr = email.trim()
    if (!addr.includes('@')) {
      setMsg({ text: '请输入正确的邮箱地址', ok: false })
      return
    }
    void run(async () => {
      const r = await requestCode(addr)
      setCountdown(60)
      // DEV_MODE 服务端会直接返回 devCode，本地联调免查邮箱
      setMsg({ text: r.devCode ? `DEV 验证码：${r.devCode}` : '验证码已发送，请查收邮件', ok: true })
    })
  }

  const onLogin = (): void => {
    const addr = email.trim()
    if (!code.trim()) {
      setMsg({ text: '请输入验证码', ok: false })
      return
    }
    void run(async () => {
      const r = await login(addr, code.trim())
      const s = { email: addr, token: r.token }
      const gen = await signIn(s, r.entitlement)
      if (!isSessionGeneration(gen)) return
      setSession(s)
      setEntitlement(r.entitlement)
      setPlan(r.entitlement.plan)
      setCode('')
      // 登录成功后拉服务器偏好覆盖本地（服务器为准，MVP 简化策略）
      void pullPrefs(s.token, gen)
    })
  }

  const onRefresh = (): void => {
    if (!session) return
    const gen = sessionGeneration()
    void run(async () => {
      const r = await fetchEntitlement(session.token)
      // 请求期间已登出/换号：丢弃迟到的响应
      if (!(await applyEntitlement(gen, r.entitlement))) return
      setEntitlement(r.entitlement)
      setPlan(r.entitlement.plan)
      setMsg({ text: '权益已刷新', ok: true })
    })
  }

  const onRedeem = (): void => {
    if (!session) return
    if (!cardCode.trim()) {
      setMsg({ text: '请输入卡密', ok: false })
      return
    }
    const gen = sessionGeneration()
    void run(async () => {
      const r = await redeemCard(session.token, cardCode.trim())
      if (!(await applyEntitlement(gen, r.entitlement))) return
      setEntitlement(r.entitlement)
      setPlan(r.entitlement.plan)
      setCardCode('')
      setMsg({ text: '兑换成功', ok: true })
    })
  }

  /** C1：提交自定义频道（pro 起；pending=待审核，approved=已在库中） */
  const onSubmitChannel = (): void => {
    if (!session || !canSubmitChannel) return
    const h = channel.trim()
    if (!h) {
      setChannelMsg({ text: '请输入频道名或链接', ok: false })
      return
    }
    setChannelBusy(true)
    setChannelMsg(null)
    void (async () => {
      try {
        const r = await submitChannel(session.token, h)
        setChannel('')
        setChannelMsg({ text: r.status === 'approved' ? '该频道已在库中' : '已提交，待审核', ok: true })
      } catch (e) {
        setChannelMsg({ text: e instanceof Error ? e.message : String(e), ok: false })
      } finally {
        setChannelBusy(false)
      }
    })()
  }

  /* ---- ⑩ 词汇量定级向导 ---- */
  const TEST_TOTAL = LEVEL_TEST_WORDS.length
  const testFinished = testIdx >= TEST_TOTAL
  // 答完 24 词即估级（不满一半返回 null，正常流程不会发生）
  const testResult = useMemo(
    () => (testFinished ? estimateLevelFromAnswers(answers) : null),
    [testFinished, answers]
  )

  /** 开始/重新测：重置答题进度并打开向导 */
  const startTest = (): void => {
    setTestIdx(0)
    setAnswers([])
    setTestOpen(true)
  }

  const answer = (known: boolean): void => {
    const w = LEVEL_TEST_WORDS[testIdx]
    if (!w) return
    setAnswers((a) => [...a, { w: w.w, known }])
    setTestIdx((i) => i + 1)
  }

  /** 应用到精选推荐：写本地偏好缓存（保留已选标签）；已登录且付费档时 putPrefs 上云，失败静默 */
  const onApplyLevel = (): void => {
    if (!testResult) return
    const r = testResult
    const gen = sessionGeneration()
    void (async () => {
      const prev = await loadPrefsCache()
      const prefs: CuratedPrefs = { curatedLevel: r, curatedTags: prev?.curatedTags ?? [], updatedAt: Date.now() }
      await savePrefsCache(prefs)
      if (session && isPaidPlan(plan) && isSessionGeneration(gen)) {
        try {
          await putPrefs(session.token, prefs)
        } catch {
          /* 上云失败静默，本地已存 */
        }
      }
      setTestOpen(false)
      setMsg({ text: `已应用：精选推荐按 ${r} 难度优先`, ok: true })
    })()
  }

  const onLogout = (): void => {
    // 切会话代号（进行中的刷新/兑换响应作废）→ 尽力吊销服务端会话（不阻塞）→ 清本地会话/权益/偏好缓存
    void signOut()
    setBusy(false)
    setSession(null)
    setEntitlement(null)
    setPlan('free')
    setEmail('')
    setCode('')
    setChannel('')
    setChannelMsg(null)
    setMsg(null)
  }

  /** 卡内反馈行：成功绿、失败红 */
  const feedback = (m: { text: string; ok: boolean } | null): React.JSX.Element | null =>
    m ? <Text style={[styles.msg, { color: m.ok ? p.ok : p.danger }]}>{m.text}</Text> : null

  return (
    <View style={styles.root}>
      <Text style={[styles.title, { color: p.fg }]}>我的</Text>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {/* 账号：未登录为登录表单，已登录为头像 + 邮箱 */}
        <Card title="账号">
          {session ? (
            <View style={styles.acctRow}>
              <View style={[styles.avatar, { backgroundColor: `hsl(${hueOf(session.email)}, 55%, 45%)` }]}>
                <Text style={styles.avatarText}>{session.email.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={styles.flex}>
                <Text style={[styles.label, { color: p.fg2 }]}>当前账号</Text>
                <Text style={[styles.email, { color: p.fg }]} numberOfLines={1}>
                  {session.email}
                </Text>
              </View>
            </View>
          ) : (
            <>
              <Text style={[styles.hint, { color: p.fg2 }]}>邮箱验证码登录，无需注册</Text>
              <Field
                value={email}
                onChangeText={setEmail}
                placeholder="邮箱"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
              />
              <Btn
                variant="primary"
                label={countdown > 0 ? `重新发送（${countdown}s）` : '发送验证码'}
                disabled={busy || countdown > 0}
                onPress={onSendCode}
                style={styles.gapTop}
              />
              <Field
                value={code}
                onChangeText={setCode}
                placeholder="验证码"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="number-pad"
              />
              <Btn variant="primary" label="登录" disabled={busy} onPress={onLogin} style={styles.gapTop} />
              {feedback(msg)}
            </>
          )}
        </Card>

        {/* 会员：档位、到期、刷新、卡密兑换（账号操作的反馈行在这里） */}
        {session ? (
          <Card title="会员">
            <View style={styles.planRow}>
              <View style={styles.flex}>
                <View style={styles.planLine}>
                  <Text style={[styles.label, { color: p.fg2 }]}>当前权益</Text>
                  {entitlement ? (
                    <View
                      style={[
                        styles.badge,
                        {
                          backgroundColor:
                            entitlement.plan === 'pro_plus' ? GOLD.soft : entitlement.plan === 'pro' ? p.accentSoft : p.hover2
                        }
                      ]}
                    >
                      {entitlement.plan === 'pro_plus' ? (
                        <Crown size={11} color={dark ? GOLD.night : GOLD.day} strokeWidth={2.4} />
                      ) : null}
                      <Text
                        style={[
                          styles.badgeText,
                          {
                            color:
                              entitlement.plan === 'pro_plus'
                                ? dark
                                  ? GOLD.night
                                  : GOLD.day
                                : entitlement.plan === 'pro'
                                  ? p.accentText
                                  : p.fg2
                          }
                        ]}
                      >
                        {PLAN_LABEL[entitlement.plan]}
                      </Text>
                    </View>
                  ) : (
                    // 还没拿到权益（启动预热未完成或离线）：占位，点右侧刷新获取
                    <Text style={[styles.label, { color: p.fg3 }]}>—</Text>
                  )}
                </View>
                <Text style={[styles.label, styles.gapTopSm, { color: p.fg2 }]}>会员到期时间</Text>
                <Text style={[styles.expires, { color: p.fg }]}>{entitlement ? fmtExpires(entitlement.expiresAt) : '—'}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="刷新权益"
                disabled={busy}
                onPress={onRefresh}
                hitSlop={6}
                style={({ pressed }) => [
                  styles.iconBtn,
                  { backgroundColor: pressed ? p.hover2 : p.hover, opacity: busy ? 0.4 : 1 }
                ]}
              >
                <RefreshCw size={16} color={p.fg} />
              </Pressable>
            </View>
            <View style={styles.inlineRow}>
              <Field
                value={cardCode}
                onChangeText={setCardCode}
                placeholder="请输入卡密兑换码"
                autoCapitalize="characters"
                autoCorrect={false}
                style={styles.inputInline}
              />
              <Btn variant="primary" label="兑换" disabled={busy} onPress={onRedeem} />
            </View>
            {feedback(msg)}
          </Card>
        ) : null}

        {/* 外观：跟随系统 / 夜间 / 白天（选中填强调色） */}
        <Card title="外观">
          <View style={[styles.track, { backgroundColor: p.hover }]} accessibilityRole="radiogroup">
            {THEME_MODES.map((o) => {
              const active = mode === o.value
              return (
                <Pressable
                  key={o.value}
                  onPress={() => setMode(o.value)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  style={[styles.seg, active && { backgroundColor: p.accent }]}
                >
                  <Text style={[styles.segText, { color: active ? '#FFFFFF' : p.fg2 }, active && styles.segTextOn]}>
                    {o.label}
                  </Text>
                </Pressable>
              )
            })}
          </View>
        </Card>

        {/* ⑩ 词汇量定级向导 */}
        <Card title="水平测试">
          <View style={styles.testRow}>
            <View style={[styles.testIcon, { backgroundColor: p.hover }]}>
              <GraduationCap size={18} color={p.fg2} />
            </View>
            <View style={styles.flex}>
              <Text style={[styles.rowTitle, { color: p.fg }]}>测一测你的英语水平</Text>
              <Text style={[styles.hint, { color: p.fg2 }]}>24 个词快速估计 CEFR 等级，结果可一键应用到精选推荐难度</Text>
            </View>
            <Btn variant="secondary" small label="开始测试" onPress={startTest} />
          </View>
        </Card>

        {/* C1 自定义频道订阅（pro 起；审核通过后随下次内容更新进精选） */}
        <Card title="自定义频道订阅" side="次日更新精选推荐">
          <Text style={[styles.hint, { color: p.fg2 }]}>提交你想看的 YouTube 频道，审核通过后随下次内容更新进入精选推荐</Text>
          <View style={styles.inlineRow}>
            <Field
              value={channel}
              onChangeText={setChannel}
              placeholder="@频道名 或频道链接"
              autoCapitalize="none"
              autoCorrect={false}
              editable={canSubmitChannel && !channelBusy}
              style={styles.inputInline}
            />
            <Btn
              variant="primary"
              label="提交"
              disabled={!canSubmitChannel}
              busy={channelBusy}
              onPress={onSubmitChannel}
            />
          </View>
          {canSubmitChannel ? null : <Text style={[styles.hint, { color: p.fg3 }]}>pro 及以上可用</Text>}
          {feedback(channelMsg)}
        </Card>

        {/* 服务端公告：空串不渲染，文案原样输出 */}
        {announce ? (
          <View style={[styles.announce, { backgroundColor: p.accentSoft }]}>
            <Megaphone size={16} color={p.accentText} />
            <Text style={[styles.announceText, { color: p.fg }]}>{announce}</Text>
          </View>
        ) : null}

        {/* 退出登录：页底全宽红字按钮 */}
        {session ? (
          <Pressable
            accessibilityRole="button"
            onPress={onLogout}
            style={({ pressed }) => [styles.logout, { borderColor: p.line2, backgroundColor: pressed ? p.dangerSoft : 'transparent' }]}
          >
            <LogOut size={16} color={p.danger} />
            <Text style={[styles.logoutText, { color: p.danger }]}>退出当前登录</Text>
          </Pressable>
        ) : null}
      </ScrollView>

      {/* 定级向导（全屏子页）：一次一词大号居中，不认识/认识；答完出结果可应用到精选推荐 */}
      <FullScreen visible={testOpen} onClose={() => setTestOpen(false)} title="英语水平测试">
        <View style={styles.testWrap}>
          <View style={styles.progressHead}>
            <Text style={[styles.label, { color: p.fg2 }]}>{testFinished ? '测试完成' : '这个词你认识吗？'}</Text>
            <Text style={[styles.label, styles.tabular, { color: p.fg2 }]}>
              {Math.min(testIdx + 1, TEST_TOTAL)}/{TEST_TOTAL}
            </Text>
          </View>
          <View style={[styles.progressTrack, { backgroundColor: p.hover2 }]}>
            <View
              style={[styles.progressFill, { backgroundColor: p.accent, width: `${(Math.min(testIdx, TEST_TOTAL) / TEST_TOTAL) * 100}%` }]}
            />
          </View>
          <View style={styles.testCenter}>
            {testFinished ? (
              <>
                {testResult ? (
                  <Text style={[styles.testResult, { color: p.fg }]}>
                    你的水平约为 <Text style={{ color: LEVEL_COLORS[testResult] }}>{testResult}</Text>
                  </Text>
                ) : (
                  <Text style={[styles.testResult, { color: p.fg }]}>答题不足，无法估计</Text>
                )}
                <Text style={[styles.hint, styles.center, { color: p.fg2 }]}>等级用于精选推荐的难度贴合，之后可随时重测</Text>
              </>
            ) : (
              <Text style={[styles.testWord, { color: p.fg }]}>{LEVEL_TEST_WORDS[testIdx].w}</Text>
            )}
          </View>
          {testFinished ? (
            <View style={styles.testActions}>
              <Btn variant="primary" label="应用到精选推荐" disabled={!testResult} onPress={onApplyLevel} />
              <Btn variant="secondary" label="重新测" onPress={startTest} />
            </View>
          ) : (
            <View style={styles.testBtnRow}>
              <Btn variant="secondary" label="不认识" onPress={() => answer(false)} style={styles.flex} />
              <Btn variant="primary" label="认识" onPress={() => answer(true)} style={styles.flex} />
            </View>
          )}
        </View>
      </FullScreen>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  title: { fontSize: 30, fontWeight: '700', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4 },
  body: { paddingHorizontal: 16, paddingBottom: 24, gap: 12, paddingTop: 8 },
  card: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle: { fontSize: 15, fontWeight: '600' },
  cardSide: { fontSize: 11 },
  hint: { fontSize: 12, lineHeight: 17, marginTop: 6 },
  label: { fontSize: 12 },
  rowTitle: { fontSize: 14, fontWeight: '600' },
  gapTop: { marginTop: 10 },
  gapTopSm: { marginTop: 10 },
  center: { textAlign: 'center' },
  tabular: { fontVariant: ['tabular-nums'] },
  acctRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  email: { fontSize: 16, fontWeight: '600', marginTop: 2 },
  planRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 },
  planLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 20,
    paddingHorizontal: 8,
    borderRadius: 999
  },
  badgeText: { fontSize: 11, fontWeight: '700' },
  expires: { fontSize: 14, marginTop: 2, fontVariant: ['tabular-nums'] },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    marginTop: 10
  },
  inputInline: { flex: 1, marginTop: 0 },
  inputDisabled: { opacity: 0.5 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  msg: { fontSize: 13, marginTop: 10 },
  track: { flexDirection: 'row', marginTop: 12, padding: 3, borderRadius: 999 },
  seg: { flex: 1, height: 32, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  segText: { fontSize: 13 },
  segTextOn: { fontWeight: '600' },
  testRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 },
  testIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  announce: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12 },
  announceText: { flex: 1, fontSize: 13, lineHeight: 19 },
  logout: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 12
  },
  logoutText: { fontSize: 14, fontWeight: '600' },
  testWrap: { flex: 1, paddingHorizontal: 20, paddingBottom: 20 },
  progressHead: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  progressTrack: { height: 6, borderRadius: 3, marginTop: 8, overflow: 'hidden' },
  progressFill: { height: 6, borderRadius: 3 },
  testCenter: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 8 },
  testWord: { fontSize: 36, fontWeight: '700', textAlign: 'center' },
  testResult: { fontSize: 22, fontWeight: '600', textAlign: 'center' },
  testActions: { gap: 10 },
  testBtnRow: { flexDirection: 'row', gap: 12 }
})
