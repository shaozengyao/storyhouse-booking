import { SetMetadata } from '@nestjs/common';

export const REQUIRE_PERMISSION_KEY = 'requirePermission';

/**
 * 平台权限码守卫元数据：只对 scope=platform 生效。
 * 门店员工令牌（过渡期 REGIONAL_OPS）由 @Roles 判定，不受权限码影响。
 */
export const RequirePermission = (code: string): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRE_PERMISSION_KEY, code);
