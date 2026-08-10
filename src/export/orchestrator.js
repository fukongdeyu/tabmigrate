/**
 * 导出编排
 * ========================================
 *
 * 把插件本地书签库中选中的节点，转换为目标新标签页格式的备份文件。
 *
 * 流程：选中节点（扁平数组，已展开选择态）
 *   -> 按策略生成 NormalizedModel（顶层组织方式）
 *   -> 调转换核心 serialize
 *   -> 返回内容、文件名、统计与警告
 *
 * 不依赖 DOM，可在 Node 中单测（核心通过 window.TabMigrate 或 require 获取）。
 */

var NodeModel = (typeof window !== 'undefined' && window.NodeModel)
  ? window.NodeModel
  : (typeof require !== 'undefined' ? require('../models/node.js') : null);

function getCore() {
  if (typeof window !== 'undefined' && window.TabMigrate) return window.TabMigrate;
  if (typeof require !== 'undefined') { var m = require('../core/tabmigrate.js'); return m.TabMigrate || m; }
  throw new Error('无法获取 TabMigrate 核心');
}

/** 节点 -> Shortcut（递归） */
function nodeToShortcut(node) {
  if (node.kind === 'folder') {
    return {
      kind: 'folder',
      title: node.title || '文件夹',
      id: node.id,
      children: (node.children || []).map(nodeToShortcut)
    };
  }
  return {
    kind: 'link',
    title: node.title || (node.url || ''),
    url: node.url || '',
    id: node.id,
    icon: (node.source && node.source.browserId) || ''
  };
}

/** 统计 model 中 link / folder 数量 */
function countModel(model) {
  var links = 0, folders = 0;
  (model.scenarios || []).forEach(function (s) {
    (function walk(list) {
      (list || []).forEach(function (it) {
        if (it.kind === 'folder') { folders++; walk(it.children || []); }
        else { links++; }
      });
    })(s.shortcuts || []);
  });
  return { links: links, folders: folders };
}

/**
 * 把选中的扁平节点转换为 NormalizedModel。
 * @param {Array} selectedNodes 选中的节点（扁平，含 parentId）
 * @param {string} strategy 'preserve' | 'single-category' | 'flatten'
 * @param {object} options { categoryName }
 */
function localNodesToModel(selectedNodes, strategy, options) {
  options = options || {};
  var tree = NodeModel.buildTree(selectedNodes);
  var root = tree;
  var scenarios = [];
  var defaultName = options.categoryName || '从 TabMigrate 导入';
  var unnamed = '书签';

  if (strategy === 'single-category') {
    scenarios.push({
      id: '__single',
      name: defaultName,
      icon: 'folder',
      color: '#146c5b',
      shortcuts: root.children.map(nodeToShortcut)
    });
  } else if (strategy === 'flatten') {
    var links = [];
    (function walk(n) {
      (n.children || []).forEach(function (c) {
        if (c.kind === 'folder') walk(c);
        else links.push(nodeToShortcut(c));
      });
    })(root);
    scenarios.push({ id: '__flat', name: defaultName, shortcuts: links });
  } else {
    // 默认 preserve：按顶层节点拆分（顶层文件夹 = 一个顶层分组）
    var topLinks = [];
    root.children.forEach(function (top) {
      if (top.kind === 'folder') {
        scenarios.push({
          id: top.id,
          name: top.title || '文件夹',
          icon: 'folder',
          color: '#55C26A',
          shortcuts: [nodeToShortcut(top)]
        });
      } else {
        topLinks.push(nodeToShortcut(top));
      }
    });
    if (topLinks.length) {
      scenarios.push({
        id: '__uncategorized',
        name: unnamed,
        icon: 'bookmark',
        color: '#146c5b',
        shortcuts: topLinks
      });
    }
  }

  return { schemaVersion: 1, scenarios: scenarios, preserved: [], losses: [] };
}

/**
 * 生成导出文件内容。
 * @returns {Promise<{content, filename, counts, model, warnings}>}
 */
async function generateExport(selectedNodes, targetFormatId, opts) {
  opts = opts || {};
  if (!selectedNodes || selectedNodes.length === 0) {
    throw new Error('没有选中任何节点');
  }
  var core = getCore();
  var fmt = core.getFormat(targetFormatId);
  if (!fmt) throw new Error('未知目标格式: ' + targetFormatId);

  var model = localNodesToModel(selectedNodes, opts.strategy || 'preserve', opts);
  var warnings = [];

  if (opts.preserve) {
    try {
      var payload = core.createEmbeddedPayload(model, 'local', targetFormatId);
      if (payload) model.embeddedPayload = payload;
    } catch (e) {
      warnings.push('生成保留数据失败：' + e.message);
    }
  }

  // ⚠️ 别把「模型里有多少条」直接当成「文件里写进了多少条」报给用户。
  //    目标格式可能在序列化时丢弃条目，格式模块会把它们 push 进 model.losses。
  //    这里用「序列化前后快照」取差集 —— 只算 serialize 新增的那部分，
  //    绝不能直接用 model.losses.length，那里面可能混着**导入端**的旧损耗。
  var lossesBefore = Array.isArray(model.losses) ? model.losses.length : 0;
  var content = core.serialize(targetFormatId, model);
  var counts = countModel(model);
  var losses = (Array.isArray(model.losses) ? model.losses : []).slice(lossesBefore);

  counts.dropped = losses.length;
  counts.written = Math.max(0, counts.links - losses.length);

  // 二次校验：把刚生成的内容再解析回来数一遍。
  // 这才是「对方软件真正能读到多少条」的诚实答案 —— 序列化器自己说没丢，
  // 不代表解析器认得回来（Infinity 就出过这种不对称的事）。
  if (opts.verify !== false) {
    try {
      var back = core.parse(targetFormatId, content);
      var backCount = countModel(back).links;
      if (backCount !== counts.written) {
        var gap = counts.written - backCount;
        counts.written = backCount;
        counts.dropped = Math.max(0, counts.links - backCount);
        if (gap > 0) {
          warnings.push('回读校验：文件中有 ' + gap + ' 条链接无法被 ' +
            (fmt.name || targetFormatId) + ' 重新识别，实际可用 ' + backCount + ' 条');
        }
      }
    } catch (e) {
      warnings.push('回读校验未通过（不影响文件生成）：' + e.message);
    }
  }

  if (losses.length) {
    var sample = losses.slice(0, 3)
      .map(function (l) { return (l && l.title) || '(无标题)'; }).join('、');
    warnings.push(losses.length + ' 项未写入 ' + (fmt.name || targetFormatId) + '：' +
      sample + (losses.length > 3 ? ' 等' : '') +
      '｜原因：' + ((losses[0] && losses[0].reason) || '目标格式不支持'));
  }

  var ts = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  var filename = 'tabmigrate-' + targetFormatId + '-' + ts + (fmt.fileExt || '.json');

  return {
    content: content, filename: filename, counts: counts,
    model: model, warnings: warnings, losses: losses
  };
}

/* ==================== 反向：备份文件 -> 本地库 ==================== */

/** 文件后缀 -> 格式 id */
var EXT_TO_FORMAT = {
  '.itabdata': 'itab',
  '.leaftab': 'leaftab',
  '.data': 'wetab',
  '.infinity': 'infinity'
};

/**
 * 根据文件名后缀猜测源格式。
 * 返回 null 表示无法判断，调用方应让用户手动选择。
 */
function detectFormatByFilename(filename) {
  var name = String(filename || '').toLowerCase();
  var keys = Object.keys(EXT_TO_FORMAT);
  for (var i = 0; i < keys.length; i++) {
    if (name.endsWith(keys[i])) return EXT_TO_FORMAT[keys[i]];
  }
  return null;
}

/**
 * 根据文件内容特征猜测源格式（后缀不可靠时的兜底）。
 * 只做保守判断，拿不准就返回 null。
 *
 * ⚠️ 这里用的判别字段，必须和 src/core/formats/*.js 里 parse() 真正校验的字段一致，
 *    否则会出现「识别成 A，但 A 的解析器把它判为无效文件」的自相矛盾。
 *      itab     → 顶层 navConfig 数组
 *      leaftab  → engine.files（一堆 leaftab/v1/packs/*.pack.json）
 *      wetab    → data['store-icon'].icons
 *      infinity → data.site.sites
 *    （早期版本这里写的是 scenes / spaces / dials 这类臆想字段，
 *      单测因为先走文件名识别而没暴露，真实备份文件一跑就现原形了。）
 */
function detectFormatByContent(text) {
  var data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }

  if (data && typeof data === 'object') {
    if (Array.isArray(data.navConfig)) return 'itab';
    if (data.engine && data.engine.files && typeof data.engine.files === 'object') return 'leaftab';
    if (data.data && typeof data.data === 'object') {
      if (data.data['store-icon']) return 'wetab';
      if (data.data.site) return 'infinity';
    }
  }

  // 文本级兜底：应对整体被包裹 / 值被二次字符串化的变体
  if (/"navConfig"\s*:\s*\[/.test(text)) return 'itab';
  if (/"leaftab\/v1\/packs\//.test(text)) return 'leaftab';
  if (/"store-icon"\s*:/.test(text)) return 'wetab';
  if (/"site"\s*:[\s\S]{0,120}?"sites"\s*:/.test(text)) return 'infinity';

  return null;
}

/**
 * NormalizedModel -> 插件本地扁平节点数组（导出的逆过程）。
 * 每个 scenario 变成一个顶层文件夹，shortcuts 递归展开。
 * @param {object} model NormalizedModel
 * @param {string} parentId 挂载到哪个父节点（默认 root）
 * @returns {Array} 扁平节点数组
 */
function modelToLocalNodes(model, parentId) {
  var root = parentId || NodeModel.ROOT_ID;
  var out = [];

  function walk(items, pid) {
    (items || []).forEach(function (it, idx) {
      if (!it) return;
      if (it.kind === 'folder') {
        var f = NodeModel.makeFolder(pid, it.title || '文件夹', {
          position: idx * 1000,
          source: { type: 'file-import' }
        });
        out.push(f);
        walk(it.children || [], f.id);
      } else {
        var url = it.url || '';
        if (!url) return; // 没有 URL 的条目无法作为书签落地
        var l = NodeModel.makeLink(pid, it.title || url, url, {
          position: idx * 1000,
          source: { type: 'file-import' }
        });
        out.push(l);
      }
    });
  }

  (model.scenarios || []).forEach(function (s, si) {
    var folder = NodeModel.makeFolder(root, s.name || ('分组 ' + (si + 1)), {
      position: si * 1000,
      source: { type: 'file-import' }
    });
    out.push(folder);
    walk(s.shortcuts || [], folder.id);
  });

  return out;
}

/**
 * 解析备份文件文本并转成本地节点。
 * @param {string} text 文件内容
 * @param {string} filename 文件名（用于猜格式）
 * @param {string} forcedFormat 用户手动指定的格式 id（可选）
 * @returns {{nodes:Array, formatId:string, counts:object}}
 */
function importFromFileText(text, filename, forcedFormat) {
  var core = getCore();
  var formatId = forcedFormat || detectFormatByFilename(filename) || detectFormatByContent(text);
  if (!formatId) throw new Error('无法识别文件格式，请手动选择源格式');
  var model = core.parse(formatId, text);
  var nodes = modelToLocalNodes(model);
  return { nodes: nodes, formatId: formatId, counts: countModel(model), model: model };
}

var Orchestrator = {
  nodeToShortcut: nodeToShortcut,
  countModel: countModel,
  localNodesToModel: localNodesToModel,
  generateExport: generateExport,
  detectFormatByFilename: detectFormatByFilename,
  detectFormatByContent: detectFormatByContent,
  modelToLocalNodes: modelToLocalNodes,
  importFromFileText: importFromFileText
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Orchestrator;
}
if (typeof window !== 'undefined') {
  window.Orchestrator = Orchestrator;
}
