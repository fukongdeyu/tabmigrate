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

  /** 解析 WeTab 备份为中间格式 */
  function parse(raw) {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const icons = (data && data.data && data.data['store-icon'] && data.data['store-icon'].icons);
    if (!Array.isArray(icons)) {
      throw new Error('Invalid WeTab backup: missing data.store-icon.icons');
    }

    const model = TM.createModel();

    icons.forEach((category, idx) => {
      const scenario = TM.addScenario(model, {
        id: 'wetab-' + (idx + 1),
        name: category.name || ('分类 ' + (idx + 1)),
        icon: 'folder',
        color: '#4A90D9'
      });

      (category.children || []).forEach(child => {
        if (child.type === 'folder-icon') {
          // Folder with nested bookmark children
          const folderChildren = (child.children || [])
            .filter(c => c.type === 'site' && c.target)
            .map(c => ({
              id: c.id || TM.genId(),
              kind: 'link',
              title: c.name || 'Unnamed',
              url: c.target,
              icon: c.bgImage || '',
              iconBgColor: c.bgColor || '' // WeTab-specific: keep bg color as extension field
            }));
          scenario.shortcuts.push({
            id: child.id || TM.genId(),
            kind: 'folder',
            title: child.name || 'Folder',
            url: '',
            icon: '',
            children: folderChildren
          });
        } else if (child.type === 'site' && child.target) {
          // Direct bookmark (not inside a folder)
          scenario.shortcuts.push({
            id: child.id || TM.genId(),
            kind: 'link',
            title: child.name || 'Unnamed',
            url: child.target,
            icon: child.bgImage || '',
            iconBgColor: child.bgColor || ''
          });
        }
        // Other types (widgets, etc.) are skipped
      });
    });

    return model;
  }

  /** 从中间格式序列化为 WeTab .data */
  function serialize(model) {
    const now = Date.now();

    const categories = model.scenarios.map(scenario => {
      const children = [];

      (scenario.shortcuts || []).forEach(sc => {
        if (sc.kind === 'link' && sc.url) {
          children.push({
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
          const folderChildren = (sc.children || [])
            .filter(c => c.kind === 'link' && c.url)
            .map(c => ({
              id: c.id || TM.genId(),
              type: 'site',
              name: c.title || 'Unnamed',
              target: c.url,
              bgColor: c.iconBgColor || '',
              bgType: c.icon ? 'image' : 'color',
              bgImage: c.icon || '',
              updateTime: now
            }));
          children.push({
            id: sc.id || TM.genId(),
            type: 'folder-icon',
            name: sc.title || 'Folder',
            children: folderChildren
          });
        }
      });

      return { name: scenario.name || 'Category', children };
    });

    const bundle = { data: { 'store-icon': { icons: categories } } };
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
