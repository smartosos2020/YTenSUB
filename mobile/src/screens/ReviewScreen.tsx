import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Animated, Image, Linking, PanResponder, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import * as Speech from 'expo-speech'
import { MASTERED_LEVEL, storageErrorMessage, VocabItem, vocabReview } from '../lib/storage'
import { ThemeColors, useTheme } from '../lib/theme'
import { VolumeIcon } from '../components/icons'
import { MobileVocabVisual, vocabVisualGet } from '../lib/vocabVisual'

function isDue(v: VocabItem, now: number): boolean {
  return v.reviewDue === undefined || v.reviewDue <= now
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const GRADE_THRESHOLD = 80

interface Props {
  vocab: VocabItem[]
  onVocabChanged: () => void
}

/** 复习页：卡片式间隔重复。右滑=认识（升级），左滑=不认识（回 0 级，10 分钟后再见） */
export default function ReviewScreen({ vocab, onVocabChanged }: Props): React.JSX.Element {
  const { colors } = useTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [queue, setQueue] = useState<VocabItem[] | null>(null)
  const [total, setTotal] = useState(0)
  const [revealed, setRevealed] = useState(true)
  const [visual, setVisual] = useState<MobileVocabVisual | null>(null)
  const [visualLoading, setVisualLoading] = useState(false)
  const dragX = useRef(new Animated.Value(0)).current

  // 队列只在进页时构建一次：评分后 onVocabChanged 刷新的 vocab 不再触发重洗（否则进度恒为 1/N）
  const initedRef = useRef(false)
  useEffect(() => {
    if (initedRef.current) return
    initedRef.current = true
    const now = Date.now()
    const due = shuffle(vocab.filter((v) => isDue(v, now)))
    setQueue(due)
    setTotal(due.length)
  }, [vocab])

  const item = queue?.[0]
  // 当前卡片 id：配图请求回来时比对，旧卡片的结果不显示到新卡片上
  const currentIdRef = useRef<string | undefined>(item?.id)
  currentIdRef.current = item?.id

  useEffect(() => {
    let active = true
    setVisual(null)
    if (!item) return () => { active = false }
    setVisualLoading(true)
    void vocabVisualGet(item)
      .then((result) => { if (active) setVisual(result) })
      .catch(() => { /* 配图失败按无图显示 */ })
      .finally(() => { if (active) setVisualLoading(false) })
    return () => { active = false }
  }, [item?.id])

  const grade = (known: boolean): void => {
    if (!item) return
    const level = known ? Math.min((item.reviewLevel ?? -1) + 1, MASTERED_LEVEL) : 0
    vocabReview(item.id, level)
      .then(onVocabChanged)
      .catch((e) => Alert.alert('复习结果未保存', storageErrorMessage(e, '保存复习结果')))
    setQueue((q) => (q ?? []).slice(1))
  }

  const gradeRef = useRef(grade)
  gradeRef.current = grade

  const refreshVisual = (): void => {
    if (!item) return
    const id = item.id
    setVisualLoading(true)
    void vocabVisualGet(item, true)
      .then((result) => { if (currentIdRef.current === id) setVisual(result) })
      .catch(() => { /* 换图失败保持原样 */ })
      .finally(() => { if (currentIdRef.current === id) setVisualLoading(false) })
  }

  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy),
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

  if (queue === null) return <View style={styles.container} />
  if (queue.length === 0 || !item) {
    return (
      <View style={styles.container}>
        <Text style={styles.header}>复习</Text>
        <View style={styles.empty}>
          <Text style={styles.emptyText}>
            {total === 0 ? '今天没有到期的生词，去看看新视频吧' : '全部复习完了'}
          </Text>
        </View>
      </View>
    )
  }

  const done = total - queue.length
  const tilt = dragX.interpolate({ inputRange: [-150, 150], outputRange: ['-8deg', '8deg'] })
  const tintColor = dragX.interpolate({
    inputRange: [-GRADE_THRESHOLD, 0, GRADE_THRESHOLD],
    outputRange: ['rgba(224,82,82,0.25)', 'rgba(0,0,0,0)', 'rgba(62,207,142,0.25)'],
    extrapolate: 'clamp'
  })

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>复习</Text>
        <Text style={styles.progress}>
          第 {done + 1} / {total} 张
        </Text>
      </View>
      <Text style={styles.hint}>左滑不认识 · 右滑认识 · 点卡片显示/隐藏释义</Text>
      <View style={styles.center}>
        <Animated.View
          style={[styles.card, { transform: [{ translateX: dragX }, { rotate: tilt }] }]}
          {...pan.panHandlers}
        >
          <Animated.View style={[StyleSheet.absoluteFill, styles.tint, { backgroundColor: tintColor }]} />
          <TouchableOpacity activeOpacity={0.9} onPress={() => setRevealed(!revealed)}>
            {(revealed || (item.reviewLevel ?? 0) <= 1) ? (
              <View style={styles.visualWrap}>
                {visualLoading ? (
                  <View style={styles.visualLoading}><ActivityIndicator color={colors.accent} /></View>
                ) : visual?.uri ? (
                  <Image source={{ uri: visual.uri }} style={styles.visualImage} resizeMode="contain" />
                ) : visual?.emoji ? (
                  <Text style={styles.visualEmoji}>{visual.emoji}</Text>
                ) : (
                  <View style={styles.visualEmpty}>
                    <Text style={styles.visualEmptyText}>暂无可靠配图</Text>
                    <TouchableOpacity onPress={refreshVisual}>
                      <Text style={styles.visualChange}>重新匹配</Text>
                    </TouchableOpacity>
                  </View>
                )}
                {visual ? (
                  <View style={styles.visualMeta}>
                    <TouchableOpacity
                      disabled={!visual.sourceUrl}
                      onPress={() => visual.sourceUrl && void Linking.openURL(visual.sourceUrl)}
                    >
                      <Text style={styles.visualSource} numberOfLines={1}>
                        {visual.creator || (visual.source === 'noto'
                          ? 'Noto Emoji'
                          : visual.source === 'openverse' ? 'Openverse' : 'Wikimedia Commons')}
                        {visual.license ? ` · ${visual.license}` : ''}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={refreshVisual} disabled={visualLoading}>
                      <Text style={styles.visualChange}>换一张</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>
            ) : null}
            <View style={styles.wordRow}>
              <Text style={styles.word}>{item.text}</Text>
              <TouchableOpacity onPress={() => Speech.speak(item.text, { language: 'en-US' })} hitSlop={6}>
                <VolumeIcon size={22} color={colors.subtext} />
              </TouchableOpacity>
            </View>
            {item.phonetic ? <Text style={styles.phonetic}>[{item.phonetic}]</Text> : null}
            {revealed ? (
              <>
                <Text style={styles.translation}>{item.translation}</Text>
                {item.sentence ? <Text style={styles.sentence}>{item.sentence}</Text> : null}
              </>
            ) : (
              <Text style={styles.revealHint}>点卡片显示释义</Text>
            )}
          </TouchableOpacity>
        </Animated.View>
        <View style={styles.actions}>
          <TouchableOpacity style={[styles.btn, styles.btnNo]} onPress={() => grade(false)}>
            <Text style={styles.btnText}>不认识</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.btn, styles.btnYes]} onPress={() => grade(true)}>
            <Text style={styles.btnText}>认识</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  )
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: c.bg },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 14
  },
  header: { color: c.text, fontSize: 18, fontWeight: '600', padding: 14 },
  progress: { color: c.subtext, fontSize: 13 },
  hint: { color: c.subtext, fontSize: 12, paddingHorizontal: 14, marginBottom: 8 },
  center: { flex: 1, justifyContent: 'center', paddingHorizontal: 24 },
  card: {
    backgroundColor: c.card,
    borderRadius: 12,
    padding: 24,
    minHeight: 180,
    overflow: 'hidden'
  },
  tint: { borderRadius: 12 },
  wordRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  word: { color: c.text, fontSize: 26, fontWeight: '600' },
  phonetic: { color: c.subtext, marginTop: 4 },
  visualWrap: { marginBottom: 14 },
  visualLoading: { height: 116, alignItems: 'center', justifyContent: 'center' },
  visualEmpty: { height: 84, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg, borderRadius: 8 },
  visualEmptyText: { color: c.subtext, fontSize: 11 },
  visualImage: { width: '100%', height: 150, borderRadius: 8, backgroundColor: c.bg },
  visualEmoji: { height: 130, textAlign: 'center', textAlignVertical: 'center', fontSize: 82, backgroundColor: c.bg, borderRadius: 8 },
  visualMeta: { minHeight: 28, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10, marginTop: 4 },
  visualSource: { color: c.subtext, fontSize: 10, maxWidth: 210 },
  visualChange: { color: c.accent, fontSize: 11, paddingVertical: 5, paddingHorizontal: 7 },
  translation: { color: c.text, fontSize: 17, lineHeight: 26, marginTop: 14 },
  sentence: { color: c.subtext, fontSize: 13, lineHeight: 20, marginTop: 10 },
  revealHint: { color: c.subtext, fontSize: 13, marginTop: 20, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 12, marginTop: 20 },
  btn: { flex: 1, borderRadius: 8, paddingVertical: 12, alignItems: 'center' },
  btnNo: { backgroundColor: '#4a2424' },
  btnYes: { backgroundColor: '#1d4536' },
  btnText: { color: '#e8e8e8', fontSize: 15 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyText: { color: c.subtext, fontSize: 14 }
})
