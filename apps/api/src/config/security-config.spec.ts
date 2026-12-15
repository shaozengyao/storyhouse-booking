import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 部署配置回归：防止 compose 回退到默认弱密钥、mock 登录或向宿主机暴露 3306。
 */
describe('docker-compose 安全基线', () => {
  const content = readFileSync(resolve(__dirname, '../../../../docker-compose.yml'), 'utf8');

  it('生产密钥缺失时 compose 必须拒绝启动', () => {
    expect(content).toContain('${JWT_SECRET:?');
    expect(content).toContain('${PAYMENT_CALLBACK_SECRET:?');
    expect(content).toContain('${MYSQL_ROOT_PASSWORD:?');
    expect(content).toContain('${MYSQL_PASSWORD:?');
  });

  it('不提供 mock 登录配置', () => {
    expect(content).not.toMatch(/^\s*AUTH_MOCK_CODE:/m);
    expect(content).not.toMatch(/WECHAT_MOCK_ENABLED:\s*'true'/);
  });

  it('不向宿主机暴露 MySQL 3306 端口', () => {
    expect(content).not.toMatch(/['"]?3306:3306['"]?/);
    expect(content).not.toMatch(/- ['"]?3306['"]?/);
  });

  it('不使用默认 root 或业务库弱口令', () => {
    expect(content).not.toMatch(/MYSQL_ROOT_PASSWORD:\s*root\b/);
    expect(content).not.toMatch(/MYSQL_PASSWORD:\s*storyhouse\b/);
    expect(content).not.toMatch(/DB_PASSWORD:\s*storyhouse\b/);
  });

  it('退款 worker 生产默认关闭，审批角色可配置', () => {
    expect(content).toContain('REFUND_WORKER_ENABLED: ${REFUND_WORKER_ENABLED:-false}');
    expect(content).toContain('REFUND_APPROVER_ROLE: ${REFUND_APPROVER_ROLE:-SHOP_MANAGER}');
  });
});

/**
 * 最小权限脚本回归：禁止 ALL、禁止 '%'、审计/同意/核销只追加。
 */
describe('数据库最小权限脚本', () => {
  const content = readFileSync(
    resolve(__dirname, '../../../../deploy/sql/least-privilege-grants.sql'),
    'utf8',
  );

  it('不使用 GRANT ALL 或任意主机', () => {
    const grants = content
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('GRANT'));
    expect(grants.some((line) => /^GRANT\s+ALL\b/i.test(line))).toBe(false);
    expect(content).not.toMatch(/@'%'/);
  });

  it('审计/同意/核销流水只允许 SELECT + INSERT', () => {
    for (const table of ['audit_log', 'user_consent', 'checkin_record']) {
      const line = content
        .split('\n')
        .find((item) => item.includes(`storyhouse.${table}`) && item.includes('GRANT'));
      expect(line).toBeDefined();
      expect(line).toContain('SELECT, INSERT');
      expect(line).not.toContain('UPDATE');
      expect(line).not.toContain('DELETE');
    }
  });

  it('不授予 DELETE 与 DDL/GRANT 权限', () => {
    const grants = content
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('GRANT'));
    expect(grants.length).toBeGreaterThan(10);
    for (const line of grants) {
      expect(line).not.toMatch(/\bDELETE\b/);
      expect(line).not.toMatch(/\b(DROP|ALTER|CREATE|ALL|GRANT OPTION)\b/);
    }
  });
});
