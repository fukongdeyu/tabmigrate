/**
 * 浏览器 API 适配层
 * ========================================
 *
 * 统一封装 chrome.* / browser.*，业务代码不要到处判断浏览器类型。
 * 首版只支持 Chromium（chrome.*）；Firefox 后续通过 browser.* 兼容。
 */

var browserAPI = (typeof browser !== 'undefined')
  ? browser
  : (typeof chrome !== 'undefined' ? chrome : null);

var NodeModel = (typeof window !== 'undefined' && window.NodeModel)
  ? window.NodeModel
  : (typeof require !== 'undefined' ? require('../models/node.js') : null);

function getBrowserAPI() { return browserAPI; }

/** 读取当前用户主动打开的页面标题与 URL（需要 activeTab 权限） */
async function getActiveTab() {
  if (!browserAPI || !browserAPI.tabs) throw new Error('tabs API 不可用');
  var tabs = await browserAPI.tabs.query({ active: true, currentWindow: true });
  var tab = tabs && tabs[0];
  if (!tab) return { title: '', url: '' };
  return { title: tab.title || '', url: tab.url || '' };
}

/** 读取浏览器原生书签树（完整） */
async function getBookmarksTree() {
  if (!browserAPI || !browserAPI.bookmarks) throw new Error('bookmarks API 不可用');
  return browserAPI.bookmarks.getTree();
}

/**
 * 把浏览器原生书签树转换为插件扁平节点数组（复制导入，保留层级）。
 * - 浏览器虚拟根的子节点（书签栏 / 其他书签等）作为可识别来源名称，成为插件顶层文件夹。
 * - 默认全量复制，不删除、不覆盖、不移动浏览器原书签。
 * - 不去重（相同 URL 在不同文件夹内允许并存），由 UI 层提示数量。
 */
function browserTreeToPluginNodes(tree) {
  var out = [];
  var roots = Array.isArray(tree) ? tree : [tree];
  roots.forEach(function (root) {
    (root.children || []).forEach(function (top) {
      convertNode(top, NodeModel.ROOT_ID, out, 0);
    });
  });
  return out;
}

function convertNode(bm, parentId, out, index) {
  if (!bm) return;
  if (bm.children && bm.children.length) {
    var folder = NodeModel.makeFolder(parentId, bm.title || '文件夹', {
      position: index * 1000,
      source: { type: 'browser-bookmark-import', browserId: bm.id }
    });
    out.push(folder);
    bm.children.forEach(function (c, i) { convertNode(c, folder.id, out, i); });
  } else {
    var link = NodeModel.makeLink(parentId, bm.title || (bm.url || ''), bm.url || '', {
      position: index * 1000,
      source: { type: 'browser-bookmark-import', browserId: bm.id }
    });
    out.push(link);
  }
}

/** 触发下载（优先用 downloads API，否则回落到 Blob 链接） */
async function downloadContent(content, filename) {
  var blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  if (browserAPI && browserAPI.downloads && browserAPI.downloads.download) {
    var url = URL.createObjectURL(blob);
    try {
      await browserAPI.downloads.download({ url: url, filename: filename, saveAs: true });
    } finally {
      setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    }
  } else if (typeof TabMigrate !== 'undefined' && TabMigrate.download) {
    TabMigrate.download(content, filename);
  } else {
    throw new Error('下载 API 不可用');
  }
}

function getSettings() {
  if (!browserAPI || !browserAPI.storage) return Promise.resolve({});
  return browserAPI.storage.local.get('settings').then(function (r) { return r.settings || {}; });
}

function setSettings(s) {
  if (!browserAPI || !browserAPI.storage) return Promise.resolve();
  return browserAPI.storage.local.set({ settings: s });
}

var Adapter = {
  getBrowserAPI: getBrowserAPI,
  getActiveTab: getActiveTab,
  getBookmarksTree: getBookmarksTree,
  browserTreeToPluginNodes: browserTreeToPluginNodes,
  downloadContent: downloadContent,
  getSettings: getSettings,
  setSettings: setSettings
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Adapter;
}
if (typeof window !== 'undefined') {
  window.Adapter = Adapter;
}
