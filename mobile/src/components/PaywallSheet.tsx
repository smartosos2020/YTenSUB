import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Lock from 'lucide-react-native/icons/lock'
import { useTheme } from '../lib/theme'
import { AppSheet } from './AppSheet'
import { Btn } from './Btn'

/** 付费档位权益文案（B2 付费墙；暂无真实价格/支付，引导去「我的」兑换卡密） */
const PLAN_PITCH: { name: string; points: string[] }[] = [
  { name: 'pro', points: ['全部精选', '每日更新', '自定义频道订阅', '偏好双端同步'] },
  { name: 'pro+', points: ['pro 全部', '精选字幕秒出'] }
]

interface Props {
  visible: boolean
  onClose: () => void
  /** 点主按钮：关面板并切到「我的」tab */
  onGoMy: () => void
}

/** 付费墙面板：精选免费额度用完后点锁定卡片弹出 */
export default function PaywallSheet({ visible, onClose, onGoMy }: Props): React.JSX.Element {
  const { p } = useTheme()
  return (
    <AppSheet open={visible} onClose={onClose}>
      <View style={styles.lockRow}>
        <View style={[styles.lockBadge, { backgroundColor: p.accentSoft }]}>
          <Lock size={18} color={p.accent} strokeWidth={2} />
        </View>
        <Text style={[styles.title, { color: p.fg }]}>升级解锁全部精选</Text>
      </View>
      {PLAN_PITCH.map((plan) => (
        <View key={plan.name} style={[styles.planBlock, { backgroundColor: p.hover }]}>
          <Text style={[styles.planName, { color: p.fg }]}>{plan.name}</Text>
          <Text style={[styles.planPoints, { color: p.fg2 }]}>{plan.points.join(' · ')}</Text>
        </View>
      ))}
      <Btn variant="primary" label="去「我的」兑换卡密" onPress={onGoMy} style={styles.cta} />
      <Btn variant="ghost" label="关闭" onPress={onClose} style={styles.close} />
    </AppSheet>
  )
}

const styles = StyleSheet.create({
  lockRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 2 },
  lockBadge: { width: 32, height: 32, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '600' },
  planBlock: { marginTop: 12, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
  planName: { fontSize: 15, fontWeight: '600' },
  planPoints: { fontSize: 13, lineHeight: 20, marginTop: 4 },
  cta: { marginTop: 18 },
  close: { marginTop: 6 }
})
