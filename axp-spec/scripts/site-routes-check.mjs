#!/usr/bin/env node
/**
 * 站点 API 路由面断言（零依赖，Node 18+）。
 * 校验站点 src/app/api 下每个路由文件存在，且导出了预期的 HTTP 方法处理器。
 * 与 CI 中的 `bun build` 路由编译步骤互补：编译验语法与依赖，本脚本验路由契约。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// axp-spec/scripts -> axp-spec -> 仓库根
const REPO = path.resolve(HERE, '..', '..');

const EXPECTED = {
  'src/app/api/route.ts': ['GET'],
  'src/app/api/plugins/route.ts': ['GET', 'POST'],
  'src/app/api/plugins/[pluginId]/route.ts': ['GET', 'PATCH', 'DELETE'],
  'src/app/api/memory/route.ts': ['GET', 'POST', 'PUT'],
  'src/app/api/memory/[id]/route.ts': ['PATCH', 'DELETE'],
  'src/app/api/events/route.ts': ['GET'],
  'src/app/api/package/route.ts': ['GET'],
  'src/app/api/discover/route.ts': ['GET'],
  'src/app/api/registry/route.ts': ['GET', 'POST'],
  'src/app/api/audit/route.ts': ['GET', 'POST'],
  'src/app/api/bridge/route.ts': ['GET', 'POST'],
};

const errors = [];
const ok = [];

for (const [rel, methods] of Object.entries(EXPECTED)) {
  const abs = path.join(REPO, rel);
  if (!fs.existsSync(abs)) {
    errors.push('missing route file ' + rel);
    continue;
  }
  const src = fs.readFileSync(abs, 'utf8');
  for (const m of methods) {
    const re = new RegExp('export\\s+(async\\s+)?function\\s+' + m + '\\b');
    if (!re.test(src)) errors.push(rel + ' lacks export ' + m);
  }
  ok.push(rel + ' [' + methods.join('/') + ']');
}

console.log(`[site-routes] 站点 API 路由面：${ok.length} 个路由通过，${errors.length} 项失败`);
for (const o of ok) console.log('  v ' + o);
errors.forEach((e) => console.error('  x ' + e));
console.log(errors.length ? 'SITE ROUTES CHECK FAILED' : 'SITE ROUTES CHECK PASSED');
process.exit(errors.length ? 1 : 0);
