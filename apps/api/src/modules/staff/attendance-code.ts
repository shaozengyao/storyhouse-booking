import { createHmac } from 'node:crypto';

/**
 * 门店打卡码：服务端按「门店 + 日期」派生，8 位数字，每日轮换。
 * 库里不落明文（见 db-v2/migration-b2-1-staff.sql），门店端展示、员工扫码校验。
 */
export function dailyAttendanceCode(shopId: number, date: string, secret: string): string {
  const digest = createHmac('sha256', secret).update(`attendance:${shopId}:${date}`).digest('hex');
  const value = BigInt(`0x${digest.slice(0, 12)}`) % 100_000_000n;
  return value.toString().padStart(8, '0');
}

/** 邀请码时间片：30 分钟一档，格式 YYYYMMDDHHMM（MM 只取 00/30） */
export function inviteBucket(at: string): string {
  const half = Number(at.slice(14, 16)) < 30 ? '00' : '30';
  return `${at.slice(0, 13).replace(/[-: ]/g, '')}${half}`;
}

/**
 * 员工绑定邀请码：门店 + 30 分钟窗口派生的 6 位数字。
 * 店长在门店端「员工打卡码」页展示，员工输入即可绑定，避免暴露 bind:<shopId> 技术串；
 * 过期自动失效（当前窗口与上一窗口均可用，容忍跨窗口边界）。
 */
export function staffInviteCode(shopId: number, at: string, secret: string): string {
  const digest = createHmac('sha256', secret)
    .update(`staff-invite:${shopId}:${inviteBucket(at)}`)
    .digest('hex');
  const value = BigInt(`0x${digest.slice(0, 12)}`) % 1_000_000n;
  return value.toString().padStart(6, '0');
}

export interface AttendanceScene {
  shopId: number;
  date: string;
  code: string;
}

/** 解析扫码 scene：att:<shopId>:<YYYYMMDD>:<code> */
export function parseAttendanceScene(scene: string | undefined | null): AttendanceScene | null {
  if (!scene) {
    return null;
  }
  const match = /^att:(\d+):(\d{8}):(\d{8})$/.exec(scene.trim());
  if (!match) {
    return null;
  }
  const raw = match[2];
  return {
    shopId: Number(match[1]),
    date: `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`,
    code: match[3],
  };
}

/** 两点间球面距离（米），Haversine */
export function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (value: number): number => (value * Math.PI) / 180;
  const earthRadius = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}
