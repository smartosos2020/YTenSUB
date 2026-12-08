import React, { useCallback, useEffect, useRef } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { BottomSheetBackdrop, BottomSheetModal, BottomSheetView } from '@gorhom/bottom-sheet'
import type { BottomSheetBackdropProps } from '@gorhom/bottom-sheet'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../lib/theme'
import { registerSheet, sheetAction } from '../lib/sheets'

interface Props {
  open: boolean
  /** 面板完全收起后回调（下拉、点遮罩、返回键、代码关闭都会走这里） */
  onClose: () => void
  title?: string
  subtitle?: string
  children: React.ReactNode
}

/**
 * 通用底部面板（Gorhom BottomSheetModal）：盖在标签栏之上，可下拉关闭，点遮罩关闭，
 * 返回键先关它（面板登记表）。同步、会员、操作菜单都用它。
 */
export function AppSheet({ open, onClose, title, subtitle, children }: Props): React.JSX.Element {
  const { p } = useTheme()
  const insets = useSafeAreaInsets()
  const ref = useRef<BottomSheetModal>(null)
  // 面板当前是否已弹出（present 后置真，完全收起后置假）：只对弹出过的面板调 dismiss
  const shownRef = useRef(false)

  useEffect(() => {
    const action = sheetAction(open, shownRef.current)
    if (action === 'dismiss') ref.current?.dismiss()
    if (action !== 'present') return
    shownRef.current = true
    ref.current?.present()
    return registerSheet(() => ref.current?.dismiss())
  }, [open])

  const handleDismiss = useCallback(() => {
    shownRef.current = false
    onClose()
  }, [onClose])

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />
    ),
    []
  )

  return (
    <BottomSheetModal
      ref={ref}
      enablePanDownToClose
      enableDynamicSizing
      onDismiss={handleDismiss}
      backdropComponent={renderBackdrop}
      backgroundStyle={{ backgroundColor: p.elev, borderRadius: 24 }}
      handleIndicatorStyle={{ backgroundColor: p.line2 }}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustResize"
    >
      <BottomSheetView
        style={{
          paddingLeft: 18 + insets.left,
          paddingRight: 18 + insets.right,
          paddingBottom: 18 + insets.bottom
        }}
      >
        {title ? (
          <View style={styles.head}>
            <Text style={[styles.title, { color: p.fg }]} numberOfLines={2}>
              {title}
            </Text>
            {subtitle ? (
              <Text style={[styles.subtitle, { color: p.fg2 }]} numberOfLines={2}>
                {subtitle}
              </Text>
            ) : null}
          </View>
        ) : null}
        {children}
      </BottomSheetView>
    </BottomSheetModal>
  )
}

const styles = StyleSheet.create({
  head: { paddingTop: 2, paddingBottom: 12, gap: 4 },
  title: { fontSize: 17, fontWeight: '600' },
  subtitle: { fontSize: 12, lineHeight: 17 }
})
