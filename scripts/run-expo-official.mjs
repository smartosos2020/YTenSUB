import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { loadReleaseConfig } from './client-config.mjs'
import { syncAndroidVersion, syncPackageVersion } from './mobile-version.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { apiUrl } = loadReleaseConfig(root)
if (process.argv[2] === 'run:android') {
  // 版本号以 app.json 为准：构建前同步到原生工程（不进 git）和 package.json / package-lock.json
  const mobileDir = path.join(root, 'mobile')
  const native = syncAndroidVersion(mobileDir)
  if (native) {
    const note = native.changed ? '已写入 mobile/android/app/build.gradle' : 'build.gradle 已是该版本'
    console.log(`Android 版本 ${native.versionName}（versionCode ${native.versionCode}）：${note}`)
  }
  const pkg = syncPackageVersion(mobileDir)
  if (pkg.changed.length > 0) {
    console.log(`已把 mobile/${pkg.changed.join('、mobile/')} 的版本改为 ${pkg.versionName}，记得提交`)
  }
}
const result = spawnSync(process.execPath, [path.join(root, 'mobile/node_modules/expo/bin/cli'), ...process.argv.slice(2)], {
  cwd: path.join(root, 'mobile'),
  env: { ...process.env, EXPO_PUBLIC_YTENSUB_API_URL: apiUrl },
  stdio: 'inherit'
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
