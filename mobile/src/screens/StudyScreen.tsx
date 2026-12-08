import React, { useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { FONT_SIZE, RADIUS } from '../../../src/shared/design-tokens'
import type { VocabItem } from '../lib/storage'
import { useTheme } from '../lib/theme'
import VocabScreen from './VocabScreen'
import ReviewScreen from './ReviewScreen'
import ShadowingScreen from './ShadowingScreen'

type Segment = 'vocab' | 'review' | 'shadowing'

const SEGMENTS: { key: Segment; label: string }[] = [
  { key: 'vocab', label: '生词本' },
  { key: 'review', label: '复习' },
  { key: 'shadowing', label: '跟读' }
]

interface Props {
  vocab: VocabItem[]
  onVocabChanged: () => void
}

/** 学习页（本批临时容器）：顶部分段切换生词本 / 复习 / 跟读，只挂载当前段 */
export default function StudyScreen({ vocab, onVocabChanged }: Props): React.JSX.Element {
  const { p } = useTheme()
  const [seg, setSeg] = useState<Segment>('vocab')

  return (
    <View style={styles.root}>
      <View style={[styles.track, { backgroundColor: p.hover }]} accessibilityRole="tablist">
        {SEGMENTS.map(({ key, label }) => {
          const on = key === seg
          return (
            <TouchableOpacity
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              activeOpacity={0.7}
              style={[styles.seg, on && { backgroundColor: p.accentSoft }]}
              onPress={() => setSeg(key)}
            >
              <Text style={[styles.segText, { color: on ? p.accentText : p.fg2 }, on && styles.segTextOn]}>
                {label}
              </Text>
            </TouchableOpacity>
          )
        })}
      </View>
      <View style={styles.root}>
        {seg === 'vocab' && <VocabScreen vocab={vocab} onVocabChanged={onVocabChanged} />}
        {seg === 'review' && <ReviewScreen vocab={vocab} onVocabChanged={onVocabChanged} />}
        {seg === 'shadowing' && <ShadowingScreen vocab={vocab} />}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  track: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 4,
    padding: 2,
    borderRadius: RADIUS.sm
  },
  seg: { flex: 1, height: 32, borderRadius: RADIUS.sm - 2, alignItems: 'center', justifyContent: 'center' },
  segText: { fontSize: FONT_SIZE.base },
  segTextOn: { fontWeight: '600' }
})
