import 'dotenv/config';
import express from 'express';
import { marketCache } from './cacheManager.ts';
import {
  AIServiceProvider,
  FinancialAgentService,
  MultiAssetDataProvider,
  type MarketAssetItem,
} from './externalApis.ts';
import {
  ForecastTrackerService,
  getStorageInfo,
  MarketAnalysisService,
  NewsAndSentimentService,
  PriceHistoryCacheService,
  type TrackedSnapshot,
  WatchlistService,
} from './store.ts';

export const apiRouter = express.Router();

// --- MARKET ROUTES ---

apiRouter.get('/health', (_req, res) => {
  res.json({
    status: 'Sistemi operativni',
    service: 'Crypto-Pulse API',
    storage: getStorageInfo(),
  });
});

apiRouter.get('/market/global', async (req, res) => {
  try {
    const assetType = String(req.query.asset_type || 'crypto').toLowerCase();
    const cacheKey = `global_stats_${assetType}`;
    const cached = marketCache.get(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const data = await MultiAssetDataProvider.getGlobalMarketData(assetType);
    if (!data) {
      return res.status(500).json({ detail: 'Greška pri dohvatanju globalnih podataka' });
    }
    marketCache.set(cacheKey, data, 60);
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška na serveru' });
  }
});

async function getCombinedMarketAssets(assetType: string, limit: number): Promise<MarketAssetItem[]> {
  const rev = WatchlistService.getRevision();
  const cacheKey = `top_assets_${assetType}_${limit}_v${rev}`;
  const cached = marketCache.get<MarketAssetItem[]>(cacheKey);
  if (cached) return cached;

  const baseData = await MultiAssetDataProvider.getTopAssets(assetType, limit);
  const customRows = WatchlistService.getAll(assetType);

  if (customRows.length === 0) {
    if (baseData && baseData.length > 0) {
      marketCache.set(cacheKey, baseData, 60);
    }
    return baseData;
  }

  const customLookup = new Set(customRows.map((r) => r.asset_id.toLowerCase()));
  const markedBase: MarketAssetItem[] = baseData.map((item) =>
    customLookup.has(item.id.toLowerCase()) ? { ...item, is_custom: true } : item
  );
  const baseIds = new Set(baseData.map((item) => item.id.toLowerCase()));
  const missingCustom = customRows.filter((row) => !baseIds.has(row.asset_id.toLowerCase()));

  const extraItems: MarketAssetItem[] = await Promise.all(
    missingCustom.map(async (row) => {
      try {
        const det = await MultiAssetDataProvider.getAssetDetails(row.asset_id, row.asset_type);
        if (det) {
          return {
            ...det,
            name: det.name || row.asset_name,
            ticker: det.ticker || row.ticker,
            icon: det.icon || row.icon || '',
            is_custom: true,
          };
        }
      } catch {
        // fallback below
      }
      return {
        id: row.asset_id,
        name: row.asset_name,
        ticker: row.ticker,
        current_price: 0,
        market_cap: 0,
        volume_24h: 0,
        change_24h: 0,
        icon: row.icon || '',
        asset_type: row.asset_type,
        is_custom: true,
      };
    })
  );

  const combined = [...extraItems, ...markedBase];
  if (combined.length > 0) {
    marketCache.set(cacheKey, combined, 60);
  }
  return combined;
}

apiRouter.get('/market/top', async (req, res) => {
  try {
    const assetType = String(req.query.asset_type || 'crypto').toLowerCase();
    const limit = Number.parseInt(String(req.query.limit || '10'), 10) || 10;
    const combined = await getCombinedMarketAssets(assetType, limit);
    return res.json(combined);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška na serveru' });
  }
});

apiRouter.get('/market/screener', async (req, res) => {
  try {
    const assetType = String(req.query.asset_type || 'crypto').toLowerCase();
    const limit = Number.parseInt(String(req.query.limit || '10'), 10) || 10;
    const force = req.query.force === '1' || req.query.force === 'true';
    const rev = WatchlistService.getRevision();
    const cacheKey = `screener_v3_${assetType}_${limit}_v${rev}`;

    if (!force) {
      const cached = marketCache.get(cacheKey);
      if (cached) return res.json(cached);
    }

    const baseAssets = await getCombinedMarketAssets(assetType, limit);
    const screened = await AIServiceProvider.getMarketScreener(baseAssets, assetType, force);
    if (screened.length > 0) {
      marketCache.set(cacheKey, screened, 180);
    }
    return res.json(screened);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška u Swing Screener-u' });
  }
});

apiRouter.get('/market/discover', async (req, res) => {
  try {
    const assetType = String(req.query.asset_type || 'crypto').toLowerCase();
    const rawMode = String(req.query.mode || 'trending').toLowerCase();
    const mode = (
      rawMode === 'most_traded' || rawMode === 'movers' ? rawMode : 'trending'
    ) as 'trending' | 'most_traded' | 'movers';

    const cacheKey = `discover_${assetType}_${mode}`;
    const cached = marketCache.get(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const data = await MultiAssetDataProvider.getDiscoveryAssets(assetType, mode);
    if (data && data.length > 0) {
      marketCache.set(cacheKey, data, 120);
    }
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška pri otkrivanju tržišta' });
  }
});

apiRouter.get('/watchlist', (req, res) => {
  const assetType = req.query.asset_type ? String(req.query.asset_type).toLowerCase() : undefined;
  return res.json(WatchlistService.getAll(assetType));
});

apiRouter.post('/watchlist', (req, res) => {
  const { asset_id, asset_name, ticker, asset_type = 'stock', icon = '' } = req.body || {};
  const result = WatchlistService.add({
    asset_id: String(asset_id || ''),
    asset_name: String(asset_name || ticker || asset_id || ''),
    ticker: String(ticker || asset_id || ''),
    asset_type: String(asset_type || 'stock'),
    icon: String(icon || ''),
  });

  if (result.error) {
    return res.status(400).json({ detail: result.error });
  }
  return res.json({ success: true, item: result.item });
});

apiRouter.post('/watchlist/sync', (req, res) => {
  const storage = getStorageInfo();
  if (!storage.persistent && Array.isArray(req.body?.items)) {
    WatchlistService.restoreItems(req.body.items);
  }
  return res.json(WatchlistService.getAll());
});

apiRouter.delete('/watchlist', (req, res) => {
  const assetId = String(req.query.asset_id || req.body?.asset_id || '').trim();
  const assetType = String(req.query.asset_type || req.body?.asset_type || '').trim();
  if (!assetId || !assetType) {
    return res.status(400).json({ detail: 'Potrebni su asset_id i asset_type.' });
  }
  const ok = WatchlistService.remove(assetId, assetType);
  if (!ok) {
    return res.status(404).json({ detail: 'Instrument nije pronađen u listi.' });
  }
  return res.json({ success: true });
});

apiRouter.get('/asset/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json([]);
    const assetTypeFilter = req.query.asset_type
      ? String(req.query.asset_type).toLowerCase()
      : undefined;
    const cacheKey = `search_${assetTypeFilter || 'all'}_${q.toLowerCase()}`;
    const cached = marketCache.get(cacheKey);
    if (cached) return res.json(cached);

    const results = await MultiAssetDataProvider.searchAssets(q, assetTypeFilter);
    marketCache.set(cacheKey, results, 120);
    return res.json(results);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška pri pretrazi' });
  }
});

apiRouter.get('/asset/:assetId', async (req, res) => {
  try {
    const assetId = req.params.assetId;
    const assetType = String(req.query.asset_type || 'crypto');
    const data = await MultiAssetDataProvider.getAssetDetails(assetId, assetType);
    if (!data) {
      return res.status(404).json({ detail: 'Instrument nije pronađen' });
    }
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška na serveru' });
  }
});

apiRouter.get('/asset/:assetId/history', async (req, res) => {
  try {
    const assetId = req.params.assetId;
    const days = Number.parseInt(String(req.query.days || '7'), 10) || 7;
    const assetType = String(req.query.asset_type || 'crypto');
    const force = req.query.force === '1' || req.query.force === 'true';
    const cached =
      !force && days <= 7 ? PriceHistoryCacheService.getHistory(`${assetId}_${assetType}`, String(days)) : null;
    if (cached) {
      return res.json(cached);
    }
    const data = await MultiAssetDataProvider.getPriceHistory(assetId, assetType, days, force);
    if (days <= 7 && data && data.length > 0) {
      PriceHistoryCacheService.saveHistory(`${assetId}_${assetType}`, String(days), data);
    }
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška na serveru' });
  }
});

apiRouter.get('/asset/:assetId/telemetry', async (req, res) => {
  try {
    const assetId = req.params.assetId;
    const assetType = String(req.query.asset_type || 'crypto');
    const name = String(req.query.name || assetId);
    const ticker = String(req.query.ticker || assetId);
    const force = req.query.force === '1' || req.query.force === 'true';
    const cacheKey = `telemetry_v5_${assetType}_${assetId.toLowerCase()}`;
    const cached = force ? null : marketCache.get(cacheKey);
    if (cached) {
      return res.json(cached);
    }
    const data = await AIServiceProvider.getAssetTelemetry(assetId, assetType, name, ticker, force);
    marketCache.set(cacheKey, data, 300);
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška pri dohvatanju telemetrije' });
  }
});

// --- AI ROUTES ---

apiRouter.post('/ai/analysis', async (req, res) => {
  try {
    const {
      asset_name,
      ticker,
      asset_type = 'crypto',
      current_price,
      change_24h,
      history = [],
      force = false,
    } = req.body || {};

    const forceRefresh = force === true || force === '1' || force === 'true';
    const aiKey = marketCache.generateAiKey(asset_name, Number(current_price || 0));
    const cachedAi = forceRefresh ? null : marketCache.get(`ai_${aiKey}`);
    if (cachedAi) {
      return res.json(cachedAi);
    }

    const assetIdKey = String(asset_name || '').toLowerCase();
    const dbNews = NewsAndSentimentService.getCachedSentiment(assetIdKey);

    const analysis = await AIServiceProvider.getMarketAnalysis(
      asset_name,
      ticker,
      asset_type,
      Number(current_price || 0),
      Number(change_24h || 0),
      Array.isArray(history) ? history : [],
      forceRefresh
    );

    if (!analysis || 'error' in analysis) {
      return res.status(500).json({
        detail: (analysis && String(analysis.error)) || 'AI analiza trenutno nije dostupna',
      });
    }

    if (!dbNews && analysis.news_sentiment && typeof analysis.news_sentiment === 'object') {
      const ns = analysis.news_sentiment as { score?: string; headline?: string };
      const score = ns.score === 'BULLISH' ? 1.0 : ns.score === 'BEARISH' ? 0.0 : 0.5;
      NewsAndSentimentService.cacheSentiment(assetIdKey, score, ns.score || 'NEUTRAL', [
        { text: ns.headline || '' },
      ]);
    }

    marketCache.set(`ai_${aiKey}`, analysis, 420);
    return res.json(analysis);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'AI analiza trenutno nije dostupna' });
  }
});

apiRouter.post('/chat', async (req, res) => {
  try {
    const { messages = [], use_portfolio_context = false, asset_context } = req.body || {};
    const msgList = Array.isArray(messages) ? [...messages] : [];

    if (use_portfolio_context) {
      const userAssets = ForecastTrackerService.getTrackedAssets();
      if (userAssets.length > 0) {
        const assetsInfo = userAssets
          .map(
            (a) =>
              `- ${a.asset_name} (${a.ticker}): Ulaz $${a.current_price.toFixed(2)}, Cilj $${(
                a.target_price || a.expected_price_7d
              ).toFixed(2)}, Stop-Loss $${(a.stop_loss || a.bear_case).toFixed(2)}`
          )
          .join('\n');
        msgList.unshift({
          role: 'system',
          content: `VAŽNO: Korisnik u svom portfoliju prati sledeće swing pozicije:\n${assetsInfo}\nKada odgovaraš na pitanja, uzmi u obzir ove instrumente, njihove ciljeve i stop-loss nivoe.`,
        });
      }
    }

    const result = await AIServiceProvider.getChatResponse(msgList, asset_context);
    return res.json(result);
  } catch (err) {
    return res.status(500).json({
      detail: err instanceof Error ? err.message : 'AI asistent trenutno nije dostupan.',
    });
  }
});

// --- TRACKER ROUTES ---

async function buildTrackerLiveResponse(snapshots: TrackedSnapshot[], forceRefresh = false) {
  const enriched = await Promise.all(
    snapshots.map(async (snap) => {
      const cacheKey = `live_px_${snap.asset_type}_${snap.asset_id.toLowerCase()}`;
      let livePrice = forceRefresh ? null : marketCache.get<number>(cacheKey);
      if (livePrice === null) {
        try {
          const det = await MultiAssetDataProvider.getAssetDetails(snap.asset_id, snap.asset_type);
          livePrice = det?.current_price || snap.current_price;
          if (livePrice > 0) marketCache.set(cacheKey, livePrice, 60);
        } catch {
          livePrice = snap.current_price;
        }
      }
      const entry = (snap.current_price || 0) > 0 ? snap.current_price : livePrice;
      const target = (snap.target_price || 0) > 0 ? snap.target_price : (snap.expected_price_7d || 0);
      const stop = (snap.stop_loss || 0) > 0 ? snap.stop_loss : (snap.bear_case || 0);
      const actualPct = entry > 0 ? ((livePrice - entry) / entry) * 100 : 0;
      const expectedPct = entry > 0 ? ((target - entry) / entry) * 100 : 0;
      const stanceUpper = String(snap.stance || 'NEUTRAL').toUpperCase();
      const isShort = stanceUpper === 'SHORT' || stanceUpper === 'BEARISH' || (entry > 0 && target > 0 && target < entry);

      let status: 'TARGET_HIT' | 'STOP_HIT' | 'ON_TRACK' | 'OFF_TRACK' = 'ON_TRACK';
      if (isShort) {
        if (livePrice <= target && target > 0) status = 'TARGET_HIT';
        else if (livePrice >= stop && stop > 0) status = 'STOP_HIT';
        else if (livePrice <= entry) status = 'ON_TRACK';
        else status = 'OFF_TRACK';
      } else {
        if (livePrice >= target && target > 0) status = 'TARGET_HIT';
        else if (livePrice <= stop && stop > 0) status = 'STOP_HIT';
        else if (livePrice >= entry) status = 'ON_TRACK';
        else status = 'OFF_TRACK';
      }

      const directedReturnPct = isShort ? -actualPct : actualPct;
      return {
        ...snap,
        live_price: livePrice,
        actual_change_pct: Number(actualPct.toFixed(2)),
        directed_return_pct: Number(directedReturnPct.toFixed(2)),
        expected_change_pct: Number(expectedPct.toFixed(2)),
        status,
      };
    })
  );

  const total = enriched.length;
  const onTrackCount = enriched.filter(
    (i) => i.status === 'TARGET_HIT' || i.status === 'ON_TRACK'
  ).length;
  const targetHits = enriched.filter((i) => i.status === 'TARGET_HIT').length;
  const winRatePct = total > 0 ? Math.round((onTrackCount / total) * 100) : 0;
  const avgReturnPct =
    total > 0
      ? Number((enriched.reduce((s, i) => s + i.directed_return_pct, 0) / total).toFixed(2))
      : 0;

  return {
    items: enriched,
    summary: {
      total,
      on_track_count: onTrackCount,
      target_hits: targetHits,
      win_rate_pct: winRatePct,
      avg_return_pct: avgReturnPct,
    },
    storage: getStorageInfo(),
  };
}

apiRouter.get('/tracker', (_req, res) => {
  res.json(ForecastTrackerService.getTrackedAssets());
});

apiRouter.post('/tracker/sync', (req, res) => {
  const storage = getStorageInfo();
  if (!storage.persistent && Array.isArray(req.body?.snapshots)) {
    ForecastTrackerService.restoreSnapshots(req.body.snapshots);
  }
  return res.json(ForecastTrackerService.getTrackedAssets());
});

apiRouter.get('/tracker/live', async (_req, res) => {
  try {
    const snapshots = ForecastTrackerService.getTrackedAssets();
    return res.json(await buildTrackerLiveResponse(snapshots, false));
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška u Trackeru' });
  }
});

apiRouter.post('/tracker/live', async (req, res) => {
  try {
    const storage = getStorageInfo();
    if (!storage.persistent && Array.isArray(req.body?.snapshots)) {
      ForecastTrackerService.restoreSnapshots(req.body.snapshots);
    }
    const snapshots = ForecastTrackerService.getTrackedAssets();
    return res.json(await buildTrackerLiveResponse(snapshots, Boolean(req.body?.force)));
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška u Trackeru' });
  }
});

apiRouter.post('/tracker', (req, res) => {
  const {
    asset_id,
    asset_name,
    ticker,
    asset_type = 'crypto',
    current_price,
    expected_price_7d,
    bull_case,
    bear_case,
    stop_loss,
    target_price,
    risk_reward,
    stance,
    model_confidence,
  } = req.body || {};

  const numPrice = Number(current_price || 0);
  const numStop = stop_loss !== undefined ? Number(stop_loss) : undefined;
  const numTarget = target_price !== undefined ? Number(target_price) : undefined;
  if (numPrice > 0) {
    const offScale = (v?: number) => typeof v === 'number' && v > 0 && (v < numPrice * 0.1 || v > numPrice * 10);
    if (offScale(numStop) || offScale(numTarget)) {
      return res.status(400).json({
        detail: 'Target ili Stop-Loss nivoi nisu usklađeni sa trenutnom cenom instrumenta. Osvežite podatke pre čuvanja.',
      });
    }
  }

  const result = ForecastTrackerService.addTrackedAsset({
    asset_id,
    asset_name,
    ticker,
    asset_type,
    current_price: numPrice,
    expected_price_7d: Number(expected_price_7d || 0),
    bull_case: Number(bull_case || 0),
    bear_case: Number(bear_case || 0),
    stop_loss: numStop,
    target_price: numTarget,
    risk_reward: risk_reward !== undefined ? Number(risk_reward) : undefined,
    stance: stance ? String(stance) : undefined,
    model_confidence: Number(model_confidence || 0),
  });

  if ('error' in result && result.error) {
    return res.status(400).json({ detail: result.error });
  }
  return res.json(result);
});

apiRouter.delete('/tracker/:snapshotId', (req, res) => {
  const id = Number.parseInt(req.params.snapshotId, 10);
  const assetId = req.query.asset_id ? String(req.query.asset_id).trim() : undefined;
  const ok = ForecastTrackerService.removeTrackedAsset(id, assetId);
  if (!ok) {
    return res.status(404).json({ detail: 'Zapis nije pronađen u bazi.' });
  }
  return res.json({ success: true });
});

// --- FINANCIAL AGENT REPORT ROUTES ---

apiRouter.post('/analysis/run', async (req, res) => {
  try {
    const {
      instrument_name,
      asset_type = 'crypto',
      ticker,
      save = true,
      force = false,
    } = req.body || {};

    const effectiveTicker = String(ticker || instrument_name || '').trim();
    const effectiveInstrumentName = String(instrument_name || ticker || '').trim();
    if (!effectiveTicker) {
      return res.status(400).json({ detail: 'Potreban je ticker ili naziv instrumenta.' });
    }

    const forceRefresh = force === true || force === '1' || force === 'true';
    const runKey = `run_${effectiveTicker.toUpperCase()}_${asset_type}`;
    const cachedRun = forceRefresh
      ? null
      : marketCache.get<{
          instrument_name: string;
          asset_type: string;
          ticker: string;
          current_price: number;
          report: string;
          ai_provider: string;
        }>(runKey);

    if (cachedRun) {
      let savedReport = undefined;
      if (save) {
        const saved = MarketAnalysisService.saveReport({
          instrument_name: cachedRun.instrument_name,
          asset_type: cachedRun.asset_type,
          ticker: cachedRun.ticker,
          report_text: cachedRun.report,
          current_price: cachedRun.current_price,
          ai_provider: cachedRun.ai_provider,
        });
        savedReport = saved.report;
      }
      return res.json({ ...cachedRun, saved_report: savedReport });
    }

    const result = await FinancialAgentService.runAnalysis(
      effectiveInstrumentName,
      asset_type,
      effectiveTicker,
      forceRefresh
    );

    if ('error' in result) {
      return res.status(500).json({ detail: result.error });
    }

    let savedReport = undefined;
    if (save) {
      const saved = MarketAnalysisService.saveReport({
        instrument_name: result.instrument_name || effectiveInstrumentName,
        asset_type: result.asset_type || asset_type,
        ticker: result.ticker || effectiveTicker,
        report_text: result.report,
        current_price: result.current_price,
        ai_provider: result.ai_provider,
      });
      savedReport = saved.report;
    }

    marketCache.set(runKey, result, 900);
    return res.json({ ...result, saved_report: savedReport });
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška pri analizi' });
  }
});

apiRouter.get('/analysis', (_req, res) => {
  res.json(MarketAnalysisService.getAllReports());
});

apiRouter.get('/analysis/sync', (_req, res) => {
  const storage = getStorageInfo();
  const full = storage.persistent
    ? MarketAnalysisService.getAllFullReports().map((r) => ({
        ...r,
        preview: (r.report_text || '').slice(0, 200),
      }))
    : [];
  return res.json({ persistent: storage.persistent, reports: full });
});

apiRouter.post('/analysis/sync', (req, res) => {
  const storage = getStorageInfo();
  if (!storage.persistent && Array.isArray(req.body?.reports)) {
    MarketAnalysisService.restoreReports(req.body.reports);
  }
  const full = MarketAnalysisService.getAllFullReports().map((r) => ({
    ...r,
    preview: (r.report_text || '').slice(0, 200),
  }));
  return res.json(full);
});

apiRouter.get('/analysis/:reportId', (req, res) => {
  const id = Number.parseInt(req.params.reportId, 10);
  const report = MarketAnalysisService.getReport(id);
  if (!report) {
    return res.status(404).json({ detail: 'Izveštaj nije pronađen.' });
  }
  return res.json(report);
});

apiRouter.delete('/analysis/:reportId', (req, res) => {
  const id = Number.parseInt(req.params.reportId, 10);
  const ticker = req.query.ticker ? String(req.query.ticker).trim() : undefined;
  const createdAt = req.query.created_at ? String(req.query.created_at).trim() : undefined;
  const ok = MarketAnalysisService.deleteReport(id, ticker, createdAt);
  if (!ok) {
    return res.status(404).json({ detail: 'Izveštaj nije pronađen.' });
  }
  return res.json({ success: true });
});
