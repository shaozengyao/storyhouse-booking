import { describe, expect, it } from 'vitest';
import { SETTLEMENT_STATUS_LABEL } from './staff-api';
import {
  clockOf,
  durationText,
  standbyText,
  statementConsistent,
  statementFormula,
  taskTone,
  timelineOf,
} from './staff-p0';

describe('NPC 场次展示', () => {
  it('ISO 时间取 HH:mm，空值占位', () => {
    expect(clockOf('2026-12-20T19:00:00+08:00')).toBe('19:00');
    expect(clockOf(null)).toBe('--:--');
  });

  it('时长文案按小时+分钟展示', () => {
    expect(durationText(0)).toBe('—');
    expect(durationText(45)).toBe('45 分钟');
    expect(durationText(80)).toBe('1 小时 20 分钟');
    expect(durationText(120)).toBe('2 小时');
  });

  it('时间轴固定四段：到场/妆造/开演/收工', () => {
    const steps = timelineOf({
      callTime: '2026-12-20T19:00:00+08:00',
      makeupEndAt: '2026-12-20T19:30:00+08:00',
      showAt: '2026-12-20T19:30:00+08:00',
      releaseAt: '2026-12-20T21:30:00+08:00',
    });
    expect(steps.map((step) => step.label)).toEqual(['到场', '妆造', '开演', '收工']);
    expect(steps[0].time).toBe('19:00');
    expect(steps[3].time).toBe('21:30');
  });

  it('时间轴只做引导：缺时间的节点不标记为已完成', () => {
    const steps = timelineOf({
      callTime: '2026-12-20T19:00:00+08:00',
      makeupEndAt: '',
      showAt: '',
      releaseAt: '',
    });
    expect(steps.map((step) => step.done)).toEqual([true, false, false, false]);
    expect(steps[1].time).toBe('--:--');
  });

  it('时间轴不做顺序校验：排期时间乱序也按固定四段展示', () => {
    const steps = timelineOf({
      callTime: '2026-12-20T19:30:00+08:00',
      makeupEndAt: '2026-12-20T19:00:00+08:00',
      showAt: '2026-12-20T18:30:00+08:00',
      releaseAt: '2026-12-20T21:30:00+08:00',
    });
    expect(steps.map((step) => step.time)).toEqual(['19:30', '19:00', '18:30', '21:30']);
  });

  it('等戏进行中与已结束文案区分', () => {
    expect(standbyText({ standbyMinutes: 0, standbyOngoing: true, standbySince: '2026-12-20T19:40:00+08:00' })).toContain('等戏中');
    expect(standbyText({ standbyMinutes: 25, standbyOngoing: false, standbySince: null })).toBe('等戏 25 分钟');
    expect(standbyText({ standbyMinutes: 0, standbyOngoing: false, standbySince: null })).toBe('无等戏');
  });

  it('状态色带映射', () => {
    expect(taskTone('OPEN')).toBe('open');
    expect(taskTone('CHECKED_IN')).toBe('checked');
    expect(taskTone('PENDING_REASSIGN')).toBe('reassign');
    expect(taskTone('UNKNOWN')).toBe('done');
  });

  it('结算标签：DONE 是待结算，不是待门店确认', () => {
    expect(SETTLEMENT_STATUS_LABEL.DONE).toBe('待结算');
    expect(SETTLEMENT_STATUS_LABEL.SETTLING).toBe('结算中');
    expect(SETTLEMENT_STATUS_LABEL.SETTLED).toBe('已结算');
  });
});

describe('结算单合计校验', () => {
  it('合计等于明细之和才通过', () => {
    expect(statementConsistent({ total: 37000, detailSum: 37000, consistent: true })).toBe(true);
    expect(statementConsistent({ total: 37000, detailSum: 36000 })).toBe(false);
    expect(statementConsistent({ total: 37000, consistent: false })).toBe(false);
  });

  it('按明细数组二次校验', () => {
    expect(statementConsistent({ total: 37000, items: [{ amount: 30000 }, { amount: 7000 }] })).toBe(true);
    expect(statementConsistent({ total: 37000, items: [{ amount: 30000 }] })).toBe(false);
  });

  it('口径文案只累计场费/妆造/交通，等戏标注不计费', () => {
    const text = statementFormula({
      feeBase: 30000,
      feeMakeup: 5000,
      feeTransport: 2000,
      total: 37000,
      waitMinutes: 45,
      waitReference: 4500,
    });
    expect(text).toContain('370.00 元');
    expect(text).toContain('等戏 45 分钟');
    expect(text).toContain('默认不计费');
  });
});
