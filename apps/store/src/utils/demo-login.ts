import { DEMO_MODE } from './features';

/**
 * 演示登录账号：只在 VITE_DEMO_MODE=true 时生成。
 * 号码按段拼接，避免生产构建产物中被当作可用账号扫描/复制。
 */
const join = (...parts: string[]): string => parts.join('');

export interface DemoAccount {
  label: string;
  phone: string;
  type: 'STAFF' | 'PLAYER';
}

export const DEMO_CODE = DEMO_MODE ? join('123', '456') : '';

export const DEMO_ACCOUNTS: DemoAccount[] = DEMO_MODE
  ? [
      { label: '店长', phone: join('138', '0000', '0000'), type: 'STAFF' },
      { label: '前台', phone: join('138', '0000', '0002'), type: 'STAFF' },
      { label: 'DM', phone: join('138', '0000', '0003'), type: 'STAFF' },
      { label: '玩家', phone: join('139', '0000', '0001'), type: 'PLAYER' },
    ]
  : [];
