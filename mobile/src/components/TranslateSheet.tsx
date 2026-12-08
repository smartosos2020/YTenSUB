import React, { useEffect, useMemo, useState } from 'react'
import { Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import * as Speech from 'expo-speech'
import { lemmatize } from '../lib/lemma'
import { translate, TranslateResult } from '../lib/translate'
import { storageErrorMessage, VocabItem, vocabAdd, vocabRemove } from '../lib/storage'
import { ThemeColors, useTheme } from '../lib/theme'
import { VolumeIcon } from './icons'

interface Props {
  /** 点到的单词（表面形态）；null = 关闭 */
  word: string | null
  sentence: string
  videoId: string
  videoTitle: string
  time: number
  /** 已收藏的同词元条目（有则显示删除） */
  savedItem: VocabItem | null
  onClose: () => void
  /** 收藏/删除后通知外面刷新生词本与高亮 */
  onVocabChanged: () => void
}

/** 点词翻译底部弹层：发音 + 释义 + 收藏/删除生词（收藏统一存词元） */
export default function TranslateSheet({
  word,
  sentence,
  videoId,
  videoTitle,
  time,
  savedItem,
  onClose,
  onVocabChanged
}: Props): React.JSX.Element {
  const { dark, colors } = useTheme()
  const styles = useMemo(() => makeStyles(colors, dark), [colors, dark])
  const [result, setResult] = useState<TranslateResult | null | 'loading'>('loading')
  const [done, setDone] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!word) return
    setResult('loading')
    setDone('')
    setError('')
    let alive = true
    void translate(word).then((r) => alive && setResult(r))
    return () => {
      alive = false
    }
  }, [word])

  const speak = (): void => {
    if (word) Speech.speak(word, { language: 'en-US' })
  }

  /** 写入成功才显示“已收藏/已删除”；失败把原因告诉用户 */
  const save = async (): Promise<void> => {
    if (!word || !result || result === 'loading' || saving) return
    setSaving(true)
    setError('')
    try {
      await vocabAdd({
        text: lemmatize(word),
        translation: result.translation,
        phonetic: result.phonetic,
        videoId,
        videoTitle,
        timestamp: Math.floor(time),
        sentence
      })
      setDone('已收藏')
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
      setDone('已删除')
      onVocabChanged()
    } catch (e) {
      setError(storageErrorMessage(e, '删除'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal visible={word !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.mask} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.head}>
            <Text style={styles.word}>{word}</Text>
            <TouchableOpacity onPress={speak} style={styles.speakBtn}>
              <View style={styles.speakRow}>
                <VolumeIcon size={16} color="#3ecf8e" />
                <Text style={styles.speakText}>发音</Text>
              </View>
            </TouchableOpacity>
          </View>
          {result === 'loading' ? (
            <Text style={styles.loading}>翻译中…</Text>
          ) : result ? (
            <>
              {result.phonetic ? <Text style={styles.phonetic}>[{result.phonetic}]</Text> : null}
              <Text style={styles.translation}>{result.translation}</Text>
              <Text style={styles.source}>
                {result.source === 'local' ? '本地词典' : 'Google 翻译'}
                {word && lemmatize(word) !== word.trim().toLowerCase()
                  ? ` · 词元 ${lemmatize(word)}`
                  : ''}
              </Text>
            </>
          ) : (
            <Text style={styles.loading}>未查到释义</Text>
          )}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <View style={styles.actions}>
            {done ? (
              <Text style={styles.done}>{done}</Text>
            ) : savedItem ? (
              <TouchableOpacity style={[styles.btn, styles.btnDanger, saving && styles.btnDisabled]} disabled={saving} onPress={() => void remove()}>
                <Text style={styles.btnText}>删除生词</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.btn, result === 'loading' || !result || saving ? styles.btnDisabled : null]}
                disabled={saving}
                onPress={() => void save()}
              >
                <Text style={styles.btnText}>收藏生词</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={[styles.btn, styles.btnGhost]} onPress={onClose}>
              <Text style={styles.btnText}>关闭</Text>
            </TouchableOpacity>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const makeStyles = (c: ThemeColors, dark: boolean) =>
  StyleSheet.create({
  mask: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: dark ? '#1c1c1e' : c.card,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    padding: 18,
    paddingBottom: 28
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  word: { color: c.text, fontSize: 22, fontWeight: '600' },
  speakBtn: { padding: 6 },
  speakRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  speakText: { color: '#3ecf8e', fontSize: 15 },
  loading: { color: c.subtext, marginTop: 12 },
  phonetic: { color: c.subtext, marginTop: 8 },
  translation: { color: c.text, fontSize: 16, lineHeight: 24, marginTop: 8 },
  source: { color: c.subtext, fontSize: 12, marginTop: 8 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  btn: {
    flex: 1,
    backgroundColor: dark ? '#2c2c2e' : 'rgba(0,0,0,0.06)',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center'
  },
  btnDanger: { backgroundColor: '#4a2424' },
  btnGhost: { backgroundColor: 'transparent' },
  btnDisabled: { opacity: 0.4 },
  btnText: { color: c.text, fontSize: 15 },
  done: { color: '#3ecf8e', fontSize: 15, flex: 1, textAlign: 'center', alignSelf: 'center' },
  error: { color: '#ff6b6b', fontSize: 13, lineHeight: 19, marginTop: 10 }
})
