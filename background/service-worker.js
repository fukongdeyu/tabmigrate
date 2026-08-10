/**
 * MV3 Service Worker（后台）
 * ========================================
 *
 * 职责：
 *  1. 安装/更新时初始化右键菜单与默认设置
 *  2. 处理右键菜单点击（收藏当前页面 / 收藏链接）
 *  3. 处理来自 popup / manager 的消息（统一收藏入口）
 *  4. 用 action badge 做轻量反馈（MV3 SW 里没有 alert，也没申请 notifications 权限）
 *
 * ⚠️ 关于 `self.window = self`：
 *  src/core/ 下的转换核心是从桌面版原样搬过来的**已验证版本**，
 *  它通过 `window.TabMigrate` / `window.TM` 暴露自身。为了不改动这份核心
 *  （改动 = 引入回归风险），这里在 importScripts 之前给 Service Worker
 *  全局作用域打一个 window 垫片，让所有模块在 SW / 页面 / Node 三种环境
 *  下走完全一致的加载路径。这是有意为之，不是遗留代码，请勿删除。
 */

self.window = self;

importScripts(
  '../src/core/tabmigrate.js',
  '../src/core/formats/itab.js',
  '../src/core/formats/leaftab.js',
  '../src/core/formats/wetab.js',
  '../src/core/formats/infinity.js',
  '../src/utils/id.js',
  '../src/models/node.js',
  '../src/browser-api/adapter.js',
  '../src/storage/store.js'
);

var MENU_SAVE_PAGE = 'tm-save-page';
var MENU_SAVE_LINK = 'tm-save-link';
var MENU_OPEN_MANAGER = 'tm-open-manager';
var DEFAULT_INBOX = '收件箱';

/* ---------------- 通用工具 ---------------- */

/** 短暂显示一个角标，作为「已收藏 / 失败」的轻量反馈 */
function flashBadge(text, color) {
  try {
    chrome.action.setBadgeBackgroundColor({ color: color || '#146c5b' });
    chrome.action.setBadgeText({ text: text });
    setTimeout(function () { chrome.action.setBadgeText({ text: '' }); }, 2200);
  } catch (e) { /* 角标失败不影响主流程 */ }
}

/** 找到（或创建）默认收件箱文件夹，返回其 id */
async function ensureInbox() {
  var all = await Store.getAllNodes();
  var inbox = all.find(function (n) {
    return n.kind === 'folder' && n.parentId === NodeModel.ROOT_ID && n.title === DEFAULT_INBOX;
  });
  if (inbox) return inbox.id;
  var folder = NodeModel.makeFolder(NodeModel.ROOT_ID, DEFAULT_INBOX, {
    source: { type: 'system' }
  });
  await Store.putNode(folder);
  return folder.id;
}

/**
 * 保存一条链接到本地书签库。
 * @param {{title:string,url:string,parentId?:string,allowDuplicate?:boolean}} input
 * @returns {Promise<{ok:boolean, node?:object, reason?:string}>}
 */
async function saveLink(input) {
  var url = (input && input.url || '').trim();
  var title = (input && input.title || '').trim();
  if (!IdUtils.isWebUrl(url)) {
    return { ok: false, reason: '只能收藏 http/https 页面（当前页面地址不支持）' };
  }
  var parentId = input.parentId;
  if (!parentId) parentId = await ensureInbox();

  if (!input.allowDuplicate) {
    var all = await Store.getAllNodes();
    var key = IdUtils.normalizeUrlForKey(url);
    var dup = all.find(function (n) {
      return n.kind === 'link' && n.parentId === parentId && IdUtils.normalizeUrlForKey(n.url) === key;
    });
    if (dup) return { ok: false, reason: '该文件夹里已经有这个网址了', node: dup, duplicate: true };
  }

  var node = NodeModel.makeLink(parentId, title || url, url, {
    source: { type: input.source || 'manual' }
  });
  await Store.putNode(node);
  return { ok: true, node: node };
}

function openManager(hash) {
  chrome.tabs.create({ url: chrome.runtime.getURL('manager/manager.html' + (hash || '')) });
}

/* ---------------- 右键菜单 ---------------- */

function buildMenus() {
  chrome.contextMenus.removeAll(function () {
    chrome.contextMenus.create({
      id: MENU_SAVE_PAGE,
      title: '收藏当前页面到 TabMigrate',
      contexts: ['page']
    });
    chrome.contextMenus.create({
      id: MENU_SAVE_LINK,
      title: '收藏此链接到 TabMigrate',
      contexts: ['link']
    });
    chrome.contextMenus.create({
      id: MENU_OPEN_MANAGER,
      title: '打开 TabMigrate 书签管理器',
      contexts: ['page', 'action']
    });
  });
}

chrome.runtime.onInstalled.addListener(function (details) {
  buildMenus();
  // 首次安装写入默认设置
  chrome.storage.local.get('settings', function (r) {
    if (!r || !r.settings) {
      chrome.storage.local.set({
        settings: {
          defaultStrategy: 'preserve',
          defaultFormat: 'leaftab',
          preserveOriginal: true,
          confirmBeforeDelete: true
        }
      });
    }
  });
  if (details && details.reason === 'install') {
    openManager('#welcome');
  }
});

// SW 被唤醒时菜单可能已丢失（浏览器重启场景），补建一次
chrome.runtime.onStartup && chrome.runtime.onStartup.addListener(buildMenus);

chrome.contextMenus.onClicked.addListener(function (info, tab) {
  if (info.menuItemId === MENU_OPEN_MANAGER) {
    openManager();
    return;
  }
  var payload = null;
  if (info.menuItemId === MENU_SAVE_PAGE) {
    payload = { title: (tab && tab.title) || '', url: (tab && tab.url) || info.pageUrl || '', source: 'context-menu' };
  } else if (info.menuItemId === MENU_SAVE_LINK) {
    payload = { title: info.linkText || info.selectionText || info.linkUrl || '', url: info.linkUrl || '', source: 'context-menu' };
  }
  if (!payload) return;

  saveLink(payload).then(function (res) {
    if (res.ok) flashBadge('✓', '#146c5b');
    else if (res.duplicate) flashBadge('=', '#b58900');
    else flashBadge('!', '#c0392b');
  }).catch(function () {
    flashBadge('!', '#c0392b');
  });
});

/* ---------------- 消息路由 ---------------- */

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || !msg.type) return false;

  if (msg.type === 'save-link') {
    // 两种写法都收：{type,payload:{...}} 和扁平的 {type,title,url,...}
    // （e2e 里踩过一次：扁平写法被静默丢弃，报错还是「地址不支持」，很难查）
    var payload = msg.payload || {
      title: msg.title, url: msg.url, parentId: msg.parentId,
      allowDuplicate: msg.allowDuplicate, source: msg.source
    };
    saveLink(payload)
      .then(function (res) { sendResponse(res); })
      .catch(function (e) { sendResponse({ ok: false, reason: e.message }); });
    return true; // 异步响应
  }

  if (msg.type === 'open-manager') {
    openManager(msg.hash);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'ping') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return false;
  }

  return false;
});
