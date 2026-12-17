import { EXPORT_COLUMNS } from './exports.constants';
import { fenToYuan } from './exports.service';

/**
 * B3-2 AC-B32-01：金额统一“分 → 元”两位小数，整数运算避免四舍五入争议。
 * 抽样覆盖 0、角分、进位、常见票价/加购/任务费用共 20 组。
 */
describe('fenToYuan', () => {
  it.each([
    [0, '0.00'],
    [1, '0.01'],
    [9, '0.09'],
    [10, '0.10'],
    [99, '0.99'],
    [100, '1.00'],
    [101, '1.01'],
    [250, '2.50'],
    [999, '9.99'],
    [1000, '10.00'],
    [3000, '30.00'],
    [8800, '88.00'],
    [9900, '99.00'],
    [12345, '123.45'],
    [16800, '168.00'],
    [30000, '300.00'],
    [38640, '386.40'],
    [50000, '500.00'],
    [128800, '1288.00'],
    [999999, '9999.99'],
  ])('分 %i → 元 %s', (fen, expected) => {
    expect(fenToYuan(fen)).toBe(expected);
  });

  it('负数保留符号且不丢失分位', () => {
    expect(fenToYuan(-1)).toBe('-0.01');
    expect(fenToYuan(-128800)).toBe('-1288.00');
  });

  it('空值按 0.00 输出', () => {
    expect(fenToYuan(null)).toBe('0.00');
    expect(fenToYuan(undefined)).toBe('0.00');
  });
});

describe('四类导出字段清单', () => {
  it('列数固定且不包含 openid/地址', () => {
    expect(EXPORT_COLUMNS.ORDER).toHaveLength(18);
    expect(EXPORT_COLUMNS.REFUND).toHaveLength(17);
    expect(EXPORT_COLUMNS.ADDON).toHaveLength(17);
    expect(EXPORT_COLUMNS.STAFF_TASK).toHaveLength(18);
    for (const columns of Object.values(EXPORT_COLUMNS)) {
      expect(columns.some((column) => column.includes('openid') || column.includes('地址'))).toBe(false);
    }
  });
});
