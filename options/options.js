/**
 * Options：偏好设置 + 数据管理 + 合规声明
 * ========================================
 *
 * 设置保存在 chrome.storage.local 的 settings 键下（跟随浏览器配置，不上云）。
 * 书签数据在 IndexedDB，两者独立：清空书签库不会重置偏好，反之亦然。
 */
(function () {
  'use strict';

  var DEFAULTS = {
    defaultFormat: 'leaftab',
    defaultStrategy: 'preserve',
    preserveOriginal: true,
    confirmBeforeDelete: true
  };

  function $(id) { return document.getElementById(id); }

  function api() {
    if (typeof browser !== 'undefined' && browser.runtime) return browser;
    if (typeof chrome !== 'undefined' && chrome.runtime) return chrome;
    return null;
  }

  function hint(elId, msg, isErr) {
    var el = $(elId);
    el.textContent = msg;
    el.className = 'hint-inline' + (isErr ? ' err' : '');
    if (msg) setTimeout(function () { if (el.textContent === msg) el.textContent = ''; }, 3500);
  }

  function applyToForm(s) {
    $('defaultFormat').value = s.defaultFormat || DEFAULTS.defaultFormat;
    $('defaultStrategy').value = s.defaultStrategy || DEFAULTS.defaultStrategy;
    $('preserveOriginal').checked = s.preserveOriginal !== false;
    $('confirmBeforeDelete').checked = s.confirmBeforeDelete !== false;
  }

  function readForm(base) {
    return Object.assign({}, base || {}, {
      defaultFormat: $('defaultFormat').value,
      defaultStrategy: $('defaultStrategy').value,
      preserveOriginal: $('preserveOriginal').checked,
      confirmBeforeDelete: $('confirmBeforeDelete').checked
    });
  }

  async function refreshStats() {
    try {
      var all = await Store.getAllNodes();
      var links = all.filter(function (n) { return n.kind === 'link'; }).length;
      var folders = all.length - links;
      var bytes = new Blob([JSON.stringify(all)]).size;
      $('dbStats').textContent =
        '当前本地库：' + folders + ' 个文件夹、' + links + ' 个链接，约 ' +
        (bytes / 1024).toFixed(1) + ' KB。';
    } catch (e) {
      $('dbStats').textContent = '读取本地库失败：' + e.message;
    }
  }

  async function save() {
    try {
      var cur = await Adapter.getSettings();
      await Adapter.setSettings(readForm(cur));
      hint('saveHint', '已保存 ✓');
    } catch (e) {
      hint('saveHint', '保存失败：' + e.message, true);
    }
  }

  async function reset() {
    try {
      var cur = await Adapter.getSettings();
      // 只重置偏好项，保留 lastFolderId 之类的运行时记忆
      var merged = Object.assign({}, cur, DEFAULTS);
      await Adapter.setSettings(merged);
      applyToForm(merged);
      hint('saveHint', '已恢复默认');
    } catch (e) {
      hint('saveHint', '重置失败：' + e.message, true);
    }
  }

  async function backup() {
    try {
      var data = await Store.exportPluginData();
      var ts = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      var name = 'tabmigrate-' + ts + '.tmbackup.json';
      await Adapter.downloadContent(JSON.stringify(data, null, 2), name);
      hint('dataHint', '备份已生成：' + name);
    } catch (e) {
      hint('dataHint', '备份失败：' + e.message, true);
    }
  }

  function restore() {
    $('restoreFile').click();
  }

  async function onRestoreFile(e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    var text;
    try {
      text = await f.text();
    } catch (err) {
      hint('dataHint', '读取失败：' + err.message, true);
      return;
    }
    var data;
    try { data = JSON.parse(text); }
    catch (err) { hint('dataHint', '不是合法的 JSON 文件', true); return; }

    if (!data || data.type !== 'tabmigrate-plugin-backup') {
      hint('dataHint', '这不是 TabMigrate 插件备份文件（如果是 iTab/LeafTab 等备份，请到管理器里用「导入备份文件」）', true);
      return;
    }
    if (!window.confirm('恢复会【清空并替换】当前本地库（' + (data.nodes || []).length + ' 个节点），确定继续？')) {
      e.target.value = '';
      return;
    }
    try {
      await Store.importPluginData(data);
      await refreshStats();
      hint('dataHint', '恢复完成');
    } catch (err) {
      hint('dataHint', '恢复失败：' + err.message, true);
    }
    e.target.value = '';
  }

  async function clearAll() {
    if (!window.confirm('这会删除 TabMigrate 本地库里的全部书签，且无法撤销。\n建议先「导出插件备份」。\n\n确定清空？')) return;
    if (!window.confirm('再确认一次：真的要清空吗？')) return;
    try {
      await Store.clearAll();
      await refreshStats();
      hint('dataHint', '本地库已清空');
    } catch (e) {
      hint('dataHint', '清空失败：' + e.message, true);
    }
  }

  async function init() {
    var a = api();
    if (a && a.runtime.getManifest) {
      $('version').textContent = 'v' + a.runtime.getManifest().version;
    }
    await Store.init();
    var s = {};
    try { s = await Adapter.getSettings(); } catch (e) { s = {}; }
    applyToForm(Object.assign({}, DEFAULTS, s));
    await refreshStats();

    $('save').addEventListener('click', save);
    $('reset').addEventListener('click', reset);
    $('backup').addEventListener('click', backup);
    $('restoreBtn').addEventListener('click', restore);
    $('restoreFile').addEventListener('change', onRestoreFile);
    $('clear').addEventListener('click', clearAll);
    $('openManager').addEventListener('click', function () {
      if (a && a.tabs) a.tabs.create({ url: a.runtime.getURL('manager/manager.html') });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
