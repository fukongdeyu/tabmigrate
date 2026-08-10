/**
 * 本地书签库（IndexedDB 持久化）
 * ========================================
 *
 * 负责插件自己书签树的持久化。使用浏览器原生 IndexedDB。
 * 节点以扁平记录存储（keyPath: id），通过 parentId 建索引。
 *
 * 纯树操作（建树/防环/统计）在 src/models/node.js，本文件只管存取与事务。
 * Node 环境下可由 fake-indexeddb 注入全局 indexedDB 进行单测。
 */

var DB_NAME = 'tabmigrate';
var DB_VERSION = 1;
var STORE = 'nodes';

var NodeModel = (typeof window !== 'undefined' && window.NodeModel)
  ? window.NodeModel
  : (typeof require !== 'undefined' ? require('../models/node.js') : null);

function openDB() {
  return new Promise(function (resolve, reject) {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 不可用（非浏览器环境且未注入 fake-indexeddb）'));
      return;
    }
    var req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = function (e) {
      var db = e.target.result;
      if (!db.objectStoreNames.contains(STORE)) {
        var s = db.createObjectStore(STORE, { keyPath: 'id' });
        s.createIndex('parentId', 'parentId', { unique: false });
      }
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  });
}

function tx(db, mode) {
  return db.transaction(STORE, mode).objectStore(STORE);
}

/** 单个 IDBRequest 完成（onsuccess） */
function reqToPromise(req) {
  return new Promise(function (resolve, reject) {
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  });
}

/** 整个事务完成（oncomplete）—— 批量写后用于等待落盘 */
function txDone(store) {
  return new Promise(function (resolve, reject) {
    var txn = store.transaction;
    txn.oncomplete = function () { resolve(); };
    txn.onerror = function () { reject(txn.error); };
    txn.onabort = function () { reject(txn.error || new Error('事务被中止')); };
  });
}

var Store = {
  _db: null,
  async init() {
    this._db = await openDB();
    return this;
  },
  async getAllNodes() {
    if (!this._db) await this.init();
    var store = tx(this._db, 'readonly');
    return reqToPromise(store.getAll());
  },
  async putNode(node) {
    if (!this._db) await this.init();
    var store = tx(this._db, 'readwrite');
    NodeModel.touch(node);
    var req = store.put(node);
    await reqToPromise(req);
    return node;
  },
  /** 批量写入（同一事务），用于导入 */
  async putNodes(nodes) {
    if (!this._db) await this.init();
    var store = tx(this._db, 'readwrite');
    nodes.forEach(function (n) { store.put(n); });
    await txDone(store);
    return nodes;
  },
  /** 删除节点及其全部子孙 */
  async deleteNode(id) {
    if (!this._db) await this.init();
    var all = await this.getAllNodes();
    var toDelete = [];
    all.forEach(function (n) {
      if (n.id === id || NodeModel.isAncestor(all, id, n.id)) toDelete.push(n.id);
    });
    var store = tx(this._db, 'readwrite');
    toDelete.forEach(function (nid) { store.delete(nid); });
    await txDone(store);
    return toDelete.length;
  },
  async moveNode(id, newParentId, newPosition) {
    if (!this._db) await this.init();
    var all = await this.getAllNodes();
    if (!NodeModel.canMove(all, id, newParentId)) {
      throw new Error('非法移动：会形成环或移动到自身');
    }
    var node = all.find(function (n) { return n.id === id; });
    if (!node) throw new Error('节点不存在: ' + id);
    node.parentId = newParentId;
    if (typeof newPosition === 'number') node.position = newPosition;
    NodeModel.touch(node);
    var store = tx(this._db, 'readwrite');
    store.put(node);
    await txDone(store);
    return node;
  },
  async getTree() {
    var all = await this.getAllNodes();
    return NodeModel.buildTree(all);
  },
  async clearAll() {
    if (!this._db) await this.init();
    var store = tx(this._db, 'readwrite');
    store.clear();
    await txDone(store);
  },
  /** 导出插件自身数据（用于本地备份） */
  async exportPluginData() {
    var all = await this.getAllNodes();
    return {
      type: 'tabmigrate-plugin-backup',
      schemaVersion: NodeModel.SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      nodes: all
    };
  },
  /** 导入插件数据（替换式，调用方应先在 UI 确认） */
  async importPluginData(data) {
    if (!data || data.schemaVersion !== NodeModel.SCHEMA_VERSION) {
      throw new Error('插件备份版本不兼容（期望 schemaVersion=' + NodeModel.SCHEMA_VERSION + '）');
    }
    if (!Array.isArray(data.nodes)) throw new Error('插件备份缺少 nodes');
    await this.clearAll();
    return this.putNodes(data.nodes);
  }
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Store;
}
if (typeof window !== 'undefined') {
  window.Store = Store;
}
