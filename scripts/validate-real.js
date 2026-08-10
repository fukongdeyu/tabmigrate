/**
 * 真实备份文件验证
 * ========================================
 *
 * 拿真实的 iTab / LeafTab / WeTab / Infinity 备份文件跑一遍完整链路：
 *
 *   文件 → 识别格式 → 解析成 NormalizedModel → 转成插件本地节点
 *        → 再从本地节点导出成全部 4 种格式 → 逐一回读校验链接数守恒
 *
 * 这比 fixture 测试更狠：真实文件里有各种脏数据（空 URL、超长标题、
 * base64 图标、意料之外的字段），能把假设错误直接打出来。
 *
 * ⚠️ 真实备份里是用户自己的书签，**不要提交进仓库**。
 *    所以这个脚本走命令行传路径，不内置任何数据。
 *
 * 用法：
 *   node scripts/validate-real.js <文件1> [文件2] ...
 *   node scripts/validate-real.js "D:/下载/iTab备份.itabdata"
 */

require('fake-indexeddb/auto');
const fs = require('fs');
const path = require('path');

global.window = global;
require('../src/core/tabmigrate.js');
require('../src/core/formats/itab.js');
require('../src/core/formats/leaftab.js');
require('../src/core/formats/wetab.js');
require('../src/core/formats/infinity.js');
require('../src/utils/id.js');
require('../src/models/node.js');
const Orchestrator = require('../src/export/orchestrator.js');

const TabMigrate = global.TabMigrate;
const ALL_FORMATS = ['itab', 'leaftab', 'wetab', 'infinity'];

let pass = 0, fail = 0;
const failures = [];
function assert(cond, msg) {
  if (cond) { pass++; console.log('    \u2713 ' + msg); }
  else { fail++; failures.push(msg); console.log('    \u2717 ' + msg); }
}

// 用编排层自己的计数器：它会递归进文件夹，别手搓（手搓过一次，只数了顶层）
function countModelLinks(model) {
  return Orchestrator.countModel(model).links;
}

function human(n) {
  return n > 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB'
    : (n / 1024).toFixed(0) + ' KB';
}

const files = process.argv.slice(2);
if (!files.length) {
  console.log('用法：node scripts/validate-real.js <备份文件> [更多文件...]');
  console.log('（真实备份含个人书签，不要提交进仓库）');
  process.exit(0);
}

(async function run() {
for (const f of files) {
  const abs = path.resolve(f);
  console.log('\n════ ' + path.basename(abs) + ' ════');
  if (!fs.existsSync(abs)) {
    assert(false, '文件存在');
    continue;
  }
  const text = fs.readFileSync(abs, 'utf8');
  console.log('  大小：' + human(text.length));

  /* --- 1. 格式识别 --- */
  const byName = Orchestrator.detectFormatByFilename(path.basename(abs));
  const byContent = Orchestrator.detectFormatByContent(text);
  console.log('  识别：扩展名 → ' + byName + '　内容 → ' + byContent);
  assert(!!byName, '能按扩展名识别格式');
  assert(byName === byContent, '扩展名与内容识别结果一致');

  /* --- 2. 解析 --- */
  let model;
  try {
    // 注意签名是 parse(formatId, raw)，不是 parse(raw, formatId)
    model = TabMigrate.parse(byName, text);
  } catch (e) {
    assert(false, '解析成功（异常：' + String(e.message).slice(0, 120) + '）');
    continue;
  }
  const srcLinks = countModelLinks(model);
  const srcScenes = (model.scenarios || []).length;
  console.log('  解析出：' + srcScenes + ' 个分类 / ' + srcLinks + ' 条链接');
  assert(srcScenes > 0, '解析出至少 1 个分类');
  assert(srcLinks > 0, '解析出至少 1 条链接');
  assert(model.scenarios.every(s => typeof s.name === 'string' && s.name.length >= 0),
    '所有分类都有 name 字段');
  assert(model.scenarios.every(s => Array.isArray(s.shortcuts)),
    '所有分类的 shortcuts 都是数组');

  /* --- 3. 转成插件本地节点 --- */
  const nodes = Orchestrator.modelToLocalNodes(model, 'root');
  const nodeLinks = nodes.filter(n => n.kind === 'link').length;
  const nodeFolders = nodes.filter(n => n.kind === 'folder').length;
  console.log('  转本地：' + nodeFolders + ' 个文件夹 / ' + nodeLinks + ' 个链接');
  assert(nodeLinks === srcLinks, '入库链接数与解析结果一致（' + nodeLinks + '/' + srcLinks + '）');
  assert(nodes.every(n => n.id && n.parentId && n.kind), '每个节点都有 id/parentId/kind');
  assert(nodes.filter(n => n.kind === 'link').every(n => n.url && n.url.length),
    '所有链接都有非空 URL');
  // 真实备份里存在 chrome:// / itab:// 这类内部页地址，这是数据现实不是 bug。
  // 它们会被部分目标格式（Infinity）主动丢弃，下面的往返断言按「实际写入数」核对。
  const nonWeb = nodes.filter(n => n.kind === 'link' && !/^https?:/i.test(n.url || ''));
  if (nonWeb.length) {
    console.log('  提示：' + nonWeb.length + ' 条非 http(s) 地址（' +
      nonWeb.slice(0, 3).map(n => n.url).join(' / ') + '），部分格式会丢弃');
  }
  const ids = new Set(nodes.map(n => n.id));
  assert(ids.size === nodes.length, '节点 id 无重复');

  /* --- 4. 从本地节点导出成 4 种格式，逐一回读 --- */
  for (const fmt of ALL_FORMATS) {
    let out;
    try {
      // generateExport 是 async，别忘了 await（漏过一次，报错会伪装成「文件无效」）
      out = await Orchestrator.generateExport(nodes, fmt, { strategy: 'preserve' });
    } catch (e) {
      assert(false, '导出 ' + fmt + '（异常：' + e.message + '）');
      continue;
    }
    let back;
    try {
      back = TabMigrate.parse(fmt, out.content);
    } catch (e) {
      assert(false, fmt + ' 导出结果可被自己解析回来（异常：' +
        String(e.message).slice(0, 120) + '）');
      continue;
    }
    const backLinks = countModelLinks(back);
    // 核对的是「编排层声称写入的条数」，而不是「选中的条数」：
    // 目标格式主动丢弃时两者不同，counts.written 必须与真实回读结果对得上，
    // 否则就是「提示骗人」——这正是要防的那类静默失真。
    assert(backLinks === out.counts.written,
      '往返 ' + fmt + ' 与声称写入数一致 ' + out.counts.written + ' → ' + backLinks +
      (out.counts.dropped ? '（丢弃 ' + out.counts.dropped + '）' : '') +
      '（' + human(out.content.length) + '）');
  }
}

console.log('\n========================================');
console.log('PASS: ' + pass + '   FAIL: ' + fail);
if (fail > 0) {
  console.log('\n失败项：');
  failures.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
console.log('真实文件验证全部通过 \u2713');
})();
