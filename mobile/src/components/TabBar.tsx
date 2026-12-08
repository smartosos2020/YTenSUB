import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Haptics from 'expo-haptics'
import type { LucideIcon } from 'lucide-react-native'
// 按图标单独引入：Metro 不做 tree-shaking，从包入口引入会把全部图标打进包
import MonitorPlay from 'lucide-react-native/icons/monitor-play'
import Compass from 'lucide-react-native/icons/compass'
import BookOpen from 'lucide-react-native/icons/book-open'
import Bookmark from 'lucide-react-native/icons/bookmark'
import User from 'lucide-react-native/icons/user'
import { countDue, formatBadge } from '../../../src/shared/review'
import type { AppTab } from '../lib/back'
import { useTheme } from '../lib/theme'

const TABS: { key: AppTab; label: string; Icon: LucideIcon }[] = [
  { key: 'watch', label: '观看', Icon: MonitorPlay },
  { key: 'curated', label: '精选', Icon: Compass },
  { key: 'study', label: '学习', Icon: BookOpen },
  { key: 'fav', label: '收藏', Icon: Bookmark },
  { key: 'my', label: '我的', Icon: User }
]

interface Props {
  active: AppTab
  onChange(t: AppTab): void
  /** 生词列表：角标到期词数由本组件按当前时间算 */
  vocab: readonly { reviewDue?: number }[]
}

/** 底部标签栏：5 个带文字的标签，半透明底 + 顶部细线；底部安全区计入内边距 */
export default function TabBar({ active, onChange, vocab }: Props): React.JSX.Element {
  const { p } = useTheme()
  const insets = useSafeAreaInsets()
  // 每分钟按当前时间重算到期数；计时器放在这里，只重渲染标签栏而不是整个 Main
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  const badge = formatBadge(countDue(vocab, now))

  return (
    <View
      accessibilityRole="tablist"
      style={[styles.bar, { backgroundColor: p.glass, borderTopColor: p.line, paddingBottom: 6 + insets.bottom }]}
    >
      {TABS.map(({ key, label, Icon }) => {
        const on = key === active
        const color = on ? p.accentText : p.fg3
        return (
          <TouchableOpacity
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            activeOpacity={0.7}
            style={styles.tab}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {})
              onChange(key)
            }}
          >
            <View>
              <Icon size={21} color={color} />
              {key === 'study' && badge !== '' && (
                <View style={[styles.badge, { backgroundColor: p.danger }]}>
                  <Text style={styles.badgeText}>{badge}</Text>
                </View>
              )}
            </View>
            <Text style={[styles.label, { color }]}>{label}</Text>
          </TouchableOpacity>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: 1, paddingTop: 6 },
  tab: { flex: 1, alignItems: 'center', gap: 3 },
  label: { fontSize: 10, fontWeight: '500' },
  badge: {
    position: 'absolute',
    top: -4,
    left: 13,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center'
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '600', lineHeight: 12, includeFontPadding: false }
})
