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
