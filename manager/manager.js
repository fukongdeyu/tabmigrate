/**
 * Manager：书签树管理 + 选择 + 拖拽 + 搜索 + 导入 + 导出
 * ========================================
 *
 * 状态说明：
 *   allNodes    扁平节点数组（IndexedDB 的镜像，每次写操作后 reload）
 *   tree        由 allNodes 重建的嵌套树
 *   selectedIds 勾选集合。文件夹勾选 = 自身 + 全部子孙都进集合，
 *               这样三态（全选/半选/未选）可以从集合直接推导，不用额外存中间态。
 *   expanded    展开的文件夹 id 集合
 *
 * 导出时用 collectExportNodes()：选中项 + 其祖先链，
 * 保证 buildTree 能重建出完整层级（否则子节点会因为找不到父节点被挂到 root）。
 */
(function () {
  'use strict';

  var allNodes = [];
  var tree = null;
  var selectedIds = new Set();
  var expanded = new Set();
  var searchKw = '';
  var pendingImport = null;   // 浏览器书签导入的待确认节点
  var pendingFile = null;     // 备份文件导入的待确认结果
  var dragId = null;
  var settings = {};

  function $(id) { return document.getElementById(id); }

  function status(msg, kind) {
    var s = $('status');
    s.textContent = msg;
    s.className = 'statusbar ' + (kind || '');
  }

  /* ==================== 数据 ==================== */

  async function reload() {
    allNodes = await Store.getAllNodes();
    tree = NodeModel.buildTree(allNodes);
    // 清理已被删除节点残留的选中态
    var ids = new Set(allNodes.map(function (n) { return n.id; }));
    Array.from(selectedIds).forEach(function (id) { if (!ids.has(id)) selectedIds.delete(id); });
    renderTree();
    renderStats();
  }

  function descendants(folderId) {
    var res = [];
    allNodes.filter(function (n) { return n.parentId === folderId; }).forEach(function (c) {
      res.push(c.id);
      if (c.kind === 'folder') res = res.concat(descendants(c.id));
    });
    return res;
  }

  function folderState(folderId) {
    var desc = descendants(folderId);
    var allSel = selectedIds.has(folderId) && desc.every(function (id) { return selectedIds.has(id); });
    if (allSel) return 'checked';
    var someSel = selectedIds.has(folderId) || desc.some(function (id) { return selectedIds.has(id); });
    return someSel ? 'indeterminate' : 'unchecked';
  }

  function toggleSelect(node) {
    if (node.kind === 'folder') {
      var desc = descendants(node.id);
      var allSel = selectedIds.has(node.id) && desc.every(function (id) { return selectedIds.has(id); });
      if (allSel) {
        selectedIds.delete(node.id);
        desc.forEach(function (id) { selectedIds.delete(id); });
      } else {
        selectedIds.add(node.id);
        desc.forEach(function (id) { selectedIds.add(id); });
      }
    } else {
      if (selectedIds.has(node.id)) selectedIds.delete(node.id);
      else selectedIds.add(node.id);
    }
    renderTree();
    renderStats();
  }

  /** 选中项 + 祖先链，保证导出时层级完整 */
  function collectExportNodes() {
    var byId = {};
    allNodes.forEach(function (n) { byId[n.id] = n; });
    var result = new Set();
    selectedIds.forEach(function (id) {
      var cur = byId[id];
      while (cur) { result.add(cur.id); cur = byId[cur.parentId]; }
    });
    return allNodes.filter(function (n) { return result.has(n.id); });
  }

  function renderStats() {
    var links = allNodes.filter(function (n) { return n.kind === 'link'; }).length;
    var folders = allNodes.length - links;
    var selLinks = allNodes.filter(function (n) {
      return n.kind === 'link' && selectedIds.has(n.id);
    }).length;
    $('stats').textContent = '共 ' + folders + ' 个文件夹 / ' + links + ' 个链接　已选 ' + selLinks + ' 个链接';
  }

  /* ==================== 渲染 ==================== */

  function matches(node, kw) {
    return (node.title || '').toLowerCase().indexOf(kw) >= 0 ||
      (node.url || '').toLowerCase().indexOf(kw) >= 0;
  }

  /**
   * 搜索过滤：命中的节点保留；文件夹只要有子孙命中就保留（并只保留命中分支）。
   * 文件夹自身命中时保留其完整子树，方便直接整体操作。
   */
  function filterTree(node, kw) {
    if (node.kind === 'root') {
      var children = (node.children || []).map(function (c) { return filterTree(c, kw); }).filter(Boolean);
      return Object.assign({}, node, { children: children });
    }
    var selfMatch = matches(node, kw);
    var kids = (node.children || []).map(function (c) { return filterTree(c, kw); }).filter(Boolean);
    if (selfMatch) return Object.assign({}, node, { children: node.children || [] });
    if (kids.length) return Object.assign({}, node, { children: kids });
    return null;
  }

  function currentTree() {
    return searchKw ? filterTree(tree, searchKw) : tree;
  }

  function opBtn(label, title, fn) {
    var b = document.createElement('button');
    b.className = 'op';
    b.textContent = label;
    b.title = title;
    b.onclick = function (e) { e.stopPropagation(); fn(); };
    return b;
  }

  /** 把命中的关键词包成 <mark>，其余部分按纯文本插入（避免 innerHTML 注入） */
  function highlightInto(container, text, kw) {
    if (!kw) { container.appendChild(document.createTextNode(text)); return; }
    var lower = text.toLowerCase();
    var i = 0;
    while (true) {
      var hit = lower.indexOf(kw, i);
      if (hit < 0) { container.appendChild(document.createTextNode(text.slice(i))); break; }
      if (hit > i) container.appendChild(document.createTextNode(text.slice(i, hit)));
      var m = document.createElement('mark');
      m.textContent = text.slice(hit, hit + kw.length);
      container.appendChild(m);
      i = hit + kw.length;
    }
  }

  function renderNode(node) {
    var li = document.createElement('li');

    var row = document.createElement('div');
    row.className = 'node';
    row.draggable = true;

    // 展开箭头
    var caret = document.createElement('span');
    caret.className = 'caret';
    if (node.kind === 'folder' && (node.children || []).length) {
      caret.textContent = expanded.has(node.id) ? '▾' : '▸';
      caret.classList.add('clickable');
      caret.onclick = function (e) {
        e.stopPropagation();
        if (expanded.has(node.id)) expanded.delete(node.id); else expanded.add(node.id);
        renderTree();
      };
    }
    row.appendChild(caret);

    // 三态复选框
    var cb = document.createElement('input');
    cb.type = 'checkbox';
    var st = node.kind === 'folder'
      ? folderState(node.id)
      : (selectedIds.has(node.id) ? 'checked' : 'unchecked');
    cb.checked = st === 'checked';
    cb.indeterminate = st === 'indeterminate';
    cb.onclick = function (e) { e.stopPropagation(); toggleSelect(node); };
    row.appendChild(cb);

    var ic = document.createElement('span');
    ic.className = 'icon';
    ic.textContent = node.kind === 'folder' ? '📁' : '🔗';
    row.appendChild(ic);

    var t = document.createElement('span');
    t.className = 'title';
    var label = node.title || (node.url || '');
    if (node.kind === 'link') {
      var a = document.createElement('a');
      a.href = node.url;
      a.target = '_blank';
      a.rel = 'noreferrer';
      a.title = node.url;
      highlightInto(a, label, searchKw);
      a.onclick = function (e) { e.stopPropagation(); };
      t.appendChild(a);
    } else {
      highlightInto(t, label, searchKw);
      var cnt = document.createElement('span');
      cnt.className = 'count';
      cnt.textContent = '(' + descendants(node.id).length + ')';
      t.appendChild(cnt);
    }
    row.appendChild(t);

    var ops = document.createElement('span');
    ops.className = 'ops';
    if (node.kind === 'folder') {
      ops.appendChild(opBtn('＋', '在此文件夹下新建子文件夹', function () { newFolder(node.id); }));
    }
    ops.appendChild(opBtn('改名', '重命名', function () { renameNode(node); }));
    ops.appendChild(opBtn('删', '删除', function () { deleteNode(node); }));
    row.appendChild(ops);

    // 拖拽
    row.addEventListener('dragstart', function (e) {
      dragId = node.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', node.id);
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', function () {
      dragId = null;
      row.classList.remove('dragging');
    });
    row.addEventListener('dragover', function (e) {
      if (!dragId || dragId === node.id) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      row.classList.add('dragover');
    });
    row.addEventListener('dragleave', function () { row.classList.remove('dragover'); });
    row.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      row.classList.remove('dragover');
      handleDrop(node);
    });

    li.appendChild(row);

    if (node.kind === 'folder' && expanded.has(node.id) && (node.children || []).length) {
      var ul = document.createElement('ul');
      (node.children || []).forEach(function (c) { ul.appendChild(renderNode(c)); });
      li.appendChild(ul);
    }
    return li;
  }

  function renderTree() {
    var treeEl = $('tree');
    treeEl.innerHTML = '';
    var root = currentTree();
    var ul = document.createElement('ul');
    (root.children || []).forEach(function (c) { ul.appendChild(renderNode(c)); });
    treeEl.appendChild(ul);
    $('empty').classList.toggle('hidden', allNodes.length > 0);
  }

  /** 展开所有含命中项的祖先，否则搜索结果会藏在折叠的文件夹里 */
  function expandMatches(kw) {
    if (!kw) return;
    var byId = {};
    allNodes.forEach(function (n) { byId[n.id] = n; });
    allNodes.forEach(function (n) {
      if (!matches(n, kw)) return;
      var cur = byId[n.parentId];
      while (cur) { expanded.add(cur.id); cur = byId[cur.parentId]; }
    });
  }

  /* ==================== 增删改移 ==================== */

  async function moveNode(id, newParentId) {
    try {
      await Store.moveNode(id, newParentId, Date.now());
      if (newParentId !== NodeModel.ROOT_ID) expanded.add(newParentId);
      await reload();
      status('已移动');
    } catch (e) {
      status('移动失败：' + e.message, 'err');
    }
  }

  function handleDrop(node) {
    if (!dragId || dragId === node.id) return;
    // 拖到文件夹上 = 放进去；拖到链接上 = 放到它所在的同级
    var newParentId = node.kind === 'folder' ? node.id : node.parentId;
    moveNode(dragId, newParentId);
  }

  async function newFolder(parentId) {
    var name = window.prompt('文件夹名称：', '新文件夹');
    if (!name || !name.trim()) return;
    try {
      var pid = parentId || NodeModel.ROOT_ID;
      var f = NodeModel.makeFolder(pid, name.trim(), { source: { type: 'manual' } });
      await Store.putNode(f);
      if (pid !== NodeModel.ROOT_ID) expanded.add(pid);
      await reload();
      status('已新建文件夹「' + f.title + '」');
    } catch (e) { status('新建失败：' + e.message, 'err'); }
  }

  async function renameNode(node) {
    var name = window.prompt('重命名：', node.title || '');
    if (name === null) return;
    if (!name.trim()) { status('名称不能为空', 'err'); return; }
    try {
      var raw = allNodes.find(function (n) { return n.id === node.id; });
      if (!raw) return;
      raw.title = name.trim();
      await Store.putNode(raw);
      await reload();
      status('已重命名');
    } catch (e) { status('重命名失败：' + e.message, 'err'); }
  }

  async function deleteNode(node) {
    var extra = node.kind === 'folder'
      ? '及其全部 ' + descendants(node.id).length + ' 个子项？'
      : '？';
    if (settings.confirmBeforeDelete !== false) {
      if (!window.confirm('确定删除「' + (node.title || '') + '」' + extra)) return;
    }
    try {
      var n = await Store.deleteNode(node.id);
      selectedIds.delete(node.id);
      await reload();
      status('已删除 ' + n + ' 项');
    } catch (e) { status('删除失败：' + e.message, 'err'); }
  }

  /* ==================== 导入：浏览器书签 ==================== */

  async function startImport() {
    var raw;
    try { raw = await Adapter.getBookmarksTree(); }
    catch (e) { status('读取浏览器书签失败：' + e.message, 'err'); return; }
    pendingImport = Adapter.browserTreeToPluginNodes(raw);
    var c = NodeModel.countTree(NodeModel.buildTree(pendingImport));
    $('importSummary').textContent =
      '检测到 ' + c.folders + ' 个文件夹、' + c.links + ' 个链接。';
    showPanel('importPanel');
  }

  async function doImport() {
    if (!pendingImport || !pendingImport.length) { hidePanel('importPanel'); return; }
    try {
      var nodes = pendingImport;
      var skipped = 0;
      if ($('skipDupes').checked) {
        var exist = new Set(allNodes
          .filter(function (n) { return n.kind === 'link'; })
          .map(function (n) { return IdUtils.normalizeUrlForKey(n.url); }));
        var dropped = new Set();
        nodes = nodes.filter(function (n) {
          if (n.kind !== 'link') return true;
          var k = IdUtils.normalizeUrlForKey(n.url);
          if (exist.has(k)) { dropped.add(n.id); skipped++; return false; }
          return true;
        });
        // 去重后可能出现空文件夹，保留（用户可自行删），但要保证父链完整
        void dropped;
      }
      await Store.putNodes(nodes);
      pendingImport = null;
      hidePanel('importPanel');
      await reload();
      status('导入完成，新增 ' + nodes.length + ' 项' + (skipped ? '，跳过重复 ' + skipped + ' 项' : ''));
    } catch (e) { status('导入失败：' + e.message, 'err'); }
  }

  /* ==================== 导入：备份文件 ==================== */

  function openFilePanel() {
    pendingFile = null;
    $('filePreview').textContent = '';
    $('doFileImport').disabled = true;
    $('dropZone').textContent = '把备份文件拖到这里，或点击选择文件';
    showPanel('filePanel');
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(r.error || new Error('读取文件失败')); };
      r.readAsText(file, 'utf-8');
    });
  }

  async function handleFile(file) {
    if (!file) return;
    $('dropZone').textContent = file.name;
    var text;
    try { text = await readFile(file); }
    catch (e) { status('读取失败：' + e.message, 'err'); return; }

    // 先看是不是 TabMigrate 自己的插件备份
    try {
      var maybe = JSON.parse(text);
      if (maybe && maybe.type === 'tabmigrate-plugin-backup') {
        pendingFile = { kind: 'plugin-backup', data: maybe };
        $('filePreview').textContent =
          '识别为 TabMigrate 插件备份，含 ' + (maybe.nodes || []).length +
          ' 个节点。导入将【完全替换】当前本地库。';
        $('doFileImport').disabled = false;
        return;
      }
    } catch (e) { /* 不是 JSON 或不是插件备份，继续按新标签页格式处理 */ }

    try {
      var forced = $('srcFormat').value || null;
      var res = Orchestrator.importFromFileText(text, file.name, forced);
      pendingFile = { kind: 'model', nodes: res.nodes, formatId: res.formatId };
      var fmt = TabMigrate.getFormat(res.formatId);
      $('filePreview').textContent =
        '识别为 ' + (fmt ? fmt.name : res.formatId) + '，将追加 ' +
        res.counts.folders + ' 个文件夹、' + res.counts.links + ' 个链接到本地库。';
      $('doFileImport').disabled = false;
    } catch (e) {
      pendingFile = null;
      $('doFileImport').disabled = true;
      $('filePreview').textContent = '解析失败：' + e.message;
    }
  }

  async function doFileImport() {
    if (!pendingFile) return;
    try {
      if (pendingFile.kind === 'plugin-backup') {
        if (!window.confirm('这会清空当前本地库并用备份内容替换，确定继续？')) return;
        await Store.importPluginData(pendingFile.data);
        status('插件备份已恢复');
      } else {
        await Store.putNodes(pendingFile.nodes);
        status('已从备份文件导入 ' + pendingFile.nodes.length + ' 项');
      }
      pendingFile = null;
      hidePanel('filePanel');
      await reload();
    } catch (e) { status('导入失败：' + e.message, 'err'); }
  }

  /* ==================== 导出 ==================== */

  function openExport() {
    if (selectedIds.size === 0) { status('请先勾选要导出的节点', 'err'); return; }
    var nodes = collectExportNodes();
    var c = NodeModel.countTree(NodeModel.buildTree(nodes));
    $('exportSummary').textContent = '将导出 ' + c.folders + ' 个文件夹、' + c.links + ' 个链接。';
    $('targetFormat').value = settings.defaultFormat || 'leaftab';
    $('strategy').value = settings.defaultStrategy || 'preserve';
    $('preserve').checked = settings.preserveOriginal !== false;
    syncCategoryRow();
    showPanel('exportPanel');
  }

  function syncCategoryRow() {
    var s = $('strategy').value;
    $('categoryNameRow').classList.toggle('hidden', s === 'preserve');
  }

  async function doExport() {
    var nodes = collectExportNodes();
    var target = $('targetFormat').value;
    var strategy = $('strategy').value;
    try {
      var res = await Orchestrator.generateExport(nodes, target, {
        strategy: strategy,
        preserve: $('preserve').checked,
        categoryName: $('categoryName').value.trim() || '从 TabMigrate 导入'
      });
      await Adapter.downloadContent(res.content, res.filename);
      hidePanel('exportPanel');
      // 报「回读校验后真正可用的条数」，不是「选中的条数」——
      // 目标格式丢弃条目时两者会不一致，报大数字等于骗用户
      var c = res.counts;
      if (c.dropped > 0) {
        status('已导出 ' + c.written + '/' + c.links + ' 链接 / ' + c.folders +
          ' 文件夹 → ' + res.filename +
          '｜⚠ ' + c.dropped + ' 项未能写入：' + res.warnings.join('；'), 'warn');
      } else {
        status('已导出 ' + c.written + ' 链接 / ' + c.folders + ' 文件夹 → ' + res.filename);
      }
    } catch (e) { status('导出失败：' + e.message, 'err'); }
  }

  /* ==================== 面板与杂项 ==================== */

  function showPanel(id) { $(id).classList.remove('hidden'); }
  function hidePanel(id) { $(id).classList.add('hidden'); }

  function openOptions() {
    var a = (typeof browser !== 'undefined' && browser.runtime) ? browser
      : (typeof chrome !== 'undefined' && chrome.runtime) ? chrome : null;
    if (a && a.runtime.openOptionsPage) a.runtime.openOptionsPage();
  }

  function setAllSelection(on) {
    selectedIds.clear();
    if (on) allNodes.forEach(function (n) { selectedIds.add(n.id); });
    renderTree();
    renderStats();
  }

  function setAllExpanded(on) {
    expanded.clear();
    if (on) allNodes.forEach(function (n) { if (n.kind === 'folder') expanded.add(n.id); });
    renderTree();
  }

  /* ==================== 初始化 ==================== */

  async function init() {
    await Store.init();
    try { settings = await Adapter.getSettings(); } catch (e) { settings = {}; }
    await reload();

    $('search').addEventListener('input', function (e) {
      searchKw = e.target.value.trim().toLowerCase();
      expandMatches(searchKw);
      renderTree();
    });
    $('newFolder').addEventListener('click', function () { newFolder(NodeModel.ROOT_ID); });
    $('importBtn').addEventListener('click', startImport);
    $('importFileBtn').addEventListener('click', openFilePanel);
    $('exportBtn').addEventListener('click', openExport);
    $('openOptions').addEventListener('click', openOptions);

    $('selectAll').addEventListener('click', function () { setAllSelection(true); });
    $('selectNone').addEventListener('click', function () { setAllSelection(false); });
    $('expandAll').addEventListener('click', function () { setAllExpanded(true); });
    $('collapseAll').addEventListener('click', function () { setAllExpanded(false); });

    $('doExport').addEventListener('click', doExport);
    $('closePanel').addEventListener('click', function () { hidePanel('exportPanel'); });
    $('strategy').addEventListener('change', syncCategoryRow);

    $('doImport').addEventListener('click', doImport);
    $('closeImport').addEventListener('click', function () { hidePanel('importPanel'); });

    $('doFileImport').addEventListener('click', doFileImport);
    $('closeFile').addEventListener('click', function () { hidePanel('filePanel'); });
    $('dropZone').addEventListener('click', function () { $('fileInput').click(); });
    $('fileInput').addEventListener('change', function (e) { handleFile(e.target.files[0]); });
    $('srcFormat').addEventListener('change', function () {
      if ($('fileInput').files && $('fileInput').files[0]) handleFile($('fileInput').files[0]);
    });
    ['dragover', 'dragenter'].forEach(function (ev) {
      $('dropZone').addEventListener(ev, function (e) {
        e.preventDefault(); $('dropZone').classList.add('over');
      });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      $('dropZone').addEventListener(ev, function () { $('dropZone').classList.remove('over'); });
    });
    $('dropZone').addEventListener('drop', function (e) {
      e.preventDefault();
      var f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });

    // 拖到空白区域 = 移动到根目录
    var rd = $('rootDrop');
    rd.addEventListener('dragover', function (e) {
      if (!dragId) return;
      e.preventDefault(); rd.classList.add('over');
    });
    rd.addEventListener('dragleave', function () { rd.classList.remove('over'); });
    rd.addEventListener('drop', function (e) {
      e.preventDefault(); rd.classList.remove('over');
      if (dragId) moveNode(dragId, NodeModel.ROOT_ID);
    });

    // 关掉面板：点遮罩或按 Esc
    ['exportPanel', 'importPanel', 'filePanel'].forEach(function (id) {
      $(id).addEventListener('click', function (e) { if (e.target.id === id) hidePanel(id); });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') ['exportPanel', 'importPanel', 'filePanel'].forEach(hidePanel);
      if (e.key === '/' && document.activeElement !== $('search')) {
        e.preventDefault(); $('search').focus();
      }
    });

    if (location.hash === '#import') { history.replaceState(null, '', location.pathname); startImport(); }
    if (location.hash === '#welcome') {
      history.replaceState(null, '', location.pathname);
      status('欢迎使用 TabMigrate。第一步建议点「导入浏览器书签」把现有书签拉进来。');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
