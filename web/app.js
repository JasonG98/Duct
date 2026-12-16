"use strict";

const ADMIN_TOKEN = "__ADMIN_TOKEN__";
const DELAY_URL = "https://www.gstatic.com/generate_204";
const DELAY_TIMEOUT_MS = 5000;
const DELAY_CONCURRENCY = 4;
const PAGE_NAMES = ["overview", "proxies", "settings", "themes"];
const HTML_ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const groupsElement = document.getElementById("groups");
const state = {
  status: null,
  mode: "rule",
  modeSwitching: false,
  modeRefreshing: false,
  proxies: {},
  proxiesSnapshot: "",
  search: "",
  delays: {},
  open: readStorage("duct-open", {}),
  proxyError: "",
  traffic: null,
  trafficPending: false,
  proxyPending: false,
  rules: "",
  ruleFilter: "",
  ruleSaving: false,
  subscription: null,
  subscriptionSaving: false,
};
let toastTimer;
let renderedMode = null;

function debounce(callback, delay = 120) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => callback(...args), delay);
  };
}

function readStorage(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || "null") || fallback; }
  catch { return fallback; }
}

function writeStorage(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 隐私模式下仅不持久化 */ }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => HTML_ENTITIES[character]);
}

function updateSegmentIndicator(container) {
  if (!container) return;
  const active = container.querySelector("[aria-current='page'], [aria-pressed='true']");
  if (!active) return;
  container.style.setProperty("--indicator-x", `${active.offsetLeft}px`);
  container.style.setProperty("--indicator-width", `${active.offsetWidth}px`);
  container.classList.add("indicator-ready");
}

function updateSegmentIndicators() {
  for (const container of document.querySelectorAll(".nav, .mode-switch")) updateSegmentIndicator(container);
}
window.addEventListener("resize", updateSegmentIndicators);

function showPage(name) {
  const page = PAGE_NAMES.includes(name) ? name : "overview";
  document.body.dataset.page = page;
  for (const panel of document.querySelectorAll("[data-page-panel]")) {
    const active = panel.dataset.pagePanel === page;
    panel.hidden = !active;
    panel.classList.toggle("active", active);
  }
  for (const button of document.querySelectorAll(".nav-item")) {
    const active = button.dataset.page === page;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  updateSegmentIndicator(document.querySelector(".nav"));
  const titles = { overview: "概览", proxies: "策略路由", settings: "订阅与规则", themes: "主题" };
  document.title = `${titles[page]} · duct`;
}

document.addEventListener("click", event => {
  const button = event.target.closest("button[data-page]");
  if (!button) return;
  if (button.dataset.group) {
    state.open[button.dataset.group] = true;
    writeStorage("duct-open", state.open);
    renderGroups();
  }
  location.hash = button.dataset.page;
});
window.addEventListener("hashchange", () => showPage(location.hash.slice(1)));
showPage(location.hash.slice(1));

async function api(path, options = {}) {
  const { method = "GET", body, timeout = 5000 } = options;
  const headers = { "X-Admin-Token": ADMIN_TOKEN, "Accept": "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const text = await response.text();
  let payload = {};
  if (text) {
    try { payload = JSON.parse(text); }
    catch { payload = { error: text }; }
  }
  if (!response.ok) {
    const error = new Error(payload.error || `请求失败（HTTP ${response.status}）`);
    error.payload = payload;
    throw error;
  }
  return payload;
}

function clash(path, options) { return api(`/api/clash${path}`, options); }

function notify(message, isError = false) {
  const toast = document.getElementById("toast");
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  toast.classList.add("visible");
  toastTimer = setTimeout(() => toast.classList.remove("visible"), isError ? 6500 : 3200);
}

function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.disabled = true;
    if (label) button.textContent = label;
  } else {
    button.disabled = false;
    button.textContent = button.dataset.label || button.textContent;
  }
}

async function refreshStatus() {
  try {
    const status = await api("/api/status");
    state.status = status;
    renderStatus(status);
    if (status.running) refreshMode();
  } catch { /* 后端重启时保留下一次轮询 */ }
}

function renderStatus(status) {
  document.getElementById("running").textContent = status.running ? "已连接" : "未运行";
  document.getElementById("live-pill").classList.toggle("online", status.running);
  document.getElementById("pid").textContent = status.pid ? `PID ${status.pid}` : "等待进程";
  document.getElementById("mixed-port").textContent = `127.0.0.1:${status.mixed_port}`;
  document.getElementById("local-address").textContent = `面板 ${status.admin_port}`;
  const sync = status.sync;
  const nodeCount = sync.node_count ?? 0;
  for (const element of document.querySelectorAll("[data-node-count]")) element.textContent = String(nodeCount);
  for (const element of document.querySelectorAll("[data-node-count-secondary]")) element.textContent = `${nodeCount} 个节点`;
  for (const element of document.querySelectorAll("[data-node-count-ready]")) element.textContent = `${nodeCount} NODES READY`;
  for (const element of document.querySelectorAll("[data-mixed-port]")) element.textContent = `mixed://127.0.0.1:${status.mixed_port}`;
  for (const element of document.querySelectorAll("[data-admin-port]")) element.textContent = `panel://${status.admin_port}`;
  const lastSync = sync.last_sync_at
    ? new Date(sync.last_sync_at * 1000).toLocaleString("zh-CN", { hour12: false })
    : "尚未同步";
  const resultKind = sync.success === true ? "success" : sync.success === false ? "failure" : "";
  const resultText = status.syncing ? "同步中" : resultKind === "success" ? "成功" : resultKind === "failure" ? "失败" : "—";
  for (const id of ["last-sync", "last-sync-overview"]) document.getElementById(id).textContent = lastSync;
  for (const id of ["sync-result", "sync-result-overview"]) {
    const result = document.getElementById(id);
    result.textContent = resultText;
    result.className = `sync-result ${resultKind}`;
  }
  for (const id of ["sync-message", "sync-message-overview"]) {
    document.getElementById(id).textContent = sync.message || "填写订阅地址后开始。";
  }
  renderMode();
  if (!status.running) resetTraffic();
}

function renderMode() {
  const running = Boolean(state.status?.running);
  document.body.dataset.mode = state.mode;
  document.body.dataset.running = String(running);
  for (const button of document.querySelectorAll(".mode-option")) {
    const active = button.dataset.mode === state.mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    button.disabled = state.modeSwitching || !running;
  }
  const labels = { rule: "规则分流", direct: "全部直连", global: "全局代理" };
  for (const element of document.querySelectorAll("[data-core-mode-label]")) element.textContent = labels[state.mode] || "未知模式";
  const heroMode = document.getElementById("hero-mode");
  if (heroMode) {
    heroMode.classList.toggle("paused", !running);
    heroMode.disabled = state.modeSwitching || !running;
    heroMode.setAttribute("aria-label", running ? `当前${labels[state.mode]}，点击切换` : "mihomo 未运行");
  }
  if (renderedMode !== state.mode) {
    renderedMode = state.mode;
    updateSegmentIndicator(document.querySelector(".mode-switch"));
  }
  document.dispatchEvent(new CustomEvent("duct:mode", { detail: { mode: state.mode, running } }));
}

async function refreshMode() {
  if (state.modeRefreshing || state.modeSwitching || document.hidden || !state.status?.running) return;
  state.modeRefreshing = true;
  try {
    const config = await clash("/configs");
    const mode = config.mode || "rule";
    if (!state.modeSwitching && mode !== state.mode) {
      state.mode = mode;
      renderMode();
    }
  } catch { /* 轮询失败时保留当前模式，等待下一次刷新 */ }
  finally { state.modeRefreshing = false; }
}

async function setMode(mode) {
  if (!["rule", "direct"].includes(mode) || state.modeSwitching || state.mode === mode) return;
  state.modeSwitching = true;
  renderMode();
  try {
    await clash("/configs", { method: "PATCH", body: { mode } });
    state.mode = mode;
    notify(mode === "direct" ? "已切换为全部直连" : "已恢复规则分流");
  } catch (error) {
    notify(`模式切换失败：${error.message}`, true);
  } finally {
    state.modeSwitching = false;
    renderMode();
  }
}

document.querySelector(".mode-switch")?.addEventListener("click", event => {
  const button = event.target.closest("button[data-mode]");
  if (button) setMode(button.dataset.mode);
});
document.getElementById("hero-mode")?.addEventListener("click", () => {
  setMode(state.mode === "rule" ? "direct" : "rule");
});
renderMode();

async function refreshTraffic() {
  if (state.trafficPending || document.hidden || !state.status?.running || document.getElementById("page-overview")?.hidden) return;
  state.trafficPending = true;
  try {
    const snapshot = await clash("/connections");
    const now = performance.now();
    const previous = state.traffic;
    const download = snapshot.downloadTotal || 0;
    const upload = snapshot.uploadTotal || 0;
    const hasBaseline = previous && download >= previous.download && upload >= previous.upload;
    const elapsed = hasBaseline ? (now - previous.now) / 1000 : 0;
    const downloadRate = hasBaseline ? (download - previous.download) / elapsed : 0;
    const uploadRate = hasBaseline ? (upload - previous.upload) / elapsed : 0;
    const down = formatRate(downloadRate);
    const up = formatRate(uploadRate);
    document.getElementById("download-rate").innerHTML = down.html;
    document.getElementById("upload-rate").innerHTML = up.html;
    state.traffic = { now, download, upload };
    const connections = snapshot.connections || [];
    const liveFlows = [...connections]
      .sort((a, b) => (b.download + b.upload) - (a.download + a.upload))
      .slice(0, 4)
      .map(connection => {
        const chain = connection.chains || [];
        const exit = chain[0] || "DIRECT";
        const group = chain[chain.length - 1] || exit;
        const direct = exit === "DIRECT";
        return {
          host: connection.metadata?.host || connection.rulePayload || connection.metadata?.destinationIP || "未知目标",
          network: (connection.metadata?.network || "tcp").toUpperCase(),
          group: direct ? "DIRECT" : window.ductLogic.stripEmoji(group),
          exit: direct ? "" : window.ductLogic.stripEmoji(exit),
          direct,
          bytes: Math.max(0, (connection.download || 0) + (connection.upload || 0)),
        };
      });
    document.getElementById("connection-count").textContent = connections.length;
    document.dispatchEvent(new CustomEvent("duct:traffic", { detail: { "download-rate": downloadRate, "upload-rate": uploadRate, downloadLabel: down.text, uploadLabel: up.text, connections: connections.length, liveFlows } }));
  } catch {
    resetTraffic();
  } finally {
    state.trafficPending = false;
  }
}

function resetTraffic() {
  if (state.traffic === null) return;
  state.traffic = null;
  for (const id of ["download-rate", "upload-rate", "connection-count"]) {
    document.getElementById(id).textContent = "—";
  }
  document.dispatchEvent(new CustomEvent("duct:traffic", { detail: { "download-rate": 0, "upload-rate": 0, downloadLabel: "—", uploadLabel: "—", connections: 0, liveFlows: [] } }));
}

function formatRate(bytesPerSecond) {
  const units = ["B/s", "KB/s", "MB/s", "GB/s"];
  let value = Math.max(0, bytesPerSecond);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  const digits = value >= 100 || unit === 0 ? 0 : value >= 10 ? 1 : 2;
  const formatted = value.toFixed(digits);
  return { html: `${formatted}<small>${units[unit]}</small>`, text: `${formatted}${units[unit]}` };
}

const BUILT_IN_PROXY_NAMES = new Set(["COMPATIBLE", "DIRECT", "GLOBAL", "PASS", "PASS-RULE", "REJECT", "REJECT-DROP"]);

function isGroup(proxy) { return Array.isArray(proxy?.all) && proxy.all.length > 0; }
function groupNames() {
  const names = Object.keys(state.proxies).filter(name => !BUILT_IN_PROXY_NAMES.has(name) && isGroup(state.proxies[name]));
  return window.ductLogic.selectorFirst(names, state.proxies);
}

async function refreshProxies(quiet = false) {
  if (state.proxyPending) return;
  state.proxyPending = true;
  try {
    const payload = await clash("/proxies");
    const snapshot = JSON.stringify(payload.proxies || {});
    const changed = snapshot !== state.proxiesSnapshot || Boolean(state.proxyError);
    state.proxiesSnapshot = snapshot;
    state.proxies = payload.proxies || {};
    state.proxyError = "";
    for (const [name, proxy] of Object.entries(state.proxies)) {
      if (state.delays[name] === undefined) {
        const history = proxy.history || [];
        state.delays[name] = history.length ? history[history.length - 1].delay : null;
      }
    }
    if (changed) {
      renderGroups();
      renderRouteSummary();
      renderRulePolicies();
    }
  } catch (error) {
    state.proxyError = error.message;
    renderGroups();
    renderRouteSummary();
    if (!quiet) notify(error.message, true);
  } finally {
    state.proxyPending = false;
  }
}

function nodeLatencyText(nodeName, depth = 0) {
  const target = state.proxies[nodeName];
  if (target && isGroup(target) && depth < 4) return nodeLatencyText(target.now, depth + 1);
  const delay = state.delays[nodeName];
  return typeof delay === "number" && delay > 0 ? `${delay} ms` : "—";
}

function renderRouteSummary() {
  const summary = document.getElementById("route-summary");
  const names = groupNames();
  for (const slot of document.querySelectorAll("[data-topo-slot]")) {
    const current = state.proxies[names[Number(slot.dataset.topoSlot)]]?.now || "";
    const label = window.ductLogic.stripEmoji(current);
    slot.textContent = label ? `${label.length > 8 ? `${label.slice(0, 7)}…` : label} · ${nodeLatencyText(current).replace(" ", "")}` : "";
  }
  if (!names.length) {
    summary.innerHTML = `<div class="empty"><strong>${state.proxyError ? "暂时无法读取策略组" : "暂无策略组"}</strong>${escapeHtml(state.proxyError || "同步订阅后，当前出口会显示在这里。")}</div>`;
    return;
  }
  summary.innerHTML = names.slice(0, 5).map(name => {
    const group = state.proxies[name];
    const current = group.now || "";
    return `<button class="route-row" type="button" data-page="proxies" data-group="${escapeHtml(name)}" title="点击调整 ${escapeHtml(name)} 节点"><span>${escapeHtml(name)}</span><strong>${escapeHtml(current || "—")}</strong><span class="route-ms">${nodeLatencyText(current)}</span></button>`;
  }).join("");
}

function groupTypeLabel(group) {
  if (group.type === "Selector") return "手动选择";
  if (group.type === "URLTest") return group.fixed ? "已固定" : "自动选择";
  if (group.type === "Fallback") return "故障转移";
  return group.type;
}

function areAllGroupsOpen(names) {
  return names.length > 0 && names.every((name, index) => state.open[name] ?? index < 2);
}

function renderGroups() {
  const names = groupNames();
  const query = state.search.trim().toLowerCase();
  const toggleAll = document.getElementById("toggle-all");
  if (toggleAll) {
    const allOpen = areAllGroupsOpen(names);
    toggleAll.dataset.open = String(allOpen);
    toggleAll.textContent = allOpen ? "全部收起" : "全部展开";
  }
  const cards = names.map((name, index) => renderGroup(name, index, query)).filter(Boolean);
  if (!cards.length) {
    const title = query ? "没有匹配的节点" : state.proxyError ? "暂时无法读取策略组" : "暂无策略组";
    const message = query ? "试试其他关键词，或清空搜索。" : state.proxyError || "同步订阅后，策略组与节点会显示在这里。";
    groupsElement.innerHTML = `<div class="empty"><strong>${title}</strong>${escapeHtml(message)}</div>`;
    return;
  }
  groupsElement.innerHTML = cards.join("");
  for (const badge of groupsElement.querySelectorAll("[data-delay-for]")) {
    paintDelay(badge, state.delays[badge.dataset.delayFor]);
  }
}

function renderGroup(name, index, query) {
  const group = state.proxies[name];
  const matchingNodes = group.all.filter(nodeName => nodeName.toLowerCase().includes(query));
  if (!matchingNodes.length) return "";
  const isOpen = state.open[name] ?? index < 2;
  const selectable = group.type === "Selector" || group.type === "URLTest";
  const nodes = matchingNodes.map((nodeName, nodeIndex) => {
    const node = state.proxies[nodeName] || {};
    const selected = group.now === nodeName;
    return `<button class="node ${selected ? "selected" : ""}" style="--order:${Math.min(nodeIndex, 12)}" type="button" data-action="select" data-group="${escapeHtml(name)}" data-node="${escapeHtml(nodeName)}" aria-pressed="${selected}" title="${escapeHtml(nodeName)}" ${selectable ? "" : "disabled"}>
      <svg class="selected-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>
      <span class="node-copy"><span class="node-name">${escapeHtml(nodeName)}</span><span class="node-type">${escapeHtml(node.type || "未知")}</span></span><span class="delay" data-delay-for="${escapeHtml(nodeName)}">—</span>
    </button>`;
  }).join("");
  const unfixButton = group.fixed ? `<button class="button quiet" type="button" data-action="unfix" data-group="${escapeHtml(name)}">恢复自动</button>` : "";
  const countLabel = query ? `${matchingNodes.length} / ${group.all.length} 个节点` : `${group.all.length} 个节点`;
  return `<details class="group" data-group="${escapeHtml(name)}" ${isOpen ? "open" : ""}>
    <summary><span class="chevron" aria-hidden="true"></span><span class="group-name">${escapeHtml(name)}</span><span class="type-chip group-type ${group.fixed ? "fixed" : ""}">${escapeHtml(groupTypeLabel(group))}</span><span class="current">当前&nbsp; <b>${escapeHtml(group.now || "—")}</b></span></summary>
    <div class="group-body">
      <div class="group-tools"><span class="fixed-note ${group.fixed ? "active" : ""}">${group.fixed ? `已固定到 ${escapeHtml(group.fixed)}` : countLabel}</span><div class="actions">${unfixButton}<button class="button quiet" type="button" data-action="test-group" data-group="${escapeHtml(name)}">组内测速</button></div></div>
      <div class="nodes">${nodes}</div>
    </div>
  </details>`;
}

let routeSummaryFrame = 0;
function scheduleRouteSummary() {
  if (routeSummaryFrame) return;
  routeSummaryFrame = requestAnimationFrame(() => {
    routeSummaryFrame = 0;
    renderRouteSummary();
  });
}

function updateDelay(name, delay) {
  state.delays[name] = delay;
  for (const badge of document.querySelectorAll(`[data-delay-for="${CSS.escape(name)}"]`)) paintDelay(badge, delay);
  scheduleRouteSummary();
}

function paintDelay(badge, delay) {
  badge.className = "delay";
  if (delay === "loading") {
    badge.textContent = "测速中";
    badge.classList.add("loading");
  } else if (typeof delay !== "number" || delay < 0) {
    badge.textContent = "—";
  } else if (delay === 0) {
    badge.textContent = "超时";
    badge.classList.add("bad");
  } else {
    badge.textContent = `${delay} ms`;
    badge.classList.add(delay < 200 ? "good" : delay < 500 ? "medium" : "bad");
  }
}

async function selectNode(button, groupName, nodeName) {
  const group = state.proxies[groupName];
  if (!group || !["Selector", "URLTest"].includes(group.type)) return;
  setBusy(button, true);
  try {
    await clash(`/proxies/${encodeURIComponent(groupName)}`, { method: "PUT", body: { name: nodeName } });
    notify(group.type === "URLTest" ? `已固定到 ${nodeName}` : `已切换到 ${nodeName}`);
    await refreshProxies(true);
  } catch (error) { notify(error.message, true); }
  finally { setBusy(button, false); }
}

async function unfix(button, groupName) {
  setBusy(button, true, "恢复中");
  try {
    await clash(`/proxies/${encodeURIComponent(groupName)}`, { method: "DELETE" });
    notify(`${groupName} 已恢复自动选择`);
    await refreshProxies(true);
  } catch (error) { notify(error.message, true); }
  finally { setBusy(button, false); }
}

async function mapPool(values, concurrency, worker) {
  let index = 0;
  async function run() {
    while (index < values.length) {
      const current = index++;
      await worker(values[current]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, run));
}

async function testNodes(button, names) {
  const nodes = [...new Set(names)].filter(name => state.proxies[name] && !isGroup(state.proxies[name]) && !["DIRECT", "REJECT", "GLOBAL"].includes(name));
  if (!nodes.length) { notify("没有可测速的节点"); return; }
  setBusy(button, true, `0 / ${nodes.length}`);
  let completed = 0;
  await mapPool(nodes, DELAY_CONCURRENCY, async name => {
    updateDelay(name, "loading");
    try {
      const result = await clash(`/proxies/${encodeURIComponent(name)}/delay?timeout=${DELAY_TIMEOUT_MS}&url=${encodeURIComponent(DELAY_URL)}`, { timeout: DELAY_TIMEOUT_MS + 1500 });
      updateDelay(name, result.delay || 0);
    } catch { updateDelay(name, 0); }
    completed += 1;
    if (button.isConnected) button.textContent = `${completed} / ${nodes.length}`;
  });
  setBusy(button, false);
}

groupsElement.addEventListener("toggle", event => {
  const group = event.target.closest("details.group");
  if (!group) return;
  state.open[group.dataset.group] = group.open;
  writeStorage("duct-open", state.open);
}, true);

groupsElement.addEventListener("click", event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const groupName = button.dataset.group;
  if (button.dataset.action === "select") selectNode(button, groupName, button.dataset.node);
  if (button.dataset.action === "unfix") unfix(button, groupName);
  if (button.dataset.action === "test-group") {
    const query = state.search.trim().toLowerCase();
    const names = (state.proxies[groupName]?.all || []).filter(name => name.toLowerCase().includes(query));
    testNodes(button, names);
  }
});

document.getElementById("search-nodes").addEventListener("input", debounce(event => {
  state.search = event.target.value;
  renderGroups();
}));

document.getElementById("refresh-proxies").addEventListener("click", async event => {
  const button = event.currentTarget;
  setBusy(button, true, "刷新中");
  await refreshProxies();
  setBusy(button, false);
});

document.getElementById("test-all").addEventListener("click", event => {
  const names = groupNames().flatMap(name => state.proxies[name].all);
  testNodes(event.currentTarget, names);
});

document.getElementById("toggle-all")?.addEventListener("click", event => {
  const open = event.currentTarget.dataset.open !== "true";
  for (const name of groupNames()) state.open[name] = open;
  writeStorage("duct-open", state.open);
  renderGroups();
});

function mountSubscriptionEditor() {
  const mount = document.querySelector("[data-subscription-editor]");
  mount.innerHTML = `
    <form id="subscription-form">
      <div class="subscription-field"><label class="field-label" for="subscription-name"><span>订阅名称</span><span>最多 80 字</span></label><input class="field" id="subscription-name" maxlength="80" autocomplete="off" placeholder="未命名订阅"></div>
      <div class="subscription-field"><label class="field-label" for="subscription-url"><span>Clash YAML 地址</span><span>仅保存在本机</span></label><div class="input-row"><input class="field masked-field" id="subscription-url" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore placeholder="https://example.com/subscription"><button class="button icon quiet" id="toggle-url" type="button" aria-label="显示订阅地址" aria-pressed="false">○</button></div></div>
      <fieldset class="interval-field"><legend>自动更新周期</legend><div class="interval-group">
        <label class="interval-option"><input type="radio" name="sync-interval" value="0"><span>手动</span></label>
        <label class="interval-option"><input type="radio" name="sync-interval" value="6"><span>6h</span></label>
        <label class="interval-option"><input type="radio" name="sync-interval" value="12"><span>12h</span></label>
        <label class="interval-option"><input type="radio" name="sync-interval" value="24"><span>24h</span></label>
      </div></fieldset>
      <fieldset class="interval-field"><legend>规则生成选项</legend><div class="interval-group">
        <label class="interval-option"><input type="checkbox" id="merge-subscription-rules"><span>合并订阅规则（自定义优先）</span></label>
        <label class="interval-option"><input type="checkbox" id="direct-cn-ip"><span>追加中国 IP 直连</span></label>
        <label class="interval-option"><input type="checkbox" id="use-subscription-fallback"><span>未命中走订阅默认出口</span></label>
      </div><p class="hint rules-note">全选时依次为：自定义规则 → 订阅规则 → 中国 IP 直连 → 订阅原 MATCH 出口。保存并同步后生效。</p></fieldset>
      <div class="form-footer"><div class="actions"><button class="button quiet" id="save-subscription" data-subscription-save type="button">仅保存</button><button class="button primary" id="save-and-sync" data-subscription-save type="submit">保存并同步</button></div></div>
    </form>`;
}

mountSubscriptionEditor();

document.getElementById("toggle-url").addEventListener("click", event => {
  const button = event.currentTarget;
  const input = document.getElementById("subscription-url");
  const reveal = input.style.webkitTextSecurity !== "none";
  input.style.webkitTextSecurity = reveal ? "none" : "disc";
  button.textContent = reveal ? "●" : "○";
  button.setAttribute("aria-pressed", String(reveal));
  button.setAttribute("aria-label", reveal ? "隐藏订阅地址" : "显示订阅地址");
});

async function loadSubscription() {
  try {
    const subscription = await api("/api/subscription");
    state.subscription = subscription;
    document.getElementById("subscription-name").value = subscription.name;
    document.getElementById("subscription-url").value = subscription.url;
    for (const radio of document.querySelectorAll("input[name='sync-interval']")) {
      radio.checked = radio.value === String(subscription.sync_interval_hours);
    }
    const ruleOptions = subscription.rule_options || {};
    document.getElementById("merge-subscription-rules").checked = Boolean(ruleOptions.merge_subscription_rules);
    document.getElementById("direct-cn-ip").checked = Boolean(ruleOptions.direct_cn_ip);
    document.getElementById("use-subscription-fallback").checked = Boolean(ruleOptions.use_subscription_fallback);
    for (const element of document.querySelectorAll("[data-subscription-name]")) {
      element.textContent = subscription.name;
    }
  } catch (error) { notify(error.message, true); }
}

let rulesDialogMode = "append";
let draggedRuleIndex = null;

function renderRules() {
  const query = state.ruleFilter.trim().toLowerCase();
  const allRules = window.ductLogic.parseRules(state.rules);
  const rules = allRules.filter(rule => !query || rule.line.toLowerCase().includes(query));
  document.getElementById("rule-count").textContent = `${allRules.length} 条`;
  for (const element of document.querySelectorAll("[data-rule-count-overview]")) element.textContent = `${allRules.length} 条覆写`;
  const table = document.getElementById("rules-table");
  if (!rules.length) {
    table.innerHTML = `<tr><td class="empty-row" colspan="5">${query ? "未找到匹配的自定义规则" : "暂无自定义覆写规则，可在上方添加"}</td></tr>`;
    return;
  }
  const disabled = state.ruleSaving || Boolean(query) ? "disabled" : "";
  table.innerHTML = rules.map(rule => `<tr data-rule-index="${rule.index}">
    <td class="rule-order"><button class="rule-drag-handle" type="button" draggable="true" data-rule-handle title="拖拽排序，或使用上下方向键" aria-label="移动 ${escapeHtml(rule.line)}；可使用上下方向键" ${disabled}>⠿</button></td>
    <td class="rule-type">${escapeHtml(rule.type)}</td>
    <td>${rule.type === "MATCH" ? "全部剩余流量" : escapeHtml(rule.expression)}</td>
    <td class="rule-policy">${escapeHtml(rule.policy)}${rule.options.length ? `<span class="rule-options">${escapeHtml(rule.options.join(", "))}</span>` : ""}</td>
    <td><button class="rule-delete" type="button" data-delete-rule="${rule.index}" aria-label="删除 ${escapeHtml(rule.line)}" ${state.ruleSaving ? "disabled" : ""}>删除</button></td>
  </tr>`).join("");
}

function dropdownMarkup(id, label, value) {
  return `<div class="select-dropdown" data-dropdown="${id}">
    <input type="hidden" id="${id}" value="${value}">
    <details>
      <summary class="field" aria-label="${label}" aria-haspopup="listbox"><span data-dropdown-value>${value}</span><span class="select-arrow" aria-hidden="true">▾</span></summary>
      <div class="select-menu" role="listbox" aria-label="${label}"></div>
    </details>
  </div>`;
}

function setDropdownOptions(id, groups) {
  const root = document.querySelector(`[data-dropdown="${id}"]`);
  const input = root.querySelector("input");
  const value = root.querySelector("[data-dropdown-value]");
  const available = groups.flatMap(group => group.options);
  if (!available.includes(input.value)) {
    input.value = available[0] || "";
    value.textContent = input.value;
  }
  root.querySelector(".select-menu").innerHTML = groups.filter(group => group.options.length).map(group => `
    <div class="select-group">${escapeHtml(group.label)}</div>
    ${group.options.map(option => `<button type="button" role="option" data-value="${escapeHtml(option)}" aria-selected="${option === input.value}">${escapeHtml(option)}</button>`).join("")}
  `).join("");
}

function bindDropdown(id) {
  const root = document.querySelector(`[data-dropdown="${id}"]`);
  const details = root.querySelector("details");
  const input = root.querySelector("input");
  const value = root.querySelector("[data-dropdown-value]");
  const summary = root.querySelector("summary");
  details.querySelector(".select-menu").addEventListener("click", event => {
    const option = event.target.closest("button[data-value]");
    if (!option) return;
    input.value = option.dataset.value;
    value.textContent = input.value;
    for (const candidate of details.querySelectorAll("button[data-value]")) {
      candidate.setAttribute("aria-selected", String(candidate === option));
    }
    details.open = false;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    summary.focus();
  });
  details.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    details.open = false;
    summary.focus();
  });
}

function renderRulePolicies() {
  const nodes = Object.keys(state.proxies).filter(name => !BUILT_IN_PROXY_NAMES.has(name) && !isGroup(state.proxies[name]));
  setDropdownOptions("new-rule-policy", [
    { label: "基础策略", options: ["DIRECT", "REJECT", "REJECT-DROP"] },
    { label: "策略组", options: groupNames() },
    { label: "节点", options: nodes },
  ]);
}

async function loadRules() {
  try {
    const payload = await api("/api/rules");
    state.rules = payload.rules || "";
    renderRules();
  } catch (error) { notify(error.message, true); }
}

function setRuleControlsDisabled(disabled) {
  for (const button of document.querySelectorAll("[data-rule-editor] .rule-toolbar button, [data-rule-editor] .rule-add-bar button")) {
    button.disabled = disabled;
  }
}

async function saveRules(rules, button) {
  if (state.ruleSaving) return false;
  state.ruleSaving = true;
  setRuleControlsDisabled(true);
  setBusy(button, true, "生效中");
  let saved = false;
  try {
    const payload = await api("/api/rules", { method: "PUT", body: { rules }, timeout: 60000 });
    notify(payload.sync ? payload.sync.message : "规则已保存，将在下次同步时生效");
    saved = true;
  } catch (error) {
    notify(error.payload?.saved ? error.message : `保存失败：${error.message}`, true);
  } finally {
    await Promise.all([loadRules(), refreshStatus()]);
    state.ruleSaving = false;
    renderRules();
    setRuleControlsDisabled(false);
    setBusy(button, false);
  }
  return saved;
}

async function moveRule(sourceIndex, targetIndex, restoreFocus = false) {
  if (state.ruleSaving || sourceIndex === targetIndex) return;
  const current = window.ductLogic.ruleLines(state.rules);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex >= current.length || targetIndex >= current.length) return;
  const lines = window.ductLogic.moveRule(current, sourceIndex, targetIndex);
  if (await saveRules(lines.join("\n"), null) && restoreFocus) {
    document.querySelector(`tr[data-rule-index="${targetIndex}"] [data-rule-handle]`)?.focus();
  }
}

function openRulesDialog(mode) {
  if (state.ruleSaving) return;
  rulesDialogMode = mode;
  const dialog = document.getElementById("rules-dialog");
  const text = document.getElementById("rules-dialog-text");
  document.getElementById("rules-dialog-title").textContent = mode === "append" ? "批量添加规则" : "全量编辑规则";
  document.getElementById("rules-dialog-description").textContent = mode === "append"
    ? "每行一条，按输入顺序追加到现有规则末尾；空行与 # 注释不会保存。"
    : "直接编辑完整规则文本，保存后整体替换；清空可恢复订阅规则。";
  document.getElementById("save-rules-dialog").textContent = mode === "append" ? "批量添加" : "保存全部";
  document.getElementById("rules-dialog-error").hidden = true;
  text.value = mode === "append" ? "" : state.rules;
  dialog.showModal();
  text.focus();
}

function clearDragState() {
  draggedRuleIndex = null;
  for (const row of document.querySelectorAll("#rules-table tr")) row.classList.remove("dragging", "drop-target");
}

function mountRuleEditor() {
  const mount = document.querySelector("[data-rule-editor]");
  mount.innerHTML = `
    <div class="rule-toolbar">
      <span class="pill" id="rule-count">0 条</span>
      <label class="search-box rule-search"><span class="sr-only">筛选规则</span><input id="rule-search" placeholder="筛选规则…" autocomplete="off"></label>
      <div class="actions"><button class="button quiet" id="view-active-rules" type="button">查看生效规则</button><button class="button quiet" id="batch-add-rules" type="button">批量添加</button><button class="button quiet" id="edit-all-rules" type="button">全量编辑</button></div>
    </div>
    <form class="rule-add-bar" id="rule-add-form">
      ${dropdownMarkup("new-rule-type", "规则类型", "DOMAIN-SUFFIX")}
      <label><span class="sr-only">匹配表达式</span><input class="field" id="new-rule-expression" placeholder="域名、关键词或 CIDR" autocomplete="off"></label>
      ${dropdownMarkup("new-rule-policy", "目标策略", "DIRECT")}
      <button class="button primary" id="add-rule" type="submit">+ 添加</button>
    </form>
    <div class="rule-table-wrap"><table class="rule-table"><thead><tr><th><span class="sr-only">排序</span></th><th>类型</th><th>匹配表达式</th><th>目标策略</th><th>操作</th></tr></thead><tbody id="rules-table"><tr><td class="empty-row" colspan="5">正在读取规则…</td></tr></tbody></table></div>
    <p class="hint rules-note">新规则追加到末尾；拖拽手柄或用上下方向键排序。筛选时暂停排序，操作会立即保存并热重载。</p>
    <dialog class="rules-dialog" id="rules-dialog" aria-labelledby="rules-dialog-title">
      <form id="rules-dialog-form">
        <div class="dialog-heading"><h3 id="rules-dialog-title">批量添加规则</h3><button class="dialog-close" id="close-rules-dialog" type="button" aria-label="关闭">×</button></div>
        <p class="dialog-description" id="rules-dialog-description"></p>
        <label class="sr-only" for="rules-dialog-text">Clash 规则，每行一条</label>
        <textarea class="rules-dialog-text" id="rules-dialog-text" spellcheck="false" wrap="off" placeholder="DOMAIN-SUFFIX,example.com,DIRECT&#10;MATCH,DIRECT"></textarea>
        <p class="dialog-error" id="rules-dialog-error" role="alert" hidden></p>
        <div class="dialog-actions"><button class="button quiet" id="cancel-rules-dialog" type="button">取消</button><button class="button primary" id="save-rules-dialog" type="submit">批量添加</button></div>
      </form>
    </dialog>
    <dialog class="rules-dialog active-rules-dialog" id="active-rules-dialog" aria-labelledby="active-rules-title">
      <form>
        <div class="dialog-heading"><h3 id="active-rules-title">当前生效规则</h3><button class="dialog-close" id="close-active-rules-dialog" type="button" aria-label="关闭">×</button></div>
        <p class="dialog-description" id="active-rules-description">正在读取…</p>
        <pre class="rules-dialog-text active-rules-text" id="active-rules-text" tabindex="0" aria-label="当前生效规则，只读"></pre>
        <p class="dialog-error" id="active-rules-error" role="alert" hidden></p>
      </form>
    </dialog>`;

  setDropdownOptions("new-rule-type", [{
    label: "规则类型",
    options: ["DOMAIN-SUFFIX", "DOMAIN", "DOMAIN-KEYWORD", "IP-CIDR", "PROCESS-NAME", "GEOIP", "MATCH"],
  }]);
  bindDropdown("new-rule-type");
  bindDropdown("new-rule-policy");
  renderRulePolicies();
  document.addEventListener("pointerdown", event => {
    for (const details of document.querySelectorAll(".select-dropdown details[open]")) {
      if (!details.contains(event.target)) details.open = false;
    }
  });

  document.getElementById("rule-search").addEventListener("input", debounce(event => {
    state.ruleFilter = event.target.value;
    renderRules();
  }));
  document.getElementById("new-rule-type").addEventListener("change", event => {
    const expression = document.getElementById("new-rule-expression");
    expression.disabled = event.target.value === "MATCH";
    expression.placeholder = expression.disabled ? "MATCH 无需表达式" : "域名、关键词或 CIDR";
  });
  document.getElementById("rule-add-form").addEventListener("submit", async event => {
    event.preventDefault();
    const type = document.getElementById("new-rule-type").value;
    const expressionInput = document.getElementById("new-rule-expression");
    const policyInput = document.getElementById("new-rule-policy");
    const expression = expressionInput.value.trim();
    const policy = policyInput.value.trim();
    if (type !== "MATCH" && !expression) { notify("请输入匹配表达式", true); expressionInput.focus(); return; }
    if (!policy) { notify("请输入目标策略", true); policyInput.focus(); return; }
    const rule = type === "MATCH" ? `MATCH,${policy}` : `${type},${expression},${policy}`;
    const lines = window.ductLogic.appendRules(window.ductLogic.ruleLines(state.rules), [rule]);
    if (await saveRules(lines.join("\n"), document.getElementById("add-rule"))) expressionInput.value = "";
  });
  document.getElementById("batch-add-rules").addEventListener("click", () => openRulesDialog("append"));
  document.getElementById("edit-all-rules").addEventListener("click", () => openRulesDialog("replace"));
  document.getElementById("view-active-rules").addEventListener("click", async () => {
    const dialog = document.getElementById("active-rules-dialog");
    const description = document.getElementById("active-rules-description");
    const text = document.getElementById("active-rules-text");
    const error = document.getElementById("active-rules-error");
    description.textContent = "正在读取运行中的 mihomo…";
    text.textContent = "";
    error.hidden = true;
    dialog.showModal();
    try {
      const payload = await clash("/rules");
      if (!Array.isArray(payload.rules)) throw new Error("mihomo 返回的规则格式无效");
      const lines = payload.rules.map(rule => [rule.type, rule.payload, rule.proxy]
        .filter(part => part !== undefined && part !== null && String(part) !== "")
        .join(","));
      description.textContent = `来自正在运行的 mihomo，共 ${lines.length} 条，按匹配顺序排列。`;
      text.textContent = lines.length ? lines.join("\n") : "当前没有生效规则。";
    } catch (requestError) {
      description.textContent = "无法读取当前生效规则。";
      error.textContent = requestError.message;
      error.hidden = false;
    }
  });
  document.getElementById("close-active-rules-dialog").addEventListener("click", () => {
    document.getElementById("active-rules-dialog").close();
  });

  const dialog = document.getElementById("rules-dialog");
  for (const id of ["close-rules-dialog", "cancel-rules-dialog"]) {
    document.getElementById(id).addEventListener("click", () => dialog.close());
  }
  dialog.addEventListener("cancel", event => { if (state.ruleSaving) event.preventDefault(); });
  document.getElementById("rules-dialog-form").addEventListener("submit", async event => {
    event.preventDefault();
    const text = document.getElementById("rules-dialog-text");
    const additions = window.ductLogic.ruleLines(text.value);
    const error = document.getElementById("rules-dialog-error");
    if (rulesDialogMode === "append" && !additions.length) {
      error.textContent = "请输入至少一条有效规则。";
      error.hidden = false;
      text.focus();
      return;
    }
    error.hidden = true;
    const rules = rulesDialogMode === "append" ? window.ductLogic.appendRules(window.ductLogic.ruleLines(state.rules), additions).join("\n") : text.value;
    if (await saveRules(rules, document.getElementById("save-rules-dialog"))) {
      dialog.close();
      text.value = "";
    } else {
      error.textContent = "保存失败，请检查规则或同步状态；输入内容已保留。";
      error.hidden = false;
    }
  });

  const table = document.getElementById("rules-table");
  table.addEventListener("click", async event => {
    const button = event.target.closest("button[data-delete-rule]");
    if (!button || state.ruleSaving) return;
    const lines = window.ductLogic.ruleLines(state.rules);
    lines.splice(Number(button.dataset.deleteRule), 1);
    await saveRules(lines.join("\n"), button);
  });
  table.addEventListener("keydown", async event => {
    const handle = event.target.closest("[data-rule-handle]");
    if (!handle || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const sourceIndex = Number(handle.closest("tr").dataset.ruleIndex);
    const targetIndex = sourceIndex + (event.key === "ArrowUp" ? -1 : 1);
    await moveRule(sourceIndex, targetIndex, true);
  });
  table.addEventListener("dragstart", event => {
    const handle = event.target.closest("[data-rule-handle]");
    if (!handle || state.ruleSaving || state.ruleFilter.trim()) { event.preventDefault(); return; }
    const row = handle.closest("tr");
    draggedRuleIndex = Number(row.dataset.ruleIndex);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(draggedRuleIndex));
    row.classList.add("dragging");
  });
  table.addEventListener("dragover", event => {
    const row = event.target.closest("tr[data-rule-index]");
    if (draggedRuleIndex === null || !row) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    for (const candidate of table.querySelectorAll("tr")) candidate.classList.toggle("drop-target", candidate === row);
  });
  table.addEventListener("drop", async event => {
    const row = event.target.closest("tr[data-rule-index]");
    if (draggedRuleIndex === null || !row) return;
    event.preventDefault();
    const sourceIndex = draggedRuleIndex;
    const targetIndex = Number(row.dataset.ruleIndex);
    clearDragState();
    await moveRule(sourceIndex, targetIndex);
  });
  table.addEventListener("dragend", clearDragState);
}

mountRuleEditor();

async function saveSubscription(sync, button) {
  if (state.subscriptionSaving) return;
  state.subscriptionSaving = true;
  for (const control of document.querySelectorAll("[data-subscription-save]")) control.disabled = true;
  setBusy(button, true, sync ? "保存并同步中" : "保存中");
  const selectedInterval = document.querySelector("input[name='sync-interval']:checked");
  const body = {
    url: document.getElementById("subscription-url").value.trim(),
    name: document.getElementById("subscription-name").value.trim(),
    sync_interval_hours: Number(selectedInterval?.value ?? state.subscription?.sync_interval_hours ?? 24),
    rule_options: {
      merge_subscription_rules: document.getElementById("merge-subscription-rules").checked,
      direct_cn_ip: document.getElementById("direct-cn-ip").checked,
      use_subscription_fallback: document.getElementById("use-subscription-fallback").checked,
    },
    sync,
  };
  try {
    const payload = await api("/api/subscription", { method: "PUT", body, timeout: 60000 });
    notify(sync ? payload.sync?.message || "订阅已保存" : "订阅设置已保存，未触发同步");
    await Promise.all([loadSubscription(), ...(sync ? [refreshProxies(true)] : [])]);
  } catch (error) {
    notify(error.payload?.saved ? error.message : `保存失败：${error.message}`, true);
  } finally {
    await refreshStatus();
    state.subscriptionSaving = false;
    for (const control of document.querySelectorAll("[data-subscription-save]")) control.disabled = false;
    setBusy(button, false);
  }
}

document.getElementById("subscription-form").addEventListener("submit", event => {
  event.preventDefault();
  saveSubscription(true, document.getElementById("save-and-sync"));
});
document.getElementById("save-subscription").addEventListener("click", event => {
  saveSubscription(false, event.currentTarget);
});

async function syncSubscription(button) {
  setBusy(button, true, "同步中");
  try {
    const payload = await api("/api/sync", { method: "POST", timeout: 60000 });
    notify(payload.sync.message);
    await Promise.all([refreshStatus(), refreshProxies(true)]);
  } catch (error) { notify(error.message, true); await refreshStatus(); }
  finally { setBusy(button, false); }
}

for (const id of ["sync-now", "quick-sync"]) {
  document.getElementById(id)?.addEventListener("click", event => syncSubscription(event.currentTarget));
}

for (const container of document.querySelectorAll("[data-theme-gallery]")) mountThemeGallery(container);

document.getElementById("copy-proxy-command")?.addEventListener("click", async () => {
  if (!state.status) { notify("尚未读取本机端口", true); return; }
  const address = `http://127.0.0.1:${state.status.mixed_port}`;
  try {
    await navigator.clipboard.writeText(`export http_proxy=${address} https_proxy=${address}`);
    notify("已复制代理环境变量命令");
  } catch (error) { notify(`复制失败：${error.message}`, true); }
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) resetTraffic();
  else { refreshStatus(); refreshTraffic(); }
});

Promise.allSettled([refreshStatus(), refreshProxies(true), loadSubscription(), loadRules()]);
setInterval(refreshStatus, 3000);
setInterval(refreshTraffic, 2000);
setInterval(() => {
  if (!document.hidden) refreshProxies(true);
}, 15000);
