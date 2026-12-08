import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, ErrorUtils, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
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
import BrowseScreen, { OpenVideoRequest } from './src/screens/BrowseScreen'
import CuratedScreen from './src/screens/CuratedScreen'
import VocabScreen from './src/screens/VocabScreen'
import ReviewScreen from './src/screens/ReviewScreen'
import ShadowingScreen from './src/screens/ShadowingScreen'
import FavoritesScreen from './src/screens/FavoritesScreen'
import MyScreen from './src/screens/MyScreen'
import { storageErrorMessage, VocabItem, vocabList } from './src/lib/storage'
import { primeAuth } from './src/lib/auth'
import { ThemeProvider, useTheme } from './src/lib/theme'
import BottomDock, { DockTab } from './src/components/BottomDock'

type Tab = DockTab

function Main(): React.JSX.Element {
  const [tab, setTab] = useState<Tab>('browse')
  const [hasVisitedCurated, setHasVisitedCurated] = useState(false)
  const [vocab, setVocab] = useState<VocabItem[]>([])
  // 精选/收藏页点卡片 → 带视频切到浏览页；nonce 保证重复打开同一视频也会导航
  const [pendingVideo, setPendingVideo] = useState<OpenVideoRequest | null>(null)
  const openNonce = useRef(0)
  const insets = useSafeAreaInsets()
  const { colors } = useTheme()
  const vocabErrorShown = useRef(false)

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

  const openVideo = useCallback((videoId: string): void => {
    openNonce.current += 1
    setPendingVideo({ videoId, nonce: openNonce.current })
    setTab('browse')
  }, [])
  const onVideoHandled = useCallback((): void => setPendingVideo(null), [])

  useEffect(() => {
    reloadVocab()
  }, [reloadVocab])

  // 启动预热：读本地会话，有会话则后台拉一次权益（A3，账号弹窗直接读 authCache）
  useEffect(() => {
    void primeAuth()
  }, [])

  return (
    <View style={[styles.app, { backgroundColor: colors.bg }, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      {/* 浏览页保持挂载：切走再回来视频不中断 */}
      <View style={{ flex: 1, display: tab === 'browse' ? 'flex' : 'none' }}>
        <BrowseScreen
          vocab={vocab}
          onVocabChanged={reloadVocab}
          openRequest={pendingVideo}
          onVideoHandled={onVideoHandled}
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
      {tab === 'shadowing' && (
        <View style={{ flex: 1 }}>
          <ShadowingScreen vocab={vocab} />
        </View>
      )}
      {tab === 'review' && (
        <View style={{ flex: 1 }}>
          <ReviewScreen vocab={vocab} onVocabChanged={reloadVocab} />
        </View>
      )}
      {tab === 'vocab' && (
        <View style={{ flex: 1 }}>
          <VocabScreen vocab={vocab} onVocabChanged={reloadVocab} />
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
      <BottomDock
        active={tab}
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
    <SafeAreaProvider>
      <ThemeProvider>
        <Main />
        <ThemedStatusBar />
      </ThemeProvider>
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({
  app: { flex: 1 }
})
