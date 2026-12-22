import type {
  AssetClassKey,
  DataQualityInfo,
  EtfProfileInfo,
  FuturesContractMetadata,
  InstrumentKind,
  MarketOutlook,
  SetupQuality,
  SetupStatus,
  StablecoinMetrics,
  TradeAction,
  TrendRegime,
} from '../shared/types.ts';

export {
  CURATED_ETF_CATALOG,
  derivePortfolioActionNote,
  evaluateFuturesContractRisk,
  isEtfAsset,
  isTokenizedRwaAsset,
  resolveAssetClassProfile,
  resolveEtfProfile,
  resolveFuturesContract,
  resolveIndexProxyHint,
} from '../shared/types.ts';

export type {
  AssetClassKey,
  AssetClassProfile,
  AssetType,
  BinanceFuturesMetrics,
  DataQualityInfo,
  EtfProfileInfo,
  ForecastEngineResult,
  ForecastModelName,
  FuturesContractMetadata,
  FuturesRiskEvaluation,
  HorizonForecastResult,
  InstrumentKind,
  IntervalModelName,
  IntervalQualityStatus,
  MacroContextInfo,
  MacroMetricPoint,
  MacroRiskMood,
  MarketOutlook,
  MarketStructureInfo,
  NewsEventType,
  OptionsContextInfo,
  OrderBookZones,
  RelativeStrengthInfo,
  RiskBreakdownInfo,
  RssHeadlineItem,
  SecCompanyProfile,
  SecEdgarFundamentals,
  SecFilingItem,
  SecQuarterMetrics,
  SetupQuality,
  SetupStatus,
  SignalExplanation,
  StablecoinMetrics,
  SwingTradeSetup,
  TradeAction,
  TradeStrategyBranch,
  TradingViewConsensusInfo,
  TradingViewSignalLabel,
  TrendRegime,
} from '../shared/types.ts';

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
  instrument_kind?: InstrumentKind;
  is_custom?: boolean;
}

export interface ReportNarrativeEnrichment {
  daily_driver_summary: string;
  anomaly_commentary?: string | null;
  signal_conflict_synthesis: string;
  key_news_catalysts: Array<{
    headline_topic: string;
    impact: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    why_it_matters: string;
  }>;
}

export interface ScreenerItem extends MarketAssetItem {
  trend_regime: TrendRegime;
  recommendation: string;
  market_outlook?: MarketOutlook;
  trade_action?: TradeAction;
  setup_status?: SetupStatus;
  setup_quality?: SetupQuality;
  entry_caution?: boolean;
  entry_caution_reason?: string;
  stance: string;
  risk_level: string;
  rsi14: number | null;
  rsi_caution: 'OVERSOLD_SELL' | 'OVERBOUGHT_BUY' | null;
  adx14?: number | null;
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
  net_risk_reward?: number;
  best_rr: number;
  rr_meets_2: boolean;
  dist_to_entry_pct: number;
  target_pct: number;
  in_entry_zone: boolean;
  earnings_alert: boolean;
  data_quality_status?: DataQualityInfo['status'];
  is_stablecoin?: boolean;
  is_tokenized_rwa?: boolean;
  is_etf?: boolean;
  asset_class_key?: AssetClassKey;
  etf_profile?: EtfProfileInfo | null;
  futures_contract?: FuturesContractMetadata | null;
  index_proxy_hint?: string | null;
  portfolio_action?: string;
  confirmation_status?: 'CONFIRMED' | 'BREAKOUT_WAIT' | 'WALL_CAUTION' | 'NEUTRAL';
  stablecoin_metrics?: StablecoinMetrics | null;
}

const STABLECOIN_TICKERS = new Set([
  'USDT',
  'USDC',
  'DAI',
  'FDUSD',
  'TUSD',
  'BUSD',
  'USDP',
  'GUSD',
  'PYUSD',
  'USDE',
  'FRAX',
  'LUSD',
  'CRVUSD',
  'USDG',
  'RLUSD',
  'EURC',
  'USDD',
]);

const STABLECOIN_IDS = new Set([
  'tether',
  'usd-coin',
  'dai',
  'first-digital-usd',
  'true-usd',
  'binance-usd',
  'paxos-standard',
  'gemini-dollar',
  'paypal-usd',
  'ethena-usde',
  'frax',
  'liquity-usd',
  'usd1-wlfi',
  'ripple-usd',
  'euro-coin',
  'usdd',
]);

export function isStablecoinAsset(
  id?: string,
  ticker?: string,
  name?: string,
  assetType?: string
): boolean {
  if (assetType && assetType.toLowerCase() !== 'crypto') return false;
  const t = (ticker || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const i = (id || '').trim().toLowerCase();
  const n = (name || '').trim().toLowerCase();
  if (STABLECOIN_TICKERS.has(t) || STABLECOIN_IDS.has(i)) return true;
  if (n.includes('tether') || n.includes('usd coin') || n.includes('stablecoin')) return true;
  return false;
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
