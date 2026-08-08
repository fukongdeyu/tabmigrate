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
 *   - type: "component"         → 小组件（天气/日历/热搜等），本工具不支持，跳过
 *   - type: "icon" + 无 url     → iTab 内置工具（书签管理/图片压缩等），跳过
 *
 * 子项字段：{ url, type, name, src(图标), backgroundColor, id }
 */

(function () {
  const TM = (typeof window !== 'undefined' ? window.TM : require('../tabmigrate.js'));

  /** 递归转换 iTab children 为中间格式 Shortcut 列表 */
  function convertChildren(children) {
    const shortcuts = [];
    for (const child of (children || [])) {
      const ct = child.type || '';
      const title = (child.name || '').trim();
      const url = (child.url || '').trim();
      const icon = child.src || '';
      const id = child.id || TM.genId();

      if ((ct === 'icon' || ct === 'text') && url) {
        // 直接链接
        shortcuts.push(TM.makeLink(id, title, url, icon));
      } else if (ct === 'folder') {
        // 文件夹：递归转换子项
        const subChildren = convertChildren(child.children || []);
        if (subChildren.length > 0) {
          shortcuts.push(TM.makeFolder(id, title, subChildren));
        }
      }
      // component 及无 url 的 icon → 跳过
    }
    return shortcuts;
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
        const shortcuts = convertChildren(group.children || []);
        shortcuts.forEach(s => scenario.shortcuts.push(s));
      });

      return model;
    },

    /** iTab 作为目标格式时的序列化（暂未实现，后续可补充） */
    serialize(/* model */) {
      throw new Error('iTab 导出功能尚未实现（当前仅支持 iTab 作为源）');
    }
  };

  if (typeof window !== 'undefined') {
    window.TabMigrate.register(iTabFormat);
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = iTabFormat;
  }
})();
