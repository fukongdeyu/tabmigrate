/**
 * 静态资源与清单一致性检查
 * ========================================
 *
 * 这类错误（引用了不存在的文件、manifest 指向错路径、importScripts 写错）
 * 只有把扩展装进浏览器才会暴露，而且报错信息往往很隐晦。
 * 所以在提交前用脚本先扫一遍。
 *
 * 运行：node scripts/check-assets.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const failures = [];

function ok(msg) { pass++; console.log('  ✓ ' + msg); }
function bad(msg) { fail++; failures.push(msg); console.log('  ✗ ' + msg); }
function section(n) { console.log('\n[' + n + ']'); }

function exists(rel) {
  return fs.existsSync(path.join(ROOT, rel));
}

function checkFile(rel, label) {
  if (exists(rel)) ok(label + ' → ' + rel);
  else bad(label + ' 指向的文件不存在：' + rel);
}

/* ---------- 1. manifest ---------- */
section('manifest.json');
let mf;
try {
  mf = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  ok('manifest.json 是合法 JSON');
} catch (e) {
  bad('manifest.json 解析失败：' + e.message);
  report();
}

if (mf.manifest_version === 3) ok('manifest_version = 3'); else bad('manifest_version 不是 3');
if (mf.name && mf.version && mf.description) ok('name / version / description 齐全');
else bad('name / version / description 缺失');

Object.values(mf.icons || {}).forEach(function (p) { checkFile(p, 'icons'); });
if (mf.action) {
  checkFile(mf.action.default_popup, 'action.default_popup');
  Object.values(mf.action.default_icon || {}).forEach(function (p) { checkFile(p, 'action.default_icon'); });
}
if (mf.background) checkFile(mf.background.service_worker, 'background.service_worker');
if (mf.options_ui) checkFile(mf.options_ui.page, 'options_ui.page');

const KNOWN_PERMS = ['bookmarks', 'storage', 'contextMenus', 'downloads', 'activeTab',
  'tabs', 'alarms', 'notifications', 'scripting', 'unlimitedStorage'];
(mf.permissions || []).forEach(function (p) {
  if (KNOWN_PERMS.indexOf(p) >= 0) ok('权限 ' + p + ' 合法');
  else bad('未知/可疑权限：' + p);
});
if ((mf.host_permissions || []).length === 0) ok('未申请 host_permissions（隐私友好）');
else bad('申请了 host_permissions，与「不注入页面」的承诺冲突：' + JSON.stringify(mf.host_permissions));

/* ---------- 2. HTML 引用的资源 ---------- */
section('HTML 引用的 script / link / img');
const HTML_FILES = ['popup/popup.html', 'manager/manager.html', 'options/options.html', 'web/index.html'];
HTML_FILES.forEach(function (rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) { bad('HTML 不存在：' + rel); return; }
  const html = fs.readFileSync(abs, 'utf8');
  const dir = path.dirname(rel);
  const refs = [];
  const re = /(?:src|href)\s*=\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) {
    const u = m[1];
    if (/^(https?:|mailto:|#|data:)/i.test(u)) continue;
    refs.push(u);
  }
  let localFail = 0;
  refs.forEach(function (u) {
    const target = path.normalize(path.join(dir, u)).replace(/\\/g, '/');
    if (!exists(target)) { bad(rel + ' 引用了不存在的 ' + u + ' (→ ' + target + ')'); localFail++; }
  });
  if (localFail === 0) ok(rel + '：' + refs.length + ' 个本地引用全部存在');
});

/* ---------- 3. Service Worker importScripts ---------- */
section('Service Worker importScripts');
const swRel = (mf.background && mf.background.service_worker) || '';
if (swRel && exists(swRel)) {
  const sw = fs.readFileSync(path.join(ROOT, swRel), 'utf8');
  const dir = path.dirname(swRel);
  const block = sw.match(/importScripts\(([\s\S]*?)\)/);
  if (!block) {
    bad('未找到 importScripts 调用');
  } else {
    const paths = (block[1].match(/'([^']+)'/g) || []).map(function (s) { return s.slice(1, -1); });
    let bads = 0;
    paths.forEach(function (p) {
      const target = path.normalize(path.join(dir, p)).replace(/\\/g, '/');
      if (!exists(target)) { bad('importScripts 指向不存在的 ' + p); bads++; }
    });
    if (!bads) ok('importScripts：' + paths.length + ' 个脚本全部存在');

    // 依赖顺序：node.js 依赖 IdUtils，store/adapter/orchestrator 依赖 NodeModel
    const idx = function (frag) { return paths.findIndex(function (p) { return p.indexOf(frag) >= 0; }); };
    const iId = idx('utils/id.js'), iNode = idx('models/node.js');
    const iStore = idx('storage/store.js'), iAdapter = idx('browser-api/adapter.js');
    if (iId >= 0 && iNode > iId) ok('加载顺序：id.js 在 node.js 之前');
    else bad('加载顺序错误：id.js 必须在 node.js 之前');
    if (iNode >= 0 && iStore > iNode && iAdapter > iNode) ok('加载顺序：node.js 在 store.js / adapter.js 之前');
    else bad('加载顺序错误：node.js 必须在 store.js / adapter.js 之前');
  }
  if (/self\.window\s*=\s*self/.test(sw)) ok('SW 里有 window 垫片（核心模块依赖 window 暴露）');
  else bad('SW 缺少 window 垫片，core/ 模块会挂不上全局');
} else {
  bad('service_worker 文件缺失');
}

/* ---------- 4. HTML 脚本加载顺序 ---------- */
section('页面脚本加载顺序');
HTML_FILES.filter(function (f) { return f.indexOf('web/') !== 0; }).forEach(function (rel) {
  const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const scripts = (html.match(/<script src="([^"]+)"/g) || [])
    .map(function (s) { return s.replace(/<script src="/, '').replace(/"$/, ''); });
  const pos = function (frag) { return scripts.findIndex(function (p) { return p.indexOf(frag) >= 0; }); };
  const core = pos('core/tabmigrate.js');
  const fmt = pos('formats/itab.js');
  const id = pos('utils/id.js');
  const node = pos('models/node.js');
  const store = pos('storage/store.js');
  const problems = [];
  if (core < 0) problems.push('缺少核心');
  if (fmt >= 0 && fmt < core) problems.push('格式模块早于核心');
  if (id >= 0 && node >= 0 && node < id) problems.push('node.js 早于 id.js');
  if (node >= 0 && store >= 0 && store < node) problems.push('store.js 早于 node.js');
  if (problems.length) bad(rel + ' 脚本顺序有问题：' + problems.join('；'));
  else ok(rel + ' 脚本加载顺序正确（共 ' + scripts.length + ' 个）');
});

/* ---------- 5. 关键文件 ---------- */
section('项目文件完整性');
['README.md', 'LICENSE', '.gitignore', 'package.json',
  'src/core/tabmigrate.js', 'src/models/node.js', 'src/storage/store.js',
  'src/export/orchestrator.js', 'src/browser-api/adapter.js',
  'web/index.html', 'docs/ARCHITECTURE.md', 'docs/AGENT_HANDOFF.md'
].forEach(function (f) {
  if (exists(f)) ok('存在 ' + f);
  else bad('缺少 ' + f);
});

report();

function report() {
  console.log('\n========================================');
  console.log('PASS: ' + pass + '   FAIL: ' + fail);
  if (fail > 0) {
    console.log('\n失败项：');
    failures.forEach(function (f) { console.log('  - ' + f); });
    process.exit(1);
  }
  console.log('全部通过 ✓');
  process.exit(0);
}
