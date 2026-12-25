import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

function engine() {
  const context = vm.createContext({});
  vm.runInContext("globalThis.window = globalThis", context);
  for (const file of ["theme-palettes.js", "theme-motifs.js", "theme-ranking-rules.js", "holiday-intro-rules.js", "theme-engine.js"]) {
    vm.runInContext(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), context);
  }
  return context;
}

const christmas = { title: "Christmas Day", motif: "fireworks" };

test("themeVariant without a date keeps the legacy hash result", () => {
  const context = engine();
  const text = "Christmas Day:fireworks:8";
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  context.theme = christmas;
  assert.equal(vm.runInContext("themeVariant(theme, 8, 8)", context), hash % 8);
});

test("themeVariant with a date salt varies across years for the same holiday", () => {
  const context = engine();
  context.theme = christmas;
  context.d2025 = new Date(2025, 11, 25);
  context.d2026 = new Date(2026, 11, 25);
  const v2025 = vm.runInContext("themeVariant(theme, 16, 8, d2025)", context);
  const v2026 = vm.runInContext("themeVariant(theme, 16, 8, d2026)", context);
  assert.notEqual(v2025, v2026);
});

test("compositionForDate is deterministic and varies across consecutive days", () => {
  const context = engine();
  context.theme = christmas;
  context.d24 = new Date(2026, 11, 24);
  context.d25 = new Date(2026, 11, 25);
  context.d26 = new Date(2026, 11, 26);
  const c24 = vm.runInContext("compositionForDate(theme, d24)", context);
  const c25 = vm.runInContext("compositionForDate(theme, d25)", context);
  const c26 = vm.runInContext("compositionForDate(theme, d26)", context);
  const c25Again = vm.runInContext("compositionForDate(theme, new Date(2026, 11, 25))", context);

  assert.deepEqual(c25, c25Again);
  assert.equal(c25.dateKey, "2026-12-25");
  assert.notDeepEqual(c24, c25);
  assert.notDeepEqual(c25, c26);
  assert.notDeepEqual(c24, c26);
  assert.equal(c25.layout, 2);
  assert.equal(c25.anchor, 3);
});

test("composition fields stay in their expected ranges", () => {
  const context = engine();
  context.theme = christmas;
  for (let day = 1; day <= 31; day++) {
    context.d = new Date(2026, 11, day);
    const comp = vm.runInContext("compositionForDate(theme, d)", context);
    assert.ok(comp.layout >= 0 && comp.layout < 4);
    assert.ok(comp.anchor >= 0 && comp.anchor < 4);
    assert.ok(comp.density >= 0 && comp.density < 3);
    assert.ok(comp.accentLead >= 0 && comp.accentLead < 3);
    assert.ok(comp.motifVariant >= 0 && comp.motifVariant < 4);
    assert.ok(comp.atmosphereVariant >= 0 && comp.atmosphereVariant < 7);
    assert.ok(comp.ornamentVariant >= 0 && comp.ornamentVariant < 9);
  }
});
