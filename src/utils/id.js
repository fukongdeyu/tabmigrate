/**
 * 工具：稳定 ID 生成与 URL 规范化
 * 这些函数同时被浏览器扩展页面与 Node 测试使用（不依赖浏览器 API）。
 */

/** 生成插件内部稳定节点 ID（不依赖浏览器书签 ID） */
function genId(prefix) {
  const p = prefix || 'n';
  const rand = Math.random().toString(36).slice(2, 10);
  const time = Date.now().toString(36);
  return `${p}_${time}${rand}`;
}

/** 当前 ISO 时间戳 */
function nowISO() {
  return new Date().toISOString();
}

/**
 * 保守的 URL 规范化（仅用于去重键，不改变真实链接）。
 * 不删除查询参数、锚点或大小写，只做空白修剪与协议补全判定。
 */
function normalizeUrlForKey(url) {
  if (!url) return '';
  let u = String(url).trim();
  if (!u) return '';
  // 过滤明显的非 http(s) 内部协议，仅作去重键用
  if (/^(javascript:|data:|about:|chrome:|edge:|moz-extension:|chrome-extension:)/i.test(u)) {
    return u.toLowerCase();
  }
  return u;
}

/** 是否在浏览器扩展允许的 http(s) 链接范围内（用于校验） */
function isWebUrl(url) {
  if (!url) return false;
  return /^https?:\/\//i.test(String(url).trim());
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { genId, nowISO, normalizeUrlForKey, isWebUrl };
}
if (typeof window !== 'undefined') {
  window.IdUtils = { genId, nowISO, normalizeUrlForKey, isWebUrl };
}
