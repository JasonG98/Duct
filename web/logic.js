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

  const logic = { appendRules, moveRule, selectorFirst, ruleLines, parseRules, stripEmoji };
  if (typeof module !== "undefined" && module.exports) module.exports = logic;
  else global.ductLogic = logic;
})(globalThis);
