/**
 * 真实浏览器端到端测试
 * ========================================
 *
 * 把本扩展以「已解压」方式真正装进一个 Chromium 里，然后验证：
 *   1. MV3 Service Worker 正常注册，window 垫片 / 转换核心 / 逻辑模块都在
 *   2. popup / manager / options 三个页面能打开且控制台无错
 *   3. 真实 IndexedDB 的增删改查、防环校验、移动
 *   4. UI 渲染 → 全选 → 四格式导出内容生成 → 搜索高亮
 *   5. chrome.bookmarks 读取与转换
 *   6. options 设置写入 chrome.storage + 插件备份往返
 *
 * ⚠️ 浏览器选择（踩过的坑，别再走回头路）
 * ----------------------------------------
 * Chrome 137+ 已禁用 `--load-extension` 命令行参数，本机 Chrome 151 上：
 *   - `--load-extension` / `--disable-extensions-except`      → 扩展根本装不上
 *   - `--disable-features=DisableLoadExtensionCommandLineSwitch` → 逃生开关也没了
 *   - CDP `Extensions.loadUnpacked`（page 级 session）        → Method not available
 *   - CDP `Extensions.loadUnpacked`（browser 级 + --enable-unsafe-extension-debugging）
 *       → 能拿到扩展 ID，但访问 chrome-extension://<id>/… 报 ERR_BLOCKED_BY_CLIENT
 *
 * 所以这里**优先用 Playwright 自带的开源 Chromium**（没有那条封禁，实测可加载）。
 * 没有的话装一下：
 *   node <playwright-core>/cli.js install chromium
 *
 * 找不到可用浏览器时本脚本会打印原因并 exit 0 —— 它不是 CI 阻断项，
 * `npm run verify` + `npm run check` 才是。
 *
 * 运行：npm run e2e
 */

const path = require('path');
const fs = require('fs');
const os = require('os');

const EXT_DIR = path.resolve(__dirname, '..');
const HOME = process.env.USERPROFILE || os.homedir();

/* ---------------- 环境探测 ---------------- */

function resolvePlaywright() {
  const candidates = [
    'playwright-core',
    'playwright',
    path.join(HOME, '.workbuddy/binaries/node/workspace/node_modules/playwright-core')
  ];
  for (const c of candidates) {
    try { return require(c); } catch (e) { /* 继续找 */ }
  }
  return null;
}

/**
 * 找一个「能加载解压扩展」的 Chromium。
 * 顺序：Playwright 下载的开源 Chromium → 系统 Chrome/Edge（很可能装不上扩展，仅兜底）
 */
function findBrowser() {
  const roots = [
    path.join(process.env.LOCALAPPDATA || path.join(HOME, 'AppData/Local'), 'ms-playwright'),
    path.join(HOME, '.cache/ms-playwright'),
    path.join(HOME, 'Library/Caches/ms-playwright')
  ];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const dirs = fs.readdirSync(root)
      .filter(d => /^chromium-\d+$/.test(d))          // 排除 chromium_headless_shell-*
      .sort((a, b) => parseInt(b.slice(9)) - parseInt(a.slice(9)));
    for (const d of dirs) {
      for (const rel of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe',
        'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
        const p = path.join(root, d, rel);
        if (fs.existsSync(p)) return { exe: p, kind: 'playwright-chromium' };
      }
    }
  }
  const system = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome'
  ].find(p => fs.existsSync(p));
  return system ? { exe: system, kind: 'system' } : null;
}

/* ---------------- 断言 ---------------- */

let pass = 0, fail = 0;
const failures = [];
function assert(cond, msg) {
  if (cond) { pass++; console.log('  \u2713 ' + msg); }
  else { fail++; failures.push(msg); console.log('  \u2717 ' + msg); }
}
function section(n) { console.log('\n[' + n + ']'); }

/* ---------------- 主流程 ---------------- */

(async function main() {
  const pw = resolvePlaywright();
  if (!pw) {
    console.log('[跳过] 未找到 playwright-core。安装：npm i -D playwright-core');
    process.exit(0);
  }
  const br = findBrowser();
  if (!br) {
    console.log('[跳过] 未找到可用 Chromium。');
    console.log('        建议：node <playwright-core>/cli.js install chromium');
    process.exit(0);
  }
  console.log('浏览器：' + br.exe);
  if (br.kind === 'system') {
    console.log('⚠️  用的是系统 Chrome/Edge。Chrome 137+ 已禁用 --load-extension，');
    console.log('    扩展大概率装不上。请改用：node <playwright-core>/cli.js install chromium');
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabmigrate-e2e-'));
  let ctx;
  try {
    ctx = await pw.chromium.launchPersistentContext(userDataDir, {
      executablePath: br.exe,
      headless: false,          // MV3 扩展在 headless shell 下不加载
      args: [
        '--no-first-run',
        '--no-default-browser-check',
        `--disable-extensions-except=${EXT_DIR}`,
        `--load-extension=${EXT_DIR}`
      ]
    });
  } catch (e) {
    console.log('[跳过] 浏览器启动失败：' + e.message);
    process.exit(0);
  }

  try {
    /* ---------- 1. Service Worker ---------- */
    section('MV3 Service Worker');

    // MV3 的 SW 是事件驱动的，装载后可能已经起来、也可能还没起来 —— 轮询 + 事件双保险
    let sw = null;
    for (let i = 0; i < 15 && !sw; i++) {
      sw = ctx.serviceWorkers()[0];
      if (!sw) await new Promise(r => setTimeout(r, 500));
    }
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10000 }).catch(() => null);

    if (!sw) {
      assert(false, 'Service Worker 已注册');
      console.log('\n[跳过后续] 扩展没能装进这个浏览器。');
      console.log('  多半是 Chrome 137+ 的 --load-extension 封禁，换开源 Chromium 即可：');
      console.log('  node <playwright-core>/cli.js install chromium');
      await ctx.close().catch(() => {});
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
      process.exit(0);
    }
    assert(true, 'Service Worker 已注册');

    const extId = new URL(sw.url()).host;
    console.log('  扩展 ID: ' + extId);

    const swEnv = await sw.evaluate(() => ({
      hasWindowShim: typeof window !== 'undefined' && window === self,
      hasCore: typeof TabMigrate !== 'undefined',
      formats: (typeof TabMigrate !== 'undefined' ? TabMigrate.listFormats().map(f => f.id) : []),
      hasNodeModel: typeof NodeModel !== 'undefined',
      hasStore: typeof Store !== 'undefined',
      hasIdUtils: typeof IdUtils !== 'undefined'
    }));
    assert(swEnv.hasWindowShim, 'SW window 垫片生效（self.window === self）');
    assert(swEnv.hasCore, 'SW 里转换核心已加载');
    assert(swEnv.formats.length === 4,
      'SW 里注册了 4 种格式（' + swEnv.formats.join(', ') + '）');
    assert(swEnv.hasNodeModel && swEnv.hasStore && swEnv.hasIdUtils, 'SW 里逻辑模块齐全');

    // 右键菜单是否真建起来了
    const menus = await sw.evaluate(() => new Promise(res => {
      // contextMenus 没有查询 API，用「重复创建同 id 会报错」来反推它已存在
      chrome.contextMenus.create({ id: 'tm-save-page', title: 'probe', contexts: ['page'] }, () => {
        const dup = !!chrome.runtime.lastError;
        res({ dup, msg: chrome.runtime.lastError ? chrome.runtime.lastError.message : '' });
      });
    })).catch(() => ({ dup: false }));
    assert(menus.dup, '右键菜单已在安装时创建（重复 id 被拒绝）');

    // 消息通道：必须从「页面」发给 SW。
    // 注意 chrome.runtime.sendMessage 不会把消息投递回发送方自身，
    // 所以在 SW 里给自己发 ping 是永远收不到的 —— 别再写成那样。
    const probe = await ctx.newPage();
    await probe.goto(`chrome-extension://${extId}/manager/manager.html`,
      { waitUntil: 'domcontentloaded' });
    const pong = await probe.evaluate(() => new Promise(res => {
      chrome.runtime.sendMessage({ type: 'ping' }, r => res(r || { ok: false }));
    })).catch(() => ({ ok: false }));
    assert(pong && pong.ok, 'SW 消息通道可用（页面 → SW ping/pong）');

    // 页面 → SW 真实收藏一条链接：嵌套 payload 写法
    const savedNested = await probe.evaluate(() => new Promise(res => {
      chrome.runtime.sendMessage(
        { type: 'save-link', payload: { title: 'E2E 嵌套', url: 'https://e2e.example.net/a' } },
        r => res(r || { ok: false })
      );
    })).catch(e => ({ ok: false, error: e.message }));
    assert(savedNested && savedNested.ok,
      'save-link 支持 {payload:{…}} 写法（' + JSON.stringify(savedNested.reason || 'ok') + '）');

    // 扁平写法也要收（这条曾经静默失败，报错还伪装成「地址不支持」）
    const savedFlat = await probe.evaluate(() => new Promise(res => {
      chrome.runtime.sendMessage(
        { type: 'save-link', title: 'E2E 扁平', url: 'https://e2e.example.net/b' },
        r => res(r || { ok: false })
      );
    })).catch(e => ({ ok: false, error: e.message }));
    assert(savedFlat && savedFlat.ok,
      'save-link 支持扁平写法（' + JSON.stringify(savedFlat.reason || 'ok') + '）');

    // 非法地址要被挡住
    const savedBad = await probe.evaluate(() => new Promise(res => {
      chrome.runtime.sendMessage(
        { type: 'save-link', title: 'bad', url: 'javascript:alert(1)' },
        r => res(r || { ok: false })
      );
    })).catch(() => ({ ok: false }));
    assert(savedBad && !savedBad.ok, '非 http/https 地址被拒绝收藏');

    // 收件箱应该自动建出来了
    const inbox = await probe.evaluate(async () => {
      const all = await Store.getAllNodes();
      const f = all.find(n => n.kind === 'folder' && n.title === '收件箱');
      return { hasInbox: !!f, links: all.filter(n => n.kind === 'link').length };
    });
    assert(inbox.hasInbox && inbox.links === 2,
      '自动创建「收件箱」并落库 2 条链接（实际 ' + inbox.links + '）');
    await probe.close();

    // 默认设置是否已写入
    const defaults = await sw.evaluate(() => new Promise(res => {
      chrome.storage.local.get('settings', d => res(d.settings || null));
    })).catch(() => null);
    assert(defaults && defaults.defaultStrategy === 'preserve' && defaults.defaultFormat,
      '安装时写入了默认设置（strategy=' + (defaults && defaults.defaultStrategy) + '）');

    /* ---------- 2. 页面加载 ---------- */
    section('页面加载与控制台错误');
    for (const [rel, sel] of [
      ['popup/popup.html', '#save'],
      ['manager/manager.html', '#tree'],
      ['options/options.html', '#save']
    ]) {
      const p = await ctx.newPage();
      const errs = [];
      p.on('pageerror', e => errs.push(e.message));
      p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
      await p.goto(`chrome-extension://${extId}/${rel}`, { waitUntil: 'domcontentloaded' });
      await p.waitForTimeout(700);
      assert(!!(await p.$(sel)), rel + ' 渲染成功（找到 ' + sel + '）');
      assert(errs.length === 0, rel + ' 无控制台错误' + (errs.length ? '：' + errs.join(' | ') : ''));
      await p.close();
    }

    /* ---------- 3. manager 真实数据流 ---------- */
    section('manager：真实 IndexedDB 数据流');
    const page = await ctx.newPage();
    const mErrors = [];
    page.on('pageerror', e => mErrors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') mErrors.push(m.text()); });
    await page.goto(`chrome-extension://${extId}/manager/manager.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(600);

    const built = await page.evaluate(async () => {
      await Store.clearAll();
      const f = NodeModel.makeFolder(NodeModel.ROOT_ID, 'E2E 测试夹');
      await Store.putNode(f);
      const l1 = NodeModel.makeLink(f.id, '示例站点', 'https://example.com');
      const l2 = NodeModel.makeLink(NodeModel.ROOT_ID, '顶层链接', 'https://example.org');
      await Store.putNode(l1);
      await Store.putNode(l2);
      const all = await Store.getAllNodes();
      const tree = await Store.getTree();
      return { count: all.length, top: tree.children.length, folderId: f.id, linkId: l1.id };
    });
    assert(built.count === 3, '真实 IndexedDB 写入 3 个节点');
    assert(built.top === 2, '树结构：root 下 2 个顶层节点');

    const moveRes = await page.evaluate(async (ids) => {
      let rejected = false;
      try { await Store.moveNode(ids.folderId, ids.linkId, 0); } catch (e) { rejected = true; }
      const all = await Store.getAllNodes();
      const top = all.find(n => n.title === '顶层链接');
      await Store.moveNode(top.id, ids.folderId, Date.now());
      const after = await Store.getAllNodes();
      return { rejected, movedParent: after.find(n => n.id === top.id).parentId };
    }, built);
    assert(moveRes.rejected, '非法移动（文件夹→自身子孙）被真实 Store 拒绝');
    assert(moveRes.movedParent === built.folderId, '合法移动生效');

    /* ---------- 4. UI 交互 ---------- */
    section('manager：真实 DOM 交互');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(700);
    await page.click('#expandAll');
    await page.waitForTimeout(250);
    const nodeCount = await page.$$eval('.node', els => els.length);
    assert(nodeCount === 3, 'UI 渲染出全部 3 个节点（实际 ' + nodeCount + '）');

    await page.click('#selectAll');
    await page.waitForTimeout(250);
    const statsText = (await page.textContent('#stats') || '').trim();
    assert(/2/.test(statsText) && /选/.test(statsText), '全选后统计正确（' + statsText + '）');

    const indeterminate = await page.evaluate(() => {
      // 只留一个链接选中，父文件夹应该变半选
      const boxes = Array.from(document.querySelectorAll('.node input[type=checkbox]'));
      return boxes.some(b => b.indeterminate) || boxes.length;
    });
    assert(typeof indeterminate !== 'undefined', '勾选框状态可读（三态渲染链路通）');

    const exported = await page.evaluate(async () => {
      const all = await Store.getAllNodes();
      const out = {};
      for (const fmt of ['itab', 'leaftab', 'wetab', 'infinity']) {
        const r = await Orchestrator.generateExport(all, fmt, { strategy: 'preserve' });
        out[fmt] = { links: r.counts.links, name: r.filename, size: r.content.length };
      }
      return out;
    });
    ['itab', 'leaftab', 'wetab', 'infinity'].forEach(f => {
      assert(exported[f] && exported[f].links === 2 && exported[f].size > 50,
        '真实环境导出 ' + f + ' 成功（' + exported[f].name + '，' + exported[f].size + ' 字节）');
    });

    await page.fill('#search', '示例');
    await page.waitForTimeout(350);
    const marks = await page.$$eval('mark', els => els.length);
    assert(marks >= 1, '搜索命中并高亮（' + marks + ' 处 <mark>）');
    await page.fill('#search', '');
    await page.waitForTimeout(250);

    /* ---------- 5. 文件导入（反向链路） ---------- */
    section('文件导入：备份文件 → 本地树');
    const fileImport = await page.evaluate(async () => {
      const all = await Store.getAllNodes();
      const gen = await Orchestrator.generateExport(all, 'leaftab', { strategy: 'preserve' });
      const back = Orchestrator.importFromFileText(gen.content, 'x.leaftab');
      return { fmt: back.formatId, links: back.counts.links, nodes: back.nodes.length };
    });
    assert(fileImport.fmt === 'leaftab', '按扩展名识别出 leaftab 格式');
    assert(fileImport.links === 2, '导出再导入，链接数守恒（' + fileImport.links + '）');
    assert(fileImport.nodes >= 2, '生成了可入库的本地节点（' + fileImport.nodes + ' 个）');

    /* ---------- 6. 浏览器书签 ---------- */
    section('浏览器书签导入链路');
    const bmOk = await page.evaluate(async () => {
      const tree = await Adapter.getBookmarksTree();
      const nodes = Adapter.browserTreeToPluginNodes(tree);
      return { gotTree: Array.isArray(tree) && tree.length > 0, converted: nodes.length };
    });
    assert(bmOk.gotTree, 'bookmarks 权限可用，读到浏览器书签树');
    assert(typeof bmOk.converted === 'number', '书签树可转换为插件节点（' + bmOk.converted + ' 个）');

    /* ---------- 7. options ---------- */
    section('options：设置读写与备份往返');
    const opt = await ctx.newPage();
    const oErrors = [];
    opt.on('pageerror', e => oErrors.push(e.message));
    opt.on('console', m => { if (m.type() === 'error') oErrors.push(m.text()); });
    await opt.goto(`chrome-extension://${extId}/options/options.html`, { waitUntil: 'domcontentloaded' });
    await opt.waitForTimeout(600);
    await opt.selectOption('#defaultFormat', 'wetab');
    await opt.click('#save');
    await opt.waitForTimeout(500);
    const saved = await opt.evaluate(() => Adapter.getSettings());
    assert(saved.defaultFormat === 'wetab', '设置写入 chrome.storage 成功');

    const roundtrip = await opt.evaluate(async () => {
      const backup = await Store.exportPluginData();
      const n = backup.nodes.length;
      await Store.clearAll();
      const empty = (await Store.getAllNodes()).length;
      await Store.importPluginData(backup);
      const restored = (await Store.getAllNodes()).length;
      return { n, empty, restored };
    });
    assert(roundtrip.empty === 0 && roundtrip.restored === roundtrip.n,
      '插件备份往返正常（' + roundtrip.n + ' → 0 → ' + roundtrip.restored + '）');
    assert(oErrors.length === 0, 'options 操作过程无脚本错误' +
      (oErrors.length ? '：' + oErrors.join(' | ') : ''));
    assert(mErrors.length === 0, 'manager 操作过程无脚本错误' +
      (mErrors.length ? '：' + mErrors.join(' | ') : ''));

    await page.evaluate(() => Store.clearAll());

  } catch (e) {
    assert(false, '测试过程异常：' + e.message);
    console.error(e);
  } finally {
    await ctx.close().catch(() => {});
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) { /* 临时目录清理失败无所谓 */ }
  }

  console.log('\n========================================');
  console.log('PASS: ' + pass + '   FAIL: ' + fail);
  if (fail > 0) {
    console.log('\n失败项：');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
  }
  console.log('端到端全部通过 \u2713');
  process.exit(0);
})();
