/**
 * iTab 格式解析器
 * ========================================
 *
 * iTab 新标签页插件备份格式（.itabdata）
 *
 * 顶层结构：
 *   { "navConfig": [...], "baseConfig": {...}, "notes": [...], "todo": [...], "stocks": [...] }
 *
 * navConfig[] 是顶级分组（对应中间格式的 Scenario）：
 *   { id, name, icon, children: [...] }
 *
 * children[] 子项类型：
 *   - type: "icon" + 有 url     → 网页链接
 *   - type: "text" + 有 url     → 文字链接（也是网页链接）
 *   - type: "folder"            → 文件夹，含 children[]（可递归嵌套）
 *   - type: "component"         → 小组件（天气/日历/热搜等），旁路保存
 *   - type: "icon" + 无 url     → iTab 内置工具（书签管理/图片压缩等），旁路保存
 *
 * 子项字段：{ url, type, name, src(图标), backgroundColor, id }
 */

(function () {
  const TM = (typeof window !== 'undefined' ? window.TM : require('../tabmigrate.js'));

  function preserveUnsupported(model, child, context, index, reason) {
    const sourceType = child.type || 'unknown';
    TM.addPreserved(model, {
      sourceFormat: 'itab',
      sourceType,
      raw: TM.clone(child),
      anchor: {
        scenarioId: context.scenarioId,
        scenarioName: context.scenarioName,
        scenarioIndex: context.scenarioIndex,
        parentIds: context.parentIds || [],
        parentTitles: context.parentTitles || [],
        index
      }
    });
    TM.addLoss(model, {
      sourceFormat: 'itab',
      sourceType,
      title: child.name || '',
      reason: reason || 'iTab 项目类型无法直接映射到链接或文件夹',
      anchor: {
        scenarioName: context.scenarioName,
        parentTitles: context.parentTitles || [],
        index
      }
    });
  }

  /** 递归转换 iTab children 为中间格式 Shortcut 列表 */
  function convertChildren(children, model, context) {
    const shortcuts = [];
    for (const [index, child] of (children || []).entries()) {
      const ct = child.type || '';
      const title = (child.name || '').trim();
      const url = (child.url || '').trim();
      const icon = child.src || '';
      const id = child.id || TM.genId();

      if ((ct === 'icon' || ct === 'text') && url) {
        // 直接链接
        const link = TM.makeLink(id, title, url, icon);
        link.iconBgColor = child.backgroundColor || '';
        shortcuts.push(link);
      } else if (ct === 'folder') {
        // 文件夹：递归转换子项
        const subChildren = convertChildren(child.children || [], model, {
          scenarioId: context.scenarioId,
          scenarioName: context.scenarioName,
          scenarioIndex: context.scenarioIndex,
          parentIds: (context.parentIds || []).concat(id),
          parentTitles: (context.parentTitles || []).concat(title)
        });
        shortcuts.push(TM.makeFolder(id, title, subChildren));
      } else {
        preserveUnsupported(model, child, context, index);
      }
    }
    return shortcuts;
  }

  function matchesContainer(item, scenario, scenarioIndex, parentTitles) {
    const anchor = item.anchor || {};
    const sameScenario = anchor.scenarioId === scenario.id ||
      (anchor.scenarioName && anchor.scenarioName === scenario.name) ||
      anchor.scenarioIndex === scenarioIndex;
    if (!sameScenario) return false;
    const expected = JSON.stringify(anchor.parentTitles || []);
    return expected === JSON.stringify(parentTitles || []);
  }

  function preservedForContainer(model, scenario, scenarioIndex, parentTitles) {
    return (model.preserved || [])
      .filter(item => item.sourceFormat === 'itab' && item.sourceType !== 'itab-root')
      .filter(item => matchesContainer(item, scenario, scenarioIndex, parentTitles))
      .sort((a, b) => ((a.anchor || {}).index || 0) - ((b.anchor || {}).index || 0));
  }

  function insertPreserved(children, model, scenario, scenarioIndex, parentTitles) {
    preservedForContainer(model, scenario, scenarioIndex, parentTitles)
      .forEach((item, preservedIndex) => {
        if (item.raw && typeof item.raw === 'object') {
          const index = Math.min(
            Math.max(0, Number((item.anchor || {}).index) || 0),
            children.length
          );
          children.splice(index, 0, TM.clone(item.raw));
        }
      });
  }

  function shortcutToChild(shortcut, model, scenario, scenarioIndex, parentTitles) {
    if (shortcut.kind === 'folder') {
      const children = (shortcut.children || []).map(child =>
        shortcutToChild(child, model, scenario, scenarioIndex, parentTitles.concat(shortcut.title || ''))
      );
      insertPreserved(children, model, scenario, scenarioIndex, parentTitles.concat(shortcut.title || ''));
      return {
        id: shortcut.id || TM.genId(),
        type: 'folder',
        name: shortcut.title || '文件夹',
        children
      };
    }
    return {
      id: shortcut.id || TM.genId(),
      type: shortcut.icon ? 'icon' : 'text',
      name: shortcut.title || '',
      url: shortcut.url || '',
      src: shortcut.icon || '',
      backgroundColor: shortcut.iconBgColor || ''
    };
  }

  const iTabFormat = {
    id: 'itab',
    name: 'iTab',
    fileExt: '.itabdata',
    description: 'iTab 新标签页插件备份',

    /** 从 iTab 原始数据解析为中间格式 */
    parse(raw) {
      // raw 可能是字符串或已解析对象
      let data = raw;
      if (typeof data === 'string') {
        data = JSON.parse(data);
      }
      data = TM.clone(data);
      const embedded = TM.parseEmbedded(data.__tabmigrate);
      delete data.__tabmigrate;

      if (!data.navConfig || !Array.isArray(data.navConfig)) {
        throw new Error('无效的 iTab 文件：缺少 navConfig 数组');
      }

      const model = TM.createModel();
      const colors = ['#55C26A', '#3DD6C5', '#5B8DEF', '#F5A623', '#E85D75', '#9B59B6', '#1ABC9C', '#E67E22'];

      data.navConfig.forEach((group, idx) => {
        const gid = group.id || TM.genId();
        const gname = group.name || ('分组' + (idx + 1));
        const gicon = group.icon || 'home';
        const gcolor = colors[idx % colors.length];

        const scenario = TM.addScenario(model, { id: gid, name: gname, icon: gicon, color: gcolor });

        // 直接把转换后的 shortcuts 挂到 scenario
        const shortcuts = convertChildren(group.children || [], model, {
          scenarioId: gid,
          scenarioName: gname,
          scenarioIndex: idx,
          parentIds: [],
          parentTitles: []
        });
        shortcuts.forEach(s => scenario.shortcuts.push(s));
      });

      const rootExtras = {};
      Object.keys(data).forEach(key => {
        if (key !== 'navConfig') rootExtras[key] = TM.clone(data[key]);
      });
      if (Object.keys(rootExtras).length > 0) {
        TM.addPreserved(model, {
          sourceFormat: 'itab',
          sourceType: 'itab-root',
          raw: rootExtras,
          anchor: {}
        });
      }
      TM.applyEmbedded(model, embedded);

      return model;
    },

    /** 从中间格式生成 iTab .itabdata */
    serialize(model) {
      const navConfig = (model.scenarios || []).map((scenario, idx) => {
        const children = (scenario.shortcuts || []).map(shortcut =>
          shortcutToChild(shortcut, model, scenario, idx, [])
        );
        insertPreserved(children, model, scenario, idx, []);
        return {
          id: scenario.id || TM.genId(),
          name: scenario.name || ('分组' + (idx + 1)),
          icon: scenario.icon || 'home',
          children
        };
      });

      const output = {
        navConfig,
        baseConfig: {},
        notes: [],
        todo: [],
        stocks: []
      };
      const root = (model.preserved || []).find(item =>
        item.sourceFormat === 'itab' && item.sourceType === 'itab-root'
      );
      if (root && root.raw) Object.assign(output, TM.clone(root.raw));
      const embedded = TM.getEmbedded(model);
      if (embedded) output.__tabmigrate = embedded;
      return JSON.stringify(output, null, 2);
    }
  };

  if (typeof window !== 'undefined') {
    window.TabMigrate.register(iTabFormat);
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = iTabFormat;
  }
})();
