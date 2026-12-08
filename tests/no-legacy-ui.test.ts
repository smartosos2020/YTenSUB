import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** 渲染进程源码文件（递归） */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return sources(p)
    return /\.(tsx?|css)$/.test(name) ? [p] : []
  })
}

describe('旧界面已清理', () => {
  it('不再有旧样式表与 Mantine', () => {
    expect(existsSync('src/renderer/src/styles.css')).toBe(false)
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as Record<string, Record<string, string> | undefined>
    for (const field of ['dependencies', 'devDependencies']) {
      expect(Object.keys(pkg[field] ?? {}).filter((d) => d.startsWith('@mantine/'))).toEqual([])
    }
    const offenders = sources('src/renderer/src').filter((f) => /@mantine\/|styles\.css['"]/.test(readFileSync(f, 'utf8')))
    expect(offenders).toEqual([])
  })
})
