/**
 * 从 apps/api 源码静态扫描现网端点（NestJS 控制器）。
 *
 * 只做「读」：不加载 Nest 应用、不连数据库，保证 CI 与本地都能秒级执行。
 * 提取内容：控制器挂载路径、HTTP 方法、处理函数、@Query/@Param 名称、@Body DTO 类型、
 * 角色/权限装饰器、@Public、@HttpCode。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** 默认 API 全局前缀（apps/api/src/config/configuration.ts: apiPrefix ?? 'api'） */
export const API_PREFIX = 'api';

const HTTP_METHODS = ['Get', 'Post', 'Put', 'Patch', 'Delete', 'Head', 'Options', 'All'];

/** @HttpCode(HttpStatus.OK) 这类常量按 Nest 的 HttpStatus 取值 */
const HTTP_STATUS_CONSTANTS = {
  OK: 200,
  CREATED: 201,
  ACCEPTED: 202,
  NO_CONTENT: 204,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  UNPROCESSABLE_ENTITY: 422,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_SERVER_ERROR: 500,
  NOT_IMPLEMENTED: 501,
  SERVICE_UNAVAILABLE: 503,
};

function parseHttpCode(raw) {
  if (!raw) return null;
  const text = raw.trim();
  if (/^\d+$/.test(text)) return Number(text);
  const constant = /^HttpStatus\.([A-Z_]+)$/.exec(text)?.[1];
  return constant ? (HTTP_STATUS_CONSTANTS[constant] ?? null) : null;
}

/** 平台运营角色（apps/api/src/common/enums/platform-role.ts 的 PLATFORM_ROLES） */
const PLATFORM_ROLES = [
  'PLATFORM_ADMIN',
  'PLATFORM_OPS',
  'CONTENT_REVIEWER',
  'PLATFORM_CS',
  'PLATFORM_FINANCE',
];

/** 按顶层逗号切分装饰器参数（忽略括号/数组/字符串内的逗号） */
function splitTopLevel(raw) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(raw.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(raw.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** 解析文件内 `const NAME = [Role.X, ...] as const;` 形式的角色常量 */
function readRoleConstants(src) {
  const constants = new Map();
  const re = /const\s+([A-Z][A-Z0-9_]*)\s*=\s*\[([^\]]*)\]\s*(?:as const)?\s*;/g;
  let m;
  while ((m = re.exec(src))) {
    const items = [...m[2].matchAll(/Role\.([A-Z_]+)/g)].map((x) => x[1]);
    if (items.length) constants.set(m[1], items);
  }
  return constants;
}

/**
 * 把 `@Roles(...)` 的原始参数解析为角色码数组：
 * `Role.X`、字符串字面量、`...PLATFORM_ROLES`、`...文件内常量`；无法解析时保留原文便于门禁报警。
 */
function parseRoleList(raw, constants) {
  if (!raw) return [];
  const roles = [];
  for (const part of splitTopLevel(raw)) {
    if (part.startsWith('...')) {
      const name = part.slice(3).trim();
      if (name === 'PLATFORM_ROLES') roles.push(...PLATFORM_ROLES);
      else if (constants.has(name)) roles.push(...constants.get(name));
      else roles.push(`...${name}`);
      continue;
    }
    const literal =
      /^Role\.([A-Z_]+)$/.exec(part) ??
      /^['"]([A-Z_]+)['"]$/.exec(part) ??
      /^([A-Z][A-Z0-9_]*)$/.exec(part);
    roles.push(literal ? literal[1] : part);
  }
  return [...new Set(roles)];
}

/** 把 `@RequirePermission('ops.x')` 解析为权限码数组 */
function parsePermissionList(raw) {
  if (!raw) return [];
  return [...new Set([...raw.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]))];
}

/** 把 `@UseGuards(A, B)` 解析为守卫类名数组 */
function parseGuardNames(raw) {
  if (!raw) return [];
  return splitTopLevel(raw)
    .map((part) => /([A-Za-z_$][\w$]*)\s*$/.exec(part)?.[1])
    .filter(Boolean);
}

/** 从 `(` 开始跳过一对配对括号，返回右括号之后的位置 */
function skipParens(src, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return src.length;
}

/** 从 `{` 开始跳过配对花括号（跳过字符串内的括号） */
function skipBraces(src, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return src.length;
}

/** 解析字符串字面量数组：@Controller(['a','b']) */
function parsePathList(raw) {
  const text = raw.trim();
  if (text === '') return [''];
  if (text.startsWith('[')) {
    return [...text.matchAll(/['"]([^'"]*)['"]/g)].map((m) => m[1]);
  }
  const single = /^['"]([^'"]*)['"]$/.exec(text);
  return single ? [single[1]] : [''];
}

/** 向后读取 `@Foo(args)` 序列，返回 [{ name, args }] 与结束位置 */
function readDecorators(src, start) {
  let i = start;
  const decorators = [];
  for (;;) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src[i] !== '@') break;
    const m = /^@([\w.]+)/.exec(src.slice(i));
    if (!m) break;
    const name = m[1];
    i += m[0].length;
    while (i < src.length && /\s/.test(src[i])) i++;
    let args = '';
    if (src[i] === '(') {
      const end = skipParens(src, i);
      args = src.slice(i + 1, end - 1).trim();
      i = end;
    }
    decorators.push({ name, args });
  }
  return { decorators, end: i };
}

/** 向前读取紧贴 `export class` 之前的装饰器 */
function readClassDecorators(src, classStart) {
  let i = classStart - 1;
  const decorators = [];
  for (;;) {
    while (i >= 0 && /\s/.test(src[i])) i--;
    if (i < 0 || src[i] !== ')') break;
    let depth = 0;
    let j = i;
    for (; j >= 0; j--) {
      if (src[j] === ')') depth++;
      else if (src[j] === '(') {
        depth--;
        if (depth === 0) break;
      }
    }
    if (j < 0) break;
    let k = j - 1;
    while (k >= 0 && /[\w.]/.test(src[k])) k--;
    const name = src.slice(k + 1, j);
    if (!name) break;
    decorators.unshift({ name, args: src.slice(j + 1, i) });
    // k 指向装饰器名前一个字符（通常是 '@'），继续向前找下一个装饰器
    i = k > 0 && src[k] === '@' ? k - 1 : k;
  }
  return decorators;
}

function decoratorArg(decorators, name) {
  const hit = decorators.find((d) => d.name === name);
  return hit ? hit.args : null;
}

/** 解析控制器类内的全部端点成员 */
function parseHandlers(body, controllerPaths, meta, routes) {
  let i = 0;
  while (i < body.length) {
    const at = body.indexOf('@', i);
    if (at < 0) return;
    const { decorators, end } = readDecorators(body, at);
    if (decorators.length === 0) {
      i = at + 1;
      continue;
    }
    const routeDecorator = decorators.find((d) => HTTP_METHODS.includes(d.name));
    const nameMatch = /^(\w+)/.exec(body.slice(end));
    if (!nameMatch) {
      i = end;
      continue;
    }
    const handler = nameMatch[1];
    const sigStart = end + nameMatch[0].length;
    // 先取参数括号内容：内联对象类型 `@Body() body: { ... }` 里的花括号不能当成方法体起点
    const openParen = body.indexOf('(', sigStart);
    const closeParen = openParen >= 0 ? skipParens(body, openParen) : -1;
    const signature =
      openParen >= 0 && closeParen > 0 ? body.slice(openParen + 1, closeParen - 1) : '';
    const braceAt = closeParen > 0 ? body.indexOf('{', closeParen) : -1;

    if (routeDecorator) {
      const routePath = parsePathList(routeDecorator.args).length
        ? /^['"]([^'"]*)['"]$/.exec(routeDecorator.args.trim())?.[1] ?? ''
        : '';
      const queries = [...signature.matchAll(/@Query\(\s*['"]([^'"]+)['"]/g)].map((x) => x[1]);
      const params = [...signature.matchAll(/@Param\(\s*['"]([^'"]+)['"]/g)].map((x) => x[1]);
      const bodyMatch = /@Body\(\s*\)\s*\w+\s*:\s*([\w<>[\]| ]+)/.exec(signature);
      // 匿名内联对象请求体：@Body() body: { shopId?: string; weekStart?: string }
      const inlineBodyMatch = /@Body\(\s*\)\s*\w+\s*:\s*\{([^}]*)\}/.exec(signature);
      const inlineBodyShape = inlineBodyMatch
        ? [...inlineBodyMatch[1].matchAll(/([A-Za-z_]\w*)\s*(\?)?\s*:\s*([^;]+);?/g)].map((m) => ({
            name: m[1],
            optional: Boolean(m[2]),
            type: m[3].trim(),
          }))
        : null;
      const bodyType =
        (bodyMatch && bodyMatch[1].trim() ? bodyMatch[1].trim() : null) ??
        (inlineBodyShape ? '<inline>' : null);
      const httpCode = decoratorArg(decorators, 'HttpCode');
      const rolesExpr = decoratorArg(decorators, 'Roles') ?? meta.classRoles;
      const permissionsExpr =
        decoratorArg(decorators, 'RequirePermission') ?? meta.classPermissions;
      const isPublic = decorators.some((d) => d.name === 'Public') || meta.isPublic;
      // 服务端到服务端回调：@Public 之外还要求 HMAC 签名头，缺签名由服务层返回 401
      const signatureProtected = /@Headers\(\s*['"]x-pay-signature['"]\s*\)/.test(signature);
      const methodGuards = decorators.filter((d) => d.name === 'UseGuards');
      const classGuards = meta.classGuards ?? [];

      for (const controllerPath of controllerPaths) {
        const segments = [controllerPath, routePath].filter(Boolean);
        const fullPath = `/${API_PREFIX}${segments.length ? `/${segments.join('/')}` : ''}`;
        // 路径参数含命名参数 `:id` 与通配参数 `*path`
        const pathParams = [...fullPath.matchAll(/[:*]([A-Za-z0-9_]+)/g)].map((x) => x[1]);
        routes.push({
          file: meta.file,
          controllerClass: meta.className,
          handler,
          httpMethod: routeDecorator.name === 'All' ? 'ALL' : routeDecorator.name.toUpperCase(),
          path: fullPath,
          controllerPath,
          routePath,
          pathParams: [...new Set(pathParams)],
          queryParams: [...new Set(queries)],
          hasQueryObject: /@Query\(\s*\)/.test(signature),
          bodyType,
          bodyShape: inlineBodyShape,
          httpCode: parseHttpCode(httpCode) ?? (routeDecorator.name === 'Post' ? 201 : 200),
          isPublic,
          signatureProtected,
          roles: parseRoleList(rolesExpr, meta.constants ?? new Map()),
          rolesExpr,
          permissions: parsePermissionList(permissionsExpr),
          permissionsExpr,
          classRoles: meta.classRoles,
          classPermissions: meta.classPermissions,
          classGuards: [...classGuards, ...methodGuards.flatMap((d) => parseGuardNames(d.args))],
          staffFeature: classGuards.includes('StaffFeatureGuard'),
          allowPlayerInStaff: decorators.some((d) => d.name === 'AllowPlayerInStaff'),
          decorators: decorators.map((d) => d.name),
        });
      }
    }

    i = braceAt > 0 ? skipBraces(body, braceAt) : sigStart + 1;
  }
}

/** 扫描单个控制器文件 */
function scanControllerFile(file, root) {
  const src = readFileSync(file, 'utf8');
  const routes = [];
  const controllerRe = /@Controller\(([^)]*)\)/g;
  let m;
  while ((m = controllerRe.exec(src))) {
    const controllerPaths = parsePathList(m[1]);
    const after = src.slice(m.index + m[0].length);
    const classMatch = /export class (\w+)/.exec(after);
    if (!classMatch) continue;
    const className = classMatch[1];
    const classStart = m.index + m[0].length + classMatch.index;
    const bodyStart = src.indexOf('{', classStart + classMatch[0].length);
    if (bodyStart < 0) continue;
    const bodyEnd = skipBraces(src, bodyStart);
    const classDecorators = readClassDecorators(src, classStart);
    parseHandlers(
      src.slice(bodyStart + 1, bodyEnd - 1),
      controllerPaths,
      {
        file: relative(root, file).split(sep).join('/'),
        className,
        isPublic: classDecorators.some((d) => d.name === 'Public'),
        classRoles: decoratorArg(classDecorators, 'Roles'),
        classPermissions: decoratorArg(classDecorators, 'RequirePermission'),
        classGuards: classDecorators
          .filter((d) => d.name === 'UseGuards')
          .flatMap((d) => parseGuardNames(d.args)),
        constants: readRoleConstants(src),
      },
      routes,
    );
  }
  return routes;
}

/** 递归收集 *.controller.ts */
function collectControllerFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectControllerFiles(full));
    else if (entry.endsWith('.controller.ts')) out.push(full);
  }
  return out;
}

/**
 * 扫描仓库现网端点。
 * @param {string} repoRoot 仓库根目录
 * @returns {Array<object>} 端点列表（按 path + method 排序）
 */
export function scanRoutes(repoRoot) {
  const controllerDir = join(repoRoot, 'apps', 'api', 'src');
  const files = collectControllerFiles(controllerDir).sort();
  const routes = files.flatMap((file) => scanControllerFile(file, repoRoot));
  const seen = new Map();
  for (const route of routes) {
    const key = `${route.httpMethod} ${route.path}`;
    if (seen.has(key)) {
      throw new Error(`源码出现重复路由：${key}（${seen.get(key).file} 与 ${route.file}）`);
    }
    seen.set(key, route);
  }
  return routes.sort((a, b) => (a.path + a.httpMethod).localeCompare(b.path + b.httpMethod));
}

/** 端点唯一键：`METHOD /api/path` */
export function routeKey(route) {
  return `${route.httpMethod} ${route.path}`;
}

export { readDecorators, skipBraces, skipParens };
