# Year Calendar Wallpaper

An automated year-calendar wallpaper generator for iPhone Air. The project builds a dark illustrated calendar wallpaper every day and picks the most visually interesting holiday or cultural observance for that date.

GitHub Actions handles the routine work: refreshing the rolling holiday cache, rendering tomorrow's wallpaper ahead of the morning device fetch, generating the following 7 days, and keeping wallpaper output plus motif history in the generated archive branch.

## How It Works

The daily theme comes from a ranked list of candidates:

- public holidays from Nager.Date
- holidays from OpenHolidays
- curated cultural and international observances
- seasonal fallback themes when no suitable holiday is available

Holiday names, display labels, and short Chinese descriptions are stored in the local content database so the rendered text stays consistent and readable.

The visual system uses reusable motif rules instead of hand-drawing every holiday. Each theme selects a motif, palette, and semantic ornaments, then renders the final PNG through the canvas-based wallpaper renderer.

## Automation

- `refresh-holidays` keeps `data/holiday-cache.js` updated as a rolling future window.
- `render` creates the target date's wallpaper (one day ahead) and archives that date plus the next 7 days under `output/<year>/<year.month>/`; discarded candidate drafts are saved too.
- The iPhone Shortcut resolves the current date on the device and fetches that date's archived PNG from `generated-wallpapers`. There is no shared `today.png` alias, so each device gets the wallpaper for its own date.
- Generated image output is ignored on `main`.
- Current and archived wallpaper output, render summaries, discarded drafts, and motif history are kept on the `generated-wallpapers` branch, which is the GitHub Pages publishing branch.

## Local Commands

```bash
npm test
npm run refresh-holidays
npm run render
npm run content:validate
npm run content:gaps:check
```

Useful content-maintenance commands:

```bash
npm run content:gaps -- --limit 50
npm run content:scan -- --start YYYY-MM-DD --windows 4 --report-json holiday-content-coverage.json
```

For the maintainer-oriented checklist, see [docs/maintenance.md](docs/maintenance.md).

### Content Coverage Windows

Daily generation reports content gaps for the target date through target + 7 days,
inclusive (8 dates). The target is the next Shanghai calendar day, so a run at 06:30
produces the wallpaper for the following morning. `render-window.js` defines the
lookahead shared by rendering and coverage checking, and pins one target date for
both steps. Cache refresh retains its 90-day horizon and 14-day refresh threshold,
with the render lookahead as a minimum.

For scheduled runs the target is derived from the most recent 22:30 UTC slot plus
two days, not from the actual start time, so GitHub's scheduling delay cannot shift
the date. The final target is `max(scheduled target, last successful target + 1)`
to avoid falling permanently behind after a failed run; the last successful target
is read from `output/render-summary.json` on the `generated-wallpapers` branch. The
`workflow_dispatch` `date` input is limited to one day either side of the scheduled
target so a manual run cannot pollute the sequence. See `docs/maintenance.md` for
the full selection rules.

```bash
# Non-blocking content report with strict provider checks; omit --date to use today in Shanghai.
npm run content:gaps:render -- --date 2026-09-17
# General inclusive date-range check.
npm run content:gaps:check -- --start-date 2026-09-17 --end-date 2026-09-24
# Report gaps across the complete cache without failing on content gaps.
npm run content:gaps
# Strict full-cache check remains available for content maintenance.
npm run content:gaps:check
```

The daily, test, and cache-refresh workflows all report render-window content gaps without blocking rendering
and report full-cache gaps. The test workflow refreshes the cache when needed;
the refresh workflow pins the same date for fetching and checking content.
Missing structured content or legacy-only copy is reported but does not fail these workflows.
The renderer retains structured copy, legacy intros, and generic descriptions;
seasonal themes remain available when no holiday candidate exists.
Provider-data failures remain
fatal; a holiday-free render window is valid when the complete cache has provider
data. Requested ranges outside the cache fail instead of checking partial data.
Invalid dates, reversed ranges, and combining `--render-window` with explicit
date bounds are rejected. A single explicit bound defaults the other to the
cache boundary. `--date` is only accepted with `--render-window`.

## Notes

Chinese solar terms are intentionally not used as wallpaper themes. The project focuses on holidays, cultural observances, and fallback seasonal moods.

### Independent Health States

`output/render-summary.json` preserves existing output fields and adds `health.render`,
`health.providers`, and `health.contentCoverage`. Each uses `complete`, `degraded`, or
`failed`. A successful wallpaper can have degraded content coverage. Generated items
include `contentSource`: `structured`, `legacy`, `generic`, `curated`, or `seasonal`.
Daily Actions uploads a `wallpaper-health` artifact; failures also retain diagnostics.
Use `content:gaps:render -- --report-json tmp/render-coverage.json` for coverage details.

### Content Maintenance Backlog

`npm run content:backlog` updates `data/holiday-content-backlog.json` from the complete
cache. The independent daily maintenance workflow and future scan workflow persist
this file only when its content changes meaningfully. Each run uploads an observation
report with current `lastSeen` dates, so repeated observations do not create daily
commits. Entries track country/title identity, providers,
occurrence dates, first/last observation, and `missing`, `legacy-only`, or `resolved`
status. Provider degradation stops backlog updates, without blocking daily wallpaper
rendering. Strict checks remain available with `content:gaps:check` and
`content:audit -- --fail-on-gaps`.
