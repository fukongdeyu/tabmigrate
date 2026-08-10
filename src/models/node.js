/**
 * 节点数据模型（插件内部书签库）
 * ========================================
 *
 * 每个节点是一个扁平记录，通过 parentId 形成树：
 * {
 *   id:        "node-uuid",                 // 插件内部稳定 ID（不复用浏览器书签 ID）
 *   kind:      "folder" | "link",
 *   parentId:  "root" | "folder-uuid",
 *   title:     "GitHub",
 *   url:       "https://github.com/",       // link 有，folder 为 ""
 *   position:  1000,                        // 同级排序值
 *   source:    { type, browserId },         // 来源（手动/浏览器导入/转换文件）
 *   createdAt: ISO-8601,
 *   updatedAt: ISO-8601
 * }
 *
 * 本文件只定义数据与纯函数，不触碰 IndexedDB 或浏览器 API，便于 Node 单测。
 */

var ROOT_ID = 'root';
var SCHEMA_VERSION = 1;

var IdUtils = (typeof window !== 'undefined' && window.IdUtils)
  ? window.IdUtils
  : (typeof require !== 'undefined' ? require('../utils/id.js') : { genId: function(){return 'n_'+Math.random().toString(36).slice(2);}, nowISO: function(){return new Date().toISOString();} });

function makeLink(parentId, title, url, extra) {
  var now = IdUtils.nowISO();
  return Object.assign({
    id: IdUtils.genId('link'),
    kind: 'link',
    parentId: parentId || ROOT_ID,
    title: (title || '').toString().trim(),
    url: (url || '').toString().trim(),
    position: Date.now(),
    source: { type: 'manual' },
    createdAt: now,
    updatedAt: now
  }, extra || {});
}

function makeFolder(parentId, title, extra) {
  var now = IdUtils.nowISO();
  return Object.assign({
    id: IdUtils.genId('folder'),
    kind: 'folder',
    parentId: parentId || ROOT_ID,
    title: (title || '').toString().trim(),
    url: '',
    position: Date.now(),
    source: { type: 'manual' },
    createdAt: now,
    updatedAt: now
  }, extra || {});
}

function touch(node) {
  node.updatedAt = IdUtils.nowISO();
  return node;
}

/**
 * 从扁平节点数组重建嵌套树。
 * 返回 { id:'root', kind:'root', title:'root', children:[...] }
 * 缺失父节点的节点会被挂到 root，避免孤儿。
 */
function buildTree(flatNodes) {
  var byId = {};
  var root = { id: ROOT_ID, kind: 'root', title: 'root', children: [] };
  byId[ROOT_ID] = root;
  (flatNodes || []).forEach(function (n) {
    byId[n.id] = Object.assign({}, n, { children: [] });
  });
  (flatNodes || []).forEach(function (n) {
    var parent = byId[n.parentId] || root;
    parent.children.push(byId[n.id]);
  });
  // 同级按 position 排序
  sortChildren(root);
  return root;
}

function sortChildren(node) {
  node.children.sort(function (a, b) {
    return (a.position || 0) - (b.position || 0);
  });
  node.children.forEach(sortChildren);
}

/**
 * 判断 ancestorId 是否是 nodeId 的祖先（含自身）。
 * 用于防止把文件夹拖入自身或子孙。
 */
function isAncestor(flatNodes, ancestorId, nodeId) {
  if (ancestorId === nodeId) return true;
  var byId = {};
  (flatNodes || []).forEach(function (n) { byId[n.id] = n; });
  var cur = byId[nodeId];
  var guard = 0;
  while (cur && cur.parentId && guard < 10000) {
    if (cur.parentId === ancestorId) return true;
    cur = byId[cur.parentId];
    guard++;
  }
  return false;
}

/** 移动是否合法（不形成环） */
function canMove(flatNodes, nodeId, newParentId) {
  if (nodeId === ROOT_ID) return false;
  if (nodeId === newParentId) return false;
  if (isAncestor(flatNodes, nodeId, newParentId)) return false;
  return true;
}

/** 统计树中 link / folder 数量 */
function countTree(tree) {
  var links = 0, folders = 0;
  (function walk(node) {
    (node.children || []).forEach(function (c) {
      if (c.kind === 'folder') { folders++; walk(c); }
      else { links++; }
    });
  })(tree);
  return { links: links, folders: folders };
}

/** 从树中提取只有 id 的集合（用于选择态判断） */
function collectIds(tree, acc) {
  acc = acc || [];
  (tree.children || []).forEach(function (c) {
    acc.push(c.id);
    if (c.kind === 'folder') collectIds(c, acc);
  });
  return acc;
}

var NodeModel = {
  ROOT_ID: ROOT_ID,
  SCHEMA_VERSION: SCHEMA_VERSION,
  makeLink: makeLink,
  makeFolder: makeFolder,
  touch: touch,
  buildTree: buildTree,
  isAncestor: isAncestor,
  canMove: canMove,
  countTree: countTree,
  collectIds: collectIds,
  sortChildren: sortChildren
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = NodeModel;
}
if (typeof window !== 'undefined') {
  window.NodeModel = NodeModel;
}
