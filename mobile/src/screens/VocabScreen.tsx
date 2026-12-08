import React, { useMemo, useState } from 'react'
import { Alert, FlatList, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import ExternalLink from 'lucide-react-native/icons/external-link'
import RefreshCw from 'lucide-react-native/icons/refresh-cw'
import Search from 'lucide-react-native/icons/search'
import Trash2 from 'lucide-react-native/icons/trash-2'
import X from 'lucide-react-native/icons/x'
import { formatClock } from '../../../src/shared/sentence-nav'
import { MASTERED_LEVEL, storageErrorMessage, VocabItem, vocabRemove } from '../lib/storage'
import type { MobileVocabVisual } from '../lib/vocabVisual'
import { useTheme } from '../lib/theme'
import { ActionItem, ActionSheet } from '../components/ActionSheet'
import { useVocabVisual, VisualBox, visualSourceName } from '../components/VocabVisual'

interface Props {
  vocab: VocabItem[]
  onVocabChanged: () => void
  /** 点行：打开与查词同款的单词面板（由学习页渲染） */
  onOpenWord: (item: VocabItem) => void
}

interface LongPressTarget {
  item: VocabItem
  visual: MobileVocabVisual | null
  refresh: () => void
}

interface RowProps {
  item: VocabItem
  onPress: (item: VocabItem) => void
  onLongPress: (target: LongPressTarget) => void
}

/** 一行生词：配图（挂载就取图）、单词、已掌握标记、释义、来源 */
const VocabRow = React.memo(function VocabRow({ item, onPress, onLongPress }: RowProps): React.JSX.Element {
  const { p } = useTheme()
  const { visual, loading, refresh } = useVocabVisual(item)
  const mastered = (item.reviewLevel ?? 0) >= MASTERED_LEVEL
  return (
    <Pressable
      onPress={() => onPress(item)}
      onLongPress={() => onLongPress({ item, visual, refresh })}
      delayLongPress={350}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? p.hover : p.panel, borderColor: p.line }]}
    >
      <View style={styles.thumb}>
        <VisualBox visual={visual} loading={loading} height={64} emojiSize={34} />
      </View>
      <View style={styles.flex}>
        <View style={styles.wordLine}>
          <Text style={[styles.word, { color: p.fg }]} numberOfLines={1}>
            {item.text}
          </Text>
          {item.phonetic ? (
            <Text style={[styles.phonetic, { color: p.fg3 }]} numberOfLines={1}>
              [{item.phonetic}]
            </Text>
          ) : null}
          {mastered ? (
            <View style={[styles.badge, { backgroundColor: p.okSoft }]}>
              <Text style={[styles.badgeText, { color: p.ok }]}>已掌握</Text>
            </View>
          ) : null}
        </View>
        <Text style={[styles.translation, { color: p.fg2 }]} numberOfLines={2}>
          {item.translation}
        </Text>
        {item.videoTitle ? (
          <Text style={[styles.source, { color: p.fg3 }]} numberOfLines={1}>
            {item.videoTitle} · {formatClock(item.timestamp)}
          </Text>
        ) : null}
      </View>
    </Pressable>
  )
})

/** 生词本：新收的在前；搜索；点行打开单词面板，长按弹操作面板 */
export default function VocabScreen({ vocab, onVocabChanged, onOpenWord }: Props): React.JSX.Element {
  const { p } = useTheme()
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<LongPressTarget | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)

  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return vocab
    return vocab.filter((v) =>
      [v.text, v.translation, v.sentence, v.videoTitle].some((s) => s?.toLowerCase().includes(q))
    )
  }, [vocab, query])

  const openActions = React.useCallback((t: LongPressTarget): void => {
    setTarget(t)
    setSheetOpen(true)
  }, [])

  const remove = (item: VocabItem): void => {
    vocabRemove(item.id)
      .then(onVocabChanged)
      .catch((e) => Alert.alert('删除失败', storageErrorMessage(e, '删除')))
  }

  const actions: ActionItem[] = []
  if (target) {
    const { item, visual, refresh } = target
    actions.push({ key: 'refresh', label: visual ? '换一张图' : '重新匹配', icon: RefreshCw, onPress: refresh })
    if (visual?.sourceUrl) {
      const url = visual.sourceUrl
      actions.push({ key: 'source', label: '查看图片来源', icon: ExternalLink, onPress: () => void Linking.openURL(url) })
    }
    actions.push({
      key: 'delete',
      label: '删除',
      icon: Trash2,
      danger: true,
      confirm: `将从生词本删除「${item.text}」`,
      onPress: () => remove(item)
    })
  }

  return (
    <View style={styles.flex}>
      <View style={[styles.search, { backgroundColor: p.hover }]}>
        <Search size={16} color={p.fg3} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="搜索单词、释义或视频"
          placeholderTextColor={p.fg3}
          style={[styles.input, { color: p.fg }]}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
        />
        {query ? (
          <Pressable accessibilityLabel="清空搜索" hitSlop={8} onPress={() => setQuery('')}>
            <X size={16} color={p.fg3} />
          </Pressable>
        ) : null}
      </View>
      <FlatList
        data={list}
        keyExtractor={(v) => v.id}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => <VocabRow item={item} onPress={onOpenWord} onLongPress={openActions} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={[styles.emptyText, { color: p.fg2 }]}>
              {vocab.length === 0 ? '还没有生词，去看视频点词收藏吧（长按生词可删除）' : '没有匹配的生词'}
            </Text>
          </View>
        }
      />
      <ActionSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={target?.item.text}
        subtitle={target?.visual ? `图片：${visualSourceName(target.visual)}` : target?.item.translation}
        items={actions}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    height: 40,
    borderRadius: 999
  },
  input: { flex: 1, fontSize: 15, paddingVertical: 0 },
  listContent: { paddingHorizontal: 16, paddingBottom: 24, gap: 8, flexGrow: 1 },
  row: {
    flexDirection: 'row',
    gap: 12,
    padding: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth
  },
  thumb: { width: 64 },
  wordLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  word: { fontSize: 17, fontWeight: '600', flexShrink: 1 },
  phonetic: { fontSize: 12, flexShrink: 1 },
  badge: { borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1 },
  badgeText: { fontSize: 11, fontWeight: '600' },
  translation: { fontSize: 14, lineHeight: 20, marginTop: 2 },
  source: { fontSize: 12, marginTop: 4 },
  empty: { flex: 1, padding: 32, alignItems: 'center', justifyContent: 'center' },
  emptyText: { fontSize: 14, textAlign: 'center', lineHeight: 21 }
})
