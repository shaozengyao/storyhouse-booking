import type { ScheduleItem, StaffTask } from './staff-api';

/**
 * NPC 端 P0 展示口径：只做取数与排序，不发请求、不伪造数据。
 * 所有页面共用，避免「工作台 / 任务 / 时间轴 / 我的」四套算法漂移。
 */

export const NPC_TASK_STATUS_LABEL: Record<string, string> = {
  OPEN: '待接单',
  ACCEPTED: '已接单',
  CHECKED_IN: '已到岗',
  DONE: '已完成',
  PENDING_REASSIGN: '待改派',
  ABSENT: '缺岗',
  CANCELLED: '已取消',
};

export function npcStatusLabel(task: Pick<StaffTask, 'status' | 'conflictHold'>): string {
  if (task.conflictHold === 'PENDING') {
    return '待店长确认';
  }
  return NPC_TASK_STATUS_LABEL[task.status] ?? task.status;
}

/** 参与「下一场」计算的状态：已完成的本身不算下一场，待改派仍要提示 */
const NEXT_STATUS = new Set(['OPEN', 'ACCEPTED', 'CHECKED_IN', 'PENDING_REASSIGN']);

function timeOf(iso: string | null | undefined): number {
  if (!iso) {
    return Number.NaN;
  }
  return new Date(iso).getTime();
}

/**
 * 下一场：按开场时间升序，取「还没结束」的第一场。
 * 结束时间缺失时按开场后 3 小时兜底，避免上一场一直挂在首屏。
 */
export function nextTaskOf<T extends Pick<StaffTask, 'id' | 'status' | 'startAt' | 'endAt'>>(
  tasks: T[],
  now: number,
): T | null {
  const list = tasks
    .filter((task) => NEXT_STATUS.has(task.status))
    .map((task) => ({
      task,
      start: timeOf(task.startAt),
      end: timeOf(task.endAt) || timeOf(task.startAt) + 3 * 3600 * 1000,
    }))
    .filter((item) => !Number.isNaN(item.start) && item.end >= now)
    .sort((a, b) => a.start - b.start);
  return list.length ? list[0].task : null;
}

/** 倒计时人话文案：分钟级足够，秒级抖动不在客服口径里 */
export function countdownText(target: string | null | undefined, now: number): string {
  const at = timeOf(target);
  if (Number.isNaN(at)) {
    return '—';
  }
  const diff = at - now;
  if (diff <= 0) {
    return '已到时间';
  }
  const minutes = Math.ceil(diff / 60000);
  if (minutes < 60) {
    return `${minutes} 分`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
  }
  const days = Math.floor(hours / 24);
  return `${days} 天 ${hours % 24} 小时`;
}

/** 下一场卡的主倒计时：先看到场，到场后看开演 */
export function nextCountdown(
  task: Pick<StaffTask, 'callTime' | 'startAt'>,
  now: number,
): { label: string; value: string; target: string } {
  const callAt = timeOf(task.callTime);
  const showAt = timeOf(task.startAt);
  if (!Number.isNaN(callAt) && callAt > now) {
    return { label: '距到场', value: countdownText(task.callTime, now), target: task.callTime ?? '' };
  }
  if (!Number.isNaN(showAt) && showAt > now) {
    return { label: '距开演', value: countdownText(task.startAt, now), target: task.startAt };
  }
  return { label: '状态', value: '已开演', target: '' };
}

export interface NpcTodayStats {
  total: number;
  done: number;
  pending: number;
  active: number;
}

/** 今日任务统计：待接单单独计数，已完成不计入进行中 */
export function todayStats(tasks: Array<Pick<StaffTask, 'status'>>): NpcTodayStats {
  return {
    total: tasks.length,
    done: tasks.filter((task) => task.status === 'DONE').length,
    pending: tasks.filter((task) => task.status === 'OPEN').length,
    active: tasks.filter((task) => ['ACCEPTED', 'CHECKED_IN'].includes(task.status)).length,
  };
}

export type NpcTimelineTone = 'done' | 'now' | 'next' | 'idle';

export interface NpcTimelineNode {
  key: string;
  /** 节点类型：打卡 / 到场 / 妆造 / 开演 / 收工 */
  kind: 'PUNCH' | 'CALL' | 'MAKEUP' | 'SHOW' | 'RELEASE';
  at: string;
  time: string;
  title: string;
  sub: string;
  tone: NpcTimelineTone;
}

export interface NpcPunchLike {
  type: 'IN' | 'OUT' | string;
  punchAt: string;
  status?: string;
}

function clock(iso: string): string {
  return iso.length >= 16 ? iso.slice(11, 16) : '--:--';
}

/**
 * 今日时间轴：打卡 + 每场任务的关键节点合并后按时间排序。
 * 当前节点 = 最后一个已到时间的节点；下一节点 = 第一个未到时间的节点。
 * 不读取、也不展示任何玩家信息。
 */
export function buildDayTimeline(
  tasks: Array<Pick<ScheduleItem, 'taskId' | 'themeName' | 'roomName' | 'roleLabel' | 'characterName' | 'callTime' | 'makeupEndAt' | 'showAt' | 'releaseAt' | 'statusLabel'>>,
  punches: NpcPunchLike[],
  now: number,
): NpcTimelineNode[] {
  const nodes: NpcTimelineNode[] = [];

  for (const punch of punches) {
    if (!punch.punchAt) {
      continue;
    }
    nodes.push({
      key: `punch-${punch.type}-${punch.punchAt}`,
      kind: 'PUNCH',
      at: punch.punchAt,
      time: clock(punch.punchAt),
      title: punch.type === 'IN' ? '上班打卡' : '下班打卡',
      sub: '员工打卡记录',
      tone: 'idle',
    });
  }

  for (const task of tasks) {
    const role = `${task.roleLabel} · ${task.characterName || '按标准流程'}`;
    const sub = `${task.themeName} · ${task.roomName} · ${role} · ${task.statusLabel}`;
    const push = (kind: NpcTimelineNode['kind'], iso: string | null, title: string) => {
      if (!iso) {
        return;
      }
      nodes.push({
        key: `${task.taskId}-${kind}`,
        kind,
        at: iso,
        time: clock(iso),
        title,
        sub,
        tone: 'idle',
      });
    };
    push('CALL', task.callTime, '到场');
    if (task.makeupEndAt && task.makeupEndAt !== task.showAt) {
      push('MAKEUP', task.makeupEndAt, '妆造就绪');
    }
    push('SHOW', task.showAt, '开演');
    push('RELEASE', task.releaseAt, '收工');
  }

  nodes.sort((a, b) => timeOf(a.at) - timeOf(b.at));
  const nowIndex = nodes.reduce((last, node, index) => (timeOf(node.at) <= now ? index : last), -1);
  return nodes.map((node, index) => {
    if (index < nowIndex) {
      return { ...node, tone: 'done' };
    }
    if (index === nowIndex) {
      return { ...node, tone: 'now' };
    }
    return { ...node, tone: index === nowIndex + 1 ? 'next' : 'idle' };
  });
}

/** 时间轴首屏摘要：当前段 + 下一段，不依赖进度百分比 */
export function timelineSummary(nodes: NpcTimelineNode[]): {
  current: NpcTimelineNode | null;
  next: NpcTimelineNode | null;
} {
  return {
    current: nodes.find((node) => node.tone === 'now') ?? null,
    next: nodes.find((node) => node.tone === 'next') ?? null,
  };
}

/** 时间轴节点状态文字：不只靠颜色 */
export function toneLabel(tone: NpcTimelineTone): string {
  switch (tone) {
    case 'done':
      return '已过';
    case 'now':
      return '现在';
    case 'next':
      return '接下来';
    default:
      return '未到';
  }
}

/** 今日打卡摘要：只显示自己的上下班时间 */
export function dutySummary(
  items: Array<{ date: string; type: string; punchAt: string; status?: string }>,
  today: string,
): { inAt: string; outAt: string } {
  const todayItems = items.filter((item) => item.date === today);
  const inItem = todayItems.find((item) => item.type === 'IN');
  const outItem = [...todayItems].reverse().find((item) => item.type === 'OUT');
  return {
    inAt: inItem ? clock(inItem.punchAt) : '',
    outAt: outItem ? clock(outItem.punchAt) : '',
  };
}
