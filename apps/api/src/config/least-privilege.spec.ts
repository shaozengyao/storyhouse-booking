import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const sql = readFileSync(
  resolve(__dirname, '../../../../deploy/sql/least-privilege-grants.sql'),
  'utf8',
);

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
});
