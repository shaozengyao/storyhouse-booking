import type { Slot } from '@/types/domain';
import type { StatusSemantic } from '@/utils/format';
import { slotSemantic, SLOT_STATUS } from '@/utils/format';

/** 日视图时间轴：10:00–24:00，共 840 分钟（与 UI 规格 §2.2 一致） */
export const DAY_START_HOUR = 10;
export const DAY_TOTAL_MIN = 840;

export type SlotTier = 'A' | 'B' | 'C' | 'D';

export interface SlotBlock {
  key: string;
  slots: Slot[];
  conflict: boolean;
  conflictReason: string;
  startMin: number;
  endMin: number;
  leftPx: number;
  widthPx: number;
  tier: SlotTier;
  status: StatusSemantic;
  label: string;
  shortLabel: string;
  startLabel: string;
  endLabel: string;
  sold: number;
  capacity: number;
  dmName: string;
  overlapMin: number;
  connectedToPrev: boolean;
}

export interface RoomBlockRow {
  roomId: string;
  roomName: string;
  capacity: number;
  bufferMin: number;
  blocks: SlotBlock[];
}

const SHORT_LABELS: Record<string, string> = {
  PUBLISHED: '待',
  LOCKED: '待',
  CONFIRMED: '成',
  IN_PROGRESS: '演',
  RESETTING: '复',
  CONFLICT: '冲',
};

function toMinutes(iso: string): number {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 0;
  }
  return date.getHours() * 60 + date.getMinutes();
}

function hhmm(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function slotStartMin(slot: Slot): number {
  const start = toMinutes(slot.startAt);
  return Math.max(0, Math.min(DAY_TOTAL_MIN, start - DAY_START_HOUR * 60));
}

function labelOfMinute(minuteFromDayStart: number): string {
  const total = DAY_START_HOUR * 60 + minuteFromDayStart;
  const hour = Math.floor(total / 60);
  const minute = total % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function slotEndMin(slot: Slot): number {
  const start = slotStartMin(slot);
  return Math.min(DAY_TOTAL_MIN, start + Math.max(1, slot.durationMin));
}

/** ppm = max(1.3, (boardWidth − 64) / 840)，1440 基准约 1.32 */
export function calcPpm(boardWidth: number): number {
  return Math.max(1.3, (boardWidth - 64) / DAY_TOTAL_MIN);
}

function tierOf(widthPx: number): SlotTier {
  if (widthPx >= 120) return 'A';
  if (widthPx >= 64) return 'B';
  if (widthPx >= 28) return 'C';
  return 'D';
}

function displayWidth(rawPx: number, gapPx: number): number {
  if (gapPx >= 28 && rawPx < 28) {
    return 28;
  }
  if (gapPx < 28) {
    // 间隙不足时按实际宽度渲染，下限 12，但绝不压到下一块
    return Math.max(Math.min(rawPx, Math.max(gapPx - 1, 6)), Math.min(12, Math.max(gapPx - 1, 6)));
  }
  return Math.max(rawPx, 12);
}

/**
 * 把同房间场次编排为块：重叠聚合为冲突块（传递闭包），首尾相接为连场，不标冲突。
 * 视图只负责用返回的 px 画块，禁止再在模板里做裁切推断。
 */
export function buildRoomBlocks(slots: Slot[], ppm: number): SlotBlock[] {
  const sorted = [...slots].sort(
    (a, b) => slotStartMin(a) - slotStartMin(b) || a.durationMin - b.durationMin,
  );
  const blocks: SlotBlock[] = [];
  let index = 0;

  while (index < sorted.length) {
    const group: Slot[] = [sorted[index]];
    let groupEnd = slotEndMin(sorted[index]);
    let cursor = index + 1;
    while (cursor < sorted.length && slotStartMin(sorted[cursor]) < groupEnd) {
      group.push(sorted[cursor]);
      groupEnd = Math.max(groupEnd, slotEndMin(sorted[cursor]));
      cursor += 1;
    }

    const startMin = slotStartMin(group[0]);
    const endMin = groupEnd;
    const rawWidth = (endMin - startMin) * ppm;
    const nextStart = sorted[cursor] ? slotStartMin(sorted[cursor]) : DAY_TOTAL_MIN;
    const gapPx = Math.max(0, (nextStart - endMin) * ppm);
    const widthPx = conflictOrWindow(group, rawWidth, gapPx);
    const conflict = group.length > 1;
    const overlapMin = conflict
      ? Math.max(
          0,
          group.reduce((sum, item) => sum + Math.max(1, item.durationMin), 0) -
            (endMin - startMin),
        )
      : 0;
    const primary = group[0];
    const semantic: StatusSemantic = conflict ? 'conflict' : slotSemantic(primary.status);
    const statusLabel =
      group.length > 1
        ? `冲突 · ${group.length} 场重叠 ${overlapMin} 分钟`
        : SLOT_STATUS[primary.status]?.label ?? '未知状态';

    blocks.push({
      key: conflict ? `conflict-${group.map((slot) => slot.id).join('-')}` : primary.id,
      slots: group,
      conflict,
      conflictReason: conflict
        ? `房间：${primary.roomName} · 重叠 ${overlapMin} 分钟`
        : '',
      startMin,
      endMin,
      leftPx: startMin * ppm,
      widthPx,
      tier: tierOf(widthPx),
      status: semantic,
      label: statusLabel,
      shortLabel: conflict ? '冲' : SHORT_LABELS[primary.status] ?? '',
      startLabel: conflict ? labelOfMinute(startMin) : hhmm(primary.startAt),
      endLabel: conflict ? labelOfMinute(endMin) : hhmm(primary.endAt),
      sold: group.reduce((sum, item) => sum + Number(item.soldSeats ?? 0), 0),
      capacity: group.reduce((sum, item) => sum + Number(item.maxPlayers ?? 0), 0),
      dmName: primary.staffNames ?? '',
      overlapMin,
      connectedToPrev: false,
    });
    index = cursor;
  }

  for (let i = 1; i < blocks.length; i += 1) {
    const prev = blocks[i - 1];
    const current = blocks[i];
    const prevSlot = prev.slots[prev.slots.length - 1];
    const currentSlot = current.slots[0];
    blocks[i].connectedToPrev =
      !current.conflict &&
      !prev.conflict &&
      slotEndMin(prevSlot) === slotStartMin(currentSlot) &&
      prevSlot.themeId === currentSlot.themeId;
  }

  return blocks;
}

function conflictOrWindow(group: Slot[], rawWidth: number, gapPx: number): number {
  if (group.length > 1) {
    return Math.max(rawWidth, 12);
  }
  return displayWidth(rawWidth, gapPx);
}

export function buildBoardRows(rooms: Array<{ id: string; name: string; capacity: number; bufferMin: number }>, slots: Slot[], ppm: number): RoomBlockRow[] {
  return rooms.map((room) => {
    const roomSlots = slots.filter((slot) => slot.roomId === room.id && slot.status !== 'CANCELLED');
    return {
      roomId: room.id,
      roomName: room.name,
      capacity: room.capacity,
      bufferMin: room.bufferMin,
      blocks: buildRoomBlocks(roomSlots, ppm),
    };
  });
}

export function blocksLayoutWidth(ppm: number): number {
  return Math.round(DAY_TOTAL_MIN * ppm);
}

export function currentTimePx(ppm: number, now = new Date()): number | null {
  const minutes = now.getHours() * 60 + now.getMinutes() - DAY_START_HOUR * 60;
  if (minutes < 0 || minutes > DAY_TOTAL_MIN) {
    return null;
  }
  return minutes * ppm;
}
