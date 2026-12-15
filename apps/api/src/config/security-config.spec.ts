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
});
