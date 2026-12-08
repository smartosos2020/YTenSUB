import React from 'react'
import { ActivityIndicator, Pressable, StyleProp, StyleSheet, Text, ViewStyle } from 'react-native'
import type { LucideIcon } from 'lucide-react-native'
import { useTheme } from '../lib/theme'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

interface Props {
  label: string
  onPress: () => void
  variant?: Variant
  icon?: LucideIcon
  disabled?: boolean
  busy?: boolean
  small?: boolean
  style?: StyleProp<ViewStyle>
}

/** 胶囊按钮（规范 6.1：圆角 999；强调色填充上的文字用白色） */
export function Btn({ label, onPress, variant = 'secondary', icon: Icon, disabled, busy, small, style }: Props): React.JSX.Element {
  const { p } = useTheme()
  const bg =
    variant === 'primary' ? p.accent : variant === 'danger' ? p.danger : variant === 'secondary' ? p.hover : 'transparent'
  const fg = variant === 'primary' || variant === 'danger' ? '#FFFFFF' : variant === 'ghost' ? p.fg2 : p.fg
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.btn,
        small && styles.small,
        { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.8 : 1 },
        variant === 'secondary' && pressed && { backgroundColor: p.hover2 },
        style
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={fg} />
      ) : Icon ? (
        <Icon size={small ? 14 : 16} color={fg} strokeWidth={2} />
      ) : null}
      <Text style={[styles.text, small && styles.smallText, { color: fg }, variant === 'primary' && styles.bold]}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    paddingVertical: 11,
    paddingHorizontal: 16
  },
  small: { paddingVertical: 6, paddingHorizontal: 12 },
  text: { fontSize: 14 },
  smallText: { fontSize: 12 },
  bold: { fontWeight: '600' }
})
