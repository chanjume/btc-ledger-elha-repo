// BTC Ledger bot: selective trend-following with a wide trailing stop.
//
// Idea (see STRATEGY.md): the practice window punishes frequent trading — the
// kit's momentum baseline scores 0.62 with 440 trades and a 21% drawdown,
// because 15-minute candles whipsaw and every trade pays 0.3% and fills at
// the next open. So this bot trades rarely and only with the trend:
//   - BUY 30% of total holdings when the asset closes above its 24-candle
//     SMA and its 4-candle return exceeds +0.3% (trend confirmation).
//   - SELL 100% when the close falls 6% below the peak since entry (wide
//     trailing stop: lets a trend run, caps the give-back), or when the
//     4-candle return drops below -2% while the close is under the SMA
//     (trend broken).
//   - Otherwise HOLD. It never holds cash on purpose beyond waiting for a
//     confirmed trend; a position is either in or out, never averaged down.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON line in per candle, one JSON
// decision out, in lockstep, stdin until EOF then exit. Prices are exact
// integer strings in pBTC; all comparisons are BigInt, no floats anywhere,
// so the two grading runs decide identically. The bot tracks its own ledger
// (BTC balance and positions, in exact pBTC integer math, mirroring the
// replay's fill rules) so it never orders a buy it cannot pay for or a sell
// of a position it does not hold, and it confirms each pending order when
// the asset's next line arrives (t == pending.t + 15min); a gap means the
// order was rejected and the held flag is reverted.

const STEP_MS = 15 * 60_000;
const SMA_N = 24;
const BUY_PCT = 30;
// ret4 > +0.3%:  close * 1000 > close4ago * 1003
// ret4 < -2%:    close * 100  < close4ago * 98
// trail 6%:      close * 100  < peak * 94
const HOLD = '{"action":"hold"}\n';
const START_PBTC = 1000000000000n;
const FEE_NUM = 9970n;
const FEE_DEN = 10000n;
const SCALE = 1000000000000n;

interface AssetState {
  closes: bigint[]; // closes seen, oldest first
  held: boolean; // a position is (believed) held
  peak: bigint; // highest close since entry
  pending: { side: 'buy' | 'sell'; spend: bigint; qty: bigint; t: number } | null;
  pos: bigint; // quantity held, in 1e-12 units
  lastClose: bigint;
}

const states = new Map<string, AssetState>();
let btcBalance = START_PBTC;

function stateFor(asset: string): AssetState {
  let s = states.get(asset);
  if (s === undefined) {
    s = { closes: [], held: false, peak: 0n, pending: null, pos: 0n, lastClose: 0n };
    states.set(asset, s);
  }
  return s;
}

/** Total holdings E: BTC balance + every position at its latest close. */
function totalHoldings(): bigint {
  let e = btcBalance;
  for (const s of states.values()) {
    if (s.pos > 0n && s.lastClose > 0n) e += (s.pos * s.lastClose) / SCALE;
  }
  return e;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tt = t as number;
  const o = BigInt(open);
  const k = BigInt(close);
  const s = stateFor(asset);

  // Confirm the order decided on this asset's previous line: it filled at
  // this candle's open iff this is the very next step; a later line means
  // the asset had no candle at the next step and the order was rejected.
  if (s.pending !== null) {
    if (tt === s.pending.t + STEP_MS) {
      if (s.pending.side === 'buy') {
        const qty = ((s.pending.spend * FEE_NUM) / FEE_DEN) * SCALE / o;
        if (qty > 0n) {
          btcBalance -= s.pending.spend;
          s.pos += qty;
          s.held = true;
        } else {
          s.held = false;
        }
      } else {
        const qty = s.pending.qty <= s.pos ? s.pending.qty : s.pos;
        if (qty > 0n) {
          btcBalance += ((qty * o) / SCALE) * FEE_NUM / FEE_DEN;
          s.pos -= qty;
        }
        s.held = s.pos > 0n;
      }
    } else if (tt > s.pending.t + STEP_MS) {
      // Rejected (no candle at the next step): revert the optimistic flag.
      s.held = s.pos > 0n;
    }
    s.pending = null;
  }

  s.lastClose = k;
  s.closes.push(k);
  if (s.closes.length > SMA_N + 1) s.closes.splice(0, s.closes.length - (SMA_N + 1));
  if (s.held && k > s.peak) s.peak = k;

  const n = s.closes.length;
  if (n < SMA_N + 1) return HOLD;
  let sum = 0n;
  for (let i = n - SMA_N; i < n; i++) sum += s.closes[i];
  const aboveSma = k * BigInt(SMA_N) > sum;
  const c4 = s.closes[n - 5];

  if (s.held) {
    const trailHit = k * 100n < s.peak * 94n;
    const trendBroken = k * 100n < c4 * 98n && !aboveSma;
    if (trailHit || trendBroken) {
      // pct:100 sells this asset's whole position. (An earlier form
      // converted total holdings E into units of this asset, but E always
      // includes this position's own value, so that quantity could never
      // fall below s.pos and always reduced to it — spelled out directly.)
      const sellQty = s.pos;
      if (sellQty <= 0n) return HOLD;
      s.pending = { side: 'sell', spend: 0n, qty: sellQty, t: tt };
      s.held = false;
      return '{"action":"sell","pct":100}';
    }
    return HOLD;
  }

  // Not holding: buy only on confirmed trend (above SMA24, 4-candle return > +0.3%).
  const momentum = k * 1000n > c4 * 1003n;
  if (aboveSma && momentum) {
    const e = totalHoldings();
    const spend = (e * BigInt(BUY_PCT)) / 100n;
    const pendingSpend = [...states.values()].reduce(
      (acc, st) => (st.pending !== null && st.pending.side === 'buy' ? acc + st.pending.spend : acc),
      0n,
    );
    if (spend <= 0n || spend > btcBalance - pendingSpend) return HOLD;
    s.pending = { side: 'buy', spend, qty: 0n, t: tt };
    s.held = true;
    s.peak = k;
    return `{"action":"buy","pct":${BUY_PCT}}`;
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  const out = decide(line);
  if (!process.stdout.write(out.endsWith('\n') ? out : out + '\n')) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
