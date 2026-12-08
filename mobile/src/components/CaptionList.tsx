import { formatSubtitleGloss } from '../../../src/shared/subtitle-gloss'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FlatList, ListRenderItemInfo, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import * as Speech from 'expo-speech'
import { Cue, findActiveCueIndex } from '../lib/captions'
import { lemmatize } from '../lib/lemma'
import { translate, TranslateResult, wordTierTag } from '../lib/translate'
import { storageErrorMessage, VocabItem, vocabAdd, vocabRemove } from '../lib/storage'
import { ThemeColors, useTheme } from '../lib/theme'
import { VolumeIcon, XIcon } from './icons'

/** 去掉单词首尾标点，保留字母/数字/撇号（与桌面端 cleanWord 同规则） */
export function cleanWord(w: string): string {
  return w.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '')
}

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

/** 中文字幕按时间轴对齐到英文字幕：取英文 cue 中点落在哪条中文 cue 里 */
export function alignZh(enCues: Cue[], zhCues: Cue[]): (string | null)[] {
  return enCues.map((en) => {
    const mid = en.start + en.dur / 2
    const zi = findActiveCueIndex(zhCues, mid)
    // findActiveCueIndex 有 5 秒过期窗口，对齐时放宽：找最近的中文字幕
    if (zi >= 0) return zhCues[zi].text
    let best: number | null = null
    let bestDist = 1.5
    zhCues.forEach((z, i) => {
      const dist = Math.abs(z.start + z.dur / 2 - mid)
      if (dist < bestDist) {
        bestDist = dist
        best = i
      }
    })
    return best !== null ? zhCues[best].text : null
  })
}

interface Props {
  cues: Cue[]
  /** 与 cues 等长对齐的中文字幕 */
  zhLines: (string | null)[] | null
  /** 当前句下标（BrowseScreen 只在变化时更新，避免 250ms 一次全列表重绘） */
  activeIdx: number
  /** 读取当前播放进度（收藏生词时记录时间点） */
  getTime: () => number
  /** 生词词元集合：命中时用主题色高亮 */
  knownLemmas: Set<string>
  /** 点词（非当前句卡片）：底部弹窗翻译 */
  onWord: (word: string, sentence: string) => void
  onSeek: (t: number) => void
  showZh: boolean
  /** 生词本（内嵌卡的加词/已加状态与移除） */
  vocab: VocabItem[]
  onVocabChanged: () => void
  /** 当前视频出处：内嵌卡收藏生词时带上 */
  videoId: string
  videoTitle: string
  /** 当前句卡片内点词展开内嵌翻译卡时回调（BrowseScreen 用来暂停视频） */
  onInlineOpen?: () => void
  /** 内嵌翻译卡手动关闭时回调（切句自动收起不触发） */
  onInlineClose?: () => void
}

/** 把一句预切好的文本渲染成可点击的单词序列（词元已预先算好，这里只查集合） */
function WordRow({
  tokens,
  knownLemmas,
  savedTranslations,
  knownColor,
  highlightStyle,
  textStyle,
  onWord
}: {
  tokens: CueToken[]
  knownLemmas: Set<string>
  savedTranslations: ReadonlyMap<string, string>
  knownColor: string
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
          <Text key={i} style={[known && { color: knownColor }, highlightStyle]} onPress={() => onWord(word)}>
            {t.part.slice(0, t.wordEnd)}
            {translation && <Text style={known && !highlightStyle && staticStyles.wordGloss}>[{translation}]</Text>}
            {t.part.slice(t.wordEnd)}
          </Text>
        )
      })}
    </Text>
  )
}

/** 内嵌翻译卡：当前句卡片里点词后原位展开（替代底部弹窗） */
function InlineWordCard({
  word,
  sentence,
  vocab,
  onVocabChanged,
  onClose,
  videoId,
  videoTitle,
  time
}: {
  word: string
  sentence: string
  vocab: VocabItem[]
  onVocabChanged: () => void
  onClose: () => void
  videoId: string
  videoTitle: string
  time: number
}): React.JSX.Element {
  const { dark, colors } = useTheme()
  const styles = useMemo(() => makeStyles(colors, dark), [colors, dark])
  const [result, setResult] = useState<TranslateResult | null | 'loading'>('loading')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const savedItem = vocab.find((v) => lemmatize(v.text) === lemmatize(word)) ?? null
  const tier = wordTierTag(word)

  useEffect(() => {
    let alive = true
    setResult('loading')
    setError('')
    void translate(word).then((r) => alive && setResult(r))
    return () => {
      alive = false
    }
  }, [word])

  const toggle = async (): Promise<void> => {
    if (saving) return
    if (!savedItem && (!result || result === 'loading')) return
    setError('')
    setSaving(true)
    try {
      if (savedItem) {
        await vocabRemove(savedItem.id)
      } else if (result && result !== 'loading') {
        await vocabAdd({
          text: lemmatize(word),
          translation: result.translation,
          phonetic: result.phonetic,
          videoId,
          videoTitle,
          timestamp: Math.floor(time),
          sentence
        })
      }
      onVocabChanged()
    } catch (e) {
      // 写入失败要让用户知道（不能显示成“已在生词本”）
      setError(storageErrorMessage(e, savedItem ? '移除' : '收藏'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <View style={styles.inlineCard}>
      <View style={styles.inlineHead}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, flex: 1 }}>
          <Text style={styles.inlineWord}>{word}</Text>
          {result !== 'loading' && result?.phonetic ? (
            <Text style={styles.inlinePhonetic}>[{result.phonetic}]</Text>
          ) : null}
        </View>
        {tier && <Text style={styles.inlineTier}>{tier}</Text>}
        <TouchableOpacity onPress={() => Speech.speak(word, { language: 'en-US' })} hitSlop={6}>
          <VolumeIcon size={16} color={colors.subtext} />
        </TouchableOpacity>
        <TouchableOpacity onPress={onClose} hitSlop={6}>
          <XIcon size={15} color={colors.subtext} />
        </TouchableOpacity>
      </View>
      {result === 'loading' ? (
        <Text style={styles.inlineTrans}>翻译中…</Text>
      ) : result ? (
        <Text style={styles.inlineTrans}>{result.translation}</Text>
      ) : (
        <Text style={styles.inlineTrans}>未查到释义</Text>
      )}
      <TouchableOpacity
        style={[styles.inlineAddBtn, savedItem && styles.inlineAddBtnSaved]}
        disabled={saving}
        onPress={() => void toggle()}
      >
        <Text style={styles.inlineAddText}>{savedItem ? '已在生词本（点击移除）' : '+ 加入生词本'}</Text>
      </TouchableOpacity>
      {error ? <Text style={styles.inlineError}>{error}</Text> : null}
    </View>
  )
}

type Styles = ReturnType<typeof makeStyles>

interface RowProps {
  cue: Cue
  tokens: CueToken[]
  zh: string | null
  isActive: boolean
  styles: Styles
  accent: string
  knownLemmas: Set<string>
  savedTranslations: ReadonlyMap<string, string>
  onWord: (word: string, sentence: string) => void
  onSeek: (t: number) => void
  onActiveWord: (word: string, sentence: string) => void
  /** 仅当前句：展开的内嵌翻译卡 */
  inline: React.ReactNode
}

/** 单条字幕卡片：memo 化，只有当前句切换/生词变化时才重绘对应行 */
const CaptionRow = React.memo(function CaptionRow({
  cue,
  tokens,
  zh,
  isActive,
  styles,
  accent,
  knownLemmas,
  savedTranslations,
  onWord,
  onSeek,
  onActiveWord,
  inline
}: RowProps): React.JSX.Element {
  if (isActive) {
    return (
      <View style={styles.activeCard}>
        <WordRow
          tokens={tokens}
          knownLemmas={knownLemmas}
          savedTranslations={savedTranslations}
          knownColor={accent}
          highlightStyle={styles.activeWord}
          textStyle={styles.activeEn}
          onWord={(word) => onActiveWord(word, cue.text)}
        />
        {zh ? <Text style={styles.activeZh}>{zh}</Text> : null}
        {inline}
      </View>
    )
  }
  return (
    <TouchableOpacity activeOpacity={0.85} onPress={() => onSeek(cue.start)} style={styles.card}>
      <WordRow
        tokens={tokens}
        knownLemmas={knownLemmas}
        savedTranslations={savedTranslations}
        knownColor={accent}
        textStyle={styles.cardEn}
        onWord={(word) => onWord(word, cue.text)}
      />
      {zh ? <Text style={styles.cardZh}>{zh}</Text> : null}
    </TouchableOpacity>
  )
})

/** 竖屏播放页下部：字幕卡片列表（当前句高亮大卡 + 内嵌翻译，其余为普通卡片） */
export default function CaptionList({
  cues,
  zhLines,
  activeIdx,
  getTime,
  knownLemmas,
  onWord,
  onSeek,
  showZh,
  vocab,
  onVocabChanged,
  onInlineOpen,
  onInlineClose,
  videoId,
  videoTitle
}: Props): React.JSX.Element {
  const { dark, colors } = useTheme()
  const styles = useMemo(() => makeStyles(colors, dark), [colors, dark])
  const savedTranslations = useMemo(
    () => new Map(vocab.map((item) => [lemmatize(item.text), formatSubtitleGloss(item.translation)])),
    [vocab]
  )
  // 每条 cue 只切词 + 词元化一次（原先每次渲染每个词都重新 lemmatize）
  const tokenized = useMemo(() => cues.map((c) => tokenizeCue(c.text)), [cues])
  const listRef = useRef<FlatList<Cue>>(null)
  // 当前句卡片里展开的词（记录展开时的播放进度，收藏时写入）
  const [expanded, setExpanded] = useState<{ word: string; sentence: string; time: number } | null>(null)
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
    setExpanded(null) // 切句自动收起内嵌翻译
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

  const onActiveWord = useCallback(
    (word: string, sentence: string): void => {
      setExpanded({ word, sentence, time: getTime() })
      onInlineOpen?.()
    },
    [getTime, onInlineOpen]
  )

  const closeInline = useCallback((): void => {
    setExpanded(null)
    onInlineClose?.()
  }, [onInlineClose])

  const inline = useMemo(
    () =>
      expanded ? (
        <InlineWordCard
          word={expanded.word}
          sentence={expanded.sentence}
          vocab={vocab}
          onVocabChanged={onVocabChanged}
          videoId={videoId}
          videoTitle={videoTitle}
          time={expanded.time}
          onClose={closeInline}
        />
      ) : null,
    [expanded, vocab, onVocabChanged, videoId, videoTitle, closeInline]
  )

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<Cue>): React.JSX.Element => {
      const isActive = index === activeIdx
      return (
        <CaptionRow
          cue={item}
          tokens={tokenized[index] ?? []}
          zh={showZh ? (zhLines?.[index] ?? null) : null}
          isActive={isActive}
          styles={styles}
          accent={colors.accent}
          knownLemmas={knownLemmas}
          savedTranslations={savedTranslations}
          onWord={onWord}
          onSeek={onSeek}
          onActiveWord={onActiveWord}
          inline={isActive ? inline : null}
        />
      )
    },
    [activeIdx, tokenized, showZh, zhLines, styles, colors.accent, knownLemmas, savedTranslations, onWord, onSeek, onActiveWord, inline]
  )

  return (
    <FlatList
      ref={listRef}
      style={styles.list}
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

const staticStyles = StyleSheet.create({
  wordGloss: { color: '#F0A35E' }
})

const makeStyles = (c: ThemeColors, dark: boolean) =>
  StyleSheet.create({
  list: { flex: 1, backgroundColor: c.bg, paddingHorizontal: 10 },
  // 普通字幕卡片
  card: {
    backgroundColor: c.card,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginTop: 8
  },
  cardEn: { color: c.text, fontSize: 14, lineHeight: 21 },
  cardZh: { color: c.subtext, fontSize: 12, lineHeight: 18, marginTop: 3 },
  // 当前句大卡：高亮背景 + 强调边框
  activeCard: {
    backgroundColor: c.activeCard,
    borderRadius: 16,
    padding: 12,
    marginTop: 10,
    borderWidth: 1,
    borderColor: 'rgba(10,132,255,0.35)',
    overflow: 'hidden'
  },
  activeEn: { color: c.text, fontSize: 16, fontWeight: '600', lineHeight: 24 },
  activeWord: { color: c.accent, fontWeight: '700' },
  activeZh: { color: c.subtext, fontSize: 13, lineHeight: 20, marginTop: 5 },
  // 内嵌翻译卡
  inlineCard: {
    backgroundColor: dark ? 'rgba(0,0,0,0.35)' : 'rgba(0,0,0,0.05)',
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 12,
    padding: 10,
    marginTop: 10
  },
  inlineHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  inlineWord: { color: c.accent, fontSize: 15, fontWeight: '700' },
  inlinePhonetic: { color: c.subtext, fontSize: 11 },
  inlineTier: {
    color: c.accent,
    fontSize: 10,
    fontWeight: '700',
    borderWidth: 1,
    borderColor: 'rgba(10,132,255,0.4)',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1
  },
  inlineTrans: { color: c.text, fontSize: 13, lineHeight: 20, marginTop: 6 },
  inlineAddBtn: {
    backgroundColor: dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)',
    borderRadius: 999,
    paddingVertical: 5,
    alignItems: 'center',
    marginTop: 8
  },
  inlineAddBtnSaved: { backgroundColor: 'rgba(62,207,142,0.25)' },
  inlineAddText: { color: c.text, fontSize: 12 },
  inlineError: { color: '#ff6b6b', fontSize: 12, lineHeight: 18, marginTop: 6 },
  empty: { padding: 32, alignItems: 'center' },
  emptyText: { color: c.subtext, fontSize: 14 }
})
