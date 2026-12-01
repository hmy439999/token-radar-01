// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board ranks every rankable pre-token protocol: the watchlist is the floor (all 40 of its slugs
// are scored) and the early radar adds every other pre-token protocol below the floor, by the same
// function. A protocol is pre-token when its index entry records no token (no market cap, no
// CoinGecko id, no symbol); the snapshot's live-token protocols are kept apart and shown as the
// market's own values, never mixed into the ranked board.
//
// Implied value follows only from the snapshot's own figures, in one function, `impliedValue`:
//
//   tvlTerm     = tvl_usd ^ tvl_exponent x tvl_scale          (concave: value grows slower than TVL,
//                                                                so a giant that is shrinking can be
//                                                                passed by a smaller one that grows)
//   growth      = clamp(change_7d, -50, 300) per cent          (a 7-day move of +4448% is real in the
//                                                                snapshot; the cap keeps one spike
//                                                                from buying the whole board)
//   growthMult  = 1 + growth / 100 x weight                   (falls weigh 0.8, rises 0.4: a protocol
//                                                                bleeding TVL is marked down harder
//                                                                than a rising one is marked up)
//   maturity    = 0.65 + 0.35 x log(1 + age / 180) / log(1 + 1095 / 180), capped at 1
//                                                                (age is days since first listing:
//                                                                how long the protocol has run with
//                                                                no token; the log curve says the
//                                                                first year of waiting counts most)
//   breadth     = 1 + 0.02 x min(chains - 1, 10)               (more chains, more users to reward)
//   implied     = max(1, round(tvlTerm x growthMult x maturity x breadth))
//
// No protocol name is ever special-cased: the same function scores every row.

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

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  tvl_exponent: number;
  tvl_scale: number;
  growth_weight_up: number;
  growth_weight_down: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  maturity_scale_days: number;
  breadth_per_chain: number;
  breadth_max_extra_chains: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  tvl_exponent: 0.85,
  tvl_scale: 10,
  growth_weight_up: 0.4,
  growth_weight_down: 0.8,
  growth_floor: -50,
  growth_cap: 300,
  maturity_floor: 0.65,
  maturity_range: 0.35,
  maturity_days: 1095,
  maturity_scale_days: 180,
  breadth_per_chain: 0.02,
  breadth_max_extra_chains: 10,
  unknown_age_days: 365,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, farm plan included. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  protocols_total: number;
  latest_listed_at: string | null;
  max_tvl_usd: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The four multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants): { implied: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * (growthPct >= 0 ? model.growth_weight_up : model.growth_weight_down);
  const ageForModel = age ?? model.unknown_age_days;
  const logTop = Math.log1p(Math.max(ageForModel, 0) / model.maturity_scale_days);
  const logFull = Math.log1p(model.maturity_days / model.maturity_scale_days);
  const maturityMult = Math.min(1, model.maturity_floor + model.maturity_range * (logTop / logFull));
  const extraChains = Math.min(Math.max(protocol.chains.length - 1, 0), model.breadth_max_extra_chains);
  const breadthMult = 1 + extraChains * model.breadth_per_chain;
  const implied = Math.max(
    1,
    Math.round(Math.pow(protocol.tvl_usd, model.tvl_exponent) * model.tvl_scale * growthMult * maturityMult * breadthMult),
  );
  return { implied, growthPct, growthMult, maturityMult, breadthMult, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable pre-token protocol below the watchlist floor. Never a
  // replacement for a watchlist row: a chosen protocol stays chosen.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const { implied, growthPct, growthMult, maturityMult, breadthMult, age } = impliedValue(p, snapshot.as_of, model);
    return { p, implied, growthPct, growthMult, maturityMult, breadthMult, age };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      breadth_multiplier: round4(s.breadthMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Fill {name}, {capital} and {chain} in a plan template. */
function fill(template: string, p: SnapshotProtocol, capital: number, chain: string): string {
  return template.split('{name}').join(p.name).split('{capital}').join(String(capital)).split('{chain}').join(chain);
}

/**
 * The core action for a category, first match wins. Keywords are matched against the protocol's
 * DefiLlama category in lower case; the last entry is the default for a category the table does not
 * name. No protocol name is ever special-cased.
 */
const CORE_ACTIONS: Array<[string[], string]> = [
  [['uncollateralized lending', 'lending'], 'Supply ${capital} of USDC to {name} on {chain} and keep the position open'],
  [['cdp'], 'Open a vault on {name} on {chain}, lock ${capital} of collateral and mint against it'],
  [['dex'], 'Provide ${capital} of liquidity to {name}\u2019s main pool on {chain} and keep the position open'],
  [['yield aggregator', 'yield'], 'Deposit ${capital} of USDC into a {name} vault on {chain} and keep the shares'],
  [['leveraged farm', 'farm'], 'Provide ${capital} of liquidity to {name}\u2019s main farm on {chain} and keep the position open'],
  [['bridge'], 'Bridge ${capital} of USDC to {chain} through {name} and use the bridged funds in its app'],
  [['liquid staking', 'restaking', 'staking'], 'Stake ${capital} of the chain\u2019s staking asset through {name} and keep the receipt'],
  [['perpetual', 'derivative', 'options'], 'Deposit ${capital} of USDC as margin on {name} and open one small hedge'],
  [['prediction'], 'Fund ${capital} and place one market position on {name}'],
  [['curator', 'allocator', 'risk'], 'Deposit ${capital} into a {name} vault on {chain} and keep the shares'],
  [['stable'], 'Mint or deposit ${capital} of the stable asset through {name} on {chain}'],
  [['rwa'], 'Mint ${capital} of the protocol\u2019s yield asset on {chain} and hold it'],
  [['insurance'], 'Buy ${capital} of cover from {name} on {chain} and keep the policy'],
  [['basis trading'], 'Deposit ${capital} into {name}\u2019s basis strategy on {chain} and keep the position open'],
  [['chain'], 'Bridge ${capital} of USDC to {chain} and use {name}\u2019s flagship app there'],
  [['liquidity manager'], 'Deposit ${capital} into a {name} managed liquidity vault on {chain} and keep the shares'],
  [['anchor btc', 'decentralized btc'], 'Mint ${capital} of the BTC-backed asset on {name} on {chain} and hold it'],
  [['otc'], 'Place one ${capital} OTC order through {name} and settle it on {chain}'],
  [['payments', 'crypto card'], 'Load ${capital} onto {name} on {chain} and spend it through the protocol'],
  [['privacy'], 'Deposit ${capital} into a {name} private pool on {chain} and keep the receipt'],
  [['indexes'], 'Buy ${capital} of the {name} index on {chain} and hold it'],
  [['governance incentives'], 'Lock ${capital} with {name} on {chain} to earn its governance incentives'],
  [['cedefi'], 'Deposit ${capital} into a {name} vault on {chain} and keep the shares'],
  [[], 'Deposit ${capital} of USDC into {name} on {chain} and keep the position open'],
];

/** The second, weekly action for a category: the follow-up that shows repeated use, not one deposit. */
const SECOND_ACTIONS: Array<[string[], string]> = [
  [['lending', 'cdp'], 'Borrow $10 against the supply once, then repay it, to show both sides of the market'],
  [['dex', 'yield', 'farm'], 'Swap $10 through the pool once a week to keep the position active'],
  [['bridge'], 'Bridge $10 back the other way once to show round-trip use'],
  [['staking', 'restaking'], 'Claim the staking rewards once and restake them instead of selling'],
  [['perpetual', 'derivative', 'options'], 'Close and reopen the hedge once a month, never with more margin than the first trade'],
  [['prediction'], 'Settle one market a week and write down the outcome'],
  [['curator', 'allocator', 'risk'], 'Move into the vault\u2019s newest allocation once a month'],
  [['stable'], 'Hold the stable asset through one full week without redeeming it'],
  [['rwa'], 'Read the underlying asset\u2019s monthly report once and keep holding'],
  [['chain'], 'Use one more app on the chain each week so the wallet\u2019s history is not a single bridge'],
  [[], 'Repeat the core action once a week with a small amount so the wallet shows steady use'],
];

/** The first table entry whose keywords match the category, or the default (empty keywords). */
function pickAction(table: Array<[string[], string]>, category: string | null): string {
  const c = (category ?? '').toLowerCase();
  for (const [keys, template] of table) {
    if (keys.length === 0) return template;
    if (keys.some((k) => c.includes(k))) return template;
  }
  return table[table.length - 1]![1]!;
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list of
 * names. Every step names what to do, what it costs and how long it takes.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  return [
    {
      text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: fill(pickAction(CORE_ACTIONS, p.category), p, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: pickAction(SECOND_ACTIONS, p.category),
      cost: 'about $10 of capital and $2 of gas',
      time: '10 minutes',
    },
    {
      text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.',
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text:
        secondChain === null
          ? `Batch the weekly action into one transaction a week to keep gas low on ${chain}.`
          : `Use ${secondChain} as well: repeat the core action there with half the amount, so the activity spans two chains.`,
      cost: 'about $2 of gas',
      time: '10 minutes',
    },
    {
      text: 'Before you withdraw, open the protocol\u2019s own points or rewards page and claim only from the link it publishes.',
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, farm plan included. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const listed = snapshot.protocols.map((p) => p.listed_at).filter((d): d is string => d !== null);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    protocols_total: snapshot.protocols.length,
    latest_listed_at: listed.length > 0 ? listed.sort().pop()! : null,
    max_tvl_usd: Math.max(...snapshot.protocols.map((p) => p.tvl_usd)),
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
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
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
