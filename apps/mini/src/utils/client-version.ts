import { reactive } from 'vue';

/**
 * B3-3c 客户端版本门禁（小程序侧）。
 *
 * - 版本号由构建期写入（vite.config.ts define __MINI_CLIENT_VERSION__）；
 * - 启动后第一个业务请求前调用 /api/mini/client-config 校验；
 * - 低于最低版本：进入强制更新页；灰度只读模式下保留浏览与订单查看；
 * - 员工分包同策略，但不提供只读降级。
 */
export const MINI_CLIENT_VERSION =
  typeof __MINI_CLIENT_VERSION__ === 'string' && __MINI_CLIENT_VERSION__
    ? __MINI_CLIENT_VERSION__
    : '0.0.0';

export type ClientPlatform = 'mini' | 'staff';

export interface ClientGateState {
  platform: ClientPlatform;
  checked: boolean;
  clientVersion: string;
  minSupportedVersion: string;
  gateEnabled: boolean;
  readOnly: boolean;
  blocked: boolean;
  whitelisted: boolean;
  readOnlyReason: string;
  message: string;
  checkedAt: number;
}

interface ClientConfigResponse {
  platform: ClientPlatform;
  clientVersion: string;
  minSupportedVersion: string;
  gateEnabled: boolean;
  readOnlyMode: boolean;
  readOnly: boolean;
  blocked: boolean;
  whitelisted: boolean;
  readOnlyReason: string | null;
  upgrade: {
    title: string;
    steps: string[];
    actionLabel: string;
    upgradeUrl: string;
  };
}

const STORAGE_KEY = 'sh_client_gate';
const UPGRADE_PAGE = 'pages/upgrade/index';

function initialState(platform: ClientPlatform): ClientGateState {
  return {
    platform,
    checked: false,
    clientVersion: MINI_CLIENT_VERSION,
    minSupportedVersion: '',
    gateEnabled: false,
    readOnly: false,
    blocked: false,
    whitelisted: false,
    readOnlyReason: '',
    message: '',
    checkedAt: 0,
  };
}

export const miniGateState = reactive<ClientGateState>(initialState('mini'));
export const staffGateState = reactive<ClientGateState>(initialState('staff'));

/** 玩家端页面统一读取该状态（员工分包不展示只读提示） */
export const clientGateState = miniGateState;

const gatePromises: Partial<Record<ClientPlatform, Promise<ClientGateState>>> = {};
let upgradeNavigating = false;

export function parseClientVersion(raw: string | null | undefined): number[] | null {
  const matched = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/i.exec(String(raw ?? '').trim());
  if (!matched) {
    return null;
  }
  return [Number(matched[1] ?? 0), Number(matched[2] ?? 0), Number(matched[3] ?? 0)];
}

export function compareClientVersions(left: string, right: string): number | null {
  const a = parseClientVersion(left);
  const b = parseClientVersion(right);
  if (!a || !b) {
    return null;
  }
  for (let index = 0; index < 3; index += 1) {
    if (a[index] > b[index]) return 1;
    if (a[index] < b[index]) return -1;
  }
  return 0;
}

/** 同步读取上次门禁结果（更新页与只读提示首屏使用） */
export function loadStoredGateState(): ClientGateState | null {
  try {
    const raw = uni.getStorageSync(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as ClientGateState;
  } catch {
    return null;
  }
}

function persist(state: ClientGateState): void {
  try {
    uni.setStorageSync(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 存储失败不影响门禁判定
  }
}

function applyConfig(target: ClientGateState, config: ClientConfigResponse): ClientGateState {
  const message = config.blocked
    ? `当前版本 ${config.clientVersion} 低于最低支持版本 ${config.minSupportedVersion}，请升级后继续使用。`
    : '';
  Object.assign(target, {
    checked: true,
    platform: config.platform,
    clientVersion: config.clientVersion,
    minSupportedVersion: config.minSupportedVersion,
    gateEnabled: config.gateEnabled,
    readOnly: config.readOnly,
    blocked: config.blocked,
    whitelisted: config.whitelisted,
    readOnlyReason: config.readOnlyReason ?? '',
    message,
    checkedAt: Date.now(),
  });
  persist(target);
  if (target === miniGateState) {
    try {
      uni.setStorageSync('sh_upgrade_guide', JSON.stringify(config.upgrade ?? null));
    } catch {
      // 忽略
    }
  }
  return target;
}

function fetchClientConfig(
  baseUrl: string,
  platform: ClientPlatform,
  token?: string,
): Promise<ClientConfigResponse> {
  return new Promise<ClientConfigResponse>((resolve, reject) => {
    uni.request({
      url: `${baseUrl}/mini/client-config`,
      method: 'GET',
      header: {
        'Content-Type': 'application/json',
        'x-client-platform': platform,
        'x-client-version': MINI_CLIENT_VERSION,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      timeout: 8000,
      success: (response) => {
        const envelope = response.data as {
          code: number;
          message?: string;
          data?: ClientConfigResponse;
        };
        if (response.statusCode >= 400 || !envelope || envelope.code !== 0 || !envelope.data) {
          reject(new Error(envelope?.message || `版本校验失败（${response.statusCode}）`));
          return;
        }
        resolve(envelope.data);
      },
      fail: (error) => reject(new Error(error.errMsg || '版本校验失败，请检查网络')),
    });
  });
}

async function probe(
  baseUrl: string,
  platform: ClientPlatform,
  token?: string,
): Promise<ClientGateState> {
  const target = platform === 'staff' ? staffGateState : miniGateState;
  try {
    const config = await fetchClientConfig(baseUrl, platform, token);
    const state = applyConfig(target, config);
    if (state.blocked) {
      goUpgradePage(state);
    }
    return state;
  } catch {
    // 网络异常不误伤：保持未校验状态，由业务请求自行提示
    target.checked = false;
    return target;
  }
}

export interface ClientGateCheckInput {
  platform: ClientPlatform;
  baseUrl: string;
  token?: string;
  force?: boolean;
}

/** 启动首个业务请求前校验；并发请求共享同一次探测结果 */
export function ensureClientGate(input: ClientGateCheckInput): Promise<ClientGateState> {
  const { platform, baseUrl, token, force } = input;
  if (force) {
    gatePromises[platform] = undefined;
  }
  if (!gatePromises[platform]) {
    gatePromises[platform] = probe(baseUrl, platform, token);
  }
  return gatePromises[platform] as Promise<ClientGateState>;
}

/** 进入强制更新页（同一时间只跳一次，避免并发请求重复跳转） */
export function goUpgradePage(state: ClientGateState = miniGateState): void {
  if (upgradeNavigating || isOnUpgradePage()) {
    return;
  }
  upgradeNavigating = true;
  const query = [
    `platform=${encodeURIComponent(state.platform)}`,
    `current=${encodeURIComponent(state.clientVersion)}`,
    `min=${encodeURIComponent(state.minSupportedVersion)}`,
  ].join('&');
  const done = () => {
    setTimeout(() => {
      upgradeNavigating = false;
    }, 1500);
  };
  uni.reLaunch({
    url: `/${UPGRADE_PAGE}?${query}`,
    success: done,
    fail: () => {
      uni.redirectTo({ url: `/${UPGRADE_PAGE}?${query}`, success: done, fail: done });
    },
  });
}

function isOnUpgradePage(): boolean {
  try {
    const pages = getCurrentPages();
    const current = pages[pages.length - 1] as { route?: string } | undefined;
    return String(current?.route ?? '').includes(UPGRADE_PAGE);
  } catch {
    return false;
  }
}

/** 业务请求被服务端门禁拦截时的兜底：40301 直接进强制更新页，40302 由调用方提示原因 */
export function handleClientGateError(
  code: number,
  data: unknown,
  platform: ClientPlatform,
): void {
  if (code !== 40301) {
    return;
  }
  const payload = (data ?? {}) as {
    minSupportedVersion?: string;
    clientVersion?: string;
  };
  const target = platform === 'staff' ? staffGateState : miniGateState;
  target.checked = true;
  target.blocked = true;
  target.readOnly = false;
  target.minSupportedVersion = payload.minSupportedVersion ?? target.minSupportedVersion;
  target.clientVersion = payload.clientVersion ?? target.clientVersion;
  target.message =
    target.message ||
    `当前版本 ${target.clientVersion} 低于最低支持版本 ${target.minSupportedVersion}，请升级后继续使用。`;
  persist(target);
  goUpgradePage(target);
}

/** 更新页「重试」：强制重新探测版本 */
export async function recheckClientGate(input: Omit<ClientGateCheckInput, 'force'>) {
  return ensureClientGate({ ...input, force: true });
}
