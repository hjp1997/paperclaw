"use strict";
window.PaperClawArxiv = (() => {
  const cacheKey = "paperclaw:arxiv:" + new URL(".", location.href).pathname;
  const hosts = new Set(["arxiv.org", "www.arxiv.org", "export.arxiv.org"]);
  const doiPrefix = /^10\.48550\/arxiv\./i;
  const relationTypes = new Set(["IsPreprintOf", "IsVersionOf", "IsPreviousVersionOf", "IsIdenticalTo"]);

  function fromId(id) {
    return typeof id === "string" && /^(?:\d{4}\.\d{4,5}|[a-z][a-z.-]+\/\d{7})(?:v\d+)?$/i.test(id)
      ? "https://arxiv.org/abs/" + id : "";
  }

  function fromUrl(value) {
    try {
      const url = new URL(value);
      if (!hosts.has(url.hostname) || !["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port) return "";
      const path = url.pathname.match(/^\/(?:abs|pdf|html)\/(.+?)(?:\.pdf)?\/?$/i);
      return path ? fromId(path[1]) : "";
    } catch {
      return "";
    }
  }

  function direct(paper) {
    const doi = String(paper.doi || "").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
    const match = fromId(doi.replace(doiPrefix, ""));
    if (match && doiPrefix.test(doi)) return match;
    return [paper.arxiv_url, paper.official_url, paper.pdf_url, paper.url, paper.publisher_url, paper.abstract_url]
      .map(fromUrl).find(Boolean) || "";
  }

  function normalize(text) {
    return typeof text === "string" ? text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase() : "";
  }

  const titleKey = title => normalize(title).replace(/[^\p{L}\p{N}]+/gu, "");
  const authorKey = name => (normalize(name).replace(/\s+\d{4}$/, "").match(/[\p{L}\p{N}]+/gu) || []).sort().join(" ");

  function readCache() {
    try {
      const rows = JSON.parse(localStorage.getItem(cacheKey) || "[]");
      return Array.isArray(rows) ? rows.filter(row => row?.expires > Date.now()) : [];
    } catch {
      return [];
    }
  }

  function candidates(data, paper, doi) {
    const title = titleKey(paper.title_text || paper.title), author = authorKey(paper.authors?.[0]);
    const byDoi = new Set(), byTitle = new Set();
    for (const row of data) {
      const meta = row?.attributes;
      const id = String(meta?.doi || row?.id || "");
      if (!doiPrefix.test(id)) continue;
      const url = fromId(id.replace(doiPrefix, ""));
      if (!url) continue;
      if (doi && meta?.relatedIdentifiers?.some(relation => relationTypes.has(relation.relationType) &&
        relation.relatedIdentifierType === "DOI" && relation.relatedIdentifier?.toLowerCase() === doi)) byDoi.add(url);
      if (title && author && meta?.titles?.some(entry => titleKey(entry.title) === title) &&
        authorKey(meta.creators?.[0]?.name) === author) byTitle.add(url);
    }
    const matches = byDoi.size ? byDoi : byTitle;
    return matches.size === 1 ? [...matches][0] : "";
  }

  async function lookup(paper) {
    const recorded = direct(paper);
    if (recorded) return recorded;
    const title = (paper.title_text || paper.title || "").replace(/["\\\r\n]/g, " ").trim();
    if (!title) return "";
    const key = [paper.conference, paper.year, paper.id].join("|");
    const cached = readCache().find(row => row.key === key);
    if (cached) return fromUrl(cached.url);

    const rawDoi = String(paper.doi || "").trim().toLowerCase();
    const doi = /^10\.\d{4,9}\/[^\s"\\]+$/.test(rawDoi) ? rawDoi : "";
    const fields = [`titles.title:"${title.slice(0, 400)}"`];
    if (doi) fields.push(`relatedIdentifiers.relatedIdentifier:"${doi}"`);
    const query = "prefix:10.48550 AND (" + fields.join(" OR ") + ")";
    const params = new URLSearchParams({query, "page[size]":12});
    const response = await fetch("https://api.datacite.org/dois?" + params, {
      credentials:"omit", redirect:"error", referrerPolicy:"no-referrer", signal:AbortSignal.timeout(7000)
    });
    if (!response.ok) throw new Error("arXiv 查询暂不可用");
    const {data} = await response.json();
    if (!Array.isArray(data)) throw new Error("arXiv 查询结果格式异常");
    const url = candidates(data, paper, doi);
    try {
      const rows = readCache().filter(row => row.key !== key);
      rows.push({key, url, expires:Date.now() + 86400000});
      localStorage.setItem(cacheKey, JSON.stringify(rows.slice(-100)));
    } catch { /* A restricted browser can still show a successful lookup. */ }
    return url;
  }

  return Object.freeze({lookup});
})();
