import type { PriceHistoryPoint } from '../store.ts';
import {
  derivePortfolioActionNote,
  evaluateFuturesContractRisk,
  formatCompactUsd,
  isStablecoinAsset,
  isTokenizedRwaAsset,
  resolveAssetClassProfile,
  type BinanceFuturesMetrics,
  type DataQualityInfo,
  type MacroContextInfo,
  type MarketOutlook,
  type MarketStructureInfo,
  type OrderBookZones,
  type RelativeStrengthInfo,
  type RiskBreakdownInfo,
  type RssHeadlineItem,
  type SecEdgarFundamentals,
  type SetupQuality,
  type SetupStatus,
  type SignalExplanation,
  type StablecoinMetrics,
  type SwingTradeSetup,
  type TradeAction,
  type TradeStrategyBranch,
  type TrendRegime,
} from '../types.ts';

export function calcIndicators(prices: number[]): Record<string, number> {
  const result: Record<string, number> = {};
  const n = prices.length;

  if (n >= 15) {
    const period = 14;
    const gains: number[] = [];
    const losses: number[] = [];
    for (let i = 1; i < n; i++) {
      const diff = prices[i] - prices[i - 1];
      gains.push(Math.max(diff, 0));
      losses.push(Math.max(-diff, 0));
    }
    let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
    let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < gains.length; i++) {
      avgGain = (avgGain * (period - 1) + gains[i]) / period;
      avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
    }
    result.rsi14 = avgLoss === 0 ? 100.0 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
  }

  if (n >= 20) {
    const slice = prices.slice(-20);
    const sma = slice.reduce((a, b) => a + b, 0) / 20;
    const std = Math.sqrt(slice.reduce((a, p) => a + Math.pow(p - sma, 2), 0) / 20);
    result.sma20 = Number(sma.toFixed(4));
    result.bb_upper = Number((sma + 2 * std).toFixed(4));
    result.bb_middle = Number(sma.toFixed(4));
    result.bb_lower = Number((sma - 2 * std).toFixed(4));
  }

  const ema = (p: number[], period: number): number | null => {
    if (p.length < period) return null;
    const k = 2 / (period + 1);
    let val = p.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < p.length; i++) {
      val = p[i] * k + val * (1 - k);
    }
    return Number(val.toFixed(4));
  };

  const ema12 = ema(prices, 12);
  const ema26 = ema(prices, 26);
  if (ema12 !== null) result.ema12 = ema12;
  if (ema26 !== null) result.ema26 = ema26;
  if (ema12 !== null && ema26 !== null) {
    result.macd = Number((ema12 - ema26).toFixed(4));
  }

  return result;
}

function emaSeries(values: number[], span: number): number[] {
  if (values.length === 0) return [];
  const alpha = 2 / (span + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * alpha + out[i - 1] * (1 - alpha));
  }
  return out;
}

function rsiSeries(prices: number[], period = 14): Array<number | null> {
  const n = prices.length;
  const out: Array<number | null> = new Array(n).fill(null);
  if (n <= period) return out;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = prices[i] - prices[i - 1];
    avgGain += Math.max(diff, 0);
    avgLoss += Math.max(-diff, 0);
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const diff = prices[i] - prices[i - 1];
    const g = Math.max(diff, 0);
    const l = Math.max(-diff, 0);
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeWilderAdx(
  highs: number[],
  lows: number[],
  closes: number[],
  period = 14
): { adx: number | null; plusDi: number | null; minusDi: number | null } {
  const n = closes.length;
  if (n < period * 2 + 1) {
    return { adx: null, plusDi: null, minusDi: null };
  }

  const tr: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];

  for (let i = 1; i < n; i++) {
    const upMove = highs[i] - highs[i - 1];
    const downMove = lows[i - 1] - lows[i];
    const trVal = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    );
    tr.push(trVal);
    plusDm.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDm.push(downMove > upMove && downMove > 0 ? downMove : 0);
  }

  let smoothTr = tr.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothPlus = plusDm.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothMinus = minusDm.slice(0, period).reduce((a, b) => a + b, 0);

  const dxValues: number[] = [];
  let lastPlusDi = 0;
  let lastMinusDi = 0;

  const pushDx = () => {
    const pdi = smoothTr > 0 ? (smoothPlus / smoothTr) * 100 : 0;
    const mdi = smoothTr > 0 ? (smoothMinus / smoothTr) * 100 : 0;
    lastPlusDi = pdi;
    lastMinusDi = mdi;
    const sum = pdi + mdi;
    dxValues.push(sum > 0 ? (Math.abs(pdi - mdi) / sum) * 100 : 0);
  };

  pushDx();
  for (let i = period; i < tr.length; i++) {
    smoothTr = smoothTr - smoothTr / period + tr[i];
    smoothPlus = smoothPlus - smoothPlus / period + plusDm[i];
    smoothMinus = smoothMinus - smoothMinus / period + minusDm[i];
    pushDx();
  }

  if (dxValues.length < period) {
    return { adx: null, plusDi: null, minusDi: null };
  }

  let adx = dxValues.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxValues.length; i++) {
    adx = (adx * (period - 1) + dxValues[i]) / period;
  }

  return {
    adx: Number(adx.toFixed(1)),
    plusDi: Number(lastPlusDi.toFixed(1)),
    minusDi: Number(lastMinusDi.toFixed(1)),
  };
}

export function sliceTrailingOneYear(
  history: PriceHistoryPoint[],
  assetType?: string
): PriceHistoryPoint[] {
  if (!history || history.length <= 1) return history || [];
  const lastTs = history[history.length - 1]?.ts;
  const firstTs = history[0]?.ts;
  if (typeof lastTs === 'number' && typeof firstTs === 'number' && lastTs > firstTs && lastTs > 0) {
    const cutoff = lastTs - 365 * 24 * 60 * 60 * 1000;
    const filtered = history.filter((h) => typeof h.ts === 'number' && h.ts >= cutoff);
    if (filtered.length >= 2) {
      return filtered;
    }
  }
  const maxBars = (assetType || '').toLowerCase() === 'crypto' ? 365 : 252;
  return history.slice(-maxBars);
}

export function getUsRegularSessionProgress(
  nowMs = Date.now(),
  lastBarTs?: number
): { isIntradayRegular: boolean; elapsedFraction: number } {
  const fmtParts = (ms: number) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(ms));
    const map: Record<string, string> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    const hour = Number(map.hour === '24' ? '0' : map.hour);
    const minute = Number(map.minute);
    return {
      dateKey: `${map.year}-${map.month}-${map.day}`,
      weekday: map.weekday || '',
      mins: hour * 60 + minute,
    };
  };

  const nowEt = fmtParts(nowMs);
  if (nowEt.weekday === 'Sat' || nowEt.weekday === 'Sun') {
    return { isIntradayRegular: false, elapsedFraction: 1 };
  }
  if (typeof lastBarTs === 'number' && lastBarTs > 0) {
    if (Math.abs(nowMs - lastBarTs) > 16 * 3600 * 1000) {
      return { isIntradayRegular: false, elapsedFraction: 1 };
    }
    const barEt = fmtParts(lastBarTs);
    if (barEt.dateKey !== nowEt.dateKey) {
      return { isIntradayRegular: false, elapsedFraction: 1 };
    }
  }

  // US regular cash equities hours: 09:30 ET (570) to 16:00 ET (960) = 390 minutes
  if (nowEt.mins > 570 && nowEt.mins < 955) {
    const elapsedMins = nowEt.mins - 570;
    const elapsedFraction = Number(Math.max(0.15, Math.min(1, elapsedMins / 390)).toFixed(3));
    return { isIntradayRegular: true, elapsedFraction };
  }
  return { isIntradayRegular: false, elapsedFraction: 1 };
}

export function computeFullIndicators(
  history: PriceHistoryPoint[],
  options?: { assetType?: string; session?: string; nowMs?: number }
): Record<string, number | null> {
  if (history.length < 5) return {};
  const closes = history.map((h) => h.price);
  const highs = history.map((h) => h.high ?? h.price);
  const lows = history.map((h) => h.low ?? h.price);
  const volumes = history.map((h) => h.volume ?? 0);
  const n = closes.length;
  const n20 = Math.min(20, n);
  const n14 = Math.min(14, n);

  const round4 = (v: number | null | undefined) =>
    typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(4)) : null;

  const last20 = closes.slice(-n20);
  const sma20 = last20.reduce((a, b) => a + b, 0) / n20;
  const variance20 = last20.reduce((a, p) => a + Math.pow(p - sma20, 2), 0) / Math.max(1, n20 - 1);
  const std20 = Math.sqrt(variance20);

  const smaAt = (endIdx: number, win: number): number | null => {
    if (endIdx + 1 < win) return null;
    const sl = closes.slice(endIdx + 1 - win, endIdx + 1);
    return sl.reduce((a, b) => a + b, 0) / win;
  };

  const sma50 = n >= 50 ? smaAt(n - 1, 50) : null;
  const sma50Prev10 = n >= 60 ? smaAt(n - 11, 50) : null;
  const sma50SlopePct =
    sma50 !== null && sma50Prev10 !== null && sma50Prev10 > 0
      ? Number((((sma50 / sma50Prev10) - 1) * 100).toFixed(2))
      : null;

  const sma200 = n >= 200 ? smaAt(n - 1, 200) : null;
  const sma200Prev20 = n >= 220 ? smaAt(n - 21, 200) : null;
  const sma200SlopePct =
    sma200 !== null && sma200Prev20 !== null && sma200Prev20 > 0
      ? Number((((sma200 / sma200Prev20) - 1) * 100).toFixed(2))
      : null;

  const lastPrice = closes[n - 1] || 1;
  const distSma200Pct =
    sma200 !== null && sma200 > 0 ? Number((((lastPrice / sma200) - 1) * 100).toFixed(2)) : null;

  let smaAlignment: number | null = null;
  if (sma50 !== null && sma200 !== null) {
    if (sma20 > sma50 && sma50 > sma200) smaAlignment = 1;
    else if (sma20 < sma50 && sma50 < sma200) smaAlignment = -1;
    else smaAlignment = 0;
  }

  const ema20Arr = emaSeries(closes, n20);
  const ema12Arr = emaSeries(closes, 12);
  const ema26Arr = emaSeries(closes, 26);
  const macdArr = ema12Arr.map((v, i) => v - ema26Arr[i]);
  const sigArr = emaSeries(macdArr, 9);
  const histArr = macdArr.map((v, i) => v - sigArr[i]);

  let macdHistDirCode: number | null = null;
  if (histArr.length >= 3) {
    const h2 = histArr[histArr.length - 1];
    const h1 = histArr[histArr.length - 2];
    const h0 = histArr[histArr.length - 3];
    if (h2 > h1 && h1 >= h0) macdHistDirCode = 1;
    else if (h2 < h1 && h1 <= h0) macdHistDirCode = -1;
    else macdHistDirCode = 0;
  }

  const basic = calcIndicators(closes);
  const rsiArr = rsiSeries(closes, 14);
  const rsiCurr = rsiArr[n - 1];
  const rsiPrev5 = n >= 6 ? rsiArr[n - 6] : null;
  const rsiChange5d =
    typeof rsiCurr === 'number' && typeof rsiPrev5 === 'number'
      ? Number((rsiCurr - rsiPrev5).toFixed(2))
      : null;

  // Deterministic RSI divergence check across recent 25 bars
  let divergenceCode = 0;
  if (n >= 28 && typeof rsiCurr === 'number') {
    const recentStart = n - 7;
    const priorStart = Math.max(15, n - 25);
    const priorEnd = n - 8;
    if (priorEnd > priorStart + 2) {
      let recentLow = Number.POSITIVE_INFINITY;
      let recentLowRsi = 50;
      let recentHigh = Number.NEGATIVE_INFINITY;
      let recentHighRsi = 50;
      for (let i = recentStart; i < n; i++) {
        const r = rsiArr[i];
        if (typeof r !== 'number') continue;
        if (lows[i] < recentLow) {
          recentLow = lows[i];
          recentLowRsi = r;
        }
        if (highs[i] > recentHigh) {
          recentHigh = highs[i];
          recentHighRsi = r;
        }
      }

      let priorLow = Number.POSITIVE_INFINITY;
      let priorLowRsi = 50;
      let priorHigh = Number.NEGATIVE_INFINITY;
      let priorHighRsi = 50;
      for (let i = priorStart; i <= priorEnd; i++) {
        const r = rsiArr[i];
        if (typeof r !== 'number') continue;
        if (lows[i] < priorLow) {
          priorLow = lows[i];
          priorLowRsi = r;
        }
        if (highs[i] > priorHigh) {
          priorHigh = highs[i];
          priorHighRsi = r;
        }
      }

      if (recentLow < priorLow * 0.992 && recentLowRsi > priorLowRsi + 3.0 && recentLowRsi < 48) {
        divergenceCode = 1;
      } else if (recentHigh > priorHigh * 1.008 && recentHighRsi < priorHighRsi - 3.0 && recentHighRsi > 52) {
        divergenceCode = -1;
      }
    }
  }

  const last14High = Math.max(...highs.slice(-n14));
  const last14Low = Math.min(...lows.slice(-n14));
  const rng = last14High - last14Low;
  const stochK = rng > 0 ? 100 * ((closes[n - 1] - last14Low) / rng) : 50;
  const williamsR = rng > 0 ? ((last14High - closes[n - 1]) / rng) * -100 : -50;

  const trs: number[] = [];
  for (let i = 1; i < n; i++) {
    const hl = highs[i] - lows[i];
    const hc = Math.abs(highs[i] - closes[i - 1]);
    const lc = Math.abs(lows[i] - closes[i - 1]);
    trs.push(Math.max(hl, hc, lc));
  }
  const atrSlice = trs.slice(-n14);
  const atr14 = atrSlice.length > 0 ? atrSlice.reduce((a, b) => a + b, 0) / atrSlice.length : std20;
  const atrPct = (atr14 / lastPrice) * 100;

  const { adx, plusDi, minusDi } = computeWilderAdx(highs, lows, closes, 14);

  const swingHigh20 = Math.max(...highs.slice(-n20));
  const swingLow20 = Math.min(...lows.slice(-n20));
  const oneYearBars = sliceTrailingOneYear(history, options?.assetType);
  const high52W = Math.max(...oneYearBars.map((h) => h.high ?? h.price));
  const low52W = Math.min(...oneYearBars.map((h) => h.low ?? h.price));

  let rvol: number | null = null;
  let rvolIntradayAdjusted = 0;
  const volSlice20 = volumes.slice(-21, -1).filter((v) => v > 0);
  const latestVol = volumes[n - 1] > 0 ? volumes[n - 1] : n >= 2 ? volumes[n - 2] : 0;
  if (volSlice20.length >= 10 && latestVol > 0) {
    const avgVol20 = volSlice20.reduce((a, b) => a + b, 0) / volSlice20.length;
    if (avgVol20 > 0) {
      let effectiveLatestVol = latestVol;
      const normType = (options?.assetType || '').toLowerCase();
      const sessionUpper = (options?.session || '').toUpperCase();
      const canAdjustIntraday =
        normType !== 'crypto' &&
        volumes[n - 1] > 0 &&
        sessionUpper !== 'CLOSED' &&
        sessionUpper !== 'PRE' &&
        sessionUpper !== 'POST' &&
        sessionUpper !== '24/7';
      if (canAdjustIntraday) {
        const prog = getUsRegularSessionProgress(options?.nowMs ?? Date.now(), history[n - 1]?.ts);
        if (prog.isIntradayRegular && prog.elapsedFraction < 0.99) {
          effectiveLatestVol = latestVol / prog.elapsedFraction;
          rvolIntradayAdjusted = 1;
        }
      }
      rvol = Number((effectiveLatestVol / avgVol20).toFixed(2));
    }
  }

  let obvTrendPct: number | null = null;
  if (n >= 12) {
    let signedVol = 0;
    let absVol = 0;
    for (let i = n - 10; i < n; i++) {
      const v = volumes[i] || 0;
      if (v <= 0) continue;
      absVol += v;
      if (closes[i] > closes[i - 1]) signedVol += v;
      else if (closes[i] < closes[i - 1]) signedVol -= v;
    }
    if (absVol > 0) {
      obvTrendPct = Number(((signedVol / absVol) * 100).toFixed(1));
    }
  }

  const pos52WPct =
    high52W > low52W ? Number((((lastPrice - low52W) / (high52W - low52W)) * 100).toFixed(1)) : 50;
  const latestDollarVol = latestVol > 0 && lastPrice > 0 ? Math.round(latestVol * lastPrice) : null;

  return {
    SMA_20: round4(sma20),
    SMA_50: round4(sma50),
    SMA_200: round4(sma200),
    SMA_50_slope_pct: sma50SlopePct,
    SMA_200_slope_pct: sma200SlopePct,
    Dist_SMA200_pct: distSma200Pct,
    SMA_alignment: smaAlignment,
    EMA_20: round4(ema20Arr[n - 1]),
    RSI_14: basic.rsi14 ?? 50.0,
    RSI_5d_change: rsiChange5d,
    MACD: round4(macdArr[n - 1]),
    MACD_signal: round4(sigArr[n - 1]),
    MACD_histogram: round4(histArr[n - 1]),
    MACD_hist_dir_code: macdHistDirCode,
    Divergence_code: divergenceCode,
    ADX_14: adx,
    Plus_DI_14: plusDi,
    Minus_DI_14: minusDi,
    BB_upper: round4(sma20 + 2 * std20),
    BB_middle: round4(sma20),
    BB_lower: round4(sma20 - 2 * std20),
    Stochastic_K: round4(stochK) ?? 50.0,
    Stochastic_D: round4(stochK) ?? 50.0,
    Williams_R: round4(williamsR) ?? -50.0,
    ATR_14: round4(atr14),
    ATR_pct: round4(atrPct),
    Swing_High_20: round4(swingHigh20),
    Swing_Low_20: round4(swingLow20),
    High_52W: round4(high52W),
    Low_52W: round4(low52W),
    Pos_52W_pct: pos52WPct,
    Latest_Dollar_Vol: latestDollarVol,
    RVOL: rvol,
    RVOL_intraday_adjusted: rvolIntradayAdjusted,
    OBV_trend_pct: obvTrendPct,
  };
}

export function describeStochasticZone(stochK: number | null | undefined): string {
  if (typeof stochK !== 'number' || !Number.isFinite(stochK)) return 'N/A';
  if (stochK < 20) return 'preprodato (oversold < 20)';
  if (stochK > 80) return 'prekupljeno (overbought > 80)';
  return 'neutralna zona (NIJE oversold jer je u opsegu 20–80)';
}

export function describeWilliamsRZone(williamsR: number | null | undefined): string {
  if (typeof williamsR !== 'number' || !Number.isFinite(williamsR)) return 'N/A';
  if (williamsR < -80) return 'preprodato (oversold < -80)';
  if (williamsR > -20) return 'prekupljeno (overbought > -20)';
  return 'neutralna zona (NIJE oversold jer je u opsegu -80 do -20)';
}

export function isBullishRegime(regime: string): boolean {
  return regime === 'STRONG_UPTREND' || regime === 'UPTREND';
}

export function isBearishRegime(regime: string): boolean {
  return regime === 'STRONG_DOWNTREND' || regime === 'DOWNTREND';
}

export function deriveMarketRegimeContext(
  price: number,
  indicators: Record<string, number | null>
): {
  trend_regime: TrendRegime;
  adx14: number | null;
  plus_di: number | null;
  minus_di: number | null;
  sma200_slope_pct: number | null;
  sma50_slope_pct: number | null;
  dist_sma200_pct: number | null;
  rsi_change_5d: number | null;
  macd_hist_direction: 'RISING' | 'FALLING' | 'FLAT' | 'UNKNOWN';
  divergence: 'BULLISH' | 'BEARISH' | 'NONE';
  momentum_confirmation: 'CONFIRMED_BULL' | 'CONFIRMED_BEAR' | 'PARTIAL' | 'DIVERGENT' | 'WEAK';
  rvol: number | null;
  obv_trend: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO';
  obv_trend_pct: number | null;
} {
  const sma50 = indicators.SMA_50 ?? null;
  const sma200 = indicators.SMA_200 ?? null;
  const sma20 = indicators.SMA_20 ?? null;
  const adx14 = typeof indicators.ADX_14 === 'number' ? indicators.ADX_14 : null;
  const plusDi = typeof indicators.Plus_DI_14 === 'number' ? indicators.Plus_DI_14 : null;
  const minusDi = typeof indicators.Minus_DI_14 === 'number' ? indicators.Minus_DI_14 : null;
  const sma200Slope = typeof indicators.SMA_200_slope_pct === 'number' ? indicators.SMA_200_slope_pct : null;
  const sma50Slope = typeof indicators.SMA_50_slope_pct === 'number' ? indicators.SMA_50_slope_pct : null;
  const distSma200 = typeof indicators.Dist_SMA200_pct === 'number' ? indicators.Dist_SMA200_pct : null;
  const smaAlignment = typeof indicators.SMA_alignment === 'number' ? indicators.SMA_alignment : null;
  const rsiChange5d = typeof indicators.RSI_5d_change === 'number' ? indicators.RSI_5d_change : null;

  const dirCode = indicators.MACD_hist_dir_code;
  const macdHistDir: 'RISING' | 'FALLING' | 'FLAT' | 'UNKNOWN' =
    dirCode === 1 ? 'RISING' : dirCode === -1 ? 'FALLING' : dirCode === 0 ? 'FLAT' : 'UNKNOWN';

  const divCode = indicators.Divergence_code;
  const divergence: 'BULLISH' | 'BEARISH' | 'NONE' =
    divCode === 1 ? 'BULLISH' : divCode === -1 ? 'BEARISH' : 'NONE';

  let trend_regime: TrendRegime = 'RANGE';

  if (typeof sma50 === 'number' && price > 0) {
    const above200 = sma200 === null || price > sma200;
    const below200 = sma200 === null || price < sma200;

    if (adx14 !== null && adx14 < 18 && smaAlignment === 0) {
      trend_regime = 'RANGE';
    } else if (price > sma50 && above200) {
      if (sma200Slope !== null && sma200Slope < -0.25) {
        // Cena iznad SMA-200 ali dugorocni prosek i dalje opada -> prelazna faza
        trend_regime = 'TRANSITION';
      } else if (adx14 !== null && adx14 < 18) {
        // ADX < 18 oznacava odsustvo usmerenog trenda; ako je cena ispod SMA20 ili -DI dominira, obelezi kao TRANSITION
        if ((minusDi !== null && plusDi !== null && minusDi > plusDi) || (sma20 !== null && price < sma20)) {
          trend_regime = 'TRANSITION';
        } else {
          trend_regime = 'RANGE';
        }
      } else if (
        adx14 !== null &&
        adx14 < 22 &&
        minusDi !== null &&
        plusDi !== null &&
        minusDi > plusDi + 3 &&
        sma20 !== null &&
        price < sma20
      ) {
        trend_regime = 'TRANSITION';
      } else if (
        (smaAlignment === 1 || (sma200 !== null && sma50 >= sma200 * 0.995)) &&
        (adx14 === null || adx14 >= 24) &&
        (plusDi === null || minusDi === null || plusDi >= minusDi) &&
        (sma50Slope === null || sma50Slope > 0)
      ) {
        trend_regime = 'STRONG_UPTREND';
      } else {
        trend_regime = 'UPTREND';
      }
    } else if (price < sma50 && below200) {
      if (sma200Slope !== null && sma200Slope > 0.25 && sma200 !== null && price > sma200 * 0.97) {
        trend_regime = 'TRANSITION';
      } else if (adx14 !== null && adx14 < 18) {
        if ((plusDi !== null && minusDi !== null && plusDi > minusDi) || (sma20 !== null && price > sma20)) {
          trend_regime = 'TRANSITION';
        } else {
          trend_regime = 'RANGE';
        }
      } else if (
        adx14 !== null &&
        adx14 < 22 &&
        plusDi !== null &&
        minusDi !== null &&
        plusDi > minusDi + 3 &&
        sma20 !== null &&
        price > sma20
      ) {
        trend_regime = 'TRANSITION';
      } else if (
        (smaAlignment === -1 || (sma200 !== null && sma50 <= sma200 * 1.005)) &&
        (adx14 === null || adx14 >= 24) &&
        (plusDi === null || minusDi === null || minusDi >= plusDi) &&
        (sma50Slope === null || sma50Slope < 0)
      ) {
        trend_regime = 'STRONG_DOWNTREND';
      } else {
        trend_regime = 'DOWNTREND';
      }
    } else {
      // Između SMA50 i SMA200
      trend_regime = adx14 !== null && adx14 < 18 ? 'RANGE' : 'TRANSITION';
    }
  } else if (typeof sma20 === 'number' && price > 0) {
    if (price > sma20 * 1.015) trend_regime = 'UPTREND';
    else if (price < sma20 * 0.985) trend_regime = 'DOWNTREND';
    else trend_regime = 'RANGE';
  }

  const rsi = typeof indicators.RSI_14 === 'number' ? indicators.RSI_14 : 50;
  const macdHist = typeof indicators.MACD_histogram === 'number' ? indicators.MACD_histogram : 0;

  let momentum_confirmation: 'CONFIRMED_BULL' | 'CONFIRMED_BEAR' | 'PARTIAL' | 'DIVERGENT' | 'WEAK' = 'PARTIAL';
  if (
    (divergence === 'BEARISH' && isBullishRegime(trend_regime)) ||
    (divergence === 'BULLISH' && isBearishRegime(trend_regime))
  ) {
    momentum_confirmation = 'DIVERGENT';
  } else if (
    rsi >= 52 &&
    macdHist > 0 &&
    (macdHistDir === 'RISING' || (rsiChange5d !== null && rsiChange5d > 0))
  ) {
    momentum_confirmation = 'CONFIRMED_BULL';
  } else if (
    rsi <= 48 &&
    macdHist < 0 &&
    (macdHistDir === 'FALLING' || (rsiChange5d !== null && rsiChange5d < 0))
  ) {
    momentum_confirmation = 'CONFIRMED_BEAR';
  } else if (Math.abs(rsi - 50) < 6 && Math.abs(macdHist) < 0.05) {
    momentum_confirmation = 'WEAK';
  }

  const obvPct = typeof indicators.OBV_trend_pct === 'number' ? indicators.OBV_trend_pct : null;
  const obv_trend: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO' =
    obvPct !== null && obvPct >= 12
      ? 'AKUMULACIJA'
      : obvPct !== null && obvPct <= -12
        ? 'DISTRIBUCIJA'
        : 'NEUTRALNO';

  return {
    trend_regime,
    adx14,
    plus_di: plusDi,
    minus_di: minusDi,
    sma200_slope_pct: sma200Slope,
    sma50_slope_pct: sma50Slope,
    dist_sma200_pct: distSma200,
    rsi_change_5d: rsiChange5d,
    macd_hist_direction: macdHistDir,
    divergence,
    momentum_confirmation,
    rvol: typeof indicators.RVOL === 'number' ? indicators.RVOL : null,
    obv_trend,
    obv_trend_pct: obvPct,
  };
}

export function computeMarketStructure(params: {
  history: PriceHistoryPoint[];
  price: number;
  indicators: Record<string, number | null>;
  rvol?: number | null;
  direction?: 'LONG' | 'SHORT' | 'NEUTRAL';
}): MarketStructureInfo {
  const { history, price, indicators, rvol = null, direction = 'NEUTRAL' } = params;
  const p = price > 0 ? price : 1;
  const dec = p < 1 ? 4 : 2;
  const rnd = (v: number) => Number(v.toFixed(dec));

  const atr =
    typeof indicators.ATR_14 === 'number' && indicators.ATR_14 > 0
      ? indicators.ATR_14
      : p * 0.025;
  const safeAtr = Math.max(p * 0.008, atr);

  const swingLow20 = typeof indicators.Swing_Low_20 === 'number' ? indicators.Swing_Low_20 : p * 0.94;
  const swingHigh20 = typeof indicators.Swing_High_20 === 'number' ? indicators.Swing_High_20 : p * 1.06;
  const bbLow = typeof indicators.BB_lower === 'number' ? indicators.BB_lower : swingLow20;
  const bbUp = typeof indicators.BB_upper === 'number' ? indicators.BB_upper : swingHigh20;
  const fallbackSupport = rnd(Math.max(p * 0.7, Math.min(p * 0.99, (swingLow20 + bbLow) / 2)));
  const fallbackResistance = rnd(Math.min(p * 1.35, Math.max(p * 1.01, (swingHigh20 + bbUp) / 2)));

  // Scan recent 90 bars excluding the most recent 2 bars for true prior swing pivots
  const supCandidates: number[] = [fallbackSupport];
  const resCandidates: number[] = [fallbackResistance];

  const windowBars = history.slice(-90);
  if (windowBars.length >= 9) {
    const endIdx = windowBars.length - 3;
    for (let i = 2; i < endIdx; i++) {
      const hi = windowBars[i].high ?? windowBars[i].price;
      const hiPrev1 = windowBars[i - 1].high ?? windowBars[i - 1].price;
      const hiPrev2 = windowBars[i - 2].high ?? windowBars[i - 2].price;
      const hiNext1 = windowBars[i + 1].high ?? windowBars[i + 1].price;
      const hiNext2 = windowBars[i + 2].high ?? windowBars[i + 2].price;
      if (hi > hiPrev1 && hi >= hiPrev2 && hi > hiNext1 && hi >= hiNext2) {
        if (hi > p * 1.002) resCandidates.push(hi);
        else if (hi < p * 0.992) supCandidates.push(hi); // flipped prior high as support
      }

      const lo = windowBars[i].low ?? windowBars[i].price;
      const loPrev1 = windowBars[i - 1].low ?? windowBars[i - 1].price;
      const loPrev2 = windowBars[i - 2].low ?? windowBars[i - 2].price;
      const loNext1 = windowBars[i + 1].low ?? windowBars[i + 1].price;
      const loNext2 = windowBars[i + 2].low ?? windowBars[i + 2].price;
      if (lo < loPrev1 && lo <= loPrev2 && lo < loNext1 && lo <= loNext2) {
        if (lo < p * 0.998) supCandidates.push(lo);
        else if (lo > p * 1.008) resCandidates.push(lo); // flipped prior low as resistance
      }
    }
  }

  for (const maKey of ['SMA_50', 'SMA_200', 'High_52W', 'Low_52W'] as const) {
    const val = indicators[maKey];
    if (typeof val === 'number' && val > 0) {
      if (val < p * 0.996 && val >= p * 0.72) supCandidates.push(val);
      if (val > p * 1.004 && val <= p * 1.38) resCandidates.push(val);
    }
  }

  const dedupeSorted = (vals: number[], asc: boolean): number[] => {
    const sorted = [...vals]
      .filter((v) => Number.isFinite(v) && v > 0)
      .sort((a, b) => (asc ? a - b : b - a));
    const clustered: number[] = [];
    for (const v of sorted) {
      if (clustered.length === 0 || Math.abs(v - clustered[clustered.length - 1]) / p >= 0.008) {
        clustered.push(rnd(v));
      }
    }
    return clustered.slice(0, 3);
  };

  const supports = dedupeSorted(
    supCandidates.filter((v) => v < p * 0.998),
    false
  );
  const resistances = dedupeSorted(
    resCandidates.filter((v) => v > p * 1.002),
    true
  );

  const nearestSupport = supports[0] ?? fallbackSupport;
  const nearestResistance = resistances[0] ?? fallbackResistance;

  const distSupPct = Number((((p - nearestSupport) / p) * 100).toFixed(2));
  const distSupAtr = Number(((p - nearestSupport) / safeAtr).toFixed(2));
  const distResPct = Number((((nearestResistance - p) / p) * 100).toFixed(2));
  const distResAtr = Number(((nearestResistance - p) / safeAtr).toFixed(2));

  let breakoutConfirmed = false;
  if (history.length >= 22) {
    const prior20High = Math.max(...history.slice(-21, -1).map((h) => h.high ?? h.price));
    if (p > prior20High && (rvol === null || rvol >= 1.25)) {
      breakoutConfirmed = true;
    }
  }

  let entryCaution = false;
  let entryCautionReason: string | undefined;
  if (direction !== 'SHORT' && distResAtr < 0.5 && !breakoutConfirmed) {
    entryCaution = true;
    entryCautionReason = `Otpor ($${nearestResistance.toFixed(dec)}) je udaljen samo ${distResAtr.toFixed(2)}×ATR (+${distResPct.toFixed(1)}%) bez potvrđenog proboja.`;
  } else if (direction === 'SHORT' && distSupAtr < 0.5) {
    entryCaution = true;
    entryCautionReason = `Podrška ($${nearestSupport.toFixed(dec)}) je udaljena samo ${distSupAtr.toFixed(2)}×ATR (-${distSupPct.toFixed(1)}%) ispod cene.`;
  }

  return {
    nearest_support: nearestSupport,
    nearest_resistance: nearestResistance,
    support_levels: supports.length > 0 ? supports : [fallbackSupport],
    resistance_levels: resistances.length > 0 ? resistances : [fallbackResistance],
    dist_to_support_pct: distSupPct,
    dist_to_support_atr: distSupAtr,
    dist_to_resistance_pct: distResPct,
    dist_to_resistance_atr: distResAtr,
    breakout_confirmed: breakoutConfirmed,
    entry_caution: entryCaution,
    entry_caution_reason: entryCautionReason,
  };
}

export function buildStablecoinMetrics(price: number, volume24hUsd = 0): StablecoinMetrics {
  const pegTarget = 1.0;
  const deviationPct = price > 0 ? Number((((price - pegTarget) / pegTarget) * 100).toFixed(3)) : 0;
  const absDev = Math.abs(deviationPct);
  const pegStatus: StablecoinMetrics['peg_status'] =
    absDev <= 0.3 ? 'PEGGED' : absDev <= 1.0 ? 'MINOR_DEPEG' : 'DEPEG_RISK';

  const issuerRiskNote =
    pegStatus === 'DEPEG_RISK'
      ? `Upozorenje: odstupanje od $1.00 iznosi ${deviationPct >= 0 ? '+' : ''}${deviationPct}% (>1.0%). Pratiti rezerve izdavaoca, likvidnost pool-ova i rizik depega.`
      : pegStatus === 'MINOR_DEPEG'
        ? `Blago odstupanje od $1.00 (${deviationPct >= 0 ? '+' : ''}${deviationPct}%). Nije za swing trejd; pratiti povratak ka $1.00 pegu.`
        : 'Stabilan peg u okviru ±0.3% od $1.00. Nije namenjen za smerni swing trejd; fokus je na likvidnosti i bezbednosti rezervi izdavaoca.';

  return {
    peg_target: pegTarget,
    peg_deviation_pct: deviationPct,
    peg_status: pegStatus,
    volume_24h_usd: Number.isFinite(volume24hUsd) ? volume24hUsd : 0,
    issuer_risk_note: issuerRiskNote,
  };
}

export function calcStrategyPositionSizing(
  entryLow: number,
  entryHigh: number,
  stopLoss: number,
  riskCapPct = 1.0,
  maxExposureCapPct = 25.0
): {
  entryMid: number;
  stopDistancePct: number;
  riskBasedSizePct: number;
  exposureCapPct: number;
  cappedPositionSizePct: number;
  isExposureCapped: boolean;
  effectiveRiskPct: number;
  positionSizePct: number;
} {
  const entryMid = (entryLow + entryHigh) / 2;
  if (!(entryMid > 0) || !(stopLoss > 0)) {
    return {
      entryMid: Math.max(0, entryMid),
      stopDistancePct: 0,
      riskBasedSizePct: 0,
      exposureCapPct: Number(maxExposureCapPct.toFixed(1)),
      cappedPositionSizePct: 0,
      isExposureCapped: false,
      effectiveRiskPct: 0,
      positionSizePct: 0,
    };
  }
  const stopDistancePct = Number((Math.max(0.1, (Math.abs(entryMid - stopLoss) / entryMid) * 100)).toFixed(2));
  const riskBasedSizePct = Number(((riskCapPct / stopDistancePct) * 100).toFixed(1));
  const exposureCapPct = Number(maxExposureCapPct.toFixed(1));
  const cappedPositionSizePct = Number(Math.min(riskBasedSizePct, exposureCapPct).toFixed(1));
  const isExposureCapped = riskBasedSizePct > exposureCapPct;
  const effectiveRiskPct = Number(((cappedPositionSizePct * stopDistancePct) / 100).toFixed(2));
  return {
    entryMid,
    stopDistancePct,
    riskBasedSizePct,
    exposureCapPct,
    cappedPositionSizePct,
    isExposureCapped,
    effectiveRiskPct,
    positionSizePct: cappedPositionSizePct,
  };
}

export function calcSwingTradeSetup(params: {
  price: number;
  stance?: string;
  recommendation?: string;
  indicators: Record<string, number | null>;
  marketStructure?: MarketStructureInfo | null;
  slippageRoundTripPct?: number;
  isStablecoin?: boolean;
  isTokenizedRwa?: boolean;
  assetType?: string;
}): SwingTradeSetup {
  const {
    price,
    stance = 'NEUTRAL',
    recommendation = 'HOLD',
    indicators,
    marketStructure = null,
    slippageRoundTripPct = 0.15,
    isStablecoin = false,
    isTokenizedRwa = false,
    assetType,
  } = params;
  const p = price > 0 ? price : 1;
  const decimals = p < 1 ? 4 : 2;
  const rnd = (v: number) => Number(v.toFixed(decimals));
  const fmt = (v: number) => v.toFixed(decimals);

  const rawAtr = typeof indicators.ATR_14 === 'number' && indicators.ATR_14 > 0
    ? indicators.ATR_14
    : p * 0.025;
  const atr = isStablecoin || isTokenizedRwa
    ? Math.max(0.0005, Math.min(0.01, rawAtr))
    : Math.max(p * 0.008, Math.min(p * 0.12, rawAtr));
  const atrPct = Number(((atr / p) * 100).toFixed(2));

  if (isStablecoin || isTokenizedRwa) {
    return {
      direction: 'NEUTRAL',
      horizon: isTokenizedRwa
        ? 'N/A (Tokenizovani RWA / kreditni instrument)'
        : 'N/A (Stablecoin peg praćenje)',
      probability_status: 'NOT_ESTIMATED',
      probability_note: isTokenizedRwa
        ? 'Tokenizovani RWA / kreditni instrument nema standardnu swing distribuciju; prate se prinos, likvidnost i kreditni rizik izdavaoca.'
        : 'Stablecoin nije pogodan za smerni swing trejding; prati se odstupanje od $1.00 pega i 24h likvidnost.',
      entry_ref: Number(p.toFixed(4)),
      entry_low: Number((p * 0.997).toFixed(4)),
      entry_high: Number((p * 1.003).toFixed(4)),
      stop_loss: isTokenizedRwa ? Number((p * 0.985).toFixed(4)) : 0.99,
      target_1: Number(p.toFixed(4)),
      target_2: Number(p.toFixed(4)),
      risk_reward: 0,
      net_risk_reward: 0,
      rr_entry_low: 0,
      rr_entry_high: 0,
      atr14: Number(atr.toFixed(4)),
      atr_pct: atrPct,
      support_level: Number((p * 0.997).toFixed(4)),
      resistance_level: Number((p * 1.003).toFixed(4)),
      entry_caution: false,
      breakout_confirmed: false,
    };
  }

  const swingLow = typeof indicators.Swing_Low_20 === 'number' ? indicators.Swing_Low_20 : p * 0.94;
  const swingHigh = typeof indicators.Swing_High_20 === 'number' ? indicators.Swing_High_20 : p * 1.06;
  const bbLow = typeof indicators.BB_lower === 'number' ? indicators.BB_lower : swingLow;
  const bbUp = typeof indicators.BB_upper === 'number' ? indicators.BB_upper : swingHigh;
  const sma20 = typeof indicators.SMA_20 === 'number' && indicators.SMA_20 > 0 ? indicators.SMA_20 : null;
  const sma50 = typeof indicators.SMA_50 === 'number' && indicators.SMA_50 > 0 ? indicators.SMA_50 : null;
  const sma200 = typeof indicators.SMA_200 === 'number' && indicators.SMA_200 > 0 ? indicators.SMA_200 : null;
  const high52 = typeof indicators.High_52W === 'number' && indicators.High_52W > 0 ? indicators.High_52W : null;
  const low52 = typeof indicators.Low_52W === 'number' && indicators.Low_52W > 0 ? indicators.Low_52W : null;

  const fallbackSup = rnd(Math.max(p * 0.7, Math.min(p * 0.99, (swingLow + bbLow) / 2)));
  const fallbackRes = rnd(Math.min(p * 1.35, Math.max(p * 1.01, (swingHigh + bbUp) / 2)));
  const support = marketStructure?.nearest_support ?? fallbackSup;
  const resistance = marketStructure?.nearest_resistance ?? fallbackRes;

  const dedupeNear = (vals: number[], asc: boolean): number[] => {
    const sorted = vals
      .filter((v) => Number.isFinite(v) && v > 0)
      .sort((a, b) => (asc ? a - b : b - a));
    const out: number[] = [];
    for (const v of sorted) {
      if (out.length === 0 || Math.abs(v - out[out.length - 1]) / p >= 0.006) {
        out.push(v);
      }
    }
    return out;
  };

  const structuralSupports = dedupeNear(
    [
      ...(marketStructure?.support_levels || []),
      ...(low52 !== null ? [low52] : []),
      ...(sma200 !== null ? [sma200] : []),
      ...(sma50 !== null ? [sma50] : []),
      swingLow,
      ...(marketStructure?.support_levels?.length ? [] : [bbLow]),
    ].filter((v) => Number.isFinite(v) && v < p * 0.996 && v >= p * 0.55),
    false
  );

  const structuralResistances = dedupeNear(
    [
      ...(marketStructure?.resistance_levels || []),
      ...(high52 !== null ? [high52] : []),
      ...(sma200 !== null ? [sma200] : []),
      ...(sma50 !== null ? [sma50] : []),
      swingHigh,
      ...(marketStructure?.resistance_levels?.length ? [] : [bbUp]),
    ].filter((v) => Number.isFinite(v) && v > p * 1.004 && v <= p * 1.65),
    true
  );

  const stopSupCandidates = dedupeNear(
    [
      ...structuralSupports,
      ...(sma20 !== null && sma20 < p * 0.996 ? [sma20] : []),
    ],
    false
  );
  const stopResCandidates = dedupeNear(
    [
      ...structuralResistances,
      ...(sma20 !== null && sma20 > p * 1.004 ? [sma20] : []),
    ],
    true
  );

  const supTargetCands = structuralSupports.filter((v) => v <= p - atr * 0.85);
  const resTargetCands = structuralResistances.filter((v) => v >= p + atr * 0.85);

  const recUpper = recommendation.toUpperCase();
  const stanceUpper = stance.toUpperCase();
  const direction: 'LONG' | 'SHORT' | 'NEUTRAL' =
    recUpper.includes('SELL') || stanceUpper.includes('BEAR')
      ? 'SHORT'
      : recUpper.includes('BUY') || stanceUpper.includes('BULL')
        ? 'LONG'
        : 'NEUTRAL';

  let entryLow = p - atr * 0.5;
  let entryHigh = p + atr * 0.15;
  let stopLoss = p - atr * 1.65;
  let target1 = p + atr * 2.4;
  let target2 = p + atr * 3.8;
  let softInvalidation: number | undefined;

  if (direction === 'SHORT') {
    const resStopAnchor = stopResCandidates.find((v) => v >= p + atr * 0.45 && v <= p + atr * 2.4);
    stopLoss =
      resStopAnchor !== undefined
        ? Math.min(p + atr * 2.6, Math.max(p + atr * 0.85, resStopAnchor + atr * 0.35))
        : p + atr * 1.65;

    if (supTargetCands.length > 0) {
      target1 = supTargetCands[0];
      const nextSup = supTargetCands.find((v) => v <= target1 - atr * 0.8);
      target2 =
        nextSup ?? Math.max(p * 0.45, target1 - Math.max(atr * 1.4, (p - target1) * 0.65));
    } else {
      const baseRisk = Math.max(atr * 1.1, stopLoss - p);
      target1 = Math.max(p * 0.55, p - Math.max(atr * 2.4, baseRisk * 1.8));
      target2 = Math.max(p * 0.45, target1 - atr * 1.5);
    }

    entryLow = p - atr * 0.15;
    entryHigh = Math.min(stopLoss - atr * 0.55, p + atr * 0.5);

    const resMAs = [sma20, sma50]
      .filter((v): v is number => v !== null && v > p * 1.002 && v < stopLoss * 0.995)
      .sort((a, b) => a - b);
    const nearestResMA = resMAs[0];
    if (nearestResMA !== undefined) {
      softInvalidation = rnd(nearestResMA);
      if (nearestResMA >= p + atr * 0.12 && entryHigh >= nearestResMA) {
        entryHigh = nearestResMA * 0.998;
        if (entryLow >= entryHigh) {
          entryLow = Math.max(p * 0.95, entryHigh - atr * 0.25);
        }
      }
    } else if (resistance < stopLoss) {
      softInvalidation = resistance;
    }
  } else {
    const supStopAnchor = stopSupCandidates.find((v) => v <= p - atr * 0.45 && v >= p - atr * 2.4);
    stopLoss =
      supStopAnchor !== undefined
        ? Math.max(p - atr * 2.6, Math.min(p - atr * 0.85, supStopAnchor - atr * 0.35))
        : p - atr * 1.65;

    if (resTargetCands.length > 0) {
      target1 = resTargetCands[0];
      const nextRes = resTargetCands.find((v) => v >= target1 + atr * 0.8);
      target2 = nextRes ?? target1 + Math.max(atr * 1.4, (target1 - p) * 0.65);
    } else {
      const baseRisk = Math.max(atr * 1.1, p - stopLoss);
      target1 = p + Math.max(atr * 2.4, baseRisk * 1.8);
      target2 = target1 + atr * 1.5;
    }

    entryLow = Math.max(stopLoss + atr * 0.55, p - atr * 0.5);
    entryHigh = p + atr * 0.15;

    const supMAs = [sma20, sma50]
      .filter((v): v is number => v !== null && v < p * 0.998 && v > stopLoss * 1.005)
      .sort((a, b) => b - a);
    const nearestSupMA = supMAs[0];
    if (nearestSupMA !== undefined) {
      softInvalidation = rnd(nearestSupMA);
      if (nearestSupMA <= p - atr * 0.12 && entryLow <= nearestSupMA) {
        entryLow = nearestSupMA * 1.002;
        if (entryHigh <= entryLow) {
          entryHigh = Math.min(p * 1.05, entryLow + atr * 0.25);
        }
      }
    } else if (support > stopLoss) {
      softInvalidation = support;
    }
  }

  const entryRefFinal = rnd(p);
  const entryLowFinal = rnd(Math.max(0.0001, Math.min(entryLow, entryHigh)));
  const entryHighFinal = rnd(Math.max(entryLowFinal, entryHigh));
  const stopLossFinal = rnd(Math.max(0.0001, stopLoss));
  const target1Final = rnd(target1);
  const target2Final = rnd(target2);

  const calcDirRR = (
    dir: 'LONG' | 'SHORT',
    entryPx: number,
    slPx: number,
    t1Px: number,
    withSlippage = false
  ): number => {
    const slipCost = withSlippage ? entryPx * (slippageRoundTripPct / 100) : 0;
    const risk =
      dir === 'SHORT'
        ? Math.max(1e-6, slPx - entryPx + slipCost)
        : Math.max(1e-6, entryPx - slPx + slipCost);
    const reward =
      dir === 'SHORT'
        ? Math.max(0, entryPx - t1Px - slipCost)
        : Math.max(0, t1Px - entryPx - slipCost);
    return Number((reward / risk).toFixed(2));
  };

  const spotDir: 'LONG' | 'SHORT' = direction === 'SHORT' ? 'SHORT' : 'LONG';
  const rr = calcDirRR(spotDir, entryRefFinal, stopLossFinal, target1Final, false);
  const netRr = calcDirRR(spotDir, entryRefFinal, stopLossFinal, target1Final, true);
  const rrEntryLow = calcDirRR(spotDir, entryLowFinal, stopLossFinal, target1Final, false);
  const rrEntryHigh = calcDirRR(spotDir, entryHighFinal, stopLossFinal, target1Final, false);

  let structuralBlocker: number | undefined;
  let structuralBlockerLabel: string | undefined;
  let structuralRr: number | undefined;

  if (
    direction === 'SHORT' &&
    low52 !== null &&
    low52 < entryRefFinal * 0.995 &&
    low52 > target1Final * 1.005 &&
    entryRefFinal - low52 >= atr * 0.6
  ) {
    structuralBlocker = rnd(low52);
    structuralBlockerLabel = '52W dno';
    const risk = Math.max(1e-6, stopLossFinal - entryRefFinal);
    structuralRr = Number((Math.max(0, entryRefFinal - structuralBlocker) / risk).toFixed(2));
  } else if (
    direction !== 'SHORT' &&
    high52 !== null &&
    high52 > entryRefFinal * 1.005 &&
    high52 < target1Final * 0.995 &&
    high52 - entryRefFinal >= atr * 0.6 &&
    !(marketStructure?.breakout_confirmed)
  ) {
    structuralBlocker = rnd(high52);
    structuralBlockerLabel = '52W maksimum';
    const risk = Math.max(1e-6, entryRefFinal - stopLossFinal);
    structuralRr = Number((Math.max(0, structuralBlocker - entryRefFinal) / risk).toFixed(2));
  }

  const distResAtr = Number(((resistance - p) / atr).toFixed(2));
  const distSupAtr = Number(((p - support) / atr).toFixed(2));
  const breakoutConfirmed = marketStructure?.breakout_confirmed ?? false;

  const entryCaution = marketStructure?.entry_caution ?? false;
  const entryCautionReason = marketStructure?.entry_caution_reason;

  const bestRr =
    direction === 'SHORT' ? Math.max(rr, rrEntryHigh) : Math.max(rr, rrEntryLow);
  const setupQuality: SetupQuality = entryCaution
    ? 'ENTRY_CAUTION'
    : bestRr >= 2.0
      ? 'ACCEPTABLE_RR'
      : bestRr >= 1.5
        ? 'MARGINAL_SETUP'
        : 'REJECT_SETUP';

  // Separated Pullback vs Breakout strategies (P0.3 & P0.4: independent levels & single-direction invalidation)
  let pullbackStrategy: TradeStrategyBranch;
  let breakoutStrategy: TradeStrategyBranch;

  const branchRiskCapPct = atrPct >= 5 ? 0.5 : 1.0;

  if (direction === 'SHORT') {
    const resCands = [sma20, sma50, sma200, resistance, ...structuralResistances]
      .filter((v): v is number => typeof v === 'number' && v >= p + atr * 0.35 && v <= p * 1.18);
    const pbRef = resCands.length > 0 ? Math.min(...resCands) : Math.min(resistance > p + atr * 0.35 ? resistance : p + atr * 0.9, p + atr * 1.15);
    const pbLow = rnd(Math.max(p + atr * 0.25, pbRef - atr * 0.25));
    const pbHigh = rnd(Math.max(pbLow + atr * 0.45, pbRef + atr * 0.25));
    const pbStop = rnd(Math.max(pbHigh + atr * 0.9, resistance + atr * 0.55));
    const pbMid = (pbLow + pbHigh) / 2;
    const pbTargetSup = supTargetCands.find((v) => v <= pbLow - atr * 0.8);
    const pbT1 = rnd(pbTargetSup ?? Math.min(target1Final, support, pbLow - atr * 1.2));
    const pbNextSup = supTargetCands.find((v) => v <= pbT1 - atr * 0.7);
    const pbT2 = rnd(Math.max(p * 0.45, pbNextSup ?? pbT1 - atr * 1.2));
    const pbSizing = calcStrategyPositionSizing(pbLow, pbHigh, pbStop, branchRiskCapPct);
    pullbackStrategy = {
      name: 'PULLBACK',
      label: 'Strategija A: Rally-Pullback SHORT (odbijanje od otpora)',
      direction: 'SHORT',
      status: p >= pbLow && p <= pbHigh && !entryCaution ? 'ACTIVE' : 'CONDITIONAL',
      condition: `Odbitak cene ka zoni otpora $${fmt(pbLow)}–$${fmt(pbHigh)} uz pojavu slabosti bez zatvaranja iznad $${fmt(Math.max(resistance, pbHigh))}.`,
      entry_low: pbLow,
      entry_high: pbHigh,
      stop_loss: pbStop,
      target_1: pbT1,
      target_2: pbT2,
      risk_reward: calcDirRR('SHORT', pbMid, pbStop, pbT1, false),
      net_risk_reward: calcDirRR('SHORT', pbMid, pbStop, pbT1, true),
      stop_distance_pct: pbSizing.stopDistancePct,
      position_size_pct: pbSizing.positionSizePct,
      risk_based_size_pct: pbSizing.riskBasedSizePct,
      capped_position_size_pct: pbSizing.cappedPositionSizePct,
      exposure_cap_pct: pbSizing.exposureCapPct,
      is_exposure_capped: pbSizing.isExposureCapped,
      effective_risk_pct: pbSizing.effectiveRiskPct,
      invalidation: `Dnevno zatvaranje iznad $${fmt(pbStop)} poništava SHORT tezu i zahteva izlaz iz kratke pozicije.`,
    };

    const bdHigh = rnd(Math.max(0.0001, support * 0.998));
    const bdLow = rnd(Math.max(0.0001, Math.min(bdHigh - atr * 0.35, support - atr * 0.45)));
    const bdStop = rnd(support + atr * 1.15);
    const bdMid = (bdLow + bdHigh) / 2;
    const bdTargetSup = structuralSupports.find((v) => v <= bdLow - atr * 1.1);
    const bdT1 = rnd(Math.max(0.0001, bdTargetSup ?? bdLow - atr * 2.2));
    const bdNextSup = structuralSupports.find((v) => v <= bdT1 - atr * 0.8);
    const bdT2 = rnd(Math.max(0.0001, bdNextSup ?? bdT1 - atr * 1.4));
    const bdSizing = calcStrategyPositionSizing(bdLow, bdHigh, bdStop, branchRiskCapPct);
    breakoutStrategy = {
      name: 'BREAKOUT',
      label: 'Strategija B: Breakdown SHORT (proboj podrške)',
      direction: 'SHORT',
      status: 'CONDITIONAL',
      condition: `Potvrđeno dnevno zatvaranje ispod podrške $${fmt(support)} uz pojačan volumen (RVOL ≥ 1.25x).`,
      entry_low: bdLow,
      entry_high: bdHigh,
      stop_loss: bdStop,
      target_1: bdT1,
      target_2: bdT2,
      risk_reward: calcDirRR('SHORT', bdMid, bdStop, bdT1, false),
      net_risk_reward: calcDirRR('SHORT', bdMid, bdStop, bdT1, true),
      stop_distance_pct: bdSizing.stopDistancePct,
      position_size_pct: bdSizing.positionSizePct,
      risk_based_size_pct: bdSizing.riskBasedSizePct,
      capped_position_size_pct: bdSizing.cappedPositionSizePct,
      exposure_cap_pct: bdSizing.exposureCapPct,
      is_exposure_capped: bdSizing.isExposureCapped,
      effective_risk_pct: bdSizing.effectiveRiskPct,
      invalidation: `Povratak i zatvaranje iznad $${fmt(bdStop)} poništava breakdown SHORT setup i zahteva zatvaranje pozicije.`,
    };
  } else {
    const supCands = [sma20, sma50, sma200, support, ...structuralSupports]
      .filter((v): v is number => typeof v === 'number' && v > 0 && v <= p - atr * 0.35 && v >= p * 0.82);
    const pbAnchor = supCands.length > 0 ? Math.max(...supCands) : Math.max(support < p - atr * 0.35 ? support : p - atr * 0.9, p - atr * 1.15);
    const pbHigh = rnd(Math.min(p - atr * 0.2, pbAnchor + atr * 0.25));
    const pbLow = rnd(Math.max(0.0001, Math.min(pbAnchor - atr * 0.25, pbHigh - atr * 0.45)));
    const pbStop = rnd(Math.max(0.0001, Math.min(support - atr * 0.55, pbLow - atr * 0.9)));
    const pbMid = (pbLow + pbHigh) / 2;
    const pbTargetRes = resTargetCands.find((v) => v >= pbHigh + atr * 0.8);
    const pbT1 = rnd(pbTargetRes ?? Math.max(target1Final, p + atr * 1.8));
    const maxPbSwingT2 = pbHigh + Math.max(atr * 5.0, (pbT1 - pbMid) * 1.8);
    const pbNextRes = resTargetCands.find((v) => v >= pbT1 + atr * 0.7 && v <= maxPbSwingT2);
    const pbT2 = rnd(pbNextRes ?? pbT1 + atr * 1.2);
    const pbSizing = calcStrategyPositionSizing(pbLow, pbHigh, pbStop, branchRiskCapPct);
    pullbackStrategy = {
      name: 'PULLBACK',
      label: 'Strategija A: Pullback LONG (ulaz na podršci)',
      direction: 'LONG',
      status: p >= pbLow && p <= pbHigh && !entryCaution ? 'ACTIVE' : 'CONDITIONAL',
      condition: `Povratak cene u zonu podrške $${fmt(pbLow)}–$${fmt(pbHigh)} uz potvrdu odbrane iznad $${fmt(Math.min(support, pbLow))}.`,
      entry_low: pbLow,
      entry_high: pbHigh,
      stop_loss: pbStop,
      target_1: pbT1,
      target_2: pbT2,
      risk_reward: calcDirRR('LONG', pbMid, pbStop, pbT1, false),
      net_risk_reward: calcDirRR('LONG', pbMid, pbStop, pbT1, true),
      stop_distance_pct: pbSizing.stopDistancePct,
      position_size_pct: pbSizing.positionSizePct,
      risk_based_size_pct: pbSizing.riskBasedSizePct,
      capped_position_size_pct: pbSizing.cappedPositionSizePct,
      exposure_cap_pct: pbSizing.exposureCapPct,
      is_exposure_capped: pbSizing.isExposureCapped,
      effective_risk_pct: pbSizing.effectiveRiskPct,
      invalidation: `Dnevno zatvaranje ispod $${fmt(pbStop)} poništava LONG pullback scenario i aktivira izlaz iz pozicije.`,
    };

    const boLow = rnd(Math.max(resistance * 1.002, pbHigh + atr * 0.2));
    const boHigh = rnd(Math.max(boLow + atr * 0.35, resistance + atr * 0.45));
    const boStop = rnd(Math.max(0.0001, Math.min(resistance - atr * 0.8, boLow - atr * 1.1)));
    const boMid = (boLow + boHigh) / 2;
    const baseBoTargetRes = structuralResistances.find((v) => v >= boHigh + atr * 0.75);
    const overheadSma50 =
      sma50 !== null && sma50 >= boHigh + atr * 0.35 && (baseBoTargetRes === undefined || sma50 < baseBoTargetRes)
        ? sma50
        : undefined;
    const boTargetRes = overheadSma50 ?? baseBoTargetRes;
    const boT1 = rnd(boTargetRes ?? Math.max(target1Final, boHigh + Math.max(atr * 2.0, (resistance - support) * 0.75)));
    const maxBoSwingT2 = boHigh + Math.max(atr * 5.0, (boT1 - boMid) * 1.8);
    const boNextRes = structuralResistances.find((v) => v >= boT1 + atr * 0.8 && v <= maxBoSwingT2);
    const boT2 = rnd(boNextRes ?? boT1 + Math.max(atr * 1.4, (boT1 - boMid) * 0.65));
    const boSizing = calcStrategyPositionSizing(boLow, boHigh, boStop, branchRiskCapPct);
    breakoutStrategy = {
      name: 'BREAKOUT',
      label: 'Strategija B: Breakout LONG (potvrđen proboj otpora)',
      direction: 'LONG',
      status: breakoutConfirmed ? 'ACTIVE' : 'CONDITIONAL',
      condition: `Potvrđeno dnevno zatvaranje iznad otpora $${fmt(resistance)} uz natprosečan volumen (RVOL ≥ 1.25x).`,
      entry_low: boLow,
      entry_high: boHigh,
      stop_loss: boStop,
      target_1: boT1,
      target_2: boT2,
      risk_reward: calcDirRR('LONG', boMid, boStop, boT1, false),
      net_risk_reward: calcDirRR('LONG', boMid, boStop, boT1, true),
      stop_distance_pct: boSizing.stopDistancePct,
      position_size_pct: boSizing.positionSizePct,
      risk_based_size_pct: boSizing.riskBasedSizePct,
      capped_position_size_pct: boSizing.cappedPositionSizePct,
      exposure_cap_pct: boSizing.exposureCapPct,
      is_exposure_capped: boSizing.isExposureCapped,
      effective_risk_pct: boSizing.effectiveRiskPct,
      invalidation: `Povratak i zatvaranje ispod $${fmt(boStop)} poništava breakout LONG tezu (lažni proboj) i zahteva izlaz iz pozicije.`,
    };
  }

  const normAssetType = (assetType || '').trim().toLowerCase();
  const swingHorizon =
    normAssetType === 'crypto'
      ? '3–14 kalendarskih dana (24/7)'
      : normAssetType === 'commodity'
        ? '3–14 trgovačkih sesija (proveriti istek ugovora)'
        : '3–14 trgovačkih dana';

  return {
    direction,
    horizon: swingHorizon,
    probability_status: 'NOT_ESTIMATED',
    probability_note: 'Verovatnoća uspeha nije procenjena (model koristi konfluenciju indikatora bez istorijskog backtesta).',
    entry_ref: entryRefFinal,
    entry_low: entryLowFinal,
    entry_high: entryHighFinal,
    stop_loss: stopLossFinal,
    target_1: target1Final,
    target_2: target2Final,
    risk_reward: rr,
    net_risk_reward: netRr,
    rr_entry_low: rrEntryLow,
    rr_entry_high: rrEntryHigh,
    soft_invalidation: softInvalidation,
    structural_blocker: structuralBlocker,
    structural_blocker_label: structuralBlockerLabel,
    structural_rr: structuralRr,
    atr14: Number(atr.toFixed(p < 1 ? 4 : 2)),
    atr_pct: atrPct,
    support_level: support,
    resistance_level: resistance,
    setup_quality: setupQuality,
    entry_caution: entryCaution,
    entry_caution_reason: entryCautionReason,
    dist_to_resistance_atr: marketStructure?.dist_to_resistance_atr ?? distResAtr,
    dist_to_support_atr: marketStructure?.dist_to_support_atr ?? distSupAtr,
    breakout_confirmed: breakoutConfirmed,
    pullback_strategy: pullbackStrategy,
    breakout_strategy: breakoutStrategy,
  };
}

export function reconcileForecastWithSetup(
  forecastRaw: { expected?: unknown; bull?: unknown; bear?: unknown; confidence?: unknown } | undefined,
  price: number,
  setup: SwingTradeSetup,
  stance: string
): { expected: number; bull: number; bear: number; confidence: number } {
  const p = price > 0 ? price : 1;
  const dec = p < 1 ? 4 : 2;
  const rnd = (v: number) => Number(v.toFixed(dec));
  const atr = setup.atr14 > 0 ? setup.atr14 : p * 0.025;

  const isBear = stance.toUpperCase().includes('BEAR') || setup.direction === 'SHORT';
  const isBull = stance.toUpperCase().includes('BULL') || setup.direction === 'LONG';

  const defaultExpected = isBear
    ? Math.max(p * 0.65, setup.target_1)
    : isBull
      ? setup.target_1
      : rnd(p + atr * 0.6);
  const defaultBull = isBear ? rnd(Math.max(p * 1.02, setup.stop_loss)) : setup.target_2;
  const defaultBear = isBear ? setup.target_2 : rnd(Math.max(p * 0.65, setup.stop_loss));

  const rawExp = Number(forecastRaw?.expected || 0);
  const rawBull = Number(forecastRaw?.bull || 0);
  const rawBear = Number(forecastRaw?.bear || 0);
  const rawConf = Number(forecastRaw?.confidence || 65);

  const inBounds = (v: number) => Number.isFinite(v) && v >= p * 0.65 && v <= p * 1.55;

  let expected = inBounds(rawExp) ? rawExp : defaultExpected;
  if (isBull && expected <= p) {
    expected = Number(((setup.target_1 + p * 1.02) / 2).toFixed(dec));
  } else if (isBear && expected >= p) {
    expected = Number(((setup.target_1 + p * 0.98) / 2).toFixed(dec));
  } else if (inBounds(rawExp)) {
    expected = Number((rawExp * 0.45 + defaultExpected * 0.55).toFixed(dec));
  }

  let bull = inBounds(rawBull) && rawBull > expected ? rawBull : Math.max(defaultBull, expected * 1.03);
  let bear = inBounds(rawBear) && rawBear < expected ? rawBear : Math.min(defaultBear, expected * 0.96);
  if (bull <= expected) bull = expected * 1.04;
  if (bear >= expected) bear = Math.max(0.0001, expected * 0.95);

  return {
    expected: rnd(expected),
    bull: rnd(bull),
    bear: rnd(bear),
    confidence: Math.min(88, Math.max(48, Math.round(Number.isFinite(rawConf) ? rawConf : 65))),
  };
}

export function buildSignalExplanation(params: {
  assetName: string;
  ticker: string;
  price: number;
  trendRegime: TrendRegime;
  marketOutlook?: MarketOutlook;
  tradeAction?: TradeAction;
  setupStatus?: SetupStatus;
  tradeSetup?: SwingTradeSetup | null;
  marketStructure?: MarketStructureInfo | null;
  indicators?: Record<string, number | null>;
  rvol?: number | null;
  earningsAlert?: boolean;
  dataQuality?: DataQualityInfo | null;
  isStablecoin?: boolean;
  isTokenizedRwa?: boolean;
  stablecoinMetrics?: StablecoinMetrics | null;
}): SignalExplanation {
  const {
    assetName,
    ticker,
    price,
    trendRegime,
    marketOutlook = 'NEUTRAL',
    tradeAction = 'HOLD',
    setupStatus = 'CONDITIONAL',
    tradeSetup,
    marketStructure,
    indicators = {},
    rvol = null,
    earningsAlert = false,
    dataQuality,
    isStablecoin = false,
    isTokenizedRwa = false,
    stablecoinMetrics,
  } = params;

  const fmtUsd = (v?: number | null) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return 'N/A';
    const d = v < 1 ? 4 : 2;
    return `$${v.toFixed(d)}`;
  };

  if (isStablecoin || trendRegime === 'STABLECOIN') {
    const dev = stablecoinMetrics?.peg_deviation_pct ?? 0;
    const pegStatus = stablecoinMetrics?.peg_status || 'PEGGED';
    return {
      why_signal: `${assetName} (${ticker}) je stablecoin vezan za $1.00 (trenutno odstupanje ${dev >= 0 ? '+' : ''}${dev}%, status ${pegStatus}), pa se ne daju smerni BUY/SELL signali.`,
      what_changes: `Jedino trajnije odstupanje cene ispod $0.995 ili iznad $1.005 aktiviralo bi upozorenje za zaštitu kapitala.`,
      main_risk: `Rizik depega (<$0.990), blokade rezervi emitenta ili naglog pada likvidnosti na sekundarnom tržištu.`,
    };
  }

  if (isTokenizedRwa || trendRegime === 'TOKENIZED_RWA') {
    return {
      why_signal: `${assetName} (${ticker}) je tokenizovani RWA / kreditni instrument (${fmtUsd(price)}), pa standardni swing BUY/SELL signali i ATR ciljevi nisu primenljivi.`,
      what_changes: `Fokus je na praćenju sekundarne likvidnosti, prinosu podloge i stabilnosti vrednosti udela.`,
      main_risk: `Rizik kreditne podloge (RWA portfelja), niske likvidnosti na sekundarnom tržištu i regulatornih ograničenja izdavaoca.`,
    };
  }

  if (dataQuality?.status === 'INSUFFICIENT_DATA' || setupStatus === 'INSUFFICIENT_DATA') {
    const missing = dataQuality?.missing_fields?.length
      ? dataQuality.missing_fields.join(', ')
      : 'dovoljno istorijskih svećica';
    return {
      why_signal: `Preporuka je WAIT jer nedostaju pouzdani podaci (${missing}), pa model blokira automatski BUY/SELL ulaz.`,
      what_changes: `Kada feed isporuči kompletan set podataka (${dataQuality?.min_bars_required ?? 250}+ trgovačkih dana), sistem će izračunati pun setup.`,
      main_risk: `Otvaranje pozicije bez proverene 200D istorije i nivoa volatilnosti nosi visok rizik pogrešnog Stop-Loss nivoa.`,
    };
  }

  const rsi = typeof indicators.RSI_14 === 'number' ? indicators.RSI_14 : null;
  const atrPct = typeof indicators.ATR_pct === 'number' ? indicators.ATR_pct : null;
  const rrSpot = tradeSetup?.risk_reward;
  const resLvl = tradeSetup?.resistance_level ?? marketStructure?.nearest_resistance;
  const supLvl = tradeSetup?.support_level ?? marketStructure?.nearest_support;
  const pullback = tradeSetup?.pullback_strategy;
  const breakout = tradeSetup?.breakout_strategy;
  const rvolStr = rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A';
  const rsiStr = rsi !== null ? `${rsi.toFixed(1)}` : 'N/A';

  let whySignal = '';
  let whatChanges = '';
  let mainRisk = '';

  if (tradeAction === 'WAIT') {
    if (tradeSetup?.entry_caution) {
      whySignal = `Stav je ${marketOutlook}, ali akcija je WAIT jer je cena na ${marketStructure?.dist_to_resistance_atr ?? '<0.5'}×ATR od otpora (${fmtUsd(resLvl)}), što sužava prostor za čist rast.`;
    } else if (typeof rrSpot === 'number' && rrSpot < 1.8) {
      whySignal = `Trend je ${trendRegime} (${marketOutlook}), ali sa trenutne cene indikativni R:R iznosi 1:${rrSpot.toFixed(2)}, što je ispod praga za povoljan ulaz.`;
    } else {
      whySignal = `Režim ${trendRegime} uz RSI=${rsiStr} i RVOL=${rvolStr} još ne daje potvrđen setup bez dodatnog okidača na ceni.`;
    }

    if (pullback && breakout) {
      whatChanges = `Povlačenje u zonu ${fmtUsd(pullback.entry_low)}–${fmtUsd(pullback.entry_high)} uz odbranu podrške, ili potvrđen proboj iznad ${fmtUsd(resLvl)} uz RVOL ≥ 1.25x.`;
    } else if (typeof resLvl === 'number' && typeof supLvl === 'number') {
      whatChanges = `Odbitak od podrške ${fmtUsd(supLvl)} ili zatvaranje iznad otpora ${fmtUsd(resLvl)} sa jačim volumenom.`;
    } else {
      whatChanges = `Poboljšanje odnosa rizik/nagrada iznad 1:2.0 i jasan smer zamaha.`;
    }
  } else if (tradeAction === 'BUY') {
    whySignal = `Režim ${trendRegime}, momentum (RSI ${rsiStr}) i R:R (1:${rrSpot?.toFixed(2) ?? 'N/A'}) su usklađeni u korist kupovine sa potvrđenom strukturom.`;
    whatChanges = `Zatvaranje ispod ${fmtUsd(tradeSetup?.soft_invalidation ?? tradeSetup?.stop_loss)} poništilo bi setup i prebacilo akciju u WAIT/HOLD.`;
  } else if (tradeAction === 'SELL' || tradeAction === 'REDUCE') {
    whySignal =
      tradeAction === 'REDUCE'
        ? `Struktura je oslabljena (${trendRegime}), ali RSI=${rsiStr} ili blizina podrške savetuju postepeno smanjenje umesto agresivnog shorta.`
        : `Silazni režim (${trendRegime}) i slab momentum podržavaju defanzivan/SELL stav dok je cena ispod ${fmtUsd(resLvl)}.`;
    whatChanges = `Povratak i stabilizacija iznad ${fmtUsd(tradeSetup?.stop_loss ?? resLvl)} poništili bi negativan scenario.`;
  } else {
    whySignal = `Instrument je u mešovitom režimu (${trendRegime}, RSI=${rsiStr}, RVOL=${rvolStr}) bez jasne prednosti ni za kupce ni za prodavce.`;
    whatChanges = `Jasan proboj iznad otpora ${fmtUsd(resLvl)} za BUY ili pad ispod podrške ${fmtUsd(supLvl)} za defanzivnu reakciju.`;
  }

  if (earningsAlert) {
    mainRisk = `Kvartalni izveštaj (Earnings) u narednim satima može izazvati nagli cenovni gap preko Stop-Loss nivoa (${fmtUsd(tradeSetup?.stop_loss)}).`;
  } else if (tradeAction === 'SELL' && rsi !== null && rsi < 32) {
    mainRisk = `Preprodato stanje (RSI ${rsiStr}) povećava šansu za oštar kratkoročni skok (short squeeze) ka ${fmtUsd(resLvl)}.`;
  } else if (tradeSetup?.entry_caution) {
    mainRisk = `Odbijanje cene od zone otpora ${fmtUsd(resLvl)} i povratak ka podršci ${fmtUsd(supLvl)} ako kupci ne probiju zid.`;
  } else if (typeof tradeSetup?.structural_blocker === 'number') {
    mainRisk = `Strukturna barijera na ${fmtUsd(tradeSetup.structural_blocker)} može usporiti rast pre prvog targeta (${fmtUsd(tradeSetup.target_1)}).`;
  } else if (atrPct !== null && atrPct > 4) {
    mainRisk = `Povišena dnevna volatilnost (ATR ${atrPct.toFixed(1)}%) zahteva užu veličinu pozicije kako šum ne bi aktivirao Stop (${fmtUsd(tradeSetup?.stop_loss)}).`;
  } else {
    mainRisk = `Lažni proboj ili gubitak podrške ${fmtUsd(supLvl)} uz pojačan prodajni volumen (invalidacija ispod ${fmtUsd(tradeSetup?.stop_loss)}).`;
  }

  return {
    why_signal: whySignal,
    what_changes: whatChanges,
    main_risk: mainRisk,
  };
}

export function buildQuantitativeAnalysis(params: {
  assetName: string;
  ticker: string;
  assetType: string;
  assetId?: string;
  price: number;
  change24h: number;
  volume24h?: number;
  isStablecoin?: boolean;
  fullIndicators: Record<string, number | null>;
  trendRegime: TrendRegime;
  rvol: number | null;
  obvTrend: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO';
  newsSentimentData: {
    overall_sentiment: number;
    sentiment_category: string;
    headlines: RssHeadlineItem[];
    earnings_alert?: boolean;
    earnings_headline?: string;
  };
  orderBookZones: OrderBookZones | null;
  futures: BinanceFuturesMetrics | null;
  relativeStrength: RelativeStrengthInfo | null;
  premiumNews: Array<{ source: string; text: string }>;
  macroContext?: MacroContextInfo | null;
  marketStructure?: MarketStructureInfo | null;
  dataQuality?: DataQualityInfo | null;
  secFundamentals?: SecEdgarFundamentals | null;
}): Record<string, unknown> {
  const {
    assetName,
    ticker,
    assetType,
    assetId,
    price,
    change24h,
    volume24h = 0,
    isStablecoin: explicitStablecoin,
    fullIndicators,
    trendRegime,
    rvol,
    obvTrend,
    newsSentimentData,
    orderBookZones,
    futures,
    relativeStrength,
    premiumNews,
    macroContext,
    marketStructure,
    dataQuality,
    secFundamentals,
  } = params;

  const isStable = explicitStablecoin ?? isStablecoinAsset(assetId, ticker, assetName, assetType);
  const isRwa = !isStable && isTokenizedRwaAsset(assetId, ticker, assetName, assetType);
  const assetProfile = resolveAssetClassProfile({
    assetType,
    ticker,
    id: assetId,
    name: assetName,
    isStablecoin: isStable,
  });

  const topHeadline =
    premiumNews[0]?.text ||
    newsSentimentData.headlines?.[0]?.text ||
    `Praćenje tržišnih kretanja za ${assetName} (${ticker}).`;
  const newsCat = (newsSentimentData.sentiment_category || 'NEUTRAL').toUpperCase();
  const newsScore = newsCat === 'POSITIVE' ? 'BULLISH' : newsCat === 'NEGATIVE' ? 'BEARISH' : 'NEUTRAL';

  if (isStable) {
    const stableMetrics = buildStablecoinMetrics(price, volume24h);
    const stableSetup = calcSwingTradeSetup({
      price,
      stance: 'NEUTRAL',
      recommendation: 'HOLD',
      indicators: fullIndicators,
      marketStructure: null,
      slippageRoundTripPct: 0.05,
      isStablecoin: true,
      assetType,
    });
    const stableRisk =
      stableMetrics.peg_status === 'DEPEG_RISK'
        ? 'HIGH'
        : stableMetrics.peg_status === 'MINOR_DEPEG'
          ? 'MEDIUM'
          : 'LOW';
    const stableCatalysts = [
      `Peg status ($1.00): ${stableMetrics.peg_status} (odstupanje ${stableMetrics.peg_deviation_pct >= 0 ? '+' : ''}${stableMetrics.peg_deviation_pct}%).`,
      volume24h > 0
        ? `24h likvidnost: ${formatCompactUsd(volume24h)}.`
        : '24h likvidnost: praćenje dubine order book-a i sekundarnog tržišta.',
      stableMetrics.issuer_risk_note,
    ];
    if (newsSentimentData.headlines?.[0]?.text && !newsSentimentData.headlines[0].text.startsWith('Nema pronađenih')) {
      stableCatalysts.push(`Vesti (${newsSentimentData.headlines[0].age_label || 'sveže'}): ${newsSentimentData.headlines[0].text}`);
    }
    return {
      news_sentiment: {
        score: newsScore,
        headline: topHeadline,
      },
      stance: 'NEUTRAL',
      market_outlook: 'NEUTRAL' as MarketOutlook,
      trade_action: 'HOLD' as TradeAction,
      setup_status: 'CONDITIONAL' as SetupStatus,
      setup_quality: undefined,
      trend_regime: 'STABLECOIN' as TrendRegime,
      is_stablecoin: true,
      is_tokenized_rwa: false,
      asset_class_key: 'STABLECOIN',
      portfolio_action: derivePortfolioActionNote({
        assetClassKey: 'STABLECOIN',
        tradeAction: 'HOLD',
        setupStatus: 'CONDITIONAL',
      }),
      stablecoin_metrics: stableMetrics,
      horizon_label: stableSetup.horizon,
      probability_status: stableSetup.probability_status,
      probability_note: stableSetup.probability_note,
      summary: `${assetName} (${ticker}) je stablecoin vezan za $1.00 (trenutno odstupanje ${stableMetrics.peg_deviation_pct >= 0 ? '+' : ''}${stableMetrics.peg_deviation_pct}%, status ${stableMetrics.peg_status}). Smerni swing BUY/SELL signali su isključeni; fokus je na održavanju pega i likvidnosti.`,
      catalysts: stableCatalysts.slice(0, 5),
      recommendation: 'HOLD',
      risk_level: stableRisk,
      forecast: {
        expected: 1.0,
        bull: 1.003,
        bear: 0.997,
        confidence: 0,
      },
      trade_setup: stableSetup,
      market_structure: null,
      data_quality: dataQuality ?? null,
      signal_explanation: buildSignalExplanation({
        assetName,
        ticker,
        price,
        trendRegime: 'STABLECOIN',
        marketOutlook: 'NEUTRAL',
        tradeAction: 'HOLD',
        setupStatus: 'CONDITIONAL',
        tradeSetup: stableSetup,
        marketStructure: null,
        indicators: fullIndicators,
        rvol,
        earningsAlert: false,
        dataQuality,
        isStablecoin: true,
        stablecoinMetrics: stableMetrics,
      }),
    };
  }

  if (isRwa) {
    const rwaSetup = calcSwingTradeSetup({
      price,
      stance: 'NEUTRAL',
      recommendation: 'HOLD',
      indicators: fullIndicators,
      marketStructure: null,
      slippageRoundTripPct: 0.05,
      isTokenizedRwa: true,
      assetType,
    });
    const rwaCatalysts = [
      `Klasifikacija: Tokenizovani RWA / kreditni instrument (${assetName}) — standardni kripto swing signali su isključeni.`,
      volume24h > 0
        ? `24h sekundarna likvidnost: ${formatCompactUsd(volume24h)}.`
        : '24h likvidnost: praćenje sekundarnog tržišta i mogućnosti otkupa.',
      'Rizik se ocenjuje kroz kvalitet kreditne podloge (HELOC / Treasury) i likvidnost, ne kroz ATR breakout ciljeve.',
    ];
    if (newsSentimentData.headlines?.[0]?.text && !newsSentimentData.headlines[0].text.startsWith('Nema pronađenih')) {
      rwaCatalysts.push(`Vesti (${newsSentimentData.headlines[0].age_label || 'sveže'}): ${newsSentimentData.headlines[0].text}`);
    }
    return {
      news_sentiment: {
        score: newsScore,
        headline: topHeadline,
      },
      stance: 'NEUTRAL',
      market_outlook: 'NEUTRAL' as MarketOutlook,
      trade_action: 'HOLD' as TradeAction,
      setup_status: 'CONDITIONAL' as SetupStatus,
      setup_quality: undefined,
      trend_regime: 'TOKENIZED_RWA' as TrendRegime,
      is_stablecoin: false,
      is_tokenized_rwa: true,
      asset_class_key: 'TOKENIZED_RWA',
      portfolio_action: derivePortfolioActionNote({
        assetClassKey: 'TOKENIZED_RWA',
        tradeAction: 'HOLD',
        setupStatus: 'CONDITIONAL',
      }),
      stablecoin_metrics: null,
      horizon_label: rwaSetup.horizon,
      probability_status: rwaSetup.probability_status,
      probability_note: rwaSetup.probability_note,
      summary: `${assetName} (${ticker}) je tokenizovani RWA / kreditni instrument ($${price.toFixed(4)}). Smerni swing BUY/SELL/SHORT ciljevi su isključeni kako sistem ne bi generisao lažne signale na imovini vezanoj za realni kreditni portfelj.`,
      catalysts: rwaCatalysts.slice(0, 5),
      recommendation: 'HOLD',
      risk_level: 'MEDIUM',
      forecast: {
        expected: Number(price.toFixed(4)),
        bull: Number((price * 1.003).toFixed(4)),
        bear: Number((price * 0.997).toFixed(4)),
        confidence: 0,
      },
      trade_setup: rwaSetup,
      market_structure: null,
      data_quality: dataQuality ?? null,
      signal_explanation: buildSignalExplanation({
        assetName,
        ticker,
        price,
        trendRegime: 'TOKENIZED_RWA',
        marketOutlook: 'NEUTRAL',
        tradeAction: 'HOLD',
        setupStatus: 'CONDITIONAL',
        tradeSetup: rwaSetup,
        marketStructure: null,
        indicators: fullIndicators,
        rvol,
        earningsAlert: false,
        dataQuality,
        isTokenizedRwa: true,
      }),
    };
  }

  let score = 0;
  if (change24h > 1.2) score += 1;
  else if (change24h < -1.2) score -= 1;

  const rsi = fullIndicators.RSI_14;
  const strongUp = trendRegime === 'STRONG_UPTREND';
  const strongDown = trendRegime === 'STRONG_DOWNTREND';
  const anyBullRegime = isBullishRegime(trendRegime);
  const anyBearRegime = isBearishRegime(trendRegime);

  // Proposal Rule 2B: Overbought RSI/Stoch in a strong uptrend does NOT auto-trigger bearish penalty
  if (typeof rsi === 'number') {
    if (rsi < 35 && !strongDown) score += 0.75;
    else if (rsi > 72 && !anyBullRegime) score -= 0.75;
    else if (anyBullRegime && rsi >= 50 && rsi <= 72) score += 0.35;
    else if (anyBearRegime && rsi >= 28 && rsi <= 48) score -= 0.35;
  }

  const sma20 = fullIndicators.SMA_20;
  if (typeof sma20 === 'number' && price > 0) {
    if (price > sma20) score += 1;
    else if (price < sma20) score -= 1;
  }

  if (trendRegime === 'STRONG_UPTREND') score += 2.0;
  else if (trendRegime === 'UPTREND') score += 1.5;
  else if (trendRegime === 'STRONG_DOWNTREND') score -= 2.0;
  else if (trendRegime === 'DOWNTREND') score -= 1.5;

  const adx = fullIndicators.ADX_14;
  const plusDi = fullIndicators.Plus_DI_14;
  const minusDi = fullIndicators.Minus_DI_14;
  if (typeof adx === 'number' && adx >= 25 && typeof plusDi === 'number' && typeof minusDi === 'number') {
    if (plusDi > minusDi + 4) score += 0.4;
    else if (minusDi > plusDi + 4) score -= 0.4;
  }

  const macdHist = fullIndicators.MACD_histogram;
  const macd = fullIndicators.MACD;
  const macdDirCode = fullIndicators.MACD_hist_dir_code;
  const rsi5dChange = fullIndicators.RSI_5d_change;
  if (typeof macdHist === 'number') {
    if (macdHist > 0) {
      score += macdDirCode === -1 ? 0.25 : 0.75;
    } else if (macdHist < 0) {
      score -= macdDirCode === 1 ? 0.25 : 0.75;
    }
  } else if (typeof macd === 'number') {
    if (macd > 0) score += 0.75;
    else if (macd < 0) score -= 0.75;
  }

  if (typeof rsi5dChange === 'number') {
    if (rsi5dChange >= 5 && change24h > 0) score += 0.45;
    else if (rsi5dChange <= -5 && change24h < 0) score -= 0.45;
  }

  if (rvol !== null && rvol >= 1.25) {
    if (change24h >= 0 || obvTrend === 'AKUMULACIJA') score += 0.75;
    else score -= 0.75;
  }
  if (obvTrend === 'AKUMULACIJA') score += 0.5;
  else if (obvTrend === 'DISTRIBUCIJA') score -= 0.5;

  if (relativeStrength) {
    if (relativeStrength.status === 'OUTPERFORM') score += 0.5;
    else if (relativeStrength.status === 'UNDERPERFORM') score -= 0.5;
  }

  if (orderBookZones) {
    if (orderBookZones.imbalance_2pct >= 12) score += 0.5;
    else if (orderBookZones.imbalance_2pct <= -12) score -= 0.5;
  }

  if (futures) {
    if (futures.bias === 'LONG_CROWDED' && typeof rsi === 'number' && rsi > 68 && !strongUp) score -= 0.4;
    if (futures.bias === 'SHORT_CROWDED' && typeof rsi === 'number' && rsi < 38) score += 0.5;
  }

  if (macroContext && (assetType === 'commodity' || assetType === 'index')) {
    if (macroContext.dxy && macroContext.dxy.change_20d_pct >= 1.5) score -= 0.25;
    else if (macroContext.dxy && macroContext.dxy.change_20d_pct <= -1.5) score += 0.25;
    if (macroContext.us10y && macroContext.us10y.change_20d_pct >= 4.0) score -= 0.25;
    else if (macroContext.us10y && macroContext.us10y.change_20d_pct <= -4.0) score += 0.25;
  }

  if (newsCat === 'POSITIVE') score += 1;
  else if (newsCat === 'NEGATIVE') score -= 1;

  const sma200 = fullIndicators.SMA_200;
  const aboveSma200 = typeof sma200 === 'number' && sma200 > 0 && price > sma200;
  const momentumRising =
    (typeof rsi5dChange === 'number' && rsi5dChange >= 3) &&
    (macdDirCode === 1 || change24h >= 1.5);

  let marketOutlook: MarketOutlook =
    score >= 1.25 ? 'BULLISH' : score <= -1.25 ? 'BEARISH' : 'NEUTRAL';

  // Rule: Do not classify as BEARISH in TRANSITION when above SMA_200 and short-term momentum is rising
  if (trendRegime === 'TRANSITION' && aboveSma200 && momentumRising && marketOutlook === 'BEARISH') {
    marketOutlook = 'NEUTRAL';
  }
  // Rule: In RANGE (ADX < 18), avoid premature BEARISH bias unless breaking below SMA_200 on negative impulse
  if (
    trendRegime === 'RANGE' &&
    typeof adx === 'number' &&
    adx < 18 &&
    marketOutlook === 'BEARISH' &&
    !(typeof sma200 === 'number' && sma200 > 0 && price < sma200 && change24h < -1.5 && newsCat === 'NEGATIVE')
  ) {
    marketOutlook = 'NEUTRAL';
  }

  const stance = marketOutlook;
  const baseRec =
    marketOutlook === 'NEUTRAL'
      ? 'HOLD'
      : score >= 2.25
        ? 'BUY'
        : score <= -2.25
          ? 'SELL'
          : 'HOLD';

  const tradeSetup = calcSwingTradeSetup({
    price,
    stance,
    recommendation: baseRec,
    indicators: fullIndicators,
    marketStructure,
    slippageRoundTripPct: assetType === 'crypto' ? 0.2 : 0.15,
    isStablecoin: false,
    assetType,
  });

  const bestRr =
    tradeSetup.direction === 'SHORT'
      ? Math.max(tradeSetup.risk_reward, tradeSetup.rr_entry_high ?? tradeSetup.risk_reward)
      : Math.max(tradeSetup.risk_reward, tradeSetup.rr_entry_low ?? tradeSetup.risk_reward);

  // Separate outlook from execution action & setup status (never emit BUY/SELL + CONDITIONAL contradiction)
  let tradeAction: TradeAction = 'HOLD';
  let recommendation: 'BUY' | 'SELL' | 'HOLD' = baseRec;
  let setupStatus: SetupStatus = 'CONDITIONAL';

  if (dataQuality?.status === 'INSUFFICIENT_DATA') {
    tradeAction = 'WAIT';
    recommendation = 'HOLD';
    setupStatus = 'INSUFFICIENT_DATA';
  } else if (baseRec === 'BUY') {
    if (
      tradeSetup.entry_caution ||
      bestRr < 1.5 ||
      (typeof tradeSetup.structural_rr === 'number' && tradeSetup.structural_rr < 1.5)
    ) {
      tradeAction = 'WAIT';
      recommendation = 'HOLD';
      setupStatus = 'CONDITIONAL';
    } else {
      tradeAction = 'BUY';
      recommendation = 'BUY';
      setupStatus = 'CONFIRMED';
    }
  } else if (baseRec === 'SELL') {
    const effectiveBearRr =
      typeof tradeSetup.structural_rr === 'number'
        ? Math.min(bestRr, tradeSetup.structural_rr)
        : bestRr;
    if (
      trendRegime === 'RANGE' ||
      trendRegime === 'TRANSITION' ||
      tradeSetup.entry_caution ||
      (typeof rsi === 'number' && rsi < 30) ||
      effectiveBearRr < 1.5
    ) {
      tradeAction = trendRegime === 'STRONG_DOWNTREND' || trendRegime === 'DOWNTREND' ? 'REDUCE' : 'HOLD';
      recommendation = 'HOLD';
      setupStatus = 'CONDITIONAL';
    } else {
      tradeAction = 'SELL';
      recommendation = 'SELL';
      setupStatus = 'CONFIRMED';
    }
  } else if (marketOutlook === 'BULLISH') {
    tradeAction = 'WAIT';
    recommendation = 'HOLD';
    setupStatus = 'CONDITIONAL';
  } else {
    tradeAction = 'HOLD';
    recommendation = 'HOLD';
    setupStatus = 'CONDITIONAL';
  }

  const atrPct = typeof fullIndicators.ATR_pct === 'number' ? fullIndicators.ATR_pct : Math.abs(change24h);
  const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' =
    atrPct > 5 || Math.abs(change24h) > 5 || Boolean(newsSentimentData.earnings_alert)
      ? 'HIGH'
      : atrPct > 2.2
        ? 'MEDIUM'
        : 'LOW';
  const suggestedRiskCap = atrPct >= 5 || riskLevel === 'HIGH' ? 0.5 : 1.0;
  const marketTrendRisk =
    anyBearRegime && obvTrend === 'DISTRIBUCIJA'
      ? `Povišen (${trendRegime} · OBV ${obvTrend})`
      : anyBearRegime
        ? `Povišen (${trendRegime})`
        : trendRegime === 'TRANSITION' || trendRegime === 'RANGE'
          ? `Umeren (${trendRegime})`
          : `Kontrolisan (${trendRegime})`;
  const riskBreakdown: RiskBreakdownInfo = {
    overall_level: riskLevel,
    market_trend_risk: marketTrendRisk,
    volatility_risk: `${riskLevel} (ATR ${atrPct.toFixed(2)}%)`,
    position_risk: `Ograničen (maks. ${suggestedRiskCap}% na SL · limit 25% portfolija)`,
  };

  const catalysts: string[] = [];
  catalysts.push(
    `Trend režim (200D): ${trendRegime}${typeof adx === 'number' ? ` · ADX(14)=${adx.toFixed(1)}` : ''}${typeof fullIndicators.SMA_50 === 'number' ? ` · SMA(50)=$${fullIndicators.SMA_50.toFixed(2)}` : ''}${typeof fullIndicators.SMA_200 === 'number' ? ` · SMA(200)=$${fullIndicators.SMA_200.toFixed(2)}` : ''}.`
  );
  if (marketStructure) {
    catalysts.push(
      `Struktura: Podrška $${marketStructure.nearest_support} (-${marketStructure.dist_to_support_pct}% / ${marketStructure.dist_to_support_atr}×ATR) · Otpor $${marketStructure.nearest_resistance} (+${marketStructure.dist_to_resistance_pct}% / ${marketStructure.dist_to_resistance_atr}×ATR)${marketStructure.entry_caution ? ' [OPREZ: blizina zida]' : ''}.`
    );
  }
  if (rvol !== null || obvTrend !== 'NEUTRALNO') {
    catalysts.push(
      `Volumen & Tok: RVOL=${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'} (20D prosek) · OBV (10D ±12%): ${obvTrend}.`
    );
  }
  if (relativeStrength) {
    catalysts.push(
      `Relativna snaga: ${ticker} ${relativeStrength.asset_return_30d >= 0 ? '+' : ''}${relativeStrength.asset_return_30d}% vs ${relativeStrength.benchmark} ${relativeStrength.benchmark_return_30d >= 0 ? '+' : ''}${relativeStrength.benchmark_return_30d}% (30D)${typeof relativeStrength.beta_1y === 'number' ? ` · Beta ${relativeStrength.beta_1y}` : ''}.`
    );
  }
  if (secFundamentals && (secFundamentals.revenue || secFundamentals.latest_form)) {
    const revDisplay = secFundamentals.ttm_revenue ?? secFundamentals.revenue;
    const fcfDisplay = secFundamentals.ttm_free_cash_flow ?? secFundamentals.free_cash_flow;
    catalysts.push(
      `SEC EDGAR (${secFundamentals.valuation_period_label || secFundamentals.latest_form || 'filing'}): Prihod ${revDisplay ? formatCompactUsd(revDisplay) : 'N/A'}${typeof secFundamentals.operating_margin_pct === 'number' ? ` · Op. marža ${secFundamentals.operating_margin_pct}%` : ''}${fcfDisplay ? ` · FCF ${formatCompactUsd(fcfDisplay)}` : ''}.`
    );
  }
  if (assetType === 'crypto' && orderBookZones) {
    catalysts.push(orderBookZones.summary);
  }
  if (assetType === 'crypto' && futures) {
    catalysts.push(
      `Binance Futures: Funding Rate ${futures.funding_rate_pct >= 0 ? '+' : ''}${futures.funding_rate_pct.toFixed(4)}% · Open Interest ${formatCompactUsd(futures.open_interest_usd)} (${futures.bias}).`
    );
  }
  if ((assetType === 'commodity' || assetType === 'index' || assetType === 'stock') && macroContext) {
    catalysts.push(`Makro kontekst (živo): ${macroContext.summary}`);
  }
  if (newsSentimentData.earnings_alert) {
    catalysts.push(
      `Upozorenje na izveštaj (Earnings prozor <72h): ${newsSentimentData.earnings_headline || 'Povišen rizik objave kvartalnih rezultata.'}`
    );
  } else if (
    newsSentimentData.headlines?.[0]?.text &&
    !newsSentimentData.headlines[0].text.startsWith('Nema pronađenih')
  ) {
    const h0 = newsSentimentData.headlines[0];
    catalysts.push(`Vesti (${h0.age_label || 'sveže'}): ${h0.text}`);
  }

  if (assetProfile.key === 'COMMODITY_FUTURES' && assetProfile.futuresContract) {
    const fc = assetProfile.futuresContract;
    const fRisk = evaluateFuturesContractRisk({
      contract: fc,
      currentPrice: price,
      stopLoss: tradeSetup.stop_loss,
    });
    catalysts.push(
      `Ugovor (${fc.series_label}): 1 ugovor = ${fc.contract_size.toLocaleString('en-US')} ${fc.contract_unit} | SL rizik ~$${Math.round(fRisk.risk_per_contract_usd).toLocaleString('en-US')}${fRisk.exceeds_risk_budget ? ' (premašuje 1% budžet na $10K)' : ''}.`
    );
  }
  if (assetProfile.key === 'ETF' && assetProfile.etfProfile) {
    catalysts.push(
      `ETF Profil (${assetProfile.etfProfile.fund_category_label}): Benchmark ${assetProfile.etfProfile.benchmark}.`
    );
  }
  if (assetProfile.key === 'INDEX') {
    catalysts.push(
      `Indeks (nije direktno trgovljiv): za izvršenje koristiti proxy (${assetProfile.indexProxyHint}).`
    );
  }

  const forecast = reconcileForecastWithSetup(undefined, price, tradeSetup, stance);
  forecast.confidence = Math.min(85, Math.max(45, Math.round(50 + Math.abs(score) * 6)));

  const portfolioAction = derivePortfolioActionNote({
    assetClassKey: assetProfile.key,
    tradeAction,
    setupStatus,
    indexProxyHint: assetProfile.indexProxyHint,
  });

  const actionNote =
    assetProfile.key === 'INDEX'
      ? `Market Bias je ${marketOutlook} (teorijski scenario ${tradeSetup.direction}, akcija ${tradeAction} — izvršenje preko proxy ETF/fjučersa).`
      : tradeAction === 'WAIT' && marketOutlook === 'BULLISH'
        ? `Stav je BULLISH, ali akcija je WAIT (${tradeSetup.entry_caution ? 'otpor < 0.5×ATR' : 'indikativni R:R sa trenutne cene ispod 1:2.0'}).`
        : tradeAction === 'REDUCE'
          ? `Akcija modela: REDUCE (${setupStatus}) — važi za postojeće pozicije; bez otvorene pozicije nema novog ulaza.`
          : `Akcija modela: ${tradeAction} (${setupStatus}).`;

  return {
    news_sentiment: {
      score: newsScore,
      headline: topHeadline,
    },
    stance,
    market_outlook: marketOutlook,
    trade_action: tradeAction,
    setup_status: setupStatus,
    setup_quality: tradeSetup.setup_quality,
    is_stablecoin: false,
    is_tokenized_rwa: false,
    is_etf: assetProfile.key === 'ETF',
    asset_class_key: assetProfile.key,
    etf_profile: assetProfile.etfProfile,
    futures_contract: assetProfile.futuresContract,
    index_proxy_hint: assetProfile.indexProxyHint,
    portfolio_action: portfolioAction,
    stablecoin_metrics: null,
    horizon_label: tradeSetup.horizon,
    probability_status: tradeSetup.probability_status,
    probability_note: tradeSetup.probability_note,
    summary: `Swing sinteza (200D + struktura + likvidnost) za ${assetName} (${ticker}): režim ${trendRegime}, RSI(14)=${rsi ?? 'N/A'}, RVOL=${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'}. ${actionNote} Target 1: $${tradeSetup.target_1}, Stop-Loss: $${tradeSetup.stop_loss}.`,
    catalysts: catalysts.slice(0, 5),
    recommendation,
    risk_level: riskLevel,
    risk_breakdown: riskBreakdown,
    forecast,
    trade_setup: tradeSetup,
    market_structure: marketStructure ?? null,
    data_quality: dataQuality ?? null,
    signal_explanation: buildSignalExplanation({
      assetName,
      ticker,
      price,
      trendRegime,
      marketOutlook,
      tradeAction,
      setupStatus,
      tradeSetup,
      marketStructure,
      indicators: fullIndicators,
      rvol,
      earningsAlert: Boolean(newsSentimentData.earnings_alert),
      dataQuality,
      isStablecoin: false,
    }),
  };
}
