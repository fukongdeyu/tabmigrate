/**
 * WeTab New Tab (.data) format module
 * ==========================================
 *
 * Parse:  .data JSON -> NormalizedModel
 * Serialize: NormalizedModel -> .data JSON
 *
 * WeTab backup structure (verified from public conversion script source):
 *   {
 *     data: {
 *       "store-icon": {
 *         icons: [                 // top-level categories / groups
 *           {
 *             name: string,
 *             children: [
 *               // type="site": a bookmark
 *               { type: "site", name, target(URL), bgColor, bgType, bgImage, updateTime },
 *               // type="folder-icon": a folder with nested children
 *               { type: "folder-icon", name, children: [{ type: "site", ... }] }
 *             ]
 *           }
 *         ]
 *       }
 *     }
 *   }
 */

(function () {
  const TM = (typeof window !== 'undefined' ? window.TM : require('../tabmigrate.js'));

  function preserveUnsupported(model, child, context, index) {
    const sourceType = child.type || 'unknown';
    TM.addPreserved(model, {
      sourceFormat: 'wetab',
      sourceType,
      raw: TM.clone(child),
      anchor: {
        scenarioName: context.scenarioName,
        scenarioIndex: context.scenarioIndex,
        parentTitles: context.parentTitles || [],
        index
      }
    });
    TM.addLoss(model, {
      sourceFormat: 'wetab',
      sourceType,
      title: child.name || '',
      reason: 'WeTab 项目类型无法直接映射到链接或文件夹',
      anchor: {
        scenarioName: context.scenarioName,
        parentTitles: context.parentTitles || [],
        index
      }
    });
  }

  function parseChildren(children, model, context) {
    const shortcuts = [];
    (children || []).forEach((child, index) => {
      if (child.type === 'folder-icon') {
        const folder = {
          id: child.id || TM.genId(),
          kind: 'folder',
          title: child.name || 'Folder',
          url: '',
          icon: '',
          children: parseChildren(child.children || [], model, {
            scenarioName: context.scenarioName,
            scenarioIndex: context.scenarioIndex,
            parentTitles: (context.parentTitles || []).concat(child.name || 'Folder')
          })
        };
        shortcuts.push(folder);
      } else if (child.type === 'site' && child.target) {
        shortcuts.push({
          id: child.id || TM.genId(),
          kind: 'link',
          title: child.name || 'Unnamed',
          url: child.target,
          icon: child.bgImage || '',
          iconBgColor: child.bgColor || ''
        });
      } else {
        preserveUnsupported(model, child, context, index);
      }
    });
    return shortcuts;
  }

  function matchesContainer(item, scenario, scenarioIndex, parentTitles) {
    const anchor = item.anchor || {};
    const sameScenario = (anchor.scenarioName && anchor.scenarioName === scenario.name) ||
      anchor.scenarioIndex === scenarioIndex;
    return sameScenario &&
      JSON.stringify(anchor.parentTitles || []) === JSON.stringify(parentTitles || []);
  }

  function insertPreserved(children, model, scenario, scenarioIndex, parentTitles) {
    (model.preserved || [])
      .filter(item => item.sourceFormat === 'wetab')
      .filter(item => matchesContainer(item, scenario, scenarioIndex, parentTitles))
      .sort((a, b) => ((a.anchor || {}).index || 0) - ((b.anchor || {}).index || 0))
      .forEach(item => {
        if (item.raw && typeof item.raw === 'object') {
          const index = Math.min(
            Math.max(0, Number((item.anchor || {}).index) || 0),
            children.length
          );
          children.splice(index, 0, TM.clone(item.raw));
        }
      });
  }

  /** 解析 WeTab 备份为中间格式 */
  function parse(raw) {
    const data = TM.clone(typeof raw === 'string' ? JSON.parse(raw) : raw);
    const embedded = TM.parseEmbedded(data && data.data && data.data.__tabmigrate);
    if (data && data.data) delete data.data.__tabmigrate;
    const icons = (data && data.data && data.data['store-icon'] && data.data['store-icon'].icons);
    if (!Array.isArray(icons)) {
      throw new Error('Invalid WeTab backup: missing data.store-icon.icons');
    }

    const model = TM.createModel();
    const categoryMeta = icons.map(category => {
      const meta = TM.clone(category);
      delete meta.children;
      return meta;
    });
    model.preservation.wetab = {
      envelope: {
        version: data.version,
        branch: data.branch,
        timestamp: data.timestamp,
        platform: data.platform
      },
      data: TM.clone(data.data),
      categoryMeta
    };

    icons.forEach((category, idx) => {
      const scenario = TM.addScenario(model, {
        id: 'wetab-' + (idx + 1),
        name: category.name || ('分类 ' + (idx + 1)),
        icon: 'folder',
        color: '#4A90D9'
      });

      scenario.shortcuts.push(...parseChildren(category.children || [], model, {
        scenarioName: scenario.name,
        scenarioIndex: idx,
        parentTitles: []
      }));
    });
    TM.applyEmbedded(model, embedded);

    return model;
  }

  /** 从中间格式序列化为 WeTab .data */
  function serialize(model) {
    const now = Date.now();

    const categories = model.scenarios.map((scenario, scenarioIndex) => {
      const children = [];

      function serializeChildren(shortcuts, parentTitles) {
        const result = [];
        (shortcuts || []).forEach(sc => {
        if (sc.kind === 'link' && sc.url) {
          result.push({
            id: sc.id || TM.genId(),
            type: 'site',
            name: sc.title || 'Unnamed',
            target: sc.url,
            bgColor: sc.iconBgColor || '',
            bgType: sc.icon ? 'image' : 'color',
            bgImage: sc.icon || '',
            updateTime: now
          });
        } else if (sc.kind === 'folder') {
          const folderChildren = serializeChildren(sc.children || [], parentTitles.concat(sc.title || 'Folder'));
          insertPreserved(folderChildren, model, scenario, scenarioIndex, parentTitles.concat(sc.title || 'Folder'));
          result.push({
            id: sc.id || TM.genId(),
            type: 'folder-icon',
            name: sc.title || 'Folder',
            children: folderChildren
          });
        }
        });
        return result;
      }

      children.push(...serializeChildren(scenario.shortcuts || [], []));
      insertPreserved(children, model, scenario, scenarioIndex, []);

      const state = model.preservation && model.preservation.wetab;
      const categoryMeta = state && state.categoryMeta && state.categoryMeta[scenarioIndex];
      return Object.assign({}, categoryMeta || {}, {
        name: scenario.name || 'Category',
        children
      });
    });

    const state = model.preservation && model.preservation.wetab;
    const data = TM.clone((state && state.data) || {});
    data['store-icon'] = Object.assign({}, data['store-icon'] || {}, { icons: categories });
    const bundle = Object.assign({
      version: '2.2.42',
      branch: 'zh',
      timestamp: Date.now(),
      platform: 'web'
    }, (state && state.envelope) || {}, { timestamp: Date.now(), data });
    const embedded = TM.getEmbedded(model);
    if (embedded) data.__tabmigrate = embedded;
    return JSON.stringify(bundle, null, 2);
  }

  const weTabFormat = {
    id: 'wetab',
    name: 'WeTab',
    fileExt: '.data',
    description: 'WeTab 新标签页插件备份 (.data)',
    parse: parse,
    serialize: serialize
  };

  if (typeof window !== 'undefined') {
    window.TabMigrate.register(weTabFormat);
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = weTabFormat;
  }
})();
