import { describe, expect, it } from 'vitest'
import {
  alignCuesToEn,
  findActiveCueIndex,
  parseJson3Captions,
  toBilingualSrt
} from '../src/shared/captions'

describe('parseJson3Captions', () => {
  it('解析 json3 events 为 cue 数组', () => {
    const data = {
      events: [
        { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Hello ' }, { utf8: 'world' }] },
        { tStartMs: 3200, dDurationMs: 1800, segs: [{ utf8: 'Nice\nvideo' }] },
        { tStartMs: 5000, segs: [{ utf8: '\n' }] }, // 纯空白应被丢弃
        { tStartMs: 6000 } // 无 segs 应被丢弃
      ]
    }
    const cues = parseJson3Captions(data)
    expect(cues).toHaveLength(2)
    expect(cues[0]).toEqual({ start: 1, dur: 2, text: 'Hello world' })
    expect(cues[1]).toEqual({ start: 3.2, dur: 1.8, text: 'Nice video' })
  })

  it('非法输入返回空数组', () => {
    expect(parseJson3Captions(null)).toEqual([])
    expect(parseJson3Captions({})).toEqual([])
  })

  it('json3 文本不做实体解码（实体解码只在 srv XML 路径做）', () => {
    const data = { events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: 'a &amp; b' }] }] }
    expect(parseJson3Captions(data)).toEqual([{ start: 0, dur: 1, text: 'a &amp; b' }])
  })

  it('缺 tStartMs 的 event 按 start=0 保留', () => {
    const data = { events: [{ dDurationMs: 1000, segs: [{ utf8: 'hi' }] }] }
    expect(parseJson3Captions(data)).toEqual([{ start: 0, dur: 1, text: 'hi' }])
  })
})

describe('findActiveCueIndex', () => {
  const cues = [
    { start: 0, dur: 2, text: 'a' },
    { start: 2.5, dur: 2, text: 'b' },
    { start: 5, dur: 2, text: 'c' }
  ]

  it('命中区间内的 cue', () => {
    expect(findActiveCueIndex(cues, 0)).toBe(0)
    expect(findActiveCueIndex(cues, 3)).toBe(1)
    expect(findActiveCueIndex(cues, 6.9)).toBe(2)
  })

  it('间隙中保留 0.5s 宽限', () => {
    // a 在 2.0 结束，2.2 仍在宽限内
    expect(findActiveCueIndex(cues, 2.2)).toBe(0)
    // 2.6 已超出 a 的宽限，但下一句 b 从 2.5 开始 → b
    expect(findActiveCueIndex(cues, 2.6)).toBe(1)
  })

  it('超出宽限且下一句未开始返回 -1', () => {
    const sparse = [
      { start: 0, dur: 1, text: 'x' },
      { start: 10, dur: 1, text: 'y' }
    ]
    // x 在 1.0 结束，1.5 仍在宽限内；3s 已超出宽限
    expect(findActiveCueIndex(sparse, 1.5)).toBe(0)
    expect(findActiveCueIndex(sparse, 3)).toBe(-1)
  })

  it('开头之前返回 -1', () => {
    expect(findActiveCueIndex([{ start: 5, dur: 1, text: 'x' }], 1)).toBe(-1)
  })
})

describe('alignCuesToEn', () => {
  it('每条中文只挂到重叠最长的英文行，不在相邻行重复', () => {
    const en = [
      { start: 0, dur: 2, text: 'a' },
      { start: 2, dur: 2, text: 'b' },
      { start: 10, dur: 1, text: 'c' }
    ]
    const zh = [
      { start: 0, dur: 1, text: '甲' },
      { start: 1, dur: 2.5, text: '乙' }
    ]
    // 乙[1,3.5) 与 a 重叠 1s、与 b 重叠 1.5s → 只归 b；c 附近没有中文
    expect(alignCuesToEn(en, zh)).toEqual(['甲', '乙', null])
  })

  it('YouTube 自动字幕相邻行时长互相重叠时仍一一对应', () => {
    // 滚动字幕：每行时长都延伸进下一行
    const en = [
      { start: 0, dur: 4, text: 'a' },
      { start: 2, dur: 4, text: 'b' },
      { start: 4, dur: 4, text: 'c' }
    ]
    const zh = en.map((c, i) => ({ ...c, text: ['甲', '乙', '丙'][i] }))
    expect(alignCuesToEn(en, zh)).toEqual(['甲', '乙', '丙'])
  })

  it('前一行一直延续到后一行结束时，按时间轴完全一致的那一行对应（真机 ABC 新闻字幕）', () => {
    // 中英时间轴完全相同；EN[0] 15.92–23.92 盖住了 EN[1] 19.76–23.92 的全程，
    // 只比重叠长度会打平并误判给前一行
    const en = [
      { start: 15.92, dur: 8, text: 'Solemn ceremonies in lower Manhattan,' },
      { start: 19.76, dur: 4.16, text: 'at the Pentagon, and in Pennsylvania.' }
    ]
    const zh = [
      { start: 15.92, dur: 8, text: '在曼哈顿下城、' },
      { start: 19.76, dur: 4.16, text: '五角大楼和宾夕法尼亚州举行了庄严的仪式。' }
    ]
    expect(alignCuesToEn(en, zh)).toEqual(['在曼哈顿下城、', '五角大楼和宾夕法尼亚州举行了庄严的仪式。'])
  })

  it('一行英文覆盖多句中文时按时间顺序拼接', () => {
    const en = [{ start: 0, dur: 4, text: 'a' }]
    const zh = [
      { start: 2, dur: 2, text: '乙' },
      { start: 0, dur: 2, text: '甲' }
    ]
    expect(alignCuesToEn(en, zh)).toEqual(['甲 乙'])
  })

  it('一句中文横跨多行英文时，每行都显示这句中文', () => {
    const en = [
      { start: 0, dur: 2, text: 'a' },
      { start: 2, dur: 2, text: 'b' }
    ]
    const zh = [{ start: 0, dur: 4, text: '甲' }]
    expect(alignCuesToEn(en, zh)).toEqual(['甲', '甲'])
  })

  it('与英文都不重叠的中文挂到 1.5s 内最近的英文行，更远的丢弃', () => {
    const en = [
      { start: 0, dur: 2, text: 'a' },
      { start: 3.2, dur: 2, text: 'b' },
      { start: 20, dur: 1, text: 'c' }
    ]
    const zh = [
      { start: 2.5, dur: 0.5, text: '甲' }, // 距 a 0.5s、距 b 0.2s → b
      { start: 10, dur: 1, text: '乙' } // 最近的英文也在 4.8s 外
    ]
    expect(alignCuesToEn(en, zh)).toEqual([null, '甲', null])
  })

  it('结果与英文字幕等长，中文为空时全为 null', () => {
    const en = [
      { start: 0, dur: 1, text: 'a' },
      { start: 1, dur: 1, text: 'b' }
    ]
    expect(alignCuesToEn(en, [])).toEqual([null, null])
  })

  it('时长为 0 的 cue 按 0.4s 参与重叠', () => {
    const en = [{ start: 1, dur: 0, text: 'a' }]
    const zh = [{ start: 1.2, dur: 0, text: '甲' }]
    expect(alignCuesToEn(en, zh)).toEqual(['甲'])
  })
})

describe('toBilingualSrt', () => {
  it('生成带时间轴的双语 SRT，中文缺失时只有英文行', () => {
    const cues = [
      { start: 1.5, dur: 2, text: 'Hello' },
      { start: 4, dur: 0, text: 'World' }
    ]
    const srt = toBilingualSrt(cues, ['你好', null])
    expect(srt).toContain('1\n00:00:01,500 --> 00:00:03,500\nHello\n你好')
    // 时长为 0 按 0.4s 计
    expect(srt).toContain('2\n00:00:04,000 --> 00:00:04,400\nWorld')
    expect(srt.endsWith('\n')).toBe(true)
  })
})
