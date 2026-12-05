import type { TrackedSnapshot } from '../types.ts';

const TRACKER_KEY = 'mp_tracked_snapshots_v1';
const WATCHLIST_KEY = 'mp_watchlist_v1';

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
