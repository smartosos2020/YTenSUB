import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Pause from 'lucide-react-native/icons/pause'
import Play from 'lucide-react-native/icons/play'
import Repeat1 from 'lucide-react-native/icons/repeat-1'
import SkipBack from 'lucide-react-native/icons/skip-back'
import SkipForward from 'lucide-react-native/icons/skip-forward'
import type { ControllerState } from '../../../src/shared/sentence-nav'
import { useTheme } from '../lib/theme'

interface Props {
  state: ControllerState
  /** 没有字幕：切句与循环按钮禁用 */
  disabled: boolean
  onPrev: () => void
  onToggleLoop: () => void
  onTogglePlay: () => void
  onNext: () => void
  onCycleRate: () => void
}

/** 浮在字幕区底部的切句胶囊：上一句 / 单句循环 / 播放暂停 / 下一句 / 倍速 */
export function SentenceCapsule({ state, disabled, onPrev, onToggleLoop, onTogglePlay, onNext, onCycleRate }: Props): React.JSX.Element {
  const { p } = useTheme()
  const dim = disabled ? 0.4 : 1
  return (
    <View style={[styles.capsule, { backgroundColor: p.elev, borderColor: p.line2 }]}>
      <TouchableOpacity accessibilityLabel="上一句" disabled={disabled} onPress={onPrev} activeOpacity={0.7} style={[styles.btn, { opacity: dim }]}>
        <SkipBack size={20} color={p.fg} />
      </TouchableOpacity>
      <TouchableOpacity
        accessibilityLabel="单句循环"
        accessibilityState={{ selected: state.looping, disabled }}
        disabled={disabled}
        onPress={onToggleLoop}
        activeOpacity={0.7}
        style={[styles.btn, { opacity: dim }, state.looping && { backgroundColor: p.accentSoft }]}
      >
        <Repeat1 size={20} color={state.looping ? p.accent : p.fg} />
      </TouchableOpacity>
      <TouchableOpacity accessibilityLabel={state.playing ? '暂停' : '播放'} onPress={onTogglePlay} activeOpacity={0.7} style={styles.btn}>
        {state.playing ? <Pause size={20} color={p.fg} /> : <Play size={20} color={p.fg} />}
      </TouchableOpacity>
      <TouchableOpacity accessibilityLabel="下一句" disabled={disabled} onPress={onNext} activeOpacity={0.7} style={[styles.btn, { opacity: dim }]}>
        <SkipForward size={20} color={p.fg} />
      </TouchableOpacity>
      <TouchableOpacity accessibilityLabel={`倍速 ${state.rate}×`} onPress={onCycleRate} activeOpacity={0.7} style={[styles.btn, styles.rateBtn]}>
        <Text style={[styles.rate, { color: p.fg }]}>{`${state.rate}×`}</Text>
      </TouchableOpacity>
    </View>
  )
}

const styles = StyleSheet.create({
  capsule: {
    position: 'absolute',
    bottom: 12,
    alignSelf: 'center',
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    // 浮在字幕文字上：不透明底 + 投影，避免底下的字透出来（安卓没有毛玻璃）
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 }
  },
  btn: { height: 40, minWidth: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  rateBtn: { paddingHorizontal: 8, minWidth: 52 },
  rate: { fontSize: 14, fontWeight: '600' }
})
