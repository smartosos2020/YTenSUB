import crypto from 'node:crypto'
import http from 'node:http'
import os from 'node:os'
import { Store } from './store'
import { ShadowingScript, VocabItem } from '../shared/types'
import {
  VocabTombstone,
  mergeShadowing,
  mergeVocabWithTombstones,
  normalizeTombstones
} from '../shared/sync-merge'

export { mergeShadowing, mergeVocab } from '../shared/sync-merge'

/**
 * 同步载荷：生词本 + 跟读脚本（设置/字幕缓存不同步，前者各端独立，后者可重建）。
 * vocabTombstones 为可选字段（旧客户端不发也能用），用于把删除同步到对端。
 */
export interface SyncPayload {
  version: number
  exportedAt: number
  vocab: VocabItem[]
  shadowing: ShadowingScript[]
  vocabTombstones?: VocabTombstone[]
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** 对端数据不可信：只收结构完整的生词，坏条目丢弃，不让它进入合并与落盘 */
export function sanitizeIncomingVocab(value: unknown): VocabItem[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is VocabItem => {
    if (!v || typeof v !== 'object') return false
    const item = v as Partial<VocabItem>
    return (
      typeof item.text === 'string' &&
      item.text.trim().length > 0 &&
      item.text.length <= 200 &&
      typeof item.id === 'string' &&
      finite(item.addedAt) &&
      (item.reviewLevel === undefined || finite(item.reviewLevel)) &&
      (item.reviewDue === undefined || finite(item.reviewDue))
    )
  })
}

export function sanitizeIncomingShadowing(value: unknown): ShadowingScript[] {
  if (!Array.isArray(value)) return []
  return value.filter((s): s is ShadowingScript => {
    if (!s || typeof s !== 'object') return false
    const script = s as Partial<ShadowingScript>
    return (
      typeof script.videoId === 'string' &&
      /^[\w-]{11}$/.test(script.videoId) &&
      finite(script.generatedAt) &&
      Array.isArray(script.items)
    )
  })
}

export const SYNC_PORT = 47832

/** 虚拟网卡（Hyper-V/WSL/Docker/虚拟机/VPN 隧道）：手机通常连不到，排在最后 */
const VIRTUAL_ADAPTER = /vethernet|virtual|vmware|vbox|virtualbox|hyper-v|wsl|docker|vpn|tap|tun|tailscale|zerotier|loopback|bluetooth|蓝牙/i
const PHYSICAL_ADAPTER = /wi-?fi|wlan|wireless|无线|ethernet|以太网|^en\d|^eth\d|^wl/i

function privateRank(address: string): number {
  if (address.startsWith('192.168.')) return 3
  if (address.startsWith('10.')) return 2
  const m = /^172\.(\d+)\./.exec(address)
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return 2
  if (address.startsWith('169.254.')) return -5 // 链路本地：没拿到 DHCP 地址
  return 0
}

/**
 * 给候选网卡打分：私有网段 + 物理网卡（Wi-Fi/以太网）优先，虚拟网卡与链路本地地址垫底。
 * Windows 装了 Hyper-V/WSL/VPN 时第一个非回环地址常是虚拟网卡，手机扫码会连不上。
 */
export function pickLanAddress(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>
): string | null {
  let best: { address: string; score: number } | null = null
  for (const [name, infos] of Object.entries(interfaces)) {
    for (const info of infos ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue
      let score = privateRank(info.address) * 10
      if (VIRTUAL_ADAPTER.test(name)) score -= 50
      else if (PHYSICAL_ADAPTER.test(name)) score += 5
      if (!best || score > best.score) best = { address: info.address, score }
    }
  }
  return best?.address ?? null
}

/** 取局域网 IPv4 地址 */
export function lanAddress(): string | null {
  return pickLanAddress(os.networkInterfaces())
}

export interface SyncServer {
  ip: string
  port: number
  token: string
  close: () => void
}

function tokenMatches(authHeader: string | undefined, token: string): boolean {
  const expected = Buffer.from(`Bearer ${token}`, 'utf8')
  const actual = Buffer.from(authHeader ?? '', 'utf8')
  if (actual.length !== expected.length) return false
  return crypto.timingSafeEqual(actual, expected)
}

/**
 * 局域网同步服务：开启后手机端可拉取（GET /export）/推送（POST /import）。
 * 仅监听局域网，数据不加密（家庭网络场景）；服务随关闭动作/退出应用停止。
 */
export function startSyncServer(store: Store, token: string): Promise<SyncServer | null> {
  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }
    if (!tokenMatches(req.headers.authorization, token)) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'pairing required' }))
      return
    }
    if (req.method === 'GET' && req.url === '/export') {
      const payload: SyncPayload = {
        version: 1,
        exportedAt: Date.now(),
        vocab: store.listVocab(),
        shadowing: store.listShadowing(),
        vocabTombstones: store.listVocabTombstones()
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(payload))
      return
    }
    if (req.method === 'POST' && req.url === '/import') {
      // body 累加上限 10MB：超限直接 413 并销毁连接，防局域网内恶意/异常大请求撑爆内存
      const MAX_BODY = 10 * 1024 * 1024
      let body = ''
      let tooLarge = false
      req.on('data', (c: Buffer) => {
        if (tooLarge) return
        body += c
        if (body.length > MAX_BODY) {
          tooLarge = true
          res.writeHead(413)
          res.end('payload too large')
          req.destroy()
        }
      })
      req.on('error', () => {
        // 连接层错误兜底：无 error 监听进程会因 unhandled error 崩掉
        tooLarge = true
      })
      req.on('end', () => {
        if (tooLarge) return
        try {
          const payload = JSON.parse(body) as Partial<SyncPayload> | null
          if (!payload || typeof payload !== 'object') throw new Error('bad payload')
          // 字段校验：坏条目直接丢弃，避免 merge/落盘链路因 undefined 字段崩掉
          const inVocab = sanitizeIncomingVocab(payload.vocab)
          const inShadowing = sanitizeIncomingShadowing(payload.shadowing)
          const inTombstones = normalizeTombstones(payload.vocabTombstones)
          const { vocab, tombstones } = mergeVocabWithTombstones(
            store.listVocab(),
            inVocab,
            store.listVocabTombstones(),
            inTombstones
          )
          const shadowing = mergeShadowing(store.listShadowing(), inShadowing)
          // 经 replaceAll 落盘：复用现有的备份/写盘链路
          const data = store.exportAll()
          data.vocab = vocab
          data.vocabTombstones = tombstones
          data.shadowing = Object.fromEntries(shadowing.map((s) => [s.videoId, s]))
          store.replaceAll(data)
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true, vocab: vocab.length, shadowing: shadowing.length }))
        } catch {
          res.writeHead(400)
          res.end('bad payload')
        }
      })
      return
    }
    res.writeHead(404)
    res.end()
  })

  return new Promise((resolve) => {
    server.on('error', () => resolve(null))
    server.listen(SYNC_PORT, '0.0.0.0', () => {
      const ip = lanAddress()
      if (!ip) {
        server.close()
        resolve(null)
        return
      }
      resolve({ ip, port: SYNC_PORT, token, close: () => server.close() })
    })
  })
}
