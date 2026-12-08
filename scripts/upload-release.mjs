/**
 * 发版产物上传到 Cloudflare R2（S3 兼容），替代原 GitHub Releases 分发：
 *   releases/latest.yml               electron-updater 的更新清单（no-cache，必须及时生效）
 *   releases/<name>.exe / .blockmap   带版本号的安装包与增量块图（不可变，长缓存）
 *   releases/YTenSUB-Setup-latest.exe 固定名副本，给 README 的永久下载链接（内容会变，no-cache）
 *
 * 由 npm run release 在 electron-builder 打包后调用；缺 R2 配置静默跳过。
 * 上传前校验：latest.yml 版本 = package.json 版本、安装包 sha512/size 与 latest.yml 一致、
 * 已发布的同版本对象内容不同则拒绝覆盖（已安装该版本的用户永远收不到被覆盖的新包）。
 * 上传后回读公开地址的 latest.yml 校验版本号与本地一致。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { parseEnv } from 'node:util'
import { loadReleaseConfig } from './client-config.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(__dirname, '..')
const PREFIX = 'releases'
const FIXED_NAME = 'YTenSUB-Setup-latest.exe'
const R2_KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET']

function readEnvFile(filename) {
  return fs.existsSync(filename) ? parseEnv(fs.readFileSync(filename, 'utf8')) : {}
}

/**
 * R2 写凭据优先读只在发版时加载的 .env.release.local；.env 会被常驻的采集执行端读取，
 * 放在那里意味着采集机被攻破就能向全部桌面用户推送安装包。旧配置仍兼容，但会提示迁移。
 */
export function readR2Config(dir = root, env = process.env) {
  const release = readEnvFile(path.join(dir, '.env.release.local'))
  const legacy = readEnvFile(path.join(dir, '.env'))
  const config = {}
  let fromLegacy = false
  for (const key of R2_KEYS) {
    const value = env[key] || release[key] || legacy[key]
    if (!env[key] && !release[key] && legacy[key]) fromLegacy = true
    if (value) config[key] = value
  }
  return { config, complete: R2_KEYS.every((key) => config[key]), fromLegacy }
}

export function parseVersion(ymlText) {
  const m = /^version:\s*(.+)$/m.exec(ymlText)
  return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''
}

function topLevel(ymlText, field) {
  const m = new RegExp(`^${field}:\\s*(.+)$`, 'm').exec(ymlText)
  return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''
}

/** files 列表里与安装包同名条目的 size（electron-updater 用它校验下载） */
function fileEntrySize(ymlText, name) {
  const lines = ymlText.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const url = /^\s*-\s*url:\s*(.+)$/.exec(lines[i])?.[1]?.trim().replace(/^['"]|['"]$/g, '')
    if (url !== name) continue
    for (let j = i + 1; j < lines.length && !/^\s*-\s/.test(lines[j]) && /^\s/.test(lines[j]); j++) {
      const size = /^\s*size:\s*(\d+)\s*$/.exec(lines[j])?.[1]
      if (size) return Number(size)
    }
  }
  return null
}

export function sha512Base64(filePath) {
  return crypto.createHash('sha512').update(fs.readFileSync(filePath)).digest('base64')
}

/**
 * 发版产物一致性校验：防止把本地自用包（npm run dist 不生成 latest.yml，会留下上次官方构建的清单）
 * 当作官方版本上传，导致所有客户端因 sha512 不符而更新失败。
 */
export function verifyReleaseArtifacts({ ymlText, dist, packageVersion }) {
  const version = parseVersion(ymlText)
  if (!version) throw new Error('latest.yml 里解析不到版本号')
  if (version !== packageVersion) {
    throw new Error(`latest.yml 版本 ${version} 与 package.json 版本 ${packageVersion} 不一致——请重新 npm run dist:official`)
  }
  const installer = `YTenSUB Setup ${version}.exe`
  const installerPath = path.join(dist, installer)
  if (!fs.existsSync(installerPath)) throw new Error(`dist/${installer} 不存在——先 npm run dist:official 打包`)
  if (topLevel(ymlText, 'path') !== installer) throw new Error(`latest.yml 的 path 不是 ${installer}`)
  const expectedSha = topLevel(ymlText, 'sha512')
  const actualSha = sha512Base64(installerPath)
  if (!expectedSha || expectedSha !== actualSha) {
    throw new Error(`${installer} 的 sha512 与 latest.yml 不一致：安装包可能被非官方构建覆盖，请重新 npm run dist:official`)
  }
  const expectedSize = fileEntrySize(ymlText, installer)
  const actualSize = fs.statSync(installerPath).size
  if (expectedSize !== null && expectedSize !== actualSize) {
    throw new Error(`${installer} 大小 ${actualSize} 与 latest.yml 记录的 ${expectedSize} 不一致`)
  }
  return { version, installer, installerPath }
}

/** Windows 上检查 Authenticode 签名状态；路径经环境变量传入，不拼进命令行 */
function signatureStatus(filePath) {
  if (process.platform !== 'win32') return 'Unknown'
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', '(Get-AuthenticodeSignature -LiteralPath $env:YTS_SIGN_TARGET).Status'],
    { env: { ...process.env, YTS_SIGN_TARGET: filePath }, encoding: 'utf8', timeout: 30_000, windowsHide: true }
  )
  return r.status === 0 ? String(r.stdout).trim() || 'Unknown' : 'Unknown'
}

function md5Hex(filePath) {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex')
}

async function main() {
  const { config, complete, fromLegacy } = readR2Config()
  if (!complete) {
    console.log('R2 未配置（.env.release.local 缺 R2_*），跳过上传')
    return
  }
  if (fromLegacy) {
    console.warn('提示：R2 凭据仍在 .env 中。请移到 .env.release.local（只在发版时读取），并从 .env 删除，避免常驻的采集执行端持有发版凭据。')
  }

  const { updateUrl } = loadReleaseConfig(root)
  if (new URL(updateUrl).pathname !== `/${PREFIX}`) throw new Error('Release upload requires an update URL ending in /releases')

  const dist = path.join(root, 'dist')
  const ymlPath = path.join(dist, 'latest.yml')
  if (!fs.existsSync(ymlPath)) {
    console.error('dist/latest.yml 不存在——先 npm run dist:official 打包')
    process.exitCode = 1
    return
  }
  const packageVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
  const { version: localVersion, installer, installerPath } = verifyReleaseArtifacts({
    ymlText: fs.readFileSync(ymlPath, 'utf8'),
    dist,
    packageVersion
  })
  const binaries = [installer, `${installer}.blockmap`].filter((f) => fs.existsSync(path.join(dist, f)))

  const signature = signatureStatus(installerPath)
  if (signature !== 'Valid') {
    const message = `安装包 Authenticode 签名状态：${signature}。未签名的安装包会触发 SmartScreen 警告，且自动更新的安全性只依赖 R2 凭据。`
    if (process.env.YTENSUB_REQUIRE_SIGNED === '1') throw new Error(message)
    console.warn('警告：' + message + '（设置 YTENSUB_REQUIRE_SIGNED=1 可强制要求签名）')
  }

  // 校验全部通过才建客户端、碰网络
  const require2 = createRequire(import.meta.url)
  const { S3Client, PutObjectCommand, HeadObjectCommand } = require2('@aws-sdk/client-s3')
  const s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${config.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.R2_ACCESS_KEY_ID, secretAccessKey: config.R2_SECRET_ACCESS_KEY }
  })
  const put = (Key, filePath, cacheControl) =>
    s3.send(
      new PutObjectCommand({
        Bucket: config.R2_BUCKET,
        Key,
        Body: fs.readFileSync(filePath),
        ContentType: Key.endsWith('.yml') ? 'text/yaml' : 'application/octet-stream',
        CacheControl: cacheControl
      })
    )
  /** 带版本号的对象不可变：已存在且内容相同则跳过（失败重试幂等），内容不同则拒绝覆盖 */
  const putImmutable = async (Key, filePath) => {
    try {
      const head = await s3.send(new HeadObjectCommand({ Bucket: config.R2_BUCKET, Key }))
      const remoteEtag = String(head.ETag ?? '').replace(/"/g, '')
      if (remoteEtag && remoteEtag === md5Hex(filePath)) {
        console.log(`已存在且内容一致，跳过：${Key}`)
        return
      }
      throw new Error(`${Key} 已发布且内容不同：已发布的版本不可覆盖，请提升 package.json 版本号后重新打包`)
    } catch (error) {
      const status = error?.$metadata?.httpStatusCode
      if (status !== 404 && error?.name !== 'NotFound') throw error
    }
    await put(Key, filePath, 'public, max-age=86400, immutable')
  }

  for (const f of binaries) await putImmutable(`${PREFIX}/${f}`, path.join(dist, f))
  await put(`${PREFIX}/${FIXED_NAME}`, installerPath, 'no-cache')
  // 更新清单最后上传，避免客户端在安装包可下载前发现新版本。
  await put(`${PREFIX}/latest.yml`, ymlPath, 'no-cache')

  // 回读校验：公开地址应立刻能拿到刚传的 latest.yml，且版本与本地一致
  const res = await fetch(`${updateUrl}/latest.yml`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`回读 latest.yml 失败：HTTP ${res.status}`)
  const remoteVersion = parseVersion(await res.text())
  console.log(`已上传 releases/：latest.yml + ${binaries.length} 个产物 + 固定名副本 ${FIXED_NAME}（源：${installer}）`)
  console.log(
    `回读校验：${updateUrl}/latest.yml → version ${remoteVersion}` +
      `（本地 ${localVersion}）${remoteVersion === localVersion ? '，一致' : '，不一致！'}`
  )
  if (remoteVersion !== localVersion) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('上传失败：', e?.message ?? e)
    process.exitCode = 1
  })
}
