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
    ['theme_character', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
    ['theme_costume', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
    ['theme_character_intent', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
    ['slot_character_cast', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
    ['addon_sku', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
    ['addon_resource', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
    ['addon_slot_capacity', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
    ['addon_resource_capacity', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
    ['order_addon', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
    ['addon_payment', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
    ['refund_item', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE']],
  ])('%s 权限符合最小化要求', (table, allowed, forbidden) => {
    const line = grantLine(table);
    for (const privilege of allowed) {
      expect(line).toContain(privilege);
    }
    for (const privilege of forbidden) {
      expect(line).not.toContain(privilege);
    }
  });

  it('B2.6 三张表在首个 GRANT 前完成缺表守卫（避免半授权）', () => {
    const firstGrant = sql.indexOf('\nGRANT ');
    const guard = sql.slice(0, firstGrant);
    expect(firstGrant).toBeGreaterThan(0);
    expect(guard).toContain('sp_grant_preflight_b26');
    for (const table of ['theme_character', 'theme_costume', 'theme_character_intent']) {
      expect(guard).toContain(`'${table}'`);
    }
    expect(guard).toContain('costume_included');
    expect(sql).toContain('b26_unexpected_delete');
  });

  it('B2.6 二期分配表在首个 GRANT 前完成缺表守卫（避免半授权）', () => {
    const firstGrant = sql.indexOf('\nGRANT ');
    const guard = sql.slice(0, firstGrant);
    expect(firstGrant).toBeGreaterThan(0);
    expect(guard).toContain('sp_grant_preflight_b26_cast');
    expect(guard).toContain("'slot_character_cast'");
    expect(sql).toContain('b26_cast_unexpected_delete');
  });

  it('B2.7-1 加购六表在首个 GRANT 前完成缺表守卫（避免半授权）', () => {
    const firstGrant = sql.indexOf('\nGRANT ');
    const guard = sql.slice(0, firstGrant);
    expect(firstGrant).toBeGreaterThan(0);
    expect(guard).toContain('sp_grant_preflight_b27');
    for (const table of [
      'addon_sku',
      'addon_resource',
      'addon_slot_capacity',
      'addon_resource_capacity',
      'order_addon',
      'addon_payment',
    ]) {
      expect(guard).toContain(`'${table}'`);
    }
    expect(guard).toContain('addon_amount');
    expect(sql).toContain('b27_unexpected_delete');
    expect(sql).toContain('b27_table');
  });

  it('B2.7-2 分项退款表在首个 GRANT 前完成缺表守卫（避免半授权）', () => {
    const firstGrant = sql.indexOf('\nGRANT ');
    const guard = sql.slice(0, firstGrant);
    expect(firstGrant).toBeGreaterThan(0);
    expect(guard).toContain('sp_grant_preflight_b27_2');
    expect(guard).toContain("'refund_item'");
    expect(guard).toContain('item_mode');
    expect(guard).toContain('refunded_amount');
    expect(sql).toContain('b27_2_unexpected_delete');
    expect(sql).toContain('b27_2_table');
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
