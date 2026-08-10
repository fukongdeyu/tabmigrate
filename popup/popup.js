/**
 * Popup：收藏当前页面 + 各入口
 * ========================================
 *
 * 设计约束：
 *  - 不使用 window.prompt / confirm。Chromium 的扩展 popup 在弹出原生对话框时
 *    会失焦并直接关闭，用户输入会丢。所有交互一律用内联表单。
 *  - 所有数据操作直接走 Store（IndexedDB），不经过 Service Worker，
 *    避免 SW 冷启动带来的首次点击延迟。右键菜单场景才走 SW。
 */
(function () {
  'use strict';

  var DEFAULT_INBOX = '收件箱';
  var statusEl, titleEl, urlEl, folderSel;
  var allNodes = [];

  function el(id) { return document.getElementById(id); }

  function showStatus(msg, kind) {
    statusEl.textContent = msg;
    statusEl.className = 'status ' + (kind || '');
    statusEl.style.display = 'block';
  }

  function api() {
    if (typeof browser !== 'undefined' && browser.runtime) return browser;
    if (typeof chrome !== 'undefined' && chrome.runtime) return chrome;
    return null;
  }

  function openPage(path) {
    var a = api();
    if (a && a.tabs && a.tabs.create) {
      a.tabs.create({ url: a.runtime.getURL(path) });
    }
    window.close();
  }

  async function ensureInbox() {
    var inbox = allNodes.find(function (n) {
      return n.kind === 'folder' && n.title === DEFAULT_INBOX && n.parentId === NodeModel.ROOT_ID;
    });
    if (!inbox) {
      inbox = NodeModel.makeFolder(NodeModel.ROOT_ID, DEFAULT_INBOX, { source: { type: 'system' } });
      await Store.putNode(inbox);
      allNodes.push(inbox);
    }
    return inbox;
  }

  /** 收集所有文件夹，带层级深度，用于下拉缩进 */
  function listFolders(tree) {
    var out = [];
    (function walk(n, depth) {
      (n.children || []).forEach(function (c) {
        if (c.kind === 'folder') {
          out.push({ id: c.id, title: c.title, depth: depth });
          walk(c, depth + 1);
        }
      });
    })(tree, 0);
    return out;
  }

  function renderFolderOptions(folders, selectedId) {
    folderSel.innerHTML = '';
    var rootOpt = document.createElement('option');
    rootOpt.value = NodeModel.ROOT_ID;
    rootOpt.textContent = '（根目录）';
    folderSel.appendChild(rootOpt);
    folders.forEach(function (f) {
      var o = document.createElement('option');
      o.value = f.id;
      o.textContent = (f.depth ? '　'.repeat(f.depth) + '└ ' : '') + f.title;
      folderSel.appendChild(o);
    });
    if (selectedId) folderSel.value = selectedId;
  }

  async function refreshFolders(selectedId) {
    allNodes = await Store.getAllNodes();
    var tree = NodeModel.buildTree(allNodes);
    renderFolderOptions(listFolders(tree), selectedId);
  }

  /** 当前 URL 是否已经收藏过（全库范围提示，不阻止保存） */
  function findExisting(url) {
    var key = IdUtils.normalizeUrlForKey(url);
    if (!key) return null;
    return allNodes.find(function (n) {
      return n.kind === 'link' && IdUtils.normalizeUrlForKey(n.url) === key;
    }) || null;
  }

  async function init() {
    statusEl = el('status'); statusEl.style.display = 'none';
    titleEl = el('title'); urlEl = el('url'); folderSel = el('folder');

    await Store.init();
    allNodes = await Store.getAllNodes();

    try {
      var tab = await Adapter.getActiveTab();
      titleEl.value = tab.title || '';
      urlEl.value = tab.url || '';
    } catch (e) {
      showStatus('无法读取当前页：' + e.message, 'err');
    }

    var inbox = await ensureInbox();
    var settings = {};
    try { settings = await Adapter.getSettings(); } catch (e) { settings = {}; }
    var preferred = settings.lastFolderId && allNodes.some(function (n) { return n.id === settings.lastFolderId; })
      ? settings.lastFolderId
      : inbox.id;
    await refreshFolders(preferred);

    if (urlEl.value && !IdUtils.isWebUrl(urlEl.value)) {
      showStatus('当前页面不是 http(s) 网页，无法收藏', 'err');
      el('save').disabled = true;
    } else {
      var dup = findExisting(urlEl.value);
      if (dup) showStatus('提示：这个网址已经收藏过了（' + (dup.title || dup.url) + '）', 'warn');
    }

    el('save').addEventListener('click', save);
    el('newFolder').addEventListener('click', toggleNewFolder);
    el('newFolderOk').addEventListener('click', createFolder);
    el('newFolderCancel').addEventListener('click', function () { toggleNewFolder(false); });
    el('newFolderName').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') createFolder();
      if (e.key === 'Escape') toggleNewFolder(false);
    });
    el('openManager').addEventListener('click', function () { openPage('manager/manager.html'); });
    el('importBookmarks').addEventListener('click', function () { openPage('manager/manager.html#import'); });
    el('openOptions').addEventListener('click', function () { openPage('options/options.html'); });

    titleEl.focus();
    titleEl.select();
  }

  function toggleNewFolder(force) {
    var row = el('newFolderRow');
    var show = (force === undefined) ? row.hidden : force;
    row.hidden = !show;
    if (show) { el('newFolderName').value = ''; el('newFolderName').focus(); }
  }

  async function createFolder() {
    var name = el('newFolderName').value.trim();
    if (!name) { showStatus('请输入文件夹名称', 'err'); return; }
    try {
      // 在当前选中的文件夹下创建，符合「就地新建子文件夹」的直觉
      var parentId = folderSel.value || NodeModel.ROOT_ID;
      var f = NodeModel.makeFolder(parentId, name, { source: { type: 'manual' } });
      await Store.putNode(f);
      await refreshFolders(f.id);
      toggleNewFolder(false);
      showStatus('已新建文件夹「' + f.title + '」', 'ok');
    } catch (e) {
      showStatus('新建失败：' + e.message, 'err');
    }
  }

  async function save() {
    var title = titleEl.value.trim();
    var url = urlEl.value.trim();
    var folderId = folderSel.value || NodeModel.ROOT_ID;
    if (!title) { showStatus('请填写标题', 'err'); return; }
    if (!url) { showStatus('请填写链接', 'err'); return; }
    if (!IdUtils.isWebUrl(url)) { showStatus('链接需以 http(s):// 开头', 'err'); return; }
    try {
      var link = NodeModel.makeLink(folderId, title, url, { source: { type: 'manual' } });
      await Store.putNode(link);
      try {
        var s = await Adapter.getSettings();
        s.lastFolderId = folderId;
        await Adapter.setSettings(s);
      } catch (e) { /* 记住上次文件夹失败不影响收藏 */ }
      showStatus('已收藏 ✓', 'ok');
      setTimeout(function () { window.close(); }, 600);
    } catch (e) {
      showStatus('保存失败：' + e.message, 'err');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else { init(); }
})();
