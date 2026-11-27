# Token Launch Radar v2

[![Competition](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/idham-munandar/token-launch-radar-v2/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/idham-munandar/token-launch-radar-v2/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for the make.fun bounty
[token-radar-01](https://make.fun/bounty/token-radar-01): it reads the sealed DefiLlama
snapshot, finds the protocols that record no token yet, ranks them by what their launch
would be worth, and hands the reader a concrete plan to farm each one.

## The model

Nothing is hardcoded: every number is derived from the snapshot at run time.

- **Comps.** Protocols whose token already trades are set aside as evidence. For each
  category, their median market-cap / TVL multiple is shrunk toward the global median by
  a prior of six observations, so a category priced by one wild peer cannot hand a
  pre-token protocol an absurd value.
- **Implied value.** TVL × category multiple, adjusted for 7-day momentum (×0.55–1.60),
  track record (×0.75–1.20 by days tracked with no token) and chain breadth (up to
  ×1.24). A fully diluted figure; the detail view also shows an implied circulating
  value at an assumed launch float of 20–35% by category.
- **Opportunity score.** 0–100, blending log-scaled value, momentum, maturity and
  breadth, minus fixed penalties for each risk flag (high 14, watch 7, note 2).
- **Risk flags.** Plain-language, each derived from a snapshot field: sharp TVL outflow,
  very young listing, single-chain reach, thin peer set, missing data.
- **Farm plans.** Five concrete steps per protocol — action, cost and time — worded by
  its category, its main chain's fee level and its size.

The board covers the whole 40-protocol watchlist and keeps going below the $50M floor:
the floor is where the house stopped reading, not where this radar does.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the
output directory. Node 22, standard library only. Open `out/dashboard/index.html` in a
browser to use the dashboard: sortable, filterable, with a detail view per protocol, a
category view, and the already-trading reference set the multiples come from.

## Layout

- `main.ts` — entrypoint: snapshot in, hand-in out.
- `lib/model.ts` — the valuation model, risk flags, farm plans and board self-check.
- `dashboard/` — the static page (no framework, no network).
- `screenshots/` — the board, a detail view and a filtered view.
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored from the kit.
