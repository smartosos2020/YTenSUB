import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/renderer/src/styles.css', 'utf8')

describe('legacy element rules exemptions', () => {
  it('every ui-v2 exemption also exempts shadcn data-slot elements', () => {
    expect(css).toContain(':where(:not(.ui-v2 *')
    expect(css).not.toContain(':where(:not(.ui-v2 *))')
    const all = css.match(/:where\(:not\([^)]*\)\)/g) ?? []
    const v2 = all.filter((m) => m.includes('.ui-v2'))
    expect(v2.length).toBeGreaterThan(0)
    for (const m of v2) expect(m).toBe(':where(:not(.ui-v2 *, [data-slot], [data-slot] *))')
  })
})
