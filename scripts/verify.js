/**
 * TabMigrate 插件 - 逻辑层验证脚本（Node 环境）
 * 不依赖真实浏览器：用 fake-indexeddb 模拟 IndexedDB，用全局 window 模拟浏览器环境。
 *
 * 运行：node scripts/verify.js
 */

// 1) 注入 IndexedDB 模拟
require('fake-indexeddb/auto');

// 2) 模拟浏览器 window 全局
global.window = global;

// 3) 按浏览器加载顺序引入核心与各模块
global.NodeModel = require('../src/models/node.js'); // 同时设 window.NodeModel
require('../src/core/tabmigrate.js');                // 设 window.TabMigrate / window.TM
require('../src/core/formats/itab.js');
require('../src/core/formats/leaftab.js');
require('../src/core/formats/wetab.js');
require('../src/core/formats/infinity.js');
global.Orchestrator = require('../src/export/orchestrator.js');
global.Adapter = require('../src/browser-api/adapter.js');
global.Store = require('../src/storage/store.js');

const TabMigrate = global.TabMigrate;
const NodeModel = global.NodeModel;
const Orchestrator = global.Orchestrator;
const Adapter = global.Adapter;
const Store = global.Store;

// ---------- 简单断言框架 ----------
let pass = 0, fail = 0;
const failures = [];
function assert(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg); }
}
function section(name) { console.log('\n[' + name + ']'); }

// ---------- Mock 数据 ----------
const itabRaw = JSON.stringify({
  navConfig: [{
    id: 'g1', name: '主页', icon: 'home',
    children: [
      { type: 'icon', name: '百度', url: 'https://baidu.com', id: 'x1' },
      { type: 'folder', name: '子文件夹', id: 'f1', children: [
        { type: 'icon', name: '知乎', url: 'https://zhihu.com', id: 'x2' }
      ]}
    ]
  }]
});

const browserTree = [{
  id: '0', title: '根',
  children: [{
    id: '1', title: '书签栏',
    children: [
      { id: '11', title: '百度', url: 'https://baidu.com' },
      { id: '12', title: '文件夹', children: [
        { id: '121', title: '知乎', url: 'https://zhihu.com' }
      ]}
    ]
  }]
}];

// ---------- 测试 ----------
(async function run() {
  // === 核心四格式 smoke ===
  section('核心：iTab -> 各目标格式');
  let model;
  try {
    model = TabMigrate.parse('itab', itabRaw);
    assert(model.scenarios.length === 1, 'iTab 解析出 1 个 scenario');
  } catch (e) {
    assert(false, 'iTab 解析异常: ' + e.message);
  }
  ['leaftab', 'wetab', 'infinity'].forEach(function (target) {
    try {
      const content = TabMigrate.serialize(target, model);
      const parsed = JSON.parse(content);
      assert(content && content.length > 0 && parsed != null, 'serialize 到 ' + target + ' 成功且为有效 JSON');
    } catch (e) {
      assert(false, 'serialize 到 ' + target + ' 异常: ' + e.message);
    }
  });

  // === 节点模型 ===
  section('节点模型：建树 / 防环 / 统计');
  const folder = NodeModel.makeFolder(NodeModel.ROOT_ID, '我的分类');
  const linkIn = NodeModel.makeLink(folder.id, '百度', 'https://baidu.com');
  const topLink = NodeModel.makeLink(NodeModel.ROOT_ID, '直接链接', 'https://github.com');
  const flat = [folder, linkIn, topLink];
  const tree = NodeModel.buildTree(flat);
  assert(tree.children.length === 2, 'buildTree：root 下 2 个顶层节点');
  assert(NodeModel.countTree(tree).links === 2 && NodeModel.countTree(tree).folders === 1, 'countTree：2 链接 1 文件夹');
  // 防环：把 folder 移到 linkIn 下应失败
  assert(NodeModel.canMove(flat, folder.id, linkIn.id) === false, 'canMove：文件夹移入自身子孙被拒');
  assert(NodeModel.canMove(flat, topLink.id, folder.id) === true, 'canMove：合法移动被允许');

  // === 导出编排 ===
  section('导出编排：三策略 + 四格式');
  ['preserve', 'single-category', 'flatten'].forEach(function (strategy) {
    const m = Orchestrator.localNodesToModel(flat, strategy);
    assert(m.scenarios.length >= 1, '策略 ' + strategy + ' 生成 >=1 scenario');
  });
  const extMap = { leaftab: '.leaftab', wetab: '.data', infinity: '.infinity', itab: '.itabdata' };
  await Promise.all(['leaftab', 'wetab', 'infinity', 'itab'].map(async function (target) {
    try {
      const res = await Orchestrator.generateExport(flat, target, { strategy: 'preserve' });
      assert(res.content && res.filename.endsWith(extMap[target]) && res.counts.links === 2, '导出 ' + target + ' 成功（2 链接, 文件名=' + res.filename + '）');
    } catch (e) {
      assert(false, '导出 ' + target + ' 异常: ' + e.message);
    }
  }));
  // 空选择应抛错
  try { await Orchestrator.generateExport([], 'leaftab', {}); assert(false, '空选择未抛错'); }
  catch (e) { assert(true, '空选择正确抛错'); }

  // === 反向导入：备份文件 -> 本地节点 ===
  section('反向导入：格式识别 / model -> 本地节点 / 往返');
  assert(Orchestrator.detectFormatByFilename('备份.itabdata') === 'itab', '按后缀识别 .itabdata -> itab');
  assert(Orchestrator.detectFormatByFilename('x.LEAFTAB') === 'leaftab', '后缀识别忽略大小写');
  assert(Orchestrator.detectFormatByFilename('未知.txt') === null, '未知后缀返回 null');

  const backNodes = Orchestrator.modelToLocalNodes(model);
  const backTree = NodeModel.buildTree(backNodes);
  const backCount = NodeModel.countTree(backTree);
  assert(backCount.links === 2, 'modelToLocalNodes：还原出 2 个链接');
  assert(backTree.children.length === 1 && backTree.children[0].title === '主页',
    'modelToLocalNodes：scenario 变成同名顶层文件夹');
  assert(backNodes.every(function (n) { return n.source.type === 'file-import'; }),
    'modelToLocalNodes：来源标记为 file-import');

  const imported = Orchestrator.importFromFileText(itabRaw, 'my.itabdata');
  assert(imported.formatId === 'itab' && imported.nodes.length === backNodes.length,
    'importFromFileText：自动识别并解析出等量节点');
  let badFmt = false;
  try { Orchestrator.importFromFileText('{"a":1}', 'x.unknown'); } catch (e) { badFmt = true; }
  assert(badFmt, 'importFromFileText：无法识别格式时抛错');

  // 完整往返：itab 文件 -> 本地节点 -> 导出 leaftab -> 再解析回来，链接数不变
  const rt = await Orchestrator.generateExport(imported.nodes, 'leaftab', { strategy: 'preserve' });
  const rtModel = TabMigrate.parse('leaftab', rt.content);
  const rtNodes = Orchestrator.modelToLocalNodes(rtModel);
  const rtCount = NodeModel.countTree(NodeModel.buildTree(rtNodes));
  assert(rtCount.links === 2, '往返（itab→本地→leaftab→本地）链接数保持为 2');

  // === 适配器：浏览器书签树转换 ===
  section('适配器：浏览器书签树 -> 插件节点');
  const pNodes = Adapter.browserTreeToPluginNodes(browserTree);
  assert(pNodes.length === 4, '转换出 4 个节点（书签栏/百度/文件夹/知乎）');
  const pTree = NodeModel.buildTree(pNodes);
  const bar = pTree.children.find(function (c) { return c.title === '书签栏'; });
  assert(bar && bar.kind === 'folder', '书签栏保留为顶层文件夹');
  const zhihu = pNodes.find(function (n) { return n.title === '知乎'; });
  assert(zhihu && zhihu.kind === 'link', '知乎转为链接');

  // === Store（IndexedDB / fake-indexeddb）===
  section('Store：IndexedDB CRUD / 递归删除 / 防环 / 备份往返');
  await Store.init();
  await Store.clearAll();
  const sf = NodeModel.makeFolder(NodeModel.ROOT_ID, '分类A');
  await Store.putNode(sf);
  const sl = NodeModel.makeLink(sf.id, '百度', 'https://baidu.com');
  await Store.putNode(sl);
  let st = await Store.getTree();
  assert(st.children.length === 1 && st.children[0].children.length === 1, '写入后树结构正确');
  const delCount = await Store.deleteNode(sf.id);
  assert(delCount === 2, '递归删除文件夹连带其下链接（删 2 个）');
  // 防环移动
  const f2 = NodeModel.makeFolder(NodeModel.ROOT_ID, 'F2');
  await Store.putNode(f2);
  let moved = true;
  try { await Store.moveNode(f2.id, f2.id, 0); } catch (e) { moved = false; }
  assert(moved === false, 'moveNode 移动到自身被拒');
  // 备份往返
  const f3 = NodeModel.makeFolder(NodeModel.ROOT_ID, '备份测试');
  await Store.putNode(f3);
  const backup = await Store.exportPluginData();
  assert(backup.nodes.length === 2 && backup.schemaVersion === 1, 'exportPluginData 导出 2 节点');
  await Store.clearAll();
  await Store.importPluginData(backup);
  const restored = await Store.getAllNodes();
  assert(restored.length === 2, 'importPluginData 还原 2 节点');
  // 版本不兼容应抛错
  let verErr = false;
  try { await Store.importPluginData({ schemaVersion: 999, nodes: [] }); } catch (e) { verErr = true; }
  assert(verErr, '不兼容版本导入正确抛错');

  // ---------- 汇总 ----------
  console.log('\n========================================');
  console.log('PASS: ' + pass + '   FAIL: ' + fail);
  if (fail > 0) {
    console.log('\n失败项：');
    failures.forEach(function (f) { console.log('  - ' + f); });
    process.exit(1);
  } else {
    console.log('全部通过 ✓');
    process.exit(0);
  }
})().catch(function (e) {
  console.error('测试运行异常:', e);
  process.exit(1);
});
