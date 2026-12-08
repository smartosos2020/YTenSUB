import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { loadClientConfig, loadReleaseConfig } from './client-config.mjs'
import { syncDesktopVersion } from './package-version.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const official = process.argv.includes('--official')
const config = official ? loadReleaseConfig(root) : loadClientConfig('production', root)
if (official) {
  // 桌面端版本以 package.json 为准：官方构建前同步到 package-lock.json
  const synced = syncDesktopVersion(root)
  const note = synced.changed.length > 0 ? `已同步 ${synced.changed.join('、')}，记得提交` : 'package-lock.json 已一致'
  console.log(`桌面端版本 ${synced.versionName}：${note}`)
}
const env = { ...process.env, YTENSUB_API_URL: config.apiUrl, YTENSUB_UPDATE_URL: config.updateUrl }

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

if (!process.env.npm_execpath) throw new Error('Run this script using npm run dist or npm run dist:official')
run([process.env.npm_execpath, 'run', 'build'])
run([path.join(root, 'node_modules/electron-builder/cli.js'), '--config', 'electron-builder.config.cjs'])
