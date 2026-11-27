"use strict";
window.PaperClawChat = (() => {
  const $ = id => document.getElementById(id), {el} = window.PaperClawUI;
  const account = window.PaperClawAccount;
  const threads = new Map();
  const defaultModel = "deepseek-flash";
  const modelOptions = new Set(Array.from($("chatModel").options, option => option.value));
  let current = null, controller = null;

  function errorAt(id, message) { $(id).textContent = message; $(id).hidden = !message; }
  function deepseekModel(model) { return modelOptions.has(model) ? model : defaultModel; }
  function connected() {
    const signedIn = Boolean(account.active());
    $("aiSettings").textContent = signedIn ? "AI 账号 · 已登录" : "登录 AI 账号";
    $("chatConnection").textContent = signedIn ? "AI 账号" : "登录 AI 账号";
    $("chatModelField").hidden = !signedIn;
    $("chatModel").disabled = Boolean(current?.busy);
    $("sendChat").disabled = !signedIn || !current || current.busy || !$("chatQuestion").value.trim();
  }
  function resetThreads() {
    if (controller) controller.abort();
    threads.clear();
    if (current) {
      current = newThread(current.paper);
      $("chatQuestion").value = "";
      render();
    }
  }
  function render() {
    if (!current) return;
    const nodes = current.messages.map(message => {
      const item = el("div", "chat-message " + message.role);
      item.append(el("strong", "", message.role === "user" ? "你" : "AI"), el("p", "", message.content));
      return item;
    });
    if (current.busy) {
      const pending = el("div", "chat-message user");
      pending.append(el("strong", "", "你"), el("p", "", current.pending));
      nodes.push(pending, el("p", "help", "正在回答…"));
    }
    if (!nodes.length) nodes.push(el("p", "help", "从研究问题、方法或证据开始。每篇论文拥有独立对话。"));
    $("chatMessages").replaceChildren(...nodes);
    $("stopChat").hidden = !current.busy;
    $("clearChat").disabled = current.busy;
    $("chatQuestion").disabled = current.busy;
    errorAt("chatError", current.error || "");
    connected();
    $("chatMessages").scrollTop = $("chatMessages").scrollHeight;
  }
  function newThread(paper) {
    const key = paper._key || paper.conference + "|" + paper.year + "|" + paper.id;
    if (!threads.has(key)) threads.set(key, {paper, messages:[], draft:"", busy:false, error:""});
    return threads.get(key);
  }
  function open(paper) {
    if (controller) controller.abort();
    current = newThread(paper);
    $("chatTitle").textContent = paper.title_text || paper.title;
    $("chatScope").textContent = paper.conference + " " + paper.year + " · " +
      (paper.abstract ? "依据标题与摘要 · 对话仅保留在本页" : "仅有标题，无法核实方法与结果 · 对话仅保留在本页");
    $("chatQuestion").value = current.draft;
    render();
    if (!$("paperChat").open) $("paperChat").showModal();
  }
  $("aiSettings").onclick = $("chatConnection").onclick = account.open;
  $("closePaperChat").onclick = () => $("paperChat").close();
  $("paperChat").addEventListener("close", () => { if (controller) controller.abort(); });
  $("stopChat").onclick = () => { if (controller) controller.abort(); };
  $("clearChat").onclick = () => { current.messages = []; current.error = ""; current.draft = ""; $("chatQuestion").value = ""; render(); };
  $("chatQuestion").oninput = () => { if (current) current.draft = $("chatQuestion").value; connected(); };
  for (const button of document.querySelectorAll("[data-question]")) button.onclick = () => {
    if (current?.busy) return;
    $("chatQuestion").value = current.draft = button.dataset.question; connected(); $("chatQuestion").focus();
  };
  $("chatForm").onsubmit = async event => {
    event.preventDefault();
    const target = current, question = $("chatQuestion").value.trim();
    if (!target || target.busy || !question || !account.active()) return;
    const paper = target.paper;
    const model = deepseekModel($("chatModel").value);
    const abort = new AbortController(); controller = abort;
    const timer = setTimeout(() => abort.abort("timeout"), 90000);
    target.busy = true; target.pending = question; target.error = ""; render();
    try {
      const answer = await account.send({model, title:paper.title, abstract:paper.abstract || "",
        question, history:target.messages}, abort.signal);
      if (abort.signal.aborted) return;
      target.messages.push({role:"user",content:question}, {role:"assistant",content:answer});
      target.draft = "";
      if (current === target) $("chatQuestion").value = "";
    } catch (error) {
      target.error = abort.signal.aborted ? (abort.signal.reason === "timeout" ? "请求超时，请手动重试。" : "已停止本次回答。") :
        error instanceof TypeError ? "连接 AI 服务失败，请稍后重试。" : error.message;
    } finally {
      clearTimeout(timer); if (controller === abort) controller = null;
      target.busy = false; target.pending = "";
      if (current === target) render();
    }
  };
  window.addEventListener("pagehide", () => {
    if (controller) controller.abort();
    threads.clear(); current = null;
    connected();
  });
  return Object.freeze({open, configureAccount(settings) {
    account.configure(settings, reset => {
      if (reset) {
        $("chatModel").value = defaultModel;
        resetThreads();
      }
      connected();
    });
  }});
})();
