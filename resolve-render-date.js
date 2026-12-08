import { spawnSync } from "node:child_process";
import { scheduledRenderTargetWindow, resolveRenderTarget } from "./render-window.js";

const ASSET_BRANCH = process.env.ASSET_BRANCH || "generated-wallpapers";
const SUMMARY_PATH = "output/render-summary.json";

function readLastTarget() {
  spawnSync("git", ["fetch", "origin", `${ASSET_BRANCH}:refs/remotes/origin/${ASSET_BRANCH}`], { encoding: "utf8" });
  const result = spawnSync("git", ["show", `origin/${ASSET_BRANCH}:${SUMMARY_PATH}`], { encoding: "utf8" });
  if (result.status !== 0) return null;
  try {
    const summary = JSON.parse(result.stdout);
    if (summary?.health?.render?.status !== "complete") return null;
    return typeof summary.baseDate === "string" ? summary.baseDate : null;
  } catch {
    return null;
  }
}

const scheduledTarget = scheduledRenderTargetWindow().start;
const manualDate = process.env.INPUT_DATE?.trim() || null;
const lastTarget = readLastTarget();
const target = resolveRenderTarget({ scheduledTarget, lastTarget, manualDate });

console.log(`RENDER_DATE=${target}`);
console.error(`scheduled=${scheduledTarget} last=${lastTarget || "none"} manual=${manualDate || "none"} target=${target}`);
