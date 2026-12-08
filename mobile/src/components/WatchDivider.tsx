import React, { useState } from 'react'
import { Animated, GestureResponderHandlers, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Svg, { Polyline } from 'react-native-svg'
import { useTheme } from '../lib/theme'

interface Props {
  collapsed: boolean
  onToggleCollapsed: () => void
  showZh: boolean
  onShowZhChange: (v: boolean) => void
  panHandlers: GestureResponderHandlers
  chevronRotate: Animated.AnimatedInterpolation<string>
}

/** 网页 / 字幕之间的分隔行：左=扩缩箭头，中=拖动柄，右=双 / 英分段控件 */
export function WatchDivider({ collapsed, onToggleCollapsed, showZh, onShowZhChange, panHandlers, chevronRotate }: Props): React.JSX.Element {
  const { p } = useTheme()
  // 双语/英文分段滑块位置动画（220ms）
  const [segW, setSegW] = useState(0)
  const segAnim = React.useRef(new Animated.Value(showZh ? 0 : 1)).current
  React.useEffect(() => {
    Animated.timing(segAnim, { toValue: showZh ? 0 : 1, duration: 220, useNativeDriver: true }).start()
  }, [showZh, segAnim])
  // 容器 padding 2 无 border：选项/滑块宽 = (外宽 - 4)/2；onLayout 量到前兜底 26 防首帧塌陷
  const segItemW = segW > 0 ? (segW - 4) / 2 : 26

  return (
    <>
      <TouchableOpacity accessibilityLabel={collapsed ? '展开字幕' : '收起字幕'} onPress={onToggleCollapsed} activeOpacity={0.7} hitSlop={8} style={styles.chevBtn}>
        <Animated.View style={{ transform: [{ rotate: chevronRotate }] }}>
          <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke={p.fg2} strokeWidth={2}>
            <Polyline points="6 9 12 15 18 9" strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </Animated.View>
      </TouchableOpacity>
      <View pointerEvents="box-none" style={styles.dragHandleLayer}>
        <View {...panHandlers} style={styles.dragHandle} accessibilityLabel="上下拖动调整网页和字幕高度">
          <View style={[styles.dragGrip, { backgroundColor: p.line2 }]} />
        </View>
      </View>
      <View style={styles.optRight}>
        <View style={[styles.seg, { backgroundColor: p.hover }]} onLayout={(e) => setSegW(e.nativeEvent.layout.width)}>
          <Animated.View
            style={[
              styles.segSlider,
              { width: segItemW, backgroundColor: p.accent, transform: [{ translateX: Animated.multiply(segAnim, segItemW) }] }
            ]}
          />
          {([true, false] as const).map((zh) => {
            const on = showZh === zh
            return (
              <TouchableOpacity
                key={zh ? 'zh' : 'en'}
                onPress={() => onShowZhChange(zh)}
                activeOpacity={0.8}
                style={[styles.segItem, { width: segItemW }]}
              >
                <Text style={[styles.segText, { color: on ? '#FFFFFF' : p.fg2 }, on && styles.segTextOn]}>{zh ? '双' : '英'}</Text>
              </TouchableOpacity>
            )
          })}
        </View>
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  chevBtn: { padding: 4, zIndex: 1 },
  dragHandleLayer: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  dragHandle: { width: 72, height: 26, alignItems: 'center', justifyContent: 'center' },
  dragGrip: { width: 36, height: 4, borderRadius: 2 },
  optRight: { flexDirection: 'row', alignItems: 'center', gap: 8, zIndex: 1 },
  seg: { position: 'relative', flexDirection: 'row', alignItems: 'center', borderRadius: 999, height: 26, padding: 2 },
  segSlider: { position: 'absolute', top: 2, bottom: 2, left: 2, borderRadius: 999 },
  segItem: { alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch', zIndex: 1 },
  segText: { fontSize: 12 },
  segTextOn: { fontWeight: '700' }
})
