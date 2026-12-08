import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Animated, Linking, PanResponder, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import * as Speech from 'expo-speech'
import * as Haptics from 'expo-haptics'
import Volume2 from 'lucide-react-native/icons/volume-2'
import { storageErrorMessage, VocabItem, vocabReview } from '../lib/storage'
import { recordReview } from '../lib/review-stats'
import { lemmatize } from '../lib/lemma'
import { highlightParts } from '../lib/lookup'
import { useTheme } from '../lib/theme'
import { Btn } from '../components/Btn'
import { useVocabVisual, VisualBox, visualSourceName } from '../components/VocabVisual'
import { isDue, nextLevel, shuffle } from '../../../src/shared/review'

/** 松手超过这个距离判定（手机 80px，PC 60px） */
const GRADE_THRESHOLD = 80

type Phase = 'review' | 'practice' | 'summary'

interface Props {
  vocab: VocabItem[]
  onVocabChanged: () => void
  /** 回到生词本（关闭全屏复习） */
  onClose: () => void
}

/**
 * 全屏复习（设计 6.5）：先藏答案、点卡片翻面；左右滑或按钮判定，越过阈值盖章；
 * 做完给小结，"再来一轮"只练本轮不认识的词（不写排期和统计）。
 */
export default function ReviewScreen({ vocab, onVocabChanged, onClose }: Props): React.JSX.Element {
  const { p } = useTheme()
  const [phase, setPhase] = useState<Phase>('review')
  const [queue, setQueue] = useState<VocabItem[] | null>(null)
  const [total, setTotal] = useState(0)
  const [known, setKnown] = useState(0)
  const [forgot, setForgot] = useState<VocabItem[]>([])
  // 本轮翻面状态（换卡归位）；"常显释义"开关本次有效、默认关
  const [flipped, setFlipped] = useState(false)
  const [alwaysShow, setAlwaysShow] = useState(false)
  const dragX = useRef(new Animated.Value(0)).current

  // 队列只在进页时构建一次：评分后 onVocabChanged 刷新的 vocab 不再触发重洗（否则进度恒为 1/N）
  const initedRef = useRef(false)
  useEffect(() => {
    if (initedRef.current) return
    initedRef.current = true
    const due = shuffle(vocab.filter((v) => isDue(v, Date.now())))
    setQueue(due)
    setTotal(due.length)
  }, [vocab])

  const item = queue?.[0] ?? null
  const revealed = alwaysShow || flipped
  const { visual, loading, refresh } = useVocabVisual(item)

  const startRound = (words: VocabItem[], next: Phase): void => {
    const q = shuffle(words)
    setQueue(q)
    setTotal(q.length)
    setKnown(0)
    setForgot([])
    setFlipped(false)
    setPhase(next)
  }

  const grade = (ok: boolean): void => {
    if (!item) return
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {})
    if (phase === 'review') {
      const level = nextLevel(item.reviewLevel, ok)
      vocabReview(item.id, level)
        .then(() => recordReview(level))
        .then(onVocabChanged)
        .catch((e) => Alert.alert('复习结果未保存', storageErrorMessage(e, '保存复习结果')))
    }
    if (ok) setKnown((n) => n + 1)
    else setForgot((f) => [...f, item])
    setFlipped(false)
    const rest = (queue ?? []).slice(1)
    setQueue(rest)
    if (rest.length === 0) setPhase('summary')
  }

  const gradeRef = useRef(grade)
  gradeRef.current = grade

  const pan = useRef(
    PanResponder.create({
      // 捕获阶段抢横向拖动：卡片里有可点区域和纵向滚动，横滑不能被它们吃掉
      onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, g) => dragX.setValue(g.dx),
      onPanResponderRelease: (_, g) => {
        if (g.dx <= -GRADE_THRESHOLD) gradeRef.current(false)
        else if (g.dx >= GRADE_THRESHOLD) gradeRef.current(true)
        Animated.spring(dragX, { toValue: 0, useNativeDriver: true }).start()
      },
      onPanResponderTerminate: () => {
        Animated.spring(dragX, { toValue: 0, useNativeDriver: true }).start()
      }
    })
  ).current

  const sentence = useMemo(() => {
    if (!item?.sentence) return null
    const lemma = lemmatize(item.text)
    return highlightParts(item.sentence, item.text, (t) => lemmatize(t.toLowerCase()) === lemma)
  }, [item])

  if (queue === null) return <View style={styles.flex} />

  // ---------- 空 / 小结 ----------
  if (phase === 'summary' || total === 0) {
    const empty = total === 0
    return (
      <View style={[styles.flex, styles.center, styles.pad]}>
        <Text style={[styles.sumTitle, { color: p.fg }]}>
          {empty ? '今天复习完了' : phase === 'summary' && forgot.length === 0 ? '全部认识，干得好' : '本轮完成'}
        </Text>
        {empty ? (
          <Text style={[styles.sumSub, { color: p.fg2 }]}>今天没有到期的生词，去看看新视频吧</Text>
        ) : (
          <View style={styles.sumRow}>
            <View style={[styles.sumBox, { backgroundColor: p.okSoft }]}>
              <Text style={[styles.sumNum, { color: p.ok }]}>{known}</Text>
              <Text style={[styles.sumLabel, { color: p.ok }]}>认识</Text>
            </View>
            <View style={[styles.sumBox, { backgroundColor: p.dangerSoft }]}>
              <Text style={[styles.sumNum, { color: p.danger }]}>{forgot.length}</Text>
              <Text style={[styles.sumLabel, { color: p.danger }]}>不认识</Text>
            </View>
          </View>
        )}
        <View style={styles.sumActions}>
          {!empty && forgot.length > 0 ? (
            <Btn variant="primary" label="再来一轮" onPress={() => startRound(forgot, 'practice')} />
          ) : null}
          <Btn label="回到生词本" onPress={onClose} />
        </View>
        {!empty && forgot.length > 0 ? (
          <Text style={[styles.sumHint, { color: p.fg3 }]}>再来一轮只练这些词，不改复习计划</Text>
        ) : null}
      </View>
    )
  }

  if (!item) return <View style={styles.flex} />

  const done = total - queue.length
  const tilt = dragX.interpolate({ inputRange: [-150, 150], outputRange: ['-8deg', '8deg'] })
  const yesOpacity = dragX.interpolate({ inputRange: [0, GRADE_THRESHOLD], outputRange: [0, 1], extrapolate: 'clamp' })
  const noOpacity = dragX.interpolate({ inputRange: [-GRADE_THRESHOLD, 0], outputRange: [1, 0], extrapolate: 'clamp' })
  // 先藏答案时，只有新词和等级 ≤1 的词显示配图（旧规则）
  const showVisual = revealed || (item.reviewLevel ?? 0) <= 1

  return (
    <View style={styles.flex}>
      {/* 进度 + 常显释义 */}
      <View style={styles.top}>
        <View style={[styles.track, { backgroundColor: p.hover2 }]}>
          <View style={[styles.fill, { backgroundColor: p.accent, width: `${(done / total) * 100}%` }]} />
        </View>
        <View style={styles.topRow}>
          <Text style={[styles.count, { color: p.fg2 }]}>
            {phase === 'practice' ? '练习 · ' : ''}
            {done + 1} / {total}
          </Text>
          <View style={styles.flex} />
          <Text style={[styles.switchLabel, { color: p.fg2 }]}>常显释义</Text>
          <Switch
            value={alwaysShow}
            onValueChange={setAlwaysShow}
            trackColor={{ false: p.hover2, true: p.accent }}
            thumbColor="#FFFFFF"
          />
        </View>
      </View>

      <View style={[styles.flex, styles.pad]}>
        <Animated.View
          style={[
            styles.card,
            { backgroundColor: p.panel, borderColor: p.line, transform: [{ translateX: dragX }, { rotate: tilt }] }
          ]}
          {...pan.panHandlers}
        >
          <ScrollView contentContainerStyle={styles.cardBody} showsVerticalScrollIndicator={false}>
            <Pressable onPress={() => setFlipped((f) => !f)}>
              {showVisual ? (
                <View>
                  <VisualBox visual={visual} loading={loading} height={150} emojiSize={78} />
                  <View style={styles.visualMeta}>
                    {visual ? (
                      <Text
                        style={[styles.visualSource, { color: p.fg3 }]}
                        numberOfLines={1}
                        onPress={visual.sourceUrl ? () => void Linking.openURL(visual.sourceUrl ?? '') : undefined}
                      >
                        {visualSourceName(visual)}
                      </Text>
                    ) : null}
                    {!loading || visual ? (
                      <Text style={[styles.visualAction, { color: p.accent }]} onPress={refresh}>
                        {visual ? '换一张' : '重新匹配'}
                      </Text>
                    ) : null}
                  </View>
                </View>
              ) : null}
              <View style={styles.wordRow}>
                <Text style={[styles.word, { color: p.fg }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                  {item.text}
                </Text>
                <Pressable
                  accessibilityLabel="发音"
                  hitSlop={8}
                  onPress={() => Speech.speak(item.text, { language: 'en-US' })}
                  style={[styles.speak, { backgroundColor: p.hover }]}
                >
                  <Volume2 size={18} color={p.fg2} />
                </Pressable>
              </View>
              {item.phonetic ? <Text style={[styles.phonetic, { color: p.fg2 }]}>[{item.phonetic}]</Text> : null}
              {revealed ? (
                <View style={[styles.answer, { borderTopColor: p.line }]}>
                  <Text style={[styles.translation, { color: p.fg }]}>{item.translation}</Text>
                  {sentence ? (
                    <Text style={[styles.sentence, { color: p.fg2 }]}>
                      {sentence.map((part, i) =>
                        part.hit ? (
                          <Text key={i} style={{ color: p.accent, fontWeight: '700' }}>
                            {part.text}
                          </Text>
                        ) : (
                          <Text key={i}>{part.text}</Text>
                        )
                      )}
                    </Text>
                  ) : null}
                </View>
              ) : (
                <Text style={[styles.revealHint, { color: p.fg3 }]}>点卡片翻面</Text>
              )}
            </Pressable>
          </ScrollView>
          {/* 盖章：拖过阈值前逐渐显出 */}
          <Animated.View
            pointerEvents="none"
            style={[styles.stamp, styles.stampYes, { borderColor: p.ok, opacity: yesOpacity }]}
          >
            <Text style={[styles.stampText, { color: p.ok }]}>认识</Text>
          </Animated.View>
          <Animated.View
            pointerEvents="none"
            style={[styles.stamp, styles.stampNo, { borderColor: p.danger, opacity: noOpacity }]}
          >
            <Text style={[styles.stampText, { color: p.danger }]}>不认识</Text>
          </Animated.View>
        </Animated.View>
        <Text style={[styles.hint, { color: p.fg3 }]}>左滑不认识 · 右滑认识 · 点卡片翻面</Text>
        <View style={styles.actions}>
          <Pressable
            onPress={() => grade(false)}
            style={({ pressed }) => [styles.gradeBtn, { backgroundColor: p.dangerSoft, opacity: pressed ? 0.75 : 1 }]}
          >
            <Text style={[styles.gradeText, { color: p.danger }]}>不认识</Text>
          </Pressable>
          <Pressable
            onPress={() => grade(true)}
            style={({ pressed }) => [styles.gradeBtn, { backgroundColor: p.okSoft, opacity: pressed ? 0.75 : 1 }]}
          >
            <Text style={[styles.gradeText, { color: p.ok }]}>认识</Text>
          </Pressable>
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  pad: { paddingHorizontal: 20, paddingBottom: 16 },
  top: { paddingHorizontal: 20, paddingBottom: 10 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2 },
  topRow: { flexDirection: 'row', alignItems: 'center', marginTop: 8, gap: 6 },
  count: { fontSize: 13, fontVariant: ['tabular-nums'] },
  switchLabel: { fontSize: 13 },
  card: { flex: 1, borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  cardBody: { padding: 20, flexGrow: 1 },
  visualMeta: { minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 4 },
  visualSource: { fontSize: 10, maxWidth: 200 },
  visualAction: { fontSize: 12, paddingVertical: 5, paddingHorizontal: 6 },
  wordRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  word: { fontSize: 32, fontWeight: '700', flexShrink: 1 },
  speak: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  phonetic: { fontSize: 15, marginTop: 4 },
  answer: { marginTop: 16, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth },
  translation: { fontSize: 18, lineHeight: 27 },
  sentence: { fontSize: 14, lineHeight: 22, marginTop: 10 },
  revealHint: { fontSize: 13, marginTop: 28, textAlign: 'center' },
  stamp: {
    position: 'absolute',
    top: 22,
    borderWidth: 3,
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 4
  },
  stampYes: { left: 20, transform: [{ rotate: '-12deg' }] },
  stampNo: { right: 20, transform: [{ rotate: '12deg' }] },
  stampText: { fontSize: 22, fontWeight: '800', letterSpacing: 2 },
  hint: { fontSize: 12, textAlign: 'center', marginTop: 10 },
  actions: { flexDirection: 'row', gap: 12, marginTop: 12 },
  gradeBtn: { flex: 1, height: 50, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  gradeText: { fontSize: 16, fontWeight: '600' },
  sumTitle: { fontSize: 24, fontWeight: '700' },
  sumSub: { fontSize: 14, marginTop: 10, textAlign: 'center' },
  sumRow: { flexDirection: 'row', gap: 12, marginTop: 20 },
  sumBox: { width: 120, borderRadius: 16, paddingVertical: 16, alignItems: 'center' },
  sumNum: { fontSize: 30, fontWeight: '700', fontVariant: ['tabular-nums'] },
  sumLabel: { fontSize: 13, marginTop: 2 },
  sumActions: { flexDirection: 'row', gap: 10, marginTop: 28 },
  sumHint: { fontSize: 12, marginTop: 12 }
})
