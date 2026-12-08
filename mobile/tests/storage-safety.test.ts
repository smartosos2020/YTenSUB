import AsyncStorage from '@react-native-async-storage/async-storage'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  favList,
  favToggle,
  isStorageReadError,
  shadowingList,
  shadowingMerge,
  vocabAdd,
  vocabList,
  vocabRemove,
  vocabReview,
  vocabSnapshot
} from '../src/lib/storage'
import { __resetDocstoreForTests } from '../src/lib/docstore'
import { __resetAsyncStorage } from './mocks/async-storage'
import { __fs, documentDirectory } from './mocks/file-system'

const DIR = () => `${documentDirectory}ytensub-data/`
const VOCAB_FILE = () => `${DIR()}vocab.json`
const base = { videoId: 'v1', videoTitle: 't1', timestamp: 1, sentence: 's' }

function legacyItem(text: string, addedAt: number) {
  return { id: `${text}-${addedAt}`, text, translation: `tr:${text}`, ...base, addedAt }
}

beforeEach(() => {
  __resetAsyncStorage()
  __fs.reset()
  __resetDocstoreForTests()
  vi.restoreAllMocks()
})

describe('读取失败 / 数据形状不对时绝不覆盖（数据丢失修复）', () => {
  it('旧 AsyncStorage 读取抛错（CursorWindow）→ 写操作中止，旧值保留，不建文件', async () => {
    const raw = JSON.stringify([legacyItem('apple', 1)])
    await AsyncStorage.setItem('ytensub:vocab', raw)
    vi.spyOn(AsyncStorage, 'getItem').mockRejectedValue(new Error('Row too big to fit into CursorWindow'))

    const err = await vocabAdd({ ...base, text: 'banana', translation: '香蕉' }).catch((e) => e)
    expect(isStorageReadError(err)).toBe(true)
    await expect(vocabList()).rejects.toSatisfy(isStorageReadError)

    vi.restoreAllMocks()
    expect(await AsyncStorage.getItem('ytensub:vocab')).toBe(raw)
    expect(__fs.files.has(VOCAB_FILE())).toBe(false)
  })

  it('旧值不是数组 → 中止写入，原始内容备份，旧键不动', async () => {
    const raw = JSON.stringify({ apple: legacyItem('apple', 1) })
    await AsyncStorage.setItem('ytensub:vocab', raw)

    await expect(vocabAdd({ ...base, text: 'banana', translation: '香蕉' })).rejects.toSatisfy(isStorageReadError)
    await expect(vocabRemove('apple-1')).rejects.toSatisfy(isStorageReadError)
    await expect(vocabReview('apple-1', 2)).rejects.toSatisfy(isStorageReadError)

    expect(await AsyncStorage.getItem('ytensub:vocab')).toBe(raw)
    expect(__fs.files.get(`${DIR()}vocab.corrupt-legacy.json`)).toBe(raw)
    expect(__fs.files.has(VOCAB_FILE())).toBe(false)
  })

  it('旧值 JSON 损坏 → 中止写入并备份', async () => {
    await AsyncStorage.setItem('ytensub:vocab', '[{"id":"x","text":"apple"')
    await expect(vocabAdd({ ...base, text: 'banana', translation: '香蕉' })).rejects.toSatisfy(isStorageReadError)
    expect(__fs.files.get(`${DIR()}vocab.corrupt-legacy.json`)).toBe('[{"id":"x","text":"apple"')
  })

  it('数组里混入非生词对象也按损坏处理（不静默丢条目）', async () => {
    await AsyncStorage.setItem('ytensub:vocab', JSON.stringify([legacyItem('apple', 1), null]))
    await expect(vocabAdd({ ...base, text: 'banana', translation: '香蕉' })).rejects.toSatisfy(isStorageReadError)
  })

  it('文件内容损坏 → 中止写入，文件原样保留并另存备份', async () => {
    await vocabAdd({ ...base, text: 'apple', translation: '苹果' })
    __fs.files.set(VOCAB_FILE(), '{"items": 42}')

    await expect(vocabAdd({ ...base, text: 'banana', translation: '香蕉' })).rejects.toSatisfy(isStorageReadError)
    expect(__fs.files.get(VOCAB_FILE())).toBe('{"items": 42}')
    expect(__fs.files.get(`${DIR()}vocab.corrupt-file.json`)).toBe('{"items": 42}')
  })

  it('文件读取 IO 失败 → 中止写入；恢复后数据完好', async () => {
    await vocabAdd({ ...base, text: 'apple', translation: '苹果' })
    const before = __fs.files.get(VOCAB_FILE())
    __fs.failRead = (p) => p === VOCAB_FILE()

    await expect(vocabAdd({ ...base, text: 'banana', translation: '香蕉' })).rejects.toSatisfy(isStorageReadError)
    expect(__fs.files.get(VOCAB_FILE())).toBe(before)

    __fs.failRead = null
    expect((await vocabList()).map((v) => v.text)).toEqual(['apple'])
  })

  it('写盘失败向调用方抛错（界面据此提示，不显示“已收藏”），旧文件不受影响', async () => {
    await vocabAdd({ ...base, text: 'apple', translation: '苹果' })
    const before = __fs.files.get(VOCAB_FILE())
    __fs.failWrite = () => true
    await expect(vocabAdd({ ...base, text: 'banana', translation: '香蕉' })).rejects.toThrow()
    __fs.failWrite = null
    expect(__fs.files.get(VOCAB_FILE())).toBe(before)
  })

  it('收藏 / 跟读脚本同样：形状不对时写操作中止', async () => {
    await AsyncStorage.setItem('ytensub:favorites', JSON.stringify({ not: 'array' }))
    await expect(favToggle({ videoId: 'abcdefghijk', title: 't', channel: 'c' })).rejects.toSatisfy(isStorageReadError)
    await expect(favList()).rejects.toSatisfy(isStorageReadError)
    expect(await AsyncStorage.getItem('ytensub:favorites')).toBe(JSON.stringify({ not: 'array' }))

    await AsyncStorage.setItem('ytensub:shadowing', JSON.stringify([1, 2, 3]))
    await expect(shadowingMerge([])).rejects.toSatisfy(isStorageReadError)
    expect(await AsyncStorage.getItem('ytensub:shadowing')).toBe(JSON.stringify([1, 2, 3]))
  })
})

describe('文件存储与一次性迁移', () => {
  it('旧 AsyncStorage 数组迁移到文件，迁移后删除旧键', async () => {
    await AsyncStorage.setItem('ytensub:vocab', JSON.stringify([legacyItem('apple', 1), legacyItem('pear', 2)]))
    expect((await vocabList()).map((v) => v.text)).toEqual(['pear', 'apple'])
    expect(__fs.files.has(VOCAB_FILE())).toBe(true)
    expect(await AsyncStorage.getItem('ytensub:vocab')).toBeNull()
    expect(__fs.files.has(`${VOCAB_FILE()}.tmp`)).toBe(false)
  })

  it('无任何数据 = 空列表（不是错误），首次写入建文件', async () => {
    expect(await vocabList()).toEqual([])
    await vocabAdd({ ...base, text: 'apple', translation: '苹果' })
    const doc = JSON.parse(__fs.files.get(VOCAB_FILE())!)
    expect(doc.items.map((v: { text: string }) => v.text)).toEqual(['apple'])
  })

  it('收藏与跟读脚本迁移保持旧格式语义', async () => {
    await AsyncStorage.setItem(
      'ytensub:favorites',
      JSON.stringify([{ videoId: 'abcdefghijk', title: 'One', channel: 'C', addedAt: 1 }])
    )
    await AsyncStorage.setItem(
      'ytensub:shadowing',
      JSON.stringify({ abcdefghijk: { videoId: 'abcdefghijk', title: 'S', generatedAt: 1, items: [] } })
    )
    expect((await favList()).map((f) => f.videoId)).toEqual(['abcdefghijk'])
    expect((await shadowingList()).map((s) => s.title)).toEqual(['S'])
    expect(await AsyncStorage.getItem('ytensub:favorites')).toBeNull()
    expect(await AsyncStorage.getItem('ytensub:shadowing')).toBeNull()
  })

  it('rename 失败（目标已存在的平台）走删旧再移，主文件缺失时读 .tmp 兜底', async () => {
    await vocabAdd({ ...base, text: 'apple', translation: '苹果' })
    let failOnce = true
    __fs.failMove = () => {
      if (!failOnce) return false
      failOnce = false
      return true
    }
    await vocabAdd({ ...base, text: 'banana', translation: '香蕉' })
    expect((await vocabList()).map((v) => v.text).sort()).toEqual(['apple', 'banana'])

    // 模拟“删旧后、移动前”崩溃：只剩完整的 .tmp
    const latest = __fs.files.get(VOCAB_FILE())!
    __fs.files.delete(VOCAB_FILE())
    __fs.files.set(`${VOCAB_FILE()}.tmp`, latest)
    expect((await vocabList()).map((v) => v.text).sort()).toEqual(['apple', 'banana'])
  })

  it('无文件系统时回退 AsyncStorage（同样严格校验）', async () => {
    __fs.setDocumentDirectory(null)
    await vocabAdd({ ...base, text: 'apple', translation: '苹果' })
    expect(JSON.parse((await AsyncStorage.getItem('ytensub:vocab'))!).items).toHaveLength(1)
    await AsyncStorage.setItem('ytensub:vocab', '"oops"')
    await expect(vocabAdd({ ...base, text: 'banana', translation: '香蕉' })).rejects.toSatisfy(isStorageReadError)
    expect(await AsyncStorage.getItem('ytensub:vocab')).toBe('"oops"')
  })

  it('删除生词记录墓碑，与生词同文件持久化', async () => {
    await vocabAdd({ ...base, text: 'apple', translation: '苹果' })
    const [apple] = await vocabList()
    await vocabRemove(apple.id)
    const snap = await vocabSnapshot()
    expect(snap.vocab).toEqual([])
    expect(snap.tombstones).toHaveLength(1)
    expect(snap.tombstones[0].key).toBe('apple')
    expect(snap.tombstones[0].deletedAt).toBeGreaterThanOrEqual(apple.addedAt)
    expect(JSON.parse(__fs.files.get(VOCAB_FILE())!).tombstones).toHaveLength(1)
  })
})
