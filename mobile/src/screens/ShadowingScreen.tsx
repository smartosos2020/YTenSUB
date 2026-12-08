import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, FlatList, ListRenderItemInfo, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import * as Speech from 'expo-speech'
import { MASTERED_LEVEL, ShadowingItem, ShadowingScript, shadowingList, storageErrorMessage, VocabItem } from '../lib/storage'
import { lemmatize } from '../lib/lemma'
import { ThemeColors, useTheme } from '../lib/theme'

/** 每句预估朗读时长（秒）：按词数估算，下限 2.5s；与桌面端同规则 */
function estDuration(text: string): number {
  const words = text.trim().split(/\s+/).length
  return Math.max(2.5, words / 2.4)
}

/** 预切词：每句只词元化一次（原先每 100ms 全列表重渲染时都要重算） */
interface ShadowToken {
  part: string
  lemma?: string
}

function tokenize(text: string): ShadowToken[] {
  return text.split(/(\s+)/).map((part) => {
    if (/^\s*$/.test(part)) return { part }
    const w = part.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '')
    return w ? { part, lemma: lemmatize(w) } : { part }
  })
}

type Styles = ReturnType<typeof makeStyles>

interface RowProps {
  item: ShadowingItem
  index: number
  showScene: boolean
  active: boolean
  showZh: boolean
  tokens: ShadowToken[]
  knownLemmas: Set<string>
  styles: Styles
  onPressLine: (index: number) => void
}

/** 单句：memo 化，播放推进时只有新旧当前句两行重绘 */
const ShadowRow = React.memo(function ShadowRow({
  item,
  index,
  showScene,
  active,
  showZh,
  tokens,
  knownLemmas,
  styles,
  onPressLine
}: RowProps): React.JSX.Element {
  return (
    <View>
      {showScene && <Text style={styles.scene}>场景 {item.scene}</Text>}
      <TouchableOpacity onPress={() => onPressLine(index)} style={[styles.line, active && styles.lineActive]}>
        <Text style={styles.en}>
          {tokens.map((t, i) => (
            <Text key={i} style={t.lemma && knownLemmas.has(t.lemma) ? styles.wordKnown : undefined}>
              {t.part}
            </Text>
          ))}
        </Text>
        {showZh && item.zh ? <Text style={styles.zh}>{item.zh}</Text> : null}
      </TouchableOpacity>
    </View>
  )
})

interface Props {
  vocab: VocabItem[]
}

/** 跟读页：列表选脚本 → 提词器播放（自动滚动 + 速度调节 + 每句 TTS 示范） */
export default function ShadowingScreen({ vocab }: Props): React.JSX.Element {
  const { dark, colors } = useTheme()
  const styles = useMemo(() => makeStyles(colors, dark), [colors, dark])
  const [scripts, setScripts] = useState<ShadowingScript[]>([])
  const [loadError, setLoadError] = useState('')
  const [script, setScript] = useState<ShadowingScript | null>(null)
  // 播放进度只进 ref + Animated（100ms 步进不触发 React 渲染）；界面状态只有当前句与是否播完
  const positionRef = useRef(0)
  const progressAnim = useRef(new Animated.Value(0)).current
  const [currentIdx, setCurrentIdx] = useState(0)
  const [atEnd, setAtEnd] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [voiceOn, setVoiceOn] = useState(true)
  const [showZh, setShowZh] = useState(true)
  const listRef = useRef<FlatList<ShadowingItem>>(null)
  const speedRef = useRef(speed)
  speedRef.current = speed

  useEffect(() => {
    shadowingList()
      .then(setScripts)
      .catch((e) => setLoadError(storageErrorMessage(e, '读取跟读脚本')))
  }, [])

  // 组件卸载时停掉示范音，避免切页后 TTS 还在念
  useEffect(
    () => () => {
      void Speech.stop()
    },
    []
  )

  // 生词词元：脚本里高亮未掌握的生词
  const knownLemmas = useMemo(
    () =>
      new Set(
        vocab.filter((v) => (v.reviewLevel ?? 0) < MASTERED_LEVEL).map((v) => lemmatize(v.text))
      ),
    [vocab]
  )

  const { starts, total, tokens } = useMemo(() => {
    const items = script?.items ?? []
    const starts: number[] = []
    let acc = 0
    for (const it of items) {
      starts.push(acc)
      acc += estDuration(it.text)
    }
    return { starts, total: acc, tokens: items.map((it) => tokenize(it.text)) }
  }, [script])

  /** 进度 → 当前句下标（与旧实现同规则：落在哪句的预估时长内；超出取最后一句） */
  const idxAt = useCallback(
    (position: number): number => {
      const items = script?.items ?? []
      for (let i = 0; i < items.length; i++) {
        if (position < starts[i] + estDuration(items[i].text)) return i
      }
      return items.length - 1
    },
    [script, starts]
  )

  /** 跳到某个进度：更新 ref / 进度条，当前句变化时才触发渲染 */
  const seek = useCallback(
    (position: number): void => {
      positionRef.current = position
      progressAnim.setValue(total > 0 ? Math.min(1, position / total) : 0)
      const idx = idxAt(position)
      setCurrentIdx((prev) => (prev === idx ? prev : idx))
      const end = position >= total
      setAtEnd((prev) => (prev === end ? prev : end))
    },
    [idxAt, progressAnim, total]
  )

  // 换脚本：进度归零
  useEffect(() => {
    seek(0)
  }, [script, seek])

  // 播放推进：100ms 步进，播完自动停
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      const next = positionRef.current + 0.1 * speedRef.current
      if (next >= total) {
        seek(total)
        setPlaying(false)
      } else {
        seek(next)
      }
    }, 100)
    return () => clearInterval(timer)
  }, [playing, total, seek])

  // 当前句滚动到可见区
  useEffect(() => {
    if (currentIdx < 0 || !script) return
    try {
      listRef.current?.scrollToIndex({ index: currentIdx, viewPosition: 0.35, animated: true })
    } catch {
      /* 布局未就绪 */
    }
  }, [currentIdx, script])

  // 示范音：滚到新句自动朗读
  useEffect(() => {
    if (voiceOn && playing && script && currentIdx >= 0) {
      Speech.stop()
      Speech.speak(script.items[currentIdx].text, { language: 'en-US', rate: 0.95 })
    }
  }, [currentIdx, voiceOn, playing, script])

  const stop = (): void => {
    setPlaying(false)
    seek(0)
    Speech.stop()
  }

  const startsRef = useRef(starts)
  startsRef.current = starts
  const onPressLine = useCallback((index: number): void => seek(startsRef.current[index] ?? 0), [seek])

  /** 远处的行还没渲染：先按平均行高跳过去，下一帧再精确滚动 */
  const onScrollToIndexFailed = useCallback((info: { index: number; averageItemLength: number }): void => {
    listRef.current?.scrollToOffset({ offset: Math.max(0, info.averageItemLength * info.index), animated: false })
    requestAnimationFrame(() => {
      try {
        listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.35, animated: true })
      } catch {
        /* 仍未就绪：等下一句 */
      }
    })
  }, [])

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<ShadowingItem>): React.JSX.Element => (
      <ShadowRow
        item={item}
        index={index}
        showScene={item.scene !== undefined && (index === 0 || item.scene !== script?.items[index - 1]?.scene)}
        active={index === currentIdx}
        showZh={showZh}
        tokens={tokens[index] ?? []}
        knownLemmas={knownLemmas}
        styles={styles}
        onPressLine={onPressLine}
      />
    ),
    [script, currentIdx, showZh, tokens, knownLemmas, styles, onPressLine]
  )

  if (!script) {
    return (
      <View style={styles.container}>
        <Text style={styles.header}>跟读练习</Text>
        <FlatList
          data={scripts}
          keyExtractor={(s) => s.videoId}
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.scriptCard} onPress={() => setScript(item)}>
              <Text style={styles.scriptTitle} numberOfLines={2}>
                {item.title || item.videoId}
              </Text>
              <Text style={styles.scriptMeta}>
                {item.items.length} 句 ·{' '}
                {item.generatedBy === 'llm' ? 'LLM 生成' : item.generatedBy === 'raw' ? '原始字幕' : '规则生成'}
              </Text>
            </TouchableOpacity>
          )}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={styles.emptyText}>
                {loadError || `还没有跟读脚本\n在电脑端收藏页生成后，到生词本页点"同步 → 从电脑拉取"`}
              </Text>
            </View>
          }
        />
      </View>
    )
  }

  const progressWidth = progressAnim.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] })

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <TouchableOpacity onPress={() => { stop(); setScript(null) }}>
          <Text style={styles.back}>← 返回</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {script.title}
        </Text>
      </View>
      <FlatList
        ref={listRef}
        style={styles.script}
        data={script.items}
        keyExtractor={(_, i) => String(i)}
        onScrollToIndexFailed={onScrollToIndexFailed}
        renderItem={renderItem}
        windowSize={7}
      />
      <View style={styles.playerBar}>
        <View style={styles.progressTrack}>
          <Animated.View style={[styles.progressFill, { width: progressWidth }]} />
        </View>
        <View style={styles.controls}>
          <TouchableOpacity
            style={styles.ctrlBtn}
            onPress={() => {
              if (atEnd) seek(0)
              setPlaying(!playing)
            }}
          >
            <Text style={styles.ctrlText}>{playing ? '暂停' : atEnd ? '重播' : '播放'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.ctrlBtn} onPress={stop}>
            <Text style={styles.ctrlText}>停止</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.ctrlBtn}
            onPress={() => setSpeed((s) => (s >= 2 ? 0.5 : s + 0.25))}
          >
            <Text style={styles.ctrlText}>{speed.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}x</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.ctrlBtn, voiceOn && styles.ctrlOn]}
            onPress={() => setVoiceOn(!voiceOn)}
          >
            <Text style={styles.ctrlText}>示范音</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.ctrlBtn, showZh && styles.ctrlOn]}
            onPress={() => setShowZh(!showZh)}
          >
            <Text style={styles.ctrlText}>中文</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  )
}

const makeStyles = (c: ThemeColors, dark: boolean) =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: c.bg },
  header: { color: c.text, fontSize: 18, fontWeight: '600', padding: 14 },
  headerRow: { flexDirection: 'row', alignItems: 'center', padding: 10, gap: 10 },
  back: { color: c.accent, fontSize: 15 },
  headerTitle: { color: c.text, fontSize: 14, flex: 1 },
  scriptCard: {
    backgroundColor: c.card,
    marginHorizontal: 12,
    marginBottom: 8,
    borderRadius: 8,
    padding: 12
  },
  scriptTitle: { color: c.text, fontSize: 15, lineHeight: 21 },
  scriptMeta: { color: c.subtext, fontSize: 12, marginTop: 4 },
  empty: { padding: 32, alignItems: 'center' },
  emptyText: { color: c.subtext, fontSize: 13, textAlign: 'center', lineHeight: 22 },
  script: { flex: 1 },
  scene: { color: c.subtext, fontSize: 12, paddingHorizontal: 14, paddingTop: 12 },
  line: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderLeftWidth: 2,
    borderLeftColor: 'transparent'
  },
  lineActive: { backgroundColor: c.activeCard, borderLeftColor: '#3ecf8e' },
  en: { color: c.text, fontSize: 17, lineHeight: 26 },
  zh: { color: c.subtext, fontSize: 13, lineHeight: 20, marginTop: 2 },
  wordKnown: { color: '#f0a35e' },
  playerBar: {
    backgroundColor: c.bar,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
    paddingBottom: 10
  },
  progressTrack: { height: 3, backgroundColor: dark ? '#2c2c2e' : 'rgba(0,0,0,0.1)' },
  progressFill: { height: 3, backgroundColor: '#3ecf8e' },
  controls: { flexDirection: 'row', justifyContent: 'space-around', paddingTop: 8 },
  ctrlBtn: { paddingVertical: 8, paddingHorizontal: 12 },
  ctrlOn: { backgroundColor: 'rgba(10,132,255,0.25)', borderRadius: 6 },
  ctrlText: { color: c.text, fontSize: 14 }
})
