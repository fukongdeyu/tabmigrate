/**
 * 展示页内置的在线转换器
 * ========================================
 *
 * 只依赖 src/core/（转换核心 + 四个格式模块），不引入扩展侧的
 * Store / Adapter / NodeModel，保证这个页面是纯静态、可直接托管在
 * GitHub Pages 上的单页应用。
 */
(function () {
  'use strict';

  var EXT_TO_FORMAT = {
    '.itabdata': 'itab',
    '.leaftab': 'leaftab',
    '.data': 'wetab',
    '.infinity': 'infinity'
  };

  var state = { text: '', filename: '', detected: null };

  function $(id) { return document.getElementById(id); }

  function say(kind, html) {
    $('out').innerHTML = '<span class="' + kind + '">' + html + '</span>';
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
    });
  }

  function detectByFilename(name) {
    var n = String(name || '').toLowerCase();
    var keys = Object.keys(EXT_TO_FORMAT);
    for (var i = 0; i < keys.length; i++) {
      if (n.endsWith(keys[i])) return EXT_TO_FORMAT[keys[i]];
    }
    return null;
  }

  function detectByContent(text) {
    var d;
    try { d = JSON.parse(text); } catch (e) { return null; }
    if (!d || typeof d !== 'object') return null;
    if (Array.isArray(d.scenes) || Array.isArray(d.sceneList)) return 'itab';
    if (Array.isArray(d.spaces) || d.leaftab || d.appVersion === 'leaftab') return 'leaftab';
    if (d.wetab || Array.isArray(d.workspaces)) return 'wetab';
    if (Array.isArray(d.dials) || d.infinity) return 'infinity';
    return null;
  }

  function fillFormatSelects() {
    var list = TabMigrate.listFormats();
    var src = $('src'), dst = $('dst');
    list.forEach(function (f) {
      var a = document.createElement('option');
      a.value = f.id; a.textContent = f.name + ' (' + f.fileExt + ')';
      src.appendChild(a);
      var b = document.createElement('option');
      b.value = f.id; b.textContent = f.name + ' (' + f.fileExt + ')';
      dst.appendChild(b);
    });
    if (list.length > 1) dst.value = list[1].id;
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(r.error || new Error('读取失败')); };
      r.readAsText(file, 'utf-8');
    });
  }

  async function onFile(file) {
    if (!file) return;
    try {
      state.text = await readFile(file);
      state.filename = file.name;
    } catch (e) {
      say('err', '读取文件失败：' + esc(e.message));
      return;
    }

    state.detected = detectByFilename(file.name) || detectByContent(state.text);
    $('drop').querySelector('.drop-main').textContent = file.name;

    if (state.detected) {
      var f = TabMigrate.getFormat(state.detected);
      $('src').value = state.detected;
      // 目标格式默认切到跟源不同的第一个
      if ($('dst').value === state.detected) {
        var other = TabMigrate.listFormats().find(function (x) { return x.id !== state.detected; });
        if (other) $('dst').value = other.id;
      }
      say('info', '已识别为 <b>' + esc(f ? f.name : state.detected) + '</b>。选好目标格式后点右边的按钮。');
    } else {
      say('info', '没能自动识别格式，请在左边手动选择「源格式」。');
    }
    $('go').disabled = false;
  }

  function convert() {
    var srcId = $('src').value || state.detected;
    var dstId = $('dst').value;
    if (!srcId) { say('err', '请先选择源格式。'); return; }
    if (!state.text) { say('err', '请先选择一个备份文件。'); return; }
    if (srcId === dstId) { say('err', '源格式和目标格式一样，不需要转换。'); return; }

    try {
      var res = TabMigrate.convertDetailed(srcId, dstId, state.text, { preserve: $('keep').checked });
      var fmt = TabMigrate.getFormat(dstId);
      var ts = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      var name = 'tabmigrate-' + dstId + '-' + ts + (fmt.fileExt || '.json');
      TabMigrate.download(res.content, name);

      var c = res.counts;
      var msg = '转换完成 ✓ 已生成 <b>' + esc(name) + '</b><br>' +
        '包含 ' + c.scenarios + ' 个分组、' + c.folders + ' 个文件夹、' + c.links + ' 个链接。';
      if (c.losses) msg += '<br>有 ' + c.losses + ' 项目标格式无法表达，已跳过。';
      if (c.preserved && $('keep').checked) msg += '<br>已附带 ' + c.preserved + ' 项专有数据，回转时可还原。';
      say('ok', msg);
    } catch (e) {
      say('err', '转换失败：' + esc(e.message) + '<br><span class="small">如果这是合法的备份文件，欢迎到 GitHub 提 issue。</span>');
    }
  }

  function init() {
    if (typeof TabMigrate === 'undefined') {
      say('err', '转换核心没能加载，请检查 src/core/ 下的文件是否完整。');
      return;
    }
    fillFormatSelects();

    var drop = $('drop');
    drop.addEventListener('click', function () { $('file').click(); });
    $('file').addEventListener('change', function (e) { onFile(e.target.files[0]); });
    ['dragover', 'dragenter'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function () { drop.classList.remove('over'); });
    });
    drop.addEventListener('drop', function (e) {
      e.preventDefault();
      var f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) onFile(f);
    });
    $('go').addEventListener('click', convert);
    $('src').addEventListener('change', function () {
      if (state.text) $('go').disabled = false;
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
