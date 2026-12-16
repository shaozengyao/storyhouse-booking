/**
 * 契约包入口：端点登记、公共 schema、校验工具。
 */
import { endpoints } from './endpoints.js';
import { expandOperations, validateEndpoints } from './registry.js';

export * from './registry.js';
export * from './common/errors.js';
export * from './common/envelope.js';
export * from './schemas/bodies.js';
export * from './schemas/responses.js';
export * from './audit.js';
export { endpoints };

/** 展开后的操作列表（一条路径一个操作），openapi 生成与校验共用 */
export const operations = expandOperations(endpoints);

/** 登记自检结果（空数组 = 通过） */
export const validationProblems = validateEndpoints(endpoints);
