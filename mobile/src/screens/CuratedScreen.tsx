import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, FlatList, Pressable, RefreshControl, ScrollView, StyleProp, StyleSheet, Text, TextStyle, View, ViewStyle } from 'react-native'
import Ban from 'lucide-react-native/icons/ban'
import Check from 'lucide-react-native/icons/check'
import EyeOff from 'lucide-react-native/icons/eye-off'
import { CuratedVideo, loadCurated, rankCurated, refreshCurated } from '../lib/curated'
import { capcachePut } from '../lib/capcache'
import { favList } from '../lib/storage'
import { useTheme } from '../lib/theme'
import { relativeDate } from '../../../src/shared/card-format'
import {
  applyEntitlement,
  fetchEntitlement,
  fetchFilterSensitive,
  fetchProCues,
  getSession,
  isSessionGeneration,
  loadPrefsCache,
  Plan,
  putPrefs,
  savePrefsCache,
  sessionGeneration
} from '../lib/auth'
import { FREE_DAILY_QUOTA, isPaidPlan, loadEntitlementCache, sessionPlan } from '../lib/entitlement'
import { createPrefsUploader, PrefsUploader } from '../lib/prefs-sync'
import PaywallSheet from '../components/PaywallSheet'
import { ActionSheet } from '../components/ActionSheet'
import { InitialAvatar, VideoCard } from '../components/VideoCard'
import { filterSensitiveVideos, visibleChannels } from '../lib/sensitive'
import {
  CuratedFeedback,
  emptyFeedback,
  loadFeedback,
  markNotInterestedChannel,
  markNotInterestedVideo,
  markWatched,
  saveFeedback
} from '../lib/curated-feedback'

const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']
const PAGE_SIZE = 20

function fmtDuration(s: number): string {
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}h${m}m` : `${m}m`
}

interface Props {
  /** 是否正在显示，用于切回精选时刷新权益等轻量状态 */
  isActive: boolean
  /** 点卡片去浏览页播放该视频 */
  onOpenVideo: (videoId: string) => void
  /** 付费墙主按钮：切到「我的」tab */
  onGoMy: () => void
}

/** 精选页：按水平/标签/创作者筛选远端内容库，点开去浏览页播放；免费档每天前 3 部，第 4 部起锁定出付费墙 */
export default function CuratedScreen({ isActive, onOpenVideo, onGoMy }: Props): React.JSX.Element {
  const { p } = useTheme()
  const [videos, setVideos] = useState<CuratedVideo[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [level, setLevel] = useState<string | null>(null)
  const [tags, setTags] = useState<string[]>([])
  const [creator, setCreator] = useState<string | null>(null)
  // 向下滚动自动加载：先显示一批，到底再加一批
  const [shown, setShown] = useState(PAGE_SIZE)
  // 长按卡片的操作面板目标
  const [menuFor, setMenuFor] = useState<CuratedVideo | null>(null)
  // 已收藏视频 id：排序时沉底（进入精选页时刷新）
  const [seenIds, setSeenIds] = useState<Set<string>>(new Set())
  // 当前档位：默认 free（fail closed），进入精选页时在线求证后按缓存+宽限期重定
  const [plan, setPlan] = useState<Plan>('free')
  const [paywallOpen, setPaywallOpen] = useState(false)
  // 敏感过滤开关：用户级（权益字段，服务端解析：用户覆盖 > 全局）> 全局公共开关；默认开
  const [filterOn, setFilterOn] = useState(true)
  // 推荐反馈（⑨）：不感兴趣隐藏/频道沉底/已看完沉底；挂载时读本地，操作即写
  const [feedback, setFeedback] = useState<CuratedFeedback>(emptyFeedback())
  // 偏好上传：只在用户真实修改筛选时触发（载入缓存不上传，保留缓存里的 updatedAt）
  const uploaderRef = useRef<PrefsUploader | null>(null)
  if (!uploaderRef.current) {
    uploaderRef.current = createPrefsUploader({
      saveLocal: savePrefsCache,
      upload: async (prefs) => {
        const gen = sessionGeneration()
        const s = await getSession()
        if (!s || !isSessionGeneration(gen)) return
        if (!isPaidPlan(sessionPlan(true, await loadEntitlementCache(), Date.now()))) return
        await putPrefs(s.token, prefs)
      }
    })
  }
  useEffect(() => () => uploaderRef.current?.dispose(), [])
  const paid = isPaidPlan(plan)

  useEffect(() => {
    let active = true
    void loadCurated((cached) => {
      if (active) setVideos(cached)
    }).then((loaded) => {
      if (active) setVideos(loaded)
    })
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    if (!isActive) return
    let active = true
    void favList()
      .then((list) => {
        if (active) setSeenIds(new Set(list.map((f) => f.videoId)))
      })
      .catch(() => {
        /* 收藏读取失败只影响排序沉底，不打断精选页 */
      })
    return () => {
      active = false
    }
  }, [isActive])
  // 读推荐反馈（本地持久化，不上云）
  useEffect(() => {
    void loadFeedback().then(setFeedback)
  }, [])
  useEffect(() => setShown(PAGE_SIZE), [level, tags, creator])

  const refreshList = async (): Promise<void> => {
    if (refreshing) return
    setRefreshing(true)
    try {
      const result = await refreshCurated((cached) => setVideos(cached))
      setVideos(result.videos)
      if (!result.updated) {
        Alert.alert('刷新失败', '网络暂不可用，已保留本地精选内容。')
      }
    } catch {
      Alert.alert('刷新失败', '已保留当前精选内容，请检查网络后重试。')
    } finally {
      setRefreshing(false)
    }
  }

  // 进入精选页：有会话先在线拉权益（成功写缓存），再按缓存+宽限期定档位（D5）；失败静默走缓存
  // 敏感过滤开关三级解析（复用本次 fetchEntitlement，不多发请求）：
  // 本地权益缓存的用户级字段（离线宽限期内直接用）→ 在线求证覆盖 → 未登录/失败回退全局公共开关 → 都失败按开
  useEffect(() => {
    if (!isActive) return
    let alive = true
    void (async () => {
      const gen = sessionGeneration()
      const s = await getSession()
      const cached = await loadEntitlementCache()
      /** 回退全局公共开关；再失败按开（fail closed，合规优先） */
      const fallbackGlobal = async (): Promise<void> => {
        try {
          const r = await fetchFilterSensitive()
          setFilterOn(r.on)
        } catch {
          setFilterOn(true)
        }
      }
      if (s) {
        // 旧缓存可能没有 filterSensitive 字段，有才先用
        if (cached?.filterSensitive !== undefined) setFilterOn(cached.filterSensitive)
        try {
          const r = await fetchEntitlement(s.token)
          // 期间登出/换号：丢弃迟到的响应，不写回权益缓存
          if (await applyEntitlement(gen, r.entitlement)) {
            // 服务端已解析（用户级覆盖 > 全局开关）；字段缺省按 true
            setFilterOn(r.entitlement.filterSensitive ?? true)
          }
        } catch {
          // 在线求证失败且缓存无用户级字段：回退全局公共开关
          if (cached?.filterSensitive === undefined) await fallbackGlobal()
        }
      } else {
        // 未登录：直接走全局公共开关
        await fallbackGlobal()
      }
      // 付费档必须有当前会话（登出后宽限期内的旧缓存不再生效）
      const current = await getSession()
      const next = sessionPlan(current !== null, await loadEntitlementCache(), Date.now())
      if (alive) setPlan(next)
    })()
    return () => {
      alive = false
    }
  }, [isActive])

  // 进入精选页时读本地偏好缓存应用到筛选（服务器偏好已在登录/启动预热时写入本地，服务器为准）。
  // 只改界面状态，不触发上传。
  useEffect(() => {
    if (!isActive) return
    let alive = true
    void loadPrefsCache().then((p) => {
      if (alive && p) {
        setLevel(p.curatedLevel)
        setTags(p.curatedTags)
      }
    })
    return () => {
      alive = false
    }
  }, [isActive])

  /** 用户修改筛选：立即写本地缓存，付费档防抖 1s 上传（失败静默） */
  const changeLevel = (next: string | null): void => {
    setLevel(next)
    uploaderRef.current?.userChanged(next, tags)
  }
  const toggleTag = (t: string): void => {
    const next = tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t]
    setTags(next)
    uploaderRef.current?.userChanged(level, next)
  }

  const filtered = useMemo(
    () =>
      videos.filter((v) => {
        if (creator && v.channel !== creator) return false
        if (level && v.level !== level) return false
        if (tags.length > 0 && !tags.some((t) => v.tags.includes(t))) return false
        return true
      }),
    [videos, creator, level, tags]
  )
  // 敏感话题过滤在 rankCurated 之前套：免费档"前 3 部"的锁定序号按过滤后的列表算
  const visible = useMemo(() => filterSensitiveVideos(filtered, filterOn), [filtered, filterOn])
  const ranked = useMemo(
    () => rankCurated(visible, { level, tags }, seenIds, new Date().toISOString().slice(0, 10), feedback),
    [visible, level, tags, seenIds, feedback]
  )
  const items = useMemo(() => ranked.slice(0, shown), [ranked, shown])
  const watched = useMemo(() => new Set(feedback.watchedVideos), [feedback])

  // 视频全被敏感过滤的创作者不列出（否则点进去永远是空页）
  const creators = useMemo(() => visibleChannels(videos, filterOn), [videos, filterOn])
  // 选中的频道从列表消失（过滤开关变化 / 刷新后下架）时回到"全部频道"
  useEffect(() => {
    if (creator && !creators.includes(creator)) setCreator(null)
  }, [creators, creator])
  const allTags = useMemo(() => [...new Set(videos.flatMap((v) => v.tags))], [videos])

  /** 优先使用本地字幕；pro+ 从 Worker 鉴权下载，其余情况走 YouTube 抓取。 */
  const openVideo = async (v: CuratedVideo): Promise<void> => {
    let cues = v.cues
    const session = await getSession()
    if ((!cues || cues.length === 0) && session && plan === 'pro_plus') {
      try {
        const proCues = await fetchProCues(session.token, v.videoId)
        if (proCues.length > 0) cues = proCues
      } catch {
        /* 在线字幕抓取由播放器继续处理。 */
      }
    }
    if (cues && cues.length > 0) {
      void capcachePut(v.videoId, { title: v.title, en: cues, zh: null }).catch(() => {})
    }
    onOpenVideo(v.videoId)
  }

  /** 应用一条反馈：函数式更新 state 重排 + 写本地存储 */
  const applyFeedback = (fn: (fb: CuratedFeedback) => CuratedFeedback): void => {
    setFeedback((cur) => {
      const next = fn(cur)
      void saveFeedback(next)
      return next
    })
  }

  /** 长按卡片的反馈面板：不感兴趣隐藏 / 频道沉底 / 已看完沉底 */
  const feedbackItems = menuFor
    ? [
        {
          key: 'video',
          label: '不感兴趣这个视频',
          icon: EyeOff,
          onPress: () => applyFeedback((fb) => markNotInterestedVideo(fb, menuFor.videoId))
        },
        {
          key: 'channel',
          label: '不再推荐此频道',
          icon: Ban,
          onPress: () => applyFeedback((fb) => markNotInterestedChannel(fb, menuFor.channelId))
        },
        { key: 'watched', label: '标记已看完', icon: Check, onPress: () => applyFeedback((fb) => markWatched(fb, menuFor.videoId)) }
      ]
    : []

  const chip = (on: boolean, filled: boolean): StyleProp<ViewStyle> => [
    styles.chip,
    { backgroundColor: on ? (filled ? p.accent : p.accentSoft) : p.hover }
  ]
  const chipText = (on: boolean, filled: boolean): StyleProp<TextStyle> => [
    styles.chipText,
    { color: on ? (filled ? '#FFFFFF' : p.accent) : p.fg2 },
    on && styles.chipTextOn
  ]

  const header = (
    <View style={styles.filters}>
      {/* 难度 */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        <Pressable style={chip(level === null, false)} onPress={() => changeLevel(null)}>
          <Text style={chipText(level === null, false)}>全部</Text>
        </Pressable>
        {LEVELS.map((l) => (
          <Pressable key={l} style={chip(level === l, false)} onPress={() => changeLevel(l)}>
            <Text style={chipText(level === l, false)}>{l}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {/* 主题（多选，选中填强调色） */}
      {allTags.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {allTags.map((t) => (
            <Pressable key={t} style={chip(tags.includes(t), true)} onPress={() => toggleTag(t)}>
              <Text style={chipText(tags.includes(t), true)}>{t}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {/* 创作者头像横排，"全部"在前 */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        <Pressable style={chip(creator === null, false)} onPress={() => setCreator(null)}>
          <Text style={chipText(creator === null, false)}>全部频道</Text>
        </Pressable>
        {creators.map((c) => (
          <Pressable key={c} style={[chip(creator === c, false), styles.creatorChip]} onPress={() => setCreator(c)}>
            <InitialAvatar name={c} size={22} />
            <Text style={chipText(creator === c, false)} numberOfLines={1}>
              {c.length > 14 ? c.slice(0, 13) + '…' : c}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  )

  return (
    <View style={styles.container}>
      <View style={styles.titleRow}>
        <Text style={[styles.title, { color: p.fg }]}>精选</Text>
        {!paid ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setPaywallOpen(true)}
            style={[styles.freePill, { backgroundColor: p.accentSoft }]}
          >
            <Text style={[styles.freeText, { color: p.accent }]}>免费 · 每日 {FREE_DAILY_QUOTA} 部</Text>
          </Pressable>
        ) : null}
      </View>

      <FlatList
        style={styles.flex}
        data={items.length % 2 ? [...items, null] : items}
        keyExtractor={(v) => v?.videoId ?? 'spacer'}
        numColumns={2}
        columnWrapperStyle={styles.row}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={header}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refreshList()}
            colors={[p.accent]}
            tintColor={p.accent}
            progressBackgroundColor={p.elev}
          />
        }
        onEndReached={() => {
          if (shown < ranked.length) setShown((n) => n + PAGE_SIZE)
        }}
        onEndReachedThreshold={0.6}
        ListEmptyComponent={
          <Text style={[styles.empty, { color: p.fg2 }]}>
            {videos.length === 0 ? '内容库加载中或为空（下拉刷新试试）' : '没有匹配的精选，放宽筛选试试'}
          </Text>
        }
        renderItem={({ item, index }) => {
          // 奇数个时补一个空格位，最后一张卡不被拉成整行宽
          if (!item) return <View style={styles.cell} />
          // 免费档锁定判定：按 rankCurated 排序后的全局序号，前 FREE_DAILY_QUOTA 部正常，第 4 部起锁定
          const locked = !paid && index >= FREE_DAILY_QUOTA
          return (
            <View style={styles.cell}>
              <VideoCard
                thumbnail={item.thumbnail}
                title={item.title}
                channel={item.channel}
                level={item.level}
                duration={item.duration ? fmtDuration(item.duration) : null}
                meta={relativeDate(item.publishedAt)}
                watched={watched.has(item.videoId)}
                locked={locked}
                onPress={() => (locked ? setPaywallOpen(true) : void openVideo(item))}
                onLongPress={() => (locked ? setPaywallOpen(true) : setMenuFor(item))}
              />
            </View>
          )
        }}
        ListFooterComponent={
          items.length > 0 && shown >= ranked.length ? (
            <Text style={[styles.footer, { color: p.fg3 }]}>没有更多了</Text>
          ) : null
        }
      />
      <ActionSheet
        open={menuFor !== null}
        onClose={() => setMenuFor(null)}
        title={menuFor ? menuFor.title || menuFor.videoId : undefined}
        subtitle={menuFor?.channel}
        items={feedbackItems}
      />
      <PaywallSheet
        visible={paywallOpen}
        onClose={() => setPaywallOpen(false)}
        onGoMy={() => {
          setPaywallOpen(false)
          onGoMy()
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10 },
  title: { fontSize: 30, fontWeight: '700' },
  freePill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  freeText: { fontSize: 12, fontWeight: '600' },
  filters: { gap: 8, paddingBottom: 12 },
  chipRow: { paddingHorizontal: 16, gap: 6, alignItems: 'center' },
  chip: { height: 30, borderRadius: 15, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  creatorChip: { flexDirection: 'row', gap: 6, paddingLeft: 4 },
  chipText: { fontSize: 13 },
  chipTextOn: { fontWeight: '600' },
  listContent: { paddingBottom: 24, flexGrow: 1 },
  row: { paddingHorizontal: 16, gap: 10 },
  cell: { flex: 1, marginBottom: 10 },
  empty: { textAlign: 'center', marginTop: 40, fontSize: 13 },
  footer: { textAlign: 'center', fontSize: 12, paddingVertical: 12 }
})
