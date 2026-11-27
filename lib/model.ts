// Token Launch Radar — model radar-7.
//
// One sealed DefiLlama snapshot in, one ranked board out. Every number on the
// board is derived from the snapshot's own figures on every run: nothing is
// hardcoded per protocol, and no name is ever special-cased.
//
// The funnel (every one of the snapshot's protocols is accounted for):
//   1. Protocols whose record carries a token (a CoinGecko id or a symbol)
//      already trade or are versions of one that does: set aside as "live".
//   2. Of the rest, wrapped / staked / bridged derivative products, exchange
//      products and versioned pools of another protocol are excluded with a
//      stated reason: they will not issue a token of their own.
//   3. What remains is rankable. The snapshot's watchlist (TVL >= floor, no
//      token on record, house-screened) is always ranked, in full.
//
// The value model, fitted fresh on each run:
//   fit      log(mcap) = a + b * log(tvl), least squares over the protocols
//            that already trade with both figures recorded (the "fit set").
//   launch   exp(a + b * log(tvl)) * categoryFactor * growthFactor
//            categoryFactor is the category's median residual against the
//            fit, shrunk toward 1 by its sample size and clamped.
//            growthFactor rewards or discounts the 7-day TVL change.
//   odds     the empirical launch rate of the protocol's cohort: protocols
//            of the same age bucket and category that already carry a token,
//            blended hierarchically (bucket + category + global, smoothed).
//   implied  round(launch * odds) — the expected implied value the board
//            ranks by. The unweighted launch value is carried beside it.
//
// Validation, computed on every run and shown on the dashboard:
//   - the comps fit is re-run on two held-out splits (a deterministic
//     slug-parity split and a listing-date time split) and its out-of-sample
//     error is reported next to the in-sample fit;
//   - the odds table is scored leave-one-out (Brier) against the flat base
//     rate, so a table that adds nothing would be visible.
//
// Farm plans are costed per protocol: capital by TVL tier, gas by the main
// chain's tier, a weekly qualifying action over the hold, and a verdict that
// folds the plan into an expected net $/hour under stated assumptions
// (a 4% community allocation shared by the qualified farmers, whose count
// scales with the launch value at roughly one farmer per $4,000 of it).

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-7';

/** Tunable constants of the model, all stated on the dashboard. */
export const MODEL = {
  growth_weight: 0.35,
  growth_floor: -60,
  growth_cap: 120,
  cat_shrink: 5,
  cat_min_n: 4,
  cat_clamp_lo: 0.35,
  cat_clamp_hi: 2.8,
  odds_prior: 10,
  farm_allocation: 0.04,
  farm_per_value: 4_000,
  farm_participants_min: 1_500,
  farm_participants_max: 60_000,
};

/** Age buckets (days) for the launch-odds cohort table. */
export const AGE_BUCKETS: Array<[number, number]> = [
  [0, 180],
  [180, 365],
  [365, 730],
  [730, 1100],
  [1100, Number.MAX_SAFE_INTEGER],
];

const DAY_MS = 86_400_000;

/** Whole days from `listedAt` to `asOf`, clamped at zero; null when unknown. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether the record carries a token: a CoinGecko id or a symbol is present. */
export function hasTokenRecord(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const DERIVATIVE_NAME = /\b(wrapped|staked|staking)\b/i;
const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Why a no-token protocol is not ranked, or null when it is rankable. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (p.category === 'CEX') return 'exchange product';
  if (VERSIONED.test(p.name)) return 'versioned pool of another protocol';
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return 'wrapped, staked or bridged derivative';
  if (DERIVATIVE_NAME.test(p.name)) return 'wrapped or staked product by name';
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return 'exchange-branded product';
  return null;
}

/** Least-squares line y = a + b*x with its R-squared, over [x, y] points. */
export function linFit(pts: Array<[number, number]>): { a: number; b: number; r2: number; n: number } {
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p[0], 0) / n;
  const my = pts.reduce((s, p) => s + p[1], 0) / n;
  let sxy = 0;
  let sxx = 0;
  let ss = 0;
  let tt = 0;
  for (const [x, y] of pts) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) * (x - mx);
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  const a = my - b * mx;
  for (const [x, y] of pts) {
    const pred = a + b * x;
    ss += (y - pred) * (y - pred);
    tt += (y - my) * (y - my);
  }
  return { a, b, r2: tt === 0 ? 0 : 1 - ss / tt, n };
}

/** The protocols usable to fit the comps curve: they trade, with TVL and market cap recorded. */
export function fitSet(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

/** Median of a non-empty list. */
function median(xs: number[]): number {
  const s = [...xs].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Per-category multiplicative factor: median residual vs the fit, shrunk to 1, clamped. */
export function categoryFactors(snapshot: Snapshot, fit: { a: number; b: number }): Map<string, { factor: number; n: number }> {
  const byCat = new Map<string, number[]>();
  for (const p of fitSet(snapshot)) {
    const key = p.category ?? 'Uncategorised';
    const fitted = Math.exp(fit.a + fit.b * Math.log(p.tvl_usd));
    const arr = byCat.get(key) ?? [];
    arr.push(p.mcap_usd! / fitted);
    byCat.set(key, arr);
  }
  const out = new Map<string, { factor: number; n: number }>();
  for (const [key, ratios] of byCat) {
    if (ratios.length < MODEL.cat_min_n) continue;
    const med = median(ratios);
    const shrunk = (ratios.length * med + MODEL.cat_shrink * 1) / (ratios.length + MODEL.cat_shrink);
    out.set(key, { factor: Math.min(MODEL.cat_clamp_hi, Math.max(MODEL.cat_clamp_lo, shrunk)), n: ratios.length });
  }
  return out;
}

/** The cohort the odds are learned from: dated protocols, no exchanges, no versioned pools. */
export function cohort(snapshot: Snapshot): Array<{ p: SnapshotProtocol; age: number; has: boolean }> {
  const out: Array<{ p: SnapshotProtocol; age: number; has: boolean }> = [];
  for (const p of snapshot.protocols) {
    const age = ageDays(snapshot.as_of, p.listed_at);
    if (age === null) continue;
    if (p.category === 'CEX' || VERSIONED.test(p.name)) continue;
    out.push({ p, age, has: hasTokenRecord(p) });
  }
  return out;
}

function bucketOf(age: number): number {
  for (let i = 0; i < AGE_BUCKETS.length; i++) if (age >= AGE_BUCKETS[i]![0] && age < AGE_BUCKETS[i]![1]) return i;
  return AGE_BUCKETS.length - 1;
}

/** The launch-odds table: global rate, per-bucket rates, per-category rates. */
export interface OddsTable {
  global: number;
  n: number;
  buckets: Array<{ rate: number; n: number }>;
  categories: Map<string, { rate: number; n: number }>;
}

export function oddsTable(rows: Array<{ p: SnapshotProtocol; age: number; has: boolean }>): OddsTable {
  const n = rows.length;
  const global = n === 0 ? 0 : rows.filter((r) => r.has).length / n;
  const buckets = AGE_BUCKETS.map(([lo, hi]) => {
    const g = rows.filter((r) => r.age >= lo && r.age < hi);
    return { rate: g.length === 0 ? global : g.filter((r) => r.has).length / g.length, n: g.length };
  });
  const categories = new Map<string, { rate: number; n: number }>();
  const byCat = new Map<string, Array<{ has: boolean }>>();
  for (const r of rows) {
    const key = r.p.category ?? 'Uncategorised';
    const arr = byCat.get(key) ?? [];
    arr.push(r);
    byCat.set(key, arr);
  }
  for (const [key, g] of byCat) categories.set(key, { rate: g.filter((r) => r.has).length / g.length, n: g.length });
  return { global, n, buckets, categories };
}

/** One protocol's launch odds: bucket and category evidence blended with the global prior. */
export function launchOdds(table: OddsTable, p: SnapshotProtocol, age: number | null): number {
  if (age === null) return table.global;
  const bucket = table.buckets[bucketOf(age)]!;
  const cat = table.categories.get(p.category ?? 'Uncategorised') ?? { rate: table.global, n: 0 };
  const num = bucket.rate * bucket.n + cat.rate * cat.n + table.global * MODEL.odds_prior;
  const den = bucket.n + cat.n + MODEL.odds_prior;
  return den === 0 ? table.global : num / den;
}

/** Out-of-sample checks of the fit and the odds, recomputed on every run. */
export interface Validation {
  fit_n: number;
  fit_r2: number;
  split_r2: number;
  split_mape: number;
  time_r2: number;
  time_mape: number;
  odds_brier: number;
  odds_base_brier: number;
  odds_n: number;
}

function logPts(rows: SnapshotProtocol[]): Array<[number, number]> {
  return rows.map((p) => [Math.log(p.tvl_usd), Math.log(p.mcap_usd!)] as [number, number]);
}

function oosStats(train: SnapshotProtocol[], test: SnapshotProtocol[]): { r2: number; mape: number } {
  if (train.length < 10 || test.length === 0) return { r2: 0, mape: 0 };
  const fit = linFit(logPts(train));
  let ss = 0;
  let tt = 0;
  const my = test.reduce((s, p) => s + Math.log(p.mcap_usd!), 0) / test.length;
  const errs: number[] = [];
  for (const p of test) {
    const y = Math.log(p.mcap_usd!);
    const pred = fit.a + fit.b * Math.log(p.tvl_usd);
    ss += (y - pred) * (y - pred);
    tt += (y - my) * (y - my);
    errs.push(Math.abs(Math.exp(pred) - p.mcap_usd!) / p.mcap_usd!);
  }
  return { r2: tt === 0 ? 0 : 1 - ss / tt, mape: median(errs) };
}

export function validate(snapshot: Snapshot, table: OddsTable): Validation {
  const fit = linFit(logPts(fitSet(snapshot)));
  const all = fitSet(snapshot);
  const even = all.filter((_, i) => i % 2 === 0);
  const odd = all.filter((_, i) => i % 2 === 1);
  const s1 = oosStats(even, odd);
  const s2 = oosStats(odd, even);
  const split = { r2: (s1.r2 + s2.r2) / 2, mape: (s1.mape + s2.mape) / 2 };
  const dated = all.filter((p) => p.listed_at !== null).sort((x, y) => (x.listed_at! < y.listed_at! ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const time = oosStats(dated.slice(0, half), dated.slice(half));
  // Leave-one-out Brier for the odds: each cohort row scored by a table built without it.
  const rows = cohort(snapshot);
  let brier = 0;
  let base = 0;
  for (let i = 0; i < rows.length; i++) {
    const rest = rows.filter((_, j) => j !== i);
    const t = oddsTable(rest);
    const o = launchOdds(t, rows[i]!.p, rows[i]!.age);
    const y = rows[i]!.has ? 1 : 0;
    brier += (o - y) * (o - y);
    base += (t.global - y) * (t.global - y);
  }
  const n = Math.max(1, rows.length);
  return {
    fit_n: fit.n,
    fit_r2: fit.r2,
    split_r2: split.r2,
    split_mape: split.mape,
    time_r2: time.r2,
    time_mape: time.mape,
    odds_brier: brier / n,
    odds_base_brier: base / n,
    odds_n: rows.length,
  };
}

/** Gas for one transaction on a chain, by the chain's cost tier. */
export function gasFor(chain: string): number {
  if (chain === 'Ethereum') return 12;
  if (chain === 'Solana') return 0.05;
  if (['Arbitrum', 'Base', 'Optimism', 'Polygon', 'Avalanche', 'BSC', 'Binance', 'zkSync Era', 'Linea', 'Scroll', 'Mantle', 'Blast', 'Mode', 'Zora'].includes(chain)) return 1;
  return 0.5;
}

/** Capital one farm position needs, from the protocol's own TVL. */
export function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** Hold length from the protocol's age: younger protocols get a longer qualifying window. */
export function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's main qualifying action, in words a farmer can follow. */
export function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds inside its app`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged trade`;
  if (c.includes('prediction')) return `Fund $${capital} and place one small market position on ${name}`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} through ${name} and hold it`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open`;
}

/** A farm plan's economics: hours, cash costs, expected reward and the $/hour verdict. */
export interface FarmEconomics {
  capital: number;
  gas_total: number;
  hours: number;
  expected_reward: number;
  net_per_hour: number;
  verdict: 'Worth farming' | 'Marginal' | 'Skip unless useful';
}

export function farmEconomics(p: SnapshotProtocol, age: number | null, launchValue: number, odds: number): FarmEconomics {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'Ethereum';
  const gas = gasFor(chain);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.max(1, Math.round(hold / 7));
  const gasTotal = Math.round((gas * (2 + weeks) + 3) * 100) / 100;
  const hours = Math.round((0.25 + weeks * (10 / 60) + 0.25) * 100) / 100;
  const participants = Math.min(MODEL.farm_participants_max, Math.max(MODEL.farm_participants_min, Math.round(launchValue / MODEL.farm_per_value)));
  const expected = (launchValue * MODEL.farm_allocation * odds) / participants;
  const net = (expected - gasTotal) / hours;
  const verdict = net >= 15 ? 'Worth farming' : net >= 0 ? 'Marginal' : 'Skip unless useful';
  return { capital, gas_total: gasTotal, hours, expected_reward: Math.round(expected * 100) / 100, net_per_hour: Math.round(net * 100) / 100, verdict };
}

/** Seven costed farm steps for one protocol, each 20..600 characters as the gate requires. */
export function farmSteps(p: SnapshotProtocol, age: number | null, econ: FarmEconomics): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const hold = holdDaysFor(age);
  const weeks = Math.max(1, Math.round(hold / 7));
  const steps = [
    `Use a fresh wallet that holds only the funds you plan to farm with, and keep its seed phrase offline. Cost: about $${gasFor(chain)} of gas for the first transaction on ${chain}. Time: 5 minutes.`,
    `${actionFor(p, econ.capital, chain)}. Cost: $${econ.capital} of capital plus about $${gasFor(chain)} of gas. Time: 15 minutes to set up.`,
    `Repeat one qualifying action every week for ${weeks} weeks — a deposit, a borrow, a swap or a vote inside ${p.name}. Cost: about $${gasFor(chain)} of gas a week. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days so the activity spans more than one weekly snapshot. Cost: the $${econ.capital} stays locked in the position. Time: ${hold} days.`,
    `Add a second, different qualifying action in week two, such as supplying a second asset or voting once, so the wallet is not a one-action wallet. Cost: about $${gasFor(chain)} of gas. Time: 10 minutes.`,
    `Before withdrawing, open ${p.name}'s own points or rewards page and claim only from the link it publishes itself. Cost: no fee to check, and never pay anyone to claim. Time: 10 minutes.`,
    `Verdict (${econ.verdict}): about $${econ.gas_total} of gas all-in over roughly ${econ.hours} hours of work; at a 4% community allocation shared by the qualified farmers the expected reward is about $${econ.expected_reward}, a net of about $${econ.net_per_hour} per hour. Log every transaction so the position can be repeated or unwound.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  launch_value_usd: number;
  launch_odds: number;
  implied_value_usd: number;
  category_factor: number;
  growth_multiplier: number;
  farm_verdict: string;
  farm_net_per_hour: number;
  farm_steps: string[];
}

/** The funnel: how every protocol in the snapshot was accounted for. */
export interface Funnel {
  total: number;
  live: number;
  excluded: number;
  excluded_reasons: Record<string, number>;
  ranked: number;
  watchlist: number;
}

/** Everything the dashboard renders. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  fit: { a: number; b: number; r2: number; n: number };
  validation: Validation;
  funnel: Funnel;
  rows: Array<Record<string, unknown>>;
  live: Array<Record<string, unknown>>;
  excluded: Array<Record<string, unknown>>;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Build the ranked board, the live set, the excluded set and the funnel from one snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fit = linFit(logPts(fitSet(snapshot)));
  const factors = categoryFactors(snapshot, fit);
  const table = oddsTable(cohort(snapshot));
  const validation = validate(snapshot, table);
  const watch = new Set(snapshot.watchlist);

  const live: SnapshotProtocol[] = [];
  const excluded: Array<{ p: SnapshotProtocol; reason: string }> = [];
  const candidates: SnapshotProtocol[] = [];
  for (const p of snapshot.protocols) {
    if (hasTokenRecord(p)) {
      live.push(p);
      continue;
    }
    const reason = exclusionReason(p);
    if (reason !== null && !watch.has(p.slug)) {
      excluded.push({ p, reason });
      continue;
    }
    candidates.push(p);
  }

  const scored = candidates.map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const cat = factors.get(p.category ?? 'Uncategorised');
    const catFactor = cat ? cat.factor : 1;
    const growthPct = p.change_7d === null ? 0 : Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, p.change_7d));
    const growthMult = 1 + (growthPct / 100) * MODEL.growth_weight;
    const launch = Math.exp(fit.a + fit.b * Math.log(Math.max(1, p.tvl_usd))) * catFactor * growthMult;
    const odds = launchOdds(table, p, age);
    const implied = Math.max(1, Math.round(launch * odds));
    const econ = farmEconomics(p, age, launch, odds);
    return { p, age, catFactor, growthMult, launch, odds, implied, econ };
  });
  scored.sort((x, y) => y.implied - x.implied || (x.p.slug < y.p.slug ? -1 : 1));

  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    watchlist: watch.has(s.p.slug),
    launch_value_usd: Math.round(s.launch),
    launch_odds: round4(s.odds),
    implied_value_usd: s.implied,
    category_factor: round4(s.catFactor),
    growth_multiplier: round4(s.growthMult),
    farm_verdict: s.econ.verdict,
    farm_net_per_hour: s.econ.net_per_hour,
    farm_steps: farmSteps(s.p, s.age, s.econ),
  }));

  const reasons: Record<string, number> = {};
  for (const e of excluded) reasons[e.reason] = (reasons[e.reason] ?? 0) + 1;
  const funnel: Funnel = {
    total: snapshot.protocols.length,
    live: live.length,
    excluded: excluded.length,
    excluded_reasons: reasons,
    ranked: board.length,
    watchlist: snapshot.watchlist.length,
  };

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    fit: { a: round4(fit.a), b: round4(fit.b), r2: round4(fit.r2), n: fit.n },
    validation,
    funnel,
    rows: board.map((r) => ({ ...r })),
    live: live
      .sort((x, y) => (y.mcap_usd ?? 0) - (x.mcap_usd ?? 0))
      .slice(0, 40)
      .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d, symbol: p.symbol })),
    excluded: excluded.map((e) => ({ slug: e.p.slug, name: e.p.name, category: e.p.category, tvl_usd: e.p.tvl_usd, reason: e.reason })),
  };
  return { board, radar };
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows, under the 100-row floor`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all rows share one implied value';
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
