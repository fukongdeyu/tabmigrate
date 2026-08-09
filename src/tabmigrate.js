/**
 * TabMigrate 核心引擎
 * ========================================
 *
 * 纯前端新标签页书签迁移工具。所有转换在浏览器本地完成，数据不上传任何服务器。
 * 开源项目，任何人可免费使用、贡献。
 *
 * 架构（可扩展，支持任意新标签页插件互转）：
 *
 *   源格式.parse(rawData)  ──→  NormalizedModel（统一中间格式）
 *   NormalizedModel  ──→  目标格式.serialize(model)  ──→  目标文件
 *
 * 每个"格式"是一个独立模块，实现统一接口：
 *   {
 *     id:          'itab',            // 唯一标识
 *     name:        'iTab',            // 显示名
 *     fileExt:     '.itabdata',       // 备份文件后缀（用于识别/提示）
 *     parse(raw):  NormalizedModel,   // 从原始数据解析为中间格式
 *     serialize(model): string,       // 从中间格式生成该格式字符串
 *   }
 *
 * 新增一种格式：在 src/formats/ 下新建文件，实现上述接口，
 * 然后在 index.html 中按顺序引入即可。
 *
 * 中间格式 NormalizedModel:
 *   {
 *     schemaVersion: 1,
 *     scenarios: [
 *       { id, name, icon, color, shortcuts: [Shortcut] }
 *     ],
 *     preserved: [OpaqueItem],
 *     losses: [LossReport]
 *   }
 *   Shortcut:
 *     { id, kind: 'link'|'folder', title, url, icon, children: [Shortcut] }
 */

// ============ 中间格式辅助函数 ============

/** 创建空的 NormalizedModel */
function TM_createModel() {
  return { schemaVersion: 1, scenarios: [], preserved: [], losses: [], preservation: {} };
}

/** 添加 scenario，返回该 scenario 对象 */
function TM_addScenario(model, { id, name, icon = 'home', color = '#55C26A' }) {
  const scenario = { id, name, icon, color, shortcuts: [] };
  model.scenarios.push(scenario);
  return scenario;
}

/** 添加 shortcut 到 scenario 的 shortcuts 列表 */
function TM_addShortcut(scenario, shortcut) {
  scenario.shortcuts.push(shortcut);
}

/** 保存目标格式无法表达的源数据，默认不会写入目标文件 */
function TM_addPreserved(model, item) {
  if (!model.preserved) model.preserved = [];
  const preserved = Object.assign({
    id: TM_genId(),
    sourceFormat: '',
    sourceType: 'unknown',
    raw: null,
    anchor: {}
  }, item || {});
  model.preserved.push(preserved);
  return preserved;
}

/** 记录本次解析中被忽略的项目 */
function TM_addLoss(model, loss) {
  if (!model.losses) model.losses = [];
  model.losses.push(Object.assign({
    sourceFormat: '',
    sourceType: 'unknown',
    title: '',
    reason: '目标格式不支持',
    anchor: {}
  }, loss || {}));
}

/** JSON 数据的深拷贝，格式文件只处理可序列化备份数据 */
function TM_clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function TM_countModel(model) {
  let links = 0;
  let folders = 0;
  function walk(items) {
    (items || []).forEach(item => {
      if (item.kind === 'folder') {
        folders++;
        walk(item.children);
      } else {
        links++;
      }
    });
  }
  (model.scenarios || []).forEach(scenario => walk(scenario.shortcuts));
  return {
    scenarios: (model.scenarios || []).length,
    links,
    folders,
    preserved: (model.preserved || []).length,
    losses: (model.losses || []).length
  };
}

/** 创建 link 类型的 shortcut */
function TM_makeLink(id, title, url, icon = '') {
  return { id, kind: 'link', title, url, icon, children: [] };
}

/** 创建 folder 类型的 shortcut */
function TM_makeFolder(id, title, children = []) {
  return { id, kind: 'folder', title, url: '', icon: '', children };
}

/** 生成唯一 ID（无 crypto 时降级） */
function TM_genId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'id_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/** 当前 UTC ISO 时间戳 */
function TM_nowISO() {
  const d = new Date();
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) +
    'T' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()) +
    '.' + pad(d.getUTCMilliseconds(), 3) + 'Z';
}

const TM_EMBEDDED_TYPE = 'tabmigrate-embedded';

function TM_parseEmbedded(value) {
  let data = value;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch (e) {
      return null;
    }
  }
  if (!data || typeof data !== 'object' ||
    data.type !== TM_EMBEDDED_TYPE ||
    data.schemaVersion !== 1 ||
    !Array.isArray(data.preserved) ||
    !data.preservation ||
    typeof data.preservation !== 'object') {
    return null;
  }
  return data;
}

function TM_applyEmbedded(model, value) {
  const data = TM_parseEmbedded(value);
  if (!data) return false;

  if (!model.preserved) model.preserved = [];
  const existingIds = new Set(model.preserved.map(item => item && item.id).filter(Boolean));
  data.preserved.forEach(item => {
    if (!item || !item.id || existingIds.has(item.id)) return;
    model.preserved.push(TM_clone(item));
    existingIds.add(item.id);
  });
  model.preservation = Object.assign(
    {},
    TM_clone(data.preservation || {}),
    model.preservation || {}
  );
  model.metadata = Object.assign({}, model.metadata || {}, {
    type: 'tabmigrate-meta',
    schemaVersion: 1,
    originFormat: data.originFormat || data.sourceFormat || '',
    embedded: true
  });
  return true;
}

function TM_getEmbedded(model) {
  return model && model.embeddedPayload ? TM_clone(model.embeddedPayload) : null;
}

// ============ 核心引擎 ============

/**
 * 引擎主对象：负责格式注册、文件解析调度、序列化调度、下载
 */
const TabMigrate = (function () {
  const formats = {}; // id -> format module

  function parseMetadata(metadata) {
    if (!metadata) return null;
    if (typeof metadata === 'string') {
      try {
        return JSON.parse(metadata);
      } catch (e) {
        throw new Error('无效的 TabMigrate 元数据文件');
      }
    }
    return metadata;
  }

  function mergeMetadata(model, metadata) {
    const data = parseMetadata(metadata);
    if (!data) return model;
    if (data.type !== 'tabmigrate-meta' || data.schemaVersion !== 1) {
      throw new Error('不支持的 TabMigrate 元数据版本');
    }
    if (data.lastFormat && model.sourceFormat && data.lastFormat !== model.sourceFormat) {
      throw new Error('恢复元数据与当前源文件格式不匹配');
    }

    if (!model.preserved) model.preserved = [];
    const existingIds = new Set(model.preserved.map(item => item.id));
    (data.preserved || []).forEach(item => {
      if (!item || !item.id || existingIds.has(item.id)) return;
      model.preserved.push(item);
      existingIds.add(item.id);
    });
    model.preservation = Object.assign({}, model.preservation || {}, data.preservation || {});
    model.metadata = data;
    return model;
  }

  return {
    /** 注册一个格式模块 */
    register(format) {
      if (!format || !format.id) throw new Error('Format must have an id');
      formats[format.id] = format;
    },

    /** 获取所有已注册格式 */
    listFormats() {
      return Object.values(formats);
    },

    /** 根据格式 id 获取格式模块 */
    getFormat(id) {
      return formats[id] || null;
    },

    /**
     * 解析源文件
     * @param {string} sourceFormatId 源格式 id
     * @param {string|object} rawData 原始文件内容（字符串或已解析对象）
     * @returns {NormalizedModel}
     */
    parse(sourceFormatId, rawData) {
      const fmt = formats[sourceFormatId];
      if (!fmt) throw new Error('未知源格式: ' + sourceFormatId);
      if (typeof rawData === 'string') {
        // 尝试 JSON 解析（大多数格式是 JSON）
        try {
          rawData = JSON.parse(rawData);
        } catch (e) {
          // 如果不是 JSON，直接传原字符串给 parse（格式自己处理）
        }
      }
      const model = fmt.parse(rawData);
      if (!model || !Array.isArray(model.scenarios)) {
        throw new Error('格式解析器没有返回有效的 NormalizedModel');
      }
      model.sourceFormat = sourceFormatId;
      if (!Array.isArray(model.preserved)) model.preserved = [];
      if (!Array.isArray(model.losses)) model.losses = [];
      return model;
    },

    /**
     * 序列化为目标格式
     * @param {string} targetFormatId 目标格式 id
     * @param {NormalizedModel} model 中间格式
     * @returns {string} 目标格式文件内容
     */
    serialize(targetFormatId, model) {
      const fmt = formats[targetFormatId];
      if (!fmt) throw new Error('未知目标格式: ' + targetFormatId);
      return fmt.serialize(model);
    },

    /** 将中间模型和旁路元数据合并后再序列化 */
    convertDetailed(sourceFormatId, targetFormatId, rawData, options = {}) {
      const model = this.parse(sourceFormatId, rawData);
      if (options.metadata) mergeMetadata(model, options.metadata);
      model.embeddedPayload = options.preserve
        ? this.createEmbeddedPayload(model, sourceFormatId, targetFormatId)
        : null;
      let content;
      try {
        content = this.serialize(targetFormatId, model);
      } finally {
        delete model.embeddedPayload;
      }
      const metadata = options.preserve
        ? this.createMetadata(model, sourceFormatId, targetFormatId, options.sourceFileName)
        : null;
      return {
        content,
        model,
        metadata,
        counts: TM_countModel(model)
      };
    },

    createEmbeddedPayload(model, sourceFormatId, targetFormatId) {
      const preserved = TM_clone(model.preserved || []);
      const preservation = TM_clone(model.preservation || {});
      if (preserved.length === 0 && Object.keys(preservation).length === 0) {
        return null;
      }
      const previous = model.metadata || {};
      return {
        type: TM_EMBEDDED_TYPE,
        schemaVersion: 1,
        originFormat: previous.originFormat || sourceFormatId,
        sourceFormat: sourceFormatId,
        targetFormat: targetFormatId,
        preserved,
        preservation
      };
    },

    parseEmbedded(value) {
      return TM_parseEmbedded(value);
    },

    applyEmbedded(model, value) {
      return TM_applyEmbedded(model, value);
    },

    getEmbedded(model) {
      return TM_getEmbedded(model);
    },

    /**
     * 完整转换流程：源文件 → 目标文件
     * @returns {string} 目标文件内容
     */
    convert(sourceFormatId, targetFormatId, rawData) {
      return this.convertDetailed(sourceFormatId, targetFormatId, rawData).content;
    },

    /** 创建可独立下载、跨转换传递的旁路元数据 */
    createMetadata(model, sourceFormatId, targetFormatId, sourceFileName = '') {
      const previous = model.metadata || {};
      return {
        type: 'tabmigrate-meta',
        schemaVersion: 1,
        createdAt: TM_nowISO(),
        originFormat: previous.originFormat || sourceFormatId,
        lastFormat: targetFormatId,
        sourceFileName: previous.sourceFileName || sourceFileName,
        preserved: TM_clone(model.preserved || []),
        preservation: TM_clone(model.preservation || {})
      };
    },

    /** 读取并校验旁路元数据 */
    parseMetadata(metadata) {
      const data = parseMetadata(metadata);
      if (!data || data.type !== 'tabmigrate-meta' || data.schemaVersion !== 1) {
        throw new Error('无效的 TabMigrate 元数据文件');
      }
      return data;
    },

    /** 将旁路元数据合并进已经解析的模型 */
    mergeMetadata(model, metadata) {
      return mergeMetadata(model, metadata);
    },

    /**
     * 触发浏览器下载
     * @param {string} content 文件内容
     * @param {string} filename 文件名
     */
    download(content, filename) {
      const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };
})();

// 挂载到 window（浏览器环境）或 module.exports（Node 测试环境）
if (typeof window !== 'undefined') {
  window.TabMigrate = TabMigrate;
  window.TM = {
    createModel: TM_createModel,
    addScenario: TM_addScenario,
    addShortcut: TM_addShortcut,
    addPreserved: TM_addPreserved,
    addLoss: TM_addLoss,
    clone: TM_clone,
    countModel: TM_countModel,
    makeLink: TM_makeLink,
    makeFolder: TM_makeFolder,
    genId: TM_genId,
    nowISO: TM_nowISO,
    parseEmbedded: value => TM_parseEmbedded(value),
    applyEmbedded: (model, value) => TM_applyEmbedded(model, value),
    getEmbedded: model => TM_getEmbedded(model)
  };
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    TabMigrate,
    TM_createModel,
    TM_addScenario,
    TM_addShortcut,
    TM_addPreserved,
    TM_addLoss,
    TM_clone,
    TM_countModel,
    TM_makeLink,
    TM_makeFolder,
    TM_genId,
    TM_nowISO,
    parseEmbedded: TM_parseEmbedded,
    applyEmbedded: TM_applyEmbedded,
    getEmbedded: TM_getEmbedded,
    TM_parseEmbedded,
    TM_applyEmbedded,
    TM_getEmbedded
  };
}
