import type {
  AIAnalysisResult,
  AssetTelemetry,
  FullReport,
  PricePoint,
  TrackedSnapshot,
} from '../types.ts';

const TRACKER_KEY = 'mp_tracked_snapshots_v1';
const WATCHLIST_KEY = 'mp_watchlist_v1';
const REPORTS_KEY = 'mp_reports_v1';
const DETAILS_CACHE_KEY = 'mp_details_cache_v3';
const CHART_CACHE_KEY = 'mp_chart_cache_v1';
const POSITION_CALC_KEY = 'mp_position_calc_v1';

export function getSavedPositionCalc(): { capital: string; riskPct: number } {
  try {
    const raw = window.localStorage.getItem(POSITION_CALC_KEY);
    if (!raw) return { capital: '10000', riskPct: 1 };
    const parsed = JSON.parse(raw) as { capital?: unknown; riskPct?: unknown };
    const capital =
      typeof parsed.capital === 'string' && parsed.capital.trim() ? parsed.capital.trim() : '10000';
    const riskPct =
      typeof parsed.riskPct === 'number' && Number.isFinite(parsed.riskPct) && parsed.riskPct > 0
        ? parsed.riskPct
        : 1;
    return { capital, riskPct };
  } catch {
    return { capital: '10000', riskPct: 1 };
  }
}

export function savePositionCalc(capital: string, riskPct: number): void {
  try {
    window.localStorage.setItem(POSITION_CALC_KEY, JSON.stringify({ capital, riskPct }));
  } catch {
    // ignore storage errors
  }
}

export const CLIENT_DETAILS_TTL_MS = 7 * 60 * 1000;

export interface CachedAssetDetails {
  telemetry: AssetTelemetry | null;
  analysis: AIAnalysisResult | null;
  livePrice: number;
  liveChange: number;
  cachedAt: number;
  expiresAt: number;
}

interface CachedChartSeries {
  points: PricePoint[];
  cachedAt: number;
  expiresAt: number;
}

const memoryDetailsCache = new Map<string, CachedAssetDetails>();
const memoryChartCache = new Map<string, CachedChartSeries>();
const inflightChartFetches = new Map<string, Promise<PricePoint[]>>();

function detailsKey(assetId: string, assetType: string): string {
  return `${assetType.toLowerCase()}::${assetId.toLowerCase()}`;
}

function chartKey(assetId: string, assetType: string, days: number): string {
  return `${assetType.toLowerCase()}::${assetId.toLowerCase()}::${days}`;
}

function readSessionMap<T extends { expiresAt: number }>(storageKey: string): Record<string, T> {
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const out: Record<string, T> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, T>)) {
      if (v && typeof v === 'object' && typeof v.expiresAt === 'number' && v.expiresAt > now) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeSessionMap<T extends { cachedAt: number; expiresAt: number }>(
  storageKey: string,
  entries: Record<string, T>,
  maxItems: number
): void {
  try {
    const now = Date.now();
    const valid = Object.entries(entries)
      .filter(([, v]) => v && v.expiresAt > now)
      .sort((a, b) => b[1].cachedAt - a[1].cachedAt)
      .slice(0, maxItems);
    window.sessionStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(valid)));
  } catch {
    // ignore storage quota errors; in-memory Map still works
  }
}

export function getCachedAssetDetails(assetId: string, assetType: string): CachedAssetDetails | null {
  const key = detailsKey(assetId, assetType);
  const now = Date.now();
  const mem = memoryDetailsCache.get(key);
  if (mem && mem.expiresAt > now) {
    return mem;
  }
  if (mem) {
    memoryDetailsCache.delete(key);
  }
  const stored = readSessionMap<CachedAssetDetails>(DETAILS_CACHE_KEY);
  const hit = stored[key];
  if (hit && hit.expiresAt > now) {
    memoryDetailsCache.set(key, hit);
    return hit;
  }
  return null;
}

export function saveCachedAssetDetails(
  assetId: string,
  assetType: string,
  data: {
    telemetry?: AssetTelemetry | null;
    analysis?: AIAnalysisResult | null;
    livePrice?: number;
    liveChange?: number;
  }
): CachedAssetDetails {
  const key = detailsKey(assetId, assetType);
  const now = Date.now();
  const prev = getCachedAssetDetails(assetId, assetType);
  const entry: CachedAssetDetails = {
    telemetry: data.telemetry !== undefined ? data.telemetry : prev?.telemetry ?? null,
    analysis: data.analysis !== undefined ? data.analysis : prev?.analysis ?? null,
    livePrice:
      typeof data.livePrice === 'number' && data.livePrice > 0
        ? data.livePrice
        : prev?.livePrice ?? 0,
    liveChange:
      typeof data.liveChange === 'number'
        ? data.liveChange
        : prev?.liveChange ?? 0,
    cachedAt: now,
    expiresAt: now + CLIENT_DETAILS_TTL_MS,
  };
  memoryDetailsCache.set(key, entry);
  const stored = readSessionMap<CachedAssetDetails>(DETAILS_CACHE_KEY);
  stored[key] = entry;
  writeSessionMap(DETAILS_CACHE_KEY, stored, 16);
  return entry;
}

export function getCachedChartHistory(
  assetId: string,
  assetType: string,
  days: number
): PricePoint[] | null {
  const key = chartKey(assetId, assetType, days);
  const now = Date.now();
  const mem = memoryChartCache.get(key);
  if (mem && mem.expiresAt > now) {
    return mem.points;
  }
  if (mem) {
    memoryChartCache.delete(key);
  }
  const stored = readSessionMap<CachedChartSeries>(CHART_CACHE_KEY);
  const hit = stored[key];
  if (hit && hit.expiresAt > now && Array.isArray(hit.points)) {
    memoryChartCache.set(key, hit);
    return hit.points;
  }
  return null;
}

export function saveCachedChartHistory(
  assetId: string,
  assetType: string,
  days: number,
  points: PricePoint[]
): void {
  if (!Array.isArray(points) || points.length === 0) return;
  const key = chartKey(assetId, assetType, days);
  const now = Date.now();
  const entry: CachedChartSeries = {
    points,
    cachedAt: now,
    expiresAt: now + CLIENT_DETAILS_TTL_MS,
  };
  memoryChartCache.set(key, entry);
  const stored = readSessionMap<CachedChartSeries>(CHART_CACHE_KEY);
  stored[key] = entry;
  writeSessionMap(CHART_CACHE_KEY, stored, 32);
}

export async function fetchChartHistoryDedup(
  assetId: string,
  assetType: string,
  days: number,
  force = false
): Promise<PricePoint[]> {
  if (!force) {
    const cached = getCachedChartHistory(assetId, assetType, days);
    if (cached && cached.length > 0) return cached;
  }
  const key = chartKey(assetId, assetType, days);
  if (!force) {
    const pending = inflightChartFetches.get(key);
    if (pending) return pending;
  }
  const url = `/api/asset/${encodeURIComponent(assetId)}/history?days=${days}&asset_type=${encodeURIComponent(
    assetType
  )}${force ? '&force=1' : ''}`;
  const req = fetch(url)
    .then(async (r) => (r.ok ? ((await r.json()) as PricePoint[]) : []))
    .then((pts) => {
      if (Array.isArray(pts) && pts.length > 0) {
        saveCachedChartHistory(assetId, assetType, days, pts);
        return pts;
      }
      return [];
    })
    .catch(() => [] as PricePoint[])
    .finally(() => {
      if (inflightChartFetches.get(key) === req) {
        inflightChartFetches.delete(key);
      }
    });
  if (!force) {
    inflightChartFetches.set(key, req);
  }
  return req;
}

export interface StoredWatchlistEntry {
  asset_id: string;
  asset_name: string;
  ticker: string;
  asset_type: string;
  icon?: string;
  added_at?: string;
}

export function getLocalTracked(): TrackedSnapshot[] {
  try {
    const raw = window.localStorage.getItem(TRACKER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TrackedSnapshot[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalTrackedList(items: TrackedSnapshot[]): void {
  try {
    const clean = items.map((it) => ({
      id: it.id,
      asset_id: it.asset_id,
      asset_name: it.asset_name,
      ticker: it.ticker,
      asset_type: it.asset_type,
      current_price: it.current_price,
      expected_price_7d: it.expected_price_7d,
      bull_case: it.bull_case,
      bear_case: it.bear_case,
      stop_loss: it.stop_loss,
      target_price: it.target_price,
      risk_reward: it.risk_reward,
      stance: it.stance,
      model_confidence: it.model_confidence,
      tracked_at: it.tracked_at,
      strategy_label: it.strategy_label,
      target_price_2: it.target_price_2,
      position_size_pct: it.position_size_pct,
      position_size_usd: it.position_size_usd,
      notes: it.notes,
      position_status: it.position_status,
      exit_price: it.exit_price,
      closed_at: it.closed_at,
    }));
    window.localStorage.setItem(TRACKER_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
}

export function upsertLocalTracked(item: TrackedSnapshot): void {
  const existing = getLocalTracked().filter(
    (s) => s.asset_id.toLowerCase() !== item.asset_id.toLowerCase()
  );
  saveLocalTrackedList([item, ...existing]);
}

export function removeLocalTracked(id: number, assetId?: string): void {
  const next = getLocalTracked().filter((s) => {
    if (s.id === id) return false;
    if (assetId && s.asset_id.toLowerCase() === assetId.toLowerCase()) return false;
    return true;
  });
  saveLocalTrackedList(next);
}

export function getLocalWatchlist(): StoredWatchlistEntry[] {
  try {
    const raw = window.localStorage.getItem(WATCHLIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredWatchlistEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalWatchlist(items: StoredWatchlistEntry[]): void {
  try {
    window.localStorage.setItem(WATCHLIST_KEY, JSON.stringify(items));
  } catch {
    // ignore
  }
}

export function upsertLocalWatchlist(entry: StoredWatchlistEntry): void {
  const normId = entry.asset_id.toLowerCase();
  const normType = entry.asset_type.toLowerCase();
  const filtered = getLocalWatchlist().filter(
    (w) => !(w.asset_id.toLowerCase() === normId && w.asset_type.toLowerCase() === normType)
  );
  saveLocalWatchlist([entry, ...filtered]);
}

export function removeLocalWatchlist(assetId: string, assetType: string): void {
  const normId = assetId.toLowerCase();
  const normType = assetType.toLowerCase();
  const filtered = getLocalWatchlist().filter(
    (w) => !(w.asset_id.toLowerCase() === normId && w.asset_type.toLowerCase() === normType)
  );
  saveLocalWatchlist(filtered);
}

export function getLocalReports(): FullReport[] {
  try {
    const raw = window.localStorage.getItem(REPORTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FullReport[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalReports(reports: FullReport[]): void {
  try {
    // Keep up to 30 most recent reports in localStorage to stay well below quota
    const trimmed = reports.slice(0, 30).map((r) => ({
      ...r,
      preview: r.preview || (r.report_text || '').slice(0, 200),
    }));
    window.localStorage.setItem(REPORTS_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore quota/storage errors
  }
}

export function upsertLocalReport(report: FullReport): void {
  const key = `${report.ticker.toUpperCase()}|${report.asset_type.toLowerCase()}|${report.created_at}|${(report.report_text || '').slice(0, 60)}`;
  const existing = getLocalReports().filter((r) => {
    const rk = `${r.ticker.toUpperCase()}|${r.asset_type.toLowerCase()}|${r.created_at}|${(r.report_text || '').slice(0, 60)}`;
    return rk !== key;
  });
  saveLocalReports([
    {
      ...report,
      preview: report.preview || (report.report_text || '').slice(0, 200),
    },
    ...existing,
  ]);
}

export function removeLocalReport(id: number, ticker?: string, createdAt?: string): void {
  const next = getLocalReports().filter((r) => {
    if (r.id === id && (!ticker || r.ticker.toUpperCase() === ticker.toUpperCase())) return false;
    if (
      ticker &&
      createdAt &&
      r.ticker.toUpperCase() === ticker.toUpperCase() &&
      r.created_at === createdAt
    ) {
      return false;
    }
    return true;
  });
  saveLocalReports(next);
}
