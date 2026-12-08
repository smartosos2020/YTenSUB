/**
 * 移动端版本号以 mobile/app.json 为准（expo.version + expo.android.versionCode），发版前同步到：
 * - mobile/android/app/build.gradle：expo prebuild 生成、不进 git 的原生工程，版本号只在 prebuild 时写入一次，
 *   之后改 app.json 不会跟着变；不同步的话装到手机上的还是旧版本号（同 versionCode 覆盖安装不报错，很难发现）。
 * - mobile/package.json 与 package-lock.json 的 version。
 */
import fs from 'node:fs'
import path from 'node:path'

const VERSION_CODE = /^([ \t]*versionCode[ \t]+)\d+/gm
const VERSION_NAME = /^([ \t]*versionName[ \t]+)"[^"\r\n]*"/gm

/**
 * 只改 defaultConfig 里唯一的那一行（versionNameSuffix 不受影响）；找不到或不唯一时报错，不猜。
 * @param {string} gradle build.gradle 全文
 * @param {{ versionCode: number, versionName: string }} version
 * @returns {string}
 */
export function setGradleVersion(gradle, { versionCode, versionName }) {
  for (const [label, pattern] of /** @type {const} */ ([['versionCode', VERSION_CODE], ['versionName', VERSION_NAME]])) {
    const count = gradle.match(pattern)?.length ?? 0
    if (count !== 1) throw new Error(`build.gradle 里应恰好有 1 行 ${label}，实际 ${count} 行`)
  }
  return gradle.replace(VERSION_CODE, `$1${versionCode}`).replace(VERSION_NAME, `$1"${versionName}"`)
}

/**
 * @param {string} appJsonText mobile/app.json 全文
 * @returns {{ versionCode: number, versionName: string }}
 */
export function readAppVersion(appJsonText) {
  const expo = JSON.parse(appJsonText)?.expo
  const versionName = expo?.version
  const versionCode = expo?.android?.versionCode
  if (typeof versionName !== 'string' || !versionName.trim()) throw new Error('app.json 缺少 expo.version')
  if (!Number.isInteger(versionCode) || versionCode < 1) throw new Error('app.json 的 expo.android.versionCode 必须是正整数')
  return { versionCode, versionName }
}

/**
 * 把 app.json 的版本写进 <mobileDir>/android/app/build.gradle。
 * 原生工程还没生成时返回 null：expo run:android 会先 prebuild，直接从 app.json 生成正确版本号。
 * @param {string} mobileDir
 * @returns {{ versionCode: number, versionName: string, changed: boolean } | null}
 */
export function syncAndroidVersion(mobileDir) {
  const gradleFile = path.join(mobileDir, 'android', 'app', 'build.gradle')
  if (!fs.existsSync(gradleFile)) return null
  const version = readAppVersion(fs.readFileSync(path.join(mobileDir, 'app.json'), 'utf8'))
  const before = fs.readFileSync(gradleFile, 'utf8')
  const after = setGradleVersion(before, version)
  if (after !== before) fs.writeFileSync(gradleFile, after)
  return { ...version, changed: after !== before }
}

/**
 * 把 app.json 的版本写进 <mobileDir>/package.json，以及 package-lock.json 顶层和 packages[""] 的 version。
 * 按 npm 的格式写回（2 空格缩进 + 结尾换行）；没有 package-lock.json 时只改 package.json。
 * @param {string} mobileDir
 * @returns {{ versionName: string, changed: string[] }} changed：实际改写的文件名
 */
export function syncPackageVersion(mobileDir) {
  const { versionName } = readAppVersion(fs.readFileSync(path.join(mobileDir, 'app.json'), 'utf8'))
  /** @type {string[]} */
  const changed = []
  for (const name of ['package.json', 'package-lock.json']) {
    const file = path.join(mobileDir, name)
    if (!fs.existsSync(file)) continue
    const json = JSON.parse(fs.readFileSync(file, 'utf8'))
    const root = name === 'package-lock.json' ? json.packages?.[''] : null
    if (json.version === versionName && (!root || root.version === versionName)) continue
    json.version = versionName
    if (root) root.version = versionName
    fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n')
    changed.push(name)
  }
  return { versionName, changed }
}
