// Validates the English copy data file against every Chinese copy source.
// Run with: npm run copy:validate
await import("./data/holiday-content.js");
await import("./data/holiday-intros.js");
await import("./data/holiday-copy-en.js");

import fs from "node:fs";

const content = globalThis.YearCalendarHolidayContent || {};
const intros = globalThis.YearCalendarHolidayIntros || {};
const en = globalThis.YearCalendarHolidayCopyEn || {};

const hasHan = (s) => /[\u4e00-\u9fff]/.test(s || "");
const british = /\b(Labour|labour|Defence|defence|Colour|colour|Honour|honour|Centre|centre|Favour|favour|Neighbour|neighbour|travelled|travelling|organised|organising|recognised|recognises|cancelled|behaviour|licence)\b/i;
// "a/an" before a vowel letter is often correct (a unified, a one-party, a UNESCO),
// so only flag concrete wrong forms seen in past audits.
const articleError = /\b(a\s+(event|occasion|honor|hour|honest|old|early|important|open|army|EU)|an\s+(unified|one|university|user|unique|European|US|UK|UN))\b/i;
const misspelling = /\b(autononous|recieve|occured|seperate|definately|independant|persistant)\b/i;

const errors = [];
const warnings = [];
const counts = {};

function checkCategory(name, zhList) {
  const map = en[name] || {};
  const unique = [...new Set(zhList.filter(Boolean))];
  counts[name] = { zh: unique.length, en: Object.keys(map).length };
  const seen = new Map();
  for (const zh of unique) {
    const value = map[zh];
    if (!value || !value.trim()) {
      errors.push(`${name}: missing English for "${zh.slice(0, 40)}"`);
      continue;
    }
    if (hasHan(value)) errors.push(`${name}: English still contains Han characters: "${zh.slice(0, 30)}"`);
    if (british.test(value)) errors.push(`${name}: non-US spelling in: "${value.slice(0, 60)}"`);
    if (articleError.test(value)) errors.push(`${name}: wrong a/an usage in: "${value.slice(0, 60)}"`);
    if (misspelling.test(value)) errors.push(`${name}: misspelling in: "${value.slice(0, 60)}"`);
    if (!/\.$/.test(value.trim()) && name !== "typeLabel") {
      warnings.push(`${name}: no trailing period: "${value.slice(0, 50)}"`);
    }
    const normalized = value.trim();
    if (seen.has(normalized)) warnings.push(`${name}: shared English "${normalized.slice(0, 40)}" by "${seen.get(normalized).slice(0, 25)}" and "${zh.slice(0, 25)}"`);
    else seen.set(normalized, zh);
  }
  for (const zh of Object.keys(map)) {
    if (!unique.includes(zh)) errors.push(`${name}: orphan key not in source: "${zh.slice(0, 40)}"`);
  }
}

// 1. structured entries
const structured = content.entries || [];

// 2. curated observances from refresh script
const refreshSrc = fs.readFileSync(new URL("./refresh-holiday-data.js", import.meta.url), "utf8");
const curatedDescriptions = [];
for (const line of refreshSrc.split("\n")) {
  const match = line.match(/^\s*\["(\d{2}-\d{2})",\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)"/);
  if (match) curatedDescriptions.push(match[4]);
}

// 3. fallback templates from intro rules
const rulesSrc = fs.readFileSync(new URL("./holiday-intro-rules.js", import.meta.url), "utf8");
const fallbackTemplates = [];
for (const line of rulesSrc.split("\n")) {
  const match = line.match(/return\s+([`"])(.+?)\1;/);
  if (match && hasHan(match[2])) fallbackTemplates.push(match[2]);
}

// 4. infer templates from theme engine
const engineSrc = fs.readFileSync(new URL("./theme-engine.js", import.meta.url), "utf8");
const inferBlock = engineSrc.slice(engineSrc.indexOf("function inferThemeDescription"), engineSrc.indexOf("function inferThemeTags"));
const inferTemplates = [...inferBlock.matchAll(/return\s+`([^`]*[\u4e00-\u9fff][^`]*)`;/g)].map((m) => m[1]);

// 5. month mood intros and seasonal motif descriptions
const paletteSrc = fs.readFileSync(new URL("./theme-palettes.js", import.meta.url), "utf8");
const monthMoods = [...paletteSrc.matchAll(/intro:\s*"([^"]+)"/g)].map((m) => m[1]);
const motifSrc = fs.readFileSync(new URL("./theme-motifs.js", import.meta.url), "utf8");
const motifStart = motifSrc.indexOf("const SEASONAL_MOTIF_COPY");
const motifEnd = motifSrc.indexOf("\n};", motifStart);
const seasonalDescriptions = [];
for (const m of motifSrc.slice(motifStart, motifEnd).matchAll(/descriptions:\s*\[([^\]]+)\]/g)) {
  for (const s of m[1].matchAll(/"([^"]+)"/g)) seasonalDescriptions.push(s[1]);
}
// curated descriptions share the description category with structured copy
checkCategory("description", structured.map((e) => e.description).concat(Object.values(intros), curatedDescriptions));
checkCategory(
  "typeLabel",
  structured.map((e) => e.type).concat([
    "公众节日",
    "银行假日",
    "学校假日",
    "政府机关假日",
    "可选假日",
    "纪念日"
  ])
);
checkCategory("fallbackTemplate", fallbackTemplates);
checkCategory("inferTemplate", inferTemplates);
checkCategory("monthMood", monthMoods);
checkCategory("seasonalDesc", seasonalDescriptions);

console.log("English copy coverage:");
for (const [name, c] of Object.entries(counts)) console.log(`  ${name}: ${c.en}/${c.zh}`);
const totalEn = Object.values(counts).reduce((n, c) => n + c.en, 0);
const totalZh = Object.values(counts).reduce((n, c) => n + c.zh, 0);
console.log(`  total: ${totalEn}/${totalZh}`);
console.log(`Warnings: ${warnings.length}`);
for (const w of warnings.slice(0, 20)) console.log("  warning:", w);
if (warnings.length > 20) console.log(`  ... ${warnings.length - 20} more`);
console.log(`Errors: ${errors.length}`);
for (const e of errors.slice(0, 40)) console.error("  error:", e);
if (errors.length) process.exit(1);
