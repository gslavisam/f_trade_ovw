import type { PriceHistoryPoint } from '../store.ts';
import {
  formatCompactUsd,
  type BinanceFuturesMetrics,
  type MacroContextInfo,
  type OrderBookZones,
  type RelativeStrengthInfo,
  type RssHeadlineItem,
  type SwingTradeSetup,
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

export function computeFullIndicators(history: PriceHistoryPoint[]): Record<string, number | null> {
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

  const sma50 = n >= 50 ? closes.slice(-50).reduce((a, b) => a + b, 0) / 50 : null;
  const sma200Len = Math.min(200, n);
  const sma200 = n >= 160 ? closes.slice(-sma200Len).reduce((a, b) => a + b, 0) / sma200Len : null;

  const ema20Arr = emaSeries(closes, n20);
  const ema12Arr = emaSeries(closes, 12);
  const ema26Arr = emaSeries(closes, 26);
  const macdArr = ema12Arr.map((v, i) => v - ema26Arr[i]);
  const sigArr = emaSeries(macdArr, 9);

  const basic = calcIndicators(closes);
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
  const lastPrice = closes[n - 1] || 1;
  const atrPct = (atr14 / lastPrice) * 100;

  const swingHigh20 = Math.max(...highs.slice(-n20));
  const swingLow20 = Math.min(...lows.slice(-n20));
  const high52W = Math.max(...highs);
  const low52W = Math.min(...lows);

  let rvol: number | null = null;
  const volSlice20 = volumes.slice(-21, -1).filter((v) => v > 0);
  const latestVol = volumes[n - 1] > 0 ? volumes[n - 1] : n >= 2 ? volumes[n - 2] : 0;
  if (volSlice20.length >= 10 && latestVol > 0) {
    const avgVol20 = volSlice20.reduce((a, b) => a + b, 0) / volSlice20.length;
    if (avgVol20 > 0) rvol = Number((latestVol / avgVol20).toFixed(2));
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
    EMA_20: round4(ema20Arr[n - 1]),
    RSI_14: basic.rsi14 ?? 50.0,
    MACD: round4(macdArr[n - 1]),
    MACD_signal: round4(sigArr[n - 1]),
    MACD_histogram: round4(macdArr[n - 1] - sigArr[n - 1]),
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
    OBV_trend_pct: obvTrendPct,
  };
}

export function deriveMarketRegimeContext(
  price: number,
  indicators: Record<string, number | null>
): {
  trend_regime: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
  rvol: number | null;
  obv_trend: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO';
  obv_trend_pct: number | null;
} {
  const sma50 = indicators.SMA_50;
  const sma200 = indicators.SMA_200;
  const sma20 = indicators.SMA_20;

  let trend_regime: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS' = 'SIDEWAYS';
  if (typeof sma50 === 'number' && price > 0) {
    if (price > sma50 && (typeof sma200 !== 'number' || sma50 >= sma200 * 0.99)) {
      trend_regime = 'UPTREND';
    } else if (price < sma50 && (typeof sma200 !== 'number' || sma50 <= sma200 * 1.01)) {
      trend_regime = 'DOWNTREND';
    }
  } else if (typeof sma20 === 'number' && price > 0) {
    if (price > sma20 * 1.015) trend_regime = 'UPTREND';
    else if (price < sma20 * 0.985) trend_regime = 'DOWNTREND';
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
    rvol: typeof indicators.RVOL === 'number' ? indicators.RVOL : null,
    obv_trend,
    obv_trend_pct: obvPct,
  };
}

export function calcSwingTradeSetup(params: {
  price: number;
  stance?: string;
  recommendation?: string;
  indicators: Record<string, number | null>;
}): SwingTradeSetup {
  const { price, stance = 'NEUTRAL', recommendation = 'HOLD', indicators } = params;
  const p = price > 0 ? price : 1;
  const decimals = p < 1 ? 4 : 2;
  const rnd = (v: number) => Number(v.toFixed(decimals));

  const rawAtr = typeof indicators.ATR_14 === 'number' && indicators.ATR_14 > 0
    ? indicators.ATR_14
    : p * 0.025;
  const atr = Math.max(p * 0.008, Math.min(p * 0.12, rawAtr));
  const atrPct = Number(((atr / p) * 100).toFixed(2));

  const swingLow = typeof indicators.Swing_Low_20 === 'number' ? indicators.Swing_Low_20 : p * 0.94;
  const swingHigh = typeof indicators.Swing_High_20 === 'number' ? indicators.Swing_High_20 : p * 1.06;
  const bbLow = typeof indicators.BB_lower === 'number' ? indicators.BB_lower : swingLow;
  const bbUp = typeof indicators.BB_upper === 'number' ? indicators.BB_upper : swingHigh;
  const sma20 = typeof indicators.SMA_20 === 'number' && indicators.SMA_20 > 0 ? indicators.SMA_20 : null;
  const sma50 = typeof indicators.SMA_50 === 'number' && indicators.SMA_50 > 0 ? indicators.SMA_50 : null;

  const support = rnd(Math.max(p * 0.7, Math.min(p * 0.99, (swingLow + bbLow) / 2)));
  const resistance = rnd(Math.min(p * 1.35, Math.max(p * 1.01, (swingHigh + bbUp) / 2)));

  const recUpper = recommendation.toUpperCase();
  const stanceUpper = stance.toUpperCase();
  const direction: 'LONG' | 'SHORT' | 'NEUTRAL' =
    recUpper.includes('SELL') || stanceUpper.includes('BEAR')
      ? 'SHORT'
      : recUpper.includes('BUY') || stanceUpper.includes('BULL')
        ? 'LONG'
        : 'NEUTRAL';

  let entryLow = p - atr * 0.35;
  let entryHigh = p + atr * 0.15;
  let stopLoss = p - atr * 1.5;
  let target1 = p + atr * 2.4;
  let target2 = p + atr * 3.8;
  let softInvalidation: number | undefined;

  if (direction === 'SHORT') {
    entryLow = p - atr * 0.15;
    entryHigh = p + atr * 0.35;
    stopLoss = p + atr * 1.5;
    target1 = Math.max(p * 0.65, p - atr * 2.4);
    target2 = Math.max(p * 0.5, p - atr * 3.8);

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

  const calcRR = (entryPx: number): number => {
    const risk =
      direction === 'SHORT'
        ? Math.max(1e-6, stopLossFinal - entryPx)
        : Math.max(1e-6, entryPx - stopLossFinal);
    const reward =
      direction === 'SHORT'
        ? Math.max(0, entryPx - target1Final)
        : Math.max(0, target1Final - entryPx);
    return Number((reward / risk).toFixed(2));
  };

  const rr = calcRR(entryRefFinal);
  const rrEntryLow = calcRR(entryLowFinal);
  const rrEntryHigh = calcRR(entryHighFinal);

  const high52 = typeof indicators.High_52W === 'number' && indicators.High_52W > 0 ? indicators.High_52W : null;
  const low52 = typeof indicators.Low_52W === 'number' && indicators.Low_52W > 0 ? indicators.Low_52W : null;

  let structuralBlocker: number | undefined;
  let structuralBlockerLabel: string | undefined;
  let structuralRr: number | undefined;

  if (direction === 'SHORT' && low52 !== null && low52 < entryRefFinal * 0.995 && low52 > target1Final * 1.005) {
    structuralBlocker = rnd(low52);
    structuralBlockerLabel = '52W dno';
    const risk = Math.max(1e-6, stopLossFinal - entryRefFinal);
    structuralRr = Number((Math.max(0, entryRefFinal - structuralBlocker) / risk).toFixed(2));
  } else if (direction !== 'SHORT' && high52 !== null && high52 > entryRefFinal * 1.005 && high52 < target1Final * 0.995) {
    structuralBlocker = rnd(high52);
    structuralBlockerLabel = '52W maksimum';
    const risk = Math.max(1e-6, entryRefFinal - stopLossFinal);
    structuralRr = Number((Math.max(0, structuralBlocker - entryRefFinal) / risk).toFixed(2));
  }

  return {
    direction,
    horizon: '3–14 dana',
    entry_ref: entryRefFinal,
    entry_low: entryLowFinal,
    entry_high: entryHighFinal,
    stop_loss: stopLossFinal,
    target_1: target1Final,
    target_2: target2Final,
    risk_reward: rr,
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

export function buildQuantitativeAnalysis(params: {
  assetName: string;
  ticker: string;
  assetType: string;
  price: number;
  change24h: number;
  fullIndicators: Record<string, number | null>;
  trendRegime: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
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
}): Record<string, unknown> {
  const {
    assetName,
    ticker,
    assetType,
    price,
    change24h,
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
  } = params;

  let score = 0;
  if (change24h > 1.2) score += 1;
  else if (change24h < -1.2) score -= 1;

  const rsi = fullIndicators.RSI_14;
  if (typeof rsi === 'number') {
    if (rsi < 35) score += 1;
    else if (rsi > 72) score -= 1;
  }

  const sma20 = fullIndicators.SMA_20;
  if (typeof sma20 === 'number' && price > 0) {
    if (price > sma20) score += 1;
    else if (price < sma20) score -= 1;
  }

  if (trendRegime === 'UPTREND') score += 1.5;
  else if (trendRegime === 'DOWNTREND') score -= 1.5;

  const macdHist = fullIndicators.MACD_histogram;
  const macd = fullIndicators.MACD;
  if (typeof macdHist === 'number') {
    if (macdHist > 0) score += 0.75;
    else if (macdHist < 0) score -= 0.75;
  } else if (typeof macd === 'number') {
    if (macd > 0) score += 0.75;
    else if (macd < 0) score -= 0.75;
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
    if (futures.bias === 'LONG_CROWDED' && typeof rsi === 'number' && rsi > 65) score -= 0.5;
    if (futures.bias === 'SHORT_CROWDED' && typeof rsi === 'number' && rsi < 40) score += 0.5;
  }

  if (macroContext && (assetType === 'commodity' || assetType === 'index')) {
    if (macroContext.dxy && macroContext.dxy.change_20d_pct >= 1.5) score -= 0.25;
    else if (macroContext.dxy && macroContext.dxy.change_20d_pct <= -1.5) score += 0.25;
    if (macroContext.us10y && macroContext.us10y.change_20d_pct >= 4.0) score -= 0.25;
    else if (macroContext.us10y && macroContext.us10y.change_20d_pct <= -4.0) score += 0.25;
  }

  const newsCat = (newsSentimentData.sentiment_category || 'NEUTRAL').toUpperCase();
  if (newsCat === 'POSITIVE') score += 1;
  else if (newsCat === 'NEGATIVE') score -= 1;

  const stance = score >= 1.25 ? 'BULLISH' : score <= -1.25 ? 'BEARISH' : 'NEUTRAL';
  const recommendation = score >= 2.25 ? 'BUY' : score <= -2.25 ? 'SELL' : 'HOLD';
  const newsScore = newsCat === 'POSITIVE' ? 'BULLISH' : newsCat === 'NEGATIVE' ? 'BEARISH' : 'NEUTRAL';

  const atrPct = typeof fullIndicators.ATR_pct === 'number' ? fullIndicators.ATR_pct : Math.abs(change24h);
  const riskLevel =
    atrPct > 5 || Math.abs(change24h) > 5 || Boolean(newsSentimentData.earnings_alert)
      ? 'HIGH'
      : atrPct > 2.2
        ? 'MEDIUM'
        : 'LOW';

  const topHeadline =
    premiumNews[0]?.text ||
    newsSentimentData.headlines?.[0]?.text ||
    `Praćenje tržišnih kretanja za ${assetName} (${ticker}).`;

  const catalysts: string[] = [];
  catalysts.push(
    `Trend režim (200D): ${trendRegime}${typeof fullIndicators.SMA_50 === 'number' ? ` · SMA(50)=$${fullIndicators.SMA_50.toFixed(2)}` : ''}${typeof fullIndicators.SMA_200 === 'number' ? ` · SMA(200)=$${fullIndicators.SMA_200.toFixed(2)}` : ''}.`
  );
  if (rvol !== null || obvTrend !== 'NEUTRALNO') {
    catalysts.push(
      `Volumen & Tok: RVOL=${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'} u odnosu na 20D prosek · OBV (10D): ${obvTrend}.`
    );
  }
  if (relativeStrength) {
    catalysts.push(
      `Relativna snaga (30D): ${ticker} ${relativeStrength.asset_return_30d >= 0 ? '+' : ''}${relativeStrength.asset_return_30d}% vs ${relativeStrength.benchmark} ${relativeStrength.benchmark_return_30d >= 0 ? '+' : ''}${relativeStrength.benchmark_return_30d}% (${relativeStrength.status === 'OUTPERFORM' ? 'nadmašuje' : relativeStrength.status === 'UNDERPERFORM' ? 'zaostaje' : 'u liniji'}).`
    );
  }
  if (assetType === 'crypto' && orderBookZones) {
    catalysts.push(orderBookZones.summary);
  }
  if (assetType === 'crypto' && futures) {
    catalysts.push(
      `Binance Futures: Funding Rate ${futures.funding_rate_pct >= 0 ? '+' : ''}${futures.funding_rate_pct.toFixed(4)}% · Open Interest ${formatCompactUsd(futures.open_interest_usd)} (${futures.bias === 'LONG_CROWDED' ? 'pregrejan long' : futures.bias === 'SHORT_CROWDED' ? 'short pritisak' : 'balansiran'}).`
    );
  }
  if ((assetType === 'commodity' || assetType === 'index') && macroContext) {
    catalysts.push(`Makro okruženje (živo): ${macroContext.summary}`);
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

  const tradeSetup = calcSwingTradeSetup({
    price,
    stance,
    recommendation,
    indicators: fullIndicators,
  });

  const forecast = reconcileForecastWithSetup(undefined, price, tradeSetup, stance);
  forecast.confidence = Math.min(85, Math.max(45, Math.round(50 + Math.abs(score) * 6)));

  return {
    news_sentiment: {
      score: newsScore,
      headline: topHeadline,
    },
    stance,
    summary: `Swing sinteza (200D + volumen + L2/derivati) za ${assetName} (${ticker}): tržišni režim je ${trendRegime}, RSI(14)=${rsi ?? 'N/A'}, RVOL=${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'}, uz ${stance.toLowerCase()} signal (${recommendation}) i Target 1 na $${tradeSetup.target_1}.`,
    catalysts: catalysts.slice(0, 5),
    recommendation,
    risk_level: riskLevel,
    forecast,
    trade_setup: tradeSetup,
  };
}
