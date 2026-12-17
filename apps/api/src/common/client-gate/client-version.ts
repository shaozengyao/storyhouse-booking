/**
 * 客户端版本比较：只接受 `1` / `1.2` / `1.2.3`（可带 v 前缀），缺失或非法视为未知版本。
 * 未知版本按 0.0.0 处理，台账口径见 docs/v1.3-b3-3c-client-gate.md。
 */
export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
}

const VERSION_PATTERN = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/i;

export function parseClientVersion(raw: string | null | undefined): ParsedVersion | null {
  const matched = VERSION_PATTERN.exec(String(raw ?? '').trim());
  if (!matched) {
    return null;
  }
  return {
    major: Number(matched[1] ?? 0),
    minor: Number(matched[2] ?? 0),
    patch: Number(matched[3] ?? 0),
  };
}

/** 返回 -1 / 0 / 1；任一侧非法时返回 null。 */
export function compareClientVersions(
  left: string | null | undefined,
  right: string | null | undefined,
): number | null {
  const a = parseClientVersion(left);
  const b = parseClientVersion(right);
  if (!a || !b) {
    return null;
  }
  const pairs: Array<[number, number]> = [
    [a.major, b.major],
    [a.minor, b.minor],
    [a.patch, b.patch],
  ];
  for (const [x, y] of pairs) {
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

/** 当前版本是否低于最低支持版本；当前版本缺失按 0.0.0（必然低于任何有效最低版本）。 */
export function isClientVersionBelow(current: string | null | undefined, minimum: string): boolean {
  const normalizedCurrent = parseClientVersion(current) ? String(current).trim() : '0.0.0';
  const result = compareClientVersions(normalizedCurrent, minimum);
  return result === null ? false : result < 0;
}

/** 回显给客户端的规范化版本号（非法/缺失统一为 0.0.0）。 */
export function normalizeClientVersion(raw: string | null | undefined): string {
  const parsed = parseClientVersion(raw);
  return parsed ? `${parsed.major}.${parsed.minor}.${parsed.patch}` : '0.0.0';
}
