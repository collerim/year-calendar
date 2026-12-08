export const RENDER_LOOKAHEAD_DAYS = 7;
export const RENDER_TARGET_OFFSET_DAYS = 1;

const SCHEDULED_SLOT_HOUR_UTC = 22;
const SCHEDULED_SLOT_MINUTE_UTC = 30;

function shanghaiDateKey(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
}

export function parseDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) throw new Error(`Invalid date: ${value}`);
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error(`Invalid date: ${value}`);
  }
  return date;
}

export function addDaysToDateKey(dateKey, days) {
  const date = parseDateKey(dateKey);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function renderWindow(baseDate = shanghaiDateKey()) {
  const end = addDaysToDateKey(baseDate, RENDER_LOOKAHEAD_DAYS);
  return { start: baseDate, end };
}

export function renderTargetWindow(baseDate = shanghaiDateKey()) {
  return renderWindow(addDaysToDateKey(baseDate, RENDER_TARGET_OFFSET_DAYS));
}

export function scheduledRenderTargetWindow(now = new Date()) {
  const utcNow = new Date(now.toISOString());
  const slot = new Date(Date.UTC(
    utcNow.getUTCFullYear(),
    utcNow.getUTCMonth(),
    utcNow.getUTCDate(),
    SCHEDULED_SLOT_HOUR_UTC,
    SCHEDULED_SLOT_MINUTE_UTC
  ));
  if (utcNow < slot) slot.setUTCDate(slot.getUTCDate() - 1);
  // 槽位 UTC 日期 +2 = 该槽位对应的北京日期 +1，即要生成的壁纸日期。
  return renderWindow(addDaysToDateKey(slot.toISOString().slice(0, 10), RENDER_TARGET_OFFSET_DAYS + 1));
}

export function resolveRenderTarget({ scheduledTarget, lastTarget = null, manualDate = null }) {
  parseDateKey(scheduledTarget);
  if (manualDate) parseDateKey(manualDate);
  if (lastTarget) parseDateKey(lastTarget);

  if (manualDate) {
    const lower = addDaysToDateKey(scheduledTarget, -1);
    const upper = addDaysToDateKey(scheduledTarget, 1);
    if (manualDate < lower || manualDate > upper) {
      throw new Error(`Manual date ${manualDate} must be within ${lower}..${upper} of scheduled target ${scheduledTarget}`);
    }
    return manualDate;
  }

  const sequential = lastTarget ? addDaysToDateKey(lastTarget, 1) : null;
  return sequential && sequential > scheduledTarget ? sequential : scheduledTarget;
}
