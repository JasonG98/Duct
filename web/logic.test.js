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

console.log("logic tests passed");
