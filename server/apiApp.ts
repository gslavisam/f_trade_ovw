import 'dotenv/config';
import express from 'express';
import { marketCache } from './cacheManager.ts';
import {
  AIServiceProvider,
  FinancialAgentService,
  MultiAssetDataProvider,
} from './externalApis.ts';
import {
  ForecastTrackerService,
  MarketAnalysisService,
  NewsAndSentimentService,
  PriceHistoryCacheService,
} from './store.ts';

export const apiRouter = express.Router();

// --- MARKET ROUTES ---

apiRouter.get('/health', (_req, res) => {
  res.json({ status: 'Sistemi operativni', service: 'Crypto-Pulse API' });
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

apiRouter.get('/market/top', async (req, res) => {
  try {
    const assetType = String(req.query.asset_type || 'crypto').toLowerCase();
    const limit = Number.parseInt(String(req.query.limit || '10'), 10) || 10;
    const cacheKey = `top_assets_${assetType}_${limit}`;
    const cached = marketCache.get(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const data = await MultiAssetDataProvider.getTopAssets(assetType, limit);
    if (data && data.length > 0) {
      marketCache.set(cacheKey, data, 60);
    }
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška na serveru' });
  }
});

apiRouter.get('/asset/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json([]);
    const cacheKey = `search_${q.toLowerCase()}`;
    const cached = marketCache.get(cacheKey);
    if (cached) return res.json(cached);

    const results = await MultiAssetDataProvider.searchAssets(q);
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
    const cached = PriceHistoryCacheService.getHistory(`${assetId}_${assetType}`, String(days));
    if (cached) {
      return res.json(cached);
    }
    const data = await MultiAssetDataProvider.getPriceHistory(assetId, assetType, days);
    if (data && data.length > 0) {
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
    const cacheKey = `telemetry_${assetType}_${assetId.toLowerCase()}`;
    const cached = marketCache.get(cacheKey);
    if (cached) {
      return res.json(cached);
    }
    const data = await AIServiceProvider.getAssetTelemetry(assetId, assetType, name, ticker);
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
    } = req.body || {};

    const aiKey = marketCache.generateAiKey(asset_name, Number(current_price || 0));
    const cachedAi = marketCache.get(`ai_${aiKey}`);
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
      Array.isArray(history) ? history : []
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
          .map((a) => `- ${a.asset_name} (${a.ticker}): Ulazna cena $${a.current_price.toFixed(2)}`)
          .join('\n');
        msgList.unshift({
          role: 'system',
          content: `VAŽNO: Korisnik u svom portfoliju prati sledeće instrumente:\n${assetsInfo}\nKada odgovaraš na pitanja, uzmi u obzir ove instrumente i budi specifičan u vezi sa njima.`,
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

apiRouter.get('/tracker', (_req, res) => {
  res.json(ForecastTrackerService.getTrackedAssets());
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
    model_confidence,
  } = req.body || {};

  const result = ForecastTrackerService.addTrackedAsset({
    asset_id,
    asset_name,
    ticker,
    asset_type,
    current_price: Number(current_price || 0),
    expected_price_7d: Number(expected_price_7d || 0),
    bull_case: Number(bull_case || 0),
    bear_case: Number(bear_case || 0),
    model_confidence: Number(model_confidence || 0),
  });

  if ('error' in result && result.error) {
    return res.status(400).json({ detail: result.error });
  }
  return res.json(result);
});

apiRouter.delete('/tracker/:snapshotId', (req, res) => {
  const id = Number.parseInt(req.params.snapshotId, 10);
  const ok = ForecastTrackerService.removeTrackedAsset(id);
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
    } = req.body || {};

    const runKey = `run_${String(ticker || '').toUpperCase()}_${asset_type}`;
    const cachedRun = marketCache.get(runKey);
    if (cachedRun) {
      return res.json(cachedRun);
    }

    const result = await FinancialAgentService.runAnalysis(
      instrument_name,
      asset_type,
      ticker
    );

    if ('error' in result) {
      return res.status(500).json({ detail: result.error });
    }

    if (save) {
      MarketAnalysisService.saveReport({
        instrument_name: result.instrument_name,
        asset_type: result.asset_type,
        ticker: result.ticker,
        report_text: result.report,
        current_price: result.current_price,
        ai_provider: result.ai_provider,
      });
    }

    marketCache.set(runKey, result, 900);
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška pri analizi' });
  }
});

apiRouter.get('/analysis', (_req, res) => {
  res.json(MarketAnalysisService.getAllReports());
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
  const ok = MarketAnalysisService.deleteReport(id);
  if (!ok) {
    return res.status(404).json({ detail: 'Izveštaj nije pronađen.' });
  }
  return res.json({ success: true });
});
