/**
 * 内容提示枚举（P0）：不落新表，先用 theme.age_notice 的关键词命中固定枚举。
 * code 与 UI 稿 §11.1 contentFlags.code 对齐，后续接入 theme_content_flag 时只换数据源。
 */
export type ContentFlagGroup = 'ENV' | 'SENSE' | 'INTERACT';

export interface ContentFlag {
  code: string;
  label: string;
  group: ContentFlagGroup;
  note: string;
  /** 强提示：摘要处用红点，但不整块变红 */
  strong?: boolean;
}

export const CONTENT_FLAG_GROUPS: Array<{ key: ContentFlagGroup; label: string }> = [
  { key: 'ENV', label: '环境' },
  { key: 'SENSE', label: '感官' },
  { key: 'INTERACT', label: '互动' },
];

const FLAG_DEFS: Array<ContentFlag & { keywords: string[] }> = [
  {
    code: 'DARK',
    label: '黑暗',
    group: 'ENV',
    note: '场景会关灯或处于低照度环境',
    keywords: ['黑暗', '熄灯', '关灯', '无光', '昏暗'],
  },
  {
    code: 'CONFINEMENT',
    label: '密闭空间',
    group: 'ENV',
    note: '有狭小或封闭空间桥段',
    strong: true,
    keywords: ['密闭', '幽闭', '封闭', '狭小'],
  },
  {
    code: 'GUNSHOT',
    label: '枪声',
    group: 'SENSE',
    note: '出现枪响、爆炸等突发音效',
    strong: true,
    keywords: ['枪声', '枪响', '枪战', '爆炸'],
  },
  {
    code: 'JUMPSCARE',
    label: '惊吓',
    group: 'SENSE',
    note: '含突发惊吓或惊悚桥段',
    strong: true,
    keywords: ['惊悚', '惊吓', '恐怖', '鬼', '慎入'],
  },
  {
    code: 'BLOOD',
    label: '血腥',
    group: 'SENSE',
    note: '可能出现少量血渍或伤口妆效',
    strong: true,
    keywords: ['血腥', '血'],
  },
  {
    code: 'ALCOHOL',
    label: '酒精',
    group: 'SENSE',
    note: '场景涉及饮酒道具，不提供真实酒精',
    keywords: ['酒精', '饮酒', '喝酒'],
  },
  {
    code: 'FLASH',
    label: '闪光',
    group: 'SENSE',
    note: '含频闪或强光效果',
    keywords: ['闪光', '频闪', '强光'],
  },
  {
    code: 'SOLO_TASK',
    label: '单人任务',
    group: 'INTERACT',
    note: '需独自离队完成任务',
    keywords: ['单人任务', '单独行动', '独自', '单线'],
  },
  {
    code: 'TOUCH',
    label: '身体接触',
    group: 'INTERACT',
    note: '演员可能在剧情内进行接触',
    keywords: ['身体接触', '肢体接触', '牵手', '亲密'],
  },
];

/** 从适龄提示里解析内容提示；无命中返回空数组（整块不渲染） */
export function resolveContentFlags(ageNotice?: string | null): ContentFlag[] {
  const text = String(ageNotice ?? '');
  if (!text.trim()) return [];
  return FLAG_DEFS.filter((flag) => flag.keywords.some((keyword) => text.includes(keyword))).map(
    ({ keywords: _keywords, ...flag }) => flag,
  );
}

/** 强提示优先、其余保持原顺序（规格 §2.5.3：雾港摘要必须是“密闭空间 · 枪声 · 惊吓”） */
export function orderContentFlags(flags: ContentFlag[]): ContentFlag[] {
  return [...flags].sort((left, right) => Number(Boolean(right.strong)) - Number(Boolean(left.strong)));
}

/** 摘要文案：强提示优先，最多 3 条，超出交给「查看全部」 */
export function contentSummary(flags: ContentFlag[]): string {
  return orderContentFlags(flags)
    .slice(0, 3)
    .map((flag) => flag.label)
    .join(' · ');
}
