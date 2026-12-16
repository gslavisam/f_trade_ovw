import { marketCache } from '../cacheManager.ts';
import { sliceTrailingOneYear } from '../quant/calculator.ts';
import { DailyHistoryService, type PriceHistoryPoint } from '../store.ts';
import {
  CURATED_ETF_CATALOG,
  formatChartDate,
  isEtfAsset,
  type DataQualityInfo,
  type MacroContextInfo,
  type MacroMetricPoint,
  type MacroRiskMood,
  type MarketAssetItem,
  type RelativeStrengthInfo,
} from '../types.ts';

export interface MarketMetaSnapshot {
  as_of_ts: number;
  session: DataQualityInfo['session'];
  currency: string;
  source: string;
  adjustment: DataQualityInfo['adjustment'];
}

export interface SyncHistoryDeps {
  fetchCrypto?: (assetId: string, days: number) => Promise<PriceHistoryPoint[]>;
  fetchYahoo?: (
    ticker: string,
    days: number
  ) => Promise<{ history: PriceHistoryPoint[]; meta: MarketMetaSnapshot | null }>;
  nowMs?: () => number;
  deltaTtlMs?: number;
  deltaDays?: number;
}

export function inferUsMarketSession(nowMs = Date.now(), asOfTs = 0): DataQualityInfo['session'] {
  if (asOfTs > 0 && nowMs - asOfTs > 14 * 3600 * 1000) {
    return 'CLOSED';
  }
  const d = new Date(nowMs);
  const day = d.getUTCDay(); // 0=Sun, 6=Sat
  if (day === 0 || day === 6) return 'CLOSED';
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  // Approximate US Eastern market schedule in UTC (14:30-21:00 regular, 09:00-14:30 pre, 21:00-01:00 post)
  if (mins >= 14 * 60 + 30 && mins < 21 * 60) return 'REGULAR';
  if (mins >= 9 * 60 && mins < 14 * 60 + 30) return 'PRE';
  if (mins >= 21 * 60 || mins < 60) return 'POST';
  return 'CLOSED';
}

function normalizeYahooSession(rawState?: string, asOfTs = 0): DataQualityInfo['session'] {
  const s = (rawState || '').toUpperCase();
  if (s === 'REGULAR') return 'REGULAR';
  if (s === 'PRE' || s === 'PREPRE') return 'PRE';
  if (s === 'POST' || s === 'POSTPOST') return 'POST';
  if (s === 'CLOSED') return 'CLOSED';
  return inferUsMarketSession(Date.now(), asOfTs);
}

export function formatUtcTimestampLabel(tsMs: number): string {
  const d = new Date(tsMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}. ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

export function evaluateDataQuality(params: {
  assetType: string;
  price: number;
  history: PriceHistoryPoint[];
  meta?: MarketMetaSnapshot | null;
  minBarsRequired?: number;
}): DataQualityInfo {
  const { assetType, price, history, meta, minBarsRequired = 200 } = params;
  const normType = (assetType || 'crypto').toLowerCase();
  const isCrypto = normType === 'crypto';
  const lastBarTs =
    history.length > 0 && typeof history[history.length - 1].ts === 'number'
      ? Number(history[history.length - 1].ts)
      : 0;
  const asOfTs =
    meta?.as_of_ts && meta.as_of_ts > 0
      ? meta.as_of_ts
      : lastBarTs > 0
        ? lastBarTs
        : Date.now();

  const session: DataQualityInfo['session'] = isCrypto
    ? '24/7'
    : meta?.session && meta.session !== 'UNKNOWN'
      ? meta.session
      : inferUsMarketSession(Date.now(), asOfTs);

  const missing: string[] = [];
  if (!price || price <= 0) missing.push('current_price');
  if (history.length < 50) missing.push('ohlcv_minimum_50d');
  else if (history.length < minBarsRequired) missing.push(`ohlcv_sma200_lt_${minBarsRequired}d`);

  const hasVolume = history.slice(-20).some((h) => (h.volume || 0) > 0);
  if (!hasVolume && normType !== 'index') missing.push('volume');

  const ageHours = Math.max(0, (Date.now() - asOfTs) / (1000 * 60 * 60));
  let staleMarketNote: string | undefined;
  let status: DataQualityInfo['status'] = 'VERIFIED';

  if (!price || price <= 0 || history.length < 50) {
    status = 'INSUFFICIENT_DATA';
  } else if (!isCrypto && (session === 'CLOSED' || ageHours > 16)) {
    status = 'STALE';
    staleMarketNote = `Poslednja zaključena tržišna sesija: ${formatUtcTimestampLabel(asOfTs)} (${session}) — cena nije iz aktivnog dnevnog trgovanja.`;
  } else if (history.length < minBarsRequired) {
    status = 'STALE';
    staleMarketNote = `Dostupno je ${history.length} od traženih ${minBarsRequired} dnevnih sveća; dugoročni SMA_200 je N/A.`;
  }

  return {
    status,
    bars_count: history.length,
    min_bars_required: minBarsRequired,
    as_of: new Date(asOfTs).toISOString(),
    as_of_label: formatUtcTimestampLabel(asOfTs),
    session,
    currency: meta?.currency || 'USD',
    source: meta?.source || (isCrypto ? 'Binance / CoinGecko' : 'Yahoo Finance'),
    adjustment: meta?.adjustment || (isCrypto ? 'UNADJUSTED' : 'SPLIT_ADJUSTED'),
    missing_fields: missing,
    stale_market_note: staleMarketNote,
  };
}

export const BINANCE_COIN_MAP: Record<string, { symbol: string; name: string; ticker: string }> = {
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

  async getAssetDetails(assetId: string): Promise<MarketAssetItem> {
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
    const limit = days <= 7 ? 42 : days <= 60 ? Math.max(days, 21) : Math.min(Math.max(days, 255), 1000);

    const klines = await CryptoDataProvider.fetchJson<Array<[number, string, string, string, string, string]>>(
      'https://api.binance.com/api/v3/klines',
      { symbol, interval, limit }
    );
    if (Array.isArray(klines) && klines.length > 5) {
      return klines.map((k) => ({
        date: formatChartDate(k[0], days <= 7),
        ts: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        price: Number(k[4]),
        volume: Number(k[5]),
      }));
    }

    const reqDays = days >= 200 ? 365 : days;
    const cgDays = reqDays <= 7 ? 7 : reqDays <= 30 ? 30 : reqDays <= 90 ? 90 : 365;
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
        { vs_currency: 'usd', days: Math.min(reqDays, 365) }
      ),
    ]);

    if (chartData?.prices && chartData.prices.length > 20 && reqDays > 90) {
      const volumes = chartData.total_volumes || [];
      const history: PriceHistoryPoint[] = chartData.prices.map(([ts, price], i) => ({
        date: formatChartDate(ts, false),
        ts: Number(ts),
        price: Number(price),
        volume: volumes[i] ? Number(volumes[i][1] || 0) : 0,
      }));
      return history.slice(-Math.min(reqDays, 365));
    }

    if (Array.isArray(ohlcData) && ohlcData.length > 0) {
      const vols = chartData?.total_volumes || [];
      const history: PriceHistoryPoint[] = ohlcData.map(([ts, o, h, l, c], idx) => {
        const volIdx = vols.length > 0 ? Math.min(vols.length - 1, Math.floor((idx / ohlcData.length) * vols.length)) : -1;
        return {
          date: formatChartDate(ts, days <= 7),
          ts: Number(ts),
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
        ts: Number(ts),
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
  TSM: { name: 'Taiwan Semiconductor Manufacturing Company Limited', approxMarketCap: 9.8e11 },
  AMD: { name: 'Advanced Micro Devices, Inc.', approxMarketCap: 2.5e11 },
  MU: { name: 'Micron Technology, Inc.', approxMarketCap: 1.2e11 },
  MRVL: { name: 'Marvell Technology, Inc.', approxMarketCap: 8.5e10 },
  PLTR: { name: 'Palantir Technologies Inc.', approxMarketCap: 2.0e11 },
  ANET: { name: 'Arista Networks, Inc.', approxMarketCap: 1.3e11 },
  NOW: { name: 'ServiceNow, Inc.', approxMarketCap: 2.0e11 },
  SNOW: { name: 'Snowflake Inc.', approxMarketCap: 6.0e10 },
  JPM: { name: 'JPMorgan Chase & Co.', approxMarketCap: 6.8e11 },
  NFLX: { name: 'Netflix, Inc.', approxMarketCap: 3.8e11 },
  ...Object.fromEntries(CURATED_ETF_CATALOG.map((etf) => [etf.ticker, { name: etf.name }])),
  '^GSPC': { name: 'S&P 500', approxMarketCap: 49e12 },
  '^IXIC': { name: 'NASDAQ Composite', approxMarketCap: 28e12 },
  '^NDX': { name: 'NASDAQ-100', approxMarketCap: 26e12 },
  '^DJI': { name: 'Dow Jones Industrial Average', approxMarketCap: 16e12 },
  '^RUT': { name: 'Russell 2000', approxMarketCap: 3.1e12 },
  '^SOX': { name: 'PHLX Semiconductor Index', approxMarketCap: 7.5e12 },
  '^VIX': { name: 'CBOE Volatility Index (VIX)' },
  '^VXN': { name: 'CBOE Nasdaq-100 Volatility Index (VXN)' },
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
  'ZS=F': { name: 'Soybean Futures' },
  'KC=F': { name: 'Coffee Futures' },
  'CC=F': { name: 'Cocoa Futures' },
  'SB=F': { name: 'Sugar #11 Futures' },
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
  srebro: ['commodity', 'SI=F'],
  platinum: ['commodity', 'PL=F'],
  platina: ['commodity', 'PL=F'],
  palladium: ['commodity', 'PA=F'],
  paladijum: ['commodity', 'PA=F'],
  oil: ['commodity', 'CL=F'],
  nafta: ['commodity', 'CL=F'],
  wti: ['commodity', 'CL=F'],
  brent: ['commodity', 'BZ=F'],
  gas: ['commodity', 'NG=F'],
  natgas: ['commodity', 'NG=F'],
  'prirodni gas': ['commodity', 'NG=F'],
  copper: ['commodity', 'HG=F'],
  bakar: ['commodity', 'HG=F'],
  wheat: ['commodity', 'ZW=F'],
  psenica: ['commodity', 'ZW=F'],
  corn: ['commodity', 'ZC=F'],
  kukuruz: ['commodity', 'ZC=F'],
  soybean: ['commodity', 'ZS=F'],
  soybeans: ['commodity', 'ZS=F'],
  soja: ['commodity', 'ZS=F'],
  coffee: ['commodity', 'KC=F'],
  kafa: ['commodity', 'KC=F'],
  cocoa: ['commodity', 'CC=F'],
  kakao: ['commodity', 'CC=F'],
  sugar: ['commodity', 'SB=F'],
  secer: ['commodity', 'SB=F'],
  sp500: ['index', '^GSPC'],
  's&p500': ['index', '^GSPC'],
  nasdaq: ['index', '^IXIC'],
  ndx: ['index', '^NDX'],
  nasdaq100: ['index', '^NDX'],
  'nasdaq-100': ['index', '^NDX'],
  dow: ['index', '^DJI'],
  rut: ['index', '^RUT'],
  russell: ['index', '^RUT'],
  russell2000: ['index', '^RUT'],
  sox: ['index', '^SOX'],
  semiconductor: ['index', '^SOX'],
  dax: ['index', '^GDAXI'],
  gdaxi: ['index', '^GDAXI'],
  stoxx: ['index', '^STOXX50E'],
  eurostoxx: ['index', '^STOXX50E'],
  ftse: ['index', '^FTSE'],
  nikkei: ['index', '^N225'],
  n225: ['index', '^N225'],
  vix: ['index', '^VIX'],
  vxn: ['index', '^VXN'],
  nvda: ['stock', 'NVDA'],
  nvidia: ['stock', 'NVDA'],
  msft: ['stock', 'MSFT'],
  aapl: ['stock', 'AAPL'],
  tsla: ['stock', 'TSLA'],
  amzn: ['stock', 'AMZN'],
  avgo: ['stock', 'AVGO'],
  broadcom: ['stock', 'AVGO'],
  tsm: ['stock', 'TSM'],
  tsmc: ['stock', 'TSM'],
  amd: ['stock', 'AMD'],
  mu: ['stock', 'MU'],
  micron: ['stock', 'MU'],
  mrvl: ['stock', 'MRVL'],
  marvell: ['stock', 'MRVL'],
  pltr: ['stock', 'PLTR'],
  palantir: ['stock', 'PLTR'],
  anet: ['stock', 'ANET'],
  arista: ['stock', 'ANET'],
  now: ['stock', 'NOW'],
  servicenow: ['stock', 'NOW'],
  snow: ['stock', 'SNOW'],
  snowflake: ['stock', 'SNOW'],
  xlk: ['stock', 'XLK'],
  xle: ['stock', 'XLE'],
  xlf: ['stock', 'XLF'],
  xlv: ['stock', 'XLV'],
  xli: ['stock', 'XLI'],
  smh: ['stock', 'SMH'],
  spy: ['stock', 'SPY'],
  qqq: ['stock', 'QQQ'],
  iwm: ['stock', 'IWM'],
  tlt: ['stock', 'TLT'],
  gld: ['stock', 'GLD'],
  slv: ['stock', 'SLV'],
};

const DEFAULT_WATCHLIST: Record<string, string[]> = {
  crypto: ['bitcoin', 'ethereum', 'solana', 'ripple', 'cardano', 'dogecoin'],
  stock: [
    'NVDA',
    'AVGO',
    'TSM',
    'AMD',
    'MU',
    'MSFT',
    'AAPL',
    'AMZN',
    'GOOG',
    'META',
    'PLTR',
    'ANET',
    'XLK',
    'XLE',
    'XLF',
    'SMH',
    'SPY',
    'QQQ',
    'TLT',
    'GLD',
    'SLV',
  ],
  index: ['^GSPC', '^IXIC', '^NDX', '^DJI', '^RUT', '^SOX', '^GDAXI', '^STOXX50E', '^FTSE', '^N225'],
  commodity: ['GC=F', 'SI=F', 'CL=F', 'BZ=F', 'NG=F', 'HG=F', 'ZW=F', 'ZC=F', 'ZS=F', 'KC=F'],
};

const DISCOVERY_CATALOG: Record<'index' | 'commodity', string[]> = {
  index: ['^GSPC', '^IXIC', '^NDX', '^DJI', '^RUT', '^SOX', '^VIX', '^VXN', '^GDAXI', '^FTSE', '^FCHI', '^STOXX50E', '^N225', '^HSI'],
  commodity: ['GC=F', 'SI=F', 'CL=F', 'BZ=F', 'NG=F', 'HG=F', 'PL=F', 'PA=F', 'ZW=F', 'ZC=F', 'ZS=F', 'KC=F', 'CC=F', 'SB=F'],
};

export function deriveMacroRiskMood(params: {
  dxy: MacroMetricPoint | null;
  us10y: MacroMetricPoint | null;
  vix: MacroMetricPoint | null;
}): { risk_mood: MacroRiskMood; risk_mood_label: string; regime: string } {
  const { dxy, us10y, vix } = params;
  const dxyTrend =
    dxy && dxy.change_20d_pct >= 0.75
      ? 'jača'
      : dxy && dxy.change_20d_pct <= -0.75
        ? 'slabi'
        : 'stabilan';
  const yieldTrend =
    us10y && us10y.change_20d_pct >= 2.0
      ? 'rastu'
      : us10y && us10y.change_20d_pct <= -2.0
        ? 'padaju'
        : 'stabilni';

  let score = 0;
  if (vix) {
    if (vix.value >= 25) score -= 2;
    else if (vix.value >= 20) score -= 1;
    else if (vix.value <= 15.5) score += 1;

    if (vix.change_1d_pct >= 8) score -= 1;
    else if (vix.change_1d_pct <= -6) score += 1;
  }
  if (dxyTrend === 'jača') score -= 1;
  else if (dxyTrend === 'slabi') score += 1;
  if (yieldTrend === 'rastu') score -= 1;
  else if (yieldTrend === 'padaju') score += 1;

  const risk_mood: MacroRiskMood =
    score >= 1 ? 'RISK_ON' : score <= -2 ? 'RISK_OFF' : 'NEUTRAL';
  const risk_mood_label =
    risk_mood === 'RISK_ON' ? 'RISK-ON' : risk_mood === 'RISK_OFF' ? 'RISK-OFF' : 'NEUTRAL';

  let regime = 'Neutralan makro kontekst (DXY, 10Y prinos i VIX bez ekstremnih signala).';
  if (vix && vix.value >= 25) {
    regime = `Povišena tržišna neizvesnost (VIX ${vix.value.toFixed(2)}) — defanzivniji uslovi za rizičnu aktivu (akcije i kripto).`;
  } else if (dxyTrend === 'slabi' && yieldTrend === 'padaju') {
    regime = 'Korelacija sa makro okruženjem: slabiji DXY i pad 10Y prinosa istorijski često prate povoljniji apetit za rizik (akcije, ETF-ovi, robe i kripto).';
  } else if (dxyTrend === 'jača' && yieldTrend === 'rastu') {
    regime = 'Korelacija sa makro okruženjem: jači DXY i rast 10Y prinosa često koincidiraju sa defanzivnijim uslovima za robe i akcije.';
  } else if (dxyTrend === 'jača') {
    regime = 'Korelacija sa makro okruženjem: jačanje dolara (DXY) može pratiti umereni pritisak na robe i rizičnu aktivu.';
  } else if (dxyTrend === 'slabi') {
    regime = 'Korelacija sa makro okruženjem: slabljenje dolara (DXY) često ide uz bolju podršku za robe, metale i akcije.';
  } else if (yieldTrend === 'rastu') {
    regime = 'Korelacija sa makro okruženjem: rast 10Y prinosa odražava zategnutije finansijske uslove (oprez na valuacije rasta).';
  } else if (yieldTrend === 'padaju') {
    regime = 'Korelacija sa makro okruženjem: pad 10Y prinosa često ublažava diskontni pritisak na valuacije rasta i plemenite metale.';
  }

  return { risk_mood, risk_mood_label, regime };
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        longName?: string;
        shortName?: string;
        currency?: string;
        marketState?: string;
        exchangeName?: string;
        exchangeTimezoneName?: string;
        regularMarketTime?: number;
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
    const asciiKey = key
      .replace(/š/g, 's')
      .replace(/ž/g, 'z')
      .replace(/[čć]/g, 'c')
      .replace(/đ/g, 'd');
    const alias = INSTRUMENT_ALIASES[key] || INSTRUMENT_ALIASES[asciiKey];
    if (alias) {
      const [resolvedType, resolvedId] = alias;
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
      const displayName = known?.name || ticker;
      return {
        id: ticker,
        name: displayName,
        ticker,
        current_price: 0,
        market_cap: known?.approxMarketCap || 0,
        volume_24h: 0,
        change_24h: 0,
        icon: STOCK_ICONS[assetType] || '📈',
        asset_type: assetType,
        instrument_kind:
          assetType === 'stock' ? (isEtfAsset(ticker, displayName, assetType) ? 'etf' : 'equity') : undefined,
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
    const displayName = meta.longName || meta.shortName || known?.name || ticker;

    return {
      id: ticker,
      name: displayName,
      ticker,
      current_price: currentPrice,
      market_cap: known?.approxMarketCap || 0,
      volume_24h: volume,
      change_24h: change,
      icon: STOCK_ICONS[assetType] || '📈',
      asset_type: assetType,
      instrument_kind:
        assetType === 'stock' ? (isEtfAsset(ticker, displayName, assetType) ? 'etf' : 'equity') : undefined,
    };
  },

  async _getYahooHistoryWithMeta(
    ticker: string,
    days = 7
  ): Promise<{ history: PriceHistoryPoint[]; meta: MarketMetaSnapshot | null }> {
    const range =
      days >= 520
        ? '5y'
        : days >= 300
          ? '2y'
          : days >= 200
            ? '1y'
            : days >= 150
              ? '6mo'
              : days >= 60
                ? '3mo'
                : days >= 14
                  ? '1mo'
                  : '7d';
    const chart = await fetchYahooChart(ticker, range, '1d');
    if (!chart) return { history: [], meta: null };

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
      const tsMs = timestamps[i] * 1000;
      history.push({
        date: formatChartDate(tsMs, false),
        ts: tsMs,
        price: Number(c),
        open: typeof opens[i] === 'number' ? Number(opens[i]) : c,
        high: typeof highs[i] === 'number' ? Number(highs[i]) : c,
        low: typeof lows[i] === 'number' ? Number(lows[i]) : c,
        volume: typeof volumes[i] === 'number' ? Number(volumes[i]) : 0,
      });
    }

    const maxKeep = Math.max(260, days);
    const sliced = days >= 200 && history.length > maxKeep ? history.slice(-maxKeep) : history;
    const cMeta = chart.meta || {};
    const lastBarTs = sliced.length > 0 && sliced[sliced.length - 1].ts ? Number(sliced[sliced.length - 1].ts) : 0;
    const regTs = cMeta.regularMarketTime ? cMeta.regularMarketTime * 1000 : lastBarTs;

    return {
      history: sliced,
      meta: {
        as_of_ts: regTs || lastBarTs || Date.now(),
        session: normalizeYahooSession(cMeta.marketState, regTs || lastBarTs || Date.now()),
        currency: cMeta.currency || 'USD',
        source: `Yahoo Finance${cMeta.exchangeName ? ` (${cMeta.exchangeName})` : ''}`,
        adjustment: 'SPLIT_ADJUSTED',
      },
    };
  },

  async _getYahooHistory(ticker: string, days = 7): Promise<PriceHistoryPoint[]> {
    const res = await MultiAssetDataProvider._getYahooHistoryWithMeta(ticker, days);
    return res.history;
  },

  async syncDailyHistoryWithMeta(
    assetId: string,
    assetType = 'crypto',
    days = 7,
    force = false,
    deps?: SyncHistoryDeps
  ): Promise<{ history: PriceHistoryPoint[]; meta: MarketMetaSnapshot | null }> {
    const resolved = MultiAssetDataProvider.resolveAsset(assetId, assetType);
    const now = deps?.nowMs ? deps.nowMs() : Date.now();
    const isCrypto = resolved.asset_type === 'crypto';

    const fetchRaw = async (
      reqDays: number
    ): Promise<{ history: PriceHistoryPoint[]; meta: MarketMetaSnapshot | null }> => {
      if (isCrypto) {
        const history = deps?.fetchCrypto
          ? await deps.fetchCrypto(resolved.asset_id, reqDays)
          : await CryptoDataProvider.getPriceHistory(resolved.asset_id, reqDays);
        const lastTs =
          history.length > 0 && typeof history[history.length - 1].ts === 'number'
            ? Number(history[history.length - 1].ts)
            : now;
        return {
          history,
          meta: {
            as_of_ts: lastTs,
            session: '24/7',
            currency: 'USD',
            source: 'Binance / CoinGecko',
            adjustment: 'UNADJUSTED',
          },
        };
      }
      return deps?.fetchYahoo
        ? deps.fetchYahoo(resolved.asset_id, reqDays)
        : MultiAssetDataProvider._getYahooHistoryWithMeta(resolved.asset_id, reqDays);
    };

    // Bypass SQLite daily store for short intraday queries (e.g. 7D 4h crypto chart)
    if (days <= 7) {
      return fetchRaw(days);
    }

    const stored = DailyHistoryService.getBars(resolved.asset_id, resolved.asset_type);
    const storedMeta = (stored.meta as MarketMetaSnapshot | null) ?? null;
    const deltaTtlMs = force ? 0 : (deps?.deltaTtlMs ?? 3 * 60 * 1000);
    const hasCoveredHistory = stored.bars.length >= 20 && stored.coveredDays >= days;

    // Serve straight from SQLite if recently synced within delta TTL
    if (!force && hasCoveredHistory && stored.lastSyncedTs > 0 && now - stored.lastSyncedTs <= deltaTtlMs) {
      return {
        history: stored.bars.slice(-days),
        meta: storedMeta,
      };
    }

    // Incremental delta sync when full baseline already exists in SQLite
    if (hasCoveredHistory) {
      const deltaDays = deps?.deltaDays ?? 30;
      const deltaBundle = await fetchRaw(deltaDays).catch(() => ({ history: [] as PriceHistoryPoint[], meta: null }));

      if (deltaBundle.history.length > 0) {
        const splitOrAdjusted = DailyHistoryService.hasScaleMismatch(stored.bars, deltaBundle.history, 2.5);
        if (splitOrAdjusted) {
          const fullBundle = await fetchRaw(days).catch(() => ({ history: [] as PriceHistoryPoint[], meta: null }));
          if (fullBundle.history.length > 0) {
            DailyHistoryService.upsertBars(resolved.asset_id, resolved.asset_type, fullBundle.history, {
              replaceAll: true,
              coveredDays: days,
              meta: fullBundle.meta as unknown as Record<string, unknown> | null,
              nowMs: now,
            });
            const refreshed = DailyHistoryService.getBars(resolved.asset_id, resolved.asset_type, days);
            return {
              history: refreshed.bars,
              meta: ((refreshed.meta as MarketMetaSnapshot | null) || fullBundle.meta) ?? null,
            };
          }
        } else {
          const mergedMeta = deltaBundle.meta || storedMeta;
          DailyHistoryService.upsertBars(resolved.asset_id, resolved.asset_type, deltaBundle.history, {
            replaceAll: false,
            meta: mergedMeta as unknown as Record<string, unknown> | null,
            nowMs: now,
          });
          const refreshed = DailyHistoryService.getBars(resolved.asset_id, resolved.asset_type, days);
          return {
            history: refreshed.bars,
            meta: ((refreshed.meta as MarketMetaSnapshot | null) || mergedMeta) ?? null,
          };
        }
      }

      // Graceful fallback to existing SQLite bars if delta network fetch fails
      return {
        history: stored.bars.slice(-days),
        meta: storedMeta,
      };
    }

    // Cold start or deeper lookback expansion (e.g. Screener 260d -> Telemetry 750d)
    const fullBundle = await fetchRaw(days).catch(() => ({ history: [] as PriceHistoryPoint[], meta: null }));
    if (fullBundle.history.length > 0) {
      DailyHistoryService.upsertBars(resolved.asset_id, resolved.asset_type, fullBundle.history, {
        replaceAll: true,
        coveredDays: days,
        meta: fullBundle.meta as unknown as Record<string, unknown> | null,
        nowMs: now,
      });
      const refreshed = DailyHistoryService.getBars(resolved.asset_id, resolved.asset_type, days);
      return {
        history: refreshed.bars,
        meta: ((refreshed.meta as MarketMetaSnapshot | null) || fullBundle.meta) ?? null,
      };
    }

    if (stored.bars.length > 0) {
      return {
        history: stored.bars.slice(-days),
        meta: storedMeta,
      };
    }

    return fullBundle;
  },

  async getHistoryWithMeta(
    assetId: string,
    assetType = 'crypto',
    days = 7,
    force = false
  ): Promise<{ history: PriceHistoryPoint[]; meta: MarketMetaSnapshot | null }> {
    return MultiAssetDataProvider.syncDailyHistoryWithMeta(assetId, assetType, days, force);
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

    if (normType === 'index' && assetId === '^GSPC') return null;

    const benchmarkLabel = isNonBtcCrypto ? 'BTC' : 'S&P 500';
    const bars5 = 5;
    const bars20 = normType === 'crypto' ? 30 : 21;
    const bars60 = 60;

    const calcRet = (series: PriceHistoryPoint[], lookback: number): number | null => {
      if (series.length < lookback + 1) return null;
      const endPx = series[series.length - 1].price;
      const startPx = series[series.length - 1 - lookback].price;
      if (!startPx || !endPx) return null;
      return Number((((endPx - startPx) / startPx) * 100).toFixed(2));
    };

    const ret30 = calcRet(assetHistory, Math.min(bars20, assetHistory.length - 1));
    if (ret30 === null) return null;
    const ret5 = calcRet(assetHistory, bars5);
    const ret60 = calcRet(assetHistory, bars60);

    // 1Y Realized Volatility & Max Drawdown strictly over trailing 1Y window (252 trading / 365 calendar days)
    const oneYearAssetHist = sliceTrailingOneYear(assetHistory, normType);
    const dailyRetsAsset: number[] = [];
    let peak = oneYearAssetHist[0]?.price || 0;
    let maxDd = 0;
    for (let i = 0; i < oneYearAssetHist.length; i++) {
      const px = oneYearAssetHist[i].price;
      if (px > peak) peak = px;
      if (peak > 0) {
        const dd = ((px - peak) / peak) * 100;
        if (dd < maxDd) maxDd = dd;
      }
      if (i > 0 && oneYearAssetHist[i - 1].price > 0 && px > 0) {
        dailyRetsAsset.push((px - oneYearAssetHist[i - 1].price) / oneYearAssetHist[i - 1].price);
      }
    }
    const annualFactor = normType === 'crypto' ? 365 : 252;
    let realizedVol1y: number | null = null;
    if (dailyRetsAsset.length >= 20) {
      const mean = dailyRetsAsset.reduce((s, r) => s + r, 0) / dailyRetsAsset.length;
      const variance =
        dailyRetsAsset.reduce((s, r) => s + Math.pow(r - mean, 2), 0) / (dailyRetsAsset.length - 1);
      realizedVol1y = Number((Math.sqrt(variance * annualFactor) * 100).toFixed(1));
    }

    const cacheKey = isNonBtcCrypto ? 'bench_hist_btc_v3' : 'bench_hist_sp500_v3';
    let benchHist = marketCache.get<PriceHistoryPoint[]>(cacheKey);
    if (!benchHist) {
      const benchBundle = isNonBtcCrypto
        ? await MultiAssetDataProvider.getHistoryWithMeta('bitcoin', 'crypto', 365)
        : await MultiAssetDataProvider.getHistoryWithMeta('^GSPC', 'index', 370);
      benchHist = benchBundle.history;
      if (benchHist.length >= 15) {
        marketCache.set(cacheKey, benchHist, 3600);
      }
    }

    if (!benchHist || benchHist.length < 10) return null;
    const benchRet30 = calcRet(benchHist, Math.min(bars20, benchHist.length - 1));
    if (benchRet30 === null) return null;

    const benchRet5 = calcRet(benchHist, bars5);
    const benchRet60 = calcRet(benchHist, bars60);

    // 1Y Beta calculation on aligned trailing 1Y returns
    let beta1y: number | null = null;
    const oneYearBenchHist = sliceTrailingOneYear(benchHist, isNonBtcCrypto ? 'crypto' : 'index');
    const minLen = Math.min(oneYearAssetHist.length, oneYearBenchHist.length);
    if (minLen >= 30) {
      const aSlice = oneYearAssetHist.slice(-minLen);
      const bSlice = oneYearBenchHist.slice(-minLen);
      const aRets: number[] = [];
      const bRets: number[] = [];
      for (let i = 1; i < minLen; i++) {
        if (aSlice[i - 1].price > 0 && bSlice[i - 1].price > 0) {
          aRets.push((aSlice[i].price - aSlice[i - 1].price) / aSlice[i - 1].price);
          bRets.push((bSlice[i].price - bSlice[i - 1].price) / bSlice[i - 1].price);
        }
      }
      if (aRets.length >= 25) {
        const aMean = aRets.reduce((s, x) => s + x, 0) / aRets.length;
        const bMean = bRets.reduce((s, x) => s + x, 0) / bRets.length;
        let cov = 0;
        let bVar = 0;
        for (let i = 0; i < aRets.length; i++) {
          cov += (aRets[i] - aMean) * (bRets[i] - bMean);
          bVar += Math.pow(bRets[i] - bMean, 2);
        }
        if (bVar > 1e-10) {
          beta1y = Number((cov / bVar).toFixed(2));
        }
      }
    }

    const spread = Number((ret30 - benchRet30).toFixed(2));
    const status: RelativeStrengthInfo['status'] =
      spread >= 2.0 ? 'OUTPERFORM' : spread <= -2.0 ? 'UNDERPERFORM' : 'INLINE';

    return {
      benchmark: benchmarkLabel,
      asset_return_30d: ret30,
      benchmark_return_30d: benchRet30,
      spread_pct: spread,
      status,
      return_5d: ret5,
      benchmark_return_5d: benchRet5,
      spread_5d: ret5 !== null && benchRet5 !== null ? Number((ret5 - benchRet5).toFixed(2)) : null,
      return_60d: ret60,
      benchmark_return_60d: benchRet60,
      spread_60d: ret60 !== null && benchRet60 !== null ? Number((ret60 - benchRet60).toFixed(2)) : null,
      beta_1y: beta1y,
      realized_vol_1y_pct: realizedVol1y,
      max_drawdown_1y_pct: Number(maxDd.toFixed(1)),
    };
  },

  async getMacroContext(force = false): Promise<MacroContextInfo | null> {
    const cacheKey = 'macro_ctx_v2';
    const cached = force ? null : marketCache.get<MacroContextInfo>(cacheKey);
    if (cached) return cached;

    const extractPoint = async (
      symbol: string,
      label: string,
      unit: '' | '%'
    ): Promise<MacroMetricPoint | null> => {
      const chart = await fetchYahooChart(symbol, '1mo', '1d');
      const rawCloses = chart?.indicators?.quote?.[0]?.close || [];
      const rawTimestamps = chart?.timestamp || [];
      const closes: number[] = [];
      let lastTs: number | undefined;
      for (let i = 0; i < rawCloses.length; i++) {
        const c = rawCloses[i];
        if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
          closes.push(c);
          const ts = rawTimestamps[i];
          if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
            lastTs = ts * 1000;
          }
        }
      }
      if (closes.length === 0) return null;
      const last = closes[closes.length - 1];
      const prev = closes.length > 1 ? closes[closes.length - 2] : last;
      const start = closes[0];
      const chg1d = prev > 0 ? ((last - prev) / prev) * 100 : 0;
      const chg20d = start > 0 ? ((last - start) / start) * 100 : 0;
      return {
        symbol,
        label,
        value: Number(last.toFixed(2)),
        change_1d_pct: Number(chg1d.toFixed(2)),
        change_20d_pct: Number(chg20d.toFixed(2)),
        unit,
        as_of_ts: lastTs,
      };
    };

    const [dxy, us10y, vix] = await Promise.all([
      extractPoint('DX-Y.NYB', 'US Dollar Index (DXY)', ''),
      extractPoint('^TNX', 'US 10Y Prinos', '%'),
      extractPoint('^VIX', 'CBOE VIX Volatilnost', ''),
    ]);

    if (!dxy && !us10y && !vix) return null;

    const { risk_mood, risk_mood_label, regime } = deriveMacroRiskMood({ dxy, us10y, vix });

    const parts: string[] = [];
    if (dxy) {
      parts.push(
        `DXY: ${dxy.value.toFixed(2)} (${dxy.change_1d_pct >= 0 ? '+' : ''}${dxy.change_1d_pct.toFixed(2)}% 1D, ${dxy.change_20d_pct >= 0 ? '+' : ''}${dxy.change_20d_pct.toFixed(2)}% 20D)`
      );
    }
    if (us10y) {
      parts.push(
        `US 10Y Prinos: ${us10y.value.toFixed(2)}% (${us10y.change_1d_pct >= 0 ? '+' : ''}${us10y.change_1d_pct.toFixed(2)}% 1D, ${us10y.change_20d_pct >= 0 ? '+' : ''}${us10y.change_20d_pct.toFixed(2)}% 20D)`
      );
    }
    if (vix) {
      parts.push(
        `VIX: ${vix.value.toFixed(2)} (${vix.change_1d_pct >= 0 ? '+' : ''}${vix.change_1d_pct.toFixed(2)}% 1D, ${vix.change_20d_pct >= 0 ? '+' : ''}${vix.change_20d_pct.toFixed(2)}% 20D)`
      );
    }
    parts.push(`Risk Mood: ${risk_mood_label}`);
    parts.push(regime);

    const tsList = [dxy?.as_of_ts, us10y?.as_of_ts, vix?.as_of_ts].filter(
      (t): t is number => typeof t === 'number' && Number.isFinite(t)
    );
    const latestMacroTs = tsList.length > 0 ? Math.max(...tsList) : Date.now();
    const asOfIso = new Date(latestMacroTs).toISOString();
    const asOfLabel = `Makro bar ${new Date(latestMacroTs).toLocaleDateString('sr-RS', {
      day: '2-digit',
      month: '2-digit',
    })}`;

    const info: MacroContextInfo = {
      dxy,
      us10y,
      vix,
      risk_mood,
      risk_mood_label,
      regime,
      summary: parts.join(' · '),
      as_of_iso: asOfIso,
      as_of_label: asOfLabel,
    };
    marketCache.set(cacheKey, info, 600);
    return info;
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

    const assets = await MultiAssetDataProvider.getTopAssets(normalizedType, normalizedType === 'stock' ? 20 : 10);
    if (!assets.length) {
      return {
        asset_type: normalizedType,
        cards: [
          { title: '24h Širina', value: 0, subtitle: 'Nema podataka', icon: 'PIE_CHART', color: 'GREY_400', format: 'percent' },
          { title: 'Lider dana', value: 0, subtitle: 'Nema podataka', icon: 'SHOW_CHART', color: 'GREY_400', format: 'percent_signed' },
          { title: 'Prosek korpe', value: 0, subtitle: 'Nema podataka', icon: 'BAR_CHART', color: 'GREY_400', format: 'percent_signed' },
          { title: 'Praćeno', value: 0, subtitle: 'Instrumenata', icon: 'INSIGHTS', color: 'BLUE_400', format: 'integer' },
        ],
      };
    }

    const changes = assets.map((a) => a.change_24h || 0);
    const avgChange = changes.reduce((s, v) => s + v, 0) / changes.length;

    let leaderIdx = 0;
    for (let i = 1; i < changes.length; i++) {
      if (Math.abs(changes[i]) > Math.abs(changes[leaderIdx])) leaderIdx = i;
    }
    const leader = assets[leaderIdx];
    const leaderChange = changes[leaderIdx];
    const positives = changes.filter((c) => c >= 0).length;
    const decliners = assets.length - positives;
    const breadthPct = Math.round((positives / assets.length) * 100);

    return {
      asset_type: normalizedType,
      cards: [
        {
          title: '24h Širina',
          value: breadthPct,
          subtitle: `${positives} u plusu · ${decliners} u minusu`,
          icon: 'PIE_CHART',
          color: breadthPct >= 60 ? 'GREEN_400' : breadthPct <= 40 ? 'RED_400' : 'AMBER_400',
          format: 'percent',
        },
        {
          title: 'Lider dana',
          value: leaderChange,
          subtitle: `${leader.ticker || 'Leader'} · Najveći pokret`,
          icon: 'SHOW_CHART',
          color: leaderChange >= 0 ? 'GREEN_400' : 'RED_400',
          format: 'percent_signed',
        },
        {
          title: 'Prosek korpe',
          value: avgChange,
          subtitle: `${assets.length} instrumenata`,
          icon: 'BAR_CHART',
          color: avgChange >= 0 ? 'GREEN_400' : 'RED_400',
          format: 'percent_signed',
        },
        {
          title: 'Praćeno',
          value: assets.length,
          subtitle: normalizedType === 'stock' ? 'Akcije i ETF-ovi' : normalizedType === 'index' ? 'Globalni indeksi' : 'Fjučersi i robe',
          icon: 'INSIGHTS',
          color: 'BLUE_400',
          format: 'integer',
        },
      ],
    };
  },

  async getAssetDetails(assetId: string, assetType = 'crypto'): Promise<MarketAssetItem> {
    const resolved = MultiAssetDataProvider.resolveAsset(assetId, assetType);
    if (resolved.asset_type === 'crypto') {
      return CryptoDataProvider.getAssetDetails(resolved.asset_id);
    }
    return MultiAssetDataProvider._getYahooAssetDetails(resolved.asset_id, resolved.asset_type);
  },

  async getPriceHistory(assetId: string, assetType = 'crypto', days = 7, force = false): Promise<PriceHistoryPoint[]> {
    const res = await MultiAssetDataProvider.getHistoryWithMeta(assetId, assetType, days, force);
    return res.history;
  },

  async getDiscoveryAssets(
    assetType = 'crypto',
    mode: 'trending' | 'most_traded' | 'movers' | 'etf' = 'trending'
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
      if (mode === 'etf') {
        const etfDetails = await Promise.all(
          CURATED_ETF_CATALOG.map((e) => MultiAssetDataProvider._getYahooAssetDetails(e.ticker, 'stock'))
        );
        return etfDetails
          .filter((d) => d.current_price > 0)
          .map((d) => ({ ...d, instrument_kind: 'etf' as const }))
          .sort((a, b) => (b.volume_24h || 0) * (b.current_price || 1) - (a.volume_24h || 0) * (a.current_price || 1));
      }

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
            .map((q) => {
              const sym = q.symbol || '';
              const displayName = q.longName || q.shortName || sym;
              const isEtf =
                (q.quoteType || '').toUpperCase() === 'ETF' ||
                isEtfAsset(sym, displayName, 'stock');
              return {
                id: sym,
                name: displayName,
                ticker: sym,
                current_price: Number(q.regularMarketPrice || 0),
                market_cap: Number(q.marketCap || 0),
                volume_24h: Number(q.regularMarketVolume || 0),
                change_24h: Number(q.regularMarketChangePercent || 0),
                icon: STOCK_ICONS.stock,
                asset_type: 'stock',
                instrument_kind: isEtf ? ('etf' as const) : ('equity' as const),
              };
            });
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
      return MultiAssetDataProvider.getTopAssets('stock', 15);
    }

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
  ): Promise<Array<{ id: string; name: string; ticker: string; asset_type: string; instrument_kind?: 'equity' | 'etf'; icon: string }>> {
    const q = (rawQuery || '').trim();
    if (!q) return [];
    const key = q.toLowerCase();
    const asciiKey = key
      .replace(/š/g, 's')
      .replace(/ž/g, 'z')
      .replace(/[čć]/g, 'c')
      .replace(/đ/g, 'd');
    const normFilter = filterAssetType ? filterAssetType.toLowerCase() : '';
    const results: Array<{ id: string; name: string; ticker: string; asset_type: string; instrument_kind?: 'equity' | 'etf'; icon: string }> = [];
    const seen = new Set<string>();

    const pushUnique = (item: { id: string; name: string; ticker: string; asset_type: string; instrument_kind?: 'equity' | 'etf'; icon: string }) => {
      if (normFilter && item.asset_type.toLowerCase() !== normFilter) return;
      const k = `${item.asset_type}:${item.id.toLowerCase()}`;
      if (!seen.has(k)) {
        seen.add(k);
        results.push(item);
      }
    };

    const aliasEntry = INSTRUMENT_ALIASES[key] || INSTRUMENT_ALIASES[asciiKey];
    if (aliasEntry) {
      const [aType, aId] = aliasEntry;
      const aliasName = KNOWN_META[aId]?.name || aId.toUpperCase();
      pushUnique({
        id: aId,
        name: aliasName,
        ticker: aId.toUpperCase(),
        asset_type: aType,
        instrument_kind: aType === 'stock' ? (isEtfAsset(aId, aliasName, aType) ? 'etf' : 'equity') : undefined,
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
      const displayName = quote.shortname || quote.longname || quote.symbol;
      const isEtf =
        mappedType === 'stock' &&
        (qt === 'ETF' || isEtfAsset(quote.symbol, displayName, mappedType));
      pushUnique({
        id: quote.symbol,
        name: displayName,
        ticker: quote.symbol,
        asset_type: mappedType,
        instrument_kind: mappedType === 'stock' ? (isEtf ? 'etf' : 'equity') : undefined,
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
