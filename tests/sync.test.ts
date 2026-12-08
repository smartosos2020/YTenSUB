import { describe, expect, it } from 'vitest'
import type { NetworkInterfaceInfo } from 'node:os'
import { pickLanAddress, sanitizeIncomingShadowing, sanitizeIncomingVocab } from '../src/main/sync'
import {
  addTombstone,
  applyTombstones,
  mergeTombstones,
  mergeVocabWithTombstones,
  normalizeTombstones,
  MAX_VOCAB_TOMBSTONES
} from '../src/shared/sync-merge'

const nic = (address: string): NetworkInterfaceInfo => ({
  address,
  family: 'IPv4',
  internal: false,
  netmask: '255.255.255.0',
  mac: '00:00:00:00:00:00',
  cidr: null
})

describe('pickLanAddress', () => {
  it('物理网卡的私有地址优先于 Hyper-V/WSL/VPN 虚拟网卡', () => {
    expect(
      pickLanAddress({
        'vEthernet (WSL)': [nic('172.28.160.1')],
        'VMware Network Adapter VMnet8': [nic('192.168.88.1')],
        WLAN: [nic('192.168.1.23')]
      })
    ).toBe('192.168.1.23')
  })

  it('链路本地地址垫底，回环与 IPv6 忽略，没有候选返回 null', () => {
    expect(pickLanAddress({ 以太网: [nic('169.254.3.4')], WLAN: [nic('10.0.0.8')] })).toBe('10.0.0.8')
    expect(pickLanAddress({ lo: [{ ...nic('127.0.0.1'), internal: true }] })).toBeNull()
  })
})

describe('同步载荷校验', () => {
  it('丢弃缺字段或类型不对的生词与跟读脚本', () => {
    const vocab = sanitizeIncomingVocab([
      { id: '1', text: 'ok', addedAt: 1 },
      { id: '2', text: '', addedAt: 1 },
      { id: '3', text: 'bad', addedAt: 'x' },
      null,
      'str'
    ])
    expect(vocab.map((v) => v.text)).toEqual(['ok'])
    expect(sanitizeIncomingVocab({ not: 'array' })).toEqual([])
    const scripts = sanitizeIncomingShadowing([
      { videoId: 'abcdefghijk', generatedAt: 1, items: [] },
      { videoId: '../x', generatedAt: 1, items: [] }
    ])
    expect(scripts).toHaveLength(1)
  })
})

describe('删除标记合并', () => {
  const v = (text: string, addedAt: number) => ({ id: text + addedAt, text, addedAt })

  it('对端删除的词不会被合并回来；删除之后重新添加的词保留', () => {
    const { vocab, tombstones } = mergeVocabWithTombstones(
      [v('apple', 10), v('pear', 10)],
      [v('banana', 20)],
      [],
      [{ key: 'apple', deletedAt: 15 }, { key: 'pear', deletedAt: 5 }]
    )
    expect(vocab.map((x) => x.text).sort()).toEqual(['banana', 'pear'])
    expect(tombstones.map((t) => t.key).sort()).toEqual(['apple', 'pear'])
  })

  it('同词标记取最晚删除时间，非法标记丢弃，总数有上限', () => {
    expect(mergeTombstones([{ key: 'A', deletedAt: 1 }], [{ key: 'a ', deletedAt: 3 }])).toEqual([
      { key: 'a', deletedAt: 3 }
    ])
    expect(normalizeTombstones([{ key: 'x', deletedAt: 1 }, { key: 1 }, null, { key: 'y', deletedAt: NaN }])).toEqual([
      { key: 'x', deletedAt: 1 }
    ])
    const many = Array.from({ length: MAX_VOCAB_TOMBSTONES + 10 }, (_, i) => ({ key: 'w' + i, deletedAt: i }))
    expect(mergeTombstones(many, [])).toHaveLength(MAX_VOCAB_TOMBSTONES)
    expect(applyTombstones([v('w', 5)], addTombstone([], 'W', 5))).toEqual([])
  })
})
