"use strict";

const assert = require("node:assert/strict");
const logic = require("./logic.js");

const groups = {
  Auto: { type: "URLTest" },
  ManualA: { type: "Selector" },
  Fallback: { type: "Fallback" },
  ManualB: { type: "Selector" },
};
assert.deepEqual(logic.selectorFirst(["Auto", "ManualA", "Fallback", "ManualB"], groups), ["ManualA", "ManualB", "Auto", "Fallback"]);

const existing = ["MATCH,DIRECT"];
assert.deepEqual(logic.appendRules(existing, ["DOMAIN,example.com,DIRECT"]), ["MATCH,DIRECT", "DOMAIN,example.com,DIRECT"]);
assert.deepEqual(existing, ["MATCH,DIRECT"]);
assert.deepEqual(logic.moveRule(["A", "B", "C", "D"], 0, 2), ["B", "C", "A", "D"]);
assert.deepEqual(logic.moveRule(["A", "B", "C", "D"], 2, 0), ["C", "A", "B", "D"]);

const text = "\n # 注释\nDOMAIN-SUFFIX, example.com , Proxy \n\nMATCH,DIRECT\n";
assert.deepEqual(logic.ruleLines(text), ["DOMAIN-SUFFIX, example.com , Proxy", "MATCH,DIRECT"]);
assert.deepEqual(logic.ruleLines(""), []);
const parsed = logic.parseRules(text);
assert.deepEqual(parsed, [
  { line: "DOMAIN-SUFFIX, example.com , Proxy", index: 0, type: "DOMAIN-SUFFIX", expression: "example.com", policy: "Proxy", options: [] },
  { line: "MATCH,DIRECT", index: 1, type: "MATCH", expression: "", policy: "DIRECT", options: [] },
]);
assert.deepEqual(logic.parseRules("IP-CIDR,10.0.0.0/8,DIRECT,no-resolve")[0].options, ["no-resolve"]);
const reordered = logic.moveRule(logic.ruleLines(text), 1, 0);
assert.deepEqual(logic.parseRules(reordered.join("\n")).map(rule => rule.line), ["MATCH,DIRECT", "DOMAIN-SUFFIX, example.com , Proxy"]);

assert.equal(logic.stripEmoji("🇯🇵 日本[CM]"), "日本[CM]");
assert.equal(logic.stripEmoji("🌐 全球智能"), "全球智能");

const directFlow = { network: "tcp", host: "example.com", direct: true, group: "DIRECT", exit: "", bytes: 120 };
const proxyFlow = { network: "tcp", host: "example.com", direct: false, group: "DIRECT", exit: "", bytes: 120 };
assert.notEqual(logic.wireFlowKey(directFlow), logic.wireFlowKey(proxyFlow));
assert.equal(logic.wireFlowKey(directFlow), logic.wireFlowKey({ ...directFlow, bytes: 9800 }));
assert.notEqual(
  logic.wireFlowKey({ ...directFlow, host: "a\nb", group: "c" }),
  logic.wireFlowKey({ ...directFlow, host: "a", group: "b\nc" }),
);

const firstSample = logic.aggregateLinks([
  { id: "a", chains: ["🇯🇵 节点A", "AI专用"], download: 5000, upload: 1000, metadata: { host: "api.example.com" } },
  { id: "b", chains: ["DIRECT"], download: 8000, upload: 0, metadata: { host: "cn.example.com" } },
]);
assert.equal(firstSample.links.length, 2);
assert.equal(firstSample.links[0].rate, 0, "existing connection bytes must not count as instant rate");
assert.equal(firstSample.links[0].group, "DIRECT");

const secondSample = logic.aggregateLinks([
  { id: "a", chains: ["🇯🇵 节点A", "AI专用"], download: 6000, upload: 2000, metadata: { host: "api.example.com" } },
  { id: "c", chains: ["🇯🇵 节点A", "AI专用"], download: 1000, upload: 0, metadata: { host: "cdn.example.com" } },
  { id: "b", chains: ["DIRECT"], download: 12000, upload: 4000, metadata: { host: "cn.example.com" } },
  { id: "d", chains: ["DIRECT"], download: 9999, upload: 9999, metadata: { host: "other.example.com" } },
  { id: "e", chains: ["节点B", "Ghelper"], download: 100, upload: 0 },
  { id: "f", chains: ["节点C", "OtherGroup"], download: 50, upload: 0 },
], firstSample.counters, 2);
assert.deepEqual(secondSample.links.map(link => [link.group, link.exit, link.rate, link.count]), [
  ["DIRECT", "DIRECT", 4000, 2],
  ["AI专用", "节点A", 1000, 2],
  ["Ghelper", "节点B", 0, 1],
]);
assert.equal(secondSample.links[0].host, "cn.example.com");
assert.equal(secondSample.links[0].bytes, 35998);

assert.deepEqual(logic.parseConnection({ chains: ["🇯🇵 节点A", "AI专用"], download: 100, upload: 20, metadata: { host: "a.com", network: "udp" } }), {
  host: "a.com", network: "UDP", group: "AI专用", exit: "节点A", direct: false, bytes: 120,
});
assert.deepEqual(logic.parseConnection({ chains: ["DIRECT"], rulePayload: "cn" }), {
  host: "cn", network: "TCP", group: "DIRECT", exit: "", direct: true, bytes: 0,
});

assert.equal(logic.formatBytes(120).text, "120B");
assert.equal(logic.formatBytes(1536, true).text, "1.50KB/s");
assert.equal(logic.formatBytes(2 * 1024 ** 3, true).html, "2.00<small>GB/s</small>");

assert.equal(logic.truncateText("🇯🇵 节点A-长名称", 5), "🇯🇵 节…");
assert.equal(logic.truncateText("节点A-长名称", 4), "节点A…");
assert.equal(logic.truncateText("短", 5), "短");

assert.equal(logic.resolveNodeLocation("🇯🇵 日本[CM]").label, "日本");
assert.equal(logic.resolveNodeLocation("🇸🇬 新加坡[01]").label, "新加坡");
assert.equal(logic.resolveNodeLocation("美国圣何塞").label, "美西");
assert.equal(logic.resolveNodeLocation("美东-纽约").label, "美东");
assert.equal(logic.resolveNodeLocation("香港05").label, "香港");
assert.equal(logic.resolveNodeLocation("DIRECT"), null);
assert.equal(logic.resolveNodeLocation(""), null);
const fallbackLocation = logic.resolveNodeLocation("节点B");
assert.ok(fallbackLocation && Number.isFinite(fallbackLocation.lat));
assert.deepEqual(logic.resolveNodeLocation("节点B"), fallbackLocation);

console.log("logic tests passed");
