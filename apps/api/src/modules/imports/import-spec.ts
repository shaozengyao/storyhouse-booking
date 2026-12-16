/**
 * B2-1 Excel 导入：模板与校验规则。
 *
 * 与 B1-5 开店代录复用同一套表头与校验口径（deploy/onboarding/import-onboarding.mjs）：
 * - 只接受标准收集表，不解析门店原始表；
 * - 表头为英文字段名，Excel 打开 CSV 即可编辑；
 * - 错误逐行返回行号与原因，错误行不允许确认导入。
 */
export const IMPORT_TYPES = ['THEME', 'ROOM', 'STAFF'] as const;
export type ImportType = (typeof IMPORT_TYPES)[number];

export const IMPORT_TYPE_LABELS: Record<ImportType, string> = {
  THEME: '主题',
  ROOM: '场地',
  STAFF: '人员',
};

export const THEME_TYPES = ['SCRIPT', 'ESCAPE', 'NPC_HALL'];
export const ROOM_STATUS = ['IDLE', 'MAINTENANCE'];
export const SKILLS = ['DM', 'NPC', 'CONTROL', 'MAKEUP'];
export const EMPLOYMENT_TYPES = ['FULL', 'PART'];
const PHONE_PATTERN = /^1\d{10}$|^0\d{2,3}-?\d{7,8}$/;

export interface ImportColumn {
  key: string;
  label: string;
  required: boolean;
  hint?: string;
}

export interface ImportSpec {
  type: ImportType;
  title: string;
  columns: ImportColumn[];
  sample: Record<string, string>;
}

export const IMPORT_SPECS: Record<ImportType, ImportSpec> = {
  THEME: {
    type: 'THEME',
    title: '主题收集表',
    columns: [
      { key: 'name', label: '主题名', required: true },
      { key: 'type', label: '类型', required: true, hint: THEME_TYPES.join(' / ') },
      { key: 'duration_min', label: '时长（分钟）', required: true },
      { key: 'buffer_min', label: '复位缓冲（分钟）', required: false, hint: '默认 30' },
      { key: 'min_players', label: '最少人数', required: true },
      { key: 'max_players', label: '最多人数', required: true },
      { key: 'price_package_yuan', label: '包场价（元）', required: true },
      { key: 'price_seat_yuan', label: '人均价（元）', required: true },
      { key: 'deposit_value', label: '定金比例', required: false, hint: '0–1，默认 0.3' },
      { key: 'selling_points', label: '卖点', required: false },
    ],
    sample: {
      name: '雾港来信',
      type: 'SCRIPT',
      duration_min: '90',
      buffer_min: '30',
      min_players: '4',
      max_players: '6',
      price_package_yuan: '1288',
      price_seat_yuan: '168',
      deposit_value: '0.3',
      selling_points: '沉浸搜证|双结局',
    },
  },
  ROOM: {
    type: 'ROOM',
    title: '场地收集表',
    columns: [
      { key: 'name', label: '场地名', required: true },
      { key: 'capacity', label: '容量', required: true },
      { key: 'status', label: '状态', required: false, hint: ROOM_STATUS.join(' / '), },
      { key: 'theme_names', label: '承载主题', required: true, hint: '多个用 | 分隔' },
    ],
    sample: {
      name: 'A 厅',
      capacity: '8',
      status: 'IDLE',
      theme_names: '雾港来信',
    },
  },
  STAFF: {
    type: 'STAFF',
    title: '人员收集表',
    columns: [
      { key: 'name', label: '姓名', required: true },
      { key: 'phone', label: '手机号', required: true },
      { key: 'employment_type', label: '用工类型', required: true, hint: EMPLOYMENT_TYPES.join(' / ') },
      { key: 'skills', label: '技能', required: true, hint: SKILLS.join(' / ') },
      { key: 'theme_names', label: '可带主题', required: false, hint: '多个用 | 分隔，留空为通用' },
    ],
    sample: {
      name: '林一',
      phone: '13800000000',
      employment_type: 'PART',
      skills: 'DM|NPC',
      theme_names: '雾港来信',
    },
  },
};

export interface ImportRow {
  rowNo: number;
  values: Record<string, string>;
  status: 'OK' | 'WARN' | 'ERROR';
  message: string | null;
}

export interface ImportIssue {
  rowNo: number;
  field: string | null;
  message: string;
}

export interface ImportValidation {
  rows: ImportRow[];
  errors: ImportIssue[];
  warnings: ImportIssue[];
}

export interface ExistingShopState {
  themeNames: Set<string>;
  roomNames: Set<string>;
  staffPhones: Set<string>;
}

/** 最小 CSV 解析：支持引号包裹、双引号转义、CRLF（与 B1-5 脚本同一实现口径） */
export function parseCsv(content: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < content.length; index += 1) {
    const char = content[index];
    if (quoted) {
      if (char === '"' && content[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((item) => item.some((cell) => cell.trim() !== ''));
}

/** 表头校验 + 行数据映射；缺表头直接整批失败 */
export function parseSheet(
  type: ImportType,
  content: string,
): { rows: ImportRow[]; headerErrors: string[] } {
  const spec = IMPORT_SPECS[type];
  const table = parseCsv(content.replace(/^\uFEFF/, ''));
  if (!table.length) {
    return { rows: [], headerErrors: ['文件为空'] };
  }
  const [header, ...body] = table;
  const headers = header.map((cell) => cell.trim());
  const missing = spec.columns
    .filter((column) => column.required && !headers.includes(column.key))
    .map((column) => column.key);
  if (missing.length) {
    return { rows: [], headerErrors: [`缺少表头：${missing.join('、')}`] };
  }
  const rows = body.map((cells, index) => {
    const values: Record<string, string> = {};
    headers.forEach((name, position) => {
      values[name] = (cells[position] ?? '').trim();
    });
    return { rowNo: index + 2, values, status: 'OK' as const, message: null };
  });
  return { rows, headerErrors: [] };
}

function add(
  errors: ImportIssue[],
  warnings: ImportIssue[],
  rowNo: number,
  field: string | null,
  message: string,
  level: 'ERROR' | 'WARN' = 'ERROR',
): void {
  (level === 'ERROR' ? errors : warnings).push({ rowNo, field, message });
}

/** 单类型校验：跨行去重 + 与库内已有数据比对 */
export function validateRows(
  type: ImportType,
  rows: ImportRow[],
  existing: ExistingShopState,
): ImportValidation {
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const themeNames = new Set(existing.themeNames);
  const roomNames = new Set(existing.roomNames);
  const staffPhones = new Set(existing.staffPhones);

  if (!rows.length) {
    errors.push({ rowNo: 0, field: null, message: '文件没有有效数据行' });
  }

  for (const row of rows) {
    const values = row.values;
    if (type === 'THEME') {
      const name = values.name ?? '';
      if (!name) {
        add(errors, warnings, row.rowNo, 'name', '主题名必填');
      } else if (themeNames.has(name)) {
        add(errors, warnings, row.rowNo, 'name', `主题重名：${name}`);
      } else {
        themeNames.add(name);
      }
      if (!THEME_TYPES.includes(values.type ?? '')) {
        add(errors, warnings, row.rowNo, 'type', `类型仅支持 ${THEME_TYPES.join('/')}`);
      }
      const duration = Number(values.duration_min);
      if (!Number.isInteger(duration) || duration <= 0) {
        add(errors, warnings, row.rowNo, 'duration_min', '时长需为正整数');
      }
      if (values.buffer_min && (!Number.isInteger(Number(values.buffer_min)) || Number(values.buffer_min) < 0)) {
        add(errors, warnings, row.rowNo, 'buffer_min', '复位缓冲需为不小于 0 的整数');
      }
      const minPlayers = Number(values.min_players);
      const maxPlayers = Number(values.max_players);
      if (!Number.isInteger(minPlayers) || !Number.isInteger(maxPlayers) || minPlayers <= 0) {
        add(errors, warnings, row.rowNo, 'min_players', '最少/最多人数需为正整数');
      } else if (minPlayers > maxPlayers) {
        add(errors, warnings, row.rowNo, 'min_players', '最少人数不能大于最多人数');
      }
      for (const field of ['price_package_yuan', 'price_seat_yuan']) {
        if (!values[field] || Number.isNaN(Number(values[field])) || Number(values[field]) < 0) {
          add(errors, warnings, row.rowNo, field, `${field} 必填且不小于 0`);
        }
      }
      if (values.deposit_value) {
        const deposit = Number(values.deposit_value);
        if (Number.isNaN(deposit) || deposit < 0 || deposit > 1) {
          add(errors, warnings, row.rowNo, 'deposit_value', '定金比例需在 0–1 之间');
        }
      }
      if (!values.selling_points) {
        add(errors, warnings, row.rowNo, 'selling_points', '卖点为空，小程序主题卡会缺少卖点', 'WARN');
      }
      continue;
    }

    if (type === 'ROOM') {
      const name = values.name ?? '';
      if (!name) {
        add(errors, warnings, row.rowNo, 'name', '场地名必填');
      } else if (roomNames.has(name)) {
        add(errors, warnings, row.rowNo, 'name', `场地重名：${name}`);
      } else {
        roomNames.add(name);
      }
      const capacity = Number(values.capacity);
      if (!Number.isInteger(capacity) || capacity <= 0) {
        add(errors, warnings, row.rowNo, 'capacity', '容量需为正整数');
      }
      if (values.status && !ROOM_STATUS.includes(values.status)) {
        add(errors, warnings, row.rowNo, 'status', `状态仅支持 ${ROOM_STATUS.join('/')}`);
      }
      const mapped = splitList(values.theme_names);
      if (!mapped.length) {
        add(errors, warnings, row.rowNo, 'theme_names', '承载主题必填（多个用 | 分隔）');
      }
      for (const themeName of mapped) {
        if (!themeNames.has(themeName)) {
          add(errors, warnings, row.rowNo, 'theme_names', `主题不存在：${themeName}`);
        }
      }
      continue;
    }

    // STAFF
    if (!values.name) {
      add(errors, warnings, row.rowNo, 'name', '姓名必填');
    }
    const phone = values.phone ?? '';
    if (!phone) {
      add(errors, warnings, row.rowNo, 'phone', '手机号必填');
    } else if (!PHONE_PATTERN.test(phone)) {
      add(errors, warnings, row.rowNo, 'phone', '手机号格式不正确');
    } else if (staffPhones.has(phone)) {
      add(errors, warnings, row.rowNo, 'phone', `手机号已存在或重复：${phone}`);
    } else {
      staffPhones.add(phone);
    }
    if (!EMPLOYMENT_TYPES.includes(values.employment_type ?? '')) {
      add(errors, warnings, row.rowNo, 'employment_type', `用工类型仅支持 ${EMPLOYMENT_TYPES.join('/')}`);
    }
    const skills = splitList(values.skills);
    if (!skills.length) {
      add(errors, warnings, row.rowNo, 'skills', '技能必填（多个用 | 分隔）');
    }
    for (const skill of skills) {
      if (!SKILLS.includes(skill)) {
        add(errors, warnings, row.rowNo, 'skills', `技能不匹配：${skill}（可选 ${SKILLS.join('/')}）`);
      }
    }
    for (const themeName of splitList(values.theme_names)) {
      if (!themeNames.has(themeName)) {
        add(errors, warnings, row.rowNo, 'theme_names', `技能关联的主题不存在：${themeName}`);
      }
    }
  }

  const errorRowNos = new Set(errors.map((item) => item.rowNo).filter((no) => no > 0));
  const warnRowNos = new Set(warnings.map((item) => item.rowNo).filter((no) => no > 0));
  for (const row of rows) {
    if (errorRowNos.has(row.rowNo)) {
      row.status = 'ERROR';
      row.message = errors
        .filter((item) => item.rowNo === row.rowNo)
        .map((item) => item.message)
        .join('；');
    } else if (warnRowNos.has(row.rowNo)) {
      row.status = 'WARN';
      row.message = warnings
        .filter((item) => item.rowNo === row.rowNo)
        .map((item) => item.message)
        .join('；');
    }
  }

  return { rows, errors, warnings };
}

export function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** 模板 CSV：BOM + 表头 + 1 行样例，Excel 可直接打开 */
export function buildTemplateCsv(type: ImportType): string {
  const spec = IMPORT_SPECS[type];
  const headers = spec.columns.map((column) => column.key);
  const sample = headers.map((key) => spec.sample[key] ?? '');
  return `\uFEFF${headers.join(',')}\n${sample.join(',')}\n`;
}
