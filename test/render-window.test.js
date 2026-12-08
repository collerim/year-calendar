import test from "node:test";
import assert from "node:assert/strict";
import {
  renderTargetWindow,
  scheduledRenderTargetWindow,
  resolveRenderTarget,
  RENDER_LOOKAHEAD_DAYS,
  RENDER_TARGET_OFFSET_DAYS
} from "../render-window.js";

test("render target window starts one day ahead and keeps the lookahead", () => {
  assert.equal(RENDER_TARGET_OFFSET_DAYS, 1);
  assert.equal(RENDER_LOOKAHEAD_DAYS, 7);
  assert.deepEqual(renderTargetWindow("2026-12-08"), { start: "2026-12-09", end: "2026-12-16" });
  assert.deepEqual(renderTargetWindow("2026-12-31"), { start: "2027-01-01", end: "2027-01-08" });
});

test("scheduled target flips at the 22:30 UTC slot boundary", () => {
  assert.equal(scheduledRenderTargetWindow(new Date("2026-12-08T22:29:00Z")).start, "2026-12-09");
  assert.equal(scheduledRenderTargetWindow(new Date("2026-12-08T22:31:00Z")).start, "2026-12-10");
});

test("scheduled target survives a run delayed into the next calendar day", () => {
  assert.equal(scheduledRenderTargetWindow(new Date("2026-12-09T04:30:00Z")).start, "2026-12-10");
});

test("scheduled target crosses the year boundary", () => {
  assert.equal(scheduledRenderTargetWindow(new Date("2026-12-31T22:31:00Z")).start, "2027-01-02");
});

test("resolve target uses the scheduled target in the normal case", () => {
  assert.equal(resolveRenderTarget({ scheduledTarget: "2026-12-10", lastTarget: "2026-12-09" }), "2026-12-10");
  assert.equal(resolveRenderTarget({ scheduledTarget: "2026-12-10" }), "2026-12-10");
});

test("resolve target advances past a stale last target without backfilling", () => {
  assert.equal(resolveRenderTarget({ scheduledTarget: "2026-12-11", lastTarget: "2026-12-09" }), "2026-12-11");
});

test("resolve target advances past a last target already ahead", () => {
  assert.equal(resolveRenderTarget({ scheduledTarget: "2026-12-10", lastTarget: "2026-12-11" }), "2026-12-12");
});

test("manual date is accepted only within one day of the scheduled target", () => {
  for (const date of ["2026-12-08", "2026-12-09", "2026-12-10"]) {
    assert.equal(resolveRenderTarget({ scheduledTarget: "2026-12-09", manualDate: date }), date);
  }
  for (const date of ["2026-12-07", "2026-12-11"]) {
    assert.throws(() => resolveRenderTarget({ scheduledTarget: "2026-12-09", manualDate: date }), /must be within/);
  }
});

test("invalid dates are rejected for all inputs", () => {
  assert.throws(() => resolveRenderTarget({ scheduledTarget: "2026-02-30" }), /Invalid date/);
  assert.throws(() => resolveRenderTarget({ scheduledTarget: "2026-12-09", manualDate: "2026-02-30" }), /Invalid date/);
  assert.throws(() => resolveRenderTarget({ scheduledTarget: "2026-12-09", lastTarget: "2026-02-30" }), /Invalid date/);
});
