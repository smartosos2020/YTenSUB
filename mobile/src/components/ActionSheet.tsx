import React, { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { LucideIcon } from 'lucide-react-native'
import { AppSheet } from './AppSheet'
import { useTheme } from '../lib/theme'

export interface ActionItem {
  key: string
  label: string
  icon?: LucideIcon
  danger?: boolean
  /** 有值时第一次点不执行，在面板里换成这句说明 + 红色确认按钮（危险操作二次确认，不弹系统 Alert） */
  confirm?: string
  onPress: () => void
}

interface Props {
  open: boolean
  onClose: () => void
  title?: string
  subtitle?: string
  items: ActionItem[]
}

/** 长按卡片弹出的操作面板。点任一项（确认后）先关面板再执行 */
export function ActionSheet({ open, onClose, title, subtitle, items }: Props): React.JSX.Element {
  const { p } = useTheme()
  const [confirming, setConfirming] = useState<ActionItem | null>(null)

  useEffect(() => {
    if (!open) setConfirming(null)
  }, [open])

  const run = (item: ActionItem): void => {
    onClose()
    item.onPress()
  }

  return (
    <AppSheet open={open} onClose={onClose} title={title} subtitle={subtitle}>
      {confirming ? (
        <View style={styles.confirm}>
          <Text style={[styles.confirmText, { color: p.fg2 }]}>{confirming.confirm}</Text>
          <Pressable
            style={({ pressed }) => [styles.dangerBtn, { backgroundColor: p.danger, opacity: pressed ? 0.85 : 1 }]}
            onPress={() => run(confirming)}
          >
            <Text style={styles.dangerText}>确定{confirming.label}</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.cancelBtn, { backgroundColor: pressed ? p.hover2 : p.hover }]}
            onPress={() => setConfirming(null)}
          >
            <Text style={[styles.cancelText, { color: p.fg }]}>取消</Text>
          </Pressable>
        </View>
      ) : (
        <View style={[styles.list, { backgroundColor: p.hover }]}>
          {items.map((item, i) => {
            const Icon = item.icon
            const color = item.danger ? p.danger : p.fg
            return (
              <Pressable
                key={item.key}
                style={({ pressed }) => [
                  styles.row,
                  i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line },
                  pressed && { backgroundColor: p.hover2 }
                ]}
                onPress={() => (item.confirm ? setConfirming(item) : run(item))}
              >
                {Icon ? <Icon size={18} color={color} strokeWidth={1.8} /> : null}
                <Text style={[styles.rowText, { color }]}>{item.label}</Text>
              </Pressable>
            )
          })}
        </View>
      )}
    </AppSheet>
  )
}

const styles = StyleSheet.create({
  list: { borderRadius: 16, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  rowText: { fontSize: 15 },
  confirm: { gap: 10 },
  confirmText: { fontSize: 13, lineHeight: 19, paddingBottom: 4 },
  dangerBtn: { borderRadius: 999, paddingVertical: 12, alignItems: 'center' },
  dangerText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  cancelBtn: { borderRadius: 999, paddingVertical: 12, alignItems: 'center' },
  cancelText: { fontSize: 15 }
})
