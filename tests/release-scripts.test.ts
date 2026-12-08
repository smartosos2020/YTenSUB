import { describe, expect, it, vi } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// scripts/ 是无类型声明的 .mjs：与 pipeline-runner.test.ts 一样按 URL 动态导入并声明用到的形状
const scriptUrl = (name: string) => pathToFileURL(path.resolve(__dirname, '../scripts', name)).href
const { readR2Config, verifyReleaseArtifacts } = (await import(scriptUrl('upload-release.mjs'))) as {
  readR2Config: (dir: string, env: Record<string, string>) => { complete: boolean; fromLegacy: boolean }
  verifyReleaseArtifacts: (o: { ymlText: string; dist: string; packageVersion: string }) => { installer: string }
}
const { childEnv } = (await import(scriptUrl('pipeline-runner.mjs'))) as {
  childEnv: (parent: Record<string, string>, env: Record<string, string>, jobId: string) => Record<string, string>
}
const { assertSecureApiUrl, createContentApi, pipelineToken } = (await import(scriptUrl('content-api.mjs'))) as {
  assertSecureApiUrl: (url: string) => URL
  pipelineToken: (env: Record<string, string>) => string
  createContentApi: (o: { apiUrl: string; uploadToken: string; fetchFn: typeof fetch }) => {
    put: (key: string, value: unknown) => Promise<unknown>
  }
}

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'release-'))
}

function writeRelease(dist: string, version: string, bytes: Buffer, overrides: { sha?: string; size?: number } = {}) {
  const name = `YTenSUB Setup ${version}.exe`
  fs.writeFileSync(path.join(dist, name), bytes)
  const sha = overrides.sha ?? crypto.createHash('sha512').update(bytes).digest('base64')
  const size = overrides.size ?? bytes.length
  return `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sha}\n    size: ${size}\npath: ${name}\nsha512: ${sha}\nreleaseDate: '2026-12-08T00:00:00.000Z'\n`
}

describe('upload-release 发版产物校验', () => {
  it('版本、sha512、size 全部一致才放行', () => {
    const dist = tempDir()
    const yml = writeRelease(dist, '1.2.3', Buffer.from('official build'))
    expect(verifyReleaseArtifacts({ ymlText: yml, dist, packageVersion: '1.2.3' }).installer).toBe('YTenSUB Setup 1.2.3.exe')
  })

  it('安装包被本地自用构建覆盖（sha512 不符）时拒绝上传', () => {
    const dist = tempDir()
    const yml = writeRelease(dist, '1.2.3', Buffer.from('official build'))
    fs.writeFileSync(path.join(dist, 'YTenSUB Setup 1.2.3.exe'), 'local unofficial build')
    expect(() => verifyReleaseArtifacts({ ymlText: yml, dist, packageVersion: '1.2.3' })).toThrow('sha512')
  })

  it('latest.yml 版本与 package.json 不一致、size 不符时拒绝', () => {
    const dist = tempDir()
    const yml = writeRelease(dist, '1.2.3', Buffer.from('x'))
    expect(() => verifyReleaseArtifacts({ ymlText: yml, dist, packageVersion: '1.2.4' })).toThrow('不一致')
    const bad = writeRelease(dist, '1.2.3', Buffer.from('x'), { size: 999 })
    expect(() => verifyReleaseArtifacts({ ymlText: bad, dist, packageVersion: '1.2.3' })).toThrow('大小')
  })

  it('R2 凭据优先读 .env.release.local，仍在 .env 时标记需迁移', () => {
    const dir = tempDir()
    const keys = 'R2_ACCOUNT_ID=a\nR2_ACCESS_KEY_ID=b\nR2_SECRET_ACCESS_KEY=c\nR2_BUCKET=d\n'
    fs.writeFileSync(path.join(dir, '.env'), keys)
    expect(readR2Config(dir, {})).toMatchObject({ complete: true, fromLegacy: true })
    fs.writeFileSync(path.join(dir, '.env.release.local'), keys)
    expect(readR2Config(dir, {})).toMatchObject({ complete: true, fromLegacy: false })
  })
})

describe('采集执行端凭据隔离', () => {
  it('子进程只拿到白名单变量，有 PIPELINE_TOKEN 时不下发 ADMIN_TOKEN', () => {
    const env = childEnv(
      { PATH: '/bin', SystemRoot: 'C:\\Windows', R2_SECRET_ACCESS_KEY: 'leak', AWS_SECRET: 'leak', APPDATA: 'x' },
      { YOUTUBE_API_KEY: 'yt', AUTH_API_URL: 'https://api', PIPELINE_TOKEN: 'pipe', ADMIN_TOKEN: 'admin', R2_BUCKET: 'leak' },
      'job-1'
    )
    expect(env).toEqual({
      PATH: '/bin',
      SystemRoot: 'C:\\Windows',
      APPDATA: 'x',
      YOUTUBE_API_KEY: 'yt',
      AUTH_API_URL: 'https://api',
      PIPELINE_TOKEN: 'pipe',
      PIPELINE_JOB_ID: 'job-1'
    })
  })

  it('PIPELINE_TOKEN 优先；令牌只发往 HTTPS 或本机', () => {
    expect(pipelineToken({ PIPELINE_TOKEN: 'p', ADMIN_TOKEN: 'a' })).toBe('p')
    expect(pipelineToken({ ADMIN_TOKEN: 'a' })).toBe('a')
    expect(() => assertSecureApiUrl('http://api.example.com')).toThrow('HTTPS')
    expect(assertSecureApiUrl('http://127.0.0.1:8787').hostname).toBe('127.0.0.1')
  })

  it('内容接口遇到网络异常会退避重试', async () => {
    vi.useFakeTimers()
    try {
      const fetchFn = vi
        .fn()
        .mockRejectedValueOnce(new TypeError('fetch failed'))
        .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
      const api = createContentApi({ apiUrl: 'https://api.example', uploadToken: 't', fetchFn })
      const pending = api.put('index.json', { latest: 1, increments: [] })
      await vi.runAllTimersAsync()
      await expect(pending).resolves.toEqual({ ok: true })
      expect(fetchFn).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
