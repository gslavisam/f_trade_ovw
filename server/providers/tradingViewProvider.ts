import { marketCache } from '../cacheManager.ts';
import type { TradingViewConsensusInfo, TradingViewSignalLabel } from '../types.ts';

export function classifyTradingViewScore(score: number): TradingViewSignalLabel {
  if (score >= 0.5) return 'STRONG_BUY';
  if (score >= 0.1) return 'BUY';
  if (score <= -0.5) return 'STRONG_SELL';
  if (score <= -0.1) return 'SELL';
  return 'NEUTRAL';
}

export function classifyAnalystMark(mark: number): TradingViewSignalLabel {
  // TradingView recommendation_mark scale: 1 = Strong Buy .. 5 = Strong Sell
  if (mark <= 1.5) return 'STRONG_BUY';
  if (mark <= 2.25) return 'BUY';
  if (mark >= 4.5) return 'STRONG_SELL';
  if (mark >= 3.75) return 'SELL';
  return 'NEUTRAL';
}

export function formatTradingViewLabel(label: TradingViewSignalLabel): string {
  switch (label) {
    case 'STRONG_BUY':
      return 'Strong Buy';
    case 'BUY':
      return 'Buy';
    case 'SELL':
      return 'Sell';
    case 'STRONG_SELL':
      return 'Strong Sell';
    default:
      return 'Neutral';
  }
}

const US_EXCHANGES = new Set(['NASDAQ', 'NYSE', 'AMEX', 'CBOE', 'BATS', 'NYSEARCA']);

const INDEX_SCANNER_MAP: Record<string, string> = {
  '^GSPC': 'SP:SPX',
  SPX: 'SP:SPX',
  GSPC: 'SP:SPX',
  'S-P-500': 'SP:SPX',
  '^DJI': 'DJ:DJI',
  DJI: 'DJ:DJI',
  'DOW-JONES': 'DJ:DJI',
  '^IXIC': 'NASDAQ:IXIC',
  IXIC: 'NASDAQ:IXIC',
  '^NDX': 'NASDAQ:NDX',
  NDX: 'NASDAQ:NDX',
  'NASDAQ-100': 'NASDAQ:NDX',
  '^RUT': 'TVC:RUT',
  RUT: 'TVC:RUT',
  'RUSSELL-2000': 'TVC:RUT',
  '^SOX': 'NASDAQ:SOX',
  SOX: 'NASDAQ:SOX',
  '^VIX': 'CBOE:VIX',
  VIX: 'CBOE:VIX',
  '^VXN': 'CBOE:VXN',
  VXN: 'CBOE:VXN',
  '^GDAXI': 'XETR:DAX',
  GDAXI: 'XETR:DAX',
  DAX: 'XETR:DAX',
  '^FTSE': 'FTSE:UKX',
  FTSE: 'FTSE:UKX',
  UKX: 'FTSE:UKX',
  '^FCHI': 'EURONEXT:PX1',
  FCHI: 'EURONEXT:PX1',
  CAC40: 'EURONEXT:PX1',
  '^STOXX50E': 'TVC:SX5E',
  STOXX50E: 'TVC:SX5E',
  SX5E: 'TVC:SX5E',
  '^N225': 'TVC:NI225',
  N225: 'TVC:NI225',
  NI225: 'TVC:NI225',
  '^HSI': 'HSI:HSI',
  HSI: 'HSI:HSI',
};

const COMMODITY_SCANNER_MAP: Record<string, string> = {
  'GC=F': 'COMEX:GC1!',
  GOLD: 'COMEX:GC1!',
  'SI=F': 'COMEX:SI1!',
  SILVER: 'COMEX:SI1!',
  'PL=F': 'NYMEX:PL1!',
  'PA=F': 'NYMEX:PA1!',
  'CL=F': 'NYMEX:CL1!',
  WTI: 'NYMEX:CL1!',
  'BZ=F': 'ICEEUR:BRN1!',
  BRENT: 'ICEEUR:BRN1!',
  'NG=F': 'NYMEX:NG1!',
  NATGAS: 'NYMEX:NG1!',
  'HG=F': 'COMEX:HG1!',
  COPPER: 'COMEX:HG1!',
  'ZW=F': 'CBOT:ZW1!',
  WHEAT: 'CBOT:ZW1!',
  'ZC=F': 'CBOT:ZC1!',
  CORN: 'CBOT:ZC1!',
  'ZS=F': 'CBOT:ZS1!',
  SOYBEAN: 'CBOT:ZS1!',
  'KC=F': 'ICEUS:KC1!',
  COFFEE: 'ICEUS:KC1!',
  'CC=F': 'ICEUS:CC1!',
  COCOA: 'ICEUS:CC1!',
  'SB=F': 'ICEUS:SB1!',
  SUGAR: 'ICEUS:SB1!',
};

interface TvSymbolSearchItem {
  symbol?: string;
  exchange?: string;
  type?: string;
}

export function pickBestTradingViewStockSymbol(
  items: TvSymbolSearchItem[],
  ticker: string
): { tvSymbol: string; exchange: string } | null {
  const target = ticker.trim().toUpperCase().replace(/^\^/, '');
  const cleaned = items
    .map((it) => ({
      sym: String(it.symbol || '').replace(/<\/?em>/gi, '').trim().toUpperCase(),
      exchange: String(it.exchange || '').trim().toUpperCase(),
      type: String(it.type || '').trim().toLowerCase(),
    }))
    .filter((it) => Boolean(it.sym && it.exchange));

  const exactUs = cleaned.find((it) => it.sym === target && US_EXCHANGES.has(it.exchange));
  if (exactUs) return { tvSymbol: `${exactUs.exchange}:${exactUs.sym}`, exchange: exactUs.exchange };

  const exactAny = cleaned.find((it) => it.sym === target);
  if (exactAny) return { tvSymbol: `${exactAny.exchange}:${exactAny.sym}`, exchange: exactAny.exchange };

  const firstUs = cleaned.find((it) => US_EXCHANGES.has(it.exchange));
  if (firstUs) return { tvSymbol: `${firstUs.exchange}:${firstUs.sym}`, exchange: firstUs.exchange };

  if (cleaned[0]) return { tvSymbol: `${cleaned[0].exchange}:${cleaned[0].sym}`, exchange: cleaned[0].exchange };
  return null;
}

export function parseTradingViewScannerRow(
  symbol: string,
  row: Array<number | null | undefined>,
  currentPrice: number,
  includeAnalyst: boolean
): TradingViewConsensusInfo | null {
  if (!Array.isArray(row) || row.length < 3) return null;
  const recAll = typeof row[0] === 'number' && Number.isFinite(row[0]) ? row[0] : null;
  const recMa = typeof row[1] === 'number' && Number.isFinite(row[1]) ? row[1] : null;
  const recOther = typeof row[2] === 'number' && Number.isFinite(row[2]) ? row[2] : null;
  if (recAll === null && recMa === null && recOther === null) return null;

  const scoreAll = recAll ?? 0;
  const out: TradingViewConsensusInfo = {
    symbol,
    technicals_score: Number(scoreAll.toFixed(3)),
    technicals_label: classifyTradingViewScore(scoreAll),
    ma_label: classifyTradingViewScore(recMa ?? 0),
    oscillators_label: classifyTradingViewScore(recOther ?? 0),
    source: 'TradingView Scanner',
  };

  const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

  if (includeAnalyst && row.length >= 14) {
    const avg = typeof row[3] === 'number' && Number.isFinite(row[3]) && row[3] > 0 ? round2(row[3]) : null;
    const high = typeof row[4] === 'number' && Number.isFinite(row[4]) && row[4] > 0 ? round2(row[4]) : null;
    const low = typeof row[5] === 'number' && Number.isFinite(row[5]) && row[5] > 0 ? round2(row[5]) : null;
    const med = typeof row[6] === 'number' && Number.isFinite(row[6]) && row[6] > 0 ? round2(row[6]) : null;
    const mark = typeof row[7] === 'number' && Number.isFinite(row[7]) && row[7] > 0 ? round2(row[7]) : null;
    const strongBuy = typeof row[8] === 'number' && Number.isFinite(row[8]) ? Math.max(0, Math.round(row[8])) : 0;
    const buy = typeof row[9] === 'number' && Number.isFinite(row[9]) ? Math.max(0, Math.round(row[9])) : 0;
    const hold = typeof row[10] === 'number' && Number.isFinite(row[10]) ? Math.max(0, Math.round(row[10])) : 0;
    const under = typeof row[11] === 'number' && Number.isFinite(row[11]) ? Math.max(0, Math.round(row[11])) : 0;
    const sell = typeof row[12] === 'number' && Number.isFinite(row[12]) ? Math.max(0, Math.round(row[12])) : 0;
    const total = typeof row[13] === 'number' && Number.isFinite(row[13]) ? Math.max(0, Math.round(row[13])) : strongBuy + buy + hold + under + sell;

    if (total > 0 || mark !== null) {
      out.analyst_rating_mark = mark;
      out.analyst_rating_label = mark !== null ? classifyAnalystMark(mark) : null;
      out.analyst_total = total;
      out.analyst_counts =
        total > 0
          ? {
              strong_buy: strongBuy,
              buy,
              hold,
              underperform: under,
              sell,
            }
          : null;
    }

    if (avg !== null) {
      out.price_target_avg = avg;
      out.price_target_low = low;
      out.price_target_median = med;
      out.price_target_high = high;
      out.price_target_upside_pct =
        currentPrice > 0 ? Number((((avg - currentPrice) / currentPrice) * 100).toFixed(2)) : null;
    }
  }

  const mtfOffset = includeAnalyst ? 14 : 3;
  const toTf = (raw: number | null | undefined) =>
    typeof raw === 'number' && Number.isFinite(raw)
      ? { score: Number(raw.toFixed(3)), label: classifyTradingViewScore(raw) }
      : null;
  if (row.length > mtfOffset) {
    const h1 = toTf(row[mtfOffset]);
    const h4 = toTf(row[mtfOffset + 1]);
    const w1 = toTf(row[mtfOffset + 2]);
    if (h1 || h4 || w1) {
      out.mtf = {
        h1,
        h4,
        d1: { score: Number(scoreAll.toFixed(3)), label: classifyTradingViewScore(scoreAll) },
        w1,
      };
    }
  }

  return out;
}

export const TradingViewProvider = {
  async resolveStockSymbol(ticker: string): Promise<{ tvSymbol: string; exchange: string } | null> {
    const clean = ticker.trim().toUpperCase().replace(/^\^/, '');
    if (!clean) return null;
    const cacheKey = `tv_sym_v1_${clean}`;
    const cached = marketCache.get<{ tvSymbol: string; exchange: string }>(cacheKey);
    if (cached) return cached;

    try {
      const url = `https://symbol-search.tradingview.com/symbol_search/v3/?text=${encodeURIComponent(
        clean
      )}&hl=1&lang=en&search_type=stocks&domain=production&sort_by_country=US`;
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Origin: 'https://www.tradingview.com',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { symbols?: TvSymbolSearchItem[] };
      const picked = pickBestTradingViewStockSymbol(json.symbols || [], clean);
      if (picked) {
        marketCache.set(cacheKey, picked, 24 * 3600);
      }
      return picked;
    } catch {
      return null;
    }
  },

  async getConsensus(
    assetId: string,
    assetType: string,
    ticker: string,
    currentPrice = 0,
    force = false
  ): Promise<TradingViewConsensusInfo | null> {
    const type = (assetType || 'crypto').trim().toLowerCase();
    const t = (ticker || assetId || '').trim().toUpperCase();
    const idUpper = (assetId || '').trim().toUpperCase();
    if (!t) return null;

    const cacheKey = `tv_consensus_v3_${type}_${t}_${idUpper}`;
    const cached = force ? null : marketCache.get<TradingViewConsensusInfo>(cacheKey);
    if (cached) {
      if (cached.price_target_avg && currentPrice > 0) {
        return {
          ...cached,
          price_target_upside_pct: Number((((cached.price_target_avg - currentPrice) / currentPrice) * 100).toFixed(2)),
        };
      }
      return cached;
    }

    let endpoint = '';
    let tvSymbol = '';
    let includeAnalyst = false;

    if (type === 'stock') {
      const resolved = await TradingViewProvider.resolveStockSymbol(t);
      if (!resolved) return null;
      tvSymbol = resolved.tvSymbol;
      endpoint = US_EXCHANGES.has(resolved.exchange)
        ? 'https://scanner.tradingview.com/america/scan'
        : 'https://scanner.tradingview.com/global/scan';
      includeAnalyst = true;
    } else if (type === 'crypto') {
      const base = t.replace(/-(USD|USDT)$/i, '').replace(/USDT$/i, '') || t;
      if (['USDT', 'USDC', 'DAI', 'FDUSD', 'TUSD', 'USDE', 'PYUSD'].includes(base)) {
        return null;
      }
      tvSymbol = `BINANCE:${base}USDT`;
      endpoint = 'https://scanner.tradingview.com/crypto/scan';
    } else if (type === 'index') {
      tvSymbol = INDEX_SCANNER_MAP[idUpper] || INDEX_SCANNER_MAP[t] || '';
      if (!tvSymbol) return null;
      endpoint = 'https://scanner.tradingview.com/global/scan';
    } else if (type === 'commodity') {
      tvSymbol = COMMODITY_SCANNER_MAP[idUpper] || COMMODITY_SCANNER_MAP[t] || '';
      if (!tvSymbol) return null;
      endpoint = 'https://scanner.tradingview.com/futures/scan';
    } else {
      return null;
    }

    const mtfColumns = ['Recommend.All|60', 'Recommend.All|240', 'Recommend.All|1W'];
    const columns = includeAnalyst
      ? [
          'Recommend.All',
          'Recommend.MA',
          'Recommend.Other',
          'price_target_average',
          'price_target_high',
          'price_target_low',
          'price_target_median',
          'recommendation_mark',
          'recommendation_buy',
          'recommendation_over',
          'recommendation_hold',
          'recommendation_under',
          'recommendation_sell',
          'recommendation_total',
          ...mtfColumns,
        ]
      : ['Recommend.All', 'Recommend.MA', 'Recommend.Other', ...mtfColumns];

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0',
          Origin: 'https://www.tradingview.com',
        },
        body: JSON.stringify({
          symbols: { tickers: [tvSymbol], query: { types: [] } },
          columns,
        }),
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        data?: Array<{ s?: string; d?: Array<number | null | undefined> }>;
      };
      const first = json.data?.[0];
      if (!first || !Array.isArray(first.d)) return null;
      const parsed = parseTradingViewScannerRow(first.s || tvSymbol, first.d, currentPrice, includeAnalyst);
      if (parsed) {
        marketCache.set(cacheKey, parsed, 900);
      }
      return parsed;
    } catch {
      return null;
    }
  },
};
