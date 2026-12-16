import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const sql = readFileSync(
  resolve(__dirname, '../../../../deploy/sql/least-privilege-grants.sql'),
  'utf8',
);

function listTsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory()
      ? listTsFiles(full)
      : full.endsWith('.ts')
        ? [full]
        : [];
  });
}

function grantLine(table: string): string {
  const line = sql
    .split('\n')
    .find((item) => item.includes(`ON storyhouse.${table} TO`));
  expect(line).toBeDefined();
  return line ?? '';
}

describe('最小权限脚本覆盖（F1）', () => {
  it.each([
    ['user_account', ['SELECT', 'INSERT', 'UPDATE'], []],
    ['shop_member', ['SELECT', 'INSERT', 'UPDATE'], []],
    ['notification_record', ['SELECT', 'INSERT', 'UPDATE'], []],
    ['order_change_log', ['SELECT', 'INSERT'], ['UPDATE']],
    ['idempotency_record', ['SELECT', 'INSERT', 'UPDATE'], []],
    ['ai_material_item', ['SELECT', 'INSERT', 'UPDATE'], []],
    ['track_event', ['SELECT', 'INSERT'], ['UPDATE']],
    ['v_slot_role_coverage', ['SELECT'], ['INSERT', 'UPDATE']],
    ['theme_asset', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
    ['room_theme', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
  ])('%s 权限符合最小化要求', (table, allowed, forbidden) => {
    const line = grantLine(table);
    for (const privilege of allowed) {
      expect(line).toContain(privilege);
    }
    for (const privilege of forbidden) {
      expect(line).not.toContain(privilege);
    }
  });

  it('审计/同意/核销流水保持只追加', () => {
    for (const table of ['audit_log', 'user_consent', 'checkin_record']) {
      const line = grantLine(table);
      expect(line).toContain('SELECT, INSERT');
      expect(line).not.toContain('UPDATE');
      expect(line).not.toContain('DELETE');
    }
  });

  // 回归护栏：sh_app 无 DELETE，运行时代码出现 DELETE FROM 会在生产直接 1142。
  it('运行时代码不依赖 DELETE 权限', () => {
    const offenders = listTsFiles(resolve(__dirname, '../modules')).filter((file) =>
      /\bDELETE\s+FROM\b/i.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
