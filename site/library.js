"use strict";
window.PaperClawLibrary = (() => {
  async function jsonFile(path) {
    const base = new URL(".", location.href), url = new URL(path, base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw new Error("论文数据地址超出当前网站。");
    const response = await fetch(url, path === "manifest.json" ? {cache:"no-cache"} : {});
    if (!response.ok) throw new Error("论文数据读取失败（HTTP " + response.status + "）");
    return response.json();
  }
  async function manifest() {
    const data = await jsonFile("manifest.json");
    if (data.schema_version !== 1 || !data.groups?.length) throw new Error("论文目录为空或版本不受支持。");
    return data;
  }
  async function papers(group) {
    const rows = await jsonFile(group.file);
    if (!Array.isArray(rows) || rows.length !== group.count) throw new Error("论文数据与目录不一致，请刷新页面。");
    return rows;
  }
  return Object.freeze({manifest, papers});
})();
