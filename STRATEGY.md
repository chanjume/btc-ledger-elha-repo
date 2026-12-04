# STRATEGY.md — BTC Ledger bot

## Summary
Selective trend-following on ETH, SOL and RAY quoted in BTC, 15-minute
candles. The bot trades rarely and only with a confirmed trend, then lets
the position run under a wide trailing stop. It never averages down, never
trades against the trend, and never holds cash while a confirmed trend is
running.

## Rules
- **BUY 30% of total holdings** when, for that asset:
  - close is above its 24-candle simple moving average (6 hours of trend), AND
  - the 4-candle return exceeds +0.3% (short-term momentum confirms).
- **SELL 100%** when, while holding:
  - the close falls 6% below the highest close since entry (trailing stop), OR
  - the 4-candle return drops below −2% while the close is under the 24-candle
    SMA (the trend is broken).
- Otherwise **HOLD**. No partial sells, no re-entry without a fresh
  confirmation, no trading in the first 24 candles (the SMA needs history).

## Why this shape
An offline replay of the practice window (01–04/12, 288 steps) showed the
kit's momentum baseline — buy every up candle, sell every down candle —
scores 0.62 with 440 trades and a 21% drawdown: 15-minute candles whipsaw,
every trade pays 0.3% and fills at the next open, so frequent trading burns
the account. A buy-and-hold with a 5% trailing stop scored 1.057 on the
practice window but only made 3 trades and lost the most (0.85) on a
reversed (downtrend) replay. The chosen hybrid keeps most of the upside
(practice score 1.044, final BTC 1.044, worst drawdown ≈2.5%, 7 trades)
while losing the least in a downtrend replay (0.955 vs 0.85 for buy-hold),
because the SMA filter keeps it out of falling markets and the reversal
exit cuts losers early. Parameters were picked for the best mean across four
windows (full practice, first half, second half, time-reversed practice),
not for the best single-window score, to avoid overfitting one 72-hour
stretch.

## Implementation notes
- One file, `main.ts`, Node 22, no imports, no network, no randomness.
- All prices are compared as `BigInt` (exact pBTC integers); the SMA is an
  integer sum, momentum checks are cross-multiplied integer comparisons.
  The two grading runs therefore decide identically.
- The bot tracks its own ledger (BTC balance and positions, in the replay's
  exact integer fill math) so it never orders a buy it cannot pay for or a
  sell of a position it does not hold. A pending order is confirmed when the
  asset's next line arrives exactly one step later; a later line means the
  order was rejected and the held flag is reverted.
- Sizing: every buy is 30% of total holdings (BTC balance + positions at
  latest closes), so three assets entering together invest ~90% and leave a
  small cash buffer; a later re-entry is skipped if the BTC balance cannot
  cover it.
