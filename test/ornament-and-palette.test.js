import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

function loadEngine() {
  const context = vm.createContext({});
  vm.runInContext("globalThis.window = globalThis", context);
  for (const file of ["theme-palettes.js", "theme-motifs.js", "theme-ranking-rules.js", "holiday-intro-rules.js", "theme-engine.js"]) {
    vm.runInContext(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), context);
  }
  return context;
}

function loadOrnaments() {
  const context = vm.createContext({
    hasTag: (theme, tag) => Boolean(theme?.tags?.includes(tag)),
    themeVariant: () => 0
  });
  vm.runInContext(fs.readFileSync(new URL("../ornament-renderers.js", import.meta.url), "utf8"), context);
  return context;
}

test("country palette leads over occasion palette while keeping a seasonal tint", () => {
  const context = loadEngine();
  const theme = {
    title: "Christmas Day",
    caption: "Christmas Day · United States",
    gradient: ["#000000", "#000000", "#000000"],
    accent: "#000000",
    secondary: "#000000",
    tags: [],
    source: { countryCode: "US", countryName: "United States" }
  };
  context.theme = theme;
  const occasionPalettes = vm.runInContext("OCCASION_PALETTES", context);
  const result = vm.runInContext("applyCulturalPalette(theme)", context);
  assert.notDeepEqual(result.gradient, occasionPalettes[0][1].gradient);
  assert.equal(result.gradient[0], result.gradient[0].toLowerCase());
  assert.equal(result.accent, result.accent.toLowerCase());
  assert.ok(result.tags.includes("civic"), "country tags should be merged");
  assert.ok(result.tags.includes("winter"), "occasion tags should still be merged");
});

test("occasion palette applies when no country palette exists", () => {
  const context = loadEngine();
  const theme = {
    title: "Christmas Day",
    caption: "Christmas Day · International",
    gradient: ["#000000", "#000000", "#000000"],
    accent: "#000000",
    secondary: "#000000",
    tags: [],
    source: { countryCode: "INTL", countryName: "International" }
  };
  context.theme = theme;
  const occasionPalettes = vm.runInContext("OCCASION_PALETTES", context);
  const result = vm.runInContext("applyCulturalPalette(theme)", context);
  assert.deepEqual(result.gradient, occasionPalettes[0][1].gradient);
});

test("ornament selection is deterministic, capped, and varies by variant", () => {
  const context = loadOrnaments();
  const groups = Array.from({ length: 8 }, (_, index) => [`group-${index}`, index]);
  context.groups = groups;
  const pick = (variant, limit) => vm.runInContext(`selectOrnamentGroups(groups, ${variant}, ${limit})`, context)
    .map(([, index]) => index);

  assert.equal(pick(3, 3).length, 3);
  assert.deepEqual(pick(3, 3), pick(3, 3));
  assert.notDeepEqual(pick(3, 3), pick(4, 3));
  assert.deepEqual(pick(3, 12), [0, 1, 2, 3, 4, 5, 6, 7]);
});
