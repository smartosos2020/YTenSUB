import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import BottomSheet, { BottomSheetBackdrop, BottomSheetView } from '@gorhom/bottom-sheet'
import type { BottomSheetBackdropProps } from '@gorhom/bottom-sheet'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Speech from 'expo-speech'
import * as Haptics from 'expo-haptics'
import * as Clipboard from 'expo-clipboard'
import Snail from 'lucide-react-native/icons/snail'
import Volume2 from 'lucide-react-native/icons/volume-2'
import X from 'lucide-react-native/icons/x'
import { formatClock } from '../../../src/shared/sentence-nav'
import { partsOfSpeech } from '../../../src/shared/word-tags'
import { lemmatize } from '../lib/lemma'
import { highlightParts, LookupSession } from '../lib/lookup'
import { storageErrorMessage, VocabItem, vocabAdd, vocabRemove } from '../lib/storage'
import { useTheme } from '../lib/theme'
import { translate, TranslateResult, wordTierTag } from '../lib/translate'

export interface LookupSheetHandle {
  close(): void
}

interface Props {
  /** 非空 = 打开；null = 关闭 */
  session: LookupSession | null
  videoId: string
  videoTitle: string
  vocab: VocabItem[]
  onVocabChanged: () => void
  onReplay: () => void
  /** 次按钮文案：观看页"重听这句"，学习页"跳到视频这一句" */
  replayLabel?: string
  /** 面板完全收起（下拉、点遮罩、×、返回键）后回调，由外面结算播放状态 */
  onClosed: () => void
  ref?: React.Ref<LookupSheetHandle>
}

/** 统一的查词底部面板（非 Modal，渲染在观看页根视图内，随观看页隐藏） */
export function LookupSheet({ session, videoId, videoTitle, vocab, onVocabChanged, onReplay, replayLabel = '重听这句', onClosed, ref }: Props): React.JSX.Element {
  const { p } = useTheme()
  const insets = useSafeAreaInsets()
  const sheetRef = useRef<BottomSheet>(null)
  const openRef = useRef(false)
  useImperativeHandle(ref, () => ({ close: () => sheetRef.current?.close() }), [])
  const [result, setResult] = useState<TranslateResult | null | 'loading'>('loading')
  const [done, setDone] = useState<'' | 'saved' | 'removed'>('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const word = session?.word ?? ''
  const isOpen = session !== null

  useEffect(() => {
    if (isOpen && !openRef.current) {
      openRef.current = true
      sheetRef.current?.snapToIndex(0)
    } else if (!isOpen && openRef.current) {
      openRef.current = false
      sheetRef.current?.close()
    }
  }, [isOpen])

  useEffect(() => {
    if (!word) return
    setResult('loading')
    setDone('')
    setError('')
    setCopied(false)
    let alive = true
    void translate(word).then((r) => alive && setResult(r))
    return () => {
      alive = false
    }
  }, [word])

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current)
    },
    []
  )

  const lemma = word ? lemmatize(word) : ''
  const savedItem = useMemo(
    () => (word ? (vocab.find((v) => lemmatize(v.text) === lemma) ?? null) : null),
    [vocab, word, lemma]
  )
  const tier = word ? wordTierTag(word) : null
  const translation = result && result !== 'loading' ? result.translation : ''
  const pos = useMemo(() => partsOfSpeech(translation), [translation])

  const speak = (rate: number): void => {
    if (word) Speech.speak(word, { language: 'en-US', rate })
  }

  /** 写入成功才显示“已收入/已移出”；失败把原因告诉用户 */
  const save = async (): Promise<void> => {
    if (!session || !result || result === 'loading' || saving) return
    setSaving(true)
    setError('')
    try {
      await vocabAdd({
        text: lemma,
        translation: result.translation,
        phonetic: result.phonetic,
        videoId,
        videoTitle,
        timestamp: Math.floor(session.time),
        sentence: session.sentence
      })
      setDone('saved')
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {})
      onVocabChanged()
    } catch (e) {
      setError(storageErrorMessage(e, '收藏'))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (): Promise<void> => {
    if (!savedItem || saving) return
    setSaving(true)
    setError('')
    try {
      await vocabRemove(savedItem.id)
      setDone('removed')
      onVocabChanged()
    } catch (e) {
      setError(storageErrorMessage(e, '删除'))
    } finally {
      setSaving(false)
    }
  }

  const copy = (): void => {
    Clipboard.setStringAsync(`${word}\n${translation}`)
      .then(() => {
        setCopied(true)
        if (copyTimer.current) clearTimeout(copyTimer.current)
        copyTimer.current = setTimeout(() => setCopied(false), 1200)
      })
      .catch(() => setError('复制失败'))
  }

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />
    ),
    []
  )
  const onChange = useCallback(
    (index: number): void => {
      if (index === -1) {
        openRef.current = false
        onClosed()
      }
    },
    [onClosed]
  )

  const phonetic = result && result !== 'loading' ? result.phonetic : undefined
  const removing = done === '' && savedItem !== null
  const mainDisabled = saving || done !== '' || (!removing && (result === 'loading' || !result))
  const mainLabel =
    done === 'saved' ? '已收入生词本' : done === 'removed' ? '已移出生词本' : removing ? '移出生词本' : '收入生词本'
  const hasCue = session !== null && session.cueIdx >= 0

  return (
    <BottomSheet
      ref={sheetRef}
      index={-1}
      enablePanDownToClose
      enableDynamicSizing
      onChange={onChange}
      backdropComponent={renderBackdrop}
      backgroundStyle={{ backgroundColor: p.elev }}
      handleIndicatorStyle={{ backgroundColor: p.line2 }}
    >
      <BottomSheetView
        style={{
          paddingLeft: 18 + insets.left,
          paddingRight: 18 + insets.right,
          paddingBottom: 18 + insets.bottom
        }}
      >
        {/* 第一行只放单词和关闭，避免短词也被发音按钮挤成省略号 */}
        <View style={styles.row}>
          <Text style={[styles.word, { color: p.fg }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
            {word}
          </Text>
          <View style={styles.flex} />
          <TouchableOpacity accessibilityLabel="关闭" style={styles.close} onPress={() => sheetRef.current?.close()}>
            <X size={20} color={p.fg2} />
          </TouchableOpacity>
        </View>
        <View style={[styles.row, styles.speakRow]}>
          {phonetic ? <Text style={[styles.phonetic, { color: p.fg2 }]} numberOfLines={1}>[{phonetic}]</Text> : null}
          <View style={styles.flex} />
          <TouchableOpacity accessibilityLabel="慢速发音" style={[styles.chip, { borderColor: p.line2 }]} onPress={() => speak(0.6)}>
            <Snail size={14} color={p.fg2} />
            <Text style={[styles.chipText, { color: p.fg2 }]}>慢速</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityLabel="正常发音" style={[styles.chip, { borderColor: p.line2 }]} onPress={() => speak(1.0)}>
            <Volume2 size={14} color={p.fg2} />
            <Text style={[styles.chipText, { color: p.fg2 }]}>正常</Text>
          </TouchableOpacity>
        </View>
        {result !== 'loading' && result ? (
          <View style={styles.tags}>
            {tier ? <Tag text={tier} color={p.accent} border={p.line2} /> : null}
            {pos.map((t) => <Tag key={t} text={t} color={p.fg2} border={p.line2} />)}
            {lemma && lemma !== word.trim().toLowerCase() ? <Tag text={`原形 ${lemma}`} color={p.fg2} border={p.line2} /> : null}
            <Tag text={result.source === 'local' ? '本地词典' : 'Google 翻译'} color={p.fg2} border={p.line2} />
          </View>
        ) : null}
        {result === 'loading' ? (
          <Text style={[styles.hint, { color: p.fg2 }]}>翻译中…</Text>
        ) : result ? (
          <Text style={[styles.translation, { color: p.fg }]}>{result.translation}</Text>
        ) : (
          <Text style={[styles.hint, { color: p.fg2 }]}>未查到释义</Text>
        )}
        {session && hasCue ? (
          <View style={[styles.sentenceBox, { borderTopColor: p.line }]}>
            <Text style={[styles.sentence, { color: p.fg2 }]}>
              {highlightParts(session.sentence, session.word, (t) => lemmatize(t.toLowerCase()) === lemma).map((part, i) =>
                part.hit ? (
                  <Text key={i} style={{ color: p.accent, fontWeight: '700' }}>{part.text}</Text>
                ) : (
                  <Text key={i}>{part.text}</Text>
                )
              )}
            </Text>
            <Text style={[styles.meta, { color: p.fg3 }]} numberOfLines={1}>
              {formatClock(session.time)} · {videoTitle}
            </Text>
          </View>
        ) : null}
        {error ? <Text style={[styles.error, { color: p.danger }]}>{error}</Text> : null}
        <TouchableOpacity
          style={[styles.main, { backgroundColor: removing ? p.danger : p.accent }, mainDisabled && styles.disabled]}
          disabled={mainDisabled}
          onPress={() => void (removing ? remove() : save())}
        >
          <Text style={[styles.mainText, { color: '#FFFFFF' }]}>{mainLabel}</Text>
        </TouchableOpacity>
        <View style={styles.secondary}>
          {hasCue ? (
            <TouchableOpacity style={[styles.sec, { borderColor: p.line2 }]} onPress={onReplay}>
              <Text style={[styles.secText, { color: p.fg }]}>{replayLabel}</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={[styles.sec, { borderColor: p.line2 }]} onPress={copy}>
            <Text style={[styles.secText, { color: p.fg }]}>{copied ? '已复制' : '复制'}</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetView>
    </BottomSheet>
  )
}

function Tag({ text, color, border }: { text: string; color: string; border: string }): React.JSX.Element {
  return (
    <View style={[styles.tag, { borderColor: border }]}>
      <Text style={[styles.tagText, { color }]}>{text}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
  word: { fontSize: 24, fontWeight: '700', flexShrink: 1 },
  phonetic: { fontSize: 14, flexShrink: 1 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 14, paddingHorizontal: 9, paddingVertical: 5 },
  chipText: { fontSize: 12 },
  speakRow: { marginTop: 6 },
  close: { padding: 4 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  tag: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 },
  tagText: { fontSize: 11 },
  hint: { marginTop: 12, fontSize: 15 },
  translation: { marginTop: 12, fontSize: 16, lineHeight: 24 },
  sentenceBox: { marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  sentence: { fontSize: 14, lineHeight: 21 },
  meta: { fontSize: 12, marginTop: 4 },
  error: { fontSize: 13, lineHeight: 19, marginTop: 10 },
  main: { marginTop: 16, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  mainText: { fontSize: 15, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  secondary: { flexDirection: 'row', gap: 10, marginTop: 10 },
  sec: { flex: 1, borderWidth: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  secText: { fontSize: 14 }
})
