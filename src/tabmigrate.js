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
 * 然后在 src/formats/index.js 的 FORMATS 数组里注册即可。
 *
 * 中间格式 NormalizedModel:
 *   {
 *     scenarios: [
 *       { id, name, icon, color, shortcuts: [Shortcut] }
 *     ]
 *   }
 *   Shortcut:
 *     { id, kind: 'link'|'folder', title, url, icon, children: [Shortcut] }
 */

// ============ 中间格式辅助函数 ============

/** 创建空的 NormalizedModel */
function TM_createModel() {
  return { scenarios: [] };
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

// ============ 核心引擎 ============

/**
 * 引擎主对象：负责格式注册、文件解析调度、序列化调度、下载
 */
const TabMigrate = (function () {
  const formats = {}; // id -> format module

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
      return fmt.parse(rawData);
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

    /**
     * 完整转换流程：源文件 → 目标文件
     * @returns {string} 目标文件内容
     */
    convert(sourceFormatId, targetFormatId, rawData) {
      const model = this.parse(sourceFormatId, rawData);
      return this.serialize(targetFormatId, model);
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
  window.TM = { createModel: TM_createModel, addScenario: TM_addScenario, addShortcut: TM_addShortcut, makeLink: TM_makeLink, makeFolder: TM_makeFolder, genId: TM_genId, nowISO: TM_nowISO };
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { TabMigrate, TM_createModel, TM_addScenario, TM_addShortcut, TM_makeLink, TM_makeFolder, TM_genId, TM_nowISO };
}
