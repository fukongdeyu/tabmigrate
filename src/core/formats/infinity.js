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

  /**
   * 这个磁贴的 target 能不能当成一条链接留下来？
   *
   * ⚠️ 历史坑（2026-08 修）：这里以前写的是 /^https?:\/\//，
   *    结果凡是 chrome://history/、itab://guide、edge://favorites 这类
   *    完全能正常导航的地址，导入 Infinity 备份时会被**静默丢掉**。
   *    真实备份里这种项每份有 5 个左右，用户完全无感。
   *
   * 现在的规则：只要带 scheme 就留，只挡掉真正没法用的：
   *   - 空 target（Infinity 的「应用」磁贴常见）
   *   - javascript: / data: / blob: / vbscript:（脚本注入面，绝不放行）
   */
  function isNavigable(url) {
    if (!url || typeof url !== 'string') return false;
    const u = url.trim();
    if (!u) return false;
    if (/^(javascript|data|blob|vbscript|file):/i.test(u)) return false;
    return /^[a-z][a-z0-9+.\-]*:/i.test(u);
  }

  function preserveUnsupported(model, site, context, reason) {
    const sourceType = site.type || 'unknown';
    TM.addPreserved(model, {
      sourceFormat: 'infinity',
      sourceType,
      raw: TM.clone(site),
      anchor: {
        scenarioIndex: context.scenarioIndex,
        parentTitles: context.parentTitles || [],
        index: context.index
      }
    });
    TM.addLoss(model, {
      sourceFormat: 'infinity',
      sourceType,
      title: site.name || '',
      reason: reason || 'Infinity 项目类型无法直接映射到链接或文件夹',
      anchor: {
        scenarioIndex: context.scenarioIndex,
        parentTitles: context.parentTitles || [],
        index: context.index
      }
    });
  }

  /** 构建单页内的树（按 parentId 关联） */
  function buildPageTree(sites, model, scenarioIndex) {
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

    function toShortcut(s, parentTitles) {
      if (s.type === 'folder') {
        const kids = (childrenOf[s.id] || []).map(child =>
          toShortcut(child, (parentTitles || []).concat(s.name || ''))
        ).filter(Boolean);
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
      if (!isNavigable(url)) {
        preserveUnsupported(model, s, {
          scenarioIndex,
          parentTitles: parentTitles || [],
          index: sites.indexOf(s)
        }, url
          ? '不安全或不可导航的地址：' + String(url).slice(0, 40)
          : '该项没有目标地址（通常是 Infinity 的应用磁贴）');
        return null;
      }
      return {
        id: s.id,
        kind: 'link',
        title: s.name || '',
        url: url,
        icon: s.bgImage || '',
        children: []
      };
    }

    return roots.map(root => toShortcut(root, [])).filter(Boolean);
  }

  /** 解析 Infinity 备份为中间格式 */
  function parse(raw) {
    const data = TM.clone(typeof raw === 'string' ? JSON.parse(raw) : raw);
    const embedded = TM.parseEmbedded(data && data.data && data.data.__tabmigrate);
    if (data && data.data) delete data.data.__tabmigrate;
    const sites2d = (data && data.data && data.data.site && data.data.site.sites);
    if (!Array.isArray(sites2d)) {
      throw new Error('Invalid Infinity backup: missing data.site.sites');
    }

    const model = TM.createModel();
    model.preservation.infinity = {
      envelope: {
        version: data.version,
        browserEnv: data.browserEnv,
        editionEnv: data.editionEnv,
        backupType: data.backupType,
        time: data.time,
        extVersion: data.extVersion
      },
      data: TM.clone(data.data)
    };
    const colors = ['#55C26A', '#3DD6C5', '#5B8DEF', '#F5A623', '#E85D75', '#9B59B6', '#1ABC9C', '#E67E22'];

    sites2d.forEach((pageSites, idx) => {
      if (!Array.isArray(pageSites)) return;
      const scenario = TM.addScenario(model, {
        id: 'infinity-' + (idx + 1),
        name: 'Infinity ' + (idx + 1),
        icon: 'layers',
        color: colors[idx % colors.length]
      });
      const tree = buildPageTree(pageSites, model, idx);
      tree.forEach(t => scenario.shortcuts.push(t));

    });
    TM.applyEmbedded(model, embedded);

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
    const sites2d = model.scenarios.map((scenario, scenarioIndex) => {
      const sites = flatten(scenario.shortcuts || [], '0');
      const foldersByPath = {};
      function indexFolders(items, path) {
        (items || []).forEach(item => {
          if (item.kind === 'folder') {
            foldersByPath[JSON.stringify(path.concat(item.title || ''))] = item.id;
            indexFolders(item.children || [], path.concat(item.title || ''));
          }
        });
      }
      indexFolders(scenario.shortcuts || [], []);

      (model.preserved || [])
        .filter(item => item.sourceFormat === 'infinity')
        .filter(item => ((item.anchor || {}).scenarioIndex === scenarioIndex))
        .sort((a, b) => ((a.anchor || {}).index || 0) - ((b.anchor || {}).index || 0))
        .forEach(item => {
          if (!item.raw || typeof item.raw !== 'object') return;
          const raw = TM.clone(item.raw);
          const path = JSON.stringify((item.anchor || {}).parentTitles || []);
          raw.parentId = foldersByPath[path] || '0';
          const index = Math.min(
            Math.max(0, Number((item.anchor || {}).index) || 0),
            sites.length
          );
          sites.splice(index, 0, raw);
        });
      return sites;
    });

    const state = model.preservation && model.preservation.infinity;
    const data = TM.clone((state && state.data) || {});
    data.site = Object.assign({}, data.site || {}, { sites: sites2d });
    const bundle = Object.assign({
      version: '1.0',
      browserEnv: 'Chrome',
      editionEnv: 'standard',
      backupType: 'full',
      time: Date.now(),
      extVersion: '2.0'
    }, (state && state.envelope) || {}, { time: Date.now(), data });
    const embedded = TM.getEmbedded(model);
    if (embedded) data.__tabmigrate = embedded;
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
