#!/usr/bin/env node
/**
 * 本地统一检查：桌面端 lint / 类型 / 测试 / 构建，server 类型，mobile 类型 / 测试。
 * 每一步只在失败时打印输出，最后汇总；任何一步失败则以非零码退出。
 *
 * 用法：
 *   npm run check                    # 全部
 *   npm run check -- desktop mobile  # 只跑指定部分（desktop / server / mobile）
 *   npm run check -- --no-build      # 跳过桌面端生产构建（最慢的一步）
 *
 * npm run release 会先自动跑一遍（prerelease），没通过就不打包、不上传。
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** @type {{ group: 'desktop' | 'server' | 'mobile', name: string, cwd: string, cmd: string, build?: boolean }[]} */
export const STEPS = [
  { group: 'desktop', name: '桌面端 lint', cwd: '.', cmd: 'npm run lint' },
  { group: 'desktop', name: '桌面端类型检查', cwd: '.', cmd: 'npx tsc --noEmit' },
  { group: 'desktop', name: '脚本类型检查', cwd: '.', cmd: 'npx tsc --noEmit -p tsconfig.scripts.json' },
  { group: 'desktop', name: '桌面端测试', cwd: '.', cmd: 'npx vitest run' },
  { group: 'desktop', name: '桌面端生产构建', cwd: '.', cmd: 'npx electron-vite build', build: true },
  { group: 'server', name: 'server 类型检查', cwd: 'server', cmd: 'npm run typecheck' },
  { group: 'mobile', name: 'mobile 类型检查', cwd: 'mobile', cmd: 'npm run typecheck' },
  { group: 'mobile', name: 'mobile 测试', cwd: 'mobile', cmd: 'npm test' }
]

/** 解析命令行：返回要跑的步骤 */
export function selectSteps(argv, steps = STEPS) {
  const groups = argv.filter((a) => !a.startsWith('--'))
  const unknown = groups.filter((g) => !['desktop', 'server', 'mobile'].includes(g))
  if (unknown.length) throw new Error(`未知的检查范围：${unknown.join(', ')}（可选 desktop / server / mobile）`)
  const skipBuild = argv.includes('--no-build')
  return steps.filter((s) => (groups.length === 0 || groups.includes(s.group)) && !(skipBuild && s.build))
}

/** @returns {Promise<{ ok: boolean, output: string, ms: number }>} */
function run(step) {
  const started = Date.now()
  return new Promise((resolve) => {
    const child = spawn(step.cmd, {
      cwd: path.join(root, step.cwd),
      shell: true,
      env: { ...process.env, FORCE_COLOR: '0', CI: '1' }
    })
    let output = ''
    child.stdout.on('data', (d) => (output += d))
    child.stderr.on('data', (d) => (output += d))
    child.on('error', (e) => resolve({ ok: false, output: output + String(e), ms: Date.now() - started }))
    child.on('close', (code) => resolve({ ok: code === 0, output, ms: Date.now() - started }))
  })
}

async function main() {
  let steps
  try {
    steps = selectSteps(process.argv.slice(2))
  } catch (e) {
    console.error(e.message)
    process.exit(2)
  }
  const results = []
  for (const step of steps) {
    // 终端里先显示"进行中"再原地改写结果；重定向到文件/管道时只输出结果行
    const tty = process.stdout.isTTY
    if (tty) process.stdout.write(`… ${step.name}`)
    const r = await run(step)
    results.push({ step, ...r })
    const secs = (r.ms / 1000).toFixed(1)
    process.stdout.write(`${tty ? '\r\x1b[2K' : ''}${r.ok ? '✓' : '✗'} ${step.name}（${secs}s）\n`)
    if (!r.ok) {
      const tail = r.output.trimEnd().split('\n').slice(-60).join('\n')
      console.log(`\n--- ${step.name} 失败：${step.cmd}（${step.cwd}）---\n${tail}\n`)
    }
  }
  const failed = results.filter((r) => !r.ok)
  console.log(
    failed.length
      ? `\n检查未通过：${failed.map((r) => r.step.name).join('、')}`
      : `\n全部通过（${results.length} 项）`
  )
  process.exit(failed.length ? 1 : 0)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main()
}
