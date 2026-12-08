import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { loadReleaseConfig } from './client-config.mjs'
import { syncAndroidVersion } from './android-version.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { apiUrl } = loadReleaseConfig(root)
if (process.argv[2] === 'run:android') {
  // 原生工程不进 git，版本号不会跟着 app.json 走：构建前同步
  const synced = syncAndroidVersion(path.join(root, 'mobile'))
  if (synced) {
    const note = synced.changed ? '已写入 mobile/android/app/build.gradle' : 'build.gradle 已是该版本'
    console.log(`Android 版本 ${synced.versionName}（versionCode ${synced.versionCode}）：${note}`)
  }
}
const result = spawnSync(process.execPath, [path.join(root, 'mobile/node_modules/expo/bin/cli'), ...process.argv.slice(2)], {
  cwd: path.join(root, 'mobile'),
  env: { ...process.env, EXPO_PUBLIC_YTENSUB_API_URL: apiUrl },
  stdio: 'inherit'
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
