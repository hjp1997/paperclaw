"use strict";
// Keep the initial same-origin session copy and release the opener reference.
window.opener = null;

(() => {
  const $ = id => document.getElementById(id), {el, link} = window.PaperClawUI;
  const account = window.PaperClawAccount;
  const library = window.PaperClawLibrary;
  const encoder = new TextEncoder();
  const maxPdfBytes = 25 * 1024 * 1024;
  const defaultModel = "deepseek-flash";
  const promptKey = "paperclaw:chat-prompts:" + new URL(".", location.href).pathname;
  const promptDialog = $("promptDialog");
  let editingPrompt = "";
  let paper, pdf, arxivPdf = "", reading = "", sourceVersion = 0;
  let messages = [], summaryMessages = [], controller, pending = "", chatError = "";

  function errorAt(id, message) {
    $(id).textContent = message;
    $(id).hidden = !message;
  }

  function controls() {
    const signedIn = Boolean(account.active());
    const busy = Boolean(controller || reading);
    $("chatConnection").textContent = signedIn ? "AI 账号 · 已登录" : "登录 AI 账号";
    $("chatModelField").hidden = !signedIn;
    $("chatModel").disabled = Boolean(controller);
    $("sendChat").disabled = !signedIn || !paper || busy || !$("chatQuestion").value.trim();
    $("choosePdf").disabled = $("removePdf").disabled = $("loadArxiv").disabled = busy;
  }

  function render() {
    const nodes = messages.map(message => {
      const item = el("div", "chat-message " + message.role);
      item.append(el("strong", "", message.role === "user" ? "你" : "AI"));
      if (message.role === "assistant" && window.PaperClawMarkdown) {
        const body = el("div", "chat-markdown");
        body.innerHTML = window.PaperClawMarkdown.render(message.content);
        item.append(body);
      } else item.append(el("p", "", message.content));
      return item;
    });
    if (controller) {
      const item = el("div", "chat-message user");
      item.append(el("strong", "", "你"), el("p", "", pending));
      nodes.push(item, el("p", "help", "正在回答…"));
    }
    const log = $("chatMessages");
    log.hidden = !nodes.length;
    log.replaceChildren(...nodes);
    $("stopChat").hidden = !controller;
    $("clearChat").hidden = !messages.length;
    $("clearChat").disabled = Boolean(controller) || !messages.length;
    $("chatQuestion").disabled = Boolean(controller);
    errorAt("chatError", chatError);
    controls();
    if (controller) log.scrollTop = log.scrollHeight;
    else if (nodes.length) log.scrollTop += nodes.at(-1).getBoundingClientRect().top - log.getBoundingClientRect().top;
  }

  function renderSource() {
    $("chatScope").textContent = reading || (pdf ? (pdf.arxiv ? "arXiv 全文 · " : "全文文字 · ") + pdf.name :
      paper?.abstract ? "标题与摘要" : "标题");
    $("loadArxiv").hidden = !arxivPdf || Boolean(pdf?.arxiv);
    $("removePdf").hidden = !pdf;
    $("removePdf").textContent = paper?.abstract ? "返回摘要" : "返回标题";
    $("arxivSourcePdf").hidden = !pdf?.arxiv;
    if (pdf?.arxiv) $("arxivSourcePdf").href = pdf.arxiv;
    $("pdfDetails").textContent = pdf ?
      "已提取 " + pdf.pages.filter(Boolean).length + "/" + pdf.pages.length + " 页文字。提问时发送文字，回答可引用 PDF 页码。" :
      "支持有文字层的 PDF，最多 25 MB、100 页。发送问题时，提取文字将提交给 DeepSeek。";
    controls();
  }

  function resetChat() {
    controller?.abort();
    controller = null;
    messages = [];
    pending = chatError = "";
    render();
  }

  function selectSource(next) {
    if (!pdf && next) summaryMessages = messages;
    pdf = next;
    messages = next ? [] : summaryMessages;
    pending = chatError = "";
    render();
    renderSource();
  }

  function fillQuestion(question) {
    if (controller) return;
    $("chatQuestion").value = question;
    controls();
    $("chatQuestion").focus();
  }

  function savedPrompts() {
    try {
      const rows = JSON.parse(localStorage.getItem(promptKey) || "[]");
      return Array.isArray(rows) ? rows.filter(row => typeof row?.id === "string" &&
        typeof row.label === "string" && row.label.trim() && row.label.length <= 32 &&
        typeof row.question === "string" && row.question.trim() && row.question.length <= 2000).slice(0, 20) : [];
    } catch {
      return [];
    }
  }

  function renderPrompts() {
    const container = $("customPrompts");
    const rows = savedPrompts();
    container.replaceChildren(...rows.map(row => {
      const chip = el("span", "prompt-chip");
      const apply = el("button", "", row.label), edit = el("button", "", "✎");
      apply.type = edit.type = "button";
      apply.title = row.question;
      edit.title = "编辑 " + row.label;
      edit.setAttribute("aria-label", edit.title);
      apply.onclick = () => fillQuestion(row.question);
      edit.onclick = () => openPrompt(row);
      chip.append(apply, edit);
      return chip;
    }));
    container.hidden = !rows.length;
  }

  function openPrompt(row) {
    editingPrompt = row?.id || "";
    $("promptTitle").textContent = row ? "编辑自定义问题" : "自定义问题";
    $("promptLabel").value = row?.label || "";
    $("promptText").value = row?.question || $("chatQuestion").value.trim();
    $("deletePrompt").hidden = !row;
    errorAt("promptError", "");
    promptDialog.showModal();
  }

  function writePrompts(rows) {
    try {
      localStorage.setItem(promptKey, JSON.stringify(rows));
      promptDialog.close();
      renderPrompts();
    } catch {
      errorAt("promptError", "浏览器未能保存问题，请检查网站的存储权限。");
    }
  }

  $("addPrompt").onclick = () => openPrompt();
  $("closePrompt").onclick = () => promptDialog.close();
  $("deletePrompt").onclick = () => writePrompts(savedPrompts().filter(row => row.id !== editingPrompt));
  $("promptForm").onsubmit = event => {
    event.preventDefault();
    const label = $("promptLabel").value.trim(), question = $("promptText").value.trim();
    if (!label || !question) return errorAt("promptError", "请填写问题名称和内容。");
    const rows = savedPrompts();
    const index = rows.findIndex(row => row.id === editingPrompt);
    if (index >= 0) rows[index] = {id:editingPrompt, label, question};
    else {
      if (rows.length >= 20) return errorAt("promptError", "最多可保存 20 个问题，请先删除一个。");
      rows.push({id:crypto.randomUUID(), label, question});
    }
    writePrompts(rows);
  };
  window.addEventListener("storage", event => {
    if (event.key === promptKey || event.key === null) renderPrompts();
  });
  renderPrompts();

  async function readPdf(file) {
    if (file.size > maxPdfBytes) throw new Error("PDF 超过 25 MB，请先压缩文件。");
    const root = new URL("./pdfjs/6.5.438/", location.href);
    const {getDocument, GlobalWorkerOptions} = await import(new URL("build/pdf.min.mjs", root));
    GlobalWorkerOptions.workerSrc = new URL("build/pdf.worker.min.mjs", root).href;
    const task = getDocument({
      data:new Uint8Array(await file.arrayBuffer()),
      cMapUrl:new URL("cmaps/", root).href,
      cMapPacked:true,
      standardFontDataUrl:new URL("standard_fonts/", root).href,
      useWasm:false,
      isEvalSupported:false
    });
    try {
      const doc = await task.promise;
      if (doc.numPages > 100) throw new Error("PDF 超过 100 页，请导入单篇论文或拆分文件。");
      const pages = [];
      let chars = 0;
      for (let number = 1; number <= doc.numPages; number++) {
        const page = await doc.getPage(number);
        const {items} = await page.getTextContent();
        const text = items.map(item => item.str === undefined ? "" : item.str + (item.hasEOL ? "\n" : " "))
          .join("").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim();
        chars += text.length;
        if (chars > 160000) throw new Error("提取文字超过 16 万字符，请导入单篇论文或拆分文件。");
        pages.push(text);
        page.cleanup();
      }
      if (chars < 20) throw new Error("未提取到足够文字。扫描版 PDF 可先做 OCR，再导入。");
      return pages;
    } finally {
      await task.destroy();
    }
  }

  async function downloadArxivPdf(url) {
    const response = await fetch(url, {
      credentials:"omit", redirect:"error", referrerPolicy:"no-referrer", signal:AbortSignal.timeout(35000)
    });
    if (!response.ok || !response.body || !response.headers.get("Content-Type")?.toLowerCase().startsWith("application/pdf")) {
      await response.body?.cancel();
      throw new Error("arXiv PDF 不可用");
    }
    const chunks = [];
    let size = 0;
    const reader = response.body.getReader();
    try {
      if (Number(response.headers.get("Content-Length")) > maxPdfBytes) throw new Error("PDF 超过 25 MB。");
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxPdfBytes) throw new Error("PDF 超过 25 MB。");
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return new Blob(chunks, {type:"application/pdf"});
  }

  async function loadPdf({getFile, name, arxiv = ""}) {
    if (reading || controller) return;
    reading = arxiv ? "正在下载 arXiv PDF…" : "正在提取 PDF 文字…";
    const version = sourceVersion;
    errorAt("pdfError", "");
    renderSource();
    try {
      const file = await getFile();
      if (version !== sourceVersion) return;
      reading = "正在提取 PDF 文字…";
      renderSource();
      const pages = await readPdf(file);
      if (version !== sourceVersion) return;
      selectSource({name, pages, arxiv});
    } catch (error) {
      if (version === sourceVersion) {
        const message = error.name === "PasswordException" ? "请先在本机解密 PDF，再导入。" :
          /^(PDF 超过|提取文字超过|未提取到)/.test(error.message) ? error.message :
          arxiv ? "暂时无法在线读取。可打开 arXiv 下载 PDF 后导入。" : "无法读取这份 PDF，请确认文件完整并重试。";
        errorAt("pdfError", message);
      }
    } finally {
      reading = "";
      renderSource();
    }
  }

  $("chatConnection").onclick = account.open;
  $("clearChat").onclick = resetChat;
  $("stopChat").onclick = () => controller?.abort();
  $("chatQuestion").oninput = controls;
  $("choosePdf").onclick = () => $("pdfInput").click();
  $("removePdf").onclick = () => {
    errorAt("pdfError", "");
    selectSource(null);
  };
  $("loadArxiv").onclick = () => {
    if (arxivPdf) loadPdf({arxiv:arxivPdf, name:new URL(arxivPdf).pathname.slice(5), getFile:() => downloadArxivPdf(arxivPdf)});
  };
  $("pdfInput").onchange = () => {
    const file = $("pdfInput").files[0];
    $("pdfInput").value = "";
    if (file) loadPdf({getFile:() => file, name:file.name});
  };
  for (const button of document.querySelectorAll("[data-question]")) button.onclick = () => fillQuestion(button.dataset.question);
  $("chatForm").onsubmit = async event => {
    event.preventDefault();
    const question = $("chatQuestion").value.trim();
    if (!paper || controller || reading || !question || !account.active()) return;
    const history = messages.slice(-24);
    const payload = {model:$("chatModel").value, title:paper.title, abstract:paper.abstract || "", question, history};
    if (pdf) payload.pdf_pages = pdf.pages;
    const limit = pdf ? 650000 : 100000;
    while (history.length && encoder.encode(JSON.stringify(payload)).byteLength > limit) history.splice(0, 2);
    const abort = new AbortController();
    controller = abort;
    const timer = setTimeout(() => abort.abort("timeout"), 90000);
    pending = question;
    chatError = "";
    render();
    try {
      const answer = await account.send(payload, abort.signal);
      if (abort.signal.aborted) return;
      messages.push({role:"user",content:question}, {role:"assistant",content:answer});
      $("chatQuestion").value = "";
    } catch (error) {
      // Signing out clears the active request and the local conversation.
      if (controller !== abort) return;
      chatError = abort.signal.aborted ? (abort.signal.reason === "timeout" ? "请求超时，请重试。" : "已停止本次回答。") :
        error instanceof TypeError ? "连接 AI 服务失败，请稍后重试。" : error.message;
    } finally {
      clearTimeout(timer);
      if (controller === abort) {
        controller = null;
        render();
      }
    }
  };

  async function addArxivLink(paper) {
    let url;
    try { url = await window.PaperClawArxiv.lookup(paper); } catch { /* Leave the manual search available. */ }
    const title = paper.title_text || paper.title;
    const search = "https://arxiv.org/search/?" + new URLSearchParams({query:title, searchtype:"title"});
    const anchor = link(url ? "arXiv ↗" : "搜索 arXiv ↗", url || search);
    anchor.id = "chatArxiv";
    $("chatLinks").append(anchor);
    if (url) {
      arxivPdf = url.replace("https://arxiv.org/abs/", "https://arxiv.org/pdf/");
      renderSource();
    }
  }

  window.addEventListener("pagehide", () => controller?.abort());

  (async () => {
    try {
      const params = new URLSearchParams(location.search);
      const manifest = await library.manifest();
      account.configure(manifest.auth, reset => {
        if (reset) {
          $("chatModel").value = defaultModel;
          if (!account.active()) {
            sourceVersion++;
            pdf = null;
            summaryMessages = [];
            $("chatQuestion").value = "";
            errorAt("pdfError", "");
          }
          resetChat();
          renderSource();
        }
        controls();
      });
      const group = manifest.groups.find(row => row.key === params.get("group"));
      if (group) paper = (await library.papers(group)).find(row => row.id === params.get("paper"));
      if (!paper) throw new Error("找不到这篇论文。请从论文列表重新打开讨论。");
      $("chatTitle").textContent = paper.title_text || paper.title;
      document.title = "PaperClaw · " + $("chatTitle").textContent;
      $("chatVenue").textContent = paper.conference + " " + paper.year;
      if (paper.publisher_url || paper.url) $("chatLinks").append(link("论文原文 ↗", paper.publisher_url || paper.url));
      if (paper.pdf_url) $("chatLinks").append(link("PDF ↗", paper.pdf_url));
      $("paperChat").hidden = false;
      $("chatLoading").hidden = true;
      renderSource();
      render();
      addArxivLink(paper);
    } catch (error) {
      $("chatLoading").textContent = error.message;
    }
  })();
})();
