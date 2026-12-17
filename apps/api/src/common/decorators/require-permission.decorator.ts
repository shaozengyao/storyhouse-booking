import { SetMetadata } from '@nestjs/common';

export const REQUIRE_PERMISSION_KEY = 'requirePermission';

/**
 * 平台权限码守卫元数据：只对 scope=platform 生效。
 * 传多个权限码时为「任一命中」即可（例如工单页负责人下拉需要账号列表只读）。
 * 门店员工令牌（过渡期 REGIONAL_OPS）由 @Roles 判定，不受权限码影响。
 */
export const RequirePermission = (...codes: string[]): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRE_PERMISSION_KEY, codes);
