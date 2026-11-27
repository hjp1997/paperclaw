"use strict";
window.PaperClawAccount = (() => {
  const $ = id => document.getElementById(id);
  const dialog = $("aiAccountDialog");
  const errors = {
    login_required:"登录已过期，请重新登录。",
    account_not_enabled:"此账号尚未开通 AI，请联系管理员。",
    account_limit:"此账号已达到调用上限，请稍后再试。",
    provider_balance:"此账号的 AI 服务余额不足。",
    provider_error:"AI 服务暂时未能完成请求。",
    unsupported_model:"请选择 Flash 或 Pro。",
    bad_request:"论文或对话内容过长或格式无效，请清空对话后重试。"
  };
  let config, session, onChange, storageKey, signOutChannel, expiryTimer;
  let signingIn = false;

  function setError(text = "") {
    $("accountError").hidden = !text;
    $("accountError").textContent = text;
  }

  function active() {
    return session?.expiresAt > Date.now() ? session : null;
  }

  function update() {
    const signedIn = active();
    $("aiAccountForm").hidden = Boolean(signedIn);
    $("accountSignedIn").hidden = !signedIn;
    $("accountEmailText").textContent = signedIn?.email || "";
    $("accountSignIn").disabled = !config || signingIn;
  }

  function setSession(next) {
    clearTimeout(expiryTimer);
    session = next;
    if (next) expiryTimer = setTimeout(() => setSession(null), Math.max(0, next.expiresAt - Date.now()));
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
    } catch { /* Private browsing can restrict session storage. */ }
    update();
    onChange?.(true);
  }

  function configure(settings, change) {
    if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(settings?.url) ||
        !/^sb_publishable_[A-Za-z0-9_-]+$/.test(settings?.publishable_key)) return;
    config = settings;
    onChange = change;
    storageKey = "paperclaw:auth:" + new URL(".", location.href).pathname + ":" + config.url;
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      if (saved?.expiresAt > Date.now() && typeof saved.token === "string") {
        session = {...saved, id:saved.id || crypto.randomUUID()};
        sessionStorage.setItem(storageKey, JSON.stringify(session));
      } else sessionStorage.removeItem(storageKey);
    } catch { /* Keep the tab usable without storage. */ }
    if ("BroadcastChannel" in window) {
      signOutChannel = new BroadcastChannel(storageKey);
      signOutChannel.onmessage = event => {
        if (session && event.data === session.id) setSession(null);
      };
    }
    if (session) expiryTimer = setTimeout(() => setSession(null), Math.max(0, session.expiresAt - Date.now()));
    update();
    onChange?.(false);
  }

  function call(path, {method = "GET", token, payload, signal, prefer} = {}) {
    const headers = {apikey:config.publishable_key};
    if (token) headers.Authorization = "Bearer " + token;
    if (payload) headers["Content-Type"] = "application/json";
    if (prefer) headers.Prefer = prefer;
    return fetch(config.url + path, {method, headers, body:payload ? JSON.stringify(payload) : undefined,
      credentials:"omit", redirect:"error", referrerPolicy:"no-referrer", cache:"no-store", signal});
  }

  function open() {
    $("accountPassword").value = "";
    setError(config ? "" : "此站点尚未配置 AI 登录。");
    update();
    if (!dialog.open) dialog.showModal();
  }

  $("aiAccountForm").onsubmit = async event => {
    event.preventDefault();
    if (!config || signingIn) return;
    signingIn = true;
    $("accountSignIn").disabled = true;
    const email = $("accountEmail").value.trim().toLowerCase();
    const password = $("accountPassword").value;
    $("accountPassword").value = "";
    setError();
    try {
      const response = await call("/auth/v1/token?grant_type=password", {method:"POST", payload:{email,password}, signal:AbortSignal.timeout(15000)});
      if (!response.ok) {
        setError(response.status === 429 ? "尝试次数过多，请稍后登录。" : response.status >= 500 ? "登录服务暂时不可用。" : "邮箱或密码有误，或账号尚未启用。");
        return;
      }
      const {access_token:token, expires_in:expiresIn} = await response.json();
      if (typeof token !== "string" || !Number.isFinite(expiresIn) || expiresIn <= 0) throw new Error();
      const access = await call("/functions/v1/paperclaw-chat", {token, signal:AbortSignal.timeout(15000)});
      if (!access.ok) {
        setError(access.status === 403 ? errors.account_not_enabled : "暂时无法确认 AI 访问权限。");
        await call("/auth/v1/logout?scope=local", {method:"POST", token, signal:AbortSignal.timeout(5000)}).catch(() => {});
        return;
      }
      if (!dialog.open) {
        await call("/auth/v1/logout?scope=local", {method:"POST", token, signal:AbortSignal.timeout(5000)}).catch(() => {});
        return;
      }
      setSession({id:crypto.randomUUID(), email, token, expiresAt:Date.now() + Math.min(expiresIn, 3600) * 1000});
      dialog.close();
    } catch { setError("暂时无法连接登录服务，请稍后再试。"); }
    finally { signingIn = false; $("accountSignIn").disabled = false; }
  };

  $("accountSignOut").onclick = async () => {
    const token = session?.token;
    if (session?.id) signOutChannel?.postMessage(session.id);
    setSession(null);
    dialog.close();
    if (token) await call("/auth/v1/logout?scope=local", {method:"POST", token, signal:AbortSignal.timeout(5000)}).catch(() => {});
  };
  $("closeAiAccount").onclick = () => dialog.close();
  dialog.addEventListener("close", () => { $("accountPassword").value = ""; });

  async function send(payload, signal) {
    const signedIn = active();
    if (!signedIn) throw new Error(errors.login_required);
    const response = await call("/functions/v1/paperclaw-chat", {method:"POST", token:signedIn.token, payload, signal});
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && session === signedIn) setSession(null);
    if (!response.ok) throw new Error(errors[data.code] || (response.status === 401 ? errors.login_required : "AI 服务暂时不可用。"));
    if (typeof data.content !== "string" || !data.content.trim()) throw new Error("AI 服务未返回有效回答。");
    return data.content + (data.truncated ? "\n\n（回答达到长度限制，可继续追问。）" : "");
  }

  async function favorites(sessionRef, method, params, paperKeys) {
    if (!sessionRef || sessionRef !== active()) throw new Error(errors.login_required);
    const payload = paperKeys?.map(paper_key => ({paper_key}));
    const response = await call("/rest/v1/paperclaw_favorites?" + new URLSearchParams(params), {
      method, token:sessionRef.token, payload, signal:AbortSignal.timeout(12000),
      prefer:method === "POST" ? "missing=default,resolution=ignore-duplicates,return=minimal" : "return=minimal"
    });
    if (response.status === 401 && session === sessionRef) {
      setSession(null);
      throw new Error(errors.login_required);
    }
    if (!response.ok) throw new Error("收藏同步失败，请稍后再试。");
    return method === "GET" ? response.json() : undefined;
  }

  return Object.freeze({configure, active, open, send, favorites});
})();
