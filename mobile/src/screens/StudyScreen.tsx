import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Svg, { Circle } from 'react-native-svg'
import ArrowLeftRight from 'lucide-react-native/icons/arrow-left-right'
import { countDue, estimateMinutes, todayProgress } from '../../../src/shared/review'
import { ShadowingScript, shadowingList, storageErrorMessage, VocabItem } from '../lib/storage'
import { todayReviewed } from '../lib/review-stats'
import { registerSheet } from '../lib/sheets'
import type { LookupSession } from '../lib/lookup'
import { useTheme } from '../lib/theme'
import { Btn } from '../components/Btn'
import { FullScreen } from '../components/FullScreen'
import { LookupSheet, LookupSheetHandle } from '../components/LookupSheet'
import SyncSheet from '../components/SyncSheet'
import VocabScreen from './VocabScreen'
import ReviewScreen from './ReviewScreen'
import ShadowingPlayer, { ScriptList } from './ShadowingScreen'

type Segment = 'vocab' | 'shadowing'

interface Props {
  vocab: VocabItem[]
  onVocabChanged: () => void
  /** 跳到视频的这一句（切到观看标签） */
  onOpenVideo: (videoId: string, startSec?: number) => void
}

const RING = 64
const STROKE = 6

/** 今日进度环 */
function ProgressRing({ value }: { value: number }): React.JSX.Element {
  const { p } = useTheme()
  const r = (RING - STROKE) / 2
  const c = 2 * Math.PI * r
  return (
    <View style={styles.ring}>
      <Svg width={RING} height={RING}>
        <Circle cx={RING / 2} cy={RING / 2} r={r} stroke={p.hover2} strokeWidth={STROKE} fill="none" />
        <Circle
          cx={RING / 2}
          cy={RING / 2}
          r={r}
          stroke={p.accent}
          strokeWidth={STROKE}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${c} ${c}`}
          strokeDashoffset={c * (1 - value)}
          transform={`rotate(-90 ${RING / 2} ${RING / 2})`}
        />
      </Svg>
      <Text style={[styles.ringText, { color: p.fg }]}>{Math.round(value * 100)}%</Text>
    </View>
  )
}

/**
 * 学习页（设计 6.5）：大标题 + 右上同步；今日复习卡（进度环、到期数、预计时长、开始/继续复习）；
 * 分段"生词本 / 跟读"。复习和跟读播放是全屏子页。
 */
export default function StudyScreen({ vocab, onVocabChanged, onOpenVideo }: Props): React.JSX.Element {
  const { p } = useTheme()
  const [seg, setSeg] = useState<Segment>('vocab')
  const [syncOpen, setSyncOpen] = useState(false)
  const [scripts, setScripts] = useState<ShadowingScript[]>([])
  const [scriptsError, setScriptsError] = useState('')
  const [reviewOpen, setReviewOpen] = useState(false)
  const [reviewKey, setReviewKey] = useState(0)
  const [player, setPlayer] = useState<ShadowingScript | null>(null)
  const [playerOpen, setPlayerOpen] = useState(false)
  const [wordItem, setWordItem] = useState<VocabItem | null>(null)
  const lookupRef = useRef<LookupSheetHandle>(null)
  const [reviewedToday, setReviewedToday] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  const loadScripts = useCallback((): void => {
    shadowingList()
      .then((list) => {
        setScripts(list)
        setScriptsError('')
      })
      .catch((e) => setScriptsError(storageErrorMessage(e, '读取跟读脚本')))
  }, [])
  useEffect(loadScripts, [loadScripts])

  // 到期数每分钟重算一次（与标签角标同步）
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])

  // 今天已复习数：生词变化（评分后会重新读取）时一起刷新
  useEffect(() => {
    let alive = true
    void todayReviewed().then((n) => alive && setReviewedToday(n))
    return () => {
      alive = false
    }
  }, [vocab])

  // 单词面板打开时登记到面板栈，返回键先关它
  useEffect(() => {
    if (!wordItem) return
    return registerSheet(() => lookupRef.current?.close())
  }, [wordItem])

  const due = useMemo(() => countDue(vocab, Math.max(now, Date.now())), [vocab, now])
  const progress = todayProgress(reviewedToday, due)

  const session = useMemo<LookupSession | null>(
    () =>
      wordItem
        ? {
            word: wordItem.text,
            cueIdx: wordItem.videoId ? 0 : -1,
            time: wordItem.timestamp,
            sentence: wordItem.sentence,
            wasPlaying: false,
            replayed: false
          }
        : null,
    [wordItem]
  )

  const openReview = (): void => {
    setReviewKey((k) => k + 1)
    setReviewOpen(true)
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: p.fg }]}>学习</Text>
        <Pressable
          accessibilityLabel="与电脑同步"
          hitSlop={6}
          onPress={() => setSyncOpen(true)}
          style={({ pressed }) => [styles.iconBtn, { backgroundColor: pressed ? p.hover2 : p.hover }]}
        >
          <ArrowLeftRight size={18} color={p.fg} />
        </Pressable>
      </View>

      <View style={[styles.today, { backgroundColor: p.panel, borderColor: p.line }]}>
        <ProgressRing value={progress} />
        <View style={styles.todayText}>
          <Text style={[styles.todayTitle, { color: p.fg }]}>今日复习</Text>
          <Text style={[styles.todaySub, { color: p.fg2 }]}>
            {due > 0
              ? `待复习 ${due} 个 · 约 ${estimateMinutes(due)} 分钟`
              : vocab.length > 0
                ? '今天复习完了'
                : '收藏生词后会在这里安排复习'}
          </Text>
        </View>
        {due > 0 ? (
          <Btn variant="primary" small label={reviewedToday > 0 ? '继续复习' : '开始复习'} onPress={openReview} />
        ) : null}
      </View>

      <View style={[styles.track, { backgroundColor: p.hover }]} accessibilityRole="tablist">
        {(
          [
            ['vocab', `生词本（${vocab.length}）`],
            ['shadowing', `跟读（${scripts.length}）`]
          ] as const
        ).map(([key, label]) => {
          const on = key === seg
          return (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              style={[styles.seg, on && { backgroundColor: p.elev }]}
              onPress={() => setSeg(key)}
            >
              <Text style={[styles.segText, { color: on ? p.fg : p.fg2 }, on && styles.segTextOn]}>{label}</Text>
            </Pressable>
          )
        })}
      </View>

      <View style={styles.root}>
        {seg === 'vocab' ? (
          <VocabScreen vocab={vocab} onVocabChanged={onVocabChanged} onOpenWord={setWordItem} />
        ) : (
          <ScriptList
            scripts={scripts}
            loadError={scriptsError}
            onOpen={(s) => {
              setPlayer(s)
              setPlayerOpen(true)
            }}
          />
        )}
      </View>

      <LookupSheet
        ref={lookupRef}
        session={session}
        videoId={wordItem?.videoId ?? ''}
        videoTitle={wordItem?.videoTitle ?? ''}
        vocab={vocab}
        onVocabChanged={onVocabChanged}
        replayLabel="跳到视频这一句"
        onReplay={() => {
          const it = wordItem
          lookupRef.current?.close()
          if (it?.videoId) onOpenVideo(it.videoId, it.timestamp)
        }}
        onClosed={() => setWordItem(null)}
      />

      <SyncSheet
        visible={syncOpen}
        onClose={() => setSyncOpen(false)}
        onSynced={() => {
          onVocabChanged()
          loadScripts()
        }}
      />

      <FullScreen visible={reviewOpen} onClose={() => setReviewOpen(false)} title="复习">
        <ReviewScreen key={reviewKey} vocab={vocab} onVocabChanged={onVocabChanged} onClose={() => setReviewOpen(false)} />
      </FullScreen>

      <FullScreen
        visible={playerOpen}
        onClose={() => setPlayerOpen(false)}
        closeStyle="back"
        title={player ? player.title || player.videoId : ''}
      >
        {player ? <ShadowingPlayer key={player.videoId} script={player} vocab={vocab} open={playerOpen} /> : null}
      </FullScreen>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12
  },
  title: { fontSize: 30, fontWeight: '700' },
  iconBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  today: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginHorizontal: 16,
    padding: 14,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth
  },
  ring: { width: RING, height: RING, alignItems: 'center', justifyContent: 'center' },
  ringText: { position: 'absolute', fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  todayText: { flex: 1 },
  todayTitle: { fontSize: 16, fontWeight: '600' },
  todaySub: { fontSize: 13, marginTop: 4 },
  track: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 14,
    marginBottom: 12,
    padding: 3,
    borderRadius: 999
  },
  seg: { flex: 1, height: 32, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  segText: { fontSize: 14 },
  segTextOn: { fontWeight: '600' }
})
