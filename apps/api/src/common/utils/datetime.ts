/**
 * 时间与金额工具：库内统一存 Asia/Shanghai 本地时间（DATETIME），
 * 接口输出统一为带 +08:00 的 ISO 8601，避免前端按浏览器时区误解析。
 */
const SH_OFFSET_MS = 8 * 60 * 60 * 1000;

const pad = (value: number): string => String(value).padStart(2, '0');

function toShanghaiParts(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const shifted = new Date(date.getTime() + SH_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

/** 当前上海时间 'YYYY-MM-DD HH:mm:ss' */
export function nowLocal(): string {
  const p = toShanghaiParts(new Date());
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/** 当前上海日期 'YYYY-MM-DD' */
export function todayLocal(): string {
  return nowLocal().slice(0, 10);
}

/** 把任意可解析时间转成库内本地时间字符串 */
export function parseLocal(value: string | Date): string {
  if (value instanceof Date) {
    const p = toShanghaiParts(value);
    return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
  }
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return `${text} 00:00:00`;
  }
  const withOffset = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(text)
    ? `${text.replace(' ', 'T')}${text.length === 16 ? ':00' : ''}+08:00`
    : text;
  const date = new Date(withOffset);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`时间格式不正确: ${value}`);
  }
  return parseLocal(date);
}

/** 库内本地时间 → ISO 8601（+08:00） */
export function toIso(value: string | Date | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const local = typeof value === 'string' ? value : parseLocal(value);
  return `${local.slice(0, 19).replace(' ', 'T')}+08:00`;
}

/** 本地时间加减分钟 */
export function addMinutes(value: string, minutes: number): string {
  const normalized = value.length === 10 ? `${value} 00:00:00` : value;
  const base = new Date(`${normalized.slice(0, 19).replace(' ', 'T')}+08:00`);
  const next = new Date(base.getTime() + minutes * 60 * 1000);
  return parseLocal(next);
}

/** 本地时间加减天数 */
export function addDays(value: string, days: number): string {
  return addMinutes(value, days * 24 * 60);
}

export function dateOnly(value: string | Date): string {
  return typeof value === 'string' ? value.slice(0, 10) : parseLocal(value).slice(0, 10);
}

/** 两个本地时间相差分钟（b - a） */
export function diffMinutes(a: string, b: string): number {
  const start = new Date(`${a.slice(0, 19).replace(' ', 'T')}+08:00`).getTime();
  const end = new Date(`${b.slice(0, 19).replace(' ', 'T')}+08:00`).getTime();
  return Math.round((end - start) / 60000);
}

/**
 * 定金规则（PRD R08）：订单金额 × 比例，且不低于「每人均价下限 × 人数」，
 * 向上取整到元；不超过订单总额。
 */
export function calcDeposit(
  totalAmount: number,
  seats: number,
  rate: number,
  minPerPerson: number,
): number {
  const byRate = Math.ceil((totalAmount * rate) / 100) * 100;
  const byPerson = minPerPerson * seats;
  return Math.min(totalAmount, Math.max(byRate, byPerson));
}

/** 生成对外单号 SHyyyyMMddNNNN */
export function buildOrderNo(sequence: number): string {
  const stamp = todayLocal().replace(/-/g, '');
  return `SH${stamp}${String(sequence).padStart(4, '0')}`;
}

export function maskPhone(phone: string | null | undefined): string {
  if (!phone) {
    return '';
  }
  return phone.length >= 7 ? `${phone.slice(0, 3)}****${phone.slice(-4)}` : phone;
}
