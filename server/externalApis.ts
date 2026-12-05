import OpenAI from 'openai';
import { marketCache } from './cacheManager.ts';
import { AssetIndicatorCacheService, type PriceHistoryPoint } from './store.ts';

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
}

function extractRssItems(xml: string, limit = 6): Array<{ title: string; link?: string; source?: string }> {
  const items: Array<{ title: string; link?: string; source?: string }> = [];
  const itemRegex = /<item[\s\S]*?<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[0];
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(block);
    const linkMatch = /<link[^>]*>([\s\S]*?)<\/link>/i.exec(block);
    const sourceMatch = /<source[^>]*>([\s\S]*?)<\/source>/i.exec(block);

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
      if (cleaned) items.push({ title: cleaned, link, source });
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

  const map: Record<string, ProviderCandidate | null> = {
    openrouter: orKey
      ? {
          provider: 'openrouter',
          client: new OpenAI({ apiKey: orKey, baseURL: 'https://openrouter.ai/api/v1' }),
          models: ['openrouter/free', 'meta-llama/llama-3-8b-instruct:free', 'google/gemma-2-9b-it:free'],
        }
      : null,
    groq: gqKey
      ? {
          provider: 'groq',
          client: new OpenAI({ apiKey: gqKey, baseURL: 'https://api.groq.com/openai/v1' }),
          models: [process.env.GROQ_MODEL || 'groq/compound'],
        }
      : null,
    openai: oaKey
      ? {
          provider: 'openai',
          client: new OpenAI({ apiKey: oaKey }),
          models: ['gpt-4o-mini'],
        }
      : null,
    zai: zaiKey
      ? {
          provider: 'zai',
          client: new OpenAI({ apiKey: zaiKey, baseURL: 'https://api.z.ai/api/paas/v4/' }),
          models: ['glm-4-flash'],
        }
      : null,
    gemini: geminiKey
      ? {
          provider: 'gemini',
          client: new OpenAI({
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
            client: new OpenAI({ apiKey: lmKey, baseURL: lmBase || 'http://127.0.0.1:1234/v1' }),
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

function buildQuantitativeAnalysis(params: {
  assetName: string;
  ticker: string;
  assetType: string;
  price: number;
  change24h: number;
  indicators: Record<string, number>;
  newsSentimentData: {
    overall_sentiment: number;
    sentiment_category: string;
    headlines: Array<{ text: string; sentiment: string }>;
  };
  orderBookData: string;
  premiumNews: Array<{ source: string; text: string }>;
}): Record<string, unknown> {
  const { assetName, ticker, assetType, price, change24h, indicators, newsSentimentData, orderBookData, premiumNews } =
    params;

  let score = 0;
  if (change24h > 1.0) score += 1;
  else if (change24h < -1.0) score -= 1;

  const rsi = indicators.RSI_14 ?? indicators.rsi14;
  if (typeof rsi === 'number') {
    if (rsi < 35) score += 1;
    else if (rsi > 70) score -= 1;
  }

  const sma20 = indicators.SMA_20 ?? indicators.sma20;
  if (typeof sma20 === 'number' && price > 0) {
    if (price > sma20) score += 1;
    else if (price < sma20) score -= 1;
  }

  const macd = indicators.MACD ?? indicators.macd;
  if (typeof macd === 'number') {
    if (macd > 0) score += 1;
    else if (macd < 0) score -= 1;
  }

  const newsCat = (newsSentimentData.sentiment_category || 'NEUTRAL').toUpperCase();
  if (newsCat === 'POSITIVE') score += 1;
  else if (newsCat === 'NEGATIVE') score -= 1;

  const stance = score >= 1 ? 'BULLISH' : score <= -1 ? 'BEARISH' : 'NEUTRAL';
  const recommendation = score >= 2 ? 'BUY' : score <= -2 ? 'SELL' : 'HOLD';
  const newsScore = newsCat === 'POSITIVE' ? 'BULLISH' : newsCat === 'NEGATIVE' ? 'BEARISH' : 'NEUTRAL';

  const bbUpper = indicators.bb_upper;
  const bbLower = indicators.bb_lower;
  const bbWidthPct =
    typeof bbUpper === 'number' && typeof bbLower === 'number' && price > 0
      ? ((bbUpper - bbLower) / price) * 100
      : Math.abs(change24h) * 2;
  const riskLevel = bbWidthPct > 12 || Math.abs(change24h) > 5 ? 'HIGH' : bbWidthPct > 5 ? 'MEDIUM' : 'LOW';

  const topHeadline =
    premiumNews[0]?.text ||
    newsSentimentData.headlines?.[0]?.text ||
    `Praćenje tržišnih kretanja za ${assetName} (${ticker}).`;

  const catalysts: string[] = [];
  catalysts.push(
    `24h promena za ${assetName} (${ticker}): ${change24h >= 0 ? '+' : ''}${change24h.toFixed(2)}% pri ceni $${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`
  );
  if (typeof rsi === 'number' || typeof sma20 === 'number' || typeof macd === 'number') {
    const parts: string[] = [];
    if (typeof rsi === 'number') parts.push(`RSI(14)=${rsi}`);
    if (typeof sma20 === 'number') parts.push(`SMA(20)=$${sma20.toFixed(2)}`);
    if (typeof macd === 'number') parts.push(`MACD=${macd}`);
    catalysts.push(`Tehnički indikatori (30d): ${parts.join(', ')}.`);
  }
  if (assetType === 'crypto' && orderBookData && !orderBookData.includes('nije dostupan')) {
    catalysts.push(orderBookData);
  } else if (newsSentimentData.headlines?.[0]?.text && !newsSentimentData.headlines[0].text.startsWith('Nema pronađenih')) {
    catalysts.push(`Google News: ${newsSentimentData.headlines[0].text}`);
  }

  const drift = stance === 'BULLISH' ? 1.035 : stance === 'BEARISH' ? 0.965 : 1.005;
  const expected = Number((price * drift).toFixed(price < 1 ? 4 : 2));
  const bull = Number((price * (drift + 0.065)).toFixed(price < 1 ? 4 : 2));
  const bear = Number((price * (drift - 0.075)).toFixed(price < 1 ? 4 : 2));
  const confidence = Math.min(82, Math.max(52, 60 + Math.abs(score) * 5));

  return {
    news_sentiment: {
      score: newsScore,
      headline: topHeadline,
    },
    stance,
    summary: `Kvantitativna analiza za ${assetName} (${ticker}) na osnovu 30-dnevne istorije cena, tehničkih indikatora i sentimenta vesti pokazuje ${stance.toLowerCase()} signal (${recommendation}).`,
    catalysts,
    recommendation,
    risk_level: riskLevel,
    forecast: {
      expected,
      bull,
      bear,
      confidence,
    },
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
  news: { sentiment_category?: string; headlines?: Array<{ text?: string }> };
  poly: string;
}): string {
  const { instrumentName, ticker, assetType, price, change, series, ind, news, poly } = params;
  const now = new Date();
  const today = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}.`;
  const fmt = (v: unknown) => (v !== null && v !== undefined ? String(v) : 'N/A');
  const rsi = typeof ind.RSI_14 === 'number' ? ind.RSI_14 : 50;
  const sma20 = typeof ind.SMA_20 === 'number' ? ind.SMA_20 : price;
  const trendLabel = price >= sma20 ? 'iznad SMA_20 (pozitivan zamah)' : 'ispod SMA_20 (pritisak prodaje)';
  const rsiLabel = rsi > 70 ? 'prekupljeno (>70)' : rsi < 30 ? 'preprodato (<30)' : 'neutralna zona (30-70)';
  const heads = (news.headlines || []).slice(0, 4).map((h) => `- ${h.text || ''}`).join('\n');

  return `# Finansijski Izveštaj: ${instrumentName} (${ticker})

**Datum analize:** ${today} | **Tip:** ${assetType.toUpperCase()} | **Trenutna cena:** $${price.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })} (${change >= 0 ? '+' : ''}${change.toFixed(2)}%)

---

## 1. Tehnička analiza (${instrumentName})
- **Cena u odnosu na prosek:** Cena se nalazi ${trendLabel}.
- **SMA_20:** ${fmt(ind.SMA_20)} | **EMA_20:** ${fmt(ind.EMA_20)}
- **RSI_14:** ${fmt(ind.RSI_14)} (${rsiLabel})
- **MACD:** ${fmt(ind.MACD)} | **Signal:** ${fmt(ind.MACD_signal)} | **Histogram:** ${fmt(ind.MACD_histogram)}
- **Bollinger Bands:** Gornja ${fmt(ind.BB_upper)} | Srednja ${fmt(ind.BB_middle)} | Donja ${fmt(ind.BB_lower)}
- **Stochastic K/D:** ${fmt(ind.Stochastic_K)} / ${fmt(ind.Stochastic_D)} | **Williams %R:** ${fmt(ind.Williams_R)}
- **Poslednjih 10 perioda:** ${series.join(', ') || 'N/A'}

## 2. Fundamentalni faktori i tržišni kontekst
- **Sentiment vesti:** ${news.sentiment_category || 'NEUTRAL'}
- **Polymarket:** ${String(poly).slice(0, 200)}

${heads || '- Nema izdvojenih naslova u ovom trenutku.'}

## 3. Prognoza (kratkoročna i srednjoročna)
- **Podrška (Support):** $${fmt(ind.BB_lower ?? Number((price * 0.94).toFixed(2)))}
- **Otpor (Resistance):** $${fmt(ind.BB_upper ?? Number((price * 1.06).toFixed(2)))}
- **7D projekcija:** Raspon $${(price * 0.94).toFixed(2)} – $${(price * 1.06).toFixed(2)} u zavisnosti od održavanja nivoa SMA_20.

## 4. Preporuka i nivo rizika
- **Kvantitativni signal:** ${price >= sma20 && rsi < 70 ? 'HOLD / BUY' : price < sma20 && rsi > 35 ? 'HOLD / OPREZ' : 'HOLD'}
- **Napomena:** Izveštaj je generisan iz živih tržišnih i tehničkih podataka. Za punu AI narativnu sintezu podesite važeći API ključ (\`OPENROUTER_API_KEY\`, \`GROQ_API_KEY\`, \`OPENAI_API_KEY\` ili \`GEMINI_API_KEY\`).`;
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
    const limit = days <= 7 ? 42 : Math.min(days, 90);

    // Prefer Binance klines when pair exists for accurate OHLC + volume candles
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
    const cgDays = days <= 7 ? 7 : days <= 30 ? 30 : 90;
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
        { vs_currency: 'usd', days }
      ),
    ]);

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
      const step = Math.max(1, Math.floor(history.length / 60));
      return history.filter((_, idx) => idx % step === 0);
    }

    if (chartData?.prices && chartData.prices.length > 0) {
      const volumes = chartData.total_volumes || [];
      const history: PriceHistoryPoint[] = chartData.prices.map(([ts, price], i) => ({
        date: formatChartDate(ts, days <= 7),
        price: Number(price),
        volume: volumes[i] ? Number(volumes[i][1] || 0) : 0,
      }));
      const step = Math.max(1, Math.floor(history.length / 60));
      return history.filter((_, idx) => idx % step === 0);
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
  '^GSPC': { name: 'S&P 500', approxMarketCap: 49e12 },
  '^IXIC': { name: 'NASDAQ Composite', approxMarketCap: 28e12 },
  '^DJI': { name: 'Dow Jones Industrial Average', approxMarketCap: 16e12 },
  '^GDAXI': { name: 'DAX PERFORMANCE-INDEX', approxMarketCap: 2.2e12 },
  '^FTSE': { name: 'FTSE 100', approxMarketCap: 2.8e12 },
  'GC=F': { name: 'Gold Futures' },
  'SI=F': { name: 'Silver Futures' },
  'CL=F': { name: 'Crude Oil Futures' },
  'NG=F': { name: 'Natural Gas Futures' },
  'HG=F': { name: 'Copper Futures' },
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
    const range = days >= 60 ? '3mo' : days >= 30 ? '1mo' : '7d';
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
    const step = Math.max(1, Math.floor(history.length / 60));
    return history.filter((_, idx) => idx % step === 0);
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

  async searchAssets(rawQuery: string): Promise<Array<{ id: string; name: string; ticker: string; asset_type: string; icon: string }>> {
    const q = (rawQuery || '').trim();
    if (!q) return [];
    const key = q.toLowerCase();
    const results: Array<{ id: string; name: string; ticker: string; asset_type: string; icon: string }> = [];
    const seen = new Set<string>();

    const pushUnique = (item: { id: string; name: string; ticker: string; asset_type: string; icon: string }) => {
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

    const [yahooRes, cgRes] = await Promise.all([
      (async () => {
        try {
          const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=5&newsCount=0`;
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
      })(),
      CryptoDataProvider.fetchJson<{
        coins?: Array<{ id?: string; name?: string; symbol?: string; thumb?: string }>;
      }>(`${CryptoDataProvider.COINGECKO_BASE_URL}/search`, { query: q }),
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

    for (const coin of (cgRes?.coins || []).slice(0, 4)) {
      if (!coin.id) continue;
      pushUnique({
        id: coin.id,
        name: coin.name || coin.id,
        ticker: (coin.symbol || coin.id).toUpperCase(),
        asset_type: 'crypto',
        icon: coin.thumb || '🪙',
      });
    }

    return results.slice(0, 8);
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

const POLY_RELEVANT_KEYWORDS = [
  'finance', 'economy', 'inflation', 'interest rate', 'fed', 'federal reserve',
  'recession', 'gdp', 'unemployment', 'treasury', 'bond', 'yield', 'dollar',
  'currency', 'commodity', 'gold', 'silver', 'oil', 'wti', 'futures', 'vix',
  'stock market', 'stock', 'equity', 'earnings', 'sp500', 's&p 500', 's&p',
  'dow', 'dow jones', 'nasdaq', 'russell', 'nikkei', 'dax', 'ftse',
  'crypto', 'bitcoin', 'ethereum', 'solana', 'xrp', 'market cap',
];

const POLY_EXCLUDE_KEYWORDS = [
  'ncaab', 'nba', 'nhl', 'vs.', 'eagles', 'devils', 'clippers', 'heat',
  'cavs', 'bruins', 'jets', 'hawks', 'wizards', 'magic', 'globes', 'oscars',
  'grammys', 'award', 'actress', 'actor', 'presidential', 'election', 'mayoral',
  'nomination', 'mugshot', 'trump', 'biden', 'haley', 'youngkin', 'newsom',
  'hunter biden', '[new market]', 'awefawefawef', 'test', 'demo',
];

export const PolymarketProvider = {
  CLOB_API_URL: 'https://clob.polymarket.com/markets',

  _scoreMarket(m: PolymarketRawMarket, assetLower: string): { score: number; question: string; oddsText: string } | null {
    const question = String(m.question || m.description || '').trim();
    if (!question) return null;
    const qLower = question.toLowerCase();

    if (POLY_EXCLUDE_KEYWORDS.some((ex) => qLower.includes(ex))) return null;

    const matchesAsset = Boolean(assetLower && qLower.includes(assetLower));
    const matchesFinance = POLY_RELEVANT_KEYWORDS.some((kw) => qLower.includes(kw));
    if (!matchesAsset && !matchesFinance) return null;

    const isActive = Boolean(m.active) && !Boolean(m.closed);
    let score = isActive ? 100 : m.closed ? 10 : 0;
    if (matchesAsset) score += 80;

    const vol24 = Number(m.volume24hr || m.volume_24h || 0) || 0;
    const volTotal = Number(m.volumeNum || m.volume || 0) || 0;
    score += Math.min(vol24 / 1000, 25) + Math.min(volTotal / 100000, 10);

    const endRaw = m.end_date_iso || m.endDate;
    if (endRaw) {
      const endMs = Date.parse(endRaw);
      if (!Number.isNaN(endMs)) {
        const ageDays = (Date.now() - endMs) / (1000 * 60 * 60 * 24);
        if (ageDays <= 30) score += 30;
        else if (ageDays <= 180) score += 20;
        else if (ageDays <= 365) score += 10;
        else if (ageDays > 730) score -= 15;
      }
    }

    let oddsText = 'N/A';
    if (Array.isArray(m.tokens) && m.tokens.length > 0) {
      oddsText = m.tokens
        .slice(0, 2)
        .map((t) => `${t.outcome || 'Outcome'}: ${t.price !== undefined ? `${Math.round(Number(t.price) * 100)}%` : 'N/A'}`)
        .join(' / ');
    } else if (m.outcome_prices && typeof m.outcome_prices === 'object') {
      const yes = m.outcome_prices.Yes ?? m.outcome_prices.yes;
      if (yes !== undefined) oddsText = `Yes: ${yes}`;
    } else if (Array.isArray(m.outcomes) && Array.isArray(m.outcomePrices)) {
      oddsText = m.outcomes
        .slice(0, 2)
        .map((o, idx) => `${o}: ${m.outcomePrices?.[idx] ?? 'N/A'}`)
        .join(' / ');
    }

    return { score, question, oddsText };
  },

  async getStructuredOdds(assetName: string): Promise<Array<{ question: string; odds: string }>> {
    const cacheKey = `poly_struct_${assetName.toLowerCase()}`;
    const cached = marketCache.get<Array<{ question: string; odds: string }>>(cacheKey);
    if (cached) return cached;

    let out: Array<{ question: string; odds: string }> = [];
    try {
      const res = await fetch(`${PolymarketProvider.CLOB_API_URL}?active=true&order=desc`, {
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const json = (await res.json()) as PolymarketRawMarket[] | { data?: PolymarketRawMarket[] };
        const markets = Array.isArray(json) ? json : json.data || [];
        const assetLower = assetName.trim().toLowerCase();
        out = markets
          .map((m) => PolymarketProvider._scoreMarket(m, assetLower))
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

  async getMarketOdds(assetName: string): Promise<string> {
    const structured = await PolymarketProvider.getStructuredOdds(assetName);
    if (structured.length === 0) return 'Nema dostupnih podataka sa Polymarket-a.';
    return structured.slice(0, 2).map((t) => `Polymarket: '${t.question}' (${t.odds})`).join(' | ');
  },
};

export const PremiumNewsProvider = {
  SOURCES: {
    CoinDesk: 'https://www.coindesk.com/arc/outboundfeeds/rss/',
    TheBlock: 'https://www.theblock.co/rss.xml',
    CoinTelegraph: 'https://cointelegraph.com/rss',
  } as Record<string, string>,

  async getPremiumNews(assetName: string): Promise<Array<{ source: string; text: string; sentiment: string; link?: string }>> {
    const headlines: Array<{ source: string; text: string; sentiment: string; link?: string }> = [];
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
              headlines.push({ source: sourceName, text: item.title, sentiment: 'neutral', link: item.link });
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
  const n = closes.length;
  const n20 = Math.min(20, n);
  const n14 = Math.min(14, n);

  const round4 = (v: number | null | undefined) =>
    typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(4)) : null;

  const last20 = closes.slice(-n20);
  const sma20 = last20.reduce((a, b) => a + b, 0) / n20;
  const variance20 = last20.reduce((a, p) => a + Math.pow(p - sma20, 2), 0) / Math.max(1, n20 - 1);
  const std20 = Math.sqrt(variance20);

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

  return {
    SMA_20: round4(sma20),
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

  if (direction === 'SHORT') {
    entryLow = p - atr * 0.15;
    entryHigh = p + atr * 0.35;
    stopLoss = p + atr * 1.5;
    target1 = Math.max(p * 0.65, p - atr * 2.4);
    target2 = Math.max(p * 0.5, p - atr * 3.8);
  }

  const riskDist = Math.max(1e-6, Math.abs(p - stopLoss));
  const rewardDist = Math.abs(target1 - p);
  const rr = Number((rewardDist / riskDist).toFixed(2));

  return {
    direction,
    horizon: '3–14 dana',
    entry_ref: rnd(p),
    entry_low: rnd(Math.max(0.0001, entryLow)),
    entry_high: rnd(entryHigh),
    stop_loss: rnd(Math.max(0.0001, stopLoss)),
    target_1: rnd(target1),
    target_2: rnd(target2),
    risk_reward: rr,
    atr14: Number(atr.toFixed(p < 1 ? 4 : 2)),
    atr_pct: atrPct,
    support_level: support,
    resistance_level: resistance,
  };
}

export const AIServiceProvider = {
  async getOrderBookWalls(ticker: string): Promise<string> {
    const symbol = `${ticker.toUpperCase()}USDT`;
    const url = `https://api.binance.com/api/v3/depth?symbol=${encodeURIComponent(symbol)}&limit=100`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (res.ok) {
        const data = (await res.json()) as {
          bids?: Array<[string, string]>;
          asks?: Array<[string, string]>;
        };
        const bids = data.bids || [];
        const asks = data.asks || [];
        if (!bids.length || !asks.length) return `Nema L2 podataka za ${symbol}.`;

        const bestBid = bids.reduce((a, b) => (Number(b[1]) > Number(a[1]) ? b : a));
        const bestAsk = asks.reduce((a, b) => (Number(b[1]) > Number(a[1]) ? b : a));
        return `L2 DUBINA (${ticker.toUpperCase()}): Glavni Support zid je na $${Number(bestBid[0]).toFixed(4)} (Vol: ${Number(bestBid[1]).toFixed(0)}). Glavni Resistance zid je na $${Number(bestAsk[0]).toFixed(4)} (Vol: ${Number(bestAsk[1]).toFixed(0)}).`;
      }
    } catch {
      // ignore
    }
    return 'L2 Order Book trenutno nije dostupan.';
  },

  async getNewsAndSentiment(assetName: string, assetType = 'crypto') {
    const cacheKey = `news_v2_${assetType}_${assetName.toLowerCase()}`;
    const cached = marketCache.get<{
      overall_sentiment: number;
      sentiment_category: string;
      headlines: RssHeadlineItem[];
    }>(cacheKey);
    if (cached) return cached;

    const suffixMap: Record<string, string> = {
      crypto: 'cryptocurrency price',
      stock: 'stock earnings market',
      index: 'stock market index',
      commodity: 'commodity futures price',
    };
    const suffix = suffixMap[assetType] || 'market';
    const query = encodeURIComponent(`${assetName} ${suffix}`);
    const url = `https://news.google.com/rss/search?q=${query}&hl=en-US&gl=US&ceid=US:en`;

    const positiveWords = [
      'surge', 'jump', 'bull', 'high', 'gain', 'buy', 'up', 'soar',
      'adopt', 'rally', 'rise', 'boost', 'record', 'growth', 'beats',
    ];
    const negativeWords = [
      'crash', 'drop', 'bear', 'low', 'lose', 'sell', 'down', 'hack',
      'scam', 'sue', 'sec', 'fall', 'slump', 'miss', 'recession',
      'inflation', 'fear', 'concern', 'warning', 'cut', 'layoff',
    ];

    const headlines: RssHeadlineItem[] = [];
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const xml = await res.text();
        const items = extractRssItems(xml, 6);
        for (const item of items) {
          const lower = item.title.toLowerCase();
          let sentiment = 'neutral';
          if (positiveWords.some((w) => lower.includes(w))) sentiment = 'positive';
          else if (negativeWords.some((w) => lower.includes(w))) sentiment = 'negative';
          headlines.push({
            text: item.title,
            sentiment,
            link: item.link,
            source: item.source || 'Google News',
          });
        }
      }
    } catch {
      // ignore
    }

    if (!headlines.length) {
      headlines.push({ text: `Nema pronađenih vesti za ${assetName}.`, sentiment: 'neutral' });
    }

    const pos = headlines.filter((h) => h.sentiment === 'positive').length;
    const neg = headlines.filter((h) => h.sentiment === 'negative').length;
    const score = Math.max(0.1, Math.min(0.9, 0.5 + pos * 0.1 - neg * 0.1));
    const cat = score > 0.6 ? 'POSITIVE' : score < 0.4 ? 'NEGATIVE' : 'NEUTRAL';

    const result = { overall_sentiment: score, sentiment_category: cat, headlines };
    marketCache.set(cacheKey, result, 21600);
    return result;
  },

  async getAssetTelemetry(assetId: string, assetType: string, assetName: string, ticker: string) {
    const resolved = MultiAssetDataProvider.resolveAsset(assetId || ticker, assetType);
    const [hist90, news, orderBookRaw, polymarket, premiumNews] = await Promise.all([
      MultiAssetDataProvider.getPriceHistory(resolved.asset_id, resolved.asset_type, 90),
      AIServiceProvider.getNewsAndSentiment(assetName || ticker, resolved.asset_type),
      resolved.asset_type === 'crypto'
        ? AIServiceProvider.getOrderBookWalls(ticker)
        : Promise.resolve('L2 Order Book je dostupan samo za kripto parove.'),
      PolymarketProvider.getStructuredOdds(assetName || ticker),
      resolved.asset_type === 'crypto'
        ? PremiumNewsProvider.getPremiumNews(assetName || ticker)
        : Promise.resolve([]),
    ]);

    const indicators = computeFullIndicators(hist90);
    const lastPrice = hist90.length > 0 ? hist90[hist90.length - 1].price : 0;
    const tradeSetup = lastPrice > 0 ? calcSwingTradeSetup({ price: lastPrice, indicators }) : null;
    const mergedNews: RssHeadlineItem[] = [
      ...news.headlines,
      ...premiumNews.map((p) => ({
        text: p.text,
        sentiment: p.sentiment,
        source: p.source,
        link: p.link,
      })),
    ];

    return {
      indicators,
      trade_setup: tradeSetup,
      order_book: orderBookRaw,
      sentiment_category: news.sentiment_category,
      overall_sentiment: news.overall_sentiment,
      headlines: mergedNews.slice(0, 8),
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
    const allPrices = historyData.map((h) => Number(h.price.toFixed(4)));
    const priceTrend = allPrices.slice(-10);

    const indicators = calcIndicators(allPrices);
    const fullIndicators = computeFullIndicators(historyData);
    const indStr =
      Object.keys(indicators).length > 0
        ? Object.entries(indicators)
            .map(([k, v]) => `${k.toUpperCase()}=${v}`)
            .join(', ')
        : 'Nema dovoljno podataka';

    const lastVolume = historyData.length > 0 ? historyData[historyData.length - 1].volume || 0 : 0;
    const volStr = lastVolume ? `Vol: ${Math.round(lastVolume).toLocaleString()}` : 'Vol: N/A';

    const [orderBookData, newsSentimentData, polymarketOdds, premiumNews] = await Promise.all([
      AIServiceProvider.getOrderBookWalls(ticker),
      AIServiceProvider.getNewsAndSentiment(assetName, assetType),
      PolymarketProvider.getMarketOdds(assetName),
      PremiumNewsProvider.getPremiumNews(assetName),
    ]);

    const newsCat = newsSentimentData.sentiment_category || 'NEUTRAL';
    const newsHeadlinesStr = newsSentimentData.headlines
      .slice(0, 4)
      .map((h) => h.text.slice(0, 80))
      .join('; ');

    const candidates = getProviderCandidates();
    if (candidates.length > 0) {
      const messages: Array<{ role: 'system' | 'user'; content: string }> = [
        {
          role: 'system',
          content: `Kvantni swing-trading analitičar (horizont 3-14 dana). DANAŠNJI DATUM: ${trenutniDatum}.
Analiziraš ISKLJUČIVO sredstvo: ${assetName} (${ticker}).
Ignorisi sve ostale instrumente koji se pominju u vestima osim ako DIREKTNO utiču na ${assetName}.
Sintetiši podatke i vrati ISKLJUČIVO čisti JSON bez markdown formata.

VAŽNO: Trenutna cena je TAČNO $${cena}. Forecast mora biti realna projekcija ove cene za 7 dana.
Dozvoljeni opseg: expected/bull/bear MORA biti između ${(cena * 0.7).toFixed(2)} i ${(cena * 1.5).toFixed(2)}. NE SMEŠ koristiti cene iz starog training data!
Katalizatori moraju biti specifični za ${assetName}, ne za druga sredstva.

Struktura (zameni placeholder vrednosti stvarnim brojevima blizu $${cena}):
{
"news_sentiment": {"score": "BULLISH/BEARISH/NEUTRAL", "headline": "Najvažnija vest o ${assetName} u jednoj rečenici"},
"stance": "BULLISH",
"summary": "Kratka sinteza za ${assetName}.",
"catalysts": ["katalizator specifičan za ${assetName}"],
"recommendation": "BUY",
"risk_level": "LOW",
"forecast": {"expected": ${(cena * 1.03).toFixed(2)}, "bull": ${(cena * 1.1).toFixed(2)}, "bear": ${(cena * 0.92).toFixed(2)}, "confidence": 75}
}`,
        },
        {
          role: 'user',
          content: `Analiziraj: ${assetName} (${ticker})\nTrenutna cena: $${cena}, Promena24h: ${promena.toFixed(2)}%\nTrend(10t): ${JSON.stringify(priceTrend)}\nIndikatori: ${indStr}\n${volStr}\nL2: ${orderBookData.slice(0, 150)}\nNews sentiment za ${assetName}: ${newsCat} | ${newsHeadlinesStr}\nOpklade: ${polymarketOdds.slice(0, 150)}\nPremium vesti: ${JSON.stringify(premiumNews).slice(0, 200)}`,
        },
      ];

      for (const cand of candidates) {
        for (const activeModel of cand.models) {
          try {
            const resp = await cand.client.chat.completions.create({
              model: activeModel,
              max_tokens: 4096,
              messages,
              temperature: 0.2,
            });
            const rawContent = resp.choices?.[0]?.message?.content;
            if (!rawContent) throw new Error('Model je vratio prazan odgovor.');
            const cleaned = rawContent.replace(/```json/g, '').replace(/```/g, '').trim();
            const parsed = JSON.parse(cleaned) as Record<string, unknown>;
            parsed.trade_setup = calcSwingTradeSetup({
              price: cena,
              stance: String(parsed.stance || 'NEUTRAL'),
              recommendation: String(parsed.recommendation || 'HOLD'),
              indicators: fullIndicators,
            });
            return parsed;
          } catch {
            // Try next candidate or fall back to quantitative live-data synthesis
          }
        }
      }
    }

    const quant = buildQuantitativeAnalysis({
      assetName,
      ticker,
      assetType,
      price: cena,
      change24h: promena,
      indicators,
      newsSentimentData,
      orderBookData,
      premiumNews,
    });
    quant.trade_setup = calcSwingTradeSetup({
      price: cena,
      stance: String(quant.stance || 'NEUTRAL'),
      recommendation: String(quant.recommendation || 'HOLD'),
      indicators: fullIndicators,
    });
    return quant;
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
          ind.RSI_14 !== undefined ? `RSI(14): ${ind.RSI_14}` : '',
          ind.SMA_20 !== undefined ? `SMA(20): $${ind.SMA_20}` : '',
          ind.MACD !== undefined ? `MACD: ${ind.MACD} (Signal: ${ind.MACD_signal ?? 'N/A'})` : '',
          ind.BB_lower !== undefined && ind.BB_upper !== undefined
            ? `Bollinger: $${ind.BB_lower} – $${ind.BB_upper}`
            : '',
          `Sentiment vesti: ${telemetry.sentiment_category}`,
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
      const rsi14 = typeof ind.RSI_14 === 'number' ? ind.RSI_14 : null;
      const bbLow = typeof ind.BB_lower === 'number' ? ind.BB_lower : null;
      const bbHigh = typeof ind.BB_upper === 'number' ? ind.BB_upper : null;

      const lines: string[] = [];
      if (qLower.includes('zašto') || qLower.includes('pomeril') || qLower.includes('vest')) {
        lines.push(
          `**Pregled kretanja za ${aName} (${aTicker}):** Cena trenutno iznosi **$${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}** (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% u poslednja 24h).`
        );
        lines.push(`Medijski sentiment iz RSS izvora je **${telemetry.sentiment_category}**.`);
        if (telemetry.headlines[0]?.text) {
          lines.push(`Glavni naslov: *"${telemetry.headlines[0].text}"*`);
        }
      } else if (qLower.includes('podrš') || qLower.includes('otpor') || qLower.includes('indikator') || qLower.includes('tehni')) {
        lines.push(`**Tehnički presek za ${aName} (${aTicker}):**`);
        if (rsi14 !== null) {
          const rsiDesc = rsi14 > 70 ? 'zona prekupljenosti (>70)' : rsi14 < 30 ? 'zona preprodanosti (<30)' : 'neutralan zamah';
          lines.push(`- **RSI (14):** ${rsi14} (${rsiDesc})`);
        }
        if (sma20 !== null) {
          lines.push(`- **SMA (20):** $${sma20.toFixed(2)} — cena je ${price >= sma20 ? 'iznad' : 'ispod'} 20-dnevnog proseka`);
        }
        if (bbLow !== null && bbHigh !== null) {
          lines.push(`- **Bollinger opseg (podrška/otpor):** $${bbLow.toFixed(2)} – $${bbHigh.toFixed(2)}`);
        }
        if (telemetry.order_book && !telemetry.order_book.includes('nije dostupan') && !telemetry.order_book.includes('samo za kripto')) {
          lines.push(`- **${telemetry.order_book}**`);
        }
      } else {
        lines.push(`**Kvantitativni sažetak za ${aName} (${aTicker}):**`);
        lines.push(
          `- **Cena:** $${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%)`
        );
        if (rsi14 !== null && sma20 !== null) {
          lines.push(`- **Momentum:** RSI(14)=${rsi14}, SMA(20)=$${sma20.toFixed(2)}, MACD=${ind.MACD ?? 'N/A'}`);
        }
        if (telemetry.polymarket.length > 0) {
          lines.push(`- **Polymarket:** ${telemetry.polymarket[0].question} (${telemetry.polymarket[0].odds})`);
        }
        if (telemetry.headlines[0]?.text) {
          lines.push(`- **Aktuelno u vestima:** ${telemetry.headlines[0].text}`);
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
    const cached = AssetIndicatorCacheService.get(coinId, 'crypto');
    if (cached) {
      return {
        current_price: cached.current_price,
        change_percent: cached.change_percent,
        price_series: cached.price_series,
        name: coinId,
        indicators: cached.indicators,
      };
    }

    const [details, history] = await Promise.all([
      CryptoDataProvider.getAssetDetails(coinId),
      CryptoDataProvider.getPriceHistory(coinId, 30),
    ]);

    const allPrices = history.map((h) => Number(h.price.toFixed(4)));
    const series = allPrices.slice(-10);
    const rawInd = calcIndicators(allPrices);
    const indicators: Record<string, number | null> = {};
    if (rawInd.sma20 !== undefined) indicators.SMA_20 = rawInd.sma20;
    if (rawInd.ema12 !== undefined) indicators.EMA_20 = rawInd.ema12;
    if (rawInd.rsi14 !== undefined) indicators.RSI_14 = rawInd.rsi14;
    if (rawInd.macd !== undefined) indicators.MACD = rawInd.macd;
    if (rawInd.bb_upper !== undefined) indicators.BB_upper = rawInd.bb_upper;
    if (rawInd.bb_middle !== undefined) indicators.BB_middle = rawInd.bb_middle;
    if (rawInd.bb_lower !== undefined) indicators.BB_lower = rawInd.bb_lower;

    const currentPrice = details?.current_price || 0;
    const changePercent = details?.change_24h || 0;

    AssetIndicatorCacheService.save(coinId, 'crypto', currentPrice, changePercent, series, indicators);

    return {
      current_price: currentPrice,
      change_percent: changePercent,
      price_series: series,
      name: details?.name || coinId,
      indicators,
    };
  },

  async _collectStockData(ticker: string) {
    const cached = AssetIndicatorCacheService.get(ticker, 'stock');
    if (cached) {
      return {
        current_price: cached.current_price,
        change_percent: cached.change_percent,
        price_series: cached.price_series,
        name: ticker,
        indicators: cached.indicators,
      };
    }

    const [details, hist3mo] = await Promise.all([
      MultiAssetDataProvider._getYahooAssetDetails(ticker, 'stock'),
      MultiAssetDataProvider._getYahooHistory(ticker, 90),
    ]);

    if (!hist3mo.length) {
      return { error: `Nema podataka za ${ticker}` };
    }

    const current = hist3mo[hist3mo.length - 1].price;
    const prev = hist3mo.length > 1 ? hist3mo[hist3mo.length - 2].price : current;
    const change = prev ? ((current - prev) / prev) * 100 : 0;
    const series = hist3mo.slice(-10).map((h) => Number(h.price.toFixed(4)));
    const indicators = computeFullIndicators(hist3mo);

    AssetIndicatorCacheService.save(ticker, 'stock', current, change, series, indicators);

    return {
      current_price: current,
      change_percent: change,
      price_series: series,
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

    const [newsResult, polyResult] = await Promise.all([
      AIServiceProvider.getNewsAndSentiment(instrumentName, normalized).catch(() => ({
        headlines: [],
        sentiment_category: 'NEUTRAL',
      })),
      PolymarketProvider.getMarketOdds(instrumentName).catch(() => 'Nema podataka.'),
    ]);

    const candidates = getProviderCandidates();
    const ind = marketData.indicators || {};
    const price = marketData.current_price || 0;
    const change = marketData.change_percent || 0;
    const series = marketData.price_series || [];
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
    const fmt = (v: unknown) => (v !== null && v !== undefined ? String(v) : 'N/A');

    let usedProvider = 'quantitative-engine';
    let reportText = '';

    if (candidates.length > 0) {
      const systemMsg =
        'Ti si ekspertski finansijski analitičar sa 20 godina iskustva. Piši izveštaje isključivo na srpskom jeziku. Pružaj konkretne, podacima potkrepljene analize sa jasnim zaključcima.';
      const userMsg = `Napiši detaljan finansijski izveštaj za sledeći instrument:

**Instrument:** ${instrumentName} (${ticker}) — ${typeLabel}
**Datum analize:** ${today}
**Trenutna cena:** $${price.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}
**Promena (24h/dan):** ${change >= 0 ? '+' : ''}${change.toFixed(2)}%
**Trend cene (posledn. 10 perioda):** ${JSON.stringify(series)}

**Tehnički indikatori:**
- SMA_20: ${fmt(ind.SMA_20)}
- EMA_20: ${fmt(ind.EMA_20)}
- RSI_14: ${fmt(ind.RSI_14)}
- MACD: ${fmt(ind.MACD)} | Signal: ${fmt(ind.MACD_signal)} | Histogram: ${fmt(ind.MACD_histogram)}
- Bollinger: Gornja ${fmt(ind.BB_upper)} | Srednja ${fmt(ind.BB_middle)} | Donja ${fmt(ind.BB_lower)}
- Stochastic K/D: ${fmt(ind.Stochastic_K)} / ${fmt(ind.Stochastic_D)}
- Williams %R: ${fmt(ind.Williams_R)}

**Sentiment vesti:** ${newsResult.sentiment_category || 'NEUTRAL'}
**Relevantne vesti:** ${JSON.stringify(heads)}
**Polymarket:** ${String(polyResult).slice(0, 200)}

Struktura izveštaja:
1. Tehnička analiza (${instrumentName})
2. Fundamentalni faktori i tržišni kontekst
3. Prognoza (kratkoročna i srednjoročna)
4. Preporuka i nivo rizika

Navedi konkretne cene, procente i nivoe podrške/otpora.`;

      for (const cand of candidates) {
        for (const model of cand.models) {
          try {
            const chatMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
              { role: 'system', content: systemMsg },
              { role: 'user', content: userMsg },
            ];
            let assembled = '';
            const maxContinuations = 2;

            for (let step = 0; step <= maxContinuations; step++) {
              const resp = await cand.client.chat.completions.create({
                model,
                messages: chatMessages,
                max_tokens: 2048,
                temperature: 0.4,
              });
              const choice = resp.choices?.[0];
              const chunk = choice?.message?.content || '';
              if (!chunk) break;
              assembled += (assembled ? '\n' : '') + chunk;

              if (choice?.finish_reason !== 'length') break;
              chatMessages.push({ role: 'assistant', content: chunk });
              chatMessages.push({
                role: 'user',
                content: 'Nastavi izveštaj tačno tamo gde je stao, bez ponavljanja prethodnog teksta.',
              });
            }

            if (assembled) {
              reportText = assembled;
              usedProvider = cand.provider;
              break;
            }
          } catch {
            // try next candidate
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
