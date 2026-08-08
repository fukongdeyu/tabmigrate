/**
 * 格式注册表
 * ========================================
 * 在这里注册所有支持的格式。新增格式只需：
 *   1. 在 src/formats/ 下新建文件（参考 itab.js / leaftab.js）
 *   2. 在下方 FORMATS 数组里加一行
 */

// 浏览器环境：通过 window.TabMigrate 注册
// Node 环境（测试）：通过 require 获取模块

(function () {
  const formatModules = [
    './itab.js',
    './leaftab.js'
  ];

  if (typeof window !== 'undefined') {
    // 浏览器：动态加载并注册
    // 注意：脚本在 index.html 中按顺序引入，这里直接调用 register 即可
    // 实际注册在每个格式文件底部完成（window.TabMigrate.register）
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = formatModules;
  }
})();
