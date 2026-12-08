import React, { useCallback, useEffect, useState } from 'react'
import { Alert, FlatList, StyleSheet, Text, View } from 'react-native'
import StarOff from 'lucide-react-native/icons/star-off'
import { FavoriteItem, favList, favRemove, onFavoritesChanged, storageErrorMessage } from '../lib/storage'
import { useTheme } from '../lib/theme'
import { relativeDate } from '../../../src/shared/card-format'
import { ActionSheet } from '../components/ActionSheet'
import { VideoCard } from '../components/VideoCard'

interface Props {
  /** 点卡片去浏览页播放该视频 */
  onOpenVideo: (videoId: string) => void
}

/** 收藏页：星标收藏的视频（两列同款卡片，新收藏在前），点开去观看；长按可取消收藏 */
export default function FavoritesScreen({ onOpenVideo }: Props): React.JSX.Element {
  const { p } = useTheme()
  const [items, setItems] = useState<FavoriteItem[]>([])
  const [error, setError] = useState('')
  const [menuFor, setMenuFor] = useState<FavoriteItem | null>(null)

  const load = useCallback((): void => {
    favList()
      .then((list) => {
        setItems(list)
        setError('')
      })
      .catch((e) => setError(storageErrorMessage(e, '读取收藏')))
  }, [])

  useEffect(() => {
    load()
    return onFavoritesChanged(load)
  }, [load])

  return (
    <View style={styles.container}>
      <Text style={[styles.title, { color: p.fg }]}>收藏</Text>
      <FlatList
        style={styles.flex}
        data={items.length % 2 ? [...items, null] : items}
        keyExtractor={(f) => f?.videoId ?? 'spacer'}
        numColumns={2}
        columnWrapperStyle={styles.row}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <Text style={[styles.empty, { color: error ? p.danger : p.fg2 }]}>
            {error || '还没有收藏，观看视频时点右上角星标'}
          </Text>
        }
        renderItem={({ item }) => {
          // 奇数个时补一个空格位，最后一张卡不被拉成整行宽
          if (!item) return <View style={styles.cell} />
          const added = relativeDate(item.addedAt)
          return (
            <View style={styles.cell}>
              <VideoCard
                thumbnail={`https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`}
                title={item.title || item.videoId}
                channel={item.channel}
                meta={added ? `收藏于${added}` : null}
                onPress={() => onOpenVideo(item.videoId)}
                onLongPress={() => setMenuFor(item)}
              />
            </View>
          )
        }}
      />
      <ActionSheet
        open={menuFor !== null}
        onClose={() => setMenuFor(null)}
        title={menuFor ? menuFor.title || menuFor.videoId : undefined}
        subtitle={menuFor?.channel}
        items={
          menuFor
            ? [
                {
                  key: 'remove',
                  label: '取消收藏',
                  icon: StarOff,
                  danger: true,
                  confirm: '这个视频将从收藏中移除',
                  onPress: () => {
                    favRemove(menuFor.videoId).catch((e) => Alert.alert('取消收藏失败', storageErrorMessage(e, '取消收藏')))
                  }
                }
              ]
            : []
        }
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  title: { fontSize: 30, fontWeight: '700', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  listContent: { paddingBottom: 24, flexGrow: 1 },
  row: { paddingHorizontal: 16, gap: 10 },
  cell: { flex: 1, marginBottom: 10 },
  empty: { textAlign: 'center', marginTop: 40, fontSize: 13, paddingHorizontal: 24, lineHeight: 20 }
})
