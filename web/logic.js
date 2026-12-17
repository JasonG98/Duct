(function exposeDuctLogic(global) {
  "use strict";

  function appendRules(lines, additions) {
    return [...lines, ...additions];
  }

  function moveRule(lines, sourceIndex, targetIndex) {
    const reordered = [...lines];
    const [moved] = reordered.splice(sourceIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    return reordered;
  }

  function selectorFirst(names, proxies) {
    return [...names].sort((left, right) => Number(proxies[right].type === "Selector") - Number(proxies[left].type === "Selector"));
  }

  function ruleLines(text) {
    return String(text ?? "").split("\n").map(line => line.trim()).filter(line => line && !line.startsWith("#"));
  }

  function parseRules(text) {
    return ruleLines(text).map((line, index) => {
      const parts = line.split(",").map(part => part.trim());
      const match = parts[0] === "MATCH";
      return { line, index, type: parts[0], expression: match ? "" : parts[1] || "", policy: match ? parts[1] || "" : parts[2] || "", options: parts.slice(3) };
    });
  }

  function stripEmoji(text) {
    return String(text ?? "").replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F]/gu, "").replace(/ {2,}/g, " ").trim();
  }

  function wireFlowKey(flow) {
    return JSON.stringify([flow.network, flow.host, Boolean(flow.direct), flow.group, flow.exit || ""]);
  }

  function parseConnection(connection) {
    const chains = Array.isArray(connection.chains) ? connection.chains : [];
    const exit = chains[0] || "DIRECT";
    const direct = exit === "DIRECT";
    const group = direct ? "DIRECT" : chains[chains.length - 1] || exit;
    return {
      host: connection.metadata?.host || connection.rulePayload || connection.metadata?.destinationIP || "",
      network: (connection.metadata?.network || "tcp").toUpperCase(),
      group: direct ? "DIRECT" : stripEmoji(group),
      exit: direct ? "" : stripEmoji(exit),
      direct,
      bytes: Math.max(0, (connection.download || 0) + (connection.upload || 0)),
    };
  }

  function aggregateLinks(connections, previousCounters = new Map(), elapsed = 2) {
    const counters = new Map();
    const grouped = new Map();
    for (const connection of connections) {
      if (!connection?.id) continue;
      const { host, group, exit, direct, bytes } = parseConnection(connection);
      counters.set(connection.id, bytes);
      const previous = previousCounters.get(connection.id);
      const delta = previous === undefined ? 0 : Math.max(0, bytes - previous);
      const key = `${group}\0${exit}`;
      const entry = grouped.get(key) || { key, group, exit: exit || "DIRECT", host, direct, rate: 0, bytes: 0, count: 0 };
      entry.rate += delta / elapsed;
      entry.bytes += bytes;
      entry.count += 1;
      grouped.set(key, entry);
    }
    const links = [...grouped.values()]
      .sort((left, right) => right.rate - left.rate || right.count - left.count || right.bytes - left.bytes)
      .slice(0, 3);
    return { links, counters };
  }

  function formatBytes(bytes, perSecond = false) {
    const units = ["B", "KB", "MB", "GB"];
    let value = Math.max(0, bytes);
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
    const digits = value >= 100 || unit === 0 ? 0 : value >= 10 ? 1 : 2;
    const formatted = value.toFixed(digits);
    const suffix = perSecond ? "/s" : "";
    return { html: `${formatted}<small>${units[unit]}${suffix}</small>`, text: `${formatted}${units[unit]}${suffix}` };
  }

  function truncateText(text, maxLength) {
    const value = String(text ?? "");
    const characters = Array.from(value);
    return characters.length > maxLength ? `${characters.slice(0, maxLength - 1).join("")}…` : value;
  }

  const NODE_REGIONS = [
    { label: "香港", pattern: /香港|hk\b|hong\s*kong/i, lat: 22.3, lon: 114.2 },
    { label: "台湾", pattern: /台湾|台北|台灣|tw\b|taiwan|taipei/i, lat: 25.0, lon: 121.5 },
    { label: "日本", pattern: /日本|东京|東京|大阪|jp\b|japan|tokyo|osaka/i, lat: 35.7, lon: 139.7 },
    { label: "新加坡", pattern: /新加坡|狮城|獅城|sg\b|singapore/i, lat: 1.3, lon: 103.8 },
    { label: "韩国", pattern: /韩国|韓國|首尔|首爾|kr\b|korea|seoul/i, lat: 37.6, lon: 127.0 },
    { label: "美东", pattern: /美东|美東|纽约|紐約|弗吉尼亚|new\s*york|virginia|ashburn/i, lat: 40.7, lon: -74.0 },
    { label: "美西", pattern: /美国|美國|美西|圣何塞|聖何塞|洛杉矶|洛杉磯|硅谷|舊金山|旧金山|us\b|usa|san\s*jose|los\s*angeles|silicon\s*valley|california/i, lat: 37.3, lon: -121.9 },
    { label: "英国", pattern: /英国|英國|伦敦|倫敦|uk\b|gb\b|london|britain/i, lat: 51.5, lon: -0.1 },
    { label: "德国", pattern: /德国|德國|法兰克福|法蘭克福|de\b|germany|frankfurt/i, lat: 50.1, lon: 8.7 },
    { label: "法国", pattern: /法国|法國|巴黎|fr\b|france|paris/i, lat: 48.9, lon: 2.3 },
    { label: "荷兰", pattern: /荷兰|荷蘭|阿姆斯特丹|nl\b|netherlands|amsterdam/i, lat: 52.4, lon: 4.9 },
    { label: "澳洲", pattern: /澳大利亚|澳洲|悉尼|墨爾本|墨尔本|au\b|australia|sydney/i, lat: -33.9, lon: 151.2 },
    { label: "加拿大", pattern: /加拿大|多伦多|多倫多|ca\b|canada|toronto/i, lat: 43.7, lon: -79.4 },
    { label: "印度", pattern: /印度|孟买|孟買|in\b|india|mumbai/i, lat: 19.1, lon: 72.9 },
  ];

  function resolveNodeLocation(nodeName) {
    const text = stripEmoji(nodeName);
    if (!text || text === "DIRECT") return null;
    const matched = NODE_REGIONS.find(item => item.pattern.test(text));
    if (matched) return matched;
    let hash = 0;
    for (const character of text) hash = (hash * 31 + character.charCodeAt(0)) | 0;
    return NODE_REGIONS[Math.abs(hash) % NODE_REGIONS.length];
  }

  const logic = { appendRules, moveRule, selectorFirst, ruleLines, parseRules, stripEmoji, wireFlowKey, parseConnection, aggregateLinks, formatBytes, truncateText, resolveNodeLocation };
  if (typeof module !== "undefined" && module.exports) module.exports = logic;
  else global.ductLogic = logic;
})(globalThis);
