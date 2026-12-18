import { describe, expect, it } from 'vitest';
import {
  buildDayTimeline,
  countdownText,
  dutySummary,
  nextCountdown,
  nextTaskOf,
  npcStatusLabel,
  timelineSummary,
  todayStats,
  toneLabel,
} from './staff-npc';

const NOW = new Date('2026-12-20T18:30:00+08:00').getTime();

function task(overrides: Record<string, unknown> = {}) {
  return {
    id: '1',
    status: 'ACCEPTED' as const,
    startAt: '2026-12-20T19:00:00+08:00',
    endAt: '2026-12-20T21:00:00+08:00',
    callTime: '2026-12-20T18:00:00+08:00',
    ...overrides,
  };
}

describe('NPC 工作台取数', () => {
  it('下一场取还没结束的最早一场，已完成/已取消不参与', () => {
    const next = nextTaskOf(
      [
        task({ id: 'done', status: 'DONE', startAt: '2026-12-20T14:00:00+08:00' }),
        task({ id: 'later', startAt: '2026-12-20T20:30:00+08:00', callTime: '2026-12-20T19:45:00+08:00' }),
        task({ id: 'next', startAt: '2026-12-20T19:00:00+08:00' }),
        task({ id: 'cancelled', status: 'CANCELLED', startAt: '2026-12-20T18:40:00+08:00' }),
      ],
      NOW,
    );
    expect(next?.id).toBe('next');
  });

  it('已结束的场次不当作下一场；没有任务时返回 null', () => {
    expect(
      nextTaskOf([task({ endAt: '2026-12-20T18:00:00+08:00' })], NOW),
    ).toBeNull();
    expect(nextTaskOf([], NOW)).toBeNull();
  });

  it('结束时间缺失时按开场后 3 小时兜底', () => {
    expect(
      nextTaskOf([task({ endAt: undefined, startAt: '2026-12-20T17:00:00+08:00' })], NOW)?.id,
    ).toBe('1');
  });

  it('状态文案覆盖挂起与全部状态', () => {
    expect(npcStatusLabel({ status: 'ACCEPTED', conflictHold: 'PENDING' })).toBe('待店长确认');
    expect(npcStatusLabel({ status: 'CHECKED_IN', conflictHold: 'NONE' })).toBe('已到岗');
    expect(npcStatusLabel({ status: 'PENDING_REASSIGN', conflictHold: 'NONE' })).toBe('待改派');
  });

  it('倒计时按分/小时/天分档，过期给已到时间', () => {
    expect(countdownText('2026-12-20T18:40:00+08:00', NOW)).toBe('10 分');
    expect(countdownText('2026-12-20T20:30:00+08:00', NOW)).toBe('2 小时');
    expect(countdownText('2026-12-20T21:15:00+08:00', NOW)).toBe('2 小时 45 分');
    expect(countdownText('2026-12-22T08:30:00+08:00', NOW)).toBe('1 天 14 小时');
    expect(countdownText('2026-12-20T18:00:00+08:00', NOW)).toBe('已到时间');
    expect(countdownText(null, NOW)).toBe('—');
  });

  it('主倒计时先看到场，到场后看开演', () => {
    expect(nextCountdown(task(), NOW)).toEqual({
      label: '距开演',
      value: '30 分',
      target: '2026-12-20T19:00:00+08:00',
    });
    expect(nextCountdown(task({ callTime: '2026-12-20T18:45:00+08:00' }), NOW)).toEqual({
      label: '距到场',
      value: '15 分',
      target: '2026-12-20T18:45:00+08:00',
    });
    expect(nextCountdown(task({ startAt: '2026-12-20T18:00:00+08:00' }), NOW).value).toBe('已开演');
  });

  it('今日统计区分待接单、进行中与已完成', () => {
    expect(
      todayStats([
        { status: 'OPEN' },
        { status: 'ACCEPTED' },
        { status: 'CHECKED_IN' },
        { status: 'DONE' },
        { status: 'CANCELLED' },
      ]),
    ).toEqual({ total: 5, done: 1, pending: 1, active: 2 });
  });
});

describe('NPC 今日时间轴', () => {
  const schedule = [
    {
      taskId: '11',
      themeName: '雾港谜案',
      roomName: 'A 厅',
      roleLabel: 'NPC',
      characterName: '老周',
      callTime: '2026-12-20T18:00:00+08:00',
      makeupEndAt: '2026-12-20T18:40:00+08:00',
      showAt: '2026-12-20T19:00:00+08:00',
      releaseAt: '2026-12-20T21:00:00+08:00',
      statusLabel: '已接单',
    },
    {
      taskId: '12',
      themeName: '民国夜行',
      roomName: 'B 厅',
      roleLabel: 'NPC',
      characterName: null,
      callTime: '2026-12-20T19:45:00+08:00',
      makeupEndAt: '2026-12-20T20:15:00+08:00',
      showAt: '2026-12-20T20:30:00+08:00',
      releaseAt: '2026-12-20T22:30:00+08:00',
      statusLabel: '已接单',
    },
  ];

  it('打卡与场次节点合并后按时间排序，当前/下一节点唯一', () => {
    const nodes = buildDayTimeline(
      schedule,
      [{ type: 'IN', punchAt: '2026-12-20T17:50:00+08:00' }],
      NOW,
    );
    expect(nodes[0].kind).toBe('PUNCH');
    expect(nodes[0].title).toBe('上班打卡');
    expect(nodes.map((node) => node.time)).toEqual([
      '17:50',
      '18:00',
      '18:40',
      '19:00',
      '19:45',
      '20:15',
      '20:30',
      '21:00',
      '22:30',
    ]);
    const summary = timelineSummary(nodes);
    expect(summary.current?.title).toBe('到场');
    expect(summary.next?.title).toBe('妆造就绪');
    expect(nodes.filter((node) => node.tone === 'now')).toHaveLength(1);
    expect(nodes.filter((node) => node.tone === 'next')).toHaveLength(1);
  });

  it('节点副标题带角色位与角色名，不含玩家信息；角色为空给标准流程', () => {
    const nodes = buildDayTimeline(schedule, [], NOW);
    expect(nodes[1].sub).toContain('雾港谜案 · A 厅 · NPC · 老周 · 已接单');
    expect(nodes[4].sub).toContain('按标准流程');
    expect(nodes.map((node) => node.sub).join(' ')).not.toMatch(/订单|手机号|玩家姓名/);
  });

  it('妆造结束与开演同一时刻时不重复出节点', () => {
    const nodes = buildDayTimeline(
      [{ ...schedule[0], makeupEndAt: '2026-12-20T19:00:00+08:00' }],
      [],
      NOW,
    );
    expect(nodes.filter((node) => node.kind === 'MAKEUP')).toHaveLength(0);
    expect(nodes.filter((node) => node.kind === 'SHOW')).toHaveLength(1);
  });

  it('没有任务时只显示打卡节点；空时间轴摘要为空', () => {
    const nodes = buildDayTimeline([], [{ type: 'OUT', punchAt: '2026-12-20T23:10:00+08:00' }], NOW);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].tone).toBe('next');
    expect(timelineSummary(nodes).next?.title).toBe('下班打卡');
    const empty = buildDayTimeline([], [], NOW);
    expect(empty).toHaveLength(0);
    expect(timelineSummary(empty)).toEqual({ current: null, next: null });
  });

  it('节点状态有文字，不只靠颜色', () => {
    expect(toneLabel('done')).toBe('已过');
    expect(toneLabel('now')).toBe('现在');
    expect(toneLabel('next')).toBe('接下来');
    expect(toneLabel('idle')).toBe('未到');
  });

  it('今日打卡只取当天，上班取首条、下班取末条', () => {
    expect(
      dutySummary(
        [
          { date: '2026-12-19', type: 'IN', punchAt: '2026-12-19T17:50:00+08:00' },
          { date: '2026-12-20', type: 'IN', punchAt: '2026-12-20T17:52:00+08:00' },
          { date: '2026-12-20', type: 'OUT', punchAt: '2026-12-20T18:10:00+08:00' },
          { date: '2026-12-20', type: 'OUT', punchAt: '2026-12-20T23:05:00+08:00' },
        ],
        '2026-12-20',
      ),
    ).toEqual({ inAt: '17:52', outAt: '23:05' });
    expect(dutySummary([], '2026-12-20')).toEqual({ inAt: '', outAt: '' });
  });
});
