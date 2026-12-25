import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

function loadRefreshData() {
  const context = vm.createContext({});
  context.window = context;
  context.globalThis = context;
  context.process = process;
  context.fs = fs;
  context.path = { join: (...parts) => parts.join("/") };
  context.createHolidayCacheBuilder = () => ({});
  context.RENDER_LOOKAHEAD_DAYS = 8;
  context.ThemeRankingRules = { withRankingMetadata: (theme) => theme };
  const source = fs.readFileSync(new URL("../refresh-holiday-data.js", import.meta.url), "utf8");
  const definitions = source.slice(0, source.indexOf("const options = parseArgs"))
    .replace(/^(?:await )?import\b.*;$/gm, "");
  vm.runInContext(definitions, context);
  return context;
}

const christmas = { name: "Christmas Day", localName: "Christmas Day", types: ["Public"] };
const international = { code: "INTL", name: "International", affinity: 3 };

test("selectMotif without a date keeps the primary semantic match", () => {
  const context = loadRefreshData();
  assert.equal(context.selectMotif(christmas, international), context.primaryMotifForHoliday(christmas, international));
});

test("selectMotif rotates deterministically across years within semantic alternatives", () => {
  const context = loadRefreshData();
  const primary = context.primaryMotifForHoliday(christmas, international);
  const rotation = vm.runInContext("HOLIDAY_MOTIF_ROTATION", context);
  const allowed = new Set([primary, ...rotation[primary]]);
  const results = [];
  for (let year = 2024; year <= 2028; year++) {
    const date = context.dateFromKey(`${year}-12-25`);
    const motif = context.selectMotif(christmas, international, date);
    assert.ok(allowed.has(motif), `${motif} should stay in the semantic pool`);
    assert.equal(motif, context.selectMotif(christmas, international, context.dateFromKey(`${year}-12-25`)));
    results.push(motif);
  }
  assert.ok(new Set(results).size > 1, "the same holiday should vary across years");
});

test("Day of the Dead themes can reach the marigold motif", () => {
  const context = loadRefreshData();
  const muertos = { name: "Dia de Muertos", localName: "Día de Muertos", types: ["Public"] };
  const mexico = { code: "MX", name: "Mexico", affinity: 3 };
  const motifs = new Set();
  for (let year = 2024; year <= 2030; year++) {
    motifs.add(context.selectMotif(muertos, mexico, context.dateFromKey(`${year}-11-02`)));
  }
  assert.ok(motifs.has("marigold"), "marigold should not be permanently shadowed by earlier rules");
});
