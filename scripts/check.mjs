// LifeHub 靜態檢查：JS 語法、版本一致、重複 id、Rules 括號、引用檔案存在。
// 本機執行：node scripts/check.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const listJs = dir => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => dir + '/' + f);

// 1. JS 語法
const jsFiles = [...listJs('assets/js'), ...listJs('config'), 'sw.js'];
for (const file of jsFiles) {
  try { execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' }); }
  catch (e) { errors.push(`JS 語法錯誤 ${file}:\n${e.stderr?.toString() || e.message}`); }
}

// 2. index.html 內嵌 script 語法 + 重複 id + 本地引用存在
const html = read('index.html');
[...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].forEach((m, i) => {
  const tmp = path.join(root, `.inline-check-${i}.mjs`);
  try { fs.writeFileSync(tmp, m[1]); execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' }); }
  catch (e) { errors.push(`index.html 內嵌 script #${i} 語法錯誤:\n${e.stderr?.toString() || e.message}`); }
  finally { fs.rmSync(tmp, { force: true }); }
});
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
const dupIds = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
if (dupIds.length) errors.push('index.html 重複 id: ' + dupIds.join(', '));
for (const m of html.matchAll(/(?:src|href)="(\.\/[^"?]+)(?:\?[^"]*)?"/g)) {
  if (!fs.existsSync(path.join(root, m[1]))) errors.push('index.html 引用的檔案不存在: ' + m[1]);
}

// 3. 版本一致：sw.js VERSION 與所有 ?v= 參數相同
const version = read('sw.js').match(/VERSION\s*=\s*'([^']+)'/)?.[1];
if (!version) errors.push('sw.js 找不到 VERSION');
else {
  const sources = ['index.html', ...jsFiles];
  for (const file of sources) {
    for (const m of read(file).matchAll(/\?v=([A-Za-z0-9_-]+)/g)) {
      if (m[1] !== version) errors.push(`${file} 的 ?v=${m[1]} 與 sw.js VERSION=${version} 不一致`);
    }
  }
}

// 4. firestore.rules 基本檢查
const rules = read('firestore.rules');
if (!rules.includes("rules_version = '2'")) errors.push("firestore.rules 缺少 rules_version = '2'");
const stripped = rules.replace(/'(?:[^'\\]|\\.)*'/g, "''").replace(/\/\/.*$/gm, '');
let depth = 0;
for (const ch of stripped) { if (ch === '{') depth++; if (ch === '}') depth--; if (depth < 0) break; }
if (depth !== 0) errors.push(`firestore.rules 大括號不平衡（深度 ${depth}）`);

// 5. manifest 是合法 JSON
try { JSON.parse(read('manifest.webmanifest')); }
catch (e) { errors.push('manifest.webmanifest 不是合法 JSON: ' + e.message); }

if (errors.length) {
  console.error('❌ 檢查失敗，共 ' + errors.length + ' 項：\n\n' + errors.join('\n\n'));
  process.exit(1);
}
console.log(`✅ LifeHub 檢查通過（${jsFiles.length} 個 JS 檔、版本 ${version}、${ids.length} 個 id）`);
