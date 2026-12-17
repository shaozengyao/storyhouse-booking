import { describe, expect, it } from 'vitest';
import type { Theme, ThemeCharacter } from '@storyhouse/types';
import {
  buildAudience,
  buildCharacterRelations,
  buildPlaySegments,
  fallbackTask,
  maxIntimacy,
  parseThemeDescription,
  themeTypeLabel,
} from './theme-story';

const DESCRIPTION = [
  '1936 年深秋，雾港连续七夜不散。你们要在两小时内拼出那晚的航线。',
  '【世界观】1936 年的雾港是租界、帮会与洋行三方角力的缝隙。',
  [
    '【看点】',
    '· 本场任务：在两小时内拼出那晚的航线，并决定这份真相交给谁',
    '· 港务、警署、报社三方各有账要算',
    '· 6 个角色可裁，4 人也能开场',
  ].join('\n'),
  [
    '【注意事项】',
    '· 建议提前 30 分钟到店换装',
    '· 孕妇、心脏病及 16 岁以下不建议体验',
  ].join('\n'),
].join('\n\n');

function character(overrides: Partial<ThemeCharacter> = {}): ThemeCharacter {
  return {
    id: '101',
    name: '沈砚',
    genderHint: 'MALE',
    archetype: '港务稽查',
    summary: '冷面稽查，手里握着一份不该存在的舱单。',
    bio: '',
    difficulty: 4,
    fitTags: ['推理', '机制'],
    isCrossGender: false,
    emotionalLine: 'NONE',
    intimacyLevel: 1,
    portraitUrl: null,
    costumeCount: 2,
    tryonable: true,
    costumes: [],
    ...overrides,
  };
}

function theme(overrides: Partial<Theme> = {}): Theme {
  return {
    id: '1',
    shopId: '1',
    name: '雾港谜案',
    type: 'SCRIPT',
    durationMin: 120,
    minPlayers: 4,
    maxPlayers: 8,
    ageMin: 16,
    priceSeat: 16800,
    pricePackage: 128800,
    description: DESCRIPTION,
    horrorLevel: 4,
    difficultyLevel: 3,
    tags: ['悬疑', '阵营', '机制'],
    ageNotice:
      '本主题含悬疑推理、惊悚与突发惊吓桥段，场景会关灯并出现枪声，B2 货舱为密闭空间；建议 16 岁以上玩家体验。',
    ...overrides,
  };
}

describe('parseThemeDescription', () => {
  it('四段解析并抽出本场任务', () => {
    const story = parseThemeDescription(DESCRIPTION);
    expect(story.synopsis).toContain('雾港连续七夜不散');
    expect(story.world).toBe('1936 年的雾港是租界、帮会与洋行三方角力的缝隙。');
    expect(story.task).toBe('在两小时内拼出那晚的航线，并决定这份真相交给谁');
    expect(story.highlights).toEqual(['港务、警署、报社三方各有账要算', '6 个角色可裁，4 人也能开场']);
    expect(story.notes).toEqual(['建议提前 30 分钟到店换装', '孕妇、心脏病及 16 岁以下不建议体验']);
  });

  it('少于 4 段只展示第 1 段，不误判为世界观', () => {
    const story = parseThemeDescription('只有一段简介。\n\n第二段不是世界观。');
    expect(story).toEqual({
      synopsis: '只有一段简介。\n\n第二段不是世界观。',
      world: '',
      highlights: [],
      task: '',
      notes: [],
    });
  });

  it('多于 4 段时第 4 段及以后合并为注意事项', () => {
    const story = parseThemeDescription(
      ['背景', '【世界观】世界', '【看点】\n· 看点一', '【注意事项】\n· 注意一', '· 注意二'].join('\n\n'),
    );
    expect(story.world).toBe('世界');
    expect(story.highlights).toEqual(['看点一']);
    expect(story.notes).toEqual(['注意一', '注意二']);
  });

  it('空描述返回空结构', () => {
    expect(parseThemeDescription(undefined)).toEqual({
      synopsis: '',
      world: '',
      highlights: [],
      task: '',
      notes: [],
    });
  });
});

describe('buildPlaySegments', () => {
  it('雾港 120 分钟拆为 12/54/30/24', () => {
    const segments = buildPlaySegments('SCRIPT', 120);
    expect(segments.map((item) => item.minutes)).toEqual([12, 54, 30, 24]);
    expect(segments.reduce((sum, item) => sum + item.minutes, 0)).toBe(120);
  });

  it('民国 90 分钟与星尘 60 分钟合计等于时长', () => {
    expect(buildPlaySegments('ESCAPE', 90).map((item) => item.minutes)).toEqual([9, 54, 18, 9]);
    const hall = buildPlaySegments('NPC_HALL', 60);
    expect(hall.map((item) => item.minutes)).toEqual([6, 39, 15]);
    expect(hall.reduce((sum, item) => sum + item.minutes, 0)).toBe(60);
  });

  it('未知类型或 0 时长不渲染时间轴', () => {
    expect(buildPlaySegments('UNKNOWN', 120)).toEqual([]);
    expect(buildPlaySegments('SCRIPT', 0)).toEqual([]);
  });
});

describe('buildAudience', () => {
  it('雾港按优先级生成 ≤6 个胶囊，并保留支持反串', () => {
    const chips = buildAudience(theme(), [
      character({ isCrossGender: true }),
      character({ id: '102', name: '阿蘅', emotionalLine: 'HEAVY', intimacyLevel: 2 }),
    ]).chips;
    expect(chips.length).toBeLessThanOrEqual(6);
    expect(chips).toEqual(
      expect.arrayContaining(['较强惊悚', '需要投入', '16 岁以上', '建议组队', '支持反串']),
    );
  });

  it('星尘生成亲子与陪同文案', () => {
    const chips = buildAudience(
      theme({
        id: '3',
        name: '星尘旅馆',
        type: 'NPC_HALL',
        ageMin: 6,
        minPlayers: 2,
        maxPlayers: 10,
        tags: ['亲子', '奇幻', '互动'],
        horrorLevel: 0,
        difficultyLevel: 1,
        ageNotice: '适合 6 岁以上亲子体验；12 岁以下需成人陪同。',
      }),
      [],
    ).chips;
    expect(chips).toEqual(expect.arrayContaining(['无惊吓', '新手友好', '6 岁以上，需成人陪同', '适合亲子']));
  });

  it('没有主题时返回空胶囊', () => {
    expect(buildAudience(null).chips).toEqual([]);
  });
});

describe('buildCharacterRelations', () => {
  const cast = [
    character({ bio: '港务局稽查科负责人。与林望是旧识，却不愿再提那桩案子。' }),
    character({ id: '102', name: '林望', archetype: '报社记者', bio: '对沈砚既信任又防备。' }),
    character({ id: '103', name: '阿蘅', bio: '与顾长庚有过一次不欢而散的问话。' }),
    character({ id: '106', name: '顾长庚', bio: '与沈砚是上下级。' }),
  ];

  it('按 pairKey 去重，最多 6 条边', () => {
    const relations = buildCharacterRelations(cast);
    const keys = relations.edges.map((edge) => edge.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(relations.edges.length).toBeLessThanOrEqual(6);
    expect(relations.edges[0].line).toContain('林望');
    expect(relations.edges[0].fromName).toBe('沈砚');
    expect(relations.groups).toEqual([]);
  });

  it('边数不足 3 时追加路线分组', () => {
    const relations = buildCharacterRelations([
      character({ bio: '没有提到其他人。' }),
      character({ id: '102', name: '林望', bio: '也没有。', fitTags: ['推理'] }),
    ]);
    expect(relations.edges).toEqual([]);
    expect(relations.groups.length).toBeGreaterThan(0);
    expect(relations.groups[0].names).toContain('沈砚');
  });

  it('少于两个角色不输出关系', () => {
    expect(buildCharacterRelations([character()])).toEqual({ edges: [], groups: [] });
  });
});

describe('辅助函数', () => {
  it('互动强度取最大值', () => {
    expect(maxIntimacy([character({ intimacyLevel: 1 }), character({ id: '2', intimacyLevel: 3 })])).toBe(3);
  });

  it('任务缺失时按类型回落', () => {
    expect(fallbackTask('SCRIPT')).toContain('真相');
    expect(fallbackTask('UNKNOWN')).toBe('');
  });

  it('主题类型映射', () => {
    expect(themeTypeLabel('SCRIPT')).toBe('剧本杀');
    expect(themeTypeLabel('ESCAPE')).toBe('剧情密室');
    expect(themeTypeLabel('NPC_HALL')).toBe('互动馆');
    expect(themeTypeLabel('UNKNOWN')).toBe('UNKNOWN');
  });
});
