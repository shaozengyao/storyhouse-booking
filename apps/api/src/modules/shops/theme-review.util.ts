/**
 * 主题审核域的纯函数：快照、差异与 AI-08 风险映射。
 * 放在 service 外便于单测，也保证门店端与运营端使用同一套口径。
 */

export type ReviewRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'UNKNOWN';

export interface ThemeSnapshot {
  name: string;
  type: string;
  durationMin: number;
  bufferMin: number;
  minPlayers: number;
  maxPlayers: number;
  ageMin: number;
  pricePackage: number;
  priceSeat: number;
  depositType: string;
  depositValue: number;
  description: string;
  ageNotice: string | null;
  sellingPoints: string[];
  horrorLevel: number;
  difficultyLevel: number;
  filingStatus: string;
  filingNo: string | null;
}

export interface PrecheckHit {
  type: string;
  level: string;
  snippet: string;
  suggestion: string;
}

const SNAPSHOT_FIELDS: Array<keyof ThemeSnapshot> = [
  'name',
  'type',
  'durationMin',
  'bufferMin',
  'minPlayers',
  'maxPlayers',
  'ageMin',
  'pricePackage',
  'priceSeat',
  'depositType',
  'depositValue',
  'description',
  'ageNotice',
  'sellingPoints',
  'horrorLevel',
  'difficultyLevel',
  'filingStatus',
  'filingNo',
];

export function splitSellingPoints(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value !== 'string' || !value.trim()) {
    return [];
  }
  return value
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function joinSellingPoints(value: unknown): string | null {
  const list = splitSellingPoints(value).slice(0, 3);
  return list.length ? list.join('|') : null;
}

/** 从 theme 查询行构建统一快照（提交时落库、详情时算差异共用） */
export function buildThemeSnapshot(row: Record<string, unknown>): ThemeSnapshot {
  return {
    name: String(row.name ?? ''),
    type: String(row.type ?? ''),
    durationMin: Number(row.durationMin ?? 0),
    bufferMin: Number(row.bufferMin ?? 0),
    minPlayers: Number(row.minPlayers ?? 0),
    maxPlayers: Number(row.maxPlayers ?? 0),
    ageMin: Number(row.ageMin ?? 0),
    pricePackage: Number(row.pricePackage ?? 0),
    priceSeat: Number(row.priceSeat ?? 0),
    depositType: String(row.depositType ?? 'RATE'),
    depositValue: Number(row.depositValue ?? 0),
    description: String(row.description ?? ''),
    ageNotice: row.ageNotice === null || row.ageNotice === undefined ? null : String(row.ageNotice),
    sellingPoints: splitSellingPoints(row.sellingPoints),
    horrorLevel: Number(row.horrorLevel ?? 0),
    difficultyLevel: Number(row.difficultyLevel ?? 0),
    filingStatus: String(row.filingStatus ?? 'NOT_FILED'),
    filingNo: row.filingNo === null || row.filingNo === undefined ? null : String(row.filingNo),
  };
}

/** 快照与当前值的差异字段（编辑后复审时，审核详情左栏标「已变更」） */
export function diffThemeSnapshot(
  snapshot: Partial<ThemeSnapshot> | null | undefined,
  current: ThemeSnapshot,
): Array<keyof ThemeSnapshot> {
  if (!snapshot) {
    return [];
  }
  return SNAPSHOT_FIELDS.filter((field) => {
    if (!(field in snapshot)) {
      return false;
    }
    return JSON.stringify(snapshot[field]) !== JSON.stringify(current[field]);
  });
}

/**
 * AI-08 结果 → 审核风险等级。
 * 现有 AI-08 返回 overall=PASS/REVIEW/REJECT 与 risks[].level，
 * 这里统一映射为审核工作台使用的 LOW/MEDIUM/HIGH；无预检为 UNKNOWN。
 */
export function mapOverallToRiskLevel(
  overall: string | null | undefined,
  risks: Array<{ level?: string }> = [],
): ReviewRiskLevel {
  const levels = risks.map((risk) => String(risk.level ?? '').toUpperCase());
  if (levels.includes('HIGH') || overall === 'REJECT') {
    return 'HIGH';
  }
  if (levels.includes('MEDIUM') || overall === 'REVIEW') {
    return 'MEDIUM';
  }
  if (overall === 'PASS') {
    return 'LOW';
  }
  return 'UNKNOWN';
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) {
    return fallback;
  }
  if (typeof value === 'object') {
    return value as T;
  }
  if (typeof value !== 'string') {
    return fallback;
  }
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function summarizePrecheck(resultJson: unknown): {
  overall: string;
  riskLevel: ReviewRiskLevel;
  hits: PrecheckHit[];
  checkedAt: string | null;
} {
  const data = parseJson<Record<string, unknown>>(resultJson, {});
  const risks = Array.isArray(data.risks)
    ? (data.risks as Array<Record<string, unknown>>)
    : [];
  const hits: PrecheckHit[] = risks.map((risk) => ({
    type: String(risk.type ?? ''),
    level: String(risk.level ?? ''),
    snippet: String(risk.snippet ?? ''),
    suggestion: String(risk.suggestion ?? ''),
  }));
  const overall = String(data.overall ?? '');
  return {
    overall,
    riskLevel: mapOverallToRiskLevel(overall, hits),
    hits,
    checkedAt: data.checkedAt ? String(data.checkedAt) : null,
  };
}
