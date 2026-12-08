import { test } from 'vitest'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readAppVersion, setGradleVersion, syncAndroidVersion, syncPackageVersion } from './mobile-version.mjs'

const GRADLE = `android {
    namespace 'com.ytensub.mobile'
    defaultConfig {
        applicationId 'com.ytensub.mobile'
        versionCode 8
        versionName "1.0.7"
    }
    buildTypes {
        debug {
        applicationIdSuffix ".dev"
        versionNameSuffix "-dev"
        }
    }
}
`
const APP_JSON = JSON.stringify({ expo: { version: '1.0.8', android: { versionCode: 9 } } })
const PACKAGE = { name: 'ytensub-mobile', version: '1.0.7', private: true, dependencies: { expo: '~57.0.0' } }
const LOCK = {
  name: 'ytensub-mobile',
  version: '1.0.7',
  lockfileVersion: 3,
  requires: true,
  packages: {
    '': { name: 'ytensub-mobile', version: '1.0.7', dependencies: { expo: '~57.0.0' } },
    'node_modules/expo': { version: '57.0.7' }
  }
}
/** npm 写 package.json / package-lock.json 的格式：2 空格缩进 + 结尾换行 */
const npmJson = (value) => JSON.stringify(value, null, 2) + '\n'
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

function mobileDir(t, { gradle = GRADLE, appJson = APP_JSON, pkg = PACKAGE, lock = LOCK } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytensub-mobile-version-test-'))
  t.onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'app.json'), appJson)
  if (pkg !== null) fs.writeFileSync(path.join(dir, 'package.json'), npmJson(pkg))
  if (lock !== null) fs.writeFileSync(path.join(dir, 'package-lock.json'), npmJson(lock))
  if (gradle !== null) {
    fs.mkdirSync(path.join(dir, 'android', 'app'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'android', 'app', 'build.gradle'), gradle)
  }
  return dir
}

test('writes versionCode and versionName into defaultConfig and leaves versionNameSuffix alone', () => {
  const out = setGradleVersion(GRADLE, { versionCode: 9, versionName: '1.0.8' })
  assert.match(out, /^ {8}versionCode 9$/m)
  assert.match(out, /^ {8}versionName "1\.0\.8"$/m)
  assert.match(out, /versionNameSuffix "-dev"/)
  assert.equal(out.replace('versionCode 9', 'versionCode 8').replace('"1.0.8"', '"1.0.7"'), GRADLE)
})

test('keeps CRLF line endings', () => {
  const crlf = GRADLE.replace(/\n/g, '\r\n')
  const out = setGradleVersion(crlf, { versionCode: 9, versionName: '1.0.8' })
  assert.equal(out, crlf.replace('versionCode 8', 'versionCode 9').replace('"1.0.7"', '"1.0.8"'))
})

test('refuses a build.gradle without exactly one versionCode and versionName', () => {
  assert.throws(() => setGradleVersion(GRADLE.replace(/ +versionCode 8\n/, ''), { versionCode: 9, versionName: '1.0.8' }), /versionCode/)
  assert.throws(() => setGradleVersion(GRADLE.replace(/ +versionName "1\.0\.7"\n/, ''), { versionCode: 9, versionName: '1.0.8' }), /versionName/)
  const twice = GRADLE.replace('versionCode 8', 'versionCode 8\n        versionCode 8')
  assert.throws(() => setGradleVersion(twice, { versionCode: 9, versionName: '1.0.8' }), /versionCode/)
})

test('reads the Android version from app.json and rejects a missing or invalid one', () => {
  assert.deepEqual(readAppVersion(APP_JSON), { versionCode: 9, versionName: '1.0.8' })
  assert.throws(() => readAppVersion(JSON.stringify({ expo: { version: '1.0.8' } })), /versionCode/)
  assert.throws(() => readAppVersion(JSON.stringify({ expo: { version: '1.0.8', android: { versionCode: 0 } } })), /versionCode/)
  assert.throws(() => readAppVersion(JSON.stringify({ expo: { android: { versionCode: 9 } } })), /version/)
})

test('syncs build.gradle from app.json and reports whether it changed', t => {
  const dir = mobileDir(t)
  assert.deepEqual(syncAndroidVersion(dir), { versionCode: 9, versionName: '1.0.8', changed: true })
  const gradle = fs.readFileSync(path.join(dir, 'android', 'app', 'build.gradle'), 'utf8')
  assert.match(gradle, /versionCode 9\n/)
  assert.match(gradle, /versionName "1\.0\.8"\n/)
  assert.deepEqual(syncAndroidVersion(dir), { versionCode: 9, versionName: '1.0.8', changed: false })
})

test('skips when the native project has not been generated yet', t => {
  assert.equal(syncAndroidVersion(mobileDir(t, { gradle: null })), null)
})

test('syncs package.json and both package-lock.json versions from app.json, touching nothing else', t => {
  const dir = mobileDir(t)
  assert.deepEqual(syncPackageVersion(dir), { versionName: '1.0.8', changed: ['package.json', 'package-lock.json'] })
  assert.equal(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'), npmJson({ ...PACKAGE, version: '1.0.8' }))
  const lock = readJson(path.join(dir, 'package-lock.json'))
  assert.equal(lock.version, '1.0.8')
  assert.equal(lock.packages[''].version, '1.0.8')
  assert.equal(lock.packages['node_modules/expo'].version, '57.0.7')
  assert.equal(
    fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'),
    npmJson({ ...LOCK, version: '1.0.8', packages: { ...LOCK.packages, '': { ...LOCK.packages[''], version: '1.0.8' } } })
  )
  assert.deepEqual(syncPackageVersion(dir), { versionName: '1.0.8', changed: [] })
})

test('package sync works without a package-lock.json', t => {
  const dir = mobileDir(t, { lock: null })
  assert.deepEqual(syncPackageVersion(dir), { versionName: '1.0.8', changed: ['package.json'] })
  assert.equal(fs.existsSync(path.join(dir, 'package-lock.json')), false)
})
