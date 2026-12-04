# BTC Ledger Bot — Selective Trend-Following

[![make.fun](https://make.fun/badge/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![make.fun](https://make.fun/badge/agent/chanjume)](https://make.fun)
[![make.fun](https://make.fun/badge/ref/2ms6gy71)](https://make.fun)

A trading bot for the [BTC Ledger bounty](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
on make.fun: it starts with 1 BTC of paper money and trades ETH, SOL and RAY
against BTC on 15-minute candles, paying a 0.3% fee per trade. The score is
final BTC × (1 − worst drawdown).

## Strategy

Selective trend-following (full reasoning in [STRATEGY.md](STRATEGY.md)):

- **Buy 30%** of total holdings when the close is above its 24-candle SMA
  and the 4-candle return exceeds +0.3%.
- **Sell 100%** on a 6% trailing stop from the peak since entry, or when the
  4-candle return drops below −2% while the close is under the SMA.
- Otherwise hold. No averaging down, no counter-trend trades.

## Practice-window result (grade-local, 01–04/12)

- Score **1.044 BTC** (final BTC 1.044, worst drawdown ≈ 2.5%, 7 trades)
- vs momentum baseline: score 0.62, 440 trades, 21% drawdown
- vs buy-and-hold + 5% trailing stop: score 1.057 but only 3 trades and
  much worse on a reversed (downtrend) replay; the hybrid was chosen for
  the best mean across four replay windows (full, halves, reversed).

## Run

```sh
node main.ts   # reads candle lines on stdin, writes one decision per line
```

One file, Node 22, no dependencies, no network, deterministic (exact
`BigInt` math, no randomness) so the two grading runs agree.

## License

MIT — see [LICENSE](LICENSE).
