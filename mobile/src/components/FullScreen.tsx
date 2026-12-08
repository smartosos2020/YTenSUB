import React from 'react'
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import ChevronLeft from 'lucide-react-native/icons/chevron-left'
import X from 'lucide-react-native/icons/x'
import { useTheme } from '../lib/theme'

interface Props {
  visible: boolean
  /** 关闭（右上角 ×、左上角返回、系统返回键） */
  onClose: () => void
  title?: string
  /** 'close' = 右上角 ×（复习）；'back' = 左上角返回（跟读） */
  closeStyle?: 'close' | 'back'
  /** 标题行右侧（closeStyle=back 时） */
  right?: React.ReactNode
  children: React.ReactNode
}

/**
 * 全屏子页（设计 6.3：复习、跟读播放、水平测试）：滑入的全屏 Modal，系统返回键关闭。
 * Modal 在安卓是单独窗口，安全区要在里面重新量（独立 SafeAreaProvider）。
 */
export function FullScreen({ visible, onClose, title, closeStyle = 'close', right, children }: Props): React.JSX.Element {
  const { p } = useTheme()
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <SafeAreaProvider>
        <SafeAreaView style={[styles.root, { backgroundColor: p.bg }]} edges={['top', 'bottom', 'left', 'right']}>
          <View style={styles.head}>
            {closeStyle === 'back' ? (
              <Pressable accessibilityLabel="返回" hitSlop={8} onPress={onClose} style={styles.iconBtn}>
                <ChevronLeft size={24} color={p.fg} />
              </Pressable>
            ) : (
              <View style={styles.iconBtn} />
            )}
            <Text style={[styles.title, { color: p.fg }]} numberOfLines={1}>
              {title ?? ''}
            </Text>
            {closeStyle === 'close' ? (
              <Pressable
                accessibilityLabel="关闭"
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [styles.iconBtn, { backgroundColor: pressed ? p.hover2 : p.hover }]}
              >
                <X size={20} color={p.fg} />
              </Pressable>
            ) : (
              <View style={styles.right}>{right}</View>
            )}
          </View>
          <View style={styles.body}>{children}</View>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, height: 52 },
  iconBtn: { width: 36, height: 36, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  right: { minWidth: 36, alignItems: 'flex-end' },
  body: { flex: 1 }
})
