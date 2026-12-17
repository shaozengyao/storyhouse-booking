import { describe, expect, it } from 'vitest';
import { contentSummary, orderContentFlags, resolveContentFlags } from './content-flags';

describe('contentSummary', () => {
  it('强提示优先：雾港摘要为“密闭空间 · 枪声 · 惊吓”', () => {
    const flags = resolveContentFlags(
      '本主题含悬疑推理、惊悚与突发惊吓桥段，场景会关灯并出现枪声，B2 货舱为密闭空间；建议 16 岁以上玩家体验。',
    );
    expect(contentSummary(flags)).toBe('密闭空间 · 枪声 · 惊吓');
  });

  it('星尘只命中身体接触', () => {
    const flags = resolveContentFlags('剧情含牵手等轻度身体接触；12 岁以下需成人陪同。');
    expect(contentSummary(flags)).toBe('身体接触');
  });

  it('排序不修改原数组', () => {
    const flags = resolveContentFlags('关灯，有枪声。');
    const ordered = orderContentFlags(flags);
    expect(ordered).not.toBe(flags);
    expect(flags[0].code).toBe('DARK');
  });
});
