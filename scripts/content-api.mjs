import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 采集/发布内容用的环境：.env + 进程环境。
 * 刻意剔除 R2_* 发版凭据：采集端是常驻、可被后台远程触发的进程，不应持有能推送安装包的凭据
 * （发版凭据放 .env.release.local，只由 scripts/upload-release.mjs 读取）。
 */
/** @returns {Record<string, string | undefined>} */
export function readContentEnv() {
  /** @type {Record<string, string>} */
  const env = {}
  const envPath = path.join(root, '.env')
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.+)\s*$/.exec(line)
      if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, '')
    }
  }
  const merged = { ...env, ...process.env }
  for (const key of Object.keys(merged)) if (/^R2_/.test(key)) delete merged[key]
  return merged
}

/** 采集执行端令牌：优先最小权限的 PIPELINE_TOKEN，未配置时回退 ADMIN_TOKEN（兼容旧部署） */
export function pipelineToken(env) {
  return env.PIPELINE_TOKEN || env.ADMIN_TOKEN || ''
}

/** 带令牌的请求只允许发往 HTTPS（本机调试地址除外），避免令牌明文出网 */
export function assertSecureApiUrl(apiUrl, name = 'AUTH_API_URL') {
  const url = new URL(apiUrl)
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error(`${name} 必须使用 HTTPS（本机调试地址除外），否则令牌会明文传输`)
  }
  return url
}

export function createContentApi({ apiUrl, uploadToken, fetchFn = fetch }) {
  if (!apiUrl) throw new Error('缺少 AUTH_API_URL，请显式配置要发布的服务地址')
  const origin = assertSecureApiUrl(apiUrl)
  if (!uploadToken) throw new Error('缺少 CONTENT_UPLOAD_TOKEN（或 ADMIN_TOKEN），无法发布内容')
  const base = origin.href.replace(/\/$/, '')
  async function request(method, key, body) {
    if (!/^(?:content-db\.json|index\.json|increments\/inc-\d{13,16}\.json|cues\/[\w-]{11}\.json)$/.test(key)) {
      throw new Error('Invalid content key')
    }
    let response
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        response = await fetchFn(`${base}/admin/content/${key}`, {
          method, redirect: 'error',
          headers: { Authorization: `Bearer ${uploadToken}`, 'Content-Type': 'application/json' },
          body, signal: AbortSignal.timeout(60_000)
        })
      } catch (error) {
        // 连接重置/超时等网络异常同样退避重试：全量上传几百个对象时一次瞬断不该让整次发布失败
        if (attempt === 2) throw new Error(`Worker content ${method} ${key}: ${error?.name ?? 'network error'}`, { cause: error })
        await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt))
        continue
      }
      if (response.ok || response.status === 404 && method === 'GET') return response
      if (response.status !== 429 && response.status < 500 || attempt === 2) break
      await response.body?.cancel()
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt))
    }
    throw new Error(`Worker content ${method} ${key}: HTTP ${response.status}`)
  }
  return {
    async getJson(key, fallback) {
      const response = await request('GET', key)
      return response.status === 404 ? fallback : response.json()
    },
    async put(key, value) {
      const response = await request('PUT', key, JSON.stringify(value))
      return response.json()
    }
  }
}
