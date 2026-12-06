import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import OpenAI from 'openai';
import { marketCache } from './cacheManager.ts';
import { AssetIndicatorCacheService, type PriceHistoryPoint } from './store.ts';

const __extFilename = fileURLToPath(import.meta.url);
const __extDirname = path.dirname(__extFilename);
dotenv.config({ path: path.resolve(__extDirname, '../.env') });

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatChartDate(tsMs: number, includeTime: boolean): string {
  const d = new Date(tsMs);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = MONTHS[d.getUTCMonth()];
  if (!includeTime) return `${day} ${mon}`;
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} ${mon} ${hh}:${mm}`;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

export interface RssHeadlineItem {
  text: string;
  sentiment: string;
  link?: string;
  source?: string;
  age_label?: string;
  pub_ts?: number;
}

function formatAgeLabel(pubTs?: number): string | undefined {
  if (!pubTs || !Number.isFinite(pubTs)) return undefined;
  const diffHours = Math.max(0, (Date.now() - pubTs) / (1000 * 60 * 60));
  if (diffHours < 1) return 'pre <1h';
  if (diffHours < 24) return `pre ${Math.round(diffHours)}h`;
  const days = Math.round(diffHours / 24);
  if (days < 7) return `pre ${days}d`;
  return `pre ${Math.max(1, Math.round(days / 7))} ned.`;
}

function extractRssItems(
  xml: string,
  limit = 6
): Array<{ title: string; link?: string; source?: string; pub_ts?: number; age_label?: string }> {
  const items: Array<{ title: string; link?: string; source?: string; pub_ts?: number; age_label?: string }> = [];
  const itemRegex = /<item[\s\S]*?<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[0];
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(block);
    const linkMatch = /<link[^>]*>([\s\S]*?)<\/link>/i.exec(block);
    const sourceMatch = /<source[^>]*>([\s\S]*?)<\/source>/i.exec(block);
    const pubDateMatch = /<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i.exec(block);

    if (titleMatch && titleMatch[1]) {
      let cleaned = decodeXmlEntities(titleMatch[1]);
      let source = sourceMatch?.[1] ? decodeXmlEntities(sourceMatch[1]) : undefined;
      if (!source && cleaned.includes(' - ')) {
        const idx = cleaned.lastIndexOf(' - ');
        if (idx > 12) {
          source = cleaned.slice(idx + 3).trim();
          cleaned = cleaned.slice(0, idx).trim();
        }
      }
      const link = linkMatch?.[1] ? decodeXmlEntities(linkMatch[1]) : undefined;
      const rawDate = pubDateMatch?.[1] ? decodeXmlEntities(pubDateMatch[1]) : undefined;
      const parsedTs = rawDate ? Date.parse(rawDate) : Number.NaN;
      const pub_ts = Number.isFinite(parsedTs) ? parsedTs : undefined;
      const age_label = formatAgeLabel(pub_ts);
      if (cleaned) items.push({ title: cleaned, link, source, pub_ts, age_label });
    }
  }
  return items;
}

interface ProviderCandidate {
  provider: string;
  client: OpenAI;
  models: string[];
}

function cleanKey(raw?: string): string {
  const k = (raw || '').trim();
  if (!k || k === '...' || k.startsWith('sk-or-...') || k.startsWith('your_')) return '';
  return k;
}

function getProviderCandidates(): ProviderCandidate[] {
  const active = (process.env.ACTIVE_AI_PROVIDER || '').trim().toLowerCase();
  const candidates: ProviderCandidate[] = [];

  const orKey = cleanKey(process.env.OPENROUTER_API_KEY);
  const gqKey = cleanKey(process.env.GROQ_API_KEY);
  const oaKey = cleanKey(process.env.OPENAI_API_KEY);
  const zaiKey = cleanKey(process.env.ZAI_API_KEY);
  const geminiKey = cleanKey(process.env.GEMINI_API_KEY);
  const lmBase = (process.env.LMSTUDIO_BASE_URL || '').trim();
  const lmModel = (process.env.LMSTUDIO_MODEL || 'local-model').trim();
  const lmKey = (process.env.LMSTUDIO_API_KEY || 'lm-studio').trim();

  const orModelEnv = (process.env.OPENROUTER_MODEL || '').trim();
  const orDefaultModels = [
    'baidu/ernie-5.5-flash-preview:free',
    'nvidia/nemotron-3.5-super-vl:free',
    'openrouter/free',
  ];
  const orModels = orModelEnv
    ? Array.from(
        new Set([...orModelEnv.split(',').map((s) => s.trim()).filter(Boolean), ...orDefaultModels])
      )
    : orDefaultModels;

  const clientOpts = { maxRetries: 0, timeout: 35000 };

  const map: Record<string, ProviderCandidate | null> = {
    openrouter: orKey
      ? {
          provider: 'openrouter',
          client: new OpenAI({ ...clientOpts, apiKey: orKey, baseURL: 'https://openrouter.ai/api/v1' }),
          models: orModels,
        }
      : null,
    groq: gqKey
      ? {
          provider: 'groq',
          client: new OpenAI({ ...clientOpts, apiKey: gqKey, baseURL: 'https://api.groq.com/openai/v1' }),
          models: [process.env.GROQ_MODEL || 'groq/compound'],
        }
      : null,
    openai: oaKey
      ? {
          provider: 'openai',
          client: new OpenAI({ ...clientOpts, apiKey: oaKey }),
          models: ['gpt-4o-mini'],
        }
      : null,
    zai: zaiKey
      ? {
          provider: 'zai',
          client: new OpenAI({ ...clientOpts, apiKey: zaiKey, baseURL: 'https://api.z.ai/api/paas/v4/' }),
          models: ['glm-4-flash'],
        }
      : null,
    gemini: geminiKey
      ? {
          provider: 'gemini',
          client: new OpenAI({
            ...clientOpts,
            apiKey: geminiKey,
            baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
          }),
          models: ['gemini-2.5-flash'],
        }
      : null,
    lmstudio:
      active === 'lmstudio' || lmBase
        ? {
            provider: 'lmstudio',
            client: new OpenAI({ ...clientOpts, apiKey: lmKey, baseURL: lmBase || 'http://127.0.0.1:1234/v1' }),
            models: [lmModel],
          }
        : null,
  };

  if (active && map[active]) {
    candidates.push(map[active]!);
  }
  for (const name of ['openrouter', 'groq', 'gemini', 'openai', 'zai', 'lmstudio']) {
    if (name !== active && map[name]) {
      candidates.push(map[name]!);
    }
  }
  return candidates;
}

export interface OrderBookZones {
  mid_price: number;
  bid_usd_2pct: number;
  ask_usd_2pct: number;
  bid_usd_5pct: number;
  ask_usd_5pct: number;
  imbalance_2pct: number;
  support_wall_price: number;
  support_wall_usd: number;
  resistance_wall_price: number;
  resistance_wall_usd: number;
  summary: string;
}

export interface BinanceFuturesMetrics {
  symbol: string;
  funding_rate_pct: number;
  mark_price: number;
  open_interest: number;
  open_interest_usd: number;
  bias: 'LONG_CROWDED' | 'SHORT_CROWDED' | 'NEUTRAL';
}

export interface RelativeStrengthInfo {
  benchmark: string;
  asset_return_30d: number;
  benchmark_return_30d: number;
  spread_pct: number;
  status: 'OUTPERFORM' | 'UNDERPERFORM' | 'INLINE';
}

function formatCompactUsd(v: number): string {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

function reconcileForecastWithSetup(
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

  // Keep expected aligned on the same directional side as stance/Target 1 so 7D forecast & Swing Plan agree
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

function buildQuantitativeAnalysis(params: {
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

  // Long-horizon trend alignment (SMA50 / SMA200)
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

  // Volume confirmation (RVOL + OBV)
  if (rvol !== null && rvol >= 1.25) {
    if (change24h >= 0 || obvTrend === 'AKUMULACIJA') score += 0.75;
    else score -= 0.75;
  }
  if (obvTrend === 'AKUMULACIJA') score += 0.5;
  else if (obvTrend === 'DISTRIBUCIJA') score -= 0.5;

  // Relative strength vs benchmark (S&P 500 or BTC)
  if (relativeStrength) {
    if (relativeStrength.status === 'OUTPERFORM') score += 0.5;
    else if (relativeStrength.status === 'UNDERPERFORM') score -= 0.5;
  }

  // L2 cumulative ±2% order book imbalance for crypto
  if (orderBookZones) {
    if (orderBookZones.imbalance_2pct >= 12) score += 0.5;
    else if (orderBookZones.imbalance_2pct <= -12) score -= 0.5;
  }

  // Crowded futures guard
  if (futures) {
    if (futures.bias === 'LONG_CROWDED' && typeof rsi === 'number' && rsi > 65) score -= 0.5;
    if (futures.bias === 'SHORT_CROWDED' && typeof rsi === 'number' && rsi < 40) score += 0.5;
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

function buildQuantitativeReport(params: {
  instrumentName: string;
  ticker: string;
  assetType: string;
  price: number;
  change: number;
  series: number[];
  ind: Record<string, number | null>;
  trendRegime: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
  rvol: number | null;
  obvTrend: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO';
  relativeStrength: RelativeStrengthInfo | null;
  futures: BinanceFuturesMetrics | null;
  orderBookZones: OrderBookZones | null;
  l2Summary: string;
  news: {
    overall_sentiment?: number;
    sentiment_category?: string;
    earnings_alert?: boolean;
    earnings_headline?: string;
    headlines?: RssHeadlineItem[];
  };
  poly: string;
}): string {
  const {
    instrumentName,
    ticker,
    assetType,
    price,
    change,
    series,
    ind,
    trendRegime,
    rvol,
    obvTrend,
    relativeStrength,
    futures,
    orderBookZones,
    l2Summary,
    news,
    poly,
  } = params;
  const now = new Date();
  const today = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}.`;

  const pDec = price > 0 && price < 1 ? 4 : 2;
  const fmtPrice = (v: unknown): string => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return 'N/A';
    return v.toLocaleString('en-US', { minimumFractionDigits: pDec, maximumFractionDigits: pDec });
  };
  const fmtOsc = (v: unknown, dec = 1): string => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return 'N/A';
    return v.toFixed(dec);
  };
  const fmtDollar = (v: unknown): string => {
    const s = fmtPrice(v);
    return s === 'N/A' ? 'N/A' : `$${s}`;
  };

  const quant = buildQuantitativeAnalysis({
    assetName: instrumentName,
    ticker,
    assetType,
    price,
    change24h: change,
    fullIndicators: ind,
    trendRegime,
    rvol,
    obvTrend,
    newsSentimentData: {
      overall_sentiment: news.overall_sentiment ?? 0.5,
      sentiment_category: news.sentiment_category || 'NEUTRAL',
      headlines: news.headlines || [],
      earnings_alert: news.earnings_alert,
      earnings_headline: news.earnings_headline,
    },
    orderBookZones,
    futures,
    relativeStrength,
    premiumNews: [],
  });

  const setup = quant.trade_setup as SwingTradeSetup;
  const forecast = quant.forecast as { expected: number; bull: number; bear: number; confidence: number };
  const recommendation = String(quant.recommendation || 'HOLD');
  const stance = String(quant.stance || 'NEUTRAL');
  const riskLevel = String(quant.risk_level || 'MEDIUM');

  const rsi = typeof ind.RSI_14 === 'number' ? ind.RSI_14 : 50;
  const stochK = typeof ind.Stochastic_K === 'number' ? ind.Stochastic_K : 50;
  const willR = typeof ind.Williams_R === 'number' ? ind.Williams_R : -50;
  const macd = typeof ind.MACD === 'number' ? ind.MACD : null;
  const macdSig = typeof ind.MACD_signal === 'number' ? ind.MACD_signal : null;
  const macdHist = typeof ind.MACD_histogram === 'number' ? ind.MACD_histogram : null;
  const bbUp = typeof ind.BB_upper === 'number' ? ind.BB_upper : null;
  const bbMid = typeof ind.BB_middle === 'number' ? ind.BB_middle : null;
  const bbLow = typeof ind.BB_lower === 'number' ? ind.BB_lower : null;
  const atrPct = typeof ind.ATR_pct === 'number' ? ind.ATR_pct : null;
  const sma20 = typeof ind.SMA_20 === 'number' ? ind.SMA_20 : null;
  const sma50 = typeof ind.SMA_50 === 'number' ? ind.SMA_50 : null;
  const sma200 = typeof ind.SMA_200 === 'number' ? ind.SMA_200 : null;
  const low52 = typeof ind.Low_52W === 'number' ? ind.Low_52W : null;
  const high52 = typeof ind.High_52W === 'number' ? ind.High_52W : null;
  const pos52 =
    typeof ind.Pos_52W_pct === 'number'
      ? ind.Pos_52W_pct
      : low52 !== null && high52 !== null && high52 > low52
        ? Number((((price - low52) / (high52 - low52)) * 100).toFixed(1))
        : null;
  const latestDollarVol = typeof ind.Latest_Dollar_Vol === 'number' ? ind.Latest_Dollar_Vol : null;

  // Nuanced structural trend interpretation
  let structuralDetail = `**${trendRegime}**`;
  if (trendRegime === 'SIDEWAYS' && sma50 !== null && sma200 !== null && price > 0) {
    const dist200Pct = ((price - sma200) / sma200) * 100;
    if (price < sma50 && sma50 > sma200) {
      if (Math.abs(dist200Pct) <= 3.5) {
        structuralDetail = `**SIDEWAYS / KOREKCIJA** (cena je pala ispod SMA_20 i SMA_50 i trenutno testira ključnu SMA_200 podršku na ${fmtDollar(sma200)})`;
      } else if (price < sma200) {
        structuralDetail = `**SIDEWAYS → SLABLJENJE** (cena je probila ispod SMA_50 i SMA_200; potrebna je brza stabilizacija iznad ${fmtDollar(sma200)})`;
      } else {
        structuralDetail = `**SIDEWAYS** (korekcija ispod SMA_20 i SMA_50, i dalje iznad dugoročne SMA_200 na ${fmtDollar(sma200)})`;
      }
    } else if (price > sma50 && sma50 < sma200) {
      structuralDetail = `**SIDEWAYS / OPORAVAK** (kratkoročno iznad SMA_50, otpor dugoročne SMA_200 na ${fmtDollar(sma200)})`;
    }
  } else if (trendRegime === 'UPTREND') {
    structuralDetail = `**UPTREND** (cena se drži iznad SMA_50 i dugoročne strukture)`;
  } else if (trendRegime === 'DOWNTREND') {
    structuralDetail = `**DOWNTREND** (cena ispod ključnih pokretnih proseka; prodavci kontrolišu momentum)`;
  }

  const shortTermLabel =
    sma20 !== null
      ? price >= sma20
        ? 'kratkoročno iznad SMA_20 (aktivna podrška)'
        : 'kratkoročno ispod SMA_20 (kratkoročni otpor)'
      : 'nedovoljno podataka za SMA_20';

  const rsiLabel =
    rsi > 70
      ? 'prekupljeno (>70) — rizik korekcije'
      : rsi < 30
        ? stochK < 20
          ? 'ekstremno preprodato (<30) — moguć kratkoročni tehnički odbitak'
          : 'preprodato (<30)'
        : rsi < 40
          ? 'slab momentum (na pragu preprodanosti, 30–40)'
          : rsi > 60
            ? 'jak momentum (u zamahu ka prekupljenosti, 60–70)'
            : 'neutralna zona (40–60)';

  const seriesFormatted =
    series.length > 0 ? series.map((v) => fmtPrice(v)).join(', ') : 'N/A';

  // Detect sharp jump/volatility in recent 10-period series
  let maxDailyMove10d = 0;
  for (let i = 1; i < series.length; i++) {
    if (series[i - 1] > 0) {
      const pctMove = Math.abs(((series[i] - series[i - 1]) / series[i - 1]) * 100);
      if (pctMove > maxDailyMove10d) maxDailyMove10d = pctMove;
    }
  }

  // Technical synthesis narrative explaining what indicators actually mean together
  const techInsights: string[] = [];
  if (sma20 !== null && sma200 !== null && price > 0) {
    const d20 = ((price - sma20) / sma20) * 100;
    const d200 = ((price - sma200) / sma200) * 100;
    techInsights.push(
      `Cena (${fmtDollar(price)}) se nalazi **${d20 >= 0 ? '+' : ''}${d20.toFixed(1)}%** u odnosu na SMA_20 i **${d200 >= 0 ? '+' : ''}${d200.toFixed(1)}%** u odnosu na dugoročnu SMA_200 (${fmtDollar(sma200)}).`
    );
  } else if (sma20 !== null && price > 0) {
    const d20 = ((price - sma20) / sma20) * 100;
    techInsights.push(
      `Cena se nalazi **${d20 >= 0 ? '+' : ''}${d20.toFixed(1)}%** u odnosu na 20-dnevni prosek (${fmtDollar(sma20)}).`
    );
  }

  if (macd !== null && macdSig !== null && macdHist !== null) {
    if (macd < 0 && macdHist > 0) {
      techInsights.push(
        `Iako je MACD duboko u negativnoj teritoriji (${fmtPrice(macd)}), pozitivan Histogram (+${fmtPrice(macdHist)}) pokazuje da je došlo do kratkoročnog preseka iznad signalne linije — pritisak pada privremeno popušta, ali još nema potvrde promene trenda.`
      );
    } else if (macd < 0 && macdHist <= 0) {
      techInsights.push(
        `MACD (${fmtPrice(macd)}) je ispod signalne linije uz negativan Histogram (${fmtPrice(macdHist)}), što potvrđuje da medveđi momentum još uvek nije iscrpljen.`
      );
    } else if (macd > 0 && macdHist > 0) {
      techInsights.push(
        `MACD (${fmtPrice(macd)}) i rastući Histogram (+${fmtPrice(macdHist)}) potvrđuju pozitivan srednjoročni zamah.`
      );
    } else {
      techInsights.push(
        `MACD je u pozitivnoj zoni (${fmtPrice(macd)}), ali slabljenje Histograma (${fmtPrice(macdHist)}) upozorava na hlađenje rasta.`
      );
    }
  }

  if (bbLow !== null && bbMid !== null && bbUp !== null && price > 0) {
    const bbPos =
      price <= bbLow
        ? `ispod donjeg Bollinger pojasa (${fmtDollar(bbLow)}), što ukazuje na prenagljen pad`
        : price < bbMid
          ? `u donjoj polovini Bollinger kanala (${fmtDollar(bbLow)} – ${fmtDollar(bbMid)}), bliže zoni podrške`
          : price <= bbUp
            ? `u gornjoj polovini Bollinger kanala (${fmtDollar(bbMid)} – ${fmtDollar(bbUp)})`
            : `iznad gornjeg Bollinger pojasa (${fmtDollar(bbUp)}), što signalizira kratkoročno pregrevanje`;
    let oscNote = `Oscilatori (RSI ${fmtOsc(rsi)}, Stochastic ${fmtOsc(stochK)}, W%R ${fmtOsc(willR)}) su u neutralnom rasponu i čekaju jasan impuls za ulaz.`;
    if (rsi < 30 || stochK < 20 || willR <= -85) {
      oscNote = `Oscilatori (RSI ${fmtOsc(rsi)}, Stoch ${fmtOsc(stochK)}, W%R ${fmtOsc(willR)}) su već u zoni preprodanosti, što povećava verovatnoću tehničkog odbitka.`;
    } else if (rsi > 70 || stochK > 80 || willR >= -15) {
      oscNote = `Oscilatori (RSI ${fmtOsc(rsi)}, Stoch ${fmtOsc(stochK)}, W%R ${fmtOsc(willR)}) su u zoni prekupljenosti — oprez od povlačenja.`;
    } else if (trendRegime === 'UPTREND' && rsi >= 45 && rsi <= 65) {
      oscNote = `Oscilatori (RSI ${fmtOsc(rsi)}, Stochastic ${fmtOsc(stochK)}, W%R ${fmtOsc(willR)}) su u neutralnoj zoni sredine — kratkoročno hlađenje unutar uzlaznog trenda bez ekstrema.`;
    } else if (trendRegime === 'DOWNTREND' || rsi < 42) {
      oscNote = `Oscilatori (Stochastic ${fmtOsc(stochK)}, Williams %R ${fmtOsc(willR)}) ukazuju na slabiji momentum bez potvrđene kapitulacije ili dna.`;
    }
    techInsights.push(`Bollinger pokazuje da je cena ${bbPos}. ${oscNote}`);
  }

  if (atrPct !== null && (atrPct >= 5 || maxDailyMove10d >= 10)) {
    techInsights.push(
      `Izuzetno visok ATR (${fmtOsc(atrPct, 2)}% dnevno${maxDailyMove10d >= 10 ? `, uz maksimalni dnevni skok od ~${maxDailyMove10d.toFixed(0)}% u poslednjih 10 sesija` : ''}) ukazuje na ekstremnu volatilnost koja automatski širi ciljeve i Stop-Loss.`
    );
  }

  const validHeads = (news.headlines || []).filter(
    (h) => h.text && !h.text.startsWith('Nema pronađenih')
  );
  const headsBlock =
    validHeads.length > 0
      ? validHeads
          .slice(0, 4)
          .map((h) => `- ${h.text}${h.age_label ? ` (${h.age_label})` : ''}`)
          .join('\n')
      : '- Nema izdvojenih aktuelnih vesti za ovaj instrument.';

  // Extract fundamental/news narrative themes
  const headTextAll = validHeads.map((h) => h.text).join(' ').toLowerCase();
  const newsThemes: string[] = [];
  if (/\b(10-q|10-k|delay|delays|delayed|sec|lawsuit|investigation|antitrust)\b/i.test(headTextAll)) {
    newsThemes.push('pravni ili izveštajni rizik (kašnjenje dokumentacije / istrage)');
  }
  if (/\b(warns|rules|regulation|regulatory|fda|usda|tariff|tariffs|ban|restriction)\b/i.test(headTextAll)) {
    newsThemes.push('regulatorni pritisak (nova pravila, tarife ili upozorenja kompanije)');
  }
  if (/\b(earnings|quarterly|guidance|revenue|eps)\b/i.test(headTextAll)) {
    newsThemes.push('post-earnings preispitivanje očekivanja i profitnih marži');
  }
  if (/\b(breaks support|sell-off|selloff|crash|worst week|down \d+%|down almost \d+%|off its all-time high|from (?:its )?peak)\b/i.test(headTextAll)) {
    newsThemes.push('dugoročniji pritisak prodavaca ili zaostatak u odnosu na istorijski maksimum');
  }
  if (/\b(deal|partnership|upgrade|buyback|worth buying|no-brainer buy|recovery)\b/i.test(headTextAll)) {
    newsThemes.push('pojava prvih ocena da pad stvara dugoročniju priliku za kupovinu');
  }

  const contextInsights: string[] = [];
  if (relativeStrength) {
    const absSpread = Math.abs(relativeStrength.spread_pct).toFixed(2);
    if (relativeStrength.status === 'UNDERPERFORM') {
      contextInsights.push(
        `U poslednjih 30 dana ${ticker} zaostaje za ${relativeStrength.benchmark} za **${absSpread} procentnih poena**, što znači da slabost nije samo posledica opšteg tržišta već specifičnog pritiska na ovaj instrument.`
      );
    } else if (relativeStrength.status === 'OUTPERFORM') {
      contextInsights.push(
        `Relativna snaga (+${absSpread}% u odnosu na ${relativeStrength.benchmark}) pokazuje da kupci brane ovaj instrument bolje od ostatka tržišta.`
      );
    } else {
      contextInsights.push(
        `Kretanje u poslednjih 30 dana prati opšti trend benchmarka (${relativeStrength.benchmark}).`
      );
    }
  }
  if (rvol !== null) {
    if (rvol < 1.0 && obvTrend === 'DISTRIBUCIJA') {
      contextInsights.push(
        `Relativni volumen (${rvol.toFixed(2)}x) je ispod 20-dnevnog proseka — pad se odvija bez panične kapitulacije, ali 10D OBV ostaje u distribuciji (neto odliv kapitala).`
      );
    } else if (rvol >= 1.25 && obvTrend === 'DISTRIBUCIJA') {
      contextInsights.push(
        `Povišen volumen (${rvol.toFixed(2)}x) uz OBV distribuciju potvrđuje snažno institucionalno smanjenje pozicija.`
      );
    } else if (rvol >= 1.25 && obvTrend === 'AKUMULACIJA') {
      contextInsights.push(
        `Visok volumen (${rvol.toFixed(2)}x) prati OBV akumulaciju, što daje kredibilitet kupovnom pritisku.`
      );
    }
  }
  if (pos52 !== null) {
    if (pos52 <= 18) {
      contextInsights.push(
        `Instrument se nalazi na svega **${pos52}%** svog 52-nedeljnog opsega, tik iznad godišnjeg dna (${fmtDollar(low52)}) koje predstavlja kritičnu psihološku granicu.`
      );
    } else if (pos52 >= 85) {
      contextInsights.push(
        `Cena je blizu godišnjeg maksimuma (**${pos52}%** 52W opsega), gde je prostor za grešku manji bez svežeg katalizatora.`
      );
    }
  }
  if (newsThemes.length > 0) {
    contextInsights.push(`Dominantne teme u vestima uključuju: ${newsThemes.join('; ')}.`);
  }

  // Liquidity section tailored to asset class
  const liquidityLine =
    assetType === 'crypto'
      ? `- **Dubina tržišta / L2:** ${l2Summary}`
      : `- **Likvidnost & 52W pozicija:** ${latestDollarVol ? `Dnevni promet ~${formatCompactUsd(latestDollarVol)} (RVOL ${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'})` : `RVOL ${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'}`}${pos52 !== null ? ` · Cena je na **${pos52}%** 52W opsega (${fmtDollar(low52)} – ${fmtDollar(high52)})` : ''}`;

  const rsLine = relativeStrength
    ? `- **Relativna snaga (30D):** ${ticker} ${relativeStrength.asset_return_30d >= 0 ? '+' : ''}${relativeStrength.asset_return_30d}% vs ${relativeStrength.benchmark} ${relativeStrength.benchmark_return_30d >= 0 ? '+' : ''}${relativeStrength.benchmark_return_30d}% (spread ${relativeStrength.spread_pct >= 0 ? '+' : ''}${relativeStrength.spread_pct}% — ${relativeStrength.status === 'OUTPERFORM' ? 'nadmašuje benchmark' : relativeStrength.status === 'UNDERPERFORM' ? 'zaostaje za benchmarkom' : 'u liniji sa benchmarkom'})`
    : '- **Relativna snaga (30D):** N/A';

  const expPct = price > 0 ? ((forecast.expected - price) / price) * 100 : 0;
  const t1Pct = price > 0 ? ((setup.target_1 - price) / price) * 100 : 0;
  const slPct = price > 0 ? ((setup.stop_loss - price) / price) * 100 : 0;

  // Pullback vs Breakout plan for HOLD / neutral setups
  const pbFloor = Math.max(setup.support_level, bbLow ?? setup.support_level);
  const pbAnchor =
    sma50 !== null && sma50 < price && sma50 >= setup.support_level * 0.98
      ? sma50
      : pbFloor;
  const pbCeil =
    sma20 !== null && sma20 < price && sma20 > pbAnchor
      ? sma20
      : Math.min(price * 0.985, pbAnchor * 1.02);
  const pbLow = Math.min(pbAnchor, pbCeil);
  const pbHigh = Math.max(pbAnchor, pbCeil);
  const pbEntryMid = (pbLow + pbHigh) / 2;
  const pbStopBase = Math.min(setup.support_level, setup.stop_loss) * 0.99;
  const pbRisk = Math.max(0.01, pbEntryMid - pbStopBase);
  const pbReward = Math.max(0, setup.target_1 - pbEntryMid);
  const pbRR = Number((pbReward / pbRisk).toFixed(1));

  let setupType = 'Čekanje potvrde (bez ulaza na trenutnoj ceni)';
  let entryZoneDisplay = `${fmtDollar(setup.entry_low)} – ${fmtDollar(setup.entry_high)}`;
  let triggerRule = `Scenario A (Pullback): povratak u zonu podrške ${fmtDollar(pbLow)} – ${fmtDollar(pbHigh)} uz držanje ${fmtDollar(setup.support_level)} (R:R ~1:${Math.max(1.8, pbRR)}). Scenario B (Breakout): dnevno zatvaranje iznad 20D otpora ${fmtDollar(setup.resistance_level)} uz RVOL > 1.2x.`;
  let invalidationRule =
    setup.stop_loss < setup.support_level
      ? `Dnevno zatvaranje ispod 20D podrške (${fmtDollar(setup.support_level)}) poništava scenario oporavka i otvara rizik spuštanja ka Stop-Loss nivou (${fmtDollar(setup.stop_loss)}).`
      : `Dnevno zatvaranje ispod 20D podrške (${fmtDollar(setup.support_level)}) poništava strukturu oporavka (zaštitni Stop-Loss za aktivnu poziciju je na ${fmtDollar(setup.stop_loss)}).`;
  let floorCeilingNote = '';
  let rrQualityNote = '';

  if (recommendation === 'BUY') {
    setupType = 'Trend-following LONG';
    triggerRule = `Održavanje iznad zone ulaza (${fmtDollar(setup.entry_low)} – ${fmtDollar(setup.entry_high)}) uz pozitivan momentum.`;
    invalidationRule = `Proboj ispod ${fmtDollar(setup.stop_loss)} (1.5×ATR) aktivira izlaz iz pozicije.`;
    if (high52 !== null && setup.target_1 > high52) {
      floorCeilingNote = `Prva velika prepreka na putu ka Target 1 je 52W maksimum na **${fmtDollar(high52)}** — tu je realno očekivati delimično uzimanje profita pre nastavka ka ${fmtDollar(setup.target_1)}.`;
    }
  } else if (recommendation === 'SELL') {
    setupType = 'Defanzivni SHORT / Smanjenje izloženosti';
    triggerRule = `Odbijanje od otpora ${fmtDollar(setup.entry_high)} ili nastavak slabosti ispod 20D podrške (${fmtDollar(setup.support_level)}).`;
    invalidationRule = `Povratak i zatvaranje iznad ${fmtDollar(setup.stop_loss)} poništava medveđi scenario.`;
    if (low52 !== null && setup.target_1 < low52) {
      floorCeilingNote = `Iako ATR projekcija spušta Target 1 do ${fmtDollar(setup.target_1)}, između trenutne cene i tog cilja stoji **kritično 52W dno (${fmtDollar(low52)} – ${fmtDollar(setup.support_level)})**. Kupci često brane ovu zonu, pa je ${fmtDollar(low52)} prvi realni nivo za proveru pre daljeg pada.`;
    }
  } else if (rsi < 30) {
    setupType = 'Mean-reversion oprez (preprodato kod podrške)';
    triggerRule =
      sma200 !== null && price >= sma200 * 0.97
        ? `Potvrda odbrane SMA_200 (${fmtDollar(sma200)}) i povratak RSI iznad 30 uz RVOL > 1.1x pre ulaska u long.`
        : `Stabilizacija cene i zatvaranje iznad ${fmtDollar(setup.entry_high)} pre hvatanja tehničkog odbitka.`;
    invalidationRule = `Gubitak podrške na ${fmtDollar(setup.support_level)} poništava mean-reversion odbitak (Stop-Loss ${fmtDollar(setup.stop_loss)}).`;
  } else if (pbLow < setup.entry_low) {
    // On HOLD near upper half / resistance, clearly separate Pullback entry zone from current resistance
    entryZoneDisplay = `${fmtDollar(pbLow)} – ${fmtDollar(pbHigh)} (pullback zona; iznad ${fmtDollar(setup.resistance_level)} tek po breakout potvrdi)`;
  }

  if (setup.risk_reward < 2.0 && recommendation !== 'BUY') {
    rrQualityNote = `R:R sa trenutne cene (1:${setup.risk_reward}) je marginalan za ${riskLevel} rizik — povoljniji odnos (1:2.0+) dobija se tek na pullbacku u zonu ${fmtDollar(pbLow)}–${fmtDollar(pbHigh)} ili nakon proboja otpora ${fmtDollar(setup.resistance_level)}.`;
  }

  // Alternative scenario for balance
  const altScenario =
    recommendation === 'SELL'
      ? `Ako zona ${fmtDollar(low52 ?? setup.support_level)} izdrži pritisak i cena se vrati iznad ${fmtDollar(setup.entry_high)}, moguć je brz kratkoročni odbitak ka ${fmtDollar(sma20 ?? setup.resistance_level)} (short-covering).`
      : recommendation === 'BUY'
        ? `Ukoliko kupci ne uspeju da održe ${fmtDollar(setup.entry_low)}, cena može testirati nižu podršku na ${fmtDollar(setup.support_level)}.`
        : `Proboj iznad ${fmtDollar(setup.resistance_level)} uz jak volumen otvara prostor ka ${fmtDollar(setup.target_1)}, dok gubitak ${fmtDollar(setup.support_level)} prebacuje kontrolu prodavcima.`;

  // Synthesize actionable recommendation narrative & risk reasons
  const riskFactors: string[] = [];
  if (atrPct !== null && atrPct > 2.2) {
    riskFactors.push(`povišen dnevni raspon ATR ${fmtOsc(atrPct, 2)}%`);
  }
  if (relativeStrength && relativeStrength.spread_pct <= -8) {
    riskFactors.push(`izražen 30D podbačaj vs ${relativeStrength.benchmark} od ${relativeStrength.spread_pct}%`);
  }
  if ((news.sentiment_category || '').toUpperCase() === 'NEGATIVE') {
    riskFactors.push('negativan medijski sentiment');
  }
  if (obvTrend === 'DISTRIBUCIJA') {
    riskFactors.push('10D distribucija volumena OBV');
  }
  if (news.earnings_alert) {
    riskFactors.push('katalizator rezultata / izveštaja u vestima');
  }
  const riskReason =
    riskFactors.length > 0 ? riskFactors.join(', ') : 'umerena volatilnost i neutralan protok kapitala';

  const regimeShort = trendRegime === 'SIDEWAYS' && sma50 !== null && price < sma50 ? 'KOREKCIJA ispod SMA_50' : trendRegime;
  let recReason = `Neutralan odnos signala (${stance}) bez jasne potvrde za ulaz na trenutnoj ceni.`;
  if (recommendation === 'BUY') {
    recReason = `Usklađen trend (${regimeShort}), pozitivan zamah i povoljan odnos prinosa i rizika (1:${setup.risk_reward}).`;
  } else if (recommendation === 'SELL') {
    recReason = `Strukturna slabost (${regimeShort}), negativan momentum i pritisak prodavaca — ${riskReason}.`;
  } else if (rsi < 30 && sma200 !== null && Math.abs((price - sma200) / sma200) <= 0.04) {
    recReason = `Instrument je tehnički preprodan (RSI ${fmtOsc(rsi)}) neposredno uz SMA_200 (${fmtDollar(sma200)}), ali 30D slabost i ${obvTrend.toLowerCase()} zahtevaju potvrdu pre ulaska.`;
  } else if (trendRegime === 'UPTREND' && (macdHist !== null && macdHist < 0 || (news.sentiment_category || '').toUpperCase() === 'NEGATIVE')) {
    recReason = `Dugoročni trend jeste UPTREND, ali slabljenje kratkoročnog momentuma, negativne vesti i marginalan R:R (1:${setup.risk_reward}) u gornjoj zoni kanala ne daju BUY prednost — čekati pullback ili breakout iznad ${fmtDollar(setup.resistance_level)}.`;
  } else if (obvTrend === 'DISTRIBUCIJA' || (news.sentiment_category || '').toUpperCase() === 'NEGATIVE') {
    recReason = `Kratkoročna slabost i pritisak prodavaca sprečavaju BUY signal; sačekati stabilizaciju iznad podrške.`;
  }

  const sizingRule =
    atrPct !== null && atrPct >= 6
      ? `Zbog izuzetno visokog ATR-a (${fmtOsc(atrPct, 2)}%), preporučuje se prepolovljena veličina pozicije (maks. 0.5% rizika kapitala) kako bi Stop-Loss na ${fmtDollar(setup.stop_loss)} ostao pod kontrolom.`
      : riskLevel === 'HIGH' || (atrPct !== null && atrPct >= 2.8)
        ? `Zbog ${riskLevel} rizika (ATR ${fmtOsc(atrPct, 2)}%), ograničiti rizik na **0.5%–1.0% kapitala** po trejdu i ne ulaziti punom alokacijom pre potvrde u zoni ${fmtDollar(pbLow)}–${fmtDollar(pbHigh)} ili iznad ${fmtDollar(setup.resistance_level)}.`
        : recommendation === 'HOLD'
          ? `Ne žuriti sa punom alokacijom dok cena ne potvrdi odbitak iznad ${fmtDollar(setup.resistance_level)} ili pullback ka ${fmtDollar(pbHigh)}; strogo poštovati invalidaciju na ${fmtDollar(setup.support_level)}.`
          : `Prilagoditi veličinu pozicije ATR volatilnosti (${fmtOsc(atrPct, 2)}%) uz obavezni Stop-Loss na ${fmtDollar(setup.stop_loss)}.`;

  const cleanPoly = String(poly || '').trim();
  const polyLine =
    cleanPoly && !cleanPoly.includes('Nema dostupnih') && !cleanPoly.includes('Nema aktivnih')
      ? cleanPoly
      : 'Nema aktivnih relevantnih Polymarket tržišta za ovaj instrument.';

  // Section-level bold summaries (Sections 1, 2, 3) & Final Conclusion (Section 5)
  const techMomentumPhrase =
    macd !== null && macdHist !== null
      ? macd > 0 && macdHist > 0
        ? 'MACD i pozitivan histogram potvrđuju aktivan uzlazni zamah'
        : macd > 0 && macdHist <= 0
          ? 'negativan MACD histogram upozorava na kratkoročno hlađenje unutar uzlaznog trenda'
          : macd < 0 && macdHist > 0
            ? 'iako je MACD negativan, pozitivan histogram nagoveštava usporavanje pada'
            : 'negativan MACD i histogram potvrđuju kontrolu prodavaca'
      : 'indikatori momentuma su u neutralnoj fazi';

  const techSectionSummary = `**Rezime tehničke slike:** ${instrumentName} se nalazi u režimu **${regimeShort}** (${shortTermLabel}), ali ${techMomentumPhrase}, dok ATR od ${fmtOsc(atrPct, 2)}% drži dnevnu volatilnost ${atrPct !== null && atrPct >= 2.8 ? 'povišenom' : 'pod kontrolom'}.`;

  const newsCatUpper = (news.sentiment_category || 'NEUTRAL').toUpperCase();
  const rsPhrase = relativeStrength
    ? relativeStrength.status === 'OUTPERFORM'
      ? `30D snaga nadmašuje ${relativeStrength.benchmark} (+${relativeStrength.spread_pct}%)`
      : relativeStrength.status === 'UNDERPERFORM'
        ? `30D učinak zaostaje za ${relativeStrength.benchmark} (${relativeStrength.spread_pct}%)`
        : `30D učinak prati ${relativeStrength.benchmark} (${relativeStrength.spread_pct >= 0 ? '+' : ''}${relativeStrength.spread_pct}%)`
    : 'bez izrazitog 30D odstupanja od benchmarka';

  let fundRelation = 'daje mešovitu i neutralnu potvrdu tehničkoj slici';
  if (trendRegime === 'UPTREND') {
    if (newsCatUpper === 'NEGATIVE' || obvTrend === 'DISTRIBUCIJA' || relativeStrength?.status === 'UNDERPERFORM') {
      fundRelation = 'delimično **protivreči** tehničkom UPTREND-u i zahteva potvrdu kupaca pre ulaska';
    } else if (newsCatUpper === 'POSITIVE' || obvTrend === 'AKUMULACIJA' || relativeStrength?.status === 'OUTPERFORM') {
      fundRelation = '**potvrđuje** tehnički UPTREND stabilnim tokom kapitala i interesovanjem kupaca';
    }
  } else if (trendRegime === 'DOWNTREND') {
    if (newsCatUpper === 'NEGATIVE' || obvTrend === 'DISTRIBUCIJA' || relativeStrength?.status === 'UNDERPERFORM') {
      fundRelation = '**potvrđuje** tehničku slabost jer nema institucionalne akumulacije niti pozitivnog katalizatora';
    } else if (newsCatUpper === 'POSITIVE' || obvTrend === 'AKUMULACIJA') {
      fundRelation = 'delimično **protivreči** silaznom trendu i stvara prostor za tehnički odbitak ako podrška izdrži';
    }
  } else if (newsCatUpper === 'NEGATIVE' || obvTrend === 'DISTRIBUCIJA') {
    fundRelation = 'naginje defanzivi i usporava eventualni proboj iz bočnog opsega';
  } else if (newsCatUpper === 'POSITIVE' || obvTrend === 'AKUMULACIJA') {
    fundRelation = 'blago podržava pokušaj stabilizacije iznad ključne podrške';
  }

  const fundSectionSummary = `**Rezime fundamentalnog konteksta:** Uz ${newsCatUpper} sentiment vesti, OBV ${obvTrend} (RVOL ${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'}) i činjenicu da ${rsPhrase}, šira slika ${fundRelation}.`;

  const swingSectionSummary =
    recommendation === 'HOLD' && pbLow < setup.entry_low
      ? `**Rezime swing plana:** Sa trenutne cene R:R je marginalan (1:${setup.risk_reward}), pa je disciplinovan plan čekanje pullbacka u zonu ${fmtDollar(pbLow)}–${fmtDollar(pbHigh)} ili breakout potvrde iznad ${fmtDollar(setup.resistance_level)} ka Target 1 (${fmtDollar(setup.target_1)}) i Target 2 (${fmtDollar(setup.target_2)}), uz Stop-Loss na ${fmtDollar(setup.stop_loss)}.`
      : `**Rezime swing plana:** Ključni opseg odluke je ${fmtDollar(setup.support_level)} – ${fmtDollar(setup.resistance_level)}, sa preferiranom zonom ${entryZoneDisplay}, ciljevima ${fmtDollar(setup.target_1)} / ${fmtDollar(setup.target_2)}, Stop-Loss-om na ${fmtDollar(setup.stop_loss)} i odnosom R:R 1:${setup.risk_reward}.`;

  // Executive Summary (3–4 sentences: what is happening, why, and what trader should do)
  const execS1 = `${instrumentName} (${ticker}) se trguje na **${fmtDollar(price)}** (${change >= 0 ? '+' : ''}${change.toFixed(2)}%) u okviru režima **${regimeShort}**${relativeStrength ? `, uz 30D relativnu snagu od ${relativeStrength.spread_pct >= 0 ? '+' : ''}${relativeStrength.spread_pct}% u odnosu na ${relativeStrength.benchmark}` : ''}.`;
  const execS2 =
    macd !== null && macd < 0 && macdHist !== null && macdHist > 0
      ? `Momentum ostaje slab (RSI ${fmtOsc(rsi)}, OBV ${obvTrend}), iako pozitivan MACD histogram (+${fmtPrice(macdHist)}) nagoveštava kratkoročno usporavanje pada u blizini zone ${fmtDollar(low52 ?? setup.support_level)}.`
      : rsi < 30
        ? `Oscilatori su u ekstremno preprodanoj zoni (RSI ${fmtOsc(rsi)}), što povećava rizik naglog tehničkog odbitka uprkos pritisku prodavaca.`
        : `Indikatori (RSI ${fmtOsc(rsi)}, OBV ${obvTrend}, ATR ${fmtOsc(atrPct, 2)}%) i tok vesti (${news.sentiment_category || 'NEUTRAL'}) trenutno daju **${stance}** sliku.`;
  const keyDecisionRange =
    recommendation === 'HOLD' && rsi >= 30
      ? `${fmtDollar(setup.support_level)} (podrška) – ${fmtDollar(setup.resistance_level)} (breakout otpor)`
      : `${fmtDollar(setup.support_level)} – ${fmtDollar(setup.entry_high)}`;
  const execS3 = `Kvantitativni model daje preporuku **${recommendation}** (rizik **${riskLevel}**), pri čemu je ključna zona odluke **${keyDecisionRange}**.`;
  const execS4 =
    recommendation === 'BUY'
      ? `Trader može tražiti kontrolisani ulaz u zoni ${fmtDollar(setup.entry_low)}–${fmtDollar(setup.entry_high)} uz Stop-Loss na ${fmtDollar(setup.stop_loss)} i cilj ${fmtDollar(setup.target_1)}.`
      : recommendation === 'SELL'
        ? `Trader treba da izbegava nove long pozicije i zaštiti kapital dok se cena ne stabilizuje iznad ${fmtDollar(setup.stop_loss)}.`
        : `Trader ne treba da juri cenu u sredini opsega, već da sačeka pullback ka ${fmtDollar(pbLow)}–${fmtDollar(pbHigh)} ili potvrđen breakout iznad ${fmtDollar(setup.resistance_level)}.`;

  // Final Conclusion (Section 5 — 3–4 crisp sentences unifying all sections)
  const conclusionS1 = `Tehnički gledano, ${ticker} je u režimu **${regimeShort}** (${fmtDollar(price)}), gde cena ${sma20 !== null && price >= sma20 ? `drži kratkoročnu SMA_20 podršku (${fmtDollar(sma20)})` : `ostaje pod pritiskom ispod SMA_20 (${fmtDollar(sma20)})`} uz RSI ${fmtOsc(rsi)} i dnevni ATR od ${fmtOsc(atrPct, 2)}%.`;
  const conclusionS2 = `Fundamentalni i volumenski kontekst (${newsCatUpper} vesti, OBV ${obvTrend}, RVOL ${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'}) ${fundRelation}.`;
  const conclusionS3 = `Swing prognoza za narednih 3–14 dana projektuje referentni opseg ${fmtDollar(forecast.bear)} – ${fmtDollar(forecast.bull)} prema Target 1 na ${fmtDollar(setup.target_1)}, uz R:R sa trenutne cene od 1:${setup.risk_reward}.`;
  const conclusionS4 =
    recommendation === 'BUY'
      ? `Preporuka je **BUY** (${riskLevel} rizik): fokus je na održavanju iznad ${fmtDollar(setup.entry_low)} uz strogi Stop-Loss na ${fmtDollar(setup.stop_loss)} i ograničenje rizika kapitala prema ATR volatilnosti.`
      : recommendation === 'SELL'
        ? `Preporuka je **SELL** (${riskLevel} rizik): prioritet je defanziva ili smanjenje izloženosti dok se ne vrati kontrola kupaca iznad ${fmtDollar(setup.stop_loss)}.`
        : `Zbog toga je najrazumnija odluka **HOLD** (${riskLevel} rizik): sačuvajte kapital dok cena ne pruži bolji ulaz na pullbacku (${fmtDollar(pbLow)}–${fmtDollar(pbHigh)}) ili ne potvrdi snagu zatvaranjem iznad ${fmtDollar(setup.resistance_level)} uz pojačan volumen.`;

  return `# Finansijski Izveštaj: ${instrumentName} (${ticker})

**Datum analize:** ${today} | **Tip:** ${assetType.toUpperCase()} | **Trenutna cena:** ${fmtDollar(price)} (${change >= 0 ? '+' : ''}${change.toFixed(2)}%)

> **Izvršni rezime:** ${execS1} ${execS2} ${execS3} ${execS4}

---

## 1. Tehnička analiza i Režim trenda (200D)
- **Strukturni režim:** ${structuralDetail} | ${shortTermLabel}
- **SMA_20 / SMA_50 / SMA_200:** ${fmtDollar(ind.SMA_20)} / ${fmtDollar(ind.SMA_50)} / ${fmtDollar(ind.SMA_200)}
- **52W Opseg (High / Low):** ${fmtDollar(high52)} / ${fmtDollar(low52)}${pos52 !== null ? ` (trenutno na ${pos52}% opsega)` : ''}
- **Volumen & Tok:** RVOL=${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'} | OBV (10D)=${obvTrend}
- **ATR (14):** ${fmtDollar(ind.ATR_14)} (${fmtOsc(atrPct, 2)}%) | **RSI_14:** ${fmtOsc(ind.RSI_14)} (${rsiLabel})
- **MACD:** ${fmtPrice(ind.MACD)} | **Signal:** ${fmtPrice(ind.MACD_signal)} | **Histogram:** ${fmtPrice(ind.MACD_histogram)}
- **Bollinger Bands:** Gornja ${fmtDollar(bbUp)} | Srednja ${fmtDollar(bbMid)} | Donja ${fmtDollar(bbLow)}
- **Stochastic K/D:** ${fmtOsc(ind.Stochastic_K)} / ${fmtOsc(ind.Stochastic_D)} | **Williams %R:** ${fmtOsc(ind.Williams_R)}
- **Poslednjih 10 perioda:** ${seriesFormatted}

**Šta govore indikatori (Tumačenje):**
${techInsights.join(' ')}

${techSectionSummary}

## 2. Fundamentalni kontekst, Likvidnost i Benchmark
${rsLine}
${futures ? `- **Binance Futures:** Funding ${futures.funding_rate_pct >= 0 ? '+' : ''}${futures.funding_rate_pct.toFixed(4)}% | Open Interest ${formatCompactUsd(futures.open_interest_usd)} (${futures.bias})\n` : ''}${liquidityLine}
- **Sentiment vesti:** ${news.sentiment_category || 'NEUTRAL'}${news.earnings_alert ? ` ⚠️ KATALIZATOR / EARNINGS U VESTIMA${news.earnings_headline ? ` (*${news.earnings_headline.slice(0, 90)}*)` : ''}` : ''}
- **Polymarket:** ${polyLine}

**Analiza konteksta i vesti:**
${contextInsights.length > 0 ? contextInsights.join(' ') : 'Tržišni tok je trenutno neutralan bez izraženih odstupanja u volumenu ili vestima.'}

**Izdvojeni naslovi:**
${headsBlock}

${fundSectionSummary}

## 3. Swing Prognoza (3–14 dana)
- **Tip postavke:** ${setupType}
- **Podrška / Otpor (20D):** ${fmtDollar(setup.support_level)} / ${fmtDollar(setup.resistance_level)}
- **Preferirana zona ulaza:** ${entryZoneDisplay}
- **7D Statistički raspon (ATR model):** ${fmtDollar(forecast.expected)} (${expPct >= 0 ? '+' : ''}${expPct.toFixed(2)}%) · Raspon ${fmtDollar(forecast.bear)} – ${fmtDollar(forecast.bull)} (konfluencija indikatora: ${forecast.confidence}% — usklađenost trenda, momentuma, volumena i vesti)
- **Target 1 / Target 2:** ${fmtDollar(setup.target_1)} (${t1Pct >= 0 ? '+' : ''}${t1Pct.toFixed(2)}%) / ${fmtDollar(setup.target_2)}
- **Stop-Loss (1.5×ATR):** ${fmtDollar(setup.stop_loss)} (${slPct.toFixed(2)}%) | **R:R (sa trenutne cene):** 1:${setup.risk_reward}${setup.rr_entry_low !== undefined && setup.rr_entry_high !== undefined ? ` (sa ivica zone ulaza: 1:${setup.rr_entry_low} – 1:${setup.rr_entry_high})` : ''}
${rrQualityNote ? `- **Ocena R:R kvaliteta:** ${rrQualityNote}\n` : ''}${floorCeilingNote ? `- **Test ključne 52W granice:** ${floorCeilingNote}\n` : ''}- **Okidač za ulaz:** ${triggerRule}
- **Alternativni scenario:** ${altScenario}
- **Invalidacija:** ${invalidationRule}

${swingSectionSummary}

## 4. Preporuka i nivo rizika
- **Kvantitativni signal:** **${recommendation}** (Stav: ${stance}) — ${recReason}
- **Nivo rizika:** **${riskLevel}** (${riskReason})
- **Pravilo upravljanja pozicijom:** ${sizingRule}

## 5. Konačni zaključak
${conclusionS1} ${conclusionS2} ${conclusionS3} ${conclusionS4}`;
}

const BINANCE_COIN_MAP: Record<string, { symbol: string; name: string; ticker: string }> = {
  bitcoin: { symbol: 'BTCUSDT', name: 'Bitcoin', ticker: 'BTC' },
  ethereum: { symbol: 'ETHUSDT', name: 'Ethereum', ticker: 'ETH' },
  solana: { symbol: 'SOLUSDT', name: 'Solana', ticker: 'SOL' },
  ripple: { symbol: 'XRPUSDT', name: 'XRP', ticker: 'XRP' },
  binancecoin: { symbol: 'BNBUSDT', name: 'BNB', ticker: 'BNB' },
  cardano: { symbol: 'ADAUSDT', name: 'Cardano', ticker: 'ADA' },
  dogecoin: { symbol: 'DOGEUSDT', name: 'Dogecoin', ticker: 'DOGE' },
  tron: { symbol: 'TRXUSDT', name: 'TRON', ticker: 'TRX' },
  avalanche: { symbol: 'AVAXUSDT', name: 'Avalanche', ticker: 'AVAX' },
  chainlink: { symbol: 'LINKUSDT', name: 'Chainlink', ticker: 'LINK' },
};

export interface MarketAssetItem {
  id: string;
  name: string;
  ticker: string;
  current_price: number;
  market_cap: number;
  volume_24h: number;
  change_24h: number;
  icon: string;
  asset_type: string;
  is_custom?: boolean;
}

export const CryptoDataProvider = {
  COINGECKO_BASE_URL: 'https://api.coingecko.com/api/v3',

  async fetchJson<T = unknown>(url: string, params?: Record<string, string | number>): Promise<T | null> {
    try {
      const fullUrl = new URL(url);
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          fullUrl.searchParams.set(k, String(v));
        }
      }
      const res = await fetch(fullUrl.toString(), {
        headers: {
          'User-Agent': 'CryptoPulseAI/1.0',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    }
  },

  async getGlobalMarketData() {
    const [cgData, fgData] = await Promise.all([
      CryptoDataProvider.fetchJson<{
        data?: {
          total_market_cap?: { usd?: number };
          total_volume?: { usd?: number };
          market_cap_percentage?: { btc?: number };
        };
      }>(`${CryptoDataProvider.COINGECKO_BASE_URL}/global`),
      CryptoDataProvider.fetchJson<{
        data?: Array<{ value?: string; value_classification?: string }>;
      }>('https://api.alternative.me/fng/'),
    ]);

    const result = {
      total_market_cap: 2520000000000,
      total_volume_24h: 102000000000,
      btc_dominance: 50.5,
      fear_greed_index: 50,
      fear_greed_label: 'Neutral',
    };

    if (cgData?.data) {
      result.total_market_cap = cgData.data.total_market_cap?.usd ?? result.total_market_cap;
      result.total_volume_24h = cgData.data.total_volume?.usd ?? result.total_volume_24h;
      result.btc_dominance = cgData.data.market_cap_percentage?.btc ?? result.btc_dominance;
    }

    if (fgData?.data && fgData.data.length > 0) {
      result.fear_greed_index = Number.parseInt(fgData.data[0].value ?? '50', 10) || 50;
      result.fear_greed_label = fgData.data[0].value_classification || 'Neutral';
    }

    return result;
  },

  async getTopAssets(limit = 15): Promise<MarketAssetItem[]> {
    const data = await CryptoDataProvider.fetchJson<
      Array<{
        id?: string;
        name?: string;
        symbol?: string;
        current_price?: number;
        market_cap?: number;
        total_volume?: number;
        price_change_percentage_24h?: number;
        image?: string;
      }>
    >(`${CryptoDataProvider.COINGECKO_BASE_URL}/coins/markets`, {
      vs_currency: 'usd',
      order: 'market_cap_desc',
      per_page: limit,
      page: 1,
      sparkline: 'false',
    });

    if (Array.isArray(data) && data.length > 0) {
      return data.map((coin) => ({
        id: coin.id || '',
        name: coin.name || '',
        ticker: (coin.symbol || '').toUpperCase(),
        current_price: Number(coin.current_price || 0),
        market_cap: Number(coin.market_cap || 0),
        volume_24h: Number(coin.total_volume || 0),
        change_24h: Number(coin.price_change_percentage_24h || 0),
        icon: coin.image || '🪙',
        asset_type: 'crypto',
      }));
    }

    // Binance fallback if CoinGecko rate-limits
    const entries = Object.entries(BINANCE_COIN_MAP).slice(0, limit);
    const items = await Promise.all(
      entries.map(async ([id, meta]) => {
        const t = await CryptoDataProvider.fetchJson<{
          lastPrice?: string;
          priceChangePercent?: string;
          quoteVolume?: string;
        }>('https://api.binance.com/api/v3/ticker/24hr', { symbol: meta.symbol });
        if (!t) return null;
        return {
          id,
          name: meta.name,
          ticker: meta.ticker,
          current_price: Number(t.lastPrice || 0),
          market_cap: 0,
          volume_24h: Number(t.quoteVolume || 0),
          change_24h: Number(t.priceChangePercent || 0),
          icon: '🪙',
          asset_type: 'crypto',
        };
      })
    );
    return items.filter((x): x is MarketAssetItem => x !== null);
  },

  async getAssetDetails(assetId: string) {
    const data = await CryptoDataProvider.fetchJson<{
      id?: string;
      name?: string;
      symbol?: string;
      image?: { small?: string; thumb?: string };
      market_data?: {
        current_price?: { usd?: number };
        price_change_percentage_24h?: number;
        market_cap?: { usd?: number };
        total_volume?: { usd?: number };
      };
    }>(`${CryptoDataProvider.COINGECKO_BASE_URL}/coins/${encodeURIComponent(assetId)}`, {
      localization: 'false',
      tickers: 'false',
      community_data: 'false',
      developer_data: 'false',
    });

    if (data?.id) {
      return {
        id: data.id,
        name: data.name || assetId,
        ticker: (data.symbol || '').toUpperCase(),
        current_price: Number(data.market_data?.current_price?.usd || 0),
        market_cap: Number(data.market_data?.market_cap?.usd || 0),
        volume_24h: Number(data.market_data?.total_volume?.usd || 0),
        change_24h: Number(data.market_data?.price_change_percentage_24h || 0),
        icon: data.image?.small || data.image?.thumb || '🪙',
        asset_type: 'crypto',
      };
    }

    const mapped = BINANCE_COIN_MAP[assetId.toLowerCase()];
    if (mapped) {
      const t = await CryptoDataProvider.fetchJson<{
        lastPrice?: string;
        priceChangePercent?: string;
        quoteVolume?: string;
      }>('https://api.binance.com/api/v3/ticker/24hr', { symbol: mapped.symbol });
      if (t) {
        return {
          id: assetId.toLowerCase(),
          name: mapped.name,
          ticker: mapped.ticker,
          current_price: Number(t.lastPrice || 0),
          market_cap: 0,
          volume_24h: Number(t.quoteVolume || 0),
          change_24h: Number(t.priceChangePercent || 0),
          icon: '🪙',
          asset_type: 'crypto',
        };
      }
    }

    return {
      id: assetId,
      name: assetId.charAt(0).toUpperCase() + assetId.slice(1),
      ticker: assetId.toUpperCase(),
      current_price: 0,
      market_cap: 0,
      volume_24h: 0,
      change_24h: 0,
      icon: '🪙',
      asset_type: 'crypto',
    };
  },

  async getPriceHistory(assetId: string, days = 7): Promise<PriceHistoryPoint[]> {
    const mapped = BINANCE_COIN_MAP[assetId.toLowerCase()];
    const symbol = mapped ? mapped.symbol : `${assetId.toUpperCase()}USDT`;
    const interval = days <= 7 ? '4h' : '1d';
    const limit = days <= 7 ? 42 : Math.min(days, 365);

    // Prefer Binance klines when pair exists for accurate OHLC + volume candles (up to 365d)
    const klines = await CryptoDataProvider.fetchJson<Array<[number, string, string, string, string, string]>>(
      'https://api.binance.com/api/v3/klines',
      { symbol, interval, limit }
    );
    if (Array.isArray(klines) && klines.length > 5) {
      return klines.map((k) => ({
        date: formatChartDate(k[0], days <= 7),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        price: Number(k[4]),
        volume: Number(k[5]),
      }));
    }

    // Fallback to CoinGecko OHLC + market_chart volume
    const cgDays = days <= 7 ? 7 : days <= 30 ? 30 : days <= 90 ? 90 : 365;
    const [ohlcData, chartData] = await Promise.all([
      CryptoDataProvider.fetchJson<Array<[number, number, number, number, number]>>(
        `${CryptoDataProvider.COINGECKO_BASE_URL}/coins/${encodeURIComponent(assetId)}/ohlc`,
        { vs_currency: 'usd', days: cgDays }
      ),
      CryptoDataProvider.fetchJson<{
        prices?: Array<[number, number]>;
        total_volumes?: Array<[number, number]>;
      }>(
        `${CryptoDataProvider.COINGECKO_BASE_URL}/coins/${encodeURIComponent(assetId)}/market_chart`,
        { vs_currency: 'usd', days: Math.min(days, 365) }
      ),
    ]);

    if (chartData?.prices && chartData.prices.length > 20 && days > 90) {
      // For 6M/200D/1Y technical analysis prefer daily closes + volumes from market_chart (up to 365 points)
      const volumes = chartData.total_volumes || [];
      const history: PriceHistoryPoint[] = chartData.prices.map(([ts, price], i) => ({
        date: formatChartDate(ts, false),
        price: Number(price),
        volume: volumes[i] ? Number(volumes[i][1] || 0) : 0,
      }));
      return history.slice(-Math.min(days, 365));
    }

    if (Array.isArray(ohlcData) && ohlcData.length > 0) {
      const vols = chartData?.total_volumes || [];
      const history: PriceHistoryPoint[] = ohlcData.map(([ts, o, h, l, c], idx) => {
        const volIdx = vols.length > 0 ? Math.min(vols.length - 1, Math.floor((idx / ohlcData.length) * vols.length)) : -1;
        return {
          date: formatChartDate(ts, days <= 7),
          open: Number(o),
          high: Number(h),
          low: Number(l),
          price: Number(c),
          volume: volIdx >= 0 ? Number(vols[volIdx][1] || 0) : 0,
        };
      });
      if (days <= 90 && history.length > 90) {
        const step = Math.max(1, Math.floor(history.length / 90));
        return history.filter((_, idx) => idx % step === 0);
      }
      return history;
    }

    if (chartData?.prices && chartData.prices.length > 0) {
      const volumes = chartData.total_volumes || [];
      const history: PriceHistoryPoint[] = chartData.prices.map(([ts, price], i) => ({
        date: formatChartDate(ts, days <= 7),
        price: Number(price),
        volume: volumes[i] ? Number(volumes[i][1] || 0) : 0,
      }));
      return history.slice(-Math.max(days, 60));
    }

    return [];
  },
};

const KNOWN_META: Record<string, { name: string; approxMarketCap?: number }> = {
  NVDA: { name: 'NVIDIA Corporation', approxMarketCap: 3.4e12 },
  MSFT: { name: 'Microsoft Corporation', approxMarketCap: 3.2e12 },
  AAPL: { name: 'Apple Inc.', approxMarketCap: 3.6e12 },
  AMZN: { name: 'Amazon.com, Inc.', approxMarketCap: 2.3e12 },
  GOOG: { name: 'Alphabet Inc.', approxMarketCap: 2.2e12 },
  META: { name: 'Meta Platforms, Inc.', approxMarketCap: 1.5e12 },
  TSLA: { name: 'Tesla, Inc.', approxMarketCap: 1.1e12 },
  AVGO: { name: 'Broadcom Inc.', approxMarketCap: 8.5e11 },
  AMD: { name: 'Advanced Micro Devices, Inc.', approxMarketCap: 2.5e11 },
  JPM: { name: 'JPMorgan Chase & Co.', approxMarketCap: 6.8e11 },
  NFLX: { name: 'Netflix, Inc.', approxMarketCap: 3.8e11 },
  '^GSPC': { name: 'S&P 500', approxMarketCap: 49e12 },
  '^IXIC': { name: 'NASDAQ Composite', approxMarketCap: 28e12 },
  '^DJI': { name: 'Dow Jones Industrial Average', approxMarketCap: 16e12 },
  '^RUT': { name: 'Russell 2000', approxMarketCap: 3.1e12 },
  '^VIX': { name: 'CBOE Volatility Index (VIX)' },
  '^GDAXI': { name: 'DAX PERFORMANCE-INDEX', approxMarketCap: 2.2e12 },
  '^FTSE': { name: 'FTSE 100', approxMarketCap: 2.8e12 },
  '^FCHI': { name: 'CAC 40 (Paris)', approxMarketCap: 2.6e12 },
  '^STOXX50E': { name: 'EURO STOXX 50', approxMarketCap: 4.5e12 },
  '^N225': { name: 'Nikkei 225 (Tokyo)', approxMarketCap: 6.2e12 },
  '^HSI': { name: 'Hang Seng Index', approxMarketCap: 3.0e12 },
  'GC=F': { name: 'Gold Futures' },
  'SI=F': { name: 'Silver Futures' },
  'PL=F': { name: 'Platinum Futures' },
  'PA=F': { name: 'Palladium Futures' },
  'CL=F': { name: 'Crude Oil WTI Futures' },
  'BZ=F': { name: 'Brent Crude Oil Futures' },
  'NG=F': { name: 'Natural Gas Futures' },
  'HG=F': { name: 'Copper Futures' },
  'ZW=F': { name: 'Wheat Futures' },
  'ZC=F': { name: 'Corn Futures' },
  'KC=F': { name: 'Coffee Futures' },
};

const STOCK_ICONS: Record<string, string> = {
  stock: '📈',
  index: '📊',
  commodity: '🥇',
  crypto: '🪙',
};

const INSTRUMENT_ALIASES: Record<string, [string, string]> = {
  btc: ['crypto', 'bitcoin'],
  bitcoin: ['crypto', 'bitcoin'],
  eth: ['crypto', 'ethereum'],
  ethereum: ['crypto', 'ethereum'],
  sol: ['crypto', 'solana'],
  solana: ['crypto', 'solana'],
  xrp: ['crypto', 'ripple'],
  ripple: ['crypto', 'ripple'],
  gold: ['commodity', 'GC=F'],
  zlato: ['commodity', 'GC=F'],
  silver: ['commodity', 'SI=F'],
  oil: ['commodity', 'CL=F'],
  nafta: ['commodity', 'CL=F'],
  sp500: ['index', '^GSPC'],
  's&p500': ['index', '^GSPC'],
  nasdaq: ['index', '^IXIC'],
  dow: ['index', '^DJI'],
  nvda: ['stock', 'NVDA'],
  nvidia: ['stock', 'NVDA'],
  msft: ['stock', 'MSFT'],
  aapl: ['stock', 'AAPL'],
  tsla: ['stock', 'TSLA'],
  amzn: ['stock', 'AMZN'],
};

const DEFAULT_WATCHLIST: Record<string, string[]> = {
  crypto: ['bitcoin', 'ethereum', 'solana', 'ripple', 'cardano', 'dogecoin'],
  stock: ['NVDA', 'MSFT', 'AAPL', 'AMZN', 'GOOG', 'META'],
  index: ['^GSPC', '^IXIC', '^DJI', '^GDAXI', '^FTSE'],
  commodity: ['GC=F', 'SI=F', 'CL=F', 'NG=F', 'HG=F'],
};

const DISCOVERY_CATALOG: Record<'index' | 'commodity', string[]> = {
  index: ['^GSPC', '^IXIC', '^DJI', '^RUT', '^VIX', '^GDAXI', '^FTSE', '^FCHI', '^STOXX50E', '^N225', '^HSI'],
  commodity: ['GC=F', 'SI=F', 'CL=F', 'BZ=F', 'NG=F', 'HG=F', 'PL=F', 'PA=F', 'ZW=F', 'ZC=F', 'KC=F'],
};

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        longName?: string;
        shortName?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketVolume?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

async function fetchYahooChart(ticker: string, range = '7d', interval = '1d') {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${range}&interval=${interval}`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as YahooChartResponse;
    return json.chart?.result?.[0] ?? null;
  } catch {
    return null;
  }
}

export const MultiAssetDataProvider = {
  resolveAsset(assetId: string, assetType = 'crypto'): { asset_type: string; asset_id: string } {
    const key = (assetId || '').trim().toLowerCase();
    if (key in INSTRUMENT_ALIASES) {
      const [resolvedType, resolvedId] = INSTRUMENT_ALIASES[key];
      return { asset_type: resolvedType, asset_id: resolvedId };
    }
    let inferredType = assetType || 'crypto';
    const upper = assetId.trim().toUpperCase();
    if (upper.startsWith('^')) inferredType = 'index';
    else if (upper.includes('=F')) inferredType = 'commodity';
    else if (inferredType !== 'crypto') {
      return { asset_type: inferredType, asset_id: upper };
    }
    return {
      asset_type: inferredType,
      asset_id: inferredType === 'crypto' ? assetId : upper,
    };
  },

  async _getYahooAssetDetails(ticker: string, assetType: string): Promise<MarketAssetItem> {
    const chart = await fetchYahooChart(ticker, '7d', '1d');
    const known = KNOWN_META[ticker];
    if (!chart) {
      return {
        id: ticker,
        name: known?.name || ticker,
        ticker,
        current_price: 0,
        market_cap: known?.approxMarketCap || 0,
        volume_24h: 0,
        change_24h: 0,
        icon: STOCK_ICONS[assetType] || '📈',
        asset_type: assetType,
      };
    }

    const meta = chart.meta || {};
    const quotes = chart.indicators?.quote?.[0];
    const closes = (quotes?.close || []).filter((c): c is number => typeof c === 'number' && !Number.isNaN(c));
    const volumes = (quotes?.volume || []).filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));

    const currentPrice = closes.length > 0 ? closes[closes.length - 1] : Number(meta.regularMarketPrice || 0);
    const prevClose =
      closes.length > 1
        ? closes[closes.length - 2]
        : Number(meta.chartPreviousClose || meta.previousClose || currentPrice);
    const change = prevClose ? ((currentPrice - prevClose) / prevClose) * 100 : 0;
    const volume = volumes.length > 0 ? volumes[volumes.length - 1] : Number(meta.regularMarketVolume || 0);

    return {
      id: ticker,
      name: meta.longName || meta.shortName || known?.name || ticker,
      ticker,
      current_price: currentPrice,
      market_cap: known?.approxMarketCap || 0,
      volume_24h: volume,
      change_24h: change,
      icon: STOCK_ICONS[assetType] || '📈',
      asset_type: assetType,
    };
  },

  async _getYahooHistory(ticker: string, days = 7): Promise<PriceHistoryPoint[]> {
    const range =
      days >= 200 ? '1y' : days >= 150 ? '6mo' : days >= 60 ? '3mo' : days >= 30 ? '1mo' : '7d';
    const chart = await fetchYahooChart(ticker, range, '1d');
    if (!chart) return [];

    const timestamps = chart.timestamp || [];
    const quote = chart.indicators?.quote?.[0] || {};
    const opens = quote.open || [];
    const highs = quote.high || [];
    const lows = quote.low || [];
    const closes = quote.close || [];
    const volumes = quote.volume || [];

    const history: PriceHistoryPoint[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const c = closes[i];
      if (typeof c !== 'number' || Number.isNaN(c)) continue;
      history.push({
        date: formatChartDate(timestamps[i] * 1000, false),
        price: Number(c),
        open: typeof opens[i] === 'number' ? Number(opens[i]) : c,
        high: typeof highs[i] === 'number' ? Number(highs[i]) : c,
        low: typeof lows[i] === 'number' ? Number(lows[i]) : c,
        volume: typeof volumes[i] === 'number' ? Number(volumes[i]) : 0,
      });
    }
    return history;
  },

  async getRelativeStrength(
    assetType: string,
    assetId: string,
    assetHistory: PriceHistoryPoint[]
  ): Promise<RelativeStrengthInfo | null> {
    if (assetHistory.length < 15) return null;
    const normType = (assetType || 'crypto').toLowerCase();
    const idLower = (assetId || '').toLowerCase();
    const isNonBtcCrypto = normType === 'crypto' && idLower !== 'bitcoin' && idLower !== 'btc';
    const isBtc = normType === 'crypto' && (idLower === 'bitcoin' || idLower === 'btc');

    if (normType === 'index' && assetId === '^GSPC') return null;

    const benchmarkLabel = isNonBtcCrypto ? 'BTC' : 'S&P 500';
    const lookbackBars = normType === 'crypto' ? 30 : 21;
    const sliceLen = Math.min(lookbackBars, assetHistory.length - 1);
    if (sliceLen < 7) return null;

    const endPx = assetHistory[assetHistory.length - 1].price;
    const startPx = assetHistory[assetHistory.length - 1 - sliceLen].price;
    if (!startPx || !endPx) return null;
    const assetRet = ((endPx - startPx) / startPx) * 100;

    const cacheKey = isNonBtcCrypto ? 'bench_ret_btc_30d' : 'bench_ret_sp500_30d';
    let benchRet = marketCache.get<number>(cacheKey);
    if (benchRet === null) {
      const benchHist = isNonBtcCrypto
        ? await CryptoDataProvider.getPriceHistory('bitcoin', 45)
        : await MultiAssetDataProvider._getYahooHistory('^GSPC', 45);
      const bBars = isNonBtcCrypto ? 30 : 21;
      if (benchHist.length >= 10) {
        const bStartIdx = Math.max(0, benchHist.length - 1 - Math.min(bBars, benchHist.length - 1));
        const bStart = benchHist[bStartIdx].price;
        const bEnd = benchHist[benchHist.length - 1].price;
        if (bStart > 0 && bEnd > 0) {
          benchRet = ((bEnd - bStart) / bStart) * 100;
          marketCache.set(cacheKey, benchRet, 3600);
        }
      }
    }

    if (benchRet === null) return null;
    const spread = assetRet - benchRet;
    const status: RelativeStrengthInfo['status'] =
      spread >= 2.0 ? 'OUTPERFORM' : spread <= -2.0 ? 'UNDERPERFORM' : 'INLINE';

    // Suppress unused variable warning for isBtc (used conceptually: BTC also compares vs S&P 500)
    void isBtc;

    return {
      benchmark: benchmarkLabel,
      asset_return_30d: Number(assetRet.toFixed(2)),
      benchmark_return_30d: Number(benchRet.toFixed(2)),
      spread_pct: Number(spread.toFixed(2)),
      status,
    };
  },

  async getTopAssets(assetType = 'crypto', limit = 10): Promise<MarketAssetItem[]> {
    const normalizedType = (assetType || 'crypto').toLowerCase();
    if (normalizedType === 'crypto') {
      return CryptoDataProvider.getTopAssets(limit);
    }

    const tickers = (DEFAULT_WATCHLIST[normalizedType] || []).slice(0, limit);
    const assets = await Promise.all(
      tickers.map((t) => MultiAssetDataProvider._getYahooAssetDetails(t, normalizedType))
    );

    if (normalizedType === 'commodity') {
      return assets.sort((a, b) => Math.abs(b.change_24h) - Math.abs(a.change_24h));
    }

    if (normalizedType === 'stock' || normalizedType === 'index') {
      const relevance = (item: MarketAssetItem) => {
        const cap = Math.max(0, item.market_cap || 0);
        const vol = Math.max(0, item.volume_24h || 0);
        const chg = Math.abs(item.change_24h || 0);
        return Math.log10(cap + 1) * 0.55 + Math.log10(vol + 1) * 0.3 + chg * 0.15;
      };
      return assets.sort((a, b) => relevance(b) - relevance(a));
    }

    return assets;
  },

  async getGlobalMarketData(assetType = 'crypto') {
    const normalizedType = (assetType || 'crypto').toLowerCase();
    if (normalizedType === 'crypto') {
      const crypto = await CryptoDataProvider.getGlobalMarketData();
      const fg = crypto.fear_greed_index || 50;
      const fgColor = fg > 50 ? 'GREEN_400' : fg < 40 ? 'RED_400' : 'AMBER_400';
      return {
        asset_type: 'crypto',
        cards: [
          {
            title: 'Market Cap',
            value: crypto.total_market_cap,
            subtitle: 'Global',
            icon: 'PIE_CHART',
            color: 'BLUE_400',
            format: 'currency_trillion',
          },
          {
            title: 'Volume 24h',
            value: crypto.total_volume_24h,
            subtitle: 'Total',
            icon: 'BAR_CHART',
            color: 'PURPLE_400',
            format: 'currency_billion',
          },
          {
            title: 'BTC Dom',
            value: crypto.btc_dominance,
            subtitle: 'Market Share',
            icon: 'CURRENCY_BITCOIN',
            color: 'ORANGE_400',
            format: 'percent',
          },
          {
            title: 'Fear & Greed',
            value: fg,
            subtitle: crypto.fear_greed_label,
            icon: 'LOCAL_FIRE_DEPARTMENT',
            color: fgColor,
            format: 'integer',
          },
        ],
      };
    }

    const assets = await MultiAssetDataProvider.getTopAssets(normalizedType, 10);
    if (!assets.length) {
      return {
        asset_type: normalizedType,
        cards: [
          { title: 'Market Cap', value: 0, subtitle: 'No data', icon: 'PIE_CHART', color: 'BLUE_400', format: 'currency_trillion' },
          { title: 'Volume', value: 0, subtitle: 'No data', icon: 'BAR_CHART', color: 'PURPLE_400', format: 'currency_billion' },
          { title: 'Leader Move', value: 0, subtitle: 'No data', icon: 'SHOW_CHART', color: 'AMBER_400', format: 'percent_signed' },
          { title: 'Breadth', value: 0, subtitle: 'No data', icon: 'INSIGHTS', color: 'GREY_400', format: 'integer' },
        ],
      };
    }

    const marketCaps = assets.map((a) => a.market_cap || 0);
    const volumes = assets.map((a) => a.volume_24h || 0);
    const changes = assets.map((a) => a.change_24h || 0);
    const totalCap = marketCaps.reduce((s, v) => s + v, 0);
    const totalVol = volumes.reduce((s, v) => s + v, 0);
    const avgChange = changes.reduce((s, v) => s + v, 0) / changes.length;

    let leaderIdx = 0;
    for (let i = 1; i < changes.length; i++) {
      if (Math.abs(changes[i]) > Math.abs(changes[leaderIdx])) leaderIdx = i;
    }
    const leader = assets[leaderIdx];
    const leaderChange = changes[leaderIdx];
    const positives = changes.filter((c) => c >= 0).length;
    const breadthPct = Math.round((positives / changes.length) * 100);
    const concentration = totalCap > 0 ? (Math.max(...marketCaps) / totalCap) * 100 : 0;
    const sentimentIndex = 50 + Math.max(-40, Math.min(40, avgChange * 2.5));

    if (normalizedType === 'stock') {
      return {
        asset_type: 'stock',
        cards: [
          { title: 'Market Cap', value: totalCap, subtitle: 'Selected Basket', icon: 'PIE_CHART', color: 'BLUE_400', format: 'currency_trillion' },
          { title: 'Volume', value: totalVol, subtitle: 'Session Proxy', icon: 'BAR_CHART', color: 'PURPLE_400', format: 'currency_billion' },
          { title: 'Concentration', value: concentration, subtitle: 'Top Weight', icon: 'DONUT_SMALL', color: 'ORANGE_400', format: 'percent' },
          {
            title: 'Risk Mood',
            value: sentimentIndex,
            subtitle: 'Breadth + Move',
            icon: 'PSYCHOLOGY',
            color: sentimentIndex >= 55 ? 'GREEN_400' : sentimentIndex <= 45 ? 'RED_400' : 'AMBER_400',
            format: 'integer',
          },
        ],
      };
    }

    if (normalizedType === 'index') {
      return {
        asset_type: 'index',
        cards: [
          { title: 'Aggregate Cap', value: totalCap, subtitle: 'Index Basket', icon: 'PIE_CHART', color: 'BLUE_400', format: 'currency_trillion' },
          { title: 'Volume Proxy', value: totalVol, subtitle: 'Index Components', icon: 'BAR_CHART', color: 'PURPLE_400', format: 'currency_billion' },
          {
            title: 'Leader Move',
            value: leaderChange,
            subtitle: leader.ticker || 'Leader',
            icon: 'SHOW_CHART',
            color: leaderChange >= 0 ? 'GREEN_400' : 'RED_400',
            format: 'percent_signed',
          },
          {
            title: 'Breadth',
            value: breadthPct,
            subtitle: 'Advancers',
            icon: 'INSIGHTS',
            color: breadthPct >= 55 ? 'GREEN_400' : breadthPct <= 45 ? 'RED_400' : 'AMBER_400',
            format: 'percent',
          },
        ],
      };
    }

    return {
      asset_type: 'commodity',
      cards: [
        {
          title: 'Basket Value',
          value: assets.reduce((s, a) => s + (a.current_price || 0), 0),
          subtitle: 'Tracked Futures',
          icon: 'PIE_CHART',
          color: 'BLUE_400',
          format: 'currency',
        },
        { title: 'Volume Proxy', value: totalVol, subtitle: 'Session Total', icon: 'BAR_CHART', color: 'PURPLE_400', format: 'currency_billion' },
        {
          title: 'Top Mover',
          value: leaderChange,
          subtitle: leader.ticker || 'Leader',
          icon: 'SHOW_CHART',
          color: leaderChange >= 0 ? 'GREEN_400' : 'RED_400',
          format: 'percent_signed',
        },
        {
          title: 'Momentum',
          value: 50 + Math.max(-40, Math.min(40, avgChange * 3.0)),
          subtitle: 'Basket Average',
          icon: 'SPEED',
          color: avgChange > 0 ? 'GREEN_400' : avgChange < 0 ? 'RED_400' : 'AMBER_400',
          format: 'integer',
        },
      ],
    };
  },

  async getAssetDetails(assetId: string, assetType = 'crypto') {
    const resolved = MultiAssetDataProvider.resolveAsset(assetId, assetType);
    if (resolved.asset_type === 'crypto') {
      return CryptoDataProvider.getAssetDetails(resolved.asset_id);
    }
    return MultiAssetDataProvider._getYahooAssetDetails(resolved.asset_id, resolved.asset_type);
  },

  async getPriceHistory(assetId: string, assetType = 'crypto', days = 7): Promise<PriceHistoryPoint[]> {
    const resolved = MultiAssetDataProvider.resolveAsset(assetId, assetType);
    if (resolved.asset_type === 'crypto') {
      return CryptoDataProvider.getPriceHistory(resolved.asset_id, days);
    }
    return MultiAssetDataProvider._getYahooHistory(resolved.asset_id, days);
  },

  async getDiscoveryAssets(
    assetType = 'crypto',
    mode: 'trending' | 'most_traded' | 'movers' = 'trending'
  ): Promise<MarketAssetItem[]> {
    const normType = (assetType || 'crypto').toLowerCase();
    const parseCompactStr = (raw?: string | number): number => {
      if (typeof raw === 'number') return raw;
      if (!raw) return 0;
      const cleaned = String(raw).replace(/[^0-9.-]/g, '');
      return Number(cleaned) || 0;
    };

    if (normType === 'crypto') {
      if (mode === 'trending') {
        const res = await CryptoDataProvider.fetchJson<{
          coins?: Array<{
            item?: {
              id?: string;
              name?: string;
              symbol?: string;
              small?: string;
              thumb?: string;
              data?: {
                price?: number;
                market_cap?: string;
                total_volume?: string;
                price_change_percentage_24h?: { usd?: number };
              };
            };
          }>;
        }>(`${CryptoDataProvider.COINGECKO_BASE_URL}/search/trending`);
        const coins = (res?.coins || [])
          .map((c) => c.item)
          .filter((it): it is NonNullable<typeof it> => Boolean(it?.id))
          .slice(0, 12);
        if (coins.length > 0) {
          return coins.map((c) => ({
            id: c.id || '',
            name: c.name || c.id || '',
            ticker: (c.symbol || '').toUpperCase(),
            current_price: Number(c.data?.price || 0),
            market_cap: parseCompactStr(c.data?.market_cap),
            volume_24h: parseCompactStr(c.data?.total_volume),
            change_24h: Number(c.data?.price_change_percentage_24h?.usd || 0),
            icon: c.small || c.thumb || '🪙',
            asset_type: 'crypto',
          }));
        }
      }

      if (mode === 'most_traded') {
        const data = await CryptoDataProvider.fetchJson<
          Array<{
            id?: string;
            name?: string;
            symbol?: string;
            current_price?: number;
            market_cap?: number;
            total_volume?: number;
            price_change_percentage_24h?: number;
            image?: string;
          }>
        >(`${CryptoDataProvider.COINGECKO_BASE_URL}/coins/markets`, {
          vs_currency: 'usd',
          order: 'volume_desc',
          per_page: 20,
          page: 1,
          sparkline: 'false',
        });
        if (Array.isArray(data) && data.length > 0) {
          const stableIds = new Set(['tether', 'usd-coin', 'first-digital-usd', 'dai', 'ethena-usde', 'usds']);
          return data
            .filter((c) => c.id && !stableIds.has(c.id))
            .slice(0, 12)
            .map((c) => ({
              id: c.id || '',
              name: c.name || '',
              ticker: (c.symbol || '').toUpperCase(),
              current_price: Number(c.current_price || 0),
              market_cap: Number(c.market_cap || 0),
              volume_24h: Number(c.total_volume || 0),
              change_24h: Number(c.price_change_percentage_24h || 0),
              icon: c.image || '🪙',
              asset_type: 'crypto',
            }));
        }
      }

      // 'movers' (or fallback)
      const data = await CryptoDataProvider.fetchJson<
        Array<{
          id?: string;
          name?: string;
          symbol?: string;
          current_price?: number;
          market_cap?: number;
          total_volume?: number;
          price_change_percentage_24h?: number;
          image?: string;
        }>
      >(`${CryptoDataProvider.COINGECKO_BASE_URL}/coins/markets`, {
        vs_currency: 'usd',
        order: 'market_cap_desc',
        per_page: 45,
        page: 1,
        sparkline: 'false',
      });
      if (Array.isArray(data) && data.length > 0) {
        return data
          .filter((c) => c.id)
          .sort((a, b) => Math.abs(Number(b.price_change_percentage_24h || 0)) - Math.abs(Number(a.price_change_percentage_24h || 0)))
          .slice(0, 12)
          .map((c) => ({
            id: c.id || '',
            name: c.name || '',
            ticker: (c.symbol || '').toUpperCase(),
            current_price: Number(c.current_price || 0),
            market_cap: Number(c.market_cap || 0),
            volume_24h: Number(c.total_volume || 0),
            change_24h: Number(c.price_change_percentage_24h || 0),
            icon: c.image || '🪙',
            asset_type: 'crypto',
          }));
      }
      return CryptoDataProvider.getTopAssets(10);
    }

    if (normType === 'stock') {
      interface YahooScreenerQuote {
        symbol?: string;
        longName?: string;
        shortName?: string;
        regularMarketPrice?: number;
        regularMarketChangePercent?: number;
        regularMarketVolume?: number;
        marketCap?: number;
        quoteType?: string;
      }

      const fetchYahooScreener = async (scrId: string): Promise<MarketAssetItem[]> => {
        try {
          const url = `https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved?scrIds=${encodeURIComponent(scrId)}&count=15`;
          const res = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
            signal: AbortSignal.timeout(6000),
          });
          if (!res.ok) return [];
          const json = (await res.json()) as { finance?: { result?: Array<{ quotes?: YahooScreenerQuote[] }> } };
          const quotes = json.finance?.result?.[0]?.quotes || [];
          return quotes
            .filter((q) => q.symbol && !q.symbol.includes('-USD') && !q.symbol.startsWith('^'))
            .slice(0, 12)
            .map((q) => ({
              id: q.symbol || '',
              name: q.longName || q.shortName || q.symbol || '',
              ticker: q.symbol || '',
              current_price: Number(q.regularMarketPrice || 0),
              market_cap: Number(q.marketCap || 0),
              volume_24h: Number(q.regularMarketVolume || 0),
              change_24h: Number(q.regularMarketChangePercent || 0),
              icon: STOCK_ICONS.stock,
              asset_type: 'stock',
            }));
        } catch {
          return [];
        }
      };

      if (mode === 'most_traded') {
        const items = await fetchYahooScreener('most_actives');
        if (items.length > 0) return items;
      } else if (mode === 'movers') {
        const items = await fetchYahooScreener('day_gainers');
        if (items.length > 0) return items;
      } else {
        // 'trending': Yahoo Finance Trending US tickers
        try {
          const url = 'https://query1.finance.yahoo.com/v1/finance/trending/US?count=18';
          const res = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
            signal: AbortSignal.timeout(5000),
          });
          if (res.ok) {
            const json = (await res.json()) as {
              finance?: { result?: Array<{ quotes?: Array<{ symbol?: string }> }> };
            };
            const syms = (json.finance?.result?.[0]?.quotes || [])
              .map((q) => q.symbol || '')
              .filter((s) => s && !s.includes('-USD') && !s.startsWith('^') && !s.includes('=F'))
              .slice(0, 10);
            if (syms.length > 0) {
              const details = await Promise.all(
                syms.map((s) => MultiAssetDataProvider._getYahooAssetDetails(s, 'stock'))
              );
              const valid = details.filter((d) => d.current_price > 0);
              if (valid.length > 0) return valid;
            }
          }
        } catch {
          // fallback to screener
        }
        const fallback = await fetchYahooScreener('most_actives');
        if (fallback.length > 0) return fallback;
      }
      return MultiAssetDataProvider.getTopAssets('stock', 10);
    }

    // 'index' or 'commodity': expanded global catalog with live prices
    const catalog =
      normType === 'index' ? DISCOVERY_CATALOG.index : DISCOVERY_CATALOG.commodity;
    const items = await Promise.all(
      catalog.map((t) => MultiAssetDataProvider._getYahooAssetDetails(t, normType))
    );
    const valid = items.filter((it) => it.current_price > 0);
    if (mode === 'most_traded') {
      return valid.sort((a, b) => (b.volume_24h || 0) - (a.volume_24h || 0));
    }
    if (mode === 'movers') {
      return valid.sort((a, b) => Math.abs(b.change_24h || 0) - Math.abs(a.change_24h || 0));
    }
    return valid;
  },

  async searchAssets(
    rawQuery: string,
    filterAssetType?: string
  ): Promise<Array<{ id: string; name: string; ticker: string; asset_type: string; icon: string }>> {
    const q = (rawQuery || '').trim();
    if (!q) return [];
    const key = q.toLowerCase();
    const normFilter = filterAssetType ? filterAssetType.toLowerCase() : '';
    const results: Array<{ id: string; name: string; ticker: string; asset_type: string; icon: string }> = [];
    const seen = new Set<string>();

    const pushUnique = (item: { id: string; name: string; ticker: string; asset_type: string; icon: string }) => {
      if (normFilter && item.asset_type.toLowerCase() !== normFilter) return;
      const k = `${item.asset_type}:${item.id.toLowerCase()}`;
      if (!seen.has(k)) {
        seen.add(k);
        results.push(item);
      }
    };

    if (key in INSTRUMENT_ALIASES) {
      const [aType, aId] = INSTRUMENT_ALIASES[key];
      pushUnique({
        id: aId,
        name: KNOWN_META[aId]?.name || aId.toUpperCase(),
        ticker: aId.toUpperCase(),
        asset_type: aType,
        icon: STOCK_ICONS[aType] || '📈',
      });
    }

    const fetchYahoo = normFilter !== 'crypto';
    const fetchCg = !normFilter || normFilter === 'crypto';

    const [yahooRes, cgRes] = await Promise.all([
      fetchYahoo
        ? (async () => {
            try {
              const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0`;
              const res = await fetch(url, {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
                signal: AbortSignal.timeout(4000),
              });
              if (!res.ok) return [];
              const json = (await res.json()) as {
                quotes?: Array<{ symbol?: string; shortname?: string; longname?: string; quoteType?: string }>;
              };
              return json.quotes || [];
            } catch {
              return [];
            }
          })()
        : Promise.resolve([]),
      fetchCg
        ? CryptoDataProvider.fetchJson<{
            coins?: Array<{ id?: string; name?: string; symbol?: string; thumb?: string }>;
          }>(`${CryptoDataProvider.COINGECKO_BASE_URL}/search`, { query: q })
        : Promise.resolve(null),
    ]);

    for (const quote of yahooRes) {
      if (!quote.symbol) continue;
      const qt = (quote.quoteType || '').toUpperCase();
      if (qt === 'CRYPTOCURRENCY') continue;
      const mappedType =
        qt === 'INDEX' || quote.symbol.startsWith('^')
          ? 'index'
          : qt === 'FUTURE' || quote.symbol.includes('=F')
            ? 'commodity'
            : 'stock';
      pushUnique({
        id: quote.symbol,
        name: quote.shortname || quote.longname || quote.symbol,
        ticker: quote.symbol,
        asset_type: mappedType,
        icon: STOCK_ICONS[mappedType] || '📈',
      });
    }

    for (const coin of (cgRes?.coins || []).slice(0, 6)) {
      if (!coin.id) continue;
      pushUnique({
        id: coin.id,
        name: coin.name || coin.id,
        ticker: (coin.symbol || coin.id).toUpperCase(),
        asset_type: 'crypto',
        icon: coin.thumb || '🪙',
      });
    }

    return results.slice(0, 10);
  },
};

interface PolymarketRawMarket {
  question?: string;
  description?: string;
  active?: boolean;
  closed?: boolean;
  end_date_iso?: string;
  endDate?: string;
  volume24hr?: number | string;
  volume_24h?: number | string;
  volumeNum?: number | string;
  volume?: number | string;
  tokens?: Array<{ outcome?: string; price?: number | string; winner?: boolean }>;
  outcomes?: string[];
  outcomePrices?: Array<number | string>;
  outcome_prices?: Record<string, string | number>;
}

const POLY_MACRO_KEYWORDS = [
  'economy', 'inflation', 'interest rate', 'fed ', 'fed\'s', 'federal reserve',
  'rate cut', 'rate hike', 'fomc', 'recession', 'gdp', 'unemployment', 'cpi',
  'treasury', 'bond', 'yield', 'tariff', 'stock market', 'sp500', 's&p 500',
  'nasdaq', 'dow jones', 'russell', 'vix', 'gold', 'silver', 'crude oil', 'wti',
];

const POLY_CRYPTO_KEYWORDS = [
  'crypto', 'bitcoin', 'btc', 'ethereum', 'eth', 'solana', 'sol ', 'xrp',
  'dogecoin', 'memecoin', 'airdrop', 'defi', 'stablecoin', 'arbitrum', 'token', 'market cap',
];

const POLY_EXCLUDE_KEYWORDS = [
  'ncaab', 'nba', 'nhl', 'nfl', 'mlb', 'ufc', 'vs.', 'eagles', 'devils', 'clippers', 'heat',
  'cavs', 'bruins', 'jets', 'hawks', 'wizards', 'magic', 'globes', 'oscars',
  'grammys', 'award', 'actress', 'actor', 'presidential', 'election', 'mayoral',
  'nomination', 'mugshot', 'trump', 'biden', 'haley', 'youngkin', 'newsom',
  'hunter biden', '[new market]', 'awefawefawef', 'test', 'demo', 'gta vi', 'eurovision',
];

export const PolymarketProvider = {
  CLOB_API_URL: 'https://clob.polymarket.com/markets',

  _scoreMarket(
    m: PolymarketRawMarket,
    assetLower: string,
    tickerLower: string,
    assetType: string
  ): { score: number; question: string; oddsText: string } | null {
    const question = String(m.question || m.description || '').trim();
    if (!question) return null;
    if (m.closed || !m.active) return null;
    const qLower = question.toLowerCase();

    if (POLY_EXCLUDE_KEYWORDS.some((ex) => qLower.includes(ex))) return null;

    // Extract & validate token probabilities (discard 0%/0% dead or 100%/0% settled markets)
    const parsedPcts: number[] = [];
    let oddsText = '';
    if (Array.isArray(m.tokens) && m.tokens.length > 0) {
      const parts: string[] = [];
      for (const t of m.tokens.slice(0, 2)) {
        const num = Number(t.price);
        if (Number.isFinite(num)) {
          const pct = Math.round(num * 100);
          parsedPcts.push(pct);
          parts.push(`${t.outcome || 'Outcome'}: ${pct}%`);
        }
      }
      oddsText = parts.join(' / ');
    } else if (m.outcome_prices && typeof m.outcome_prices === 'object') {
      const yes = Number(m.outcome_prices.Yes ?? m.outcome_prices.yes);
      if (Number.isFinite(yes)) {
        const pct = Math.round(yes <= 1 ? yes * 100 : yes);
        parsedPcts.push(pct, 100 - pct);
        oddsText = `Yes: ${pct}% / No: ${100 - pct}%`;
      }
    } else if (Array.isArray(m.outcomes) && Array.isArray(m.outcomePrices)) {
      const parts: string[] = [];
      m.outcomes.slice(0, 2).forEach((o, idx) => {
        const raw = Number(m.outcomePrices?.[idx]);
        if (Number.isFinite(raw)) {
          const pct = Math.round(raw <= 1 ? raw * 100 : raw);
          parsedPcts.push(pct);
          parts.push(`${o}: ${pct}%`);
        }
      });
      oddsText = parts.join(' / ');
    }

    if (!oddsText || parsedPcts.length === 0) return null;
    // Discard dead/illiquid 0%/0% markets and resolved 100%/0% markets
    if (parsedPcts.every((p) => p <= 1)) return null;
    if (Math.max(...parsedPcts) >= 99) return null;

    // Asset matching (word-boundary safe for short tickers)
    const assetClean = assetLower.replace(/\b(corporation|corp|inc\.?|ltd\.?|futures|index|spot)\b/g, '').trim();
    const matchesAssetName = Boolean(assetClean.length >= 3 && qLower.includes(assetClean));
    const matchesTicker =
      Boolean(tickerLower.length >= 3 && !tickerLower.startsWith('^') && !tickerLower.includes('=')) &&
      new RegExp(`\\b${tickerLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(question);
    const matchesAsset = matchesAssetName || matchesTicker;

    const matchesMacro = POLY_MACRO_KEYWORDS.some((kw) => qLower.includes(kw));
    const matchesCrypto = POLY_CRYPTO_KEYWORDS.some((kw) => qLower.includes(kw));

    const normType = (assetType || 'crypto').toLowerCase();
    if (normType === 'crypto') {
      if (!matchesAsset && !matchesCrypto && !matchesMacro) return null;
    } else {
      // Non-crypto (stocks, indices, commodities): reject crypto-specific markets unless asset itself matches
      if (matchesCrypto && !matchesAsset) return null;
      if (!matchesAsset && !matchesMacro) return null;
    }

    let score = 100;
    if (matchesAsset) score += 120;
    else if (matchesMacro) score += 30;

    const vol24 = Number(m.volume24hr || m.volume_24h || 0) || 0;
    const volTotal = Number(m.volumeNum || m.volume || 0) || 0;
    score += Math.min(vol24 / 1000, 25) + Math.min(volTotal / 100000, 10);

    const endRaw = m.end_date_iso || m.endDate;
    if (endRaw) {
      const endMs = Date.parse(endRaw);
      if (!Number.isNaN(endMs)) {
        if (endMs < Date.now() - 24 * 60 * 60 * 1000) return null; // already expired
        const daysLeft = (endMs - Date.now()) / (1000 * 60 * 60 * 24);
        if (daysLeft <= 60) score += 25;
        else if (daysLeft <= 180) score += 15;
      }
    }

    return { score, question, oddsText };
  },

  async getStructuredOdds(
    assetName: string,
    assetType = 'crypto',
    ticker = ''
  ): Promise<Array<{ question: string; odds: string }>> {
    const normType = (assetType || 'crypto').toLowerCase();
    const cacheKey = `poly_struct_v2_${normType}_${assetName.toLowerCase()}_${ticker.toLowerCase()}`;
    const cached = marketCache.get<Array<{ question: string; odds: string }>>(cacheKey);
    if (cached) return cached;

    let out: Array<{ question: string; odds: string }> = [];
    try {
      const res = await fetch(`${PolymarketProvider.CLOB_API_URL}?active=true&closed=false&order=desc`, {
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const json = (await res.json()) as PolymarketRawMarket[] | { data?: PolymarketRawMarket[] };
        const markets = Array.isArray(json) ? json : json.data || [];
        const assetLower = assetName.trim().toLowerCase();
        const tickerLower = ticker.trim().toLowerCase();
        out = markets
          .map((m) => PolymarketProvider._scoreMarket(m, assetLower, tickerLower, normType))
          .filter((x): x is { score: number; question: string; oddsText: string } => x !== null)
          .sort((a, b) => b.score - a.score)
          .slice(0, 3)
          .map((t) => ({ question: t.question, odds: t.oddsText }));
      }
    } catch {
      // ignore
    }

    marketCache.set(cacheKey, out, 10800);
    return out;
  },

  async getMarketOdds(assetName: string, assetType = 'crypto', ticker = ''): Promise<string> {
    const structured = await PolymarketProvider.getStructuredOdds(assetName, assetType, ticker);
    if (structured.length === 0) return 'Nema aktivnih relevantnih Polymarket tržišta.';
    return structured.slice(0, 2).map((t) => `'${t.question}' (${t.odds})`).join(' | ');
  },
};

export const PremiumNewsProvider = {
  SOURCES: {
    CoinDesk: 'https://www.coindesk.com/arc/outboundfeeds/rss/',
    TheBlock: 'https://www.theblock.co/rss.xml',
    CoinTelegraph: 'https://cointelegraph.com/rss',
  } as Record<string, string>,

  async getPremiumNews(assetName: string): Promise<Array<{ source: string; text: string; sentiment: string; link?: string; age_label?: string; pub_ts?: number }>> {
    const headlines: Array<{ source: string; text: string; sentiment: string; link?: string; age_label?: string; pub_ts?: number }> = [];
    const target = assetName.toLowerCase();

    await Promise.all(
      Object.entries(PremiumNewsProvider.SOURCES).map(async ([sourceName, url]) => {
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
          if (!res.ok) return;
          const xml = await res.text();
          const items = extractRssItems(xml, 5);
          for (const item of items) {
            if (item.title.toLowerCase().includes(target)) {
              headlines.push({
                source: sourceName,
                text: item.title,
                sentiment: 'neutral',
                link: item.link,
                age_label: item.age_label,
                pub_ts: item.pub_ts,
              });
            }
          }
        } catch {
          // ignore
        }
      })
    );

    return headlines;
  },
};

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

function computeFullIndicators(history: PriceHistoryPoint[]): Record<string, number | null> {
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

  // ATR(14)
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

  // RVOL (last bar volume vs 20-day average)
  let rvol: number | null = null;
  const volSlice20 = volumes.slice(-21, -1).filter((v) => v > 0);
  const latestVol = volumes[n - 1] > 0 ? volumes[n - 1] : n >= 2 ? volumes[n - 2] : 0;
  if (volSlice20.length >= 10 && latestVol > 0) {
    const avgVol20 = volSlice20.reduce((a, b) => a + b, 0) / volSlice20.length;
    if (avgVol20 > 0) rvol = Number((latestVol / avgVol20).toFixed(2));
  }

  // OBV 10-day accumulation/distribution flow %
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

function deriveMarketRegimeContext(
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

export interface SwingTradeSetup {
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  horizon: string;
  entry_ref: number;
  entry_low: number;
  entry_high: number;
  stop_loss: number;
  target_1: number;
  target_2: number;
  risk_reward: number;
  rr_entry_low?: number;
  rr_entry_high?: number;
  soft_invalidation?: number;
  atr14: number;
  atr_pct: number;
  support_level: number;
  resistance_level: number;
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

    // Align SHORT entryHigh strictly below nearest MA resistance used as soft invalidation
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
    // Align LONG/NEUTRAL entryLow strictly above nearest MA support used as soft invalidation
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
    atr14: Number(atr.toFixed(p < 1 ? 4 : 2)),
    atr_pct: atrPct,
    support_level: support,
    resistance_level: resistance,
  };
}

function getAssetClassPromptGuidelines(assetType: string, ticker: string, assetId: string): string {
  const norm = (assetType || 'crypto').toLowerCase();
  const tUpper = (ticker || '').trim().toUpperCase();
  const idLower = (assetId || '').trim().toLowerCase();
  const isBtc = norm === 'crypto' && (tUpper === 'BTC' || idLower === 'bitcoin' || idLower === 'btc');
  const isSp500 = norm === 'index' && (tUpper === '^GSPC' || tUpper === 'SPX' || idLower === '^gspc');

  if (norm === 'crypto') {
    return `**Specifične smernice za KRIPTO:**
- Obavezno protumači Binance Futures Funding Rate i Open Interest (proceni rizik od long/short squeeze-a; visok pozitivan funding uz rast cene = rizik od long squeeze-a, negativan funding = potencijal za short squeeze — nemoj samo prepisati brojke).
- Iskoristi L2 dubinu knjige naloga (bid/ask zidove) da potvrdiš zone podrške/otpora i upozori na 24/7 vikend volatilnost i šire ATR raspone.
- ${isBtc ? 'Za BTC tumači relativnu snagu u odnosu na šire rizično tržište (S&P 500) i institucionalni tok kapitala.' : 'Za altcoine tumači relativnu snagu u odnosu na BTC (dominacija Bitcoina i rotacija kapitala).'}`;
  }

  if (norm === 'index') {
    return `**Specifične smernice za INDEKSE:**
- Fokusiraj fundamentalnu sekciju na makro okruženje (kamatne stope, inflacija, prinosi obveznica, likvidnost i risk-on/risk-off sentiment), a ne na vesti pojedinačnih kompanija.
- ${isSp500 ? 'Ovo je referentni indeks (S&P 500) — oceni ukupnu širinu i zdravlje tržišta.' : 'Uporedi 30D relativnu snagu u odnosu na S&P 500 kako bi video da li ovaj indeks prednjači ili zaostaje globalno.'}
- Indeksi imaju niži ATR i manji šum od pojedinačnih akcija — probijanje SMA_50 ili SMA_200 tretiraj kao snažan sistemski signal za celo tržište i prilagodi veličinu pozicije.`;
  }

  if (norm === 'commodity' || norm === 'futures') {
    return `**Specifične smernice za ROBE / FUTURES:**
- Poveži kretanje cene sa snagom američkog dolara (DXY), realnim prinosima (posebno za zlato/metale), zalihama, sezonalnošću, OPEC/proizvodnim kvotama i geopolitičkim rizicima iz vesti.
- U sekciji o riziku obavezno naglasi prirodu futures ugovora (ugrađena poluga / leverage, rollover rizik i osetljivost na nagle makro i geopolitičke vesti).`;
  }

  return `**Specifične smernice za AKCIJE:**
- Proveri da li je detektovan earnings izveštaj ili važan korporativni događaj; ako jeste, obavezno upozori na **overnight gap rizik** (gde Stop-Loss može biti preskočen na otvaranju berze) i preporuči manju poziciju.
- Tumači fundamente iz vesti (marže, smernice/guidance, regulativa) zajedno sa 30D relativnom snagom u odnosu na S&P 500 kako bi razdvojio opšti pad/rast tržišta od specifične slabosti/snage same kompanije.`;
}

export const AIServiceProvider = {
  async getOrderBookZones(ticker: string): Promise<OrderBookZones | null> {
    const clean = ticker.toUpperCase();
    const symbol = clean.endsWith('USDT') ? clean : `${clean}USDT`;
    const cacheKey = `l2_zones_v1_${symbol}`;
    const cached = marketCache.get<OrderBookZones>(cacheKey);
    if (cached) return cached;

    const url = `https://api.binance.com/api/v3/depth?symbol=${encodeURIComponent(symbol)}&limit=200`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        bids?: Array<[string, string]>;
        asks?: Array<[string, string]>;
      };
      const bids = data.bids || [];
      const asks = data.asks || [];
      if (!bids.length || !asks.length) return null;

      const topBid = Number(bids[0][0]);
      const topAsk = Number(asks[0][0]);
      const mid = (topBid + topAsk) / 2;
      if (!mid || mid <= 0) return null;

      let bidUsd2 = 0;
      let bidUsd5 = 0;
      let askUsd2 = 0;
      let askUsd5 = 0;
      const step = Math.max(mid * 0.005, 1e-8);
      const bidBuckets = new Map<number, number>();
      const askBuckets = new Map<number, number>();

      for (const [pStr, qStr] of bids) {
        const p = Number(pStr);
        const q = Number(qStr);
        const usd = p * q;
        const dist = (mid - p) / mid;
        if (dist <= 0.02) bidUsd2 += usd;
        if (dist <= 0.05) bidUsd5 += usd;
        const bucket = Math.round(p / step) * step;
        bidBuckets.set(bucket, (bidBuckets.get(bucket) || 0) + usd);
      }

      for (const [pStr, qStr] of asks) {
        const p = Number(pStr);
        const q = Number(qStr);
        const usd = p * q;
        const dist = (p - mid) / mid;
        if (dist <= 0.02) askUsd2 += usd;
        if (dist <= 0.05) askUsd5 += usd;
        const bucket = Math.round(p / step) * step;
        askBuckets.set(bucket, (askBuckets.get(bucket) || 0) + usd);
      }

      let supPrice = topBid;
      let supUsd = 0;
      for (const [bp, busd] of bidBuckets.entries()) {
        if (busd > supUsd) {
          supUsd = busd;
          supPrice = bp;
        }
      }

      let resPrice = topAsk;
      let resUsd = 0;
      for (const [ap, ausd] of askBuckets.entries()) {
        if (ausd > resUsd) {
          resUsd = ausd;
          resPrice = ap;
        }
      }

      const denom = bidUsd2 + askUsd2;
      const imbalance2 = denom > 0 ? Number((((bidUsd2 - askUsd2) / denom) * 100).toFixed(1)) : 0;
      const dec = mid < 1 ? 4 : 2;
      const summary = `L2 DUBINA (${clean}, ±2%): Bid ${formatCompactUsd(bidUsd2)} vs Ask ${formatCompactUsd(askUsd2)} (Imbalans ${imbalance2 >= 0 ? '+' : ''}${imbalance2}%). Support zid: $${supPrice.toFixed(dec)} (${formatCompactUsd(supUsd)}) · Resistance zid: $${resPrice.toFixed(dec)} (${formatCompactUsd(resUsd)}).`;

      const zones: OrderBookZones = {
        mid_price: Number(mid.toFixed(dec)),
        bid_usd_2pct: Math.round(bidUsd2),
        ask_usd_2pct: Math.round(askUsd2),
        bid_usd_5pct: Math.round(bidUsd5),
        ask_usd_5pct: Math.round(askUsd5),
        imbalance_2pct: imbalance2,
        support_wall_price: Number(supPrice.toFixed(dec)),
        support_wall_usd: Math.round(supUsd),
        resistance_wall_price: Number(resPrice.toFixed(dec)),
        resistance_wall_usd: Math.round(resUsd),
        summary,
      };
      marketCache.set(cacheKey, zones, 60);
      return zones;
    } catch {
      return null;
    }
  },

  async getOrderBookWalls(ticker: string): Promise<string> {
    const zones = await AIServiceProvider.getOrderBookZones(ticker);
    return zones ? zones.summary : 'L2 Order Book trenutno nije dostupan.';
  },

  async getBinanceFuturesMetrics(ticker: string): Promise<BinanceFuturesMetrics | null> {
    const clean = ticker.toUpperCase();
    const symbol = clean.endsWith('USDT') ? clean : `${clean}USDT`;
    const cacheKey = `futures_v1_${symbol}`;
    const cached = marketCache.get<BinanceFuturesMetrics>(cacheKey);
    if (cached) return cached;

    try {
      const [premRes, oiRes] = await Promise.all([
        fetch(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(symbol)}`, {
          signal: AbortSignal.timeout(3500),
        }),
        fetch(`https://fapi.binance.com/fapi/v1/openInterest?symbol=${encodeURIComponent(symbol)}`, {
          signal: AbortSignal.timeout(3500),
        }),
      ]);
      if (!premRes.ok || !oiRes.ok) return null;
      const prem = (await premRes.json()) as { markPrice?: string; lastFundingRate?: string };
      const oi = (await oiRes.json()) as { openInterest?: string };
      const markPrice = Number(prem.markPrice || 0);
      const fundingPct = Number(prem.lastFundingRate || 0) * 100;
      const openInterest = Number(oi.openInterest || 0);
      if (!markPrice || !openInterest) return null;

      const bias: BinanceFuturesMetrics['bias'] =
        fundingPct >= 0.04 ? 'LONG_CROWDED' : fundingPct <= -0.02 ? 'SHORT_CROWDED' : 'NEUTRAL';

      const metrics: BinanceFuturesMetrics = {
        symbol,
        funding_rate_pct: Number(fundingPct.toFixed(4)),
        mark_price: Number(markPrice.toFixed(markPrice < 1 ? 4 : 2)),
        open_interest: Number(openInterest.toFixed(2)),
        open_interest_usd: Math.round(openInterest * markPrice),
        bias,
      };
      marketCache.set(cacheKey, metrics, 120);
      return metrics;
    } catch {
      return null;
    }
  },

  async getNewsAndSentiment(assetName: string, assetType = 'crypto', ticker?: string) {
    const normType = (assetType || 'crypto').toLowerCase();
    const cleanTicker = (ticker || '').trim().toUpperCase();
    const cacheKey = `news_v6_${normType}_${(cleanTicker || assetName).toLowerCase()}`;
    const cached = marketCache.get<{
      overall_sentiment: number;
      sentiment_category: string;
      headlines: RssHeadlineItem[];
      earnings_alert: boolean;
      earnings_headline?: string;
    }>(cacheKey);
    if (cached) return cached;

    const suffixMap: Record<string, string> = {
      crypto: 'cryptocurrency price',
      stock: 'stock earnings market',
      index: 'stock market index',
      commodity: 'commodity futures price',
    };
    const suffix = suffixMap[normType] || 'market';
    const query = encodeURIComponent(`${assetName} ${suffix}`);
    const googleUrl = `https://news.google.com/rss/search?q=${query}&hl=en-US&gl=US&ceid=US:en`;
    const yahooRssUrl =
      normType !== 'crypto' && cleanTicker
        ? `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(cleanTicker)}&region=US&lang=en-US`
        : null;

    const positiveWords = [
      'surge', 'surges', 'jump', 'jumps', 'bull', 'bullish', 'gain', 'gains', 'buy', 'soar', 'soars',
      'adopt', 'adoption', 'rally', 'rallies', 'rise', 'rises', 'boost', 'boosts', 'record high', 'all-time high',
      'growth', 'beats', 'beat expectations', 'upgrade', 'upgraded', 'outperform', 'rebound', 'rebounds',
      'breakout', 'strong', 'profit', 'profits', 'tops', 'buyback', 'dividend hike', 'recovery',
    ];
    const negativeWords = [
      'crash', 'crashes', 'crashed', 'drop', 'drops', 'dropped', 'bear', 'bearish',
      'lose', 'loses', 'lost', 'loss', 'losses', 'sell', 'selloff', 'sell-off',
      'hack', 'hacked', 'scam', 'sue', 'sued', 'lawsuit', 'antitrust', 'investigation',
      'sec', 'fall', 'falls', 'fell', 'slump', 'slumps', 'slumped', 'miss', 'misses', 'missed',
      'recession', 'inflation', 'fear', 'fears', 'concern', 'concerns', 'warning', 'warns',
      'cut', 'cuts', 'layoff', 'layoffs', 'downgrade', 'downgraded', 'worst',
      'plunge', 'plunges', 'plunged', 'plummet', 'plummets', 'tumble', 'tumbles', 'tumbled',
      'sink', 'sinks', 'sank', 'rout', 'wipeout', 'weak', 'weakness', 'headwind', 'headwinds',
      'panic', 'crisis', 'underperform', 'decline', 'declines', 'declined', 'tanks', 'tanked',
      'slide', 'slides', 'slid', 'drawdown', 'trouble', 'pressure', 'pressured', 'threat',
      'delay', 'delays', 'delayed', 'breaks support', 'break support', 'off high', 'off its all-time high',
      'downturn', 'overvalued', 'ban', 'restriction', 'restrictions',
    ];
    const hasWord = (textLower: string, phrase: string): boolean => {
      const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${escaped}\\b`, 'i').test(textLower);
    };
    const earningsRegex = /\b(quarterly results|10-q|10-k|q[1-4]\s*(?:20\d\d|results|earnings|beat|miss)|reports?\s+(?:q[1-4]\s+)?earnings|upcoming earnings|ahead of earnings|earnings call|guidance|revenue beat)\b/i;
    const retrospectiveEarningsRegex = /\b(since last earnings|since earnings|after its latest earnings)\b/i;

    const rawItems: Array<{ title: string; link?: string; source?: string; pub_ts?: number; age_label?: string; defaultSource: string }> = [];
    await Promise.all([
      (async () => {
        try {
          const res = await fetch(googleUrl, { signal: AbortSignal.timeout(5000) });
          if (res.ok) {
            const xml = await res.text();
            for (const it of extractRssItems(xml, 8)) {
              rawItems.push({ ...it, defaultSource: 'Google News' });
            }
          }
        } catch {
          // ignore
        }
      })(),
      yahooRssUrl
        ? (async () => {
            try {
              const res = await fetch(yahooRssUrl, {
                headers: { 'User-Agent': 'Mozilla/5.0' },
                signal: AbortSignal.timeout(5000),
              });
              if (res.ok) {
                const xml = await res.text();
                for (const it of extractRssItems(xml, 8)) {
                  rawItems.push({ ...it, defaultSource: 'Yahoo Finance' });
                }
              }
            } catch {
              // ignore
            }
          })()
        : Promise.resolve(),
    ]);

    // Build relevance terms to filter out unrelated RSS ads/spam (e.g. generic bank panic clickbait)
    const cleanNameTerms = assetName
      .toLowerCase()
      .replace(/\b(corporation|corp\.?|inc\.?|ltd\.?|plc|group|holdings|futures|index|spot|class\s+[a-z])\b/g, ' ')
      .split(/[^a-z0-9&]+/)
      .filter((w) => w.length >= 3 && !['the', 'and', 'for', 'with'].includes(w));
    const aliasTerms: Record<string, string[]> = {
      '^GSPC': ['s&p', 'sp500', 'wall street', 'stocks'],
      '^DJI': ['dow', 'wall street', 'stocks'],
      '^IXIC': ['nasdaq', 'tech stocks', 'wall street'],
      'GC=F': ['gold', 'bullion'],
      'CL=F': ['oil', 'crude', 'wti', 'opec'],
      'SI=F': ['silver'],
    };
    const matchTerms = Array.from(
      new Set([
        ...cleanNameTerms,
        ...(cleanTicker && !cleanTicker.startsWith('^') && !cleanTicker.includes('=') && cleanTicker.length >= 2
          ? [cleanTicker.toLowerCase()]
          : []),
        ...(aliasTerms[cleanTicker] || []),
      ])
    );
    const spamClickbaitRegex = /\b(get your cash out|change passwords quickly|rolling outages|millionaire-maker|retire rich|secret stock)\b/i;

    // Deduplicate cross-source titles & sort newest first
    const seenKeys = new Set<string>();
    const deduped = rawItems
      .sort((a, b) => (b.pub_ts || 0) - (a.pub_ts || 0))
      .filter((it) => {
        if (spamClickbaitRegex.test(it.title)) return false;
        const norm = it.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 52);
        if (!norm || seenKeys.has(norm)) return false;
        seenKeys.add(norm);
        return true;
      });

    const onTopic = deduped.filter((it) => {
      const tl = it.title.toLowerCase();
      return matchTerms.some((term) => hasWord(tl, term));
    });
    const selectedItems = (onTopic.length >= 2 ? onTopic : deduped).slice(0, 10);

    const headlines: RssHeadlineItem[] = [];
    let weightedPos = 0;
    let weightedNeg = 0;
    let totalWeight = 0;
    let earningsAlert = false;
    let earningsHeadline: string | undefined;

    for (const item of selectedItems) {
      const lower = item.title.toLowerCase();
      const posHits = positiveWords.filter((w) => hasWord(lower, w)).length;
      const negHits = negativeWords.filter((w) => hasWord(lower, w)).length;
      let sentiment = 'neutral';
      if (negHits > posHits) sentiment = 'negative';
      else if (posHits > negHits) sentiment = 'positive';

      const ageHours = item.pub_ts ? (Date.now() - item.pub_ts) / (1000 * 60 * 60) : 999;
      const weight = ageHours <= 24 ? 2.0 : ageHours <= 72 ? 1.2 : 0.5;
      totalWeight += weight;
      if (sentiment === 'positive') weightedPos += weight;
      else if (sentiment === 'negative') weightedNeg += weight;

      if (
        normType === 'stock' &&
        ageHours <= 72 &&
        earningsRegex.test(item.title) &&
        !retrospectiveEarningsRegex.test(item.title)
      ) {
        earningsAlert = true;
        if (!earningsHeadline) earningsHeadline = item.title;
      }

      headlines.push({
        text: item.title,
        sentiment,
        link: item.link,
        source: item.source || item.defaultSource,
        age_label: item.age_label,
        pub_ts: item.pub_ts,
      });
    }

    if (!headlines.length) {
      headlines.push({ text: `Nema pronađenih vesti za ${assetName}.`, sentiment: 'neutral' });
    }

    const netRatio = totalWeight > 0 ? (weightedPos - weightedNeg) / totalWeight : 0;
    const score = Number(Math.max(0.1, Math.min(0.9, 0.5 + netRatio * 0.4)).toFixed(3));
    const cat = score > 0.58 ? 'POSITIVE' : score < 0.42 ? 'NEGATIVE' : 'NEUTRAL';

    const result = {
      overall_sentiment: score,
      sentiment_category: cat,
      headlines,
      earnings_alert: earningsAlert,
      earnings_headline: earningsHeadline,
    };
    marketCache.set(cacheKey, result, 14400);
    return result;
  },

  async getAssetTelemetry(assetId: string, assetType: string, assetName: string, ticker: string) {
    const resolved = MultiAssetDataProvider.resolveAsset(assetId || ticker, assetType);
    const [hist200, news, l2Zones, futures, polymarket, premiumNews] = await Promise.all([
      MultiAssetDataProvider.getPriceHistory(resolved.asset_id, resolved.asset_type, 200),
      AIServiceProvider.getNewsAndSentiment(assetName || ticker, resolved.asset_type, ticker || resolved.asset_id),
      resolved.asset_type === 'crypto'
        ? AIServiceProvider.getOrderBookZones(ticker)
        : Promise.resolve(null),
      resolved.asset_type === 'crypto'
        ? AIServiceProvider.getBinanceFuturesMetrics(ticker)
        : Promise.resolve(null),
      PolymarketProvider.getStructuredOdds(assetName || ticker, resolved.asset_type, ticker),
      resolved.asset_type === 'crypto'
        ? PremiumNewsProvider.getPremiumNews(assetName || ticker)
        : Promise.resolve([]),
    ]);

    const indicators = computeFullIndicators(hist200);
    const lastPrice = hist200.length > 0 ? hist200[hist200.length - 1].price : 0;
    const regime = deriveMarketRegimeContext(lastPrice, indicators);
    const relativeStrength = await MultiAssetDataProvider.getRelativeStrength(
      resolved.asset_type,
      resolved.asset_id,
      hist200
    );
    const tradeSetup = lastPrice > 0 ? calcSwingTradeSetup({ price: lastPrice, indicators }) : null;

    const mergedNews: RssHeadlineItem[] = [
      ...news.headlines,
      ...premiumNews.map((p) => ({
        text: p.text,
        sentiment: p.sentiment,
        source: p.source,
        link: p.link,
        age_label: p.age_label,
        pub_ts: p.pub_ts,
      })),
    ];

    return {
      indicators,
      trade_setup: tradeSetup,
      trend_regime: regime.trend_regime,
      rvol: regime.rvol,
      obv_trend: regime.obv_trend,
      obv_trend_pct: regime.obv_trend_pct,
      order_book: l2Zones
        ? l2Zones.summary
        : resolved.asset_type === 'crypto'
          ? 'L2 Order Book trenutno nije dostupan.'
          : 'L2 Order Book je dostupan samo za kripto parove.',
      l2_zones: l2Zones,
      futures,
      relative_strength: relativeStrength,
      earnings_alert: news.earnings_alert,
      earnings_headline: news.earnings_headline,
      sentiment_category: news.sentiment_category,
      overall_sentiment: news.overall_sentiment,
      headlines: mergedNews.slice(0, 10),
      polymarket,
    };
  },

  async getMarketAnalysis(
    assetName: string,
    ticker: string,
    assetType: string,
    cena: number,
    promena: number,
    historyData: PriceHistoryPoint[]
  ): Promise<Record<string, unknown>> {
    const now = new Date();
    const trenutniDatum = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}.`;
    const resolved = MultiAssetDataProvider.resolveAsset(ticker || assetName, assetType);

    // Ensure 200d history for SMA_50/200, 52W levels, RVOL, OBV, and Relative Strength
    const [hist200Fetched, l2Zones, futures, newsSentimentData, polymarketOdds, premiumNews] = await Promise.all([
      historyData.length >= 160
        ? Promise.resolve(historyData)
        : MultiAssetDataProvider.getPriceHistory(resolved.asset_id, resolved.asset_type, 200),
      resolved.asset_type === 'crypto' ? AIServiceProvider.getOrderBookZones(ticker) : Promise.resolve(null),
      resolved.asset_type === 'crypto' ? AIServiceProvider.getBinanceFuturesMetrics(ticker) : Promise.resolve(null),
      AIServiceProvider.getNewsAndSentiment(assetName, resolved.asset_type, ticker || resolved.asset_id),
      PolymarketProvider.getMarketOdds(assetName, resolved.asset_type, ticker),
      resolved.asset_type === 'crypto' ? PremiumNewsProvider.getPremiumNews(assetName) : Promise.resolve([]),
    ]);

    const hist200 = hist200Fetched.length >= historyData.length ? hist200Fetched : historyData;
    const allPrices = hist200.map((h) => Number(h.price.toFixed(4)));
    const priceTrend = allPrices.slice(-10);
    const fullIndicators = computeFullIndicators(hist200);
    const effectivePrice = cena > 0 ? cena : allPrices[allPrices.length - 1] || 0;
    const regime = deriveMarketRegimeContext(effectivePrice, fullIndicators);
    const relativeStrength = await MultiAssetDataProvider.getRelativeStrength(
      resolved.asset_type,
      resolved.asset_id,
      hist200
    );

    const quantBase = buildQuantitativeAnalysis({
      assetName,
      ticker,
      assetType: resolved.asset_type,
      price: effectivePrice,
      change24h: promena,
      fullIndicators,
      trendRegime: regime.trend_regime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      newsSentimentData,
      orderBookZones: l2Zones,
      futures,
      relativeStrength,
      premiumNews,
    });
    const baseSetup = quantBase.trade_setup as SwingTradeSetup;

    const indSummaryParts = [
      `Trend=${regime.trend_regime}`,
      `RSI(14)=${fullIndicators.RSI_14 ?? 'N/A'}`,
      `SMA(20)=${fullIndicators.SMA_20 ?? 'N/A'}`,
      `SMA(50)=${fullIndicators.SMA_50 ?? 'N/A'}`,
      `SMA(200)=${fullIndicators.SMA_200 ?? 'N/A'}`,
      `ATR(14)=${fullIndicators.ATR_14 ?? 'N/A'} (${fullIndicators.ATR_pct ?? 'N/A'}%)`,
      `RVOL=${regime.rvol !== null ? `${regime.rvol}x` : 'N/A'}`,
      `OBV=${regime.obv_trend}`,
      `MACD=${fullIndicators.MACD ?? 'N/A'}`,
    ];
    const newsHeadlinesStr = newsSentimentData.headlines
      .slice(0, 4)
      .map((h) => `[${h.age_label || 'sveže'}] ${h.text.slice(0, 80)}`)
      .join('; ');

    const candidates = getProviderCandidates();
    if (candidates.length > 0) {
      const assetGuidelines = getAssetClassPromptGuidelines(resolved.asset_type, ticker, resolved.asset_id);
      const messages: Array<{ role: 'system' | 'user'; content: string }> = [
        {
          role: 'system',
          content: `Kvantni swing-trading analitičar (horizont 3-14 dana). DANAŠNJI DATUM: ${trenutniDatum}.
Analiziraš ISKLJUČIVO sredstvo: ${assetName} (${ticker}).
Sintetiši podatke i vrati ISKLJUČIVO čisti JSON bez markdown formata.

VAŽNO: Trenutna cena je TAČNO $${effectivePrice}. 7D Forecast mora biti realna projekcija usklađena sa ATR(14) i tehničkim Target 1 ($${baseSetup.target_1}) / Stop-Loss ($${baseSetup.stop_loss}) nivoima.
Dozvoljeni opseg: expected/bull/bear MORA biti između ${(effectivePrice * 0.7).toFixed(2)} i ${(effectivePrice * 1.5).toFixed(2)}.
Katalizatori moraju biti specifični za ${assetName}.

Struktura JSON odgovora:
{
"news_sentiment": {"score": "BULLISH/BEARISH/NEUTRAL", "headline": "Najvažnija vest o ${assetName} u jednoj rečenici"},
"stance": "${String(quantBase.stance || 'NEUTRAL')}",
"summary": "Kratka swing sinteza za ${assetName}.",
"catalysts": ["katalizator 1", "katalizator 2", "katalizator 3"],
"recommendation": "${String(quantBase.recommendation || 'HOLD')}",
"risk_level": "${String(quantBase.risk_level || 'MEDIUM')}",
"forecast": {"expected": ${(quantBase.forecast as { expected: number }).expected}, "bull": ${(quantBase.forecast as { bull: number }).bull}, "bear": ${(quantBase.forecast as { bear: number }).bear}, "confidence": ${(quantBase.forecast as { confidence: number }).confidence}}
}`,
        },
        {
          role: 'user',
          content: `Analiziraj: ${assetName} (${ticker}) [${resolved.asset_type}]
Cena: $${effectivePrice}, Promena 24h: ${promena.toFixed(2)}%
Trend(10d): ${JSON.stringify(priceTrend)}
Indikatori (200D): ${indSummaryParts.join(', ')}
52W opseg: $${fullIndicators.Low_52W ?? 'N/A'} – $${fullIndicators.High_52W ?? 'N/A'}
Swing sidro (ATR): Support=$${baseSetup.support_level}, Resistance=$${baseSetup.resistance_level}, Target1=$${baseSetup.target_1}, StopLoss=$${baseSetup.stop_loss}
${relativeStrength ? `Relativna snaga (30D): ${ticker} ${relativeStrength.asset_return_30d}% vs ${relativeStrength.benchmark} ${relativeStrength.benchmark_return_30d}% (${relativeStrength.status})` : ''}
${l2Zones ? l2Zones.summary : ''}
${futures ? `Futures: Funding=${futures.funding_rate_pct}%, OI=${formatCompactUsd(futures.open_interest_usd)} (${futures.bias})` : ''}
${newsSentimentData.earnings_alert ? `UPOZORENJE: Detektovane sveže earnings vesti (<72h): ${newsSentimentData.earnings_headline}` : ''}
News sentiment: ${newsSentimentData.sentiment_category} | ${newsHeadlinesStr}
Polymarket: ${polymarketOdds}

${assetGuidelines}`,
        },
      ];

      for (const cand of candidates) {
        for (const activeModel of cand.models) {
          try {
            const resp = await cand.client.chat.completions.create({
              model: activeModel,
              max_tokens: 6144,
              messages,
              temperature: 0.2,
            });
            const rawContent = resp.choices?.[0]?.message?.content;
            if (!rawContent) throw new Error('Model je vratio prazan odgovor.');
            const cleaned = rawContent.replace(/```json/g, '').replace(/```/g, '').trim();
            const parsed = JSON.parse(cleaned) as Record<string, unknown>;
            const finalStance = String(parsed.stance || quantBase.stance || 'NEUTRAL');
            const finalRec = String(parsed.recommendation || quantBase.recommendation || 'HOLD');
            const finalSetup = calcSwingTradeSetup({
              price: effectivePrice,
              stance: finalStance,
              recommendation: finalRec,
              indicators: fullIndicators,
            });
            parsed.trade_setup = finalSetup;
            parsed.forecast = reconcileForecastWithSetup(
              parsed.forecast as { expected?: unknown; bull?: unknown; bear?: unknown; confidence?: unknown },
              effectivePrice,
              finalSetup,
              finalStance
            );
            parsed.trend_regime = regime.trend_regime;
            parsed.rvol = regime.rvol;
            parsed.obv_trend = regime.obv_trend;
            parsed.relative_strength = relativeStrength;
            parsed.futures = futures;
            parsed.l2_zones = l2Zones;
            parsed.earnings_alert = newsSentimentData.earnings_alert;
            parsed.earnings_headline = newsSentimentData.earnings_headline;
            return parsed;
          } catch {
            // Try next candidate or fall back to quantitative live-data synthesis
          }
        }
      }
    }

    return {
      ...quantBase,
      trend_regime: regime.trend_regime,
      rvol: regime.rvol,
      obv_trend: regime.obv_trend,
      relative_strength: relativeStrength,
      futures,
      l2_zones: l2Zones,
      earnings_alert: newsSentimentData.earnings_alert,
      earnings_headline: newsSentimentData.earnings_headline,
    };
  },

  async getChatResponse(
    messages: Array<{ role: string; content: string }>,
    assetContext?: { id?: string; name?: string; ticker?: string; asset_type?: string; current_price?: number; change_24h?: number }
  ): Promise<{ response: string; sources: RssHeadlineItem[] }> {
    const candidates = getProviderCandidates();
    const formatted = messages.map((m) => ({
      role: (m.role === 'system' || m.role === 'assistant' ? m.role : 'user') as 'system' | 'user' | 'assistant',
      content: m.content,
    }));

    let sources: RssHeadlineItem[] = [];
    let telemetrySummary = '';

    if (assetContext?.name || assetContext?.ticker) {
      const aName = assetContext.name || assetContext.ticker || '';
      const aTicker = assetContext.ticker || aName;
      const aType = assetContext.asset_type || 'crypto';
      try {
        const telemetry = await AIServiceProvider.getAssetTelemetry(
          assetContext.id || aTicker,
          aType,
          aName,
          aTicker
        );
        sources = telemetry.headlines.filter((h) => Boolean(h.link)).slice(0, 4);
        const ind = telemetry.indicators;
        telemetrySummary = [
          `Instrument: ${aName} (${aTicker}, ${aType})`,
          `Cena: $${Number(assetContext.current_price || 0).toFixed(2)} (${Number(assetContext.change_24h || 0) >= 0 ? '+' : ''}${Number(assetContext.change_24h || 0).toFixed(2)}%)`,
          `Trend režim (200D): ${telemetry.trend_regime || 'SIDEWAYS'}`,
          ind.SMA_50 !== null && ind.SMA_50 !== undefined ? `SMA(50): $${ind.SMA_50}` : '',
          ind.SMA_200 !== null && ind.SMA_200 !== undefined ? `SMA(200): $${ind.SMA_200}` : '',
          ind.RSI_14 !== undefined ? `RSI(14): ${ind.RSI_14}` : '',
          ind.SMA_20 !== undefined ? `SMA(20): $${ind.SMA_20}` : '',
          ind.MACD !== undefined ? `MACD: ${ind.MACD} (Signal: ${ind.MACD_signal ?? 'N/A'})` : '',
          telemetry.rvol !== null && telemetry.rvol !== undefined ? `RVOL: ${telemetry.rvol}x · OBV: ${telemetry.obv_trend}` : '',
          telemetry.relative_strength
            ? `Relativna snaga (30D): ${telemetry.relative_strength.asset_return_30d}% vs ${telemetry.relative_strength.benchmark} ${telemetry.relative_strength.benchmark_return_30d}% (${telemetry.relative_strength.status})`
            : '',
          telemetry.futures
            ? `Binance Futures: Funding ${telemetry.futures.funding_rate_pct}%, OI ${formatCompactUsd(telemetry.futures.open_interest_usd)} (${telemetry.futures.bias})`
            : '',
          ind.BB_lower !== undefined && ind.BB_upper !== undefined
            ? `Bollinger: $${ind.BB_lower} – $${ind.BB_upper}`
            : '',
          `Sentiment vesti: ${telemetry.sentiment_category}${telemetry.earnings_alert ? ' (EARNINGS PROZOR <72h)' : ''}`,
          telemetry.order_book && !telemetry.order_book.includes('nije dostupan') && !telemetry.order_book.includes('samo za kripto')
            ? telemetry.order_book
            : '',
          telemetry.polymarket.length > 0
            ? `Polymarket: ${telemetry.polymarket[0].question} (${telemetry.polymarket[0].odds})`
            : '',
        ]
          .filter(Boolean)
          .join('\n');

        formatted.unshift({
          role: 'system',
          content: `Aktivni instrument u fokusu korisnika:\n${telemetrySummary}\nOdgovaraj konkretno, na srpskom jeziku, koristeći ove realne podatke.`,
        });
      } catch {
        // ignore telemetry enrich failure
      }
    }

    for (const cand of candidates) {
      for (const model of cand.models) {
        try {
          const resp = await cand.client.chat.completions.create({
            model,
            messages: formatted,
            temperature: 0.6,
          });
          const text = resp.choices?.[0]?.message?.content;
          if (text) return { response: text, sources };
        } catch {
          // try next candidate
        }
      }
    }

    // Live-data quantitative answer when LLM keys are not configured
    const lastUserQ = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    const qLower = lastUserQ.toLowerCase();
    const portfolioCtx = messages.find((m) => m.role === 'system' && m.content.includes('portfoliju'));

    if (assetContext?.name || assetContext?.ticker) {
      const aName = assetContext.name || assetContext.ticker || '';
      const aTicker = assetContext.ticker || aName;
      const aType = assetContext.asset_type || 'crypto';
      const telemetry = await AIServiceProvider.getAssetTelemetry(
        assetContext.id || aTicker,
        aType,
        aName,
        aTicker
      );
      sources = telemetry.headlines.filter((h) => Boolean(h.link)).slice(0, 4);
      const ind = telemetry.indicators;
      const price = Number(assetContext.current_price || 0);
      const chg = Number(assetContext.change_24h || 0);
      const sma20 = typeof ind.SMA_20 === 'number' ? ind.SMA_20 : null;
      const sma50 = typeof ind.SMA_50 === 'number' ? ind.SMA_50 : null;
      const rsi14 = typeof ind.RSI_14 === 'number' ? ind.RSI_14 : null;
      const bbLow = typeof ind.BB_lower === 'number' ? ind.BB_lower : null;
      const bbHigh = typeof ind.BB_upper === 'number' ? ind.BB_upper : null;

      const lines: string[] = [];
      if (qLower.includes('zašto') || qLower.includes('pomeril') || qLower.includes('vest')) {
        lines.push(
          `**Pregled kretanja za ${aName} (${aTicker}):** Cena trenutno iznosi **$${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}** (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% u poslednja 24h).`
        );
        lines.push(
          `Trend režim (200D) je **${telemetry.trend_regime}**, RVOL je **${telemetry.rvol !== null && telemetry.rvol !== undefined ? `${telemetry.rvol}x` : 'N/A'}**, a medijski sentiment je **${telemetry.sentiment_category}**.`
        );
        if (telemetry.earnings_alert && telemetry.earnings_headline) {
          lines.push(`⚠️ **Earnings prozor (<72h):** *${telemetry.earnings_headline}*`);
        }
        if (telemetry.headlines[0]?.text) {
          lines.push(`Glavni naslov (${telemetry.headlines[0].age_label || 'sveže'}): *"${telemetry.headlines[0].text}"*`);
        }
      } else if (qLower.includes('podrš') || qLower.includes('otpor') || qLower.includes('indikator') || qLower.includes('tehni')) {
        lines.push(`**Tehnički presek (200D) za ${aName} (${aTicker}):**`);
        lines.push(`- **Režim trenda:** ${telemetry.trend_regime}${sma50 !== null ? ` (SMA 50: $${sma50.toFixed(2)})` : ''}`);
        if (rsi14 !== null) {
          const rsiDesc = rsi14 > 70 ? 'zona prekupljenosti (>70)' : rsi14 < 30 ? 'zona preprodanosti (<30)' : 'neutralan zamah';
          lines.push(`- **RSI (14):** ${rsi14} (${rsiDesc})`);
        }
        if (sma20 !== null) {
          lines.push(`- **SMA (20):** $${sma20.toFixed(2)} — cena je ${price >= sma20 ? 'iznad' : 'ispod'} 20-dnevnog proseka`);
        }
        lines.push(`- **Volumen & Tok:** RVOL=${telemetry.rvol !== null && telemetry.rvol !== undefined ? `${telemetry.rvol}x` : 'N/A'} · OBV(10D)=${telemetry.obv_trend}`);
        if (bbLow !== null && bbHigh !== null) {
          lines.push(`- **Bollinger opseg:** $${bbLow.toFixed(2)} – $${bbHigh.toFixed(2)}`);
        }
        if (telemetry.order_book && !telemetry.order_book.includes('nije dostupan') && !telemetry.order_book.includes('samo za kripto')) {
          lines.push(`- **${telemetry.order_book}**`);
        }
        if (telemetry.futures) {
          lines.push(
            `- **Binance Futures:** Funding ${telemetry.futures.funding_rate_pct}% · Open Interest ${formatCompactUsd(telemetry.futures.open_interest_usd)}`
          );
        }
      } else {
        lines.push(`**Kvantitativni sažetak za ${aName} (${aTicker}):**`);
        lines.push(
          `- **Cena & Trend:** $${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%) · ${telemetry.trend_regime}`
        );
        if (rsi14 !== null && sma20 !== null) {
          lines.push(`- **Momentum & Volumen:** RSI(14)=${rsi14}, RVOL=${telemetry.rvol !== null && telemetry.rvol !== undefined ? `${telemetry.rvol}x` : 'N/A'}, MACD=${ind.MACD ?? 'N/A'}`);
        }
        if (telemetry.relative_strength) {
          lines.push(
            `- **Relativna snaga (30D):** ${telemetry.relative_strength.asset_return_30d}% vs ${telemetry.relative_strength.benchmark} ${telemetry.relative_strength.benchmark_return_30d}% (${telemetry.relative_strength.status})`
          );
        }
        if (telemetry.polymarket.length > 0) {
          lines.push(`- **Polymarket:** ${telemetry.polymarket[0].question} (${telemetry.polymarket[0].odds})`);
        }
        if (telemetry.headlines[0]?.text) {
          lines.push(`- **Aktuelno (${telemetry.headlines[0].age_label || 'sveže'}):** ${telemetry.headlines[0].text}`);
        }
      }

      if (portfolioCtx) {
        lines.push(`\n**Vaš praćeni portfolio:**\n${portfolioCtx.content.split('\n').slice(1, -1).join('\n')}`);
      }

      return { response: lines.join('\n\n'), sources };
    }

    const portfolioNote = portfolioCtx ? `\n\nVaš praćeni portfolio:\n${portfolioCtx.content}` : '';
    return {
      response: `Izaberite bilo koji instrument na tabli da biste dobili detaljnu kvantitativnu sintezu, tehničke indikatore i žive vesti u panelu **Istražite**. Za punu generativnu konverzaciju podesite API ključ u okruženju.${portfolioNote}`,
      sources,
    };
  },
};

export const FinancialAgentService = {
  async _collectCryptoData(coinId: string) {
    const [details, hist200] = await Promise.all([
      CryptoDataProvider.getAssetDetails(coinId),
      CryptoDataProvider.getPriceHistory(coinId, 200),
    ]);

    const allPrices = hist200.map((h) => Number(h.price.toFixed(4)));
    const series = allPrices.slice(-10);
    const indicators = computeFullIndicators(hist200);
    const currentPrice = details?.current_price || allPrices[allPrices.length - 1] || 0;
    const changePercent = details?.change_24h || 0;

    AssetIndicatorCacheService.save(coinId, 'crypto', currentPrice, changePercent, series, indicators);

    return {
      current_price: currentPrice,
      change_percent: changePercent,
      price_series: series,
      history: hist200,
      name: details?.name || coinId,
      indicators,
    };
  },

  async _collectStockData(ticker: string) {
    const [details, hist200] = await Promise.all([
      MultiAssetDataProvider._getYahooAssetDetails(ticker, 'stock'),
      MultiAssetDataProvider._getYahooHistory(ticker, 200),
    ]);

    if (!hist200.length) {
      return { error: `Nema podataka za ${ticker}` };
    }

    const current = details.current_price > 0 ? details.current_price : hist200[hist200.length - 1].price;
    const prev = hist200.length > 1 ? hist200[hist200.length - 2].price : current;
    const change = details.change_24h || (prev ? ((current - prev) / prev) * 100 : 0);
    const series = hist200.slice(-10).map((h) => Number(h.price.toFixed(4)));
    const indicators = computeFullIndicators(hist200);

    AssetIndicatorCacheService.save(ticker, 'stock', current, change, series, indicators);

    return {
      current_price: current,
      change_percent: change,
      price_series: series,
      history: hist200,
      name: details.name || ticker,
      indicators,
    };
  },

  async runAnalysis(instrumentName: string, assetType: string, ticker: string) {
    const normalized = (assetType || 'crypto').toLowerCase();
    const resolved = MultiAssetDataProvider.resolveAsset(ticker || instrumentName, normalized);

    const marketData =
      resolved.asset_type === 'crypto'
        ? await FinancialAgentService._collectCryptoData(resolved.asset_id)
        : await FinancialAgentService._collectStockData(resolved.asset_id);

    if ('error' in marketData && marketData.error) {
      return { error: marketData.error };
    }

    const [newsResult, polyResult, l2Zones, futures, relativeStrength] = await Promise.all([
      AIServiceProvider.getNewsAndSentiment(instrumentName, normalized, ticker || resolved.asset_id).catch(() => ({
        overall_sentiment: 0.5,
        headlines: [] as RssHeadlineItem[],
        sentiment_category: 'NEUTRAL',
        earnings_alert: false,
        earnings_headline: undefined as string | undefined,
      })),
      PolymarketProvider.getMarketOdds(instrumentName, resolved.asset_type, ticker).catch(() => 'Nema podataka.'),
      resolved.asset_type === 'crypto' ? AIServiceProvider.getOrderBookZones(ticker) : Promise.resolve(null),
      resolved.asset_type === 'crypto' ? AIServiceProvider.getBinanceFuturesMetrics(ticker) : Promise.resolve(null),
      MultiAssetDataProvider.getRelativeStrength(resolved.asset_type, resolved.asset_id, marketData.history || []),
    ]);

    const candidates = getProviderCandidates();
    const ind = marketData.indicators || {};
    const price = marketData.current_price || 0;
    const change = marketData.change_percent || 0;
    const series = marketData.price_series || [];
    const regime = deriveMarketRegimeContext(price, ind);
    const quantAnchor = buildQuantitativeAnalysis({
      assetName: instrumentName,
      ticker,
      assetType: normalized,
      price,
      change24h: change,
      fullIndicators: ind,
      trendRegime: regime.trend_regime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      newsSentimentData: {
        overall_sentiment: newsResult.overall_sentiment ?? 0.5,
        sentiment_category: newsResult.sentiment_category || 'NEUTRAL',
        headlines: newsResult.headlines || [],
        earnings_alert: newsResult.earnings_alert,
        earnings_headline: newsResult.earnings_headline,
      },
      orderBookZones: l2Zones,
      futures,
      relativeStrength,
      premiumNews: [],
    });
    const quantSetup = quantAnchor.trade_setup as SwingTradeSetup;
    const quantForecast = quantAnchor.forecast as { expected: number; bull: number; bear: number; confidence: number };
    const latestDollarVol = typeof ind.Latest_Dollar_Vol === 'number' ? ind.Latest_Dollar_Vol : null;
    const heads = (newsResult.headlines || []).slice(0, 4).map((h) => h.text || '');
    const now = new Date();
    const today = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}.`;
    const typeLabelMap: Record<string, string> = {
      stock: 'akcija',
      index: 'indeks',
      commodity: 'roba/futures',
      crypto: 'kriptovaluta',
    };
    const typeLabel = typeLabelMap[normalized] || 'instrument';
    const pDec = price > 0 && price < 1 ? 4 : 2;
    const fmt = (v: unknown) =>
      typeof v === 'number' && Number.isFinite(v) ? v.toFixed(pDec) : 'N/A';

    let usedProvider = 'quantitative-engine';
    let reportText = '';

    if (candidates.length > 0) {
      const systemMsg =
        'Ti si iskusan institucionalni swing analitičar sa 20 godina iskustva koji piše izveštaj kolegi traderu. Piši isključivo na književnom srpskom jeziku (ekavica) koristeći standardnu berzansku terminologiju (akcije, podrška, otpor, ciljna cena, obim prometa; izbegavaj nepostojeće reči poput „delice“ ili „cilat“). Tumači šta brojke znače u praksi i kako se uklapaju u širu sliku; izbegavaj sirova nabrajanja bez tumačenja, izbegavaj kontradikcije između režima i oscilatora, i uvek jasno upozori ako je odnos rizika i prinosa (R:R) sa trenutne cene marginalan (manji od 1:2.0). Nikada ne procenjuj R:R odnose odokativno — koristi isključivo egzaktne vrednosti iz referentnih kvantitativnih oslonaca i precizno naglasi koji deo zone ulaza ispunjava kriterijum 1:2.0.';
      const userMsg = `Napiši detaljan finansijski izveštaj za sledeći instrument:

**Instrument:** ${instrumentName} (${ticker}) — ${typeLabel}
**Datum analize:** ${today}
**Trenutna cena:** $${price.toLocaleString('en-US', { minimumFractionDigits: pDec, maximumFractionDigits: pDec })}
**Promena (24h/dan):** ${change >= 0 ? '+' : ''}${change.toFixed(2)}%
**Trend cene (posledn. 10 perioda):** ${JSON.stringify(series.map((v) => Number(v.toFixed(pDec))))}

**Tehnički indikatori (200D):**
- Trend Režim: ${regime.trend_regime}
- SMA_20 / SMA_50 / SMA_200: ${fmt(ind.SMA_20)} / ${fmt(ind.SMA_50)} / ${fmt(ind.SMA_200)}
- 52W High / Low: ${fmt(ind.High_52W)} / ${fmt(ind.Low_52W)} (pozicija u opsegu: ${ind.Pos_52W_pct ?? 'N/A'}%)
- Dnevni promet: ${latestDollarVol ? formatCompactUsd(latestDollarVol) : 'N/A'} | RVOL: ${regime.rvol ?? 'N/A'}x | OBV (10D): ${regime.obv_trend}
- ATR_14: ${fmt(ind.ATR_14)} (${typeof ind.ATR_pct === 'number' ? ind.ATR_pct.toFixed(2) : 'N/A'}%) | RSI_14: ${typeof ind.RSI_14 === 'number' ? ind.RSI_14.toFixed(1) : 'N/A'}
- MACD: ${fmt(ind.MACD)} | Signal: ${fmt(ind.MACD_signal)} | Histogram: ${fmt(ind.MACD_histogram)}
- Bollinger: Gornja ${fmt(ind.BB_upper)} | Srednja ${fmt(ind.BB_middle)} | Donja ${fmt(ind.BB_lower)}
- Stochastic K/D: ${typeof ind.Stochastic_K === 'number' ? ind.Stochastic_K.toFixed(1) : 'N/A'} / ${typeof ind.Stochastic_D === 'number' ? ind.Stochastic_D.toFixed(1) : 'N/A'} | Williams %R: ${typeof ind.Williams_R === 'number' ? ind.Williams_R.toFixed(1) : 'N/A'}
${relativeStrength ? `- Relativna snaga (30D): ${relativeStrength.asset_return_30d}% vs ${relativeStrength.benchmark} ${relativeStrength.benchmark_return_30d}% (spread ${relativeStrength.spread_pct >= 0 ? '+' : ''}${relativeStrength.spread_pct}% — ${relativeStrength.status})` : ''}
${l2Zones ? `- L2 Dubina: ${l2Zones.summary}` : ''}
${futures ? `- Binance Futures: Funding ${futures.funding_rate_pct}%, Open Interest ${formatCompactUsd(futures.open_interest_usd)} (${futures.bias})` : ''}

**Referentni kvantitativni oslonci (za matematičku konzistentnost nivoa):**
- Kvantitativni signal: ${quantAnchor.recommendation} (Stav: ${quantAnchor.stance}, Rizik: ${quantAnchor.risk_level})
- 20D Podrška / Otpor: $${fmt(quantSetup.support_level)} / $${fmt(quantSetup.resistance_level)}
- Referentna zona ulaza: $${fmt(quantSetup.entry_low)} – $${fmt(quantSetup.entry_high)}
- Stop-Loss (1.5×ATR): $${fmt(quantSetup.stop_loss)} | Target 1 / Target 2: $${fmt(quantSetup.target_1)} / $${fmt(quantSetup.target_2)}${quantSetup.soft_invalidation ? ` | Meka invalidacija (MA/struktura): $${fmt(quantSetup.soft_invalidation)}` : ''}
- R:R sa trenutne cene: 1:${quantSetup.risk_reward} | R:R sa ivica referentne zone ulaza: 1:${quantSetup.rr_entry_low ?? quantSetup.risk_reward} (donja ivica $${fmt(quantSetup.entry_low)}) – 1:${quantSetup.rr_entry_high ?? quantSetup.risk_reward} (gornja ivica $${fmt(quantSetup.entry_high)})
- 7D ATR Statistički raspon: $${fmt(quantForecast.bear)} – $${fmt(quantForecast.bull)} (očekivano $${fmt(quantForecast.expected)}, konfluencija indikatora ${quantForecast.confidence}%)

**Sentiment vesti:** ${newsResult.sentiment_category || 'NEUTRAL'}${newsResult.earnings_alert ? ` (EARNINGS / KATALIZATOR U VESTIMA: ${newsResult.earnings_headline || 'detektovan'})` : ''}
**Relevantne vesti:** ${JSON.stringify(heads)}
**Polymarket:** ${String(polyResult)}

${getAssetClassPromptGuidelines(resolved.asset_type, ticker, resolved.asset_id)}

Struktura izveštaja (koristi tačno ovu 0–5 numeraciju i Markdown naslove):
0. **Izvršni rezime** (3–4 rečenice na vrhu — šta se dešava, zašto, i šta trader treba da uradi)
1. **Tehnička analiza i Režim trenda (200D)** — prikaži ključne vrednosti i obavezno dodaj tumačenje odnosa SMA/MACD/Bollinger/RSI/ATR. Na KRAJU ove sekcije obavezno dodaj **boldovani rezime sekcije** (1–2 rečenice) koji sažima šta svi tehnički indikatori zajedno govore.
2. **Fundamentalni kontekst, Likvidnost i Benchmark** — uključi sažetak tema iz vesti, relativne snage i toka volumena (OBV/RVOL). Na KRAJU ove sekcije obavezno dodaj **boldovani rezime sekcije** (1–2 rečenice) koji sažima fundamentalnu sliku i da li potvrđuje ili protivreči tehničkoj analizi.
3. **Swing Prognoza (3–14 dana)** — podrška/otpor, zona ulaza (kod HOLD jasno razdvojiti pullback zonu vs breakout ulaz), Target 1/2 (uz napomenu ako 52W High/Low stoji na putu), Stop-Loss, okidač za ulaz, alternativni scenario i invalidacija (ne mešaj Stop-Loss i zonu invalidacije nelogično). Na KRAJU ove sekcije obavezno dodaj **boldovani rezime sekcije** (1–2 rečenice) sa konkretnim nivoima i R:R odnosom.
4. **Preporuka i nivo rizika** — signal (BUY/SELL/HOLD), nivo rizika (LOW/MEDIUM/HIGH) i pravilo veličine pozicije prema ATR volatilnosti (npr. 0.5%–1.0% rizika kapitala kod povišenog ATR / HIGH rizika).
5. **Konačni zaključak** (obavezno na kraju) — 3–4 rečenice koje povezuju sve sekcije u jedinstvenu priču: tehnički + fundamentalni + predikcija → preporuka. Ovo mora biti najjasniji deo izveštaja koji trader čita ako nema vremena za sve ostalo.

Stil: piši kao iskusan analitičar koji objašnjava kolegi traderu — ne samo brojke, već šta one znače u praksi i kako se uklapaju u širu sliku. Izbegavaj sirova nabrajanja bez tumačenja.

Navedi konkretne cene, procente i nivoe podrške/otpora.`;

      const isCompleteReport = (text: string): boolean => {
        const t = text.trim();
        if (t.length < 1200) return false;
        const hasS3 = /(?:^|\n)\s*#{0,4}\s*3\.\s+/m.test(t);
        const hasS4 = /(?:^|\n)\s*#{0,4}\s*4\.\s+/m.test(t);
        const hasS5 = /(?:^|\n)\s*#{0,4}\s*5\.\s+|Konačni zaključak/im.test(t);
        return hasS3 && hasS4 && hasS5;
      };

      for (const cand of candidates) {
        for (const model of cand.models) {
          try {
            const chatMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
              { role: 'system', content: systemMsg },
              { role: 'user', content: userMsg },
            ];
            let assembled = '';
            let lastFinishReason: string | null | undefined = null;
            let stepAborted = false;
            const maxContinuations = 4;

            for (let step = 0; step <= maxContinuations; step++) {
              try {
                const payload: Record<string, unknown> = {
                  model,
                  messages: chatMessages,
                  max_tokens: 8192,
                  temperature: 0.4,
                };
                if (cand.provider === 'openrouter') {
                  payload.reasoning = { effort: 'low' };
                }
                const resp = await cand.client.chat.completions.create(
                  payload as unknown as Parameters<typeof cand.client.chat.completions.create>[0]
                );
                const choice = (resp as OpenAI.Chat.Completions.ChatCompletion).choices?.[0];
                lastFinishReason = choice?.finish_reason;
                const chunk = choice?.message?.content || '';
                if (!chunk) {
                  stepAborted = true;
                  break;
                }
                assembled += (assembled ? '\n' : '') + chunk;

                if (lastFinishReason !== 'length') break;
                chatMessages.push({ role: 'assistant', content: chunk });
                chatMessages.push({
                  role: 'user',
                  content: 'Nastavi izveštaj tačno tamo gde je stao, bez ponavljanja prethodnog teksta.',
                });
              } catch (err) {
                console.error(
                  `[FinancialAgent] ${cand.provider}/${model} step ${step} failed:`,
                  err instanceof Error ? err.message : err
                );
                stepAborted = true;
                break;
              }
            }

            const candidateText = assembled.trim();
            if (
              candidateText &&
              !(stepAborted && lastFinishReason === 'length') &&
              isCompleteReport(candidateText)
            ) {
              reportText = candidateText;
              usedProvider = `${cand.provider} (${model})`;
              break;
            }
            if (candidateText) {
              console.warn(
                `[FinancialAgent] ${cand.provider}/${model} returned incomplete report (${candidateText.length} chars, finish=${lastFinishReason}, aborted=${stepAborted}); trying fallback.`
              );
            }
          } catch (err) {
            console.error(
              `[FinancialAgent] ${cand.provider}/${model} failed:`,
              err instanceof Error ? err.message : err
            );
          }
        }
        if (reportText) break;
      }
    }

    if (!reportText) {
      reportText = buildQuantitativeReport({
        instrumentName,
        ticker,
        assetType: normalized,
        price,
        change,
        series,
        ind,
        trendRegime: regime.trend_regime,
        rvol: regime.rvol,
        obvTrend: regime.obv_trend,
        relativeStrength,
        futures,
        orderBookZones: l2Zones,
        l2Summary: l2Zones ? l2Zones.summary : 'L2 Order Book je dostupan samo za kripto parove.',
        news: newsResult,
        poly: String(polyResult),
      });
    }

    return {
      instrument_name: instrumentName,
      asset_type: normalized,
      ticker,
      current_price: marketData.current_price || 0,
      report: reportText,
      ai_provider: usedProvider,
    };
  },
};
