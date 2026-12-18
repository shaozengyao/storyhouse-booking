import type { Theme, ThemeCharacter } from '@storyhouse/types';

/** 沉浸区解析结果：全部来自现有字段，不新增表/接口（规格 §2.2） */
export interface ThemeStory {
  synopsis: string;
  world: string;
  highlights: string[];
  task: string;
  notes: string[];
}

export interface RelationEdge {
  key: string;
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  line: string;
}

export interface RouteGroup {
  tag: string;
  names: string[];
}

export interface CharacterRelations {
  edges: RelationEdge[];
  groups: RouteGroup[];
}

export interface PlaySegment {
  label: string;
  minutes: number;
}

const WORLD_MARK = '【世界观】';
const HIGHLIGHT_MARK = '【看点】';
const NOTE_MARK = '【注意事项】';
const TASK_PATTERN = /^本场任务[:：]\s*(.+)$/;

const TYPE_LABELS: Record<string, string> = {
  SCRIPT: '剧本杀',
  ESCAPE: '剧情密室',
  NPC_HALL: '互动馆',
};

export function themeTypeLabel(type?: string): string {
  const key = String(type ?? '');
  return TYPE_LABELS[key] ?? key;
}

function stripBullet(line: string): string {
  return line.replace(/^[·•\-—]\s*/, '').trim();
}

function linesOf(block: string): string[] {
  return block
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * `description` 四段解析（规格 §2.3）：
 * - 空行分段；恰好/多于 4 段时依次为 故事背景 / 世界观 / 看点 / 注意事项；
 * - 少于 4 段只展示第 1 段，避免把历史文案误当日志；
 * - 全部解析失败时回落到完整简介，不白屏。
 */
export function parseThemeDescription(description?: string): ThemeStory {
  const raw = String(description ?? '').replace(/\r\n/g, '\n').trim();
  const empty: ThemeStory = { synopsis: '', world: '', highlights: [], task: '', notes: [] };
  if (!raw) return empty;

  const blocks = raw
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (blocks.length < 4) {
    return { ...empty, synopsis: raw };
  }

  const world = linesOf(blocks[1])
    .map((line) => (line.startsWith(WORLD_MARK) ? line.slice(WORLD_MARK.length).trim() : line))
    .join('')
    .trim();

  const highlights: string[] = [];
  let task = '';
  for (const line of linesOf(blocks[2])) {
    const text = line.startsWith(HIGHLIGHT_MARK) ? line.slice(HIGHLIGHT_MARK.length).trim() : line;
    const bullet = stripBullet(text);
    if (!bullet) continue;
    const matched = bullet.match(TASK_PATTERN);
    if (matched) {
      if (!task) task = matched[1].trim();
      continue;
    }
    highlights.push(bullet);
  }

  const notes: string[] = [];
  for (const block of blocks.slice(3)) {
    const cleaned = linesOf(block).map((line) =>
      line.startsWith(NOTE_MARK) ? line.slice(NOTE_MARK.length).trim() : line,
    );
    const bullets = cleaned.map(stripBullet).filter(Boolean);
    const source = bullets.length ? bullets : cleaned.filter(Boolean);
    for (const item of source) {
      if (item) notes.push(item);
    }
  }

  return { synopsis: blocks[0], world, highlights, task, notes };
}

const PLAY_TEMPLATES: Record<string, Array<{ label: string; percent: number }>> = {
  SCRIPT: [
    { label: '开场与认人', percent: 10 },
    { label: '搜证与私聊', percent: 45 },
    { label: '集中讨论', percent: 25 },
    { label: '指认与复盘', percent: 20 },
  ],
  ESCAPE: [
    { label: '入场与规则', percent: 10 },
    { label: '解谜与机关', percent: 60 },
    { label: '剧情触发', percent: 20 },
    { label: '复盘', percent: 10 },
  ],
  NPC_HALL: [
    { label: '入场与身份', percent: 10 },
    { label: '互动与选择', percent: 65 },
    { label: '结局与合影', percent: 25 },
  ],
};

/** 玩法节奏：按主题类型模板拆分时长，最后一段补齐，保证合计 = durationMin */
export function buildPlaySegments(type?: string, durationMin?: number): PlaySegment[] {
  const total = Math.max(0, Math.round(Number(durationMin ?? 0)));
  const template = PLAY_TEMPLATES[String(type ?? '')];
  if (!total || !template) return [];

  const segments: PlaySegment[] = [];
  let used = 0;
  template.forEach((item, index) => {
    const minutes =
      index === template.length - 1
        ? Math.max(0, total - used)
        : Math.round((total * item.percent) / 100);
    used += minutes;
    segments.push({ label: item.label, minutes });
  });
  return segments;
}

const TASK_FALLBACKS: Record<string, string> = {
  SCRIPT: '在两小时内翻出旧案的真相，并决定这份真相交给谁',
  ESCAPE: '在时限内解开机关，找到故事里缺席的那个人',
  NPC_HALL: '和演员一起完成一次选择，带走属于你的那段记忆',
};

/** 本场任务缺失时的类型模板，避免出现空任务卡 */
export function fallbackTask(type?: string): string {
  return TASK_FALLBACKS[String(type ?? '')] ?? '';
}

/** 人物关系边：bio 中命中同主题其他角色姓名的句子（规格 §2.4） */
export function buildCharacterRelations(characters: ThemeCharacter[] = []): CharacterRelations {
  const list = characters.filter((item) => item?.name);
  if (list.length < 2) return { edges: [], groups: [] };

  const edges: RelationEdge[] = [];
  const seen = new Set<string>();
  for (const character of list) {
    const sentences = String(character.bio ?? '')
      .split(/[。；]/)
      .map((item) => item.trim())
      .filter(Boolean);
    for (const sentence of sentences) {
      for (const other of list) {
        if (other.id === character.id) continue;
        if (!sentence.includes(other.name)) continue;
        const key = [String(character.id), String(other.id)].sort().join('-');
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push({
          key,
          fromId: String(character.id),
          fromName: character.name,
          toId: String(other.id),
          toName: other.name,
          line: sentence.length > 60 ? `${sentence.slice(0, 60)}…` : sentence,
        });
        if (edges.length >= 6) break;
      }
      if (edges.length >= 6) break;
    }
    if (edges.length >= 6) break;
  }

  const groups: RouteGroup[] = [];
  if (edges.length < 3) {
    const map = new Map<string, string[]>();
    for (const character of list) {
      const tag = character.fitTags?.[0] || '其他';
      const names = map.get(tag) ?? [];
      names.push(character.name);
      map.set(tag, names);
    }
    for (const [tag, names] of map) {
      groups.push({ tag, names });
      if (groups.length >= 4) break;
    }
  }

  return { edges, groups };
}

export interface ThemeAudience {
  chips: string[];
}

/**
 * 适合谁玩（规格 §2.5.2）：按优先级生成最多 6 个胶囊；
 * 第 6 类（反串/互动）优先保留，避免被标签类胶囊挤掉。
 */
export function buildAudience(
  theme: Theme | null,
  characters: ThemeCharacter[] = [],
): ThemeAudience {
  if (!theme) return { chips: [] };

  const candidates: Array<{ text: string; priority: number }> = [];
  const horror = Number(theme.horrorLevel ?? 0);
  if (horror === 0) candidates.push({ text: '无惊吓', priority: 1 });
  else if (horror <= 2) candidates.push({ text: '微惊悚', priority: 1 });
  else if (horror <= 4) candidates.push({ text: '较强惊悚', priority: 1 });
  else candidates.push({ text: '强惊悚', priority: 1 });

  const difficulty = Number(theme.difficultyLevel ?? 0);
  if (difficulty > 0) {
    if (difficulty <= 2) candidates.push({ text: '新手友好', priority: 2 });
    else if (difficulty === 3) candidates.push({ text: '需要投入', priority: 2 });
    else candidates.push({ text: '硬核玩家', priority: 2 });
  }

  const ageMin = Number(theme.ageMin ?? 0);
  if (ageMin > 0) {
    const withGuardian = ageMin < 12 && String(theme.ageNotice ?? '').includes('陪同');
    candidates.push({
      text: withGuardian ? `${ageMin} 岁以上，需成人陪同` : `${ageMin} 岁以上`,
      priority: 3,
    });
  }

  if (Number(theme.minPlayers ?? 0) > 0) {
    candidates.push({
      text: Number(theme.minPlayers) <= 2 ? '小团友好' : '建议组队',
      priority: 4,
    });
  }

  const tags = theme.tags ?? [];
  const tagRules: Array<{ match: string[]; text: string }> = [
    { match: ['亲子'], text: '适合亲子' },
    { match: ['悬疑', '解谜', '推理'], text: '喜欢推理' },
    { match: ['阵营', '机制'], text: '喜欢博弈' },
    { match: ['情感', '沉浸', '演绎'], text: '喜欢演绎' },
  ];
  for (const rule of tagRules) {
    if (rule.match.some((tag) => tags.includes(tag))) {
      candidates.push({ text: rule.text, priority: 5 });
    }
  }

  if (characters.some((item) => item.isCrossGender)) {
    candidates.push({ text: '支持反串', priority: 6 });
  }
  if (characters.some((item) => Number(item.intimacyLevel ?? 0) >= 2)) {
    candidates.push({ text: '有互动接触，可拒绝', priority: 6 });
  }

  const unique: Array<{ text: string; priority: number }> = [];
  for (const item of candidates) {
    if (!unique.some((entry) => entry.text === item.text)) unique.push(item);
  }
  while (unique.length > 6) {
    const removable = [...unique].reverse().find((item) => item.priority < 6);
    if (!removable) break;
    unique.splice(unique.indexOf(removable), 1);
  }
  return { chips: unique.slice(0, 6).map((item) => item.text) };
}

/** 互动强度：取角色最大值，内容分级用 */
export function maxIntimacy(characters: ThemeCharacter[] = []): number {
  return characters.reduce((max, item) => Math.max(max, Number(item.intimacyLevel ?? 0)), 0);
}
