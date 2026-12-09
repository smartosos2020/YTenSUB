import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native'
import { SvgXml } from 'react-native-svg'
import * as FileSystem from 'expo-file-system/legacy'
import ImageOff from 'lucide-react-native/icons/image-off'
import { visualSourceLabel } from '../../../src/shared/vocab-visual'
import type { VocabItem } from '../lib/storage'
import { MobileVocabVisual, vocabVisualGet } from '../lib/vocabVisual'
import { useTheme } from '../lib/theme'

export function visualSourceName(v: MobileVocabVisual): string {
  return `${v.creator || visualSourceLabel(v.source)}${v.license ? ` · ${v.license}` : ''}`
}

/** Mulberry 符号是 SVG：RN 的 Image 不能显示，读出缓存文件用 react-native-svg 渲染 */
function SvgFile({ uri }: { uri: string }): React.JSX.Element | null {
  const [xml, setXml] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    setXml(null)
    FileSystem.readAsStringAsync(uri)
      .then((text) => {
        if (alive) setXml(text)
      })
      .catch(() => {
        /* 读不到按无图处理 */
      })
    return () => {
      alive = false
    }
  }, [uri])
  return xml ? <SvgXml xml={xml} width="100%" height="100%" /> : null
}

/** 单词配图：挂载就取图；refresh() = 换一张 / 重新匹配。只采用最后一次请求的结果，卸载后不再 setState */
export function useVocabVisual(item: VocabItem | null, enabled = true): {
  visual: MobileVocabVisual | null
  loading: boolean
  refresh: () => void
} {
  const [visual, setVisual] = useState<MobileVocabVisual | null>(null)
  const [loading, setLoading] = useState(enabled && item !== null)
  const reqRef = useRef(0)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const load = useCallback(
    (refresh: boolean): void => {
      if (!item) return
      const req = ++reqRef.current
      const current = (): boolean => mountedRef.current && reqRef.current === req
      setLoading(true)
      if (!refresh) setVisual(null)
      void vocabVisualGet(item, refresh)
        .then((r) => {
          if (current()) setVisual(r)
        })
        .catch(() => {
          /* 配图失败按无图显示 */
        })
        .finally(() => {
          if (current()) setLoading(false)
        })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只按词条身份重取
    [item?.id, item?.text]
  )

  useEffect(() => {
    if (enabled) load(false)
  }, [enabled, load])

  return { visual, loading, refresh: () => load(true) }
}

/** 低于该高度按缩略图处理：无图时只显示图标 */
const COMPACT_MAX = 100

/** 配图本体（图片 / emoji / 加载中 / 无图） */
export function VisualBox({
  visual,
  loading,
  height,
  emojiSize
}: {
  visual: MobileVocabVisual | null
  loading: boolean
  height: number
  emojiSize: number
}): React.JSX.Element {
  const { p } = useTheme()
  return (
    <View style={[styles.box, { height, backgroundColor: p.hover }]}>
      {loading && !visual ? (
        <ActivityIndicator color={p.fg3} />
      ) : visual?.uri && visual.svg ? (
        <View style={styles.svg}>
          <SvgFile uri={visual.uri} />
        </View>
      ) : visual?.uri ? (
        // 列表缩略图里照片铺满（与桌面端一致）；复习卡上完整显示
        <Image
          source={{ uri: visual.uri }}
          style={styles.image}
          resizeMode={height < COMPACT_MAX && visual.source === 'wikipedia' ? 'cover' : 'contain'}
        />
      ) : visual?.emoji ? (
        <Text style={{ fontSize: emojiSize, lineHeight: emojiSize * 1.2 }}>{visual.emoji}</Text>
      ) : height < COMPACT_MAX ? (
        // 列表缩略图放不下一行文字：只放图标，读屏仍读出「暂无可靠配图」
        <View accessible accessibilityLabel="暂无可靠配图">
          <ImageOff size={20} color={p.fg3} strokeWidth={1.8} />
        </View>
      ) : (
        <Text style={[styles.empty, { color: p.fg3 }]}>暂无可靠配图</Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  box: { borderRadius: 12, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  image: { width: '100%', height: '100%' },
  /** 线条图标贴边会显得挤：留一点内边距；Mulberry 符号多是黑色剪影，垫白底深色模式下才看得清 */
  svg: { width: '100%', height: '100%', padding: 8, backgroundColor: '#FFFFFF' },
  empty: { fontSize: 12, textAlign: 'center', paddingHorizontal: 12 }
})
