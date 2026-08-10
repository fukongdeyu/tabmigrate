/**
 * LeafTab 格式生成器
 * ========================================
 *
 * LeafTab 新标签页插件导入格式（.leaftab）
 * 格式：leaftab_engine_bundle，engine.files 是 路径 -> JSON字符串 的字典。
 *
 * 关键结构：
 *   - scenarios.pack.json        情景模式（左侧 tab）
 *   - shortcuts-XX.pack.json    快捷方式分片（按 hex 00-0f）
 *   - shortcut-orders.pack.json 每个 scenario 的快捷方式排列顺序
 *   - manifest.json / commits/ / head.json  版本控制元数据
 *
 * 已验证事实（来自真实 leaftab 备份分析）：
 *   - folder shortcut 的 children 支持嵌套 kind:"folder"
 *   - 每个 shortcut 实体必须有完整字段集，否则导入报错
 *   - component 类型在 leaftab 中不存在
 */

(function () {
  const TM = (typeof window !== 'undefined' ? window.TM : require('../tabmigrate.js'));

  // 分片字符集（hex）
  const SHARD_CHARS = '0123456789abcdef';

  /** 将中间格式 Shortcut 转为 leaftab shortcut 实体 */
  function shortcutToLeaf(sc, scenarioId, now, deviceId) {
    if (sc.kind === 'folder') {
      const children = (sc.children || []).map(c => shortcutToLeaf(c, scenarioId, now, deviceId));
      return {
        id: sc.id || TM.genId(),
        type: 'shortcut',
        scenarioId: scenarioId,
        title: sc.title || '',
        url: '',
        icon: '',
        description: '',
        kind: 'folder',
        children: children,
        folderDisplayMode: 'small',
        useOfficialIcon: true,
        autoUseOfficialIcon: true,
        officialIconAvailableAtSave: false,
        officialIconColorOverride: false,
        iconRendering: 'favicon',
        iconColor: '',
        createdAt: now,
        updatedAt: now,
        updatedBy: deviceId,
        revision: 1
      };
    }
    // link
    return {
      id: sc.id || TM.genId(),
      type: 'shortcut',
      scenarioId: scenarioId,
      title: sc.title || '',
      url: sc.url || '',
      icon: sc.icon || '',
      description: '',
      kind: 'link',
      useOfficialIcon: true,
      autoUseOfficialIcon: true,
      officialIconAvailableAtSave: false,
      officialIconColorOverride: false,
      iconRendering: 'favicon',
      iconColor: '',
      createdAt: now,
      updatedAt: now,
      updatedBy: deviceId,
      revision: 1
    };
  }

  /** 生成最小可用的 preferences 包 */
  function defaultPreferences(now, deviceId) {
    const prefs = {
      version: 2, kind: 'preferences',
      generatedAt: now,
      state: {
        revision: 1, updatedAt: now, updatedBy: deviceId,
        value: {
          displayMode: 'fresh', openInNewTab: true,
          searchEngine: 'system', theme: 'system',
          language: 'zh-CN', accentColor: 'wallpaper-0',
          shortcutIconAppearance: 'colorful'
        }
      }
    };
    return JSON.stringify(prefs, null, 2);
  }

  const leafTabFormat = {
    id: 'leaftab',
    name: 'LeafTab',
    fileExt: '.leaftab',
    description: 'LeafTab 新标签页插件导入格式',

    /** leaftab 作为源时的解析 */
    parse(raw) {
      const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const files = data && data.engine && data.engine.files;
      if (!files || typeof files !== 'object') {
        throw new Error('无效的 LeafTab 文件：缺少 engine.files');
      }
      const embedded = TM.parseEmbedded(data && data.meta && data.meta.__tabmigrate);

      function readJson(path) {
        const value = files[path];
        if (value === undefined) return null;
        if (typeof value === 'string') return JSON.parse(value);
        return value;
      }

      const scenariosPath = Object.keys(files).find(path => /scenarios\.pack\.json$/.test(path));
      const ordersPath = Object.keys(files).find(path => /shortcut-orders\.pack\.json$/.test(path));
      const scenariosPack = scenariosPath ? readJson(scenariosPath) : null;
      const ordersPack = ordersPath ? readJson(ordersPath) : null;
      if (!scenariosPack || !scenariosPack.entities) {
        throw new Error('无效的 LeafTab 文件：缺少 scenarios pack');
      }

      const entities = {};
      Object.keys(files)
        .filter(path => /shortcuts-[0-9a-f]{2}\.pack\.json$/.test(path))
        .forEach(path => {
          const pack = readJson(path);
          Object.assign(entities, (pack && pack.entities) || {});
        });

      const model = TM.createModel();
      const bookmarkFiles = {};
      Object.keys(files)
        .filter(path => /bookmark-(folders|items|orders).*\.pack\.json$/.test(path))
        .forEach(path => {
          bookmarkFiles[path] = TM.clone(readJson(path));
        });
      if (Object.keys(bookmarkFiles).length > 0) {
        model.preservation.leaftab = { bookmarkFiles };
        TM.addLoss(model, {
          sourceFormat: 'leaftab',
          sourceType: 'bookmark-pack',
          title: 'LeafTab bookmarks',
          reason: 'LeafTab bookmark packs are preserved separately and are not represented in the common shortcut model'
        });
      }
      const scenarioIds = (scenariosPack.order && scenariosPack.order.ids) ||
        Object.keys(scenariosPack.entities);
      const orders = (ordersPack && ordersPack.orders) || {};

      function preserveEntity(entity, context) {
        TM.addPreserved(model, {
          sourceFormat: 'leaftab',
          sourceType: entity.kind || entity.type || 'unknown',
          raw: TM.clone(entity),
          anchor: {
            scenarioId: context.scenarioId,
            scenarioName: context.scenarioName,
            parentTitles: context.parentTitles || [],
            index: context.index
          }
        });
        TM.addLoss(model, {
          sourceFormat: 'leaftab',
          sourceType: entity.kind || entity.type || 'unknown',
          title: entity.title || '',
          reason: 'LeafTab 快捷方式类型无法直接映射到链接或文件夹',
          anchor: {
            scenarioName: context.scenarioName,
            parentTitles: context.parentTitles || [],
            index: context.index
          }
        });
      }

      function toShortcut(entity, context) {
        if (!entity) return null;
        if (entity.kind === 'folder') {
          const rawChildren = Array.isArray(entity.children) ? entity.children : [];
          const children = rawChildren.map((child, index) => {
            const childEntity = typeof child === 'string' ? entities[child] : child;
            return toShortcut(childEntity, {
              scenarioId: context.scenarioId,
              scenarioName: context.scenarioName,
              parentTitles: (context.parentTitles || []).concat(entity.title || ''),
              index
            });
          }).filter(Boolean);
          return {
            id: entity.id || TM.genId(),
            kind: 'folder',
            title: entity.title || '文件夹',
            url: '',
            icon: '',
            children
          };
        }
        if (entity.kind === 'link' || entity.type === 'shortcut' && entity.url) {
          return {
            id: entity.id || TM.genId(),
            kind: 'link',
            title: entity.title || '',
            url: entity.url || '',
            icon: entity.icon || '',
            children: []
          };
        }
        preserveEntity(entity, context);
        return null;
      }

      scenarioIds.forEach((sid, scenarioIndex) => {
        const entity = scenariosPack.entities[sid];
        if (!entity) return;
        const scenario = TM.addScenario(model, {
          id: entity.id || sid,
          name: entity.name || ('情景' + (scenarioIndex + 1)),
          icon: entity.icon || 'home',
          color: entity.color || '#55C26A'
        });
        const order = orders[sid] && orders[sid].ids;
        const shortcutIds = Array.isArray(order) ? order :
          Object.keys(entities).filter(id => entities[id].scenarioId === sid);
        shortcutIds.forEach((shortcutId, index) => {
          const shortcut = toShortcut(entities[shortcutId], {
            scenarioId: scenario.id,
            scenarioName: scenario.name,
            parentTitles: [],
            index
          });
          if (shortcut) scenario.shortcuts.push(shortcut);
        });
      });
      TM.applyEmbedded(model, embedded);

      return model;
    },

    /** 从中间格式生成 leaftab 字符串 */
    serialize(model) {
      const now = TM.nowISO();
      const deviceId = 'dev_tabmigrate_' + TM.genId().replace(/-/g, '').slice(0, 20);
      const commitId = 'cmt_' + now.replace(/[:.]/g, '-') + '_' + deviceId;

      // 1. Scenarios
      const scenarioEntities = {};
      const scenarioOrderIds = [];
      const shortcutOrders = {};
      const allShortcutEntities = {};

      model.scenarios.forEach((scenario, idx) => {
        const sid = scenario.id || ('scenario_' + TM.genId());
        scenarioEntities[sid] = {
          id: sid, type: 'scenario',
          name: scenario.name || ('情景' + (idx + 1)),
          color: scenario.color || '#55C26A',
          icon: scenario.icon || 'home',
          archived: false,
          createdAt: now, updatedAt: now,
          updatedBy: deviceId, revision: 1
        };
        scenarioOrderIds.push(sid);

        // 把该 scenario 的 shortcuts 转成 leaftab 实体
        const entities = [];
        (scenario.shortcuts || []).forEach(sc => {
          const entity = shortcutToLeaf(sc, sid, now, deviceId);
          allShortcutEntities[entity.id] = entity;
          entities.push(entity);
        });

        shortcutOrders[sid] = {
          type: 'shortcut-order', scenarioId: sid,
          ids: entities.map(e => e.id),
          updatedAt: now, updatedBy: deviceId, revision: 1
        };
      });

      const totalScenarios = model.scenarios.length;
      const totalShortcuts = Object.keys(allShortcutEntities).length;

      // 2. 分片（00-0f 循环分配）
      const shards = {};
      Object.keys(allShortcutEntities).forEach((eid, i) => {
        const sk = SHARD_CHARS[i % 16] + SHARD_CHARS[i % 16]; // 00, 11, 22 ...
        if (!shards[sk]) shards[sk] = {};
        shards[sk][eid] = allShortcutEntities[eid];
      });

      // 3. 各 pack 对象
      const scenariosPack = {
        version: 2, kind: 'scenarios', generatedAt: now,
        entities: scenarioEntities,
        order: { type: 'scenario-order', ids: scenarioOrderIds, updatedAt: now, updatedBy: deviceId, revision: 1 }
      };

      const ordersPack = {
        version: 2, kind: 'shortcut-orders', generatedAt: now, orders: shortcutOrders
      };

      // 4. 构建 files 字典
      const files = {};
      files['leaftab/v1/packs/preferences.pack.json'] = defaultPreferences(now, deviceId);
      files['leaftab/v1/packs/scenarios.pack.json'] = JSON.stringify(scenariosPack, null, 2);

      Object.keys(shards).sort().forEach(sk => {
        const pack = {
          version: 2, kind: 'shortcuts', shard: sk,
          generatedAt: now, entities: shards[sk]
        };
        files[`leaftab/v1/packs/shortcuts-${sk}.pack.json`] = JSON.stringify(pack, null, 2);
      });

      files['leaftab/v1/packs/custom-shortcut-icons.pack.json'] = JSON.stringify(
        { version: 2, kind: 'custom-shortcut-icons', generatedAt: now, icons: {}, assets: {} }, null, 2);
      files['leaftab/v1/packs/shortcut-orders.pack.json'] = JSON.stringify(ordersPack, null, 2);

      const preservedBookmarkFiles = model.preservation &&
        model.preservation.leaftab &&
        model.preservation.leaftab.bookmarkFiles;
      const bookmarkPackEntries = [];
      if (preservedBookmarkFiles && Object.keys(preservedBookmarkFiles).length > 0) {
        Object.keys(preservedBookmarkFiles).sort().forEach(path => {
          const pack = preservedBookmarkFiles[path];
          files[path] = JSON.stringify(pack, null, 2);
          const match = path.match(/bookmark-(folders|items)(?:-([0-9a-f]{2}))?\.pack\.json$/);
          const kind = match ? `bookmark-${match[1]}` : 'bookmark-orders';
          const shard = match && match[2] ? match[2] : null;
          const itemCount = Object.keys((pack && pack.entities) || {}).length ||
            Object.keys((pack && pack.orders) || {}).length;
          bookmarkPackEntries.push({ kind, path, shard, itemCount });
        });
      } else {
        for (let i = 0; i < 4; i++) {
          const s = SHARD_CHARS[i] + SHARD_CHARS[i];
          const packPath = `leaftab/v1/packs/bookmark-folders-${s}.pack.json`;
          files[packPath] = JSON.stringify(
            { version: 2, kind: 'bookmark-folders', shard: s, generatedAt: now, entities: {} }, null, 2);
          bookmarkPackEntries.push({ kind: 'bookmark-folders', path: packPath, shard: s, itemCount: 0 });
        }
        for (let i = 0; i < 16; i++) {
          const s = SHARD_CHARS[i] + SHARD_CHARS[i];
          const packPath = `leaftab/v1/packs/bookmark-items-${s}.pack.json`;
          files[packPath] = JSON.stringify(
            { version: 2, kind: 'bookmark-items', shard: s, generatedAt: now, entities: {} }, null, 2);
          bookmarkPackEntries.push({ kind: 'bookmark-items', path: packPath, shard: s, itemCount: 0 });
        }
        const ordersPath = 'leaftab/v1/packs/bookmark-orders.pack.json';
        files[ordersPath] = JSON.stringify(
          { version: 2, kind: 'bookmark-orders', generatedAt: now,
            orders: { __root__: { type: 'bookmark-order', parentId: null, ids: [], updatedAt: now, updatedBy: deviceId, revision: 1 } } },
          null, 2);
        bookmarkPackEntries.push({ kind: 'bookmark-orders', path: ordersPath, shard: null, itemCount: 1 });
      }

      for (let i = 0; i < 8; i++) {
        const s = SHARD_CHARS[i] + SHARD_CHARS[i];
        files[`leaftab/v1/packs/tombstones-${s}.pack.json`] = JSON.stringify(
          { version: 2, kind: 'tombstones', shard: s, generatedAt: now, entities: {} }, null, 2);
      }

      // 5. Manifest
      const mpacks = [
        { kind: 'preferences', path: 'leaftab/v1/packs/preferences.pack.json', shard: null, itemCount: 1 },
        { kind: 'scenarios', path: 'leaftab/v1/packs/scenarios.pack.json', shard: null, itemCount: totalScenarios },
      ];
      Object.keys(shards).sort().forEach(sk => {
        mpacks.push({ kind: 'shortcuts', path: `leaftab/v1/packs/shortcuts-${sk}.pack.json`, shard: sk, itemCount: Object.keys(shards[sk]).length });
      });
      mpacks.push(
        { kind: 'custom-shortcut-icons', path: 'leaftab/v1/packs/custom-shortcut-icons.pack.json', shard: null, itemCount: 0 },
        { kind: 'shortcut-orders', path: 'leaftab/v1/packs/shortcut-orders.pack.json', shard: null, itemCount: totalScenarios }
      );
      mpacks.push(...bookmarkPackEntries);
      for (let i = 0; i < 8; i++) {
        const s = SHARD_CHARS[i] + SHARD_CHARS[i];
        mpacks.push({ kind: 'tombstones', path: `leaftab/v1/packs/tombstones-${s}.pack.json`, shard: s, itemCount: 0 });
      }

      const commit = {
        id: commitId, version: 2, deviceId: deviceId,
        createdAt: now, parentCommitId: null,
        manifestPath: 'leaftab/v1/manifest.json', encryption: null,
        summary: { scenarios: totalScenarios, shortcuts: totalShortcuts, customShortcutIcons: 0, bookmarkFolders: 0, bookmarkItems: 0, tombstones: 0 }
      };

      files['leaftab/v1/manifest.json'] = JSON.stringify(
        { version: 2, commitId: commitId, deviceId: deviceId, generatedAt: now, packs: mpacks }, null, 2);
      files[`leaftab/v1/commits/${commitId}.json`] = JSON.stringify(commit, null, 2);
      files['leaftab/v1/head.json'] = JSON.stringify(
        { version: 2, commitId: commitId, updatedAt: now }, null, 2);

      // 6. 顶层 bundle
      const output = {
        type: 'leaftab_engine_bundle',
        version: 1,
        exportedAt: now,
        meta: {
          appVersion: '2.0.6',
          deviceId: deviceId,
          selectedScenarioId: scenarioOrderIds[0] || '',
          bookmarkScope: { role: 'other', pathSegments: [] },
          exportScope: { shortcuts: true, bookmarks: false }
        },
        engine: {
          schemaVersion: 2,
          rootPath: 'leaftab/v1',
          files: files
        }
      };
      const embedded = TM.getEmbedded(model);
      if (embedded) output.meta.__tabmigrate = embedded;

      return JSON.stringify(output, null, 2);
    }
  };

  if (typeof window !== 'undefined') {
    window.TabMigrate.register(leafTabFormat);
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = leafTabFormat;
  }
})();
