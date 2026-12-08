import React, { useState } from 'react'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { BottomSheetTextInput } from '@gorhom/bottom-sheet'
import Download from 'lucide-react-native/icons/download'
import ScanLine from 'lucide-react-native/icons/scan-line'
import Upload from 'lucide-react-native/icons/upload'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { normalizeAddr, pullFromDesktop, pushToDesktop, SyncAuthError, SyncPayloadError } from '../lib/sync'
import { isStorageReadError, storageErrorMessage } from '../lib/storage'
import { secretGet, secretSet, SYNC_TOKEN_SLOT } from '../lib/secure-store'
import { useTheme } from '../lib/theme'
import { AppSheet } from './AppSheet'
import { Btn } from './Btn'

const ADDR_KEY = 'ytensub:sync-addr'

interface Props {
  visible: boolean
  onClose: () => void
  /** 同步完成后刷新外部数据 */
  onSynced: () => void
}

export default function SyncSheet({ visible, onClose, onSynced }: Props): React.JSX.Element {
  const { p } = useTheme()
  const [addr, setAddr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [scanned, setScanned] = useState(false)
  const [permission, requestPermission] = useCameraPermissions()

  React.useEffect(() => {
    if (visible) {
      setMsg('')
      void AsyncStorage.getItem(ADDR_KEY).then((value) => value && setAddr(value))
    } else {
      setScanning(false)
      setScanned(false)
    }
  }, [visible])

  const run = async (
    fn: (base: string, token: string | null) => Promise<{ vocab: number; shadowing: number }>,
    verb: string
  ): Promise<void> => {
    const base = normalizeAddr(addr)
    if (!base) {
      setMsg('地址格式不对，例如 192.168.0.10 或 http://192.168.0.10:47832')
      return
    }
    setBusy(true)
    setMsg('')
    try {
      await AsyncStorage.setItem(ADDR_KEY, base)
      const token = await secretGet(SYNC_TOKEN_SLOT)
      const result = await fn(base, token)
      setMsg(`${verb}成功：生词 ${result.vocab} 条，跟读脚本 ${result.shadowing} 部`)
      onSynced()
    } catch (error) {
      if (error instanceof SyncAuthError) {
        // 电脑端已轮换配对码：旧 token 作废，提示重新扫码
        await secretSet(SYNC_TOKEN_SLOT, null).catch(() => {})
        setMsg('配对已失效，请在电脑端重新显示配对码并扫码')
      } else if (error instanceof SyncPayloadError) {
        setMsg(`${verb}失败：${error.message}`)
      } else if (isStorageReadError(error)) {
        setMsg(storageErrorMessage(error, verb))
      } else {
        setMsg(`${verb}失败：连不上电脑（确认电脑端已开启同步、同一 WiFi）`)
      }
    } finally {
      setBusy(false)
    }
  }

  const startScan = async (): Promise<void> => {
    if (!permission?.granted) {
      const result = await requestPermission()
      if (!result.granted) {
        setMsg('需要允许相机权限才能扫描电脑上的配对码')
        return
      }
    }
    setMsg('')
    setScanned(false)
    setScanning(true)
  }

  const acceptPairingCode = async (data: string): Promise<void> => {
    if (scanned) return
    setScanned(true)
    try {
      const pair = JSON.parse(data) as {
        type?: string
        version?: number
        baseUrl?: string
        token?: string
      }
      const base = pair.type === 'ytensub-sync' && pair.version === 1 && pair.token
        ? normalizeAddr(pair.baseUrl ?? '')
        : null
      if (!base || !pair.token) throw new Error('invalid pairing code')
      await AsyncStorage.setItem(ADDR_KEY, base)
      await secretSet(SYNC_TOKEN_SLOT, pair.token)
      setAddr(base)
      setScanning(false)
      setMsg('配对成功。手机和电脑需连接同一个 WiFi。')
    } catch {
      setScanning(false)
      setMsg('配对码无效，请在电脑端重新显示配对码')
    }
  }

  return (
    <AppSheet
      open={visible}
      onClose={onClose}
      title="与电脑同步"
      subtitle="电脑端：设置 → 数据维护 → 显示手机配对码。手机和电脑需连接同一个 WiFi。"
    >
      {scanning ? (
        <View style={styles.scannerWrap}>
          <CameraView
            style={styles.camera}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => void acceptPairingCode(data)}
          />
          <Pressable style={styles.scanCancel} onPress={() => setScanning(false)}>
            <Text style={styles.scanCancelText}>取消扫码</Text>
          </Pressable>
        </View>
      ) : (
        <Btn variant="primary" icon={ScanLine} label="扫码配对" onPress={() => void startScan()} />
      )}
      <BottomSheetTextInput
        style={[styles.input, { backgroundColor: p.hover, color: p.fg, borderColor: p.line }]}
        value={addr}
        onChangeText={(value) => {
          setAddr(value)
          void secretSet(SYNC_TOKEN_SLOT, null).catch(() => {})
        }}
        placeholder="电脑地址（配对码可自动填写）"
        placeholderTextColor={p.fg3}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
      />
      <View style={styles.row}>
        <Btn
          icon={Download}
          label="从电脑拉取"
          disabled={busy}
          onPress={() => void run(pullFromDesktop, '拉取')}
          style={styles.flex}
        />
        <Btn
          icon={Upload}
          label="推送到电脑"
          disabled={busy}
          onPress={() => void run(pushToDesktop, '推送')}
          style={styles.flex}
        />
      </View>
      {msg ? <Text style={[styles.msg, { color: p.fg2 }]}>{msg}</Text> : null}
      <Btn variant="ghost" label="关闭" onPress={onClose} style={styles.close} />
    </AppSheet>
  )
}

const styles = StyleSheet.create({
  scannerWrap: { height: 260, overflow: 'hidden', borderRadius: 16 },
  camera: { flex: 1 },
  scanCancel: {
    position: 'absolute',
    bottom: 10,
    alignSelf: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 8
  },
  scanCancelText: { color: '#FFFFFF', fontSize: 14 },
  input: {
    borderRadius: 12,
    borderWidth: 0.5,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    marginTop: 12
  },
  row: { flexDirection: 'row', gap: 10, marginTop: 12 },
  flex: { flex: 1 },
  msg: { fontSize: 13, lineHeight: 19, marginTop: 12 },
  close: { marginTop: 6 }
})
