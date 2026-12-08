import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pullFromDesktop, pushToDesktop, SyncAuthError, SyncPayloadError, validateSyncPayload } from '../src/lib/sync'
import { shadowingList, vocabAdd, vocabList, vocabRemove, vocabSnapshot, VocabItem } from '../src/lib/storage'
import { __resetDocstoreForTests } from '../src/lib/docstore'
import { __resetAsyncStorage } from './mocks/async-storage'
import { __fs, documentDirectory } from './mocks/file-system'

const BASE = 'http://192.168.0.10:47832'
const originalFetch = globalThis.fetch
const base = { videoId: 'v1', videoTitle: 't1', timestamp: 1, sentence: 's' }

function item(text: string, addedAt: number, extra: Partial<VocabItem> = {}): VocabItem {
  return { id: `${text}-${addedAt}`, text, translation: `tr:${text}`, ...base, addedAt, ...extra }
}

function respond(body: unknown, status = 200): void {
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(body), { status })) as typeof fetch
}

beforeEach(() => {
  __resetAsyncStorage()
  __fs.reset()
  __resetDocstoreForTests()
})

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

describe('validateSyncPayload', () => {
  it('顶层结构不对直接拒绝', () => {
    expect(() => validateSyncPayload(null)).toThrow(SyncPayloadError)
    expect(() => validateSyncPayload([])).toThrow(SyncPayloadError)
    expect(() => validateSyncPayload({ vocab: 'nope' })).toThrow(SyncPayloadError)
    expect(() => validateSyncPayload({ vocab: [], shadowing: {} })).toThrow(SyncPayloadError)
    expect(() => validateSyncPayload({ vocab: [], vocabTombstones: 'x' })).toThrow(SyncPayloadError)
    expect(() => validateSyncPayload({ version: 2, vocab: [] })).toThrow(SyncPayloadError)
  })

  it('坏条目丢弃，展示字段补默认值，墓碑过滤', () => {
    const r = validateSyncPayload({
      version: 1,
      vocab: [
        item('ok', 1),
        { id: 'x', text: 42, addedAt: 1 },
        { id: 'y', text: 'nan', addedAt: Number.NaN },
        { id: 'z', text: 'lvl', addedAt: 1, reviewLevel: 'high' },
        { id: 'w', text: 'minimal', addedAt: 5 },
        null
      ],
      shadowing: [
        { videoId: 'abcdefghijk', title: 'S', generatedAt: 1, items: [{ start: 0, dur: 1, text: 'hi' }, { text: 3 }] },
        { videoId: '../../etc', generatedAt: 1, items: [] },
        { videoId: 'abcdefghijk', generatedAt: 'x', items: [] }
      ],
      vocabTombstones: [{ key: 'gone', deletedAt: 9 }, { key: '', deletedAt: 1 }, { key: 'bad', deletedAt: 'x' }]
    })
    expect(r.vocab.map((v) => v.text)).toEqual(['ok', 'minimal'])
    expect(r.vocab[1]).toMatchObject({ translation: '', videoId: '', videoTitle: '', sentence: '', timestamp: 0 })
    expect(r.shadowing).toHaveLength(1)
    expect(r.shadowing[0].items).toEqual([{ start: 0, dur: 1, text: 'hi' }])
    expect(r.tombstones).toEqual([{ key: 'gone', deletedAt: 9 }])
  })
})

describe('pullFromDesktop', () => {
  it('载荷格式不对时本地数据完全不动', async () => {
    await vocabAdd({ ...base, text: 'apple', translation: '苹果' })
    const file = `${documentDirectory}ytensub-data/vocab.json`
    const before = __fs.files.get(file)
    respond({ version: 1, vocab: { apple: 1 }, shadowing: [] })
    await expect(pullFromDesktop(BASE, 'tok')).rejects.toBeInstanceOf(SyncPayloadError)
    expect(__fs.files.get(file)).toBe(before)
  })

  it('应用电脑端墓碑：删除时间之前加入的词被删，之后重新收藏的保留；墓碑落盘', async () => {
    await vocabAdd({ ...base, text: 'apple', translation: '苹果' })
    await vocabAdd({ ...base, text: 'pear', translation: '梨' })
    const local = await vocabList()
    const appleAdded = local.find((v) => v.text === 'apple')!.addedAt
    respond({
      version: 1,
      exportedAt: Date.now(),
      vocab: [item('desk', 10)],
      shadowing: [],
      vocabTombstones: [
        { key: 'apple', deletedAt: appleAdded + 1 },
        { key: 'pear', deletedAt: 1 } // 删除早于本地收藏：本地重新收藏胜出
      ]
    })
    const r = await pullFromDesktop(BASE, 'tok')
    expect(r.vocab).toBe(2)
    expect((await vocabList()).map((v) => v.text).sort()).toEqual(['desk', 'pear'])
    const snap = await vocabSnapshot()
    expect(snap.tombstones.map((t) => t.key).sort()).toEqual(['apple', 'pear'])
  })

  it('旧版电脑端不发墓碑也能正常合并', async () => {
    respond({ version: 1, exportedAt: 1, vocab: [item('desk', 10)], shadowing: [] })
    await pullFromDesktop(BASE, null)
    expect((await vocabList()).map((v) => v.text)).toEqual(['desk'])
    expect(await shadowingList()).toEqual([])
  })

  it('401（配对码已轮换）抛 SyncAuthError', async () => {
    respond({ error: 'pairing required' }, 401)
    await expect(pullFromDesktop(BASE, 'old-token')).rejects.toBeInstanceOf(SyncAuthError)
  })

  it('本地读取失败时不发起合并写入', async () => {
    __fs.files.set(`${documentDirectory}ytensub-data/vocab.json`, 'garbage')
    respond({ version: 1, vocab: [item('desk', 10)], shadowing: [] })
    await expect(pullFromDesktop(BASE, 'tok')).rejects.toThrow()
    expect(__fs.files.get(`${documentDirectory}ytensub-data/vocab.json`)).toBe('garbage')
  })
})

describe('pushToDesktop', () => {
  it('推送带上本地删除墓碑', async () => {
    await vocabAdd({ ...base, text: 'apple', translation: '苹果' })
    await vocabAdd({ ...base, text: 'pear', translation: '梨' })
    const apple = (await vocabList()).find((v) => v.text === 'apple')!
    await vocabRemove(apple.id)

    let sent: { version: number; vocab: VocabItem[]; vocabTombstones?: { key: string }[] } | null = null
    globalThis.fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body))
      return new Response(JSON.stringify({ ok: true, vocab: 1, shadowing: 0 }), { status: 200 })
    }) as unknown as typeof fetch

    const r = await pushToDesktop(BASE, 'tok')
    expect(r).toEqual({ vocab: 1, shadowing: 0 })
    expect(sent!.version).toBe(1)
    expect(sent!.vocab.map((v) => v.text)).toEqual(['pear'])
    expect(sent!.vocabTombstones?.map((t) => t.key)).toEqual(['apple'])
  })
})
