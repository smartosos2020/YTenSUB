/**
 * 一次性脚本：生成生词卡配图用的离线词表。
 * 运行：node scripts/gen-vocab-visual-data.mjs
 * 产出：src/shared/vocab-visual-data.json（随仓库分发，双端共用）
 *
 * - emoji：Unicode CLDR 的英文 / 简体中文关键词（cldr-json，Unicode License v3）。
 *   只收基础形态：去掉国旗、键帽、带性别符号的变体和“男/女 + ZWJ”组合，
 *   职业等概念保留中性的 🧑 版本；Noto 仓库里没有图的字符（数学符号、箭头等）也不收。
 *   每条为 [emoji, 英文关键词|…, 英文名, 中文关键词|…, 中文名]。
 * - mulberry：Mulberry Symbols（CC BY-SA 4.0）在固定提交下 EN/ 目录的文件名（不含 .svg），
 *   图片运行时按同一提交从 GitHub 下载，保证文件名与图片一一对应。
 */
import fs from 'node:fs'

const CLDR_ROOT = 'https://raw.githubusercontent.com/unicode-org/cldr-json/main/cldr-json/cldr-annotations-full'
const CLDR_BASE = `${CLDR_ROOT}/annotations`
const MULBERRY_REPO = 'mulberrysymbols/mulberry-symbols'
const OUT = 'src/shared/vocab-visual-data.json'

/** @param {string} url */
async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'ytensub-data-script' } })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res.json()
}

/** @param {string} emoji */
function skipEmoji(emoji) {
  const cps = Array.from(emoji).map((c) => c.codePointAt(0) ?? 0)
  if (cps.some((cp) => cp >= 0x1f1e6 && cp <= 0x1f1ff)) return true // 国旗
  if (cps.some((cp) => cp >= 0xe0020 && cp <= 0xe007f)) return true // 地区旗（tag 序列）
  if (cps.includes(0x20e3)) return true // 键帽
  if (cps.includes(0x2640) || cps.includes(0x2642)) return true // 男/女变体
  if ((cps[0] === 0x1f468 || cps[0] === 0x1f469) && cps.includes(0x200d)) return true // 男/女 + ZWJ 组合
  return false
}

/**
 * Noto 仓库里实际有图的 emoji（SVG 与手机端用的 128px PNG 都要有）。
 * CLDR 关键词表还收了数学符号、箭头、竖线等非 emoji 字符，没有 Noto 图的一律不收。
 * @param {string} dir 形如 2D/svg
 */
async function notoFiles(dir) {
  let sha = (await getJson('https://api.github.com/repos/googlefonts/noto-emoji/commits/main')).commit.tree.sha
  for (const part of dir.split('/')) {
    const tree = await getJson(`https://api.github.com/repos/googlefonts/noto-emoji/git/trees/${sha}`)
    sha = tree.tree.find((/** @type {{ path: string }} */ x) => x.path === part)?.sha
    if (!sha) throw new Error(`noto-emoji 里没有 ${dir}`)
  }
  const tree = await getJson(`https://api.github.com/repos/googlefonts/noto-emoji/git/trees/${sha}`)
  if (tree.truncated) throw new Error(`${dir} 目录列表被截断`)
  return new Set(tree.tree.map((/** @type {{ path: string }} */ x) => x.path.replace(/^emoji_u|\.(svg|png)$/g, '')))
}

/** @param {string} emoji 与运行时 notoId() 相同：去掉 FE0F 的十六进制码位，用 _ 连接 */
function notoId(emoji) {
  return Array.from(emoji)
    .map((c) => c.codePointAt(0) ?? 0)
    .filter((cp) => cp !== 0xfe0f)
    .map((cp) => cp.toString(16))
    .join('_')
}

const notoSvg = await notoFiles('2D/svg')
const notoPng = await notoFiles('2D/png/128')

const enDoc = await getJson(`${CLDR_BASE}/en/annotations.json`)
const zhDoc = await getJson(`${CLDR_BASE}/zh/annotations.json`)
const cldrVersion = String((await getJson(`${CLDR_ROOT}/package.json`)).version ?? '')
const en = enDoc.annotations.annotations
const zh = zhDoc.annotations.annotations

/** @type {string[][]} */
const emoji = []
for (const [e, value] of Object.entries(en)) {
  if (skipEmoji(e) || !zh[e]) continue
  const id = notoId(e)
  if (!notoSvg.has(id) || !notoPng.has(id)) continue
  const enName = String(value.tts?.[0] ?? '').toLowerCase()
  const enKeywords = [...new Set([...(value.default ?? []), enName].map((k) => String(k).toLowerCase()).filter(Boolean))]
  const zhName = String(zh[e].tts?.[0] ?? '')
  const zhKeywords = [...new Set([...(zh[e].default ?? []), zhName].map(String).filter(Boolean))]
  emoji.push([e, enKeywords.join('|'), enName, zhKeywords.join('|'), zhName])
}

const head = await getJson(`https://api.github.com/repos/${MULBERRY_REPO}/commits/HEAD`)
const commit = String(head.sha)
const tree = await getJson(`https://api.github.com/repos/${MULBERRY_REPO}/git/trees/${commit}?recursive=1`)
const mulberry = tree.tree
  .map((/** @type {{ path: string }} */ x) => x.path)
  .filter((/** @type {string} */ p) => /^EN\/[^/]+\.svg$/i.test(p))
  .map((/** @type {string} */ p) => p.slice(3, -4))
  .sort()

// Unicode License v3 要求版权与许可声明随数据一起分发：原文写进产出文件
const licenseRes = await fetch('https://raw.githubusercontent.com/unicode-org/cldr-json/main/LICENSE')
if (!licenseRes.ok) throw new Error(`${licenseRes.status} cldr-json LICENSE`)
const cldrLicense = (await licenseRes.text()).trim()

fs.writeFileSync(
  OUT,
  JSON.stringify({
    cldrVersion,
    cldrLicense,
    mulberryCommit: commit,
    mulberryLicense: 'Mulberry Symbols © Steve Lee, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/)',
    emoji,
    mulberry
  }) + '\n',
  'utf8'
)
console.log(`emoji ${emoji.length}，mulberry ${mulberry.length}（${commit.slice(0, 7)}），CLDR ${cldrVersion} → ${OUT}`)
