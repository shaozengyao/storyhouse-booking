import {
  IMPORT_SPECS,
  buildTemplateCsv,
  parseCsv,
  parseSheet,
  splitList,
  validateRows,
  type ExistingShopState,
} from './import-spec';

const EMPTY_STATE: ExistingShopState = {
  themeNames: new Set(),
  roomNames: new Set(),
  staffPhones: new Set(),
};

describe('B2-1 导入模板与校验', () => {
  it('CSV 解析支持引号包裹、逗号与双引号转义', () => {
    const rows = parseCsv('name,desc\r\n"雾港, 来信","她说""别回头"""\n');
    expect(rows).toEqual([
      ['name', 'desc'],
      ['雾港, 来信', '她说"别回头"'],
    ]);
  });

  it('模板与 B1-5 表头同源，下载内容带 BOM 与样例行', () => {
    expect(IMPORT_SPECS.THEME.columns.map((column) => column.key)).toContain('price_seat_yuan');
    expect(IMPORT_SPECS.ROOM.columns.map((column) => column.key)).toEqual([
      'name',
      'capacity',
      'status',
      'theme_names',
    ]);
    const csv = buildTemplateCsv('STAFF');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.split('\n')[0]).toContain('employment_type');
    expect(csv.split('\n')[1]).toContain('13800000000');
  });

  it('缺表头整批失败', () => {
    const parsed = parseSheet('THEME', 'name,type\n雾港来信,SCRIPT\n');
    expect(parsed.headerErrors[0]).toContain('缺少表头');
    expect(parsed.rows).toHaveLength(0);
  });

  it('主题重名、类型非法、人数倒挂均逐行报错', () => {
    const parsed = parseSheet(
      'THEME',
      [
        'name,type,duration_min,buffer_min,min_players,max_players,price_package_yuan,price_seat_yuan,deposit_value,selling_points',
        '雾港来信,WRONG,90,30,6,4,1288,168,0.3,卖点',
        '雾港来信,SCRIPT,90,30,4,6,1288,168,0.3,卖点',
      ].join('\n'),
    );
    const result = validateRows('THEME', parsed.rows, { ...EMPTY_STATE, themeNames: new Set(['雾港来信']) });
    expect(result.errors.map((item) => item.message).join('|')).toContain('主题重名');
    expect(result.errors.map((item) => item.message).join('|')).toContain('类型仅支持');
    expect(result.rows.every((row) => row.status === 'ERROR')).toBe(true);
  });

  it('场地承载主题必须存在', () => {
    const parsed = parseSheet(
      'ROOM',
      'name,capacity,status,theme_names\nA 厅,8,IDLE,不存在的主题\n',
    );
    const result = validateRows('ROOM', parsed.rows, EMPTY_STATE);
    expect(result.errors[0].message).toContain('主题不存在');
  });

  it('人员手机号重复与技能不匹配会拦截，跨行去重生效', () => {
    const parsed = parseSheet(
      'STAFF',
      [
        'name,phone,employment_type,skills,theme_names',
        '林一,13800000000,PART,DM|NPC,雾港来信',
        '林二,13800000000,FULL,DM,雾港来信',
        '林三,13900000000,FULL,SUPER,雾港来信',
      ].join('\n'),
    );
    const result = validateRows('STAFF', parsed.rows, {
      ...EMPTY_STATE,
      themeNames: new Set(['雾港来信']),
    });
    const messages = result.errors.map((item) => item.message).join('|');
    expect(messages).toContain('手机号已存在或重复');
    expect(messages).toContain('技能不匹配');
    expect(result.rows[0].status).toBe('OK');
  });

  it('空文件不产生可导入行；逗号分隔列表去掉空项', () => {
    expect(splitList('DM||NPC |')).toEqual(['DM', 'NPC']);
    const parsed = parseSheet('THEME', 'name,type,duration_min,min_players,max_players,price_package_yuan,price_seat_yuan\n');
    const result = validateRows('THEME', parsed.rows, EMPTY_STATE);
    expect(result.errors.some((item) => item.message.includes('没有有效数据行'))).toBe(true);
  });
});
