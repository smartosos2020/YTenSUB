import React from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import Lock from 'lucide-react-native/icons/lock'
import { LEVEL_COLORS } from '../../../src/shared/design-tokens'
import { hueOf } from '../../../src/shared/card-format'
import { useTheme } from '../lib/theme'

/** 创作者首字母圆（手机没有头像数据） */
export function InitialAvatar({ name, size = 18 }: { name: string; size?: number }): React.JSX.Element {
  return (
    <View
      style={[
        styles.avatar,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: `hsl(${hueOf(name)}, 45%, 40%)` }
      ]}
    >
      <Text style={[styles.avatarText, { fontSize: Math.round(size * 0.5) }]}>{name.slice(0, 1).toUpperCase()}</Text>
    </View>
  )
}

interface Props {
  thumbnail: string
  title: string
  channel: string
  level?: string | null
  /** 已格式化的时长（缺省不显示） */
  duration?: string | null
  /** 头像行末尾的日期（精选 = 发布时间，收藏 = 收藏时间） */
  meta?: string | null
  watched?: boolean
  locked?: boolean
  onPress: () => void
  onLongPress?: () => void
}

/** 片库视频卡片（精选 / 收藏共用，两列网格）：缩略图 + 两行标题 + 首字母圆、名称、日期 */
export function VideoCard({
  thumbnail,
  title,
  channel,
  level,
  duration,
  meta,
  watched,
  locked,
  onPress,
  onLongPress
}: Props): React.JSX.Element {
  const { p } = useTheme()
  const levelColor = level ? LEVEL_COLORS[level as keyof typeof LEVEL_COLORS] : undefined
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      style={({ pressed }) => [styles.card, { backgroundColor: p.panel, borderColor: p.line, opacity: pressed ? 0.85 : 1 }]}
    >
      <View style={[styles.thumbBox, { backgroundColor: p.hover }]}>
        {thumbnail ? <Image source={{ uri: thumbnail }} style={styles.thumb} /> : null}
        {level ? (
          <Text style={[styles.badge, styles.badgeTL, { backgroundColor: levelColor ?? 'rgba(0,0,0,0.6)' }]}>{level}</Text>
        ) : null}
        {duration ? <Text style={[styles.badge, styles.badgeBR]}>{duration}</Text> : null}
        {watched ? <Text style={[styles.badge, styles.badgeBL]}>已看</Text> : null}
      </View>
      <View style={styles.info}>
        <Text style={[styles.title, { color: p.fg }]} numberOfLines={2}>
          {title}
        </Text>
        <View style={styles.metaRow}>
          {channel ? <InitialAvatar name={channel} /> : null}
          <Text style={[styles.channel, { color: p.fg2 }]} numberOfLines={1}>
            {channel}
          </Text>
          {meta ? <Text style={[styles.meta, { color: p.fg3 }]}>· {meta}</Text> : null}
        </View>
      </View>
      {locked ? (
        <View style={styles.lock}>
          <Lock size={20} color="#FFFFFF" />
          <View style={[styles.lockPill, { backgroundColor: p.accent }]}>
            <Text style={styles.lockText}>开通会员解锁</Text>
          </View>
        </View>
      ) : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  card: { flex: 1, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  thumbBox: { width: '100%', aspectRatio: 16 / 9 },
  thumb: { width: '100%', height: '100%' },
  badge: {
    position: 'absolute',
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '600',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.7)'
  },
  badgeTL: { top: 5, left: 5 },
  badgeBR: { bottom: 5, right: 5 },
  badgeBL: { bottom: 5, left: 5 },
  info: { paddingHorizontal: 8, paddingTop: 6, paddingBottom: 8, gap: 5 },
  title: { fontSize: 12.5, lineHeight: 17, fontWeight: '500', minHeight: 34 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  channel: { fontSize: 11, flexShrink: 1 },
  meta: { fontSize: 11, flexShrink: 0 },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#FFFFFF', fontWeight: '700' },
  lock: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8
  },
  lockPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  lockText: { color: '#FFFFFF', fontSize: 11, fontWeight: '600' }
})
