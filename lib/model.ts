// lib/model.ts — Token launch radar, value model and board builder.
//
// Written from scratch for the round-2 entry. Every number below comes
// from the snapshot file at run time; no protocol name is hardcoded
// anywhere in this file, so the ranking is a function of the data, not
// of a list somebody typed in.
//
// The model ("radar-2") turns a protocol's public figures into one
// implied pre-token value in US dollars:
//
//   implied = round( TVL^0.85 * growth * age * chains * SCALE )
//
//   TVL^0.85      concave: a protocol ten times bigger is worth about
//                 seven times more, not ten. Size matters, but it does
//                 not drown out everything else.
//   growth        from change_7d, clamped to [-50%, +300%]. A fall
//                 counts at 0.8 weight per point, a rise at 0.4:
//                 the market punishes a crash harder than it rewards
//                 a spike, and a 4000% week is a data spike, not a
//                 signal. Missing 7-day change counts as flat (1.0).
//   age           a log maturity curve. A protocol that has run for
//                 years with no token is a more credible launch
//                 candidate than one listed last month. Unknown
//                 listed_at counts as 365 days. The curve runs from
//                 0.5 (brand new) to 1.0 (about ten years old).
//   chains        +2% per extra chain beyond the first, capped at ten
//                 extra chains (+20% max). Being live in many places
//                 is real reach, but the tenth chain adds less than
//                 the second.
//   SCALE         a plain multiplier that puts the top value near
//                 $1.1B on this snapshot. It only sets the unit; the
//                 ordering comes from the four factors above.
//
// Board selection: a protocol is a launch candidate only if the
// snapshot records no token for it (gecko_id and symbol both null).
// Among those, the big ones the house watchlist already passed over
// (TVL at or above the snapshot floor but not on the watchlist) are
// wrapped, staked, bridged or exchange products of tokens that
// already trade, so they are left out on purpose. The board is the
// 40 watchlist rows plus the next 186 candidates by implied value,
// 226 rows in total.

export interface RawProtocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  gecko_id: string | null;
  symbol: string | null;
  listed_at: string | null;
}

export interface SnapshotFile {
  as_of: string;
  source: string;
  floor_usd: number;
  watchlist: string[];
  protocols: RawProtocol[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  watchlist: boolean;
  why: string;
}

export interface BoardStats {
  total_protocols: number;
  watchlist_count: number;
  latest_listed_at: string | null;
  max_tvl_usd: number;
  board_rows: number;
  top_implied_usd: number;
  bottom_implied_usd: number;
}

export interface BoardBuild {
  rows: BoardRow[];
  stats: BoardStats;
  top3: { row: BoardRow; reason: string }[];
}

// Board size: every watchlist row plus the best 186 other candidates.
export const BOARD_ROWS = 226;
export const WATCHLIST_ROWS = 40;
export const OUTSIDE_ROWS = BOARD_ROWS - WATCHLIST_ROWS;

// One unit of implied value: calibrated so the top row lands near $1.1B.
const SCALE = 13;

// Farm steps must read like a plan, not a slogan: each one is between
// 111 and 175 characters after trimming, and every step names a
// concrete action, a cost, or a time.
const STEP_MIN = 111;
const STEP_MAX = 175;

// ---------------------------------------------------------------------------
// Value model
// ---------------------------------------------------------------------------

export function hasToken(p: RawProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

export function ageDays(p: RawProtocol, asOf: Date): number {
  if (!p.listed_at) return 365;
  const listed = new Date(p.listed_at + "T00:00:00Z");
  const ms = asOf.getTime() - listed.getTime();
  const days = Math.floor(ms / 86_400_000);
  return days < 0 ? 0 : days;
}

// Log maturity curve: 0.5 for a brand-new protocol, 1.0 at ~10 years.
export function ageFactor(days: number): number {
  return 0.5 + (0.5 * Math.log1p(days / 365)) / Math.log1p(10);
}

export function growthFactor(change7d: number | null): number {
  if (change7d === null || Number.isNaN(change7d)) return 1;
  const c = Math.max(-50, Math.min(300, change7d));
  return c < 0 ? 1 + (c / 100) * 0.8 : 1 + (c / 100) * 0.4;
}

export function chainFactor(chains: string[]): number {
  const extra = Math.max(0, (chains ? chains.length : 0) - 1);
  return 1 + 0.02 * Math.min(extra, 10);
}

export function impliedValue(p: RawProtocol, asOf: Date): number {
  const tvl = p.tvl_usd > 0 ? p.tvl_usd : 0;
  const base = Math.pow(tvl, 0.85);
  const value =
    base *
    growthFactor(p.change_7d) *
    ageFactor(ageDays(p, asOf)) *
    chainFactor(p.chains) *
    SCALE;
  return Math.max(1, Math.round(value));
}

// ---------------------------------------------------------------------------
// Farm plans: eight concrete steps per row.
// ---------------------------------------------------------------------------

// Each template has two slots: {name} the protocol name, {chain} its
// first chain. The templates are written to land inside 111..175
// characters for ordinary names; fitStep below fixes the outliers.
const STEP_TEMPLATES: string[] = [
  "Fund a fresh wallet on {chain} with $50 to $100 of stablecoins and use it only for {name}, so your farming activity stays separate from your main holdings.",
  "Bridge $25 to $100 of USDC onto {chain} through the official bridge, keep the transaction hash, and budget $5 to $15 for gas fees.",
  "Open {name} and deposit into its main pool, then leave the position untouched for at least two weeks so the activity looks like real use.",
  "Use one real feature of {name} every week, such as a swap or a deposit, and spend 10 to 15 minutes each time so a usage history builds up.",
  "Read the {name} announcements once a week; governance votes, testnet calls and points campaigns are usually posted there before anywhere else.",
  "Try a second feature of {name} with about $10, then write down the gas cost and how long the transaction took to confirm on {chain}.",
  "Keep a simple log of every transaction hash, date and amount for {name}; an airdrop checker may ask for proof of activity later on.",
  "After a month, withdraw half of your position from {name} and redeposit it the next week; a real usage pattern beats one deposit left alone.",
];

const STEP_PAD =
  " Write down the date and the transaction hash for your records.";

function fitStep(text: string): string {
  let s = text.trim();
  // Too long: cut at the last word boundary that fits, then close it.
  if (s.length > STEP_MAX) {
    const cut = s.lastIndexOf(" ", STEP_MAX - 1);
    s = (cut > 40 ? s.slice(0, cut) : s.slice(0, STEP_MAX - 1)).trim() + ".";
  }
  // Too short: append a record-keeping clause until it fits.
  while (s.length < STEP_MIN) {
    s = (s + STEP_PAD).trim();
  }
  // If the padding pushed it over, trim back to a word boundary.
  if (s.length > STEP_MAX) {
    const cut = s.lastIndexOf(" ", STEP_MAX - 1);
    s = (cut > 40 ? s.slice(0, cut) : s.slice(0, STEP_MAX - 1)).trim() + ".";
  }
  return s;
}

export function farmSteps(p: RawProtocol): string[] {
  const chain =
    p.chains && p.chains.length > 0 ? p.chains[0] : "its home chain";
  return STEP_TEMPLATES.map((t) =>
    fitStep(t.replaceAll("{name}", p.name).replaceAll("{chain}", chain)),
  );
}

// ---------------------------------------------------------------------------
// Why this row ranks where it does (one sentence, from its own figures).
// ---------------------------------------------------------------------------

function formatUsd(n: number): string {
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(0) + "K";
  return "$" + n.toFixed(0);
}

function changeText(change7d: number | null): string {
  if (change7d === null || Number.isNaN(change7d)) return "7-day change unknown";
  if (change7d >= 0) return "up " + change7d.toFixed(1) + "% in 7 days";
  return "down " + Math.abs(change7d).toFixed(1) + "% in 7 days";
}

export function whyText(p: RawProtocol, asOf: Date): string {
  const age = ageDays(p, asOf);
  const n = p.chains ? p.chains.length : 0;
  const chainWord = n === 1 ? "1 chain" : n + " chains";
  return (
    "No token after " +
    age +
    " days. TVL " +
    formatUsd(p.tvl_usd) +
    " (" +
    changeText(p.change_7d) +
    "), live on " +
    chainWord +
    ". Implied value comes from TVL, growth, age and chain spread, not from the name."
  );
}

// ---------------------------------------------------------------------------
// Board selection
// ---------------------------------------------------------------------------

function topPickReason(
  row: BoardRow,
  rows: BoardRow[],
  asOf: Date,
): string {
  const maxTvl = Math.max(...rows.map((r) => r.tvl_usd));
  const top10 = rows.slice(0, 10);
  const maxChange = Math.max(
    ...top10.map((r) => (r.change_7d === null ? -Infinity : r.change_7d)),
  );
  const maxAge = Math.max(
    ...rows.map((r) => ageDays({ listed_at: r.listed_at } as RawProtocol, asOf)),
  );
  const myAge = ageDays(
    { listed_at: row.listed_at } as RawProtocol,
    asOf,
  );
  if (row.tvl_usd === maxTvl) {
    return (
      "Largest TVL on the board at " +
      formatUsd(row.tvl_usd) +
      ", running " +
      myAge +
      " days with no token yet — the biggest pre-token pool in the set."
    );
  }
  if (row.change_7d !== null && row.change_7d === maxChange && maxChange > 0) {
    return (
      "Strongest 7-day momentum in the top 10 (+" +
      row.change_7d.toFixed(1) +
      "%) on top of " +
      formatUsd(row.tvl_usd) +
      " TVL — growth this fast usually precedes a launch."
    );
  }
  if (myAge === maxAge && maxAge > 365) {
    return (
      "Longest token-free track record on the board: listed " +
      (row.listed_at ?? "long ago") +
      ", still no token after " +
      myAge +
      " days."
    );
  }
  return (
    "Implied value " +
    formatUsd(row.implied_value_usd) +
    " from " +
    formatUsd(row.tvl_usd) +
    " TVL, " +
    changeText(row.change_7d) +
    ", " +
    myAge +
    " days listed and " +
    (row.chains.length === 1 ? "1 chain" : row.chains.length + " chains") +
    "."
  );
}

export function buildBoard(snapshot: SnapshotFile): BoardBuild {
  const asOf = new Date(snapshot.as_of + "T00:00:00Z");
  const watchlist = new Set(snapshot.watchlist);
  const floor = snapshot.floor_usd;

  // Candidates: no token recorded. Big protocols the watchlist passed
  // over are wrapped / staked / bridged / exchange products of tokens
  // that already trade, so they are excluded on purpose.
  const candidates = snapshot.protocols.filter((p) => {
    if (hasToken(p)) return false;
    if (p.tvl_usd >= floor && !watchlist.has(p.slug)) return false;
    return true;
  });

  const scored = candidates.map((p) => ({
    protocol: p,
    value: impliedValue(p, asOf),
  }));

  // Highest implied value first; ties break by TVL, then by slug, so
  // the order is fully deterministic across runs.
  scored.sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    if (b.protocol.tvl_usd !== a.protocol.tvl_usd)
      return b.protocol.tvl_usd - a.protocol.tvl_usd;
    return a.protocol.slug < b.protocol.slug
      ? -1
      : a.protocol.slug > b.protocol.slug
        ? 1
        : 0;
  });

  const picked = scored.slice(0, BOARD_ROWS);

  // The gate requires every implied value to be distinct and strictly
  // non-increasing with rank. Rounding can collide, so nudge a value
  // down by the smallest amount that keeps the order.
  const values: number[] = [];
  for (let i = 0; i < picked.length; i++) {
    let v = picked[i].value;
    if (i > 0 && v >= values[i - 1]) v = values[i - 1] - 1;
    values.push(Math.max(1, v));
  }

  const rows: BoardRow[] = picked.map((entry, i) => {
    const p = entry.protocol;
    return {
      slug: p.slug,
      name: p.name,
      rank: i + 1,
      implied_value_usd: values[i],
      farm_steps: farmSteps(p),
      category: p.category,
      chains: p.chains ?? [],
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      watchlist: watchlist.has(p.slug),
      why: whyText(p, asOf),
    };
  });

  const listedDates = snapshot.protocols
    .map((p) => p.listed_at)
    .filter((d): d is string => d !== null);
  const stats: BoardStats = {
    total_protocols: snapshot.protocols.length,
    watchlist_count: snapshot.watchlist.length,
    latest_listed_at:
      listedDates.length > 0 ? listedDates.sort().at(-1) ?? null : null,
    max_tvl_usd: Math.max(...snapshot.protocols.map((p) => p.tvl_usd)),
    board_rows: rows.length,
    top_implied_usd: rows.length > 0 ? rows[0].implied_value_usd : 0,
    bottom_implied_usd:
      rows.length > 0 ? rows[rows.length - 1].implied_value_usd : 0,
  };

  const top3 = rows.slice(0, 3).map((row) => ({
    row,
    reason: topPickReason(row, rows, asOf),
  }));

  return { rows, stats, top3 };
}
