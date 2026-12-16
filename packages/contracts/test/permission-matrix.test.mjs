/**
 * 权限矩阵推导单测（B3-3b）。
 *
 * 只验证纯函数口径：守卫顺序、401/403 归属、过渡白名单、签名回调。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildRow,
  deriveCell,
  matrixProblems,
  validationExpectation,
} from '../dist/permissions/matrix.js';
import { buildPrincipals } from '../dist/permissions/principals.js';

const principals = buildPrincipals({
  PLATFORM_ADMIN: ['ops.shop.read', 'ops.user.manage'],
  PLATFORM_OPS: ['ops.shop.read'],
  PLATFORM_FINANCE: [],
});
const byKey = Object.fromEntries(principals.map((item) => [item.key, item]));

const base = {
  method: 'GET',
  path: '/api/store/orders',
  isPublic: false,
  roles: [],
  permissions: [],
  staffFeature: false,
  allowPlayerInStaff: false,
  signatureProtected: false,
  successStatus: 200,
  errorStatuses: [400, 401, 403, 500],
};

test('公开端点：任何身份都放行成功码', () => {
  const route = { ...base, isPublic: true, path: '/api/health' };
  assert.equal(deriveCell(route, byKey.anonymous).status, 200);
  assert.equal(deriveCell(route, byKey.player).reason, 'PUBLIC');
  assert.equal(deriveCell(route, byKey.platformAdmin).status, 200);
});

test('签名回调：@Public 但缺签名一律 401', () => {
  const route = { ...base, isPublic: true, signatureProtected: true, path: '/api/payments/callback' };
  assert.equal(deriveCell(route, byKey.anonymous).status, 401);
  assert.equal(deriveCell(route, byKey.player).reason, 'SIGNATURE_REQUIRED');
});

test('无令牌：非公开端点 401', () => {
  assert.equal(deriveCell(base, byKey.anonymous).status, 401);
});

test('@Roles 未命中 403，命中放行', () => {
  const route = { ...base, roles: ['SHOP_MANAGER', 'FRONT_DESK'] };
  assert.equal(deriveCell(route, byKey.player).status, 403);
  assert.equal(deriveCell(route, byKey.player).reason, 'ROLE_DENIED');
  assert.equal(deriveCell(route, byKey.frontDesk).status, 200);
  assert.equal(deriveCell(route, byKey.dm).status, 403);
});

test('平台令牌只能访问 /api/ops/**', () => {
  assert.equal(deriveCell(base, byKey.platformAdmin).status, 403);
  const opsRoute = { ...base, path: '/api/ops/tickets', roles: [...['PLATFORM_ADMIN', 'PLATFORM_OPS', 'PLATFORM_FINANCE']] };
  assert.equal(deriveCell(opsRoute, byKey.platformAdmin).status, 200);
});

test('平台权限码不足 403，多码任一命中即放行', () => {
  const route = {
    ...base,
    path: '/api/ops/accounts',
    roles: ['PLATFORM_ADMIN', 'PLATFORM_OPS', 'PLATFORM_FINANCE'],
    permissions: ['ops.user.manage', 'ops.ticket.handle'],
  };
  assert.equal(deriveCell(route, byKey.platformAdmin).status, 200);
  assert.equal(deriveCell(route, byKey.platformFinance).status, 403);
  assert.equal(deriveCell(route, byKey.platformFinance).reason, 'PERMISSION_DENIED');
});

test('员工令牌只能访问员工命名空间', () => {
  assert.equal(deriveCell(base, byKey.staff).status, 403);
  const staffRoute = { ...base, path: '/api/staff/me', staffFeature: true };
  assert.equal(deriveCell(staffRoute, byKey.staff).status, 200);
});

test('员工命名空间内玩家令牌 403（绑定接口除外）', () => {
  const route = { ...base, path: '/api/staff/me', staffFeature: true };
  assert.equal(deriveCell(route, byKey.player).status, 403);
  assert.equal(deriveCell(route, byKey.player).reason, 'STAFF_FEATURE_PLAYER');
  const bind = { ...base, method: 'POST', path: '/api/staff/auth/bind', staffFeature: true, allowPlayerInStaff: true, roles: ['PLAYER'], successStatus: 200 };
  assert.equal(deriveCell(bind, byKey.player).status, 200);
});

test('过渡期 REGIONAL_OPS 仅 GET 只读面放行', () => {
  const getRoute = { ...base, path: '/api/ops/shops', roles: ['REGIONAL_OPS', 'PLATFORM_ADMIN'] };
  assert.equal(deriveCell(getRoute, byKey.regionalOps).status, 200);
  const postRoute = { ...base, method: 'POST', path: '/api/ops/shops/1/submit', roles: ['REGIONAL_OPS', 'PLATFORM_ADMIN'], successStatus: 201 };
  assert.equal(deriveCell(postRoute, byKey.regionalOps).status, 403);
  assert.equal(deriveCell(postRoute, byKey.regionalOps).reason, 'SCOPE_DENIED');
});

test('store 账号不能访问 /api/ops/**', () => {
  const route = { ...base, path: '/api/ops/tickets', roles: ['PLATFORM_ADMIN'] };
  assert.equal(deriveCell(route, byKey.shopManager).status, 403);
});

test('422 期望只在契约登记且存在放行身份时产生', () => {
  const route = { ...base, method: 'POST', roles: ['SHOP_MANAGER'], successStatus: 201, errorStatuses: [400, 422] };
  const expectation = validationExpectation(route, principals);
  assert.equal(expectation?.status, 422);
  assert.deepEqual(expectation?.principals, ['shopManager']);
  assert.equal(validationExpectation({ ...base, errorStatuses: [400] }, principals), null);
});

test('矩阵完整性：缺身份期望值即报错', () => {
  const row = buildRow(base, { tag: '订单', controller: 'C', handler: 'h', source: 'f' }, principals);
  assert.deepEqual(matrixProblems([row], principals), []);
  const broken = { ...row, cells: { ...row.cells } };
  delete broken.cells.player;
  assert.equal(matrixProblems([broken], principals).length, 1);
});
