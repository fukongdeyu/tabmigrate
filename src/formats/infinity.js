/**
 * Infinity New Tab (.infinity) format module
 * ==========================================
 *
 * Parse:  .infinity JSON -> NormalizedModel
 * Serialize: NormalizedModel -> .infinity JSON
 *
 * Infinity backup structure (verified from Infinity2Chrome source / DeepWiki):
 *   {
 *     version, browserEnv, editionEnv, backupType, time, extVersion,
 *     data: {
 *       site: {
 *         sites: Site[][]      // 2D array: outer = pages, inner = sites in that page
 *       }
 *     }
 *   }
 *
 * Site interface:
 *   { id, uuid, name, bgImage, bgColor, bgFont, bgText,
 *     type: "web"|"app"|"folder", updatetime, target, bgType, initials, parentId }
 *
 * - type "web"  -> bookmark, URL in `target`
 * - type "app"  -> app shortcut; treated as web link only if `target` is an http(s) URL
 * - type "folder" -> folder, children referenced via `parentId`
 * - `parentId` links a child Site to its parent folder's `id`
 */

(function () {
  const TM = (typeof window !== 'undefined' ? window.TM : require('../tabmigrate.js'));

  /** 构建单页内的树（按 parentId 关联） */
  function buildPageTree(sites) {
    const byId = {};
    sites.forEach(s => { if (s && s.id) byId[s.id] = s; });

    const childrenOf = {};
    const roots = [];

    sites.forEach(s => {
      if (!s || !s.id) return;
      const pid = s.parentId;
      if (!pid || pid === '0' || !byId[pid]) {
        roots.push(s);
      } else {
        if (!childrenOf[pid]) childrenOf[pid] = [];
        childrenOf[pid].push(s);
      }
    });

    function toShortcut(s) {
      if (s.type === 'folder') {
        const kids = (childrenOf[s.id] || []).map(toShortcut).filter(Boolean);
        return {
          id: s.id,
          kind: 'folder',
          title: s.name || '',
          url: '',
          icon: '',
          children: kids
        };
      }
      // web / app -> bookmark
      const url = s.target || '';
      if (!/^https?:\/\//i.test(url)) return null; // 非网页链接跳过 (e.g. app internal id)
      return {
        id: s.id,
        kind: 'link',
        title: s.name || '',
        url: url,
        icon: s.bgImage || '',
        children: []
      };
    }

    return roots.map(toShortcut).filter(Boolean);
  }

  /** 解析 Infinity 备份为中间格式 */
  function parse(raw) {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const sites2d = (data && data.data && data.data.site && data.data.site.sites);
    if (!Array.isArray(sites2d)) {
      throw new Error('Invalid Infinity backup: missing data.site.sites');
    }

    const model = TM.createModel();
    const colors = ['#55C26A', '#3DD6C5', '#5B8DEF', '#F5A623', '#E85D75', '#9B59B6', '#1ABC9C', '#E67E22'];

    sites2d.forEach((pageSites, idx) => {
      if (!Array.isArray(pageSites)) return;
      const scenario = TM.addScenario(model, {
        id: 'infinity-' + (idx + 1),
        name: 'Infinity ' + (idx + 1),
        icon: 'layers',
        color: colors[idx % colors.length]
      });
      const tree = buildPageTree(pageSites);
      tree.forEach(t => scenario.shortcuts.push(t));
    });

    return model;
  }

  /** 拍平 shortcuts 为 Site[]，建立 parentId 关联 */
  function flatten(shortcuts, parentId) {
    const out = [];
    (shortcuts || []).forEach(sc => {
      if (sc.kind === 'folder') {
        const fid = sc.id || TM.genId();
        out.push({
          id: fid,
          type: 'folder',
          name: sc.title || '',
          uuid: TM.genId(),
          parentId: parentId,
          bgColor: '', bgImage: '', bgType: 'color', bgFont: 30, bgText: '',
          initials: (sc.title || '?').slice(0, 1).toUpperCase(),
          updatetime: Date.now(),
          target: ''
        });
        out.push.apply(out, flatten(sc.children || [], fid));
      } else {
        out.push({
          id: sc.id || TM.genId(),
          type: 'web',
          name: sc.title || '',
          uuid: TM.genId(),
          parentId: parentId,
          bgColor: '',
          bgImage: sc.icon || '',
          bgType: sc.icon ? 'image' : 'color',
          bgFont: 30, bgText: '',
          initials: (sc.title || '?').slice(0, 1).toUpperCase(),
          updatetime: Date.now(),
          target: sc.url || ''
        });
      }
    });
    return out;
  }

  /** 从中间格式序列化为 Infinity .infinity */
  function serialize(model) {
    const sites2d = model.scenarios.map(scenario => flatten(scenario.shortcuts || [], '0'));

    const bundle = {
      version: '1.0',
      browserEnv: 'Chrome',
      editionEnv: 'standard',
      backupType: 'full',
      time: Date.now(),
      extVersion: '2.0',
      data: { site: { sites: sites2d } }
    };
    return JSON.stringify(bundle, null, 2);
  }

  const infinityFormat = {
    id: 'infinity',
    name: 'Infinity',
    fileExt: '.infinity',
    description: 'Infinity 新标签页插件备份 (.infinity)',
    parse: parse,
    serialize: serialize
  };

  if (typeof window !== 'undefined') {
    window.TabMigrate.register(infinityFormat);
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = infinityFormat;
  }
})();
