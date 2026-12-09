import { describe, expect, it } from 'vitest'
import {
  emojiCandidates,
  englishTitleMentions,
  mulberryCandidates,
  mulberrySvgUrl,
  nounSenses,
  notoId,
  offlineVisualCandidates,
  parseWikipediaImage,
  parseWikipediaPage,
  parseZhSensePage,
  parseZhVariant,
  translationPos,
  wikipediaEligible,
  wikipediaTitleMatches,
  zhTerms
} from '../src/shared/vocab-visual-match'

/** 释义取自 resources/dict.json，保持与真实卡片一致 */
const T = {
  angry: 'a. 生气的, 愤怒的',
  ladder: 'n. 梯, 梯状物, 发迹的途径; vi. 袜子抽丝, 成名',
  sneeze: 'n. 喷嚏; vi. 打喷嚏',
  umbrella: 'n. 伞, 雨伞, 保护伞; a. 伞的, 包罗万象的; vt. 用伞遮掩',
  trophy: 'n. 战利品, 奖品; vt. 用战利品装饰',
  whisper: 'n. 耳语, 密谈, 谣传, 沙沙声; vi. 耳语, 密谈, 沙沙地响; vt. 低声说',
  run: 'n. 跑, 赛跑, 奔跑; vi. 跑, 奔跑, 跑步; vt. 使跑, 经营',
  hesitate: 'vi. 犹豫, 迟疑, 踌躇, 支吾, 停顿',
  scaffold: "n. 脚手架, 绞刑台; [化] 脚手架",
  fiduciary: 'a. 基于信用的, 信托的, 受信托的; n. 被信托者, 受托人',
  face: 'n. 脸, 面孔, 表面; vt. 面对'
}

const firstEmoji = (word: keyof typeof T): string | undefined => emojiCandidates(word, T[word])[0]?.emoji

describe('释义解析', () => {
  it('识别词典里的词性标记', () => {
    expect([...translationPos(T.whisper)].sort()).toEqual(['n', 'v'])
    expect([...translationPos(T.angry)]).toEqual(['adj'])
    expect(translationPos('伞').size).toBe(0)
  })

  it('拆出中文义项，“生气的”同时保留“生气”，去掉学科标签', () => {
    expect(zhTerms(T.angry)).toEqual(expect.arrayContaining(['生气的', '生气', '愤怒']))
    expect(zhTerms(T.scaffold)).not.toContain('化')
  })
})

describe('emoji 候选', () => {
  it('手工表直接命中', () => {
    expect(firstEmoji('angry')).toBe('😠')
    expect(emojiCandidates('peach', 'n. 桃子, 桃树, 桃色')[0]?.emoji).toBe('🍑')
    expect(emojiCandidates('happy', 'a. 快乐的, 幸福的, 愉快的, 恰当的')[0]?.emoji).toBe('😊')
  })

  it('手工表也核对释义：释义是别的意思时不用', () => {
    // 真机上见到的：man 存的是 manned 的释义
    expect(emojiCandidates('man', 'a. 有人驾驶的, 有人操纵的').map((c) => c.emoji)).not.toContain('👨')
    expect(emojiCandidates('man', 'n. 男人, 人类, 人')[0]?.emoji).toBe('👨')
    expect(emojiCandidates('bank', 'n. 河岸, 堤').map((c) => c.emoji)).not.toContain('🏦')
    expect(emojiCandidates('fire', 'vt. 解雇, 开除').map((c) => c.emoji)).not.toContain('🔥')
    expect(emojiCandidates('run', 'vt. 经营, 管理').map((c) => c.emoji)).not.toContain('🏃')
    expect(emojiCandidates('mouse', 'n. 鼠标').map((c) => c.emoji)).not.toContain('🐁')
  })

  it('CLDR 关键词 + 中文释义核对选出贴切的 emoji', () => {
    expect(firstEmoji('ladder')).toBe('🪜')
    expect(firstEmoji('sneeze')).toBe('🤧')
    expect(firstEmoji('umbrella')).toBe('☂')
    expect(firstEmoji('trophy')).toBe('🏆')
  })

  it('中文对不上的 emoji 被淘汰：sneeze 不配“疲惫脸”，whisper 不配“叹气脸”', () => {
    expect(emojiCandidates('sneeze', T.sneeze).map((c) => c.emoji)).not.toContain('😫')
    expect(emojiCandidates('whisper', T.whisper)).toEqual([])
  })

  it('只收 Noto 有图的 emoji：ring 不配数学符号 ∘', () => {
    expect(emojiCandidates('ring', 'n. 环, 戒指, 铃声').map((c) => c.emoji)).toEqual(['💍'])
  })

  it('命中太多 emoji 的泛词（face）不随手挑一个', () => {
    expect(emojiCandidates('face', T.face).map((c) => c.emoji)).not.toContain('😠')
  })

  it('同一张图不重复出现（手工表与 CLDR 指向同一个 emoji）', () => {
    const ids = emojiCandidates('angry', T.angry).map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids[0]).toBe(notoId('😠'))
  })
})

describe('Mulberry 候选', () => {
  it('whisper 改用 Mulberry 的“耳语”动词符号', () => {
    expect(mulberryCandidates('whisper', T.whisper)[0]?.id).toBe('whisper_,_to')
    expect(offlineVisualCandidates('whisper', T.whisper)[0]).toMatchObject({ source: 'mulberry', id: 'whisper_,_to' })
  })

  it('只认名称第一个词：run 不匹配 chicken_run', () => {
    const ids = mulberryCandidates('run', T.run).map((c) => c.id)
    expect(ids).toContain('run_,_to')
    expect(ids).not.toContain('chicken_run')
  })

  it('带修饰词的符号不算：flag 不配国旗，spring 不配葱', () => {
    expect(mulberryCandidates('flag', 'n. 旗子, 标志').map((c) => c.id).filter((id) => id.startsWith('flag_'))).toEqual([])
    expect(mulberryCandidates('spring', 'n. 春天, 弹簧').map((c) => c.id)).not.toContain('spring_onions')
  })

  it('词性不符的符号被淘汰：只有名词释义时不用动词符号', () => {
    expect(mulberryCandidates('whisper', 'n. 耳语')).toEqual([])
  })

  it('图片地址固定到生成词表时的提交，并转义文件名', () => {
    expect(mulberrySvgUrl('whisper_,_to')).toMatch(
      /^https:\/\/raw\.githubusercontent\.com\/mulberrysymbols\/mulberry-symbols\/[0-9a-f]{40}\/EN\/whisper_%2C_to\.svg$/
    )
  })
})

describe('抽象词', () => {
  it('hesitate 没有离线候选，也不查维基百科', () => {
    expect(offlineVisualCandidates('hesitate', T.hesitate)).toEqual([])
    expect(wikipediaEligible(T.hesitate)).toBe(false)
  })
})

describe('维基百科', () => {
  it('名词或没有词性标记的释义才查', () => {
    expect(wikipediaEligible(T.scaffold)).toBe(true)
    expect(wikipediaEligible('伞')).toBe(true)
    expect(wikipediaEligible(T.angry)).toBe(false)
  })

  it('中文词条名与释义核对', () => {
    expect(wikipediaTitleMatches('脚手架', T.scaffold)).toBe(true)
    expect(wikipediaTitleMatches('受托人', T.fiduciary)).toBe(true)
    expect(wikipediaTitleMatches('桥 (建筑)', 'n. 桥, 桥梁')).toBe(true)
    expect(wikipediaTitleMatches('民事诉讼', 'n. 诉讼')).toBe(true)
    expect(wikipediaTitleMatches('银行', 'n. 河岸, 堤')).toBe(false)
    expect(wikipediaTitleMatches('Deadline', 'n. 截止期限')).toBe(false)
  })

  it('解析词条：要有首图和中文版，消歧义页与不存在的词条跳过', () => {
    const ok = {
      query: {
        pages: [{ pageid: 192232, title: 'Scaffolding', pageimage: 'Scaffold.jpg', langlinks: [{ lang: 'zh', title: '腳手架' }] }]
      }
    }
    expect(parseWikipediaPage(ok)).toEqual({ pageId: 192232, title: 'Scaffolding', imageFile: 'Scaffold.jpg', zhTitle: '腳手架' })
    expect(parseWikipediaPage({ query: { pages: [{ title: 'Qzxv', missing: true }] } })).toBeNull()
    expect(
      parseWikipediaPage({
        query: { pages: [{ pageid: 1, title: 'Run', pageprops: { disambiguation: '' }, pageimage: 'x.jpg', langlinks: [{ lang: 'zh', title: '跑' }] }] }
      })
    ).toBeNull()
    expect(parseWikipediaPage({ query: { pages: [{ pageid: 2, title: 'Lawsuit', langlinks: [{ lang: 'zh', title: '民事诉讼' }] }] } })).toBeNull()
  })

  it('中文词条名转成简体，拿不到时用原名', () => {
    expect(parseZhVariant({ query: { pages: [{ varianttitles: { 'zh-cn': '脚手架' } }] } }, '腳手架')).toBe('脚手架')
    expect(parseZhVariant(null, '腳手架')).toBe('腳手架')
  })

  it('图片只接受自由授权，并带上作者与授权信息', () => {
    const body = (license: string): unknown => ({
      query: {
        pages: [{
          imageinfo: [{
            thumburl: 'https://upload.wikimedia.org/a.jpg',
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:A.jpg',
            extmetadata: { LicenseShortName: { value: license }, Artist: { value: '<a href="x">Someone</a>' } }
          }]
        }]
      }
    })
    expect(parseWikipediaImage(body('CC BY-SA 4.0'))).toMatchObject({
      imageUrl: 'https://upload.wikimedia.org/a.jpg',
      creator: 'Someone',
      license: 'CC BY-SA 4.0'
    })
    expect(parseWikipediaImage(body('Public domain'))).not.toBeNull()
    expect(parseWikipediaImage(body('Fair use'))).toBeNull()
  })
})

describe('中文释义反查中文维基', () => {
  it('名词义项按顺序取，最多 4 个；动词、形容词和单字不要', () => {
    expect(nounSenses('n. 捆绑物, 结合, 债券, 契约, 粘合剂, 保证人; vt. 存入关栈')).toEqual(['捆绑物', '结合', '债券', '契约'])
    expect(nounSenses('n. 国库, 宝库; [经] 库存')).toEqual(['国库', '宝库', '库存'])
    expect(nounSenses('vt. 测算, 估计; vi. 依赖')).toEqual([])
    expect(nounSenses('a. 传统的, 习惯的; n. 惯例')).toEqual(['惯例'])
    expect(nounSenses('n. 词, 字')).toEqual([])
    // 没有词性标记：取全部义项，但“…的”和它的词干都不要
    expect(nounSenses('令人难以置信的')).toEqual([])
    expect(nounSenses('养老金, 退休金')).toEqual(['养老金', '退休金'])
  })

  it('英文版名里整词出现生词才算（容许单复数，括注不算）', () => {
    expect(englishTitleMentions('Bond (finance)', 'bond')).toBe(true)
    expect(englishTitleMentions('Budget deficits', 'deficit')).toBe(true)
    expect(englishTitleMentions('Pillar', 'pillars')).toBe(true)
    expect(englishTitleMentions('Space probe', 'probe')).toBe(true)
    expect(englishTitleMentions('Bond (finance)', 'finance')).toBe(false)
    expect(englishTitleMentions('Bondage', 'bond')).toBe(false)
    expect(englishTitleMentions('Happiness', 'welfare')).toBe(false)
    expect(englishTitleMentions('Glass ceiling', 'glass ceiling')).toBe(true)
  })

  it('中文词条：消歧义页、没首图、没英文版都不要', () => {
    const page = (extra: Record<string, unknown>) => ({
      query: { pages: [{ pageid: 1, title: '债券', pageimage: 'Bond.jpg', langlinks: [{ lang: 'en', title: 'Bond (finance)' }], ...extra }] }
    })
    expect(parseZhSensePage(page({}))).toEqual({ pageId: 1, imageFile: 'Bond.jpg', enTitle: 'Bond (finance)' })
    expect(parseZhSensePage(page({ pageprops: { disambiguation: '' } }))).toBeNull()
    expect(parseZhSensePage(page({ pageimage: undefined }))).toBeNull()
    expect(parseZhSensePage(page({ langlinks: [] }))).toBeNull()
  })
})
