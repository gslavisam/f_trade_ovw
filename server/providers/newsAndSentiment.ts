import { marketCache } from '../cacheManager.ts';
import {
  extractRssItems,
  formatCompactUsd,
  isEtfAsset,
  type BinanceFuturesMetrics,
  type NewsEventType,
  type OrderBookZones,
  type RssHeadlineItem,
} from '../types.ts';

export function classifyNewsEventType(title: string): NewsEventType {
  const t = (title || '').toLowerCase();
  if (/\b(10-q|10-k|8-k|sec filing|form 4)\b/i.test(t)) return 'SEC_FILING';
  if (/\b(earnings|quarterly results|q[1-4]\s*(?:20\d\d|results|earnings|beat|miss)|eps|revenue beat)\b/i.test(t)) return 'EARNINGS';
  if (/\b(guidance|outlook|forecast|raises forecast|cuts forecast|warns on)\b/i.test(t)) return 'GUIDANCE';
  if (/\b(lawsuit|sue|sued|litigation|antitrust|settlement|court|investigation|probe)\b/i.test(t)) return 'LITIGATION';
  if (/\b(sec|fda|usda|ftc|doj|regulatory|regulation|tariff|tariffs|ban|restriction|sanction|congress|lawmaker|legislation|ai safety)\b/i.test(t)) return 'REGULATORY';
  if (/\b(dividend|dividends|ex-dividend|quarterly payout|payout ratio)\b/i.test(t)) return 'DIVIDEND';
  if (/\b(acquire|acquisition|merger|buyout|takeover|joint venture|billion deal|million deal|partnership deal|m&a)\b/i.test(t)) return 'MA_DEAL';
  if (/\b(upgrade|upgraded|downgrade|downgraded|price target|analyst|overweight|underweight)\b/i.test(t)) return 'ANALYST';
  if (/\b(buyback|share repurchase|partnership|restructuring|board|ceo|cfo)\b/i.test(t)) return 'CORPORATE';
  if (/\b(fed|fomc|cpi|inflation|interest rate|yield|treasury|gdp|jobs report|opec)\b/i.test(t)) return 'MACRO';
  if (/\b(surge|plunge|rally|selloff|sell-off|breakout|drop|tumble|jump|jumps|all-time high|52-week)\b/i.test(t)) return 'MARKET_MOVE';
  return 'GENERAL';
}

export function isQuotePageHeadline(title: string): boolean {
  return /\b(stock price today|share price today|stock quote|live chart|historical data|stock price, news & analysis|stock price, news, quote & history|quote & news)\b/i.test(
    title || ''
  );
}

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
  outcomes?: string[] | string;
  outcomePrices?: Array<number | string> | string;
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
  'counter-strike', 'dota 2', 'valorant', 'league of legends', '(bo3)', '(bo5)',
  'map 1 winner', 'map 2 winner', 'game 1 winner', 'game 2 winner', 'tweets from', 'elon musk post',
];

const POLY_ASSET_ALIASES: Record<string, { query: string; matchTerms: string[] }> = {
  bitcoin: { query: 'Bitcoin', matchTerms: ['bitcoin', 'btc'] },
  btc: { query: 'Bitcoin', matchTerms: ['bitcoin', 'btc'] },
  ethereum: { query: 'Ethereum', matchTerms: ['ethereum', 'eth'] },
  eth: { query: 'Ethereum', matchTerms: ['ethereum', 'eth'] },
  solana: { query: 'Solana', matchTerms: ['solana'] },
  sol: { query: 'Solana', matchTerms: ['solana'] },
  ripple: { query: 'XRP', matchTerms: ['xrp', 'ripple'] },
  xrp: { query: 'XRP', matchTerms: ['xrp', 'ripple'] },
  cardano: { query: 'Cardano', matchTerms: ['cardano'] },
  ada: { query: 'Cardano', matchTerms: ['cardano'] },
  dogecoin: { query: 'Dogecoin', matchTerms: ['dogecoin', 'doge'] },
  doge: { query: 'Dogecoin', matchTerms: ['dogecoin', 'doge'] },
  nvda: { query: 'NVIDIA', matchTerms: ['nvidia', 'nvda'] },
  aapl: { query: 'Apple', matchTerms: ['apple', 'aapl', 'iphone'] },
  msft: { query: 'Microsoft', matchTerms: ['microsoft', 'msft', 'azure'] },
  goog: { query: 'Google', matchTerms: ['google', 'alphabet', 'googl'] },
  googl: { query: 'Google', matchTerms: ['google', 'alphabet', 'googl'] },
  amzn: { query: 'Amazon', matchTerms: ['amazon', 'amzn', 'aws'] },
  meta: { query: 'Meta', matchTerms: ['meta', 'facebook'] },
  tsla: { query: 'Tesla', matchTerms: ['tesla', 'tsla'] },
  tsm: { query: 'TSMC', matchTerms: ['tsmc', 'taiwan semiconductor', 'tsm'] },
  avgo: { query: 'Broadcom', matchTerms: ['broadcom', 'avgo'] },
  amd: { query: 'AMD', matchTerms: ['amd'] },
  pltr: { query: 'Palantir', matchTerms: ['palantir', 'pltr'] },
  mu: { query: 'Micron', matchTerms: ['micron'] },
  anet: { query: 'Arista', matchTerms: ['arista'] },
  smh: { query: 'NVIDIA', matchTerms: ['semiconductor', 'nvidia', 'tsmc', 'chips'] },
  xlk: { query: 'Apple', matchTerms: ['apple', 'microsoft', 'nvidia', 'ai'] },
  xle: { query: 'Crude Oil', matchTerms: ['crude oil', 'oil', 'opec', 'wti'] },
  xlf: { query: 'Fed', matchTerms: ['fed ', 'federal reserve', 'interest rate', 'bank'] },
  tlt: { query: 'Fed', matchTerms: ['fed ', 'federal reserve', 'interest rate', 'treasury', 'rate cut', 'rate hike'] },
  spy: { query: 'S&P 500', matchTerms: ['s&p 500', 'sp500', 'spx'] },
  qqq: { query: 'Nasdaq', matchTerms: ['nasdaq', 'ndx'] },
  iwm: { query: 'Russell 2000', matchTerms: ['russell'] },
  gld: { query: 'Gold', matchTerms: ['gold', 'xauusd'] },
  slv: { query: 'Silver', matchTerms: ['silver', 'xagusd'] },
  '^gspc': { query: 'S&P 500', matchTerms: ['s&p 500', 'sp500', 'spx'] },
  '^ixic': { query: 'Nasdaq', matchTerms: ['nasdaq'] },
  '^ndx': { query: 'Nasdaq', matchTerms: ['nasdaq', 'ndx'] },
  '^dji': { query: 'Dow Jones', matchTerms: ['dow jones'] },
  '^rut': { query: 'Russell 2000', matchTerms: ['russell'] },
  '^sox': { query: 'NVIDIA', matchTerms: ['semiconductor', 'nvidia', 'tsmc', 'chips'] },
  '^gdaxi': { query: 'Germany', matchTerms: ['germany', 'ecb', 'european central bank'] },
  '^stoxx50e': { query: 'ECB', matchTerms: ['ecb', 'eurozone', 'european central bank'] },
  '^ftse': { query: 'Bank of England', matchTerms: ['bank of england', 'uk ', 'britain'] },
  '^n225': { query: 'Bank of Japan', matchTerms: ['bank of japan', 'japan', 'nikkei'] },
  'gc=f': { query: 'Gold', matchTerms: ['gold', 'xauusd'] },
  'si=f': { query: 'Silver', matchTerms: ['silver', 'xagusd'] },
  'cl=f': { query: 'Crude Oil', matchTerms: ['crude oil', 'wti', 'oil'] },
  'bz=f': { query: 'Crude Oil', matchTerms: ['brent', 'crude oil', 'oil'] },
  'ng=f': { query: 'Natural Gas', matchTerms: ['natural gas'] },
  'hg=f': { query: 'Copper', matchTerms: ['copper'] },
  'zw=f': { query: 'Wheat', matchTerms: ['wheat', 'grain'] },
  'zc=f': { query: 'Corn', matchTerms: ['corn'] },
  'zs=f': { query: 'Soybean', matchTerms: ['soybean'] },
  'kc=f': { query: 'Coffee', matchTerms: ['coffee'] },
  'cc=f': { query: 'Cocoa', matchTerms: ['cocoa'] },
  'sb=f': { query: 'Sugar', matchTerms: ['sugar'] },
};

function parsePolymarketArrayField(raw: unknown): Array<string | number> {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        return [];
      }
    }
  }
  return [];
}

function buildPolymarketQueryPlan(
  assetName: string,
  ticker: string
): { searchQueries: string[]; extraMatchTerms: string[] } {
  const tickerKey = (ticker || '').trim().toLowerCase();
  const nameClean = (assetName || '')
    .trim()
    .replace(/\b(corporation|corp\.?|inc\.?|ltd\.?|limited|platforms|company|group|holdings|futures|index|spot|select sector spdr fund|trust|etf)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const alias = POLY_ASSET_ALIASES[tickerKey] || POLY_ASSET_ALIASES[nameClean.toLowerCase()];
  const queries = new Set<string>();
  const extraMatchTerms = new Set<string>();

  if (alias) {
    queries.add(alias.query);
    for (const term of alias.matchTerms) extraMatchTerms.add(term);
  }
  if (nameClean.length >= 3) {
    const shortName = nameClean.split(/\s+/).slice(0, 2).join(' ');
    queries.add(shortName);
    extraMatchTerms.add(nameClean.toLowerCase());
  }
  if (tickerKey.length >= 3 && !tickerKey.startsWith('^') && !tickerKey.includes('=')) {
    extraMatchTerms.add(tickerKey);
  }

  return {
    searchQueries: Array.from(queries).slice(0, 2),
    extraMatchTerms: Array.from(extraMatchTerms),
  };
}

export const PolymarketProvider = {
  CLOB_API_URL: 'https://clob.polymarket.com/markets',
  GAMMA_SEARCH_URL: 'https://gamma-api.polymarket.com/public-search',
  GAMMA_MARKETS_URL: 'https://gamma-api.polymarket.com/markets',

  _scoreMarket(
    m: PolymarketRawMarket,
    assetLower: string,
    tickerLower: string,
    assetType: string,
    extraMatchTerms: string[] = []
  ): { score: number; question: string; oddsText: string } | null {
    const question = String(m.question || m.description || '').trim();
    if (!question) return null;
    if (m.closed || m.active === false) return null;
    const qLower = question.toLowerCase();

    if (POLY_EXCLUDE_KEYWORDS.some((ex) => qLower.includes(ex))) return null;

    const parsedPcts: number[] = [];
    let oddsText = '';
    const parsedOutcomes = parsePolymarketArrayField(m.outcomes);
    const parsedPrices = parsePolymarketArrayField(m.outcomePrices);

    if (Array.isArray(m.tokens) && m.tokens.length > 0) {
      const parts: string[] = [];
      for (const t of m.tokens.slice(0, 2)) {
        const num = Number(t.price);
        if (Number.isFinite(num)) {
          const pct = Math.round(num <= 1 ? num * 100 : num);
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
    } else if (parsedOutcomes.length > 0 && parsedPrices.length > 0) {
      const parts: string[] = [];
      parsedOutcomes.slice(0, 2).forEach((o, idx) => {
        const raw = Number(parsedPrices[idx]);
        if (Number.isFinite(raw)) {
          const pct = Math.round(raw <= 1 ? raw * 100 : raw);
          parsedPcts.push(pct);
          parts.push(`${String(o)}: ${pct}%`);
        }
      });
      oddsText = parts.join(' / ');
    }

    if (!oddsText || parsedPcts.length === 0) return null;
    if (parsedPcts.every((p) => p <= 1)) return null;
    if (Math.max(...parsedPcts) >= 99) return null;

    const assetClean = assetLower
      .replace(/\b(corporation|corp\.?|inc\.?|ltd\.?|limited|platforms|company|group|holdings|futures|index|spot)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    const matchesAssetName = Boolean(assetClean.length >= 3 && qLower.includes(assetClean));
    const matchesTicker =
      Boolean(tickerLower.length >= 3 && !tickerLower.startsWith('^') && !tickerLower.includes('=')) &&
      new RegExp(`\\b${tickerLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(question);
    const matchesAliasTerm = extraMatchTerms.some((term) => {
      if (term.length < 3) return false;
      if (term.length <= 4 && /^[a-z0-9]+$/i.test(term)) {
        return new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(question);
      }
      return qLower.includes(term);
    });
    const matchesAsset = matchesAssetName || matchesTicker || matchesAliasTerm;

    const matchesMacro = POLY_MACRO_KEYWORDS.some((kw) => qLower.includes(kw));
    const matchesCrypto = POLY_CRYPTO_KEYWORDS.some((kw) => qLower.includes(kw));

    const normType = (assetType || 'crypto').toLowerCase();
    if (normType === 'crypto') {
      if (!matchesAsset && !matchesCrypto && !matchesMacro) return null;
    } else {
      if (matchesCrypto && !matchesAsset) return null;
      if (!matchesAsset && !matchesMacro) return null;
    }

    let score = 100;
    if (matchesAsset) score += 140;
    else if (matchesMacro) score += 30;

    // Prefer genuinely informative active odds (e.g. 5%-95%) over extreme 1%-4% tail bets
    const minPct = Math.min(...parsedPcts);
    if (minPct >= 10) score += 50;
    else if (minPct >= 5) score += 30;

    const vol24 = Number(m.volume24hr || m.volume_24h || 0) || 0;
    const volTotal = Number(m.volumeNum || m.volume || 0) || 0;
    score += Math.min(vol24 / 1000, 25) + Math.min(volTotal / 100000, 10);

    const endRaw = m.end_date_iso || m.endDate;
    if (endRaw) {
      const endMs = Date.parse(endRaw);
      if (!Number.isNaN(endMs)) {
        if (endMs < Date.now() - 24 * 60 * 60 * 1000) return null;
        const daysLeft = (endMs - Date.now()) / (1000 * 60 * 60 * 24);
        if (daysLeft <= 60) score += 25;
        else if (daysLeft <= 180) score += 15;
      }
    }

    return { score, question, oddsText };
  },

  async _getMacroMarketsPool(): Promise<PolymarketRawMarket[]> {
    const cacheKey = 'poly_gamma_macro_pool_v1';
    const cached = marketCache.get<PolymarketRawMarket[]>(cacheKey);
    if (cached) return cached;

    const out: PolymarketRawMarket[] = [];
    try {
      const [volRes, fedRes] = await Promise.all([
        fetch(
          `${PolymarketProvider.GAMMA_MARKETS_URL}?active=true&closed=false&order=volume24hr&ascending=false&limit=80`,
          { signal: AbortSignal.timeout(5000) }
        ).catch(() => null),
        fetch(
          `${PolymarketProvider.GAMMA_SEARCH_URL}?q=${encodeURIComponent('Fed interest rates')}&limit_per_type=5`,
          { signal: AbortSignal.timeout(5000) }
        ).catch(() => null),
      ]);

      if (volRes && volRes.ok) {
        const json = (await volRes.json()) as PolymarketRawMarket[] | { data?: PolymarketRawMarket[] };
        const rows = Array.isArray(json) ? json : json.data || [];
        out.push(...rows);
      }
      if (fedRes && fedRes.ok) {
        const json = (await fedRes.json()) as {
          events?: Array<{ active?: boolean; closed?: boolean; markets?: PolymarketRawMarket[] }>;
        };
        for (const ev of json.events || []) {
          if (ev.closed || ev.active === false) continue;
          if (Array.isArray(ev.markets)) out.push(...ev.markets);
        }
      }
    } catch {
      // ignore
    }

    if (out.length > 0) {
      marketCache.set(cacheKey, out, 900);
    }
    return out;
  },

  async getStructuredOdds(
    assetName: string,
    assetType = 'crypto',
    ticker = ''
  ): Promise<Array<{ question: string; odds: string }>> {
    const normType = (assetType || 'crypto').toLowerCase();
    const cacheKey = `poly_struct_v3_${normType}_${assetName.toLowerCase()}_${ticker.toLowerCase()}`;
    const cached = marketCache.get<Array<{ question: string; odds: string }>>(cacheKey);
    if (cached) return cached;

    const { searchQueries, extraMatchTerms } = buildPolymarketQueryPlan(assetName, ticker);
    const rawMarkets: PolymarketRawMarket[] = [];

    try {
      const searchFetches = searchQueries.map((q) =>
        fetch(
          `${PolymarketProvider.GAMMA_SEARCH_URL}?q=${encodeURIComponent(q)}&limit_per_type=8`,
          { signal: AbortSignal.timeout(5000) }
        )
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      );

      const [macroPool, ...searchJsons] = await Promise.all([
        PolymarketProvider._getMacroMarketsPool(),
        ...searchFetches,
      ]);

      for (const sJson of searchJsons) {
        const events = (
          sJson as {
            events?: Array<{ active?: boolean; closed?: boolean; markets?: PolymarketRawMarket[] }>;
          } | null
        )?.events;
        if (!Array.isArray(events)) continue;
        for (const ev of events) {
          if (ev.closed || ev.active === false) continue;
          if (Array.isArray(ev.markets)) {
            rawMarkets.push(...ev.markets);
          }
        }
      }
      rawMarkets.push(...macroPool);
    } catch {
      // ignore
    }

    const assetLower = assetName.trim().toLowerCase();
    const tickerLower = ticker.trim().toLowerCase();
    const dedup = new Map<string, { score: number; question: string; oddsText: string }>();

    for (const m of rawMarkets) {
      const scored = PolymarketProvider._scoreMarket(
        m,
        assetLower,
        tickerLower,
        normType,
        extraMatchTerms
      );
      if (!scored) continue;
      const key = scored.question.toLowerCase();
      const prev = dedup.get(key);
      if (!prev || scored.score > prev.score) {
        dedup.set(key, scored);
      }
    }

    const out = Array.from(dedup.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((t) => ({ question: t.question, odds: t.oddsText }));

    marketCache.set(cacheKey, out, out.length > 0 ? 3600 : 300);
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

export async function getOrderBookZones(ticker: string, force = false): Promise<OrderBookZones | null> {
  const clean = ticker.toUpperCase();
  const symbol = clean.endsWith('USDT') ? clean : `${clean}USDT`;
  const cacheKey = `l2_zones_v1_${symbol}`;
  const cached = force ? null : marketCache.get<OrderBookZones>(cacheKey);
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
}

export async function getOrderBookWalls(ticker: string): Promise<string> {
  const zones = await getOrderBookZones(ticker);
  return zones ? zones.summary : 'L2 Order Book trenutno nije dostupan.';
}

export async function getBinanceFuturesMetrics(ticker: string, force = false): Promise<BinanceFuturesMetrics | null> {
  const clean = ticker.toUpperCase();
  const symbol = clean.endsWith('USDT') ? clean : `${clean}USDT`;
  const cacheKey = `futures_v1_${symbol}`;
  const cached = force ? null : marketCache.get<BinanceFuturesMetrics>(cacheKey);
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
}

export function shouldEmitEarningsAlert(params: {
  assetType: string;
  ticker?: string;
  assetName?: string;
  title: string;
  ageHours: number;
}): boolean {
  const normType = (params.assetType || 'crypto').toLowerCase();
  if (normType !== 'stock') return false;
  if (isEtfAsset(params.ticker, params.assetName, normType)) return false;
  if (params.ageHours > 72) return false;
  const earningsRegex =
    /\b(quarterly results|10-q|10-k|q[1-4]\s*(?:20\d\d|results|earnings|beat|miss)|reports?\s+(?:q[1-4]\s+)?earnings|upcoming earnings|ahead of earnings|earnings call|guidance|revenue beat)\b/i;
  const retrospectiveEarningsRegex =
    /\b(since last earnings|since earnings|after its latest earnings|dividend|ex-dividend|weeks ago|months ago)\b/i;
  return earningsRegex.test(params.title) && !retrospectiveEarningsRegex.test(params.title);
}

export async function getNewsAndSentiment(assetName: string, assetType = 'crypto', ticker?: string, force = false) {
  const normType = (assetType || 'crypto').toLowerCase();
  const cleanTicker = (ticker || '').trim().toUpperCase();
  const isEtf = normType === 'stock' && isEtfAsset(cleanTicker, assetName, normType);
  const cacheKey = `news_v6_${normType}_${(cleanTicker || assetName).toLowerCase()}`;
  const cached = force
    ? null
    : marketCache.get<{
        overall_sentiment: number;
        sentiment_category: string;
        headlines: RssHeadlineItem[];
        earnings_alert: boolean;
        earnings_headline?: string;
      }>(cacheKey);
  if (cached) return cached;

  const suffixMap: Record<string, string> = {
    crypto: 'cryptocurrency price',
    stock: isEtf ? 'ETF sector fund market' : 'stock earnings market',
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

  const cleanNameTerms = assetName
    .toLowerCase()
    .replace(/\b(corporation|corp\.?|inc\.?|ltd\.?|plc|group|holdings|futures|index|spot|class\s+[a-z])\b/g, ' ')
    .split(/[^a-z0-9&]+/)
    .filter((w) => w.length >= 3 && !['the', 'and', 'for', 'with'].includes(w));
  const aliasTerms: Record<string, string[]> = {
    '^GSPC': ['s&p', 'sp500', 'wall street', 'stocks'],
    '^DJI': ['dow', 'wall street', 'stocks'],
    '^IXIC': ['nasdaq', 'tech stocks', 'wall street'],
    '^NDX': ['nasdaq', 'nasdaq 100', 'tech stocks'],
    '^RUT': ['russell', 'small cap', 'stocks'],
    '^SOX': ['semiconductor', 'chip', 'phlx', 'ai chips'],
    '^GDAXI': ['dax', 'frankfurt', 'german stocks'],
    '^STOXX50E': ['stoxx', 'european stocks', 'eurozone'],
    '^N225': ['nikkei', 'tokyo', 'japan stocks'],
    'GC=F': ['gold', 'bullion'],
    'CL=F': ['oil', 'crude', 'wti', 'opec'],
    'BZ=F': ['brent', 'crude', 'oil', 'opec'],
    'NG=F': ['natural gas', 'natgas', 'lng'],
    'SI=F': ['silver'],
    'HG=F': ['copper'],
    'ZW=F': ['wheat', 'grain', 'usda'],
    'ZC=F': ['corn', 'grain', 'usda'],
    'ZS=F': ['soybean', 'soybeans', 'usda'],
    'KC=F': ['coffee', 'arabica'],
    'CC=F': ['cocoa'],
    'SB=F': ['sugar'],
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

  const seenKeys = new Set<string>();
  const deduped = rawItems
    .sort((a, b) => (b.pub_ts || 0) - (a.pub_ts || 0))
    .filter((it) => {
      if (spamClickbaitRegex.test(it.title) || isQuotePageHeadline(it.title)) return false;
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
      shouldEmitEarningsAlert({
        assetType: normType,
        ticker: cleanTicker,
        assetName,
        title: item.title,
        ageHours,
      })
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
      event_type: classifyNewsEventType(item.title),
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
}
