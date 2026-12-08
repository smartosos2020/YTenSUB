import { test } from 'vitest'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { syncDesktopVersion } from './package-version.mjs'

const PACKAGE = { name: 'ytensub', version: '0.1.19', private: true, dependencies: { 'electron-updater': '^6.8.9' } }
const LOCK = {
  name: 'ytensub',
  version: '0.1.18',
  lockfileVersion: 3,
  requires: true,
  packages: {
    '': { name: 'ytensub', version: '0.1.18', dependencies: { 'electron-updater': '^6.8.9' } },
    'node_modules/electron-updater': { version: '6.8.9' }
  }
}
/** npm 写 package.json / package-lock.json 的格式：2 空格缩进 + 结尾换行 */
const npmJson = (value) => JSON.stringify(value, null, 2) + '\n'

function rootDir(t, { pkg = PACKAGE, lock = LOCK } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytensub-desktop-version-test-'))
  t.onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'package.json'), npmJson(pkg))
  if (lock !== null) fs.writeFileSync(path.join(dir, 'package-lock.json'), npmJson(lock))
  return dir
}

test('syncs both package-lock.json versions from package.json and leaves package.json as it is', t => {
  const dir = rootDir(t)
  assert.deepEqual(syncDesktopVersion(dir), { versionName: '0.1.19', changed: ['package-lock.json'] })
  assert.equal(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'), npmJson(PACKAGE))
  assert.equal(
    fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'),
    npmJson({ ...LOCK, version: '0.1.19', packages: { ...LOCK.packages, '': { ...LOCK.packages[''], version: '0.1.19' } } })
  )
  assert.deepEqual(syncDesktopVersion(dir), { versionName: '0.1.19', changed: [] })
})

test('desktop sync works without a package-lock.json', t => {
  assert.deepEqual(syncDesktopVersion(rootDir(t, { lock: null })), { versionName: '0.1.19', changed: [] })
})

test('refuses a package.json without a version', t => {
  assert.throws(() => syncDesktopVersion(rootDir(t, { pkg: { ...PACKAGE, version: '' } })), /version/)
})
