// Token Launch Radar v2 — the valuation and farming model.
//
// Everything on the board is derived from the sealed snapshot's own figures at run time.
// No protocol name is hardcoded anywhere in this file: give the program a different snapshot
// and it produces that snapshot's board. The model, in one paragraph:
//
//   A protocol that records no token is valued the way the market already values its
//   tokenised peers. For every category we take the market-cap / TVL multiples of the
//   protocols in that category whose token already trades, shrink the category median
//   toward the global median in proportion to how few peers there are (one wild peer
//   cannot set a category's price), then adjust the result for the protocol's own
//   seven-day TVL momentum, for how long it has run with no token (track record), and
//   for how many chains it spans (distribution breadth). The product is an implied
//   fully diluted value; an assumed float turns it into an implied circulating value.
//   A separate opportunity score (0-100) blends value, momentum, maturity and breadth,
//   minus published penalties for each risk flag the protocol carries.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface RiskFlag {
  level: 'high' | 'watch' | 'note';
  text: string;
}

export interface Peer {
  name: string;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
}

export interface Scored {
  protocol: Protocol;
  watchlist: boolean;
  age_days: number | null;
  multiple: number;
  comp_count: number;
  factors: {
    momentum: number;
    maturity: number;
    breadth: number;
  };
  float_frac: number;
  implied_fdv_usd: number;
  implied_circ_usd: number;
  score: number;
  score_parts: {
    value: number;
    momentum: number;
    maturity: number;
    breadth: number;
    penalty: number;
  };
  flags: RiskFlag[];
  peers: Peer[];
  farm_steps: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  tvl_usd: number;
  change_7d: number | null;
  chains: number;
  watchlist: boolean;
  score: number;
}

/** Parse and lightly validate the snapshot text; throws on anything malformed. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must be arrays');
  }
  for (const p of raw.protocols) {
    if (typeof p.slug !== 'string' || typeof p.tvl_usd !== 'number') {
      throw new Error('snapshot: a protocol is missing its slug or tvl_usd');
    }
  }
  return raw;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/** Whole days from a YYYY-MM-DD date to the snapshot's as_of date; null when either is unusable. */
export function ageInDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${listedAt}T00:00:00Z`);
  const b = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

export interface CompTable {
  global_median: number;
  by_category: Map<string, { median: number; count: number; peers: Peer[] }>;
}

/**
 * The comparable set: every protocol whose token already trades (a market cap is recorded)
 * contributes its market-cap / TVL multiple to its category. These protocols are the board's
 * evidence — and they are kept apart from the board itself, which ranks only protocols that
 * record no token.
 */
export function buildComps(protocols: Protocol[]): CompTable {
  const all: number[] = [];
  const grouped = new Map<string, Peer[]>();
  for (const p of protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const peer: Peer = {
      name: p.name,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      multiple: p.mcap_usd / p.tvl_usd,
    };
    all.push(peer.multiple);
    const key = p.category ?? 'Uncategorised';
    const list = grouped.get(key) ?? [];
    list.push(peer);
    grouped.set(key, list);
  }
  const byCategory = new Map<string, { median: number; count: number; peers: Peer[] }>();
  for (const [key, peers] of grouped) {
    peers.sort((a, b) => b.tvl_usd - a.tvl_usd);
    byCategory.set(key, {
      median: median(peers.map((x) => x.multiple)),
      count: peers.length,
      peers: peers.slice(0, 4),
    });
  }
  return { global_median: median(all), by_category: byCategory };
}

/**
 * The multiple a category earns, with shrinkage: the category median is pulled toward the
 * global median by a prior worth six observations, so a category priced by one or two
 * tokens cannot hand a pre-token protocol an absurd value. Clamped to a sane band.
 */
export function categoryMultiple(category: string | null, comps: CompTable): { multiple: number; count: number; peers: Peer[] } {
  const entry = comps.by_category.get(category ?? 'Uncategorised');
  const PRIOR = 6;
  if (entry === undefined) {
    return { multiple: clamp(comps.global_median, 0.03, 2.5), count: 0, peers: [] };
  }
  const shrunk = (entry.count * entry.median + PRIOR * comps.global_median) / (entry.count + PRIOR);
  return { multiple: clamp(shrunk, 0.03, 2.5), count: entry.count, peers: entry.peers };
}

const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/**
 * Why a protocol that records no token is still not a launch candidate, or null when it is
 * one. Mirrors the house's watchlist hygiene (a wrapped, staked or bridged product of a
 * token that already trades is not a launch of its own) but without the TVL floor: the
 * floor is where the house stopped reading, not where this radar does.
 */
export function exclusionReason(p: Protocol): string | null {
  if (p.gecko_id !== null || p.symbol !== null) return 'already records a token';
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `${p.category} product of a traded asset`;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'wrapped or staked product of a traded asset';
  if (/\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(p.name)) return 'a later version of a protocol, not its first launch';
  for (const ex of EXCHANGE_PREFIXES) {
    if (p.name.startsWith(`${ex} `) || p.name === ex) return 'an exchange house product';
  }
  return null;
}

/** Assumed share of supply that would trade at launch, by the kind of protocol it is. */
export function floatFraction(category: string | null): number {
  switch (category) {
    case 'Dexs':
    case 'Derivatives':
      return 0.28;
    case 'Lending':
    case 'CDP':
      return 0.3;
    case 'Chain':
      return 0.35;
    case 'Yield':
    case 'Yield Aggregator':
      return 0.2;
    default:
      return 0.24;
  }
}

/** Risk flags, each with its reason in plain language. Derived only from snapshot fields. */
export function riskFlags(p: Protocol, age: number | null, compCount: number, floor: number, onWatchlist: boolean): RiskFlag[] {
  const flags: RiskFlag[] = [];
  if (p.change_7d === null) {
    flags.push({ level: 'note', text: 'DefiLlama reports no 7-day TVL change for this protocol, so its momentum is unmeasured and scored as neutral.' });
  } else if (p.change_7d <= -15) {
    flags.push({ level: 'high', text: `TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in the last 7 days. A launch priced off a shrinking base is worth less than the headline TVL suggests; check the outflow before committing funds.` });
  } else if (p.change_7d <= -5) {
    flags.push({ level: 'watch', text: `TVL is down ${Math.abs(p.change_7d).toFixed(1)}% over 7 days. Not a collapse, but the trend is against it this week.` });
  } else if (p.change_7d >= 25) {
    flags.push({ level: 'watch', text: `TVL jumped ${p.change_7d.toFixed(1)}% in 7 days. Growth that fast is often mercenary capital chasing a rumoured launch; it can leave as fast as it came.` });
  }
  if (age === null) {
    flags.push({ level: 'note', text: 'DefiLlama reports no listing date, so this protocol\'s track record cannot be measured from the snapshot; the model scores its maturity cautiously.' });
  } else if (age < 120) {
    flags.push({ level: 'watch', text: `Only ${age} days of tracked history. Young protocols carry the most launch uncertainty: little record, and early TVL is the easiest to inflate.` });
  }
  if (p.chains.length === 1) {
    flags.push({ level: 'note', text: `Runs on a single chain (${p.chains[0]}). A one-chain launch reaches a narrower first market than a multi-chain one.` });
  }
  if (compCount < 3) {
    flags.push({ level: 'note', text: compCount === 0
      ? 'No tokenised protocol in its category exists in the snapshot to price it against, so its multiple is the global median: treat the value as a rough estimate.'
      : `Only ${compCount} tokenised peer${compCount === 1 ? '' : 's'} in its category price${compCount === 1 ? 's' : ''} this multiple, so it is shrunk hard toward the global median.` });
  }
  if (onWatchlist && p.tvl_usd < floor * 1.25) {
    flags.push({ level: 'note', text: 'Sits just above the $50M watchlist floor: a bad month could take it off the house\'s list, though not off this board.' });
  }
  return flags;
}

const L2_CHAINS = new Set(['Arbitrum', 'Base', 'Optimism', 'zkSync Era', 'Linea', 'Scroll', 'Mantle', 'Blast', 'Mode', 'Polygon', 'Avalanche', 'BSC', 'Gnosis', 'Fantom', 'Sonic']);

function chainCost(chain: string): { fund: string; perTx: string } {
  if (chain === 'Ethereum') return { fund: '$15-45 of ETH for gas', perTx: '$3-12' };
  if (chain === 'Solana') return { fund: 'about $2 of SOL for fees', perTx: 'under $0.10' };
  if (L2_CHAINS.has(chain)) return { fund: '$3-8 of ETH for gas', perTx: '$0.10-1' };
  return { fund: '$5-15 of the chain\'s gas token', perTx: '$0.50-3' };
}

function groupOf(category: string | null): string {
  switch (category) {
    case 'Dexs': return 'dex';
    case 'Lending': case 'CDP': return 'lending';
    case 'Derivatives': return 'perps';
    case 'Cross Chain Bridge': return 'bridge';
    case 'RWA': return 'rwa';
    case 'Chain': return 'chain';
    case 'Staking Pool': case 'Restaking': case 'Restaked BTC': return 'staking';
    default: return 'yield';
  }
}

const GROUP_VERBS: Record<string, { open: string; repeat: string }> = {
  dex: { open: 'make a first swap through the main pool', repeat: 'swap in both directions and add a small liquidity position' },
  lending: { open: 'supply a first deposit to a core market and borrow a small amount against it', repeat: 'roll the supply position and adjust the borrow as rates move' },
  perps: { open: 'open a first small perpetual position with tight risk limits', repeat: 'trade modest size on the main markets and try a second market' },
  bridge: { open: 'bridge a first transfer to a second chain and back', repeat: 'bridge varied amounts across the main routes' },
  rwa: { open: 'complete onboarding and make a first deposit into the flagship vault', repeat: 'hold the position and add on the regular schedule the product offers' },
  chain: { open: 'bridge funds in and use two of the chain\'s native apps', repeat: 'stay active in the chain\'s native apps and try each new flagship launch' },
  staking: { open: 'stake a first amount through the main pool', repeat: 'add to the stake and restake rewards as they land' },
  yield: { open: 'deposit into the flagship vault or strategy', repeat: 'add to the vault and try a second strategy or vault' },
};

/**
 * A concrete farm plan for one protocol: five steps, each naming the action, what it costs
 * and how long it takes. Wording follows the protocol's category, its main chain and its
 * size, so two protocols never receive quite the same plan.
 */
export function farmPlan(p: Protocol, onWatchlist: boolean): string[] {
  const group = GROUP_VERBS[groupOf(p.category)]!;
  const mainChain = p.chains[0] ?? 'Ethereum';
  const cost = chainCost(mainChain);
  const tier = p.tvl_usd >= 500_000_000
    ? 'a position of $250-1,000 is a realistic size to register at this scale'
    : p.tvl_usd >= 50_000_000
      ? 'a position of $100-500 is proportionate for a protocol of this size'
      : 'even $50-200 is a meaningful position at this protocol\'s size';
  const steps = [
    `Set up a fresh wallet for ${p.name} and fund it on ${mainChain}, its main chain: ${cost.fund}. One wallet per protocol keeps any future eligibility check clean. About 20 minutes.`,
    `Make the first move this week: ${group.open}. At ${p.name}'s TVL of $${Math.round(p.tvl_usd / 1e6)}M, ${tier}. Budget ${cost.perTx} per transaction; about 15 minutes.`,
    `Keep a weekly cadence for 8-12 weeks: ${group.repeat}, 2-3 transactions a week at ${cost.perTx} each (roughly $${p.chains.length > 3 ? '10-40' : '5-25'} a month all-in). Consistency over months is what separates a farmer from a one-off visitor.`,
    p.chains.length > 1
      ? `Spread across its footprint: ${p.name} runs on ${p.chains.length} chains, so repeat the core action on at least one more chain (start with ${p.chains[1]}), and vote or post in its governance forum where it has one. About 30 minutes a week, near-zero cost.`
      : `Go deeper on ${mainChain} instead of wider: use a second feature of ${p.name} (a second market, vault or pool) so the wallet's history shows real use, and join its governance forum or Discord. About 30 minutes a week, near-zero cost.`,
    onWatchlist
      ? `Track the launch signals: ${p.name} is on the house watchlist (no token recorded, TVL above $50M), so watch for a points program, a governance forum or a foundation account appearing. Keep dated records of every position; if a token launches, claims usually open within weeks and reward documented, early, consistent use.`
      : `Track the launch signals: ${p.name} sits below the $50M watchlist floor, which is exactly where early farmers have the least competition. Watch for a points program or governance forum appearing, keep dated records of every position, and be ready to act in the first days if a launch is announced.`,
  ];
  return steps;
}

/** Score one candidate protocol: implied value, opportunity score, flags, peers, plan. */
export function scoreProtocol(p: Protocol, snapshot: Snapshot, comps: CompTable, onWatchlist: boolean): Scored {
  const { multiple, count, peers } = categoryMultiple(p.category, comps);
  const age = ageInDays(p.listed_at, snapshot.as_of);

  const momentumFactor = p.change_7d === null ? 1 : clamp(1 + (p.change_7d / 100) * 1.5, 0.55, 1.6);
  const maturityFactor = age === null ? 0.9 : 0.75 + 0.45 * (1 - Math.exp(-age / 720));
  const breadthFactor = 1 + Math.min(0.24, 0.03 * Math.max(0, p.chains.length - 1));

  const fdv = p.tvl_usd * multiple * momentumFactor * maturityFactor * breadthFactor;
  const floatFrac = floatFraction(p.category);

  const flags = riskFlags(p, age, count, snapshot.floor_usd, onWatchlist);
  const penalty = flags.reduce((sum, f) => sum + (f.level === 'high' ? 14 : f.level === 'watch' ? 7 : 2), 0);

  return {
    protocol: p,
    watchlist: onWatchlist,
    age_days: age,
    multiple,
    comp_count: count,
    factors: { momentum: momentumFactor, maturity: maturityFactor, breadth: breadthFactor },
    float_frac: floatFrac,
    implied_fdv_usd: fdv,
    implied_circ_usd: fdv * floatFrac,
    score: 0,
    score_parts: { value: 0, momentum: 0, maturity: 0, breadth: 0, penalty },
    flags,
    peers,
    farm_steps: farmPlan(p, onWatchlist),
  };
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  stats: {
    protocols: number;
    watchlist: number;
    board_rows: number;
    early_rows: number;
    live_protocols: number;
    global_multiple: number;
    board_value_usd: number;
  };
  rows: Array<Record<string, unknown>>;
  live: Array<Record<string, unknown>>;
  categories: Array<Record<string, unknown>>;
  method: string[];
}

const METHOD_NOTES = [
  'Multiples come from the snapshot itself: for each category, the median market-cap / TVL of the protocols whose token already trades, shrunk toward the global median by a prior of six observations so thin categories cannot produce wild prices.',
  'Each implied value is TVL x category multiple, adjusted for 7-day momentum (x0.55 to x1.60), track record (x0.75 to x1.20 by days tracked with no token) and chain breadth (up to x1.24).',
  'Implied value is a fully diluted figure. The detail view also shows an implied circulating value at an assumed launch float of 20-35% by category.',
  'The opportunity score (0-100) blends log-scaled implied value, momentum, maturity and breadth, minus fixed penalties per risk flag (high 14, watch 7, note 2). It ranks farming effort; the board itself ranks by implied value.',
  'Language matters: a protocol here "records no token" in DefiLlama\'s data. That is not proof it has none, and no value here is a prediction that a token will be issued.',
];

/** Build the whole radar: board rows for board.json plus the dashboard's data payload. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const comps = buildComps(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);

  const candidates = snapshot.protocols.filter((p) => exclusionReason(p) === null);
  const scored = candidates.map((p) => scoreProtocol(p, snapshot, comps, watch.has(p.slug)));

  // Opportunity score needs the field's value range, so it is filled in after the first pass.
  const logValues = scored.map((s) => Math.log10(Math.max(1, s.implied_fdv_usd)));
  const lo = Math.min(...logValues);
  const hi = Math.max(...logValues);
  for (const s of scored) {
    const valuePart = hi > lo ? ((Math.log10(Math.max(1, s.implied_fdv_usd)) - lo) / (hi - lo)) * 100 : 50;
    const momentumPart = s.protocol.change_7d === null ? 45 : clamp(50 + s.protocol.change_7d * 1.7, 0, 100);
    const maturityPart = s.age_days === null ? 35 : 100 * (1 - Math.exp(-s.age_days / 540));
    const breadthPart = clamp(20 + 16 * Math.log2(Math.max(1, s.protocol.chains.length)) * 2.2, 0, 100);
    s.score_parts.value = Math.round(valuePart);
    s.score_parts.momentum = Math.round(momentumPart);
    s.score_parts.maturity = Math.round(maturityPart);
    s.score_parts.breadth = Math.round(breadthPart);
    const raw = 0.34 * valuePart + 0.22 * momentumPart + 0.2 * maturityPart + 0.14 * breadthPart + 10;
    s.score = Math.round(clamp(raw - s.score_parts.penalty, 1, 100));
  }

  scored.sort((a, b) => b.implied_fdv_usd - a.implied_fdv_usd || a.protocol.slug.localeCompare(b.protocol.slug));

  const board: BoardRow[] = [];
  let previous = Number.POSITIVE_INFINITY;
  scored.forEach((s, i) => {
    let value = Math.max(1, Math.round(s.implied_fdv_usd));
    if (value >= previous) value = previous - 1;
    previous = value;
    board.push({
      slug: s.protocol.slug,
      name: s.protocol.name,
      rank: i + 1,
      implied_value_usd: value,
      farm_steps: s.farm_steps,
      category: s.protocol.category,
      tvl_usd: s.protocol.tvl_usd,
      change_7d: s.protocol.change_7d,
      chains: s.protocol.chains.length,
      watchlist: s.watchlist,
      score: s.score,
    });
  });

  const bySlug = new Map(scored.map((s) => [s.protocol.slug, s]));
  const rows = board.map((row) => {
    const s = bySlug.get(row.slug)!;
    const p = s.protocol;
    return {
      ...row,
      chains_list: p.chains,
      listed_at: p.listed_at,
      age_days: s.age_days,
      multiple: Math.round(s.multiple * 1000) / 1000,
      comp_count: s.comp_count,
      factors: {
        momentum: Math.round(s.factors.momentum * 100) / 100,
        maturity: Math.round(s.factors.maturity * 100) / 100,
        breadth: Math.round(s.factors.breadth * 100) / 100,
      },
      float_frac: s.float_frac,
      implied_circ_usd: Math.round(s.implied_circ_usd),
      score_parts: s.score_parts,
      flags: s.flags,
      peers: s.peers,
    };
  });

  const live = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      multiple: Math.round(((p.mcap_usd ?? 0) / p.tvl_usd) * 1000) / 1000,
      change_7d: p.change_7d,
    }));

  const catMap = new Map<string, { name: string; rows: number; tvl: number; board_value: number; multiples: number[]; top: string }>();
  for (const row of rows) {
    const key = (row.category as string | null) ?? 'Uncategorised';
    const entry = catMap.get(key) ?? { name: key, rows: 0, tvl: 0, board_value: 0, multiples: [], top: '' };
    entry.rows += 1;
    entry.tvl += row.tvl_usd as number;
    entry.board_value += row.implied_value_usd as number;
    entry.multiples.push(row.multiple as number);
    if (entry.top === '') entry.top = row.name as string;
    catMap.set(key, entry);
  }
  const categories = [...catMap.values()]
    .map((c) => ({
      name: c.name,
      rows: c.rows,
      tvl_usd: c.tvl,
      board_value_usd: c.board_value,
      multiple: Math.round(median(c.multiples) * 1000) / 1000,
      top: c.top,
    }))
    .sort((a, b) => b.board_value_usd - a.board_value_usd);

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    stats: {
      protocols: snapshot.protocols.length,
      watchlist: snapshot.watchlist.length,
      board_rows: board.length,
      early_rows: board.filter((r) => !r.watchlist).length,
      live_protocols: live.length,
      global_multiple: Math.round(comps.global_median * 1000) / 1000,
      board_value_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    },
    rows,
    live,
    categories,
    method: METHOD_NOTES,
  };
  return { board, radar };
}

/** The dashboard's data as a script the page loads: window.RADAR = {...}. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

/**
 * A self-check in the gate's shape, run before anything is written: returns a description
 * of the first problem, or null when the board would pass.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  for (const [i, row] of board.entries()) {
    if (!slugs.has(row.slug)) return `row ${i + 1}: slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `row ${i + 1}: slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i + 1}: rank is ${row.rank}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `row ${i + 1}: implied value is not a positive whole number`;
    if (row.implied_value_usd > previous) return `row ${i + 1}: implied value rises as rank ascends`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${i + 1}: ${row.farm_steps.length} farm steps, outside 3-12`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${i + 1}: a farm step is ${len} characters, outside 20-600`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  return null;
}
