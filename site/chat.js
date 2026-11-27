"use strict";
// Keep the initial same-origin session copy and release the opener reference.
window.opener = null;

(() => {
  const $ = id => document.getElementById(id), {el, link} = window.PaperClawUI;
  const account = window.PaperClawAccount;
  const library = window.PaperClawLibrary;
  const encoder = new TextEncoder();
  const defaultModel = "deepseek-flash";
  let paper, pdf, reading = false, sourceVersion = 0;
  let messages = [], controller, pending = "", chatError = "";

  function errorAt(id, message) {
    $(id).textContent = message;
    $(id).hidden = !message;
  }

  function controls() {
    const signedIn = Boolean(account.active());
    $("chatConnection").textContent = signedIn ? "AI 账号 · 已登录" : "登录 AI 账号";
    $("chatModelField").hidden = !signedIn;
    $("chatModel").disabled = Boolean(controller);
    $("sendChat").disabled = !signedIn || !paper || Boolean(controller) || reading || !$("chatQuestion").value.trim();
    $("choosePdf").disabled = $("removePdf").disabled = Boolean(controller) || reading;
  }

  function render() {
    const nodes = messages.map(message => {
      const item = el("div", "chat-message " + message.role);
      item.append(el("strong", "", message.role === "user" ? "你" : "AI"), el("p", "", message.content));
      return item;
    });
    if (controller) {
      const item = el("div", "chat-message user");
      item.append(el("strong", "", "你"), el("p", "", pending));
      nodes.push(item, el("p", "help", "正在回答…"));
    }
    if (!nodes.length) nodes.push(el("p", "help", "输入问题，或从下方选择一个阅读方向。"));
    $("chatMessages").replaceChildren(...nodes);
    $("stopChat").hidden = !controller;
    $("clearChat").disabled = Boolean(controller) || !messages.length;
    $("chatQuestion").disabled = Boolean(controller);
    errorAt("chatError", chatError);
    controls();
    $("chatMessages").scrollTop = $("chatMessages").scrollHeight;
  }

  function renderSource() {
    $("chatScope").textContent = reading ? "正在提取 PDF 文字…" :
      pdf ? "全文文字 · " + pdf.name : paper?.abstract ? "标题与摘要" : "标题";
    $("removePdf").hidden = !pdf;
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

  async function readPdf(file) {
    if (file.size > 25 * 1024 * 1024) throw new Error("PDF 超过 25 MB，请先压缩文件。");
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

  $("chatConnection").onclick = account.open;
  $("clearChat").onclick = resetChat;
  $("stopChat").onclick = () => controller?.abort();
  $("chatQuestion").oninput = controls;
  $("choosePdf").onclick = () => $("pdfInput").click();
  $("removePdf").onclick = () => {
    pdf = null;
    errorAt("pdfError", "");
    resetChat();
    renderSource();
  };
  $("pdfInput").onchange = async () => {
    const file = $("pdfInput").files[0];
    $("pdfInput").value = "";
    if (!file || reading || controller) return;
    reading = true;
    const version = sourceVersion;
    errorAt("pdfError", "");
    renderSource();
    try {
      const pages = await readPdf(file);
      if (version !== sourceVersion) return;
      pdf = {name:file.name, pages};
      resetChat();
    } catch (error) {
      if (version === sourceVersion) {
        const message = error.name === "PasswordException" ? "请先在本机解密 PDF，再导入。" :
          /^(PDF 超过|提取文字超过|未提取到)/.test(error.message) ? error.message : "无法读取这份 PDF，请确认文件完整并重试。";
        errorAt("pdfError", message);
      }
    } finally {
      reading = false;
      renderSource();
    }
  };
  for (const button of document.querySelectorAll("[data-question]")) button.onclick = () => {
    if (controller) return;
    $("chatQuestion").value = button.dataset.question;
    controls();
    $("chatQuestion").focus();
  };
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
    } catch (error) {
      $("chatLoading").textContent = error.message;
    }
  })();
})();
