import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, BackHandler, ErrorUtils, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet'
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import { BgPlayer } from './modules/bg-player'
import { setLemmatizeErrorSink } from './src/lib/lemma'
import { setCuratedLogSink } from './src/lib/curated'

setLemmatizeErrorSink((m) => BgPlayer.log(m))
setCuratedLogSink((m) => BgPlayer.log(m))

// 全局 JS 崩溃上报：把堆栈写进 logcat（release 包排查用；API 不可用时静默跳过）
try {
  const prev = ErrorUtils.getGlobalHandler()
  ErrorUtils.setGlobalHandler((e: Error, isFatal?: boolean) => {
    try {
      BgPlayer.log(`JS-CRASH fatal=${isFatal}: ${String(e)}\n${(e.stack ?? '').slice(0, 1500)}`)
    } catch {
      /* 忽略上报失败 */
    }
    prev(e, isFatal) // 上报完交回默认处理（红屏/重启），不吞掉
  })
} catch {
  /* ErrorUtils 不可用的环境直接跳过 */
}
import BrowseScreen, { BrowseHandle, OpenVideoRequest } from './src/screens/BrowseScreen'
import CuratedScreen from './src/screens/CuratedScreen'
import StudyScreen from './src/screens/StudyScreen'
import FavoritesScreen from './src/screens/FavoritesScreen'
import MyScreen from './src/screens/MyScreen'
import { storageErrorMessage, VocabItem, vocabList } from './src/lib/storage'
import { primeAuth } from './src/lib/auth'
import { AppTab, resolveBack } from './src/lib/back'
import { closeTopSheet } from './src/lib/sheets'
import { ThemeProvider, useTheme } from './src/lib/theme'
import TabBar from './src/components/TabBar'

function Main(): React.JSX.Element {
  const [tab, setTab] = useState<AppTab>('watch')
  const [hasVisitedCurated, setHasVisitedCurated] = useState(false)
  const [vocab, setVocab] = useState<VocabItem[]>([])
  // 精选/收藏页点卡片 → 带视频切到浏览页；nonce 保证重复打开同一视频也会导航
  const [pendingVideo, setPendingVideo] = useState<OpenVideoRequest | null>(null)
  const openNonce = useRef(0)
  const insets = useSafeAreaInsets()
  const { colors } = useTheme()
  const vocabErrorShown = useRef(false)
  // 返回键：观看页网页能否后退 / 是否全屏只进 ref（不触发渲染），操作经 browseRef 调用
  const browseRef = useRef<BrowseHandle>(null)
  const webCanGoBack = useRef(false)
  const onCanGoBackChange = useCallback((can: boolean): void => {
    webCanGoBack.current = can
  }, [])
  const sheetOpen = useRef(false)
  const onSheetOpenChange = useCallback((open: boolean): void => {
    sheetOpen.current = open
  }, [])
  const webFullscreen = useRef(false)
  const onFullscreenChange = useCallback((fs: boolean): void => {
    webFullscreen.current = fs
  }, [])

  const reloadVocab = useCallback((): void => {
    vocabList()
      .then(setVocab)
      .catch((e) => {
        // 读取失败：保留界面上已有的列表（不当成空），每次启动只提示一次
        if (vocabErrorShown.current) return
        vocabErrorShown.current = true
        Alert.alert('生词本读取失败', storageErrorMessage(e, '读取生词本'))
      })
  }, [])

  const openVideo = useCallback((videoId: string, startSec?: number): void => {
    openNonce.current += 1
    setPendingVideo({ videoId, nonce: openNonce.current, ...(startSec !== undefined ? { startSec } : {}) })
    setTab('watch')
  }, [])
  const onVideoHandled = useCallback((): void => setPendingVideo(null), [])

  useEffect(() => {
    reloadVocab()
  }, [reloadVocab])

  // 启动预热：读本地会话，有会话则后台拉一次权益（A3，账号弹窗直接读 authCache）
  useEffect(() => {
    void primeAuth()
  }, [])

  // 安卓返回键：关任何打开的底部面板 → 关查词面板 → 退出网页全屏 → 网页后退 → 其他标签回观看页 → 交给系统（退到后台）；
  // 打开着的全屏子页（RN Modal）自己处理
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (closeTopSheet()) return true
      switch (resolveBack({ tab, webCanGoBack: webCanGoBack.current, webFullscreen: webFullscreen.current, sheetOpen: sheetOpen.current })) {
        case 'close-sheet':
          browseRef.current?.closeSheet()
          return true
        case 'web-exit-fullscreen':
          // 先乐观归零：页面若没报回退出事件，也不会让返回键一直卡在“退出全屏”
          webFullscreen.current = false
          browseRef.current?.exitFullscreen()
          return true
        case 'webview-back':
          browseRef.current?.goBack()
          return true
        case 'to-watch':
          setTab('watch')
          return true
        case 'system':
          return false
      }
    })
    return () => sub.remove()
  }, [tab])

  return (
    <View style={[styles.app, { backgroundColor: colors.bg }, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
      {/* 观看页保持挂载：切走再回来视频不中断 */}
      <View style={{ flex: 1, display: tab === 'watch' ? 'flex' : 'none' }}>
        <BrowseScreen
          ref={browseRef}
          vocab={vocab}
          onVocabChanged={reloadVocab}
          openRequest={pendingVideo}
          onVideoHandled={onVideoHandled}
          onCanGoBackChange={onCanGoBackChange}
          onFullscreenChange={onFullscreenChange}
          onSheetOpenChange={onSheetOpenChange}
        />
      </View>
      {hasVisitedCurated && (
        <View style={{ flex: 1, display: tab === 'curated' ? 'flex' : 'none' }}>
          <CuratedScreen
            isActive={tab === 'curated'}
            onOpenVideo={openVideo}
            onGoMy={() => setTab('my')}
          />
        </View>
      )}
      {tab === 'study' && (
        <View style={{ flex: 1 }}>
          <StudyScreen vocab={vocab} onVocabChanged={reloadVocab} onOpenVideo={openVideo} />
        </View>
      )}
      {tab === 'fav' && (
        <View style={{ flex: 1 }}>
          <FavoritesScreen onOpenVideo={openVideo} />
        </View>
      )}
      {tab === 'my' && (
        <View style={{ flex: 1 }}>
          <MyScreen />
        </View>
      )}
      <TabBar
        active={tab}
        vocab={vocab}
        onChange={(next) => {
          if (next === 'curated') setHasVisitedCurated(true)
          setTab(next)
        }}
      />
    </View>
  )
}

/** 状态栏样式随主题：夜间浅色图标，日间深色图标 */
function ThemedStatusBar(): React.JSX.Element {
  const { dark } = useTheme()
  return <StatusBar style={dark ? 'light' : 'dark'} />
}

export default function App(): React.JSX.Element {
  return (
    <GestureHandlerRootView style={styles.app}>
      <SafeAreaProvider>
        <ThemeProvider>
          <BottomSheetModalProvider>
            <Main />
          </BottomSheetModalProvider>
          <ThemedStatusBar />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}

const styles = StyleSheet.create({
  app: { flex: 1 }
})
