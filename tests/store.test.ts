import { describe, expect, it, vi } from 'vitest'
import { Store, type SecretCodec } from '../src/main/store'
import { REVIEW_INTERVALS_MS } from '../src/shared/types'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function makeStore(): { store: Store; file: string } {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'store-')), 'data.json')
  return { store: new Store(file), file }
}

describe('Store', () => {
  it('记住播放列表文件夹、去重，并兼容没有播放列表的旧数据', () => {
    const { store, file } = makeStore()
    try {
      expect(store.listLocalVideoFolders()).toEqual([])
      store.addLocalVideoFolder('D:/Shows/Season1')
      store.addLocalVideoFolder('D:/Shows/Season1')
      store.addLocalVideoFolder('D:/Shows/Season2')
      store.flush()
      const restored = new Store(file)
      expect(restored.listLocalVideoFolders()).toEqual(['D:/Shows/Season1', 'D:/Shows/Season2'])
      restored.removeLocalVideoFolder('D:/Shows/Season1')
      restored.flush()
      expect(new Store(file).listLocalVideoFolders()).toEqual(['D:/Shows/Season2'])

      const oldData = store.exportAll()
      delete oldData.localVideoFolders
      store.replaceAll(oldData)
      expect(store.listLocalVideoFolders()).toEqual([])
      store.flush()
    } finally {
      store.flush()
      fs.rmSync(path.dirname(file), { recursive: true, force: true })
    }
  })

  it('文件夹增删；删文件夹时收藏归为未分类', () => {
    const { store } = makeStore()
    const folder = store.addFolder('TED 演讲')
    expect(store.listFolders()).toHaveLength(1)

    store.addFavorite({ videoId: 'v1', title: 't', channel: 'c', thumbnail: '', folderId: folder.id })
    store.removeFolder(folder.id)
    expect(store.listFolders()).toHaveLength(0)
    expect(store.listFavorites()[0].folderId).toBeNull()
  })

  it('收藏按 videoId 去重更新；可移动分类', () => {
    const { store } = makeStore()
    store.addFavorite({ videoId: 'v1', title: 'a', channel: 'c', thumbnail: '', folderId: null })
    store.addFavorite({ videoId: 'v1', title: 'b', channel: 'c', thumbnail: '', folderId: null })
    expect(store.listFavorites()).toHaveLength(1)
    expect(store.listFavorites()[0].title).toBe('b')
    expect(store.isFavorite('v1')).toBe(true)

    const folder = store.addFolder('TED')
    store.moveFavorite('v1', folder.id)
    expect(store.listFavorites()[0].folderId).toBe(folder.id)
    store.moveFavorite('v1', null)
    expect(store.listFavorites()[0].folderId).toBeNull()
    store.moveFavorite('nope', folder.id) // 不存在静默忽略

    store.removeFavorite('v1')
    expect(store.isFavorite('v1')).toBe(false)
  })

  it('生词按词去重并更新来源', () => {
    const { store } = makeStore()
    const base = {
      translation: '你好',
      videoId: 'v1',
      videoTitle: 'Video One',
      timestamp: 10,
      sentence: 'hello world'
    }
    store.addVocab({ text: 'Hello', ...base })
    const updated = store.addVocab({ text: 'hello', ...base, videoId: 'v2', videoTitle: 'Video Two' })
    expect(store.listVocab()).toHaveLength(1)
    expect(updated.videoId).toBe('v2')
  })

  it('持久化：flush 后新实例能读到数据', () => {
    const { store, file } = makeStore()
    store.addVocab({
      text: 'persist',
      translation: '坚持',
      videoId: 'v1',
      videoTitle: 't',
      timestamp: 0,
      sentence: ''
    })
    store.flush()
    const store2 = new Store(file)
    expect(store2.listVocab()[0].text).toBe('persist')
  })

  it('settings 局部更新合并 llm 字段', () => {
    const { store } = makeStore()
    store.setSettings({ llm: { baseUrl: '', apiKey: 'k', model: 'm' } })
    store.setSettings({ enabledTranslators: ['local'] })
    const s = store.getSettings()
    expect(s.enabledTranslators).toEqual(['local'])
    expect(s.llm.apiKey).toBe('k')
  })

  it('损坏的数据文件回退到默认值', () => {
    const { file } = makeStore()
    fs.writeFileSync(file, 'not json', 'utf8')
    const store = new Store(file)
    expect(store.listVocab()).toEqual([])
    expect(store.getSettings().enabledTranslators).toContain('local')
  })

  it('跟读脚本按 videoId 存取', () => {
    const { store } = makeStore()
    expect(store.getShadowing('v1')).toBeNull()
    store.setShadowing({
      videoId: 'v1',
      title: 't',
      generatedAt: 1,
      items: [{ text: 'Hello there.', zh: '你好。', start: 1, dur: 2 }]
    })
    expect(store.getShadowing('v1')?.items).toHaveLength(1)
  })

  it('复习结算：写入等级并计算到期时间；越界等级被钳制', () => {
    const { store } = makeStore()
    const item = store.addVocab({
      text: 'word',
      translation: '词',
      videoId: 'v1',
      videoTitle: 't',
      timestamp: 0,
      sentence: ''
    })
    const before = Date.now()
    store.updateVocabReview(item.id, 2)
    const after = store.listVocab()[0]
    expect(after.reviewLevel).toBe(2)
    expect(after.reviewDue).toBeGreaterThanOrEqual(before + REVIEW_INTERVALS_MS[2])
    store.updateVocabReview(item.id, 99)
    expect(store.listVocab()[0].reviewLevel).toBe(REVIEW_INTERVALS_MS.length - 1)
    // 不存在的 id 静默忽略
    store.updateVocabReview('nope', 1)
  })

  it('复习结算记录当日统计：次数与认识数', () => {
    const { store } = makeStore()
    const item = store.addVocab({
      text: 'word',
      translation: '词',
      videoId: 'v1',
      videoTitle: 't',
      timestamp: 0,
      sentence: ''
    })
    store.updateVocabReview(item.id, 2) // 认识
    store.updateVocabReview(item.id, 0) // 不认识
    const d = new Date()
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    expect(store.getStats()[day]).toEqual({ reviewed: 2, known: 1 })
  })

  it('主文件损坏时从 .bak 恢复上一次完好的数据', () => {
    const { store, file } = makeStore()
    store.addVocab({
      text: 'backup',
      translation: '备份',
      videoId: 'v1',
      videoTitle: 't',
      timestamp: 0,
      sentence: ''
    })
    store.flush() // 第一次写：尚无 .bak
    store.addVocab({
      text: 'newer',
      translation: '更新',
      videoId: 'v2',
      videoTitle: 't',
      timestamp: 1,
      sentence: ''
    })
    store.flush() // 第二次写：.bak = 第一次的内容
    fs.writeFileSync(file, 'corrupted!!!', 'utf8')
    const store2 = new Store(file)
    expect(store2.listVocab().map((v) => v.text)).toEqual(['backup'])
  })
})

describe('Store 敏感字段与删除标记', () => {
  // 假 codec：可逆编码，模拟 safeStorage 的异步 API
  const codec: SecretCodec = {
    encrypt: async (plain: string) => Buffer.from('sealed:' + plain).toString('base64'),
    decrypt: async (encoded: string) => {
      const raw = Buffer.from(encoded, 'base64').toString()
      if (!raw.startsWith('sealed:')) throw new Error('foreign key')
      return { plain: raw.slice('sealed:'.length), reencrypt: false }
    }
  }
  const word = (text: string) => ({
    text,
    translation: 't',
    videoId: 'v1',
    videoTitle: 't',
    timestamp: 0,
    sentence: ''
  })

  it('API Key 与账号 token 落盘加密，读回解密；旧版明文数据照常读取', async () => {
    const { file } = makeStore()
    fs.writeFileSync(file, JSON.stringify({ settings: { llm: { apiKey: 'sk-legacy' } }, auth: { email: 'a@b.c', token: 'tok-legacy' } }))
    const store = await Store.open(file, codec)
    expect(store.getSettings().llm.apiKey).toBe('sk-legacy')
    store.setSettings({ openSubtitlesApiKey: 'os-key' })
    await store.flushSettled()
    const disk = fs.readFileSync(file, 'utf8')
    expect(disk).not.toContain('sk-legacy')
    expect(disk).not.toContain('tok-legacy')
    expect(disk).not.toContain('os-key')
    expect(disk).toContain('enc:v1:')
    const restored = await Store.open(file, codec)
    expect(restored.getSettings().llm.apiKey).toBe('sk-legacy')
    expect(restored.getSettings().openSubtitlesApiKey).toBe('os-key')
    expect(restored.getAuth()).toEqual({ email: 'a@b.c', token: 'tok-legacy' })
  })

  it('暂不可解密时保留密文不清空；别处来的密文解不开才按未配置处理', async () => {
    const { file } = makeStore()
    const store = await Store.open(file, codec)
    store.setSettings({ llm: { ...store.getSettings().llm, apiKey: 'sk-1' } })
    await store.flushSettled()
    const unavailable = await Store.open(file, { encrypt: async () => null, decrypt: async () => null })
    unavailable.setSettings({ proxy: 'x' })
    await unavailable.flushSettled()
    expect((await Store.open(file, codec)).getSettings().llm.apiKey).toBe('sk-1')

    const foreign = await Store.open(file, {
      encrypt: codec.encrypt,
      decrypt: async () => {
        throw new Error('bad')
      }
    })
    expect(foreign.getSettings().llm.apiKey).toBe('')
  })

  it('定时落盘等加密完成再写；退出时加密未完成则沿用上次密文，绝不写明文', async () => {
    vi.useFakeTimers()
    try {
      const { file } = makeStore()
      let release: () => void = () => {}
      let slow = false
      const gated: SecretCodec = {
        encrypt: async (plain) => {
          if (slow) await new Promise<void>((resolve) => (release = resolve))
          return codec.encrypt(plain)
        },
        decrypt: codec.decrypt
      }
      const store = await Store.open(file, gated)
      store.setSettings({ llm: { ...store.getSettings().llm, apiKey: 'sk-old' } })
      await vi.runAllTimersAsync()
      expect(fs.readFileSync(file, 'utf8')).toContain('enc:v1:')

      slow = true
      store.setSettings({ llm: { ...store.getSettings().llm, apiKey: 'sk-new' } })
      await vi.advanceTimersByTimeAsync(400)
      // 防抖到期但加密未完成：不落盘明文
      expect(fs.readFileSync(file, 'utf8')).not.toContain('sk-new')
      // 此时退出：强制落盘沿用旧密文
      store.flush()
      expect(fs.readFileSync(file, 'utf8')).not.toContain('sk-new')
      expect((await Store.open(file, codec)).getSettings().llm.apiKey).toBe('sk-old')

      // 加密完成后自动补写新密文
      release()
      await vi.runAllTimersAsync()
      const disk = fs.readFileSync(file, 'utf8')
      expect(disk).not.toContain('sk-new')
      expect((await Store.open(file, codec)).getSettings().llm.apiKey).toBe('sk-new')
    } finally {
      vi.useRealTimers()
    }
  })

  it('系统密钥轮换（reencrypt）后重新加密落盘', async () => {
    const { file } = makeStore()
    const v1 = await Store.open(file, codec)
    v1.setSettings({ openSubtitlesApiKey: 'os-rot' })
    await v1.flushSettled()
    // 新密钥加的密文带不同标记，便于确认确实改写了
    const rotating: SecretCodec = {
      encrypt: async (plain) => Buffer.from('sealed:' + plain).toString('base64') + '#k2',
      decrypt: async (encoded) => {
        const result = await codec.decrypt(encoded.replace(/#k2$/, ''))
        return result && { ...result, reencrypt: !encoded.endsWith('#k2') }
      }
    }
    const v2 = await Store.open(file, rotating)
    expect(v2.getSettings().openSubtitlesApiKey).toBe('os-rot')
    await v2.flushSettled()
    expect(fs.readFileSync(file, 'utf8')).toContain('#k2')
    expect((await Store.open(file, rotating)).getSettings().openSubtitlesApiKey).toBe('os-rot')
  })

  it('备份导出不含密钥、会话与权益缓存', () => {
    const { store } = makeStore()
    store.setSettings({ openSubtitlesApiKey: 'os', llm: { ...store.getSettings().llm, apiKey: 'sk' } })
    store.setAuth({ email: 'a@b.c', token: 'tok' })
    const backup = store.exportForBackup()
    expect(backup.settings.llm.apiKey).toBe('')
    expect(backup.settings.openSubtitlesApiKey).toBe('')
    expect(backup.auth).toBeNull()
    expect(backup.entitlement).toBeNull()
    expect(store.getSettings().llm.apiKey).toBe('sk')
  })

  it('删除生词记录删除标记，重新添加后不受旧标记影响', () => {
    const { store, file } = makeStore()
    const added = store.addVocab(word('Gone'))
    store.removeVocab(added.id)
    expect(store.listVocabTombstones().map((t) => t.key)).toEqual(['gone'])
    store.flush()
    expect(new Store(file).listVocabTombstones()).toHaveLength(1)
  })
})
