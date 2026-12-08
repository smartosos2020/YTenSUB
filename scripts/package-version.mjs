/**
 * package.json / package-lock.json 的版本号同步，桌面端与移动端共用。
 * 桌面端版本以根目录 package.json 为准（electron-builder 与 latest.yml 都读它），发版前把它同步到 package-lock.json；
 * 移动端版本以 mobile/app.json 为准，见 mobile-version.mjs。
 */
import fs from 'node:fs'
import path from 'node:path'

/**
 * 把 versionName 写进 <dir>/package.json，以及 package-lock.json 顶层和 packages[""] 的 version。
 * 按 npm 的格式写回（2 空格缩进 + 结尾换行）；已经一致的文件不动，没有 package-lock.json 时跳过它。
 * @param {string} dir
 * @param {string} versionName
 * @returns {string[]} 实际改写的文件名
 */
export function writePackageVersion(dir, versionName) {
  /** @type {string[]} */
  const changed = []
  for (const name of ['package.json', 'package-lock.json']) {
    const file = path.join(dir, name)
    if (!fs.existsSync(file)) continue
    const json = JSON.parse(fs.readFileSync(file, 'utf8'))
    const root = name === 'package-lock.json' ? json.packages?.[''] : null
    if (json.version === versionName && (!root || root.version === versionName)) continue
    json.version = versionName
    if (root) root.version = versionName
    fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n')
    changed.push(name)
  }
  return changed
}

/**
 * 以 <rootDir>/package.json 的 version 为准同步 package-lock.json。
 * @param {string} rootDir
 * @returns {{ versionName: string, changed: string[] }}
 */
export function syncDesktopVersion(rootDir) {
  const versionName = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))?.version
  if (typeof versionName !== 'string' || !versionName.trim()) throw new Error('package.json 缺少 version')
  return { versionName, changed: writePackageVersion(rootDir, versionName) }
}
