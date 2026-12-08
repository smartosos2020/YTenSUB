import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, FlatList, ListRenderItemInfo, Pressable, StyleSheet, Text, View } from 'react-native'
import * as Speech from 'expo-speech'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import Pause from 'lucide-react-native/icons/pause'
import Play from 'lucide-react-native/icons/play'
import RotateCcw from 'lucide-react-native/icons/rotate-ccw'
import Square from 'lucide-react-native/icons/square'
import Volume2 from 'lucide-react-native/icons/volume-2'
import { MASTERED_LEVEL, ShadowingItem, ShadowingScript, VocabItem } from '../lib/storage'
import { lemmatize } from '../lib/lemma'
import { useTheme } from '../lib/theme'
import type { Palette } from '../../../src/shared/design-tokens'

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

function generatedByLabel(s: ShadowingScript): string {
  return s.generatedBy === 'llm' ? 'LLM 生成' : s.generatedBy === 'raw' ? '原始字幕' : '规则生成'
}

/** 倍速：0.5 → 2 之间 7 档循环（步长 0.25） */
const nextSpeed = (s: number): number => (s >= 2 ? 0.5 : s + 0.25)
const speedLabel = (s: number): string => `${s.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}×`

// ---------- 脚本列表（学习页"跟读"分段） ----------

interface ListProps {
  scripts: ShadowingScript[]
  loadError: string
  onOpen: (script: ShadowingScript) => void
}

/** 跟读脚本列表：脚本来自电脑同步，点开进入全屏跟读页 */
export function ScriptList({ scripts, loadError, onOpen }: ListProps): React.JSX.Element {
  const { p } = useTheme()
  return (
    <FlatList
      data={scripts}
      keyExtractor={(s) => s.videoId}
      contentContainerStyle={styles.listContent}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => onOpen(item)}
          style={({ pressed }) => [styles.scriptRow, { backgroundColor: pressed ? p.hover : p.panel, borderColor: p.line }]}
        >
          <View style={styles.flex}>
            <Text style={[styles.scriptTitle, { color: p.fg }]} numberOfLines={2}>
              {item.title || item.videoId}
            </Text>
            <Text style={[styles.scriptMeta, { color: p.fg3 }]}>
              {item.items.length} 句 · {generatedByLabel(item)}
            </Text>
          </View>
          <ChevronRight size={18} color={p.fg3} />
        </Pressable>
      )}
      ListEmptyComponent={
        <View style={styles.empty}>
          <Text style={[styles.emptyText, { color: loadError ? p.danger : p.fg2 }]}>
            {loadError || '还没有跟读脚本\n在电脑端收藏页生成后，点右上角"同步 → 从电脑拉取"'}
          </Text>
        </View>
      }
    />
  )
}

// ---------- 全屏跟读播放 ----------

interface RowProps {
  item: ShadowingItem
  index: number
  showScene: boolean
  active: boolean
  showZh: boolean
  tokens: ShadowToken[]
  knownLemmas: Set<string>
  p: Palette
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
  p,
  onPressLine
}: RowProps): React.JSX.Element {
  return (
    <View>
      {showScene && <Text style={[styles.scene, { color: p.fg3 }]}>场景 {item.scene}</Text>}
      <Pressable
        onPress={() => onPressLine(index)}
        style={[styles.line, active && { backgroundColor: p.accentSoft, borderLeftColor: p.accent }]}
      >
        <Text style={[styles.en, { color: active ? p.fg : p.fg2 }]}>
          {tokens.map((t, i) => (
            <Text key={i} style={t.lemma && knownLemmas.has(t.lemma) ? { color: p.gloss } : undefined}>
              {t.part}
            </Text>
          ))}
        </Text>
        {showZh && item.zh ? <Text style={[styles.zh, { color: p.fg3 }]}>{item.zh}</Text> : null}
      </Pressable>
    </View>
  )
})

interface PlayerProps {
  script: ShadowingScript
  vocab: VocabItem[]
  /** 全屏页正在关闭：立即停播、停示范音（Modal 动画结束才卸载） */
  open: boolean
}

/** 跟读播放：提词器自动滚动 + 倍速 + 每句 TTS 示范 */
export default function ShadowingPlayer({ script, vocab, open }: PlayerProps): React.JSX.Element {
  const { p } = useTheme()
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

  // 卸载或关闭时停掉示范音，避免离开后 TTS 还在念
  useEffect(
    () => () => {
      void Speech.stop()
    },
    []
  )
  useEffect(() => {
    if (!open) {
      setPlaying(false)
      void Speech.stop()
    }
  }, [open])

  // 生词词元：脚本里高亮未掌握的生词
  const knownLemmas = useMemo(
    () => new Set(vocab.filter((v) => (v.reviewLevel ?? 0) < MASTERED_LEVEL).map((v) => lemmatize(v.text))),
    [vocab]
  )

  const { starts, total, tokens } = useMemo(() => {
    const starts: number[] = []
    let acc = 0
    for (const it of script.items) {
      starts.push(acc)
      acc += estDuration(it.text)
    }
    return { starts, total: acc, tokens: script.items.map((it) => tokenize(it.text)) }
  }, [script])

  /** 进度 → 当前句下标（落在哪句的预估时长内；超出取最后一句） */
  const idxAt = useCallback(
    (position: number): number => {
      const items = script.items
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

  // 当前句滚动到屏幕 35% 处
  useEffect(() => {
    if (currentIdx < 0) return
    try {
      listRef.current?.scrollToIndex({ index: currentIdx, viewPosition: 0.35, animated: true })
    } catch {
      /* 布局未就绪 */
    }
  }, [currentIdx, script])

  // 示范音：播到新句自动朗读
  useEffect(() => {
    if (voiceOn && playing && open && currentIdx >= 0) {
      void Speech.stop()
      Speech.speak(script.items[currentIdx].text, { language: 'en-US', rate: 0.95 })
    }
  }, [currentIdx, voiceOn, playing, open, script])

  const stop = (): void => {
    setPlaying(false)
    seek(0)
    void Speech.stop()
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
        showScene={item.scene !== undefined && (index === 0 || item.scene !== script.items[index - 1]?.scene)}
        active={index === currentIdx}
        showZh={showZh}
        tokens={tokens[index] ?? []}
        knownLemmas={knownLemmas}
        p={p}
        onPressLine={onPressLine}
      />
    ),
    [script, currentIdx, showZh, tokens, knownLemmas, p, onPressLine]
  )

  const progressWidth = progressAnim.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] })
  const PlayIcon = playing ? Pause : atEnd ? RotateCcw : Play

  return (
    <View style={styles.flex}>
      <Text style={[styles.meta, { color: p.fg3 }]}>
        {script.items.length} 句 · {generatedByLabel(script)}
      </Text>
      <FlatList
        ref={listRef}
        style={styles.flex}
        contentContainerStyle={styles.scriptContent}
        data={script.items}
        keyExtractor={(_, i) => String(i)}
        onScrollToIndexFailed={onScrollToIndexFailed}
        renderItem={renderItem}
        windowSize={7}
      />
      <View style={[styles.progressTrack, { backgroundColor: p.hover2 }]}>
        <Animated.View style={[styles.progressFill, { width: progressWidth, backgroundColor: p.accent }]} />
      </View>
      {/* 控制条：与切句胶囊同一组件风格 */}
      <View style={styles.barWrap}>
        <View style={[styles.capsule, { backgroundColor: p.elev, borderColor: p.line2 }]}>
          <Pressable
            accessibilityLabel={playing ? '暂停' : atEnd ? '重播' : '播放'}
            onPress={() => {
              if (atEnd) seek(0)
              setPlaying(!playing)
            }}
            style={[styles.btn, { backgroundColor: p.accent }]}
          >
            <PlayIcon size={20} color="#FFFFFF" />
          </Pressable>
          <Pressable accessibilityLabel="停止" onPress={stop} style={styles.btn}>
            <Square size={18} color={p.fg} />
          </Pressable>
          <Pressable accessibilityLabel={`倍速 ${speedLabel(speed)}`} onPress={() => setSpeed(nextSpeed)} style={styles.pill}>
            <Text style={[styles.rate, { color: p.fg }]}>{speedLabel(speed)}</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="示范音"
            accessibilityState={{ selected: voiceOn }}
            onPress={() => {
              if (voiceOn) void Speech.stop()
              setVoiceOn(!voiceOn)
            }}
            style={[styles.pill, voiceOn && { backgroundColor: p.accentSoft }]}
          >
            <Volume2 size={16} color={voiceOn ? p.accent : p.fg2} />
            <Text style={[styles.pillText, { color: voiceOn ? p.accent : p.fg2 }]}>示范音</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="中文"
            accessibilityState={{ selected: showZh }}
            onPress={() => setShowZh(!showZh)}
            style={[styles.pill, showZh && { backgroundColor: p.accentSoft }]}
          >
            <Text style={[styles.pillText, { color: showZh ? p.accent : p.fg2 }]}>中文</Text>
          </Pressable>
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  listContent: { paddingHorizontal: 16, paddingBottom: 24, gap: 8, flexGrow: 1 },
  scriptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12
  },
  scriptTitle: { fontSize: 15, lineHeight: 21, fontWeight: '500' },
  scriptMeta: { fontSize: 12, marginTop: 4 },
  empty: { flex: 1, padding: 32, alignItems: 'center', justifyContent: 'center' },
  emptyText: { fontSize: 13, textAlign: 'center', lineHeight: 22 },
  meta: { fontSize: 12, textAlign: 'center', marginBottom: 4 },
  scriptContent: { paddingBottom: 16 },
  scene: { fontSize: 12, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 2 },
  line: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderLeftWidth: 3,
    borderLeftColor: 'transparent'
  },
  en: { fontSize: 18, lineHeight: 27 },
  zh: { fontSize: 13, lineHeight: 20, marginTop: 3 },
  progressTrack: { height: 3 },
  progressFill: { height: 3 },
  barWrap: { alignItems: 'center', paddingVertical: 10 },
  capsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 4,
    elevation: 6
  },
  btn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  pill: {
    height: 40,
    minWidth: 40,
    borderRadius: 20,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4
  },
  rate: { fontSize: 14, fontWeight: '600' },
  pillText: { fontSize: 13, fontWeight: '500' }
})
