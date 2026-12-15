import { http } from './http';

/**
 * 仅演示构建可达：服务端模拟支付。
 * 通过 import.meta.env.VITE_DEMO_MODE 静态判断后动态引入，生产构建不会包含该模块。
 */
export const settleDemoOrder = (
  orderId: string,
): Promise<{ ok: boolean; orderId: string; orderStatus?: string; duplicate?: boolean }> =>
  http.post<{ ok: boolean; orderId: string; orderStatus?: string; duplicate?: boolean }>(
    '/payments/mock/settle',
    { orderId },
  );
