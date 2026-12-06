export interface RssHeadlineItem {
  text: string;
  sentiment: string;
  link?: string;
  source?: string;
  age_label?: string;
  pub_ts?: number;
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
  structural_blocker?: number;
  structural_blocker_label?: string;
  structural_rr?: number;
  atr14: number;
  atr_pct: number;
  support_level: number;
  resistance_level: number;
}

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

export interface MacroMetricPoint {
  symbol: string;
  label: string;
  value: number;
  change_1d_pct: number;
  change_20d_pct: number;
  unit: '' | '%';
}

export interface MacroContextInfo {
  dxy: MacroMetricPoint | null;
  us10y: MacroMetricPoint | null;
  regime: string;
  summary: string;
}

export interface ScreenerItem extends MarketAssetItem {
  trend_regime: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
  recommendation: string;
  stance: string;
  risk_level: string;
  rsi14: number | null;
  rsi_caution: 'OVERSOLD_SELL' | 'OVERBOUGHT_BUY' | null;
  rvol: number | null;
  obv_trend: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO';
  atr_pct: number;
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  entry_low: number;
  entry_high: number;
  stop_loss: number;
  target_1: number;
  target_2: number;
  model_confidence: number;
  risk_reward: number;
  best_rr: number;
  rr_meets_2: boolean;
  dist_to_entry_pct: number;
  target_pct: number;
  in_entry_zone: boolean;
  earnings_alert: boolean;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatChartDate(tsMs: number, includeTime: boolean): string {
  const d = new Date(tsMs);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = MONTHS[d.getUTCMonth()];
  if (!includeTime) return `${day} ${mon}`;
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} ${mon} ${hh}:${mm}`;
}

export function formatCompactUsd(v: number): string {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

export function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

export function formatAgeLabel(pubTs?: number): string | undefined {
  if (!pubTs || !Number.isFinite(pubTs)) return undefined;
  const diffHours = Math.max(0, (Date.now() - pubTs) / (1000 * 60 * 60));
  if (diffHours < 1) return 'pre <1h';
  if (diffHours < 24) return `pre ${Math.round(diffHours)}h`;
  const days = Math.round(diffHours / 24);
  if (days < 7) return `pre ${days}d`;
  return `pre ${Math.max(1, Math.round(days / 7))} ned.`;
}

export function extractRssItems(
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
