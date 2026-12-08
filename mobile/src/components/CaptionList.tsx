import { formatSubtitleGloss } from '../../../src/shared/subtitle-gloss'
import React, { useCallback, useEffect, useMemo, useRef } from 'react'
import { FlatList, ListRenderItemInfo, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { Cue } from '../../../src/shared/captions'
import { cleanWord } from '../../../src/shared/lemma'
import { lemmatize } from '../lib/lemma'
import { VocabItem } from '../lib/storage'
import { useTheme } from '../lib/theme'
import type { Palette } from '../../../src/shared/design-tokens'

/** 一句字幕预切好的片段：空白/标点原样输出，单词带词元（每条 cue 只算一次） */
export interface CueToken {
  part: string
  word?: string
  lemma?: string
  wordEnd?: number
}

export function tokenizeCue(text: string): CueToken[] {
  return text.split(/(\s+)/).map((part) => {
    if (/^\s*$/.test(part)) return { part }
    const word = cleanWord(part)
    if (!word) return { part }
    return { part, word, lemma: lemmatize(word), wordEnd: part.indexOf(word) + word.length }
  })
}

interface Props {
  cues: Cue[]
  /** 与 cues 等长对齐的中文字幕 */
  zhLines: (string | null)[] | null
  /** 当前句下标（BrowseScreen 只在变化时更新，避免 250ms 一次全列表重绘） */
  activeIdx: number
  /** 生词词元集合：命中时用主题色高亮 */
  knownLemmas: Set<string>
  /** 点词（当前句和其他句都走这里） */
  onWord: (word: string, cueIdx: number) => void
  onSeek: (t: number) => void
  showZh: boolean
  /** 生词本：用来显示已收生词的释义小注释 */
  vocab: VocabItem[]
  /** 列表底部留白（给切句胶囊让位） */
  bottomInset: number
}

/** 把一句预切好的文本渲染成可点击的单词序列（词元已预先算好，这里只查集合） */
function WordRow({
  tokens,
  knownLemmas,
  savedTranslations,
  knownStyle,
  glossColor,
  highlightStyle,
  textStyle,
  onWord
}: {
  tokens: CueToken[]
  knownLemmas: Set<string>
  savedTranslations: ReadonlyMap<string, string>
  knownStyle: object
  glossColor: string
  highlightStyle?: object
  textStyle?: object
  onWord: (word: string) => void
}): React.JSX.Element {
  return (
    <Text style={textStyle}>
      {tokens.map((t, i) => {
        if (t.word === undefined || t.lemma === undefined || t.wordEnd === undefined) return <Text key={i}>{t.part}</Text>
        const word = t.word
        const known = knownLemmas.has(t.lemma)
        const translation = savedTranslations.get(t.lemma)
        return (
          <Text key={i} style={[known && knownStyle, highlightStyle]} onPress={() => onWord(word)}>
            {t.part.slice(0, t.wordEnd)}
            {translation && <Text style={known && !highlightStyle && { color: glossColor }}>[{translation}]</Text>}
            {t.part.slice(t.wordEnd)}
          </Text>
        )
      })}
    </Text>
  )
}

type Styles = ReturnType<typeof makeStyles>

interface RowProps {
  cue: Cue
  index: number
  tokens: CueToken[]
  zh: string | null
  isActive: boolean
  styles: Styles
  glossColor: string
  knownLemmas: Set<string>
  savedTranslations: ReadonlyMap<string, string>
  onWord: (word: string, cueIdx: number) => void
  onSeek: (t: number) => void
}

/** 单条字幕卡片：memo 化，只有当前句切换/生词变化时才重绘对应行 */
const CaptionRow = React.memo(function CaptionRow({
  cue,
  index,
  tokens,
  zh,
  isActive,
  styles,
  glossColor,
  knownLemmas,
  savedTranslations,
  onWord,
  onSeek
}: RowProps): React.JSX.Element {
  const onRowWord = (word: string): void => onWord(word, index)
  if (isActive) {
    return (
      <View style={styles.activeCard}>
        <View style={styles.activeBar} />
        <WordRow
          tokens={tokens}
          knownLemmas={knownLemmas}
          savedTranslations={savedTranslations}
          knownStyle={styles.known}
          glossColor={glossColor}
          highlightStyle={styles.activeWord}
          textStyle={styles.activeEn}
          onWord={onRowWord}
        />
        {zh ? <Text style={styles.activeZh}>{zh}</Text> : null}
      </View>
    )
  }
  return (
    <TouchableOpacity activeOpacity={0.85} onPress={() => onSeek(cue.start)} style={styles.card}>
      <WordRow
        tokens={tokens}
        knownLemmas={knownLemmas}
        savedTranslations={savedTranslations}
        knownStyle={styles.known}
        glossColor={glossColor}
        textStyle={styles.cardEn}
        onWord={onRowWord}
      />
      {zh ? <Text style={styles.cardZh}>{zh}</Text> : null}
    </TouchableOpacity>
  )
})

/** 竖屏播放页下部：字幕卡片列表（当前句高亮大卡，其余为普通卡片） */
export default function CaptionList({
  cues,
  zhLines,
  activeIdx,
  knownLemmas,
  onWord,
  onSeek,
  showZh,
  vocab,
  bottomInset
}: Props): React.JSX.Element {
  const { p } = useTheme()
  const styles = useMemo(() => makeStyles(p), [p])
  const savedTranslations = useMemo(
    () => new Map(vocab.map((item) => [lemmatize(item.text), formatSubtitleGloss(item.translation)])),
    [vocab]
  )
  // 每条 cue 只切词 + 词元化一次（原先每次渲染每个词都重新 lemmatize）
  const tokenized = useMemo(() => cues.map((c) => tokenizeCue(c.text)), [cues])
  const listRef = useRef<FlatList<Cue>>(null)
  const activeIdxRef = useRef(activeIdx)
  activeIdxRef.current = activeIdx
  const scrollRetries = useRef<{ index: number; count: number }>({ index: -1, count: 0 })

  useEffect(() => {
    if (activeIdx < 0 || cues.length === 0) return
    try {
      listRef.current?.scrollToIndex({ index: activeIdx, viewPosition: 0.3, animated: true })
    } catch {
      // 布局未就绪时滚动失败可忽略，下一次切句会重试
    }
  }, [activeIdx, cues.length])

  /** 远处的行还没渲染（无 getItemLayout）：先按平均行高跳到附近让它渲染，下一帧再精确滚动；同一行最多重试 3 次 */
  const onScrollToIndexFailed = useCallback(
    (info: { index: number; highestMeasuredFrameIndex: number; averageItemLength: number }): void => {
      if (scrollRetries.current.index !== info.index) scrollRetries.current = { index: info.index, count: 0 }
      if (scrollRetries.current.count >= 3) return
      scrollRetries.current.count++
      listRef.current?.scrollToOffset({ offset: Math.max(0, info.averageItemLength * info.index), animated: false })
      requestAnimationFrame(() => {
        if (activeIdxRef.current !== info.index) return
        try {
          listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.3, animated: true })
        } catch {
          /* 仍未就绪：等下一次切句 */
        }
      })
    },
    []
  )

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<Cue>): React.JSX.Element => {
      const isActive = index === activeIdx
      return (
        <CaptionRow
          cue={item}
          index={index}
          tokens={tokenized[index] ?? []}
          zh={showZh ? (zhLines?.[index] ?? null) : null}
          isActive={isActive}
          styles={styles}
          glossColor={p.gloss}
          knownLemmas={knownLemmas}
          savedTranslations={savedTranslations}
          onWord={onWord}
          onSeek={onSeek}
        />
      )
    },
    [activeIdx, tokenized, showZh, zhLines, styles, p.gloss, knownLemmas, savedTranslations, onWord, onSeek]
  )

  return (
    <FlatList
      ref={listRef}
      style={styles.list}
      contentContainerStyle={{ paddingBottom: bottomInset }}
      data={cues}
      keyExtractor={(_, i) => String(i)}
      onScrollToIndexFailed={onScrollToIndexFailed}
      renderItem={renderItem}
      windowSize={7}
      initialNumToRender={12}
      maxToRenderPerBatch={8}
      ListEmptyComponent={
        <View style={styles.empty}>
          <Text style={styles.emptyText}>打开一个带字幕的视频，字幕会显示在这里</Text>
        </View>
      }
    />
  )
}

const makeStyles = (p: Palette) =>
  StyleSheet.create({
    list: { flex: 1, backgroundColor: p.bg, paddingHorizontal: 10 },
    // 已收生词：主题色 + 虚线下划线（Android 上会画成实线）
    known: { color: p.accent, textDecorationLine: 'underline', textDecorationStyle: 'dashed' },
    // 其他句
    card: {
      backgroundColor: p.panel,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 9,
      marginTop: 8
    },
    cardEn: { color: p.fg2, fontSize: 14, lineHeight: 21 },
    cardZh: { color: p.fg3, fontSize: 12, lineHeight: 18, marginTop: 3 },
    // 当前句大卡：elev 底色 + 左侧 3px 强调竖条
    activeCard: {
      backgroundColor: p.elev,
      borderRadius: 16,
      paddingVertical: 12,
      paddingLeft: 15,
      paddingRight: 12,
      marginTop: 10,
      overflow: 'hidden'
    },
    activeBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: p.accent },
    activeEn: { color: p.fg, fontSize: 16, fontWeight: '600', lineHeight: 24 },
    activeWord: { color: p.accent, fontWeight: '700' },
    activeZh: { color: p.fg2, fontSize: 13, lineHeight: 20, marginTop: 5 },
    empty: { padding: 32, alignItems: 'center' },
    emptyText: { color: p.fg2, fontSize: 14 }
  })
