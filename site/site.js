"use strict";
const $ = id => document.getElementById(id);
const {el, link, paperTitle} = window.PaperClawUI;
const account = window.PaperClawAccount;
const STORAGE_SCOPE = new URL(".", location.href).pathname;
const STORAGE_KEY = "paperclaw:papers:" + STORAGE_SCOPE;
const LEGACY_STORAGE_KEY = "paperclaw:collections:" + STORAGE_SCOPE;
const PAGE_SIZE_KEY = "paperclaw:page-size:" + STORAGE_SCOPE;
const FAVORITE_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*-[0-9]{4}\|[a-f0-9]{24}$/;
const selected = new Set(), chosenConferences = new Set(), expanded = new Set(), chosenCategories = new Set();
const cache = new Map(), paperIndex = new Map();
const sources = {openalex:"OpenAlex", openreview:"OpenReview", conference_site:"会议官网", paper_website:"论文官网",
  arxiv:"arXiv", acl_anthology:"ACL Anthology", acl_program:"ACL 官网", ieee:"IEEE", usenix:"USENIX",
  crossref:"Crossref", dblp:"DBLP", dblp_rdf:"DBLP"};
let manifest, papers = [], currentGroups = [], view = "all", page = 1, generation = 0, loading = false;
let pageSize = Number($("pageSize").value);
let saved = new Set(), favoriteOwner, favoriteLoaded = false, favoriteLoading = false, favoriteError = "";
let savedEdition = "", importingFavorites = false;
const pendingFavorites = new Set();
const chosenKeywords = new Set();
const regularLabels = new Set(["poster", "regular", "accept", "accept (regular)", "accept (poster)", "main", "main track", "research track", "full paper"]);
const genericWords = new Set(["paper", "propose", "proposed", "approach", "method", "methods", "model", "models", "learning", "using", "based", "results", "novel", "efficient", "framework", "data", "study", "analysis", "performance", "problem", "large", "neural", "deep", "training", "new", "via", "test", "general", "towards", "networks", "network"]);

function featured(paper) {
  return (paper.categories || []).some(label => label.trim() && !regularLabels.has(label.trim().toLowerCase()));
}

function paperKeywords(paper) {
  return [...new Set((paper.ai_analysis?.keyphrases || paper.keywords || []).map(word => word.trim().toLowerCase()).filter(word =>
    word.length > 2 && word.length <= 60 && !genericWords.has(word)))];
}

function renderCloud() {
  const cloud = $("wordCloud"), counts = new Map();
  const focusedKeyword = cloud.contains(document.activeElement) ? document.activeElement.dataset.keyword : "";
  const scrollTop = cloud.scrollTop;
  let covered = 0;
  for (const paper of filtered({ignoreKeywords:true})) {
    const words = paperKeywords(paper);
    if (words.length) covered++;
    for (const word of words) counts.set(word, (counts.get(word) || 0) + 1);
  }
  const terms = [...counts].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0,40);
  const shown = new Set(terms.map(([word]) => word));
  for (const word of chosenKeywords) if (!shown.has(word)) terms.push([word, counts.get(word) || 0]);
  const max = terms[0]?.[1] || 1;
  const buttons = terms.map(([word,count]) => {
    const button = el("button", "cloud-word weight-" + Math.round(4 * Math.log(count + 1) / Math.log(max + 1)));
    button.type = "button"; button.dataset.keyword = word; button.append(word, el("sup", "", count));
    button.setAttribute("aria-label", word + "，" + count + " 篇论文");
    button.setAttribute("aria-pressed", String(chosenKeywords.has(word)));
    button.onclick = () => toggleKeyword(word);
    return button;
  });
  cloud.replaceChildren(...buttons);
  if (!terms.length) cloud.append(el("p", "help", "当前范围暂无关键词。"));
  if (focusedKeyword) buttons.find(button => button.dataset.keyword === focusedKeyword)?.focus({preventScroll:true});
  cloud.scrollTop = scrollTop;
  $("cloudInfo").textContent = chosenKeywords.size ? "已选 " + chosenKeywords.size + " 项 · 匹配任一词" : covered + " 篇覆盖 · " + terms.length + " 个索引";
  $("clearCloud").hidden = !chosenKeywords.size;
}

function toggleKeyword(word) {
  if (chosenKeywords.has(word)) chosenKeywords.delete(word); else chosenKeywords.add(word);
  updateFilters();
}

function notice(text) {
  $("notice").textContent = text;
  $("notice").hidden = !text;
}

function readSaved() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== null) {
      const value = JSON.parse(raw);
      return {
        papers:new Set(Array.isArray(value.papers) ? value.papers.filter(key => typeof key === "string" && FAVORITE_KEY.test(key)) : []),
        legacyGroups:new Set(Array.isArray(value.legacy_groups) ? value.legacy_groups.filter(key => typeof key === "string") : [])
      };
    }
    const old = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY) || "[]");
    return {papers:new Set(), legacyGroups:new Set(Array.isArray(old) ? old.filter(key => typeof key === "string") : [])};
  } catch {
    return {papers:new Set(), legacyGroups:new Set()};
  }
}

function renderFavorites() {
  const isSaved = view === "saved", signedIn = Boolean(account.active());
  $("savedView").textContent = favoriteLoaded ? "我的收藏（" + saved.size + " 篇）" : "我的收藏";
  if (isSaved) {
    const counts = new Map();
    for (const key of saved) {
      const edition = key.split("|")[0];
      counts.set(edition, (counts.get(edition) || 0) + 1);
    }
    const options = manifest.groups.filter(group => counts.has(group.key));
    if (!options.some(group => group.key === savedEdition)) savedEdition = "";
    $("savedEdition").replaceChildren(new Option("全部收藏分组", ""), ...options.map(group =>
      new Option(group.conference + " " + group.year + " · " + counts.get(group.key), group.key)));
    $("savedEdition").value = savedEdition;
    $("savedEdition").hidden = !options.length;
    const local = readSaved();
    const hasOldGroups = manifest.groups.some(group => local.legacyGroups.has(group.key) && (counts.get(group.key) || 0) < group.count);
    $("importFavorites").hidden = !favoriteLoaded || !(hasOldGroups || [...local.papers].some(key => !saved.has(key)));
    $("importFavorites").disabled = importingFavorites || Boolean(pendingFavorites.size);
  } else {
    $("savedEdition").hidden = $("importFavorites").hidden = true;
  }
  $("retryFavorites").hidden = !signedIn || favoriteLoaded || !favoriteError || favoriteLoading;
  const status = favoriteError || (isSaved && favoriteLoading ? "正在同步收藏…" : "");
  $("favoriteStatus").textContent = status;
  $("favoriteStatus").hidden = !status;
}

function refreshFavoriteView() {
  renderFavorites();
  if (view === "saved") return loadPapers();
  render();
}

async function fetchFavorites() {
  const session = account.active();
  const changedOwner = session !== favoriteOwner;
  if (!changedOwner && favoriteLoading) return;
  favoriteOwner = session;
  if (changedOwner) {
    saved = new Set();
    pendingFavorites.clear();
    importingFavorites = false;
    if (view === "saved") selected.clear();
  }
  favoriteLoaded = false;
  favoriteLoading = Boolean(session);
  favoriteError = "";
  refreshFavoriteView();
  if (!session) return;
  const keys = new Set();
  try {
    let cursor = "";
    for (;;) {
      const params = {select:"paper_key", order:"paper_key", limit:500};
      if (cursor) params.paper_key = "gt." + cursor;
      const rows = await account.favorites(session, "GET", params);
      if (!Array.isArray(rows) || rows.some(row => typeof row.paper_key !== "string" || !FAVORITE_KEY.test(row.paper_key))) {
        throw new Error("收藏数据格式异常，请重试。");
      }
      for (const row of rows) keys.add(row.paper_key);
      if (rows.length < params.limit) break;
      const next = rows.at(-1).paper_key;
      if (next === cursor) throw new Error("收藏分页数据异常，请重试。");
      cursor = next;
    }
    if (session !== favoriteOwner) return;
    saved = keys;
    favoriteLoaded = true;
  } catch (error) {
    if (session === favoriteOwner) favoriteError = error.message;
  } finally {
    if (session === favoriteOwner) {
      favoriteLoading = false;
      refreshFavoriteView();
    }
  }
}

async function toggleFavorite(paper, button) {
  const session = account.active(), key = paper._key;
  if (!session) return account.open();
  if (!favoriteLoaded || pendingFavorites.has(key) || importingFavorites) return;
  pendingFavorites.add(key);
  button.disabled = true;
  const remove = saved.has(key);
  favoriteError = "";
  try {
    if (remove) await account.favorites(session, "DELETE", {paper_key:"eq." + key});
    else await account.favorites(session, "POST", {}, [key]);
    if (session !== favoriteOwner) return;
    if (remove) {
      saved.delete(key);
      if (view === "saved") selected.delete(key);
    } else saved.add(key);
  } catch (error) {
    if (session === favoriteOwner) favoriteError = error.message;
  } finally {
    if (session === favoriteOwner) {
      pendingFavorites.delete(key);
      const restoreFocus = document.activeElement === button;
      await refreshFavoriteView();
      if (restoreFocus) [...document.querySelectorAll(".favorite-star")].find(star => star.dataset.key === key)?.focus({preventScroll:true});
    }
  }
}

async function importFavorites() {
  const session = account.active();
  if (!session || !favoriteLoaded || importingFavorites || pendingFavorites.size) return;
  importingFavorites = true;
  favoriteError = "";
  render();
  try {
    const local = readSaved();
    const groups = manifest.groups.filter(group => local.legacyGroups.has(group.key));
    const results = await Promise.all(groups.map(collection));
    for (const paper of results.flat()) local.papers.add(paper._key);
    const keys = [...local.papers].filter(key => !saved.has(key));
    for (let i = 0; i < keys.length; i += 500) {
      const batch = keys.slice(i, i + 500);
      await account.favorites(session, "POST", {}, batch);
      if (session !== favoriteOwner) return;
      for (const key of batch) saved.add(key);
    }
  } catch (error) {
    if (session === favoriteOwner) favoriteError = error.message;
  } finally {
    if (session === favoriteOwner) {
      importingFavorites = false;
      refreshFavoriteView();
    }
  }
}

function groupsInScope() {
  const year = $("filterYear").value;
  const savedGroups = new Set([...saved].map(key => key.split("|")[0]));
  return manifest.groups.filter(group => (!year || String(group.year) === year) &&
    (view === "saved" ? savedGroups.has(group.key) && (!savedEdition || group.key === savedEdition) : chosenConferences.has(group.conference)));
}

async function collection(group) {
  if (cache.has(group.file)) return cache.get(group.file);
  const rows = await window.PaperClawLibrary.papers(group);
  const result = rows.map(paper => ({...paper, _key:group.key + "|" + paper.id}));
  cache.set(group.file, result);
  for (const paper of result) paperIndex.set(paper._key, paper);
  return result;
}

async function loadPapers() {
  notice("");
  const version = ++generation;
  currentGroups = groupsInScope();
  papers = [];
  page = 1;
  loading = true;
  renderGroups();
  render();
  try {
    const results = await Promise.all(currentGroups.map(collection));
    if (version !== generation) return;
    papers = results.flat().filter(p => view !== "saved" || saved.has(p._key));
    renderGroups();
    renderCategoryChoices();
    const topic = $("filterTopic").value;
    const topics = [...new Set(papers.flatMap(p => p.ai_analysis?.topics || []))].sort();
    $("filterTopic").replaceChildren(new Option("全部 AI Topic", ""), new Option("尚未分析", "__none__"),
      ...topics.map(id => new Option(manifest.topics?.[id] || id, id)));
    if ([...$("filterTopic").options].some(option => option.value === topic)) $("filterTopic").value = topic;
  } catch (error) {
    if (version === generation) notice(error.message);
  } finally {
    if (version === generation) { loading = false; render(); }
  }
}

function updateFilters() {
  page = 1;
  render();
}

function updateCategorySummary() {
  $("categorySummary").textContent = chosenCategories.size ? "分类（" + chosenCategories.size + "）" : "全部分类";
  $("clearCategories").disabled = !chosenCategories.size;
}

function renderCategoryChoices() {
  const labels = [...new Set(papers.flatMap(p => p.categories || []))].sort();
  const options = [["__featured__", "特别分类"], ["__none__", "暂无分类标签"], ...labels.map(label => [label, label])];
  const available = new Set(options.map(([value]) => value));
  for (const category of chosenCategories) if (!available.has(category)) chosenCategories.delete(category);
  $("categoryChoices").replaceChildren(...options.map(([value, name]) => {
    const label = el("label"), box = el("input");
    box.type = "checkbox";
    box.checked = chosenCategories.has(value);
    box.onchange = () => {
      if (box.checked) chosenCategories.add(value); else chosenCategories.delete(value);
      updateCategorySummary();
      updateFilters();
    };
    label.append(box, name);
    return label;
  }));
  updateCategorySummary();
}

function filtered({ignoreKeywords = false} = {}) {
  const text = $("search").value.trim().toLowerCase(), topic = $("filterTopic").value;
  const categories = [...chosenCategories];
  return papers.filter(p => (!categories.length || categories.some(category =>
      category === "__featured__" ? featured(p) : category === "__none__" ? !p.categories?.length : p.categories?.includes(category))) &&
    (!topic || (topic === "__none__" ? !p.ai_analysis : p.ai_analysis?.topics.includes(topic))) &&
    (ignoreKeywords || !chosenKeywords.size || paperKeywords(p).some(word => chosenKeywords.has(word))) &&
    (!text || [p.title, p.title_text, p.abstract, p.doi, ...p.authors, ...p.keywords,
      ...(p.ai_analysis?.topics || []).map(id => manifest.topics?.[id] || id),
      ...(p.ai_analysis?.keyphrases || []),
      ...["problem", "method", "results"].map(field => p.ai_analysis?.[field] || "")].join(" ").toLowerCase().includes(text)));
}

function renderGroups() {
  if (view === "saved") {
    $("groups").replaceChildren();
    return;
  }
  $("groups").replaceChildren(...currentGroups.map(group => {
    const row = el("div", "collection-row");
    row.append(el("span", "collection-name", group.conference + " " + group.year),
      el("span", "collection-count", group.count + " 篇 · " + group.abstract_count + " 篇有摘要" +
        (group.analysis_count ? " · " + group.analysis_count + " 篇已分析" : "")));
    return row;
  }));
  if (view === "all") {
    const year = $("filterYear").value;
    const published = new Set(manifest.groups.map(group => group.key));
    for (const state of manifest.collection_status || []) {
      if (!chosenConferences.has(state.conference) || (year && String(state.year) !== year) || published.has(state.key)) continue;
      const labels = {unavailable:"尚未收录",failed:"暂未采集成功",pending:"待采集",available:"数据待发布"};
      const row = el("div", "collection-row collection-pending");
      row.append(el("span", "collection-name", state.conference + " " + state.year), el("span", "collection-count", labels[state.status] || "待采集"));
      if (state.reason) row.append(el("span", "collection-count", state.reason));
      $("groups").append(row);
    }
  }
}

function paperCard(p) {
  const card = el("article", "paper"), top = el("div", "paper-top");
  const choose = el("label", "paper-select"), input = el("input");
  input.type = "checkbox";
  input.checked = selected.has(p._key);
  input.setAttribute("aria-label", "选择论文 " + (p.title_text || p.title));
  input.onchange = () => {
    if (input.checked) selected.add(p._key); else selected.delete(p._key);
    renderSelection(filtered());
  };
  choose.append(input, "选择");
  top.append(choose, el("span", "tag", p.conference), el("span", "", p.year), el("span", "tag source", sources[p.source] || p.source));
  for (const category of p.categories || []) {
    const tag = link(category, p.category_sources?.[category]);
    tag.className = "distinction";
    top.append(tag);
  }
  const isFavorite = saved.has(p._key), star = el("button", "favorite-star", isFavorite ? "★" : "☆");
  star.type = "button";
  star.dataset.key = p._key;
  star.setAttribute("aria-label", (isFavorite ? "取消收藏 " : "收藏 ") + (p.title_text || p.title));
  star.setAttribute("aria-pressed", String(isFavorite));
  star.title = isFavorite ? "取消收藏" : "收藏";
  star.disabled = Boolean(account.active()) && (!favoriteLoaded || importingFavorites || pendingFavorites.has(p._key));
  star.onclick = () => toggleFavorite(p, star);
  top.append(star);
  card.append(top, paperTitle(p), el("p", "authors", p.authors.join(" · ")));
  const keywords = el("div", "keywords");
  const indexKeywords = new Set(paperKeywords(p));
  for (const word of p.ai_analysis?.keyphrases || p.keywords) {
    const keyword = word.trim().toLowerCase();
    const clickable = indexKeywords.has(keyword);
    const chip = el(clickable ? "button" : "span", "keyword", word);
    if (clickable) {
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(chosenKeywords.has(keyword)));
      chip.onclick = () => toggleKeyword(keyword);
    }
    keywords.append(chip);
  }
  card.append(keywords);
  if (p.ai_analysis) {
    const topics = el("div", "ai-topics");
    topics.setAttribute("aria-label", "AI Topic");
    for (const id of p.ai_analysis.topics) {
      const chip = el("button", "ai-topic", manifest.topics?.[id] || id);
      chip.type = "button";
      chip.title = "按此 AI Topic 筛选" + (p.ai_analysis.topic_evidence?.[id] ? " · " + p.ai_analysis.topic_evidence[id] : "");
      chip.onclick = () => { $("filterTopic").value = id; updateFilters(); };
      topics.append(chip);
    }
    card.append(topics);
  }
  const bottom = el("div", "paper-bottom");
  if (p.publisher_url || p.url) bottom.append(link("论文页面 ↗", p.publisher_url || p.url));
  if (p.pdf_url) bottom.append(link("PDF ↗", p.pdf_url));
  if (p.dblp_url) bottom.append(link("DBLP ↗", p.dblp_url));
  const chat = el("a", "paper-chat", "与 AI 讨论 ↗");
  chat.href = "./chat.html?" + new URLSearchParams({group:p._key.split("|")[0], paper:p.id});
  chat.target = "_blank";
  // The same-origin discussion tab starts with a copy of the sign-in session.
  chat.rel = "opener";
  bottom.append(chat);
  card.append(bottom);
  if (p.abstract) {
    const detail = el("details", "abstract");
    detail.open = expanded.has(p._key);
    detail.addEventListener("toggle", () => {
      if (detail.open) expanded.add(p._key); else expanded.delete(p._key);
    });
    detail.append(el("summary", "", "摘要 · " + (sources[p.abstract_source] || p.abstract_source || p.source)),
      el("p", "abstract-preview", p.abstract));
    if (p.abstract_url) detail.append(link("摘要来源 ↗", p.abstract_url));
    card.append(detail);
  } else card.append(el("p", "help", "摘要待补全"));
  if (p.ai_analysis) {
    const analysis = el("details", "ai-analysis"), key = p._key + "|analysis";
    analysis.open = expanded.has(key);
    analysis.addEventListener("toggle", () => {
      if (analysis.open) expanded.add(key); else expanded.delete(key);
    });
    analysis.append(el("summary", "", "AI 总结 · 摘要级"));
    const content = el("dl");
    for (const [field, label] of [["problem", "研究问题"], ["method", "方法"], ["results", "结果"]]) {
      content.append(el("dt", "", label), el("dd", "", p.ai_analysis[field]));
    }
    analysis.append(content, el("p", "help", p.ai_analysis.provider + " · " + p.ai_analysis.model + " · " +
      new Date(p.ai_analysis.generated_at).toLocaleDateString("zh-CN")));
    card.append(analysis);
  }
  return card;
}

function renderSelection(rows) {
  $("selectionInfo").textContent = selected.size ? "已勾选 " + selected.size + " 篇，导出所选论文" : "导出筛选的 " + rows.length + " 篇";
  $("clearSelection").disabled = !selected.size;
  $("selectFiltered").disabled = loading || !rows.length || rows.every(p => selected.has(p._key));
  document.querySelectorAll("[data-export]").forEach(button => button.disabled = !selected.size && !rows.length);
}

function render() {
  const rows = filtered(), pages = Math.max(1, Math.ceil(rows.length / pageSize));
  page = Math.min(page, pages);
  const start = (page - 1) * pageSize;
  $("visibleCount").textContent = rows.length;
  $("loading").textContent = loading ? "正在读取论文数据…" : "";
  $("pageInfo").textContent = rows.length ? "显示 " + (start + 1) + "–" + Math.min(start + pageSize, rows.length) + " / " + rows.length : "";
  $("pageNumber").textContent = page + " / " + pages;
  $("prev").disabled = page === 1;
  $("next").disabled = page === pages;
  renderSelection(rows);
  if (manifest) {
    renderCloud();
    renderFavorites();
  }
  const cards = [];
  let previousEdition = "";
  for (const paper of rows.slice(start, start + pageSize)) {
    const edition = paper._key.split("|")[0];
    if (view === "saved" && edition !== previousEdition) cards.push(el("h3", "favorite-edition", paper.conference + " " + paper.year));
    previousEdition = edition;
    cards.push(paperCard(paper));
  }
  if (!cards.length) {
    let empty = "没有匹配的论文，请调整会议或筛选条件。";
    if (loading) empty = "正在读取论文数据…";
    else if (view === "saved") empty = !account.active() ? "登录后查看收藏。" :
      favoriteLoading ? "正在同步收藏…" : !favoriteLoaded ? "暂时无法读取账号收藏。" :
      saved.size ? "当前筛选范围内没有收藏论文。" : "点击论文卡片上的星标收藏。";
    cards.push(el("div", "empty", empty));
  }
  $("papers").replaceChildren(...cards);
}

function conferenceTree() {
  const available = new Set(manifest.groups.map(g => g.conference));
  for (const state of manifest.collection_status || []) available.add(state.conference);
  const venues = manifest.catalog.filter(venue => available.has(venue.name));
  for (const area of [...new Set(venues.map(v => v.category))]) {
    const group = el("details", "venue-group");
    group.open = true;
    group.append(el("summary", "", area));
    const children = el("div", "venue-children");
    for (const venue of venues.filter(v => v.category === area)) {
      const label = el("label", "venue-leaf"), box = el("input");
      box.type = "checkbox"; box.value = venue.name; box.checked = chosenConferences.has(venue.name);
      box.onchange = () => {
        if (box.checked) chosenConferences.add(venue.name); else chosenConferences.delete(venue.name);
        if (view !== "all") setView("all"); else loadPapers();
      };
      const count = manifest.groups.filter(g => g.conference === venue.name).reduce((sum, g) => sum + g.count, 0);
      label.append(box, venue.name, el("span", "venue-count", count || "待收录"));
      children.append(label);
    }
    group.append(children);
    $("conferenceChoices").append(group);
  }
}

function setView(next) {
  view = next; savedEdition = ""; selected.clear(); chosenKeywords.clear(); $("search").value = ""; $("filterYear").value = ""; $("filterTopic").value = "";
  chosenCategories.clear();
  $("filterCategory").open = false;
  updateCategorySummary();
  $("allView").setAttribute("aria-pressed", String(view === "all"));
  $("savedView").setAttribute("aria-pressed", String(view === "saved"));
  loadPapers();
}

function exportRows(rows, format) {
  const clean = rows.map(p => Object.fromEntries(Object.entries(p).filter(([key]) => !key.startsWith("_"))));
  if (format === "json") return JSON.stringify(clean, null, 2);
  if (format === "csv") {
    const cell = value => {
      if (Array.isArray(value)) value = value.join("; ");
      else if (value && typeof value === "object") value = JSON.stringify(value);
      value = String(value ?? "");
      if (/^\s*[=+\-@]/.test(value)) value = "'" + value;
      return '"' + value.replaceAll('"', '""') + '"';
    };
    const fields = manifest.export_fields;
    const csvRow = row => ({...row, topics:(row.ai_analysis?.topics || []).map(id => manifest.topics?.[id] || id),
      ai_keyphrases:row.ai_analysis?.keyphrases,
      ai_problem:row.ai_analysis?.problem, ai_method:row.ai_analysis?.method,
      ai_results:row.ai_analysis?.results, ai_model:row.ai_analysis?.model});
    return "\uFEFF" + [fields.map(cell).join(","), ...clean.map(csvRow).map(row => fields.map(field => cell(row[field])).join(","))].join("\r\n") + "\r\n";
  }
  const escape = value => String(value ?? "").replace(/[\\\x60*_[\]<>#|]/g, "\\$&");
  const sections = clean.map(p => {
    const labels = Object.entries(p.category_sources || {}).map(([label, url]) => "- " + escape(label) + " · " + escape(url)).join("\n");
    return [
      "## " + escape(p.title_text || p.title), "",
      "- 会议 · " + escape(p.conference) + " " + p.year,
      "- 作者 · " + escape(p.authors.join("; ")),
      "- DOI · " + escape(p.doi),
      "- 关键词 · " + escape(p.keywords.join("; ")),
      "- 论文 · " + escape(p.url),
      "- 摘要来源 · " + escape(p.abstract_source) + " " + escape(p.abstract_url),
      labels, "", escape(p.abstract) || "摘要待补全", "",
      ...(p.ai_analysis ? ["### AI 总结 · 摘要级", "",
        "- Topic · " + p.ai_analysis.topics.map(id => escape(manifest.topics?.[id] || id)).join("; "),
        "- 研究关键词 · " + (p.ai_analysis.keyphrases || []).map(escape).join("; "),
        "- 研究问题 · " + escape(p.ai_analysis.problem), "- 方法 · " + escape(p.ai_analysis.method),
        "- 结果 · " + escape(p.ai_analysis.results),
        "- 模型 · " + escape(p.ai_analysis.provider + " / " + p.ai_analysis.model), ""] : [])
    ].join("\n");
  });
  return "# 会议论文\n\n共 " + clean.length + " 篇。\n\n" + sections.join("\n");
}

async function exportFile(format) {
  const rows = selected.size ? [...selected].map(key => paperIndex.get(key)).filter(Boolean) : filtered();
  if (!rows.length) return;
  const mime = {csv:"text/csv", md:"text/markdown", json:"application/json"}[format];
  const name = (view === "saved" ? "paperclaw-favorites-" : "paperclaw-") + new Date().toISOString().slice(0, 10) + "." + format;
  try {
    const content = exportRows(rows, format);
    const handle = window.showSaveFilePicker ? await window.showSaveFilePicker({
      suggestedName:name, types:[{description:format.toUpperCase(), accept:{[mime]:["." + format]}}]
    }) : null;
    const blob = new Blob([content], {type:mime + ";charset=utf-8"});
    if (handle) {
      const writer = await handle.createWritable();
      await writer.write(blob); await writer.close();
    } else {
      const url = URL.createObjectURL(blob), anchor = el("a");
      anchor.href = url; anchor.download = name; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    notice("已导出 " + rows.length + " 篇论文。");
  } catch (error) {
    if (error.name !== "AbortError") notice("导出失败：" + error.message);
  }
}

$("allView").onclick = () => setView("all");
$("savedView").onclick = () => account.active() ? setView("saved") : account.open();
$("retryFavorites").onclick = fetchFavorites;
$("importFavorites").onclick = importFavorites;
$("savedEdition").onchange = () => { savedEdition = $("savedEdition").value; selected.clear(); loadPapers(); };
$("pageSize").onchange = () => {
  pageSize = Number($("pageSize").value);
  try { localStorage.setItem(PAGE_SIZE_KEY, String(pageSize)); } catch { /* Use this page's choice. */ }
  updateFilters();
};
$("filterYear").onchange = () => loadPapers();
$("clearCloud").onclick = () => { chosenKeywords.clear(); updateFilters(); };
$("clearCategories").onclick = () => {
  chosenCategories.clear();
  $("categoryChoices").querySelectorAll("input:checked").forEach(box => box.checked = false);
  $("categorySummary").focus();
  updateCategorySummary();
  updateFilters();
};
$("filterCategory").addEventListener("keydown", event => {
  if (event.key === "Escape" && $("filterCategory").open) {
    $("filterCategory").open = false;
    $("categorySummary").focus();
  }
});
for (const type of ["pointerdown", "focusin"]) document.addEventListener(type, event => {
  if (!$("filterCategory").contains(event.target)) $("filterCategory").open = false;
});
for (const id of ["search", "filterTopic"]) $(id).addEventListener("input", updateFilters);
$("selectFiltered").onclick = () => { for (const paper of filtered()) selected.add(paper._key); render(); };
$("clearSelection").onclick = () => { selected.clear(); render(); };
$("prev").onclick = () => { page--; render(); };
$("next").onclick = () => { page++; render(); };
document.querySelectorAll("[data-export]").forEach(button => button.onclick = () => exportFile(button.dataset.export));
$("aiSettings").onclick = account.open;

(async () => {
  try {
    manifest = await window.PaperClawLibrary.manifest();
    account.configure(manifest.auth, () => {
      $("aiSettings").textContent = account.active() ? "账号 · 已登录" : "登录账号";
      fetchFavorites();
    });
    const initialGroup = manifest.groups.find(group => group.conference === "INFOCOM") ||
      manifest.groups.find(group => group.abstract_count > 0) || manifest.groups[0];
    chosenConferences.add(initialGroup.conference);
    conferenceTree();
    try {
      const preferred = Number(localStorage.getItem(PAGE_SIZE_KEY));
      if ([10, 20, 50].includes(preferred)) {
        pageSize = preferred;
        $("pageSize").value = String(preferred);
      }
    } catch { /* Use the default. */ }
    $("filterYear").replaceChildren(new Option("全部年份", ""),
      ...[...new Set([...manifest.groups, ...(manifest.collection_status || [])].map(g => g.year))].sort((a, b) => b - a).map(year => new Option(year, year)));
    $("updated").textContent = "数据更新于 " + new Date(manifest.updated_at).toLocaleString("zh-CN");
    await loadPapers();
  } catch (error) {
    $("loading").textContent = ""; notice(error.message);
  }
})();
