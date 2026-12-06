# REST API Referenca (`/api/*`)

Sve rute su definisane u `server/apiApp.ts` i dostupne pod prefiksom `/api` (lokalno na `http://localhost:3000/api/...` i na produkcionom Vercel domenu).

---

## 1. Sistem & Zdravlje

### `GET /api/health`
Vraća operativni status API-ja i informacije o aktivnom SQLite skladištu (`persistent: true` lokalno, `false` na ephemeralnom Vercel `/tmp` skladištu).

**Primer odgovora:**
```json
{
  "status": "Sistemi operativni",
  "service": "Crypto-Pulse API",
  "storage": {
    "engine": "sqlite",
    "path": "/app/applet/data/market_pulse.db",
    "persistent": true
  }
}
```

---

## 2. Tržište, Discovery, Watchlist & Instrumenti

### `GET /api/market/global?asset_type=crypto`
Vraća 4 globalne KPI kartice prilagođene klasi imovine (`crypto | stock | index | commodity`). Keširano 60s.

### `GET /api/market/top?asset_type=crypto&limit=10`
Vraća rangiranu listu top instrumenata za zadatu klasu (`crypto` sa CoinGecko/Binance, ostale klase sa Yahoo Finance), objedinjenu sa korisnički dodatim instrumentima iz `watchlist_instruments` (`is_custom: true`). Keširano 60s.

### `GET /api/market/screener?asset_type=crypto&limit=10&force=1`
Deterministički **Swing Screener** endpoint (bez LLM poziva i bez trošenja AI tokena). Za celu listu instrumenata računa 200D `trend_regime`, `RSI(14)`, `rsi_caution` (`OVERSOLD_SELL` / `OVERBOUGHT_BUY`), `RVOL`, `OBV`, `ATR%`, `recommendation` (`BUY/SELL/HOLD`), `risk_reward` (spot), `best_rr` (najbolja ivica ulazne zone), `rr_meets_2` (`>= 1:2.0`), `dist_to_entry_pct`, `target_pct`, `in_entry_zone`, `target_2`, `model_confidence` i `earnings_alert`, koristeći živi makro kontekst za `index`/`commodity`. Keširano 180s (parametar `force=1` zaobilazi keš).

### `GET /api/market/discover?asset_type=crypto&mode=trending`
Otkrivanje tržišnih prilika za `InstrumentPickerModal`. Podržani režimi (`mode`): `trending`, `most_traded` i `movers`. Keširano 120s.

### `GET /api/watchlist?asset_type=stock`
Vraća korisnički dodate instrumente (opciono filtrirane po `asset_type`).

### `POST /api/watchlist`
Dodaje prilagođeni instrument u `watchlist_instruments` tabelu (`asset_id`, `asset_name`, `ticker`, `asset_type`, `icon`).

### `POST /api/watchlist/sync`
Sinhronizuje listu instrumenata iz klijentskog `localStorage` kada server radi u ephemeralnom serverless režimu (`!storage.persistent`).

### `DELETE /api/watchlist?asset_id=AMD&asset_type=stock`
Uklanja instrument sa korisničke liste praćenja (parametre prima kroz query string ili request body).

### `GET /api/asset/search?q=NVDA&asset_type=stock`
Objedinjena pretraga instrumenata preko predefinisanih alijasa, Yahoo Finance pretrage (akcije/indeksi/robe) i CoinGecko pretrage (kripto), sa opcionim filterom `asset_type`. Keširano 120s.

### `GET /api/asset/:assetId?asset_type=crypto`
Detalji pojedinačnog instrumenta (trenutna cena, 24h promena, volumen, market cap, ikona).

### `GET /api/asset/:assetId/history?days=30&asset_type=crypto&force=1`
Vraća niz OHLCV tačaka (`date`, `price`, `open`, `high`, `low`, `volume`). Podržava bilo koji opseg (`7`, `30`, `90`, `200`). Keširano 12h u `PriceHistoryCacheService` (`force=1` zaobilazi keš).

### `GET /api/asset/:assetId/telemetry?asset_type=crypto&name=Solana&ticker=SOL&force=1`
Centralna telemetrijska ruta za `DetailsView` i `ExplorePanel`. Paralelno prikuplja 200D istoriju, indikatore, `trade_setup`, `trend_regime`, `rvol`, `obv_trend`, `l2_zones`, `futures`, `relative_strength`, `macro_context` (`DXY` & `US 10Y` za `index`/`commodity`), deduplirane vesti sa `age_label`, `earnings_alert` i Polymarket opklade. Keširano 300s (`force=1` osvežava sve žive izvore).

---

## 3. AI Analiza & Kontekstualni Chat

### `POST /api/ai/analysis`
Izvršava swing sintezu (LLM sa smernicama po klasi imovine ili kvantitativni fallback), povezuje 200D indikatore, `trade_setup` (uključujući `rr_entry_low`, `rr_entry_high` i `soft_invalidation`), `l2_zones`, `futures`, `relative_strength` i usklađenu 7D prognozu. Keširano 420s po bucket-u cene (opciono `force: true` zaobilazi keš cene, vesti, L2/Futures, makro i LLM odgovora).

**Request Body:**
```json
{
  "asset_name": "NVIDIA Corporation",
  "ticker": "NVDA",
  "asset_type": "stock",
  "current_price": 145.20,
  "change_24h": 1.85,
  "history": []
}
```

**Ključna polja odgovora:**
```json
{
  "news_sentiment": { "score": "POSITIVE", "headline": "..." },
  "stance": "BULLISH",
  "summary": "...",
  "catalysts": ["..."],
  "recommendation": "BUY",
  "risk_level": "MEDIUM",
  "trend_regime": "UPTREND",
  "rvol": 1.42,
  "obv_trend": "AKUMULACIJA",
  "earnings_alert": false,
  "relative_strength": {
    "benchmark": "S&P 500",
    "asset_return_30d": 12.4,
    "benchmark_return_30d": 3.1,
    "spread_pct": 9.3,
    "status": "OUTPERFORM"
  },
  "forecast": {
    "expected": 155.80,
    "bull": 162.40,
    "bear": 138.10,
    "confidence": 74
  },
  "trade_setup": {
    "direction": "LONG",
    "horizon": "3–14 dana",
    "entry_ref": 145.20,
    "entry_low": 143.60,
    "entry_high": 145.90,
    "stop_loss": 138.10,
    "target_1": 156.50,
    "target_2": 163.10,
    "risk_reward": 1.59,
    "rr_entry_low": 2.35,
    "rr_entry_high": 1.36,
    "soft_invalidation": 142.10,
    "atr14": 4.71,
    "atr_pct": 3.24,
    "support_level": 137.40,
    "resistance_level": 157.90
  }
}
```

### `POST /api/chat`
Kontekstualni AI kopilot za panel **Istražite**.

**Request Body:**
```json
{
  "messages": [
    { "role": "user", "content": "Analiziraj podršku i rizike za NVDA" }
  ],
  "use_portfolio_context": true,
  "asset_context": {
    "id": "NVDA",
    "name": "NVIDIA Corporation",
    "ticker": "NVDA",
    "asset_type": "stock",
    "current_price": 145.20,
    "change_24h": 1.85
  }
}
```

**Odgovor:** `{ "response": "Markdown tekst...", "sources": [ { "text": "...", "link": "...", "source": "...", "age_label": "pre 2h" } ] }`

---

## 4. Swing Tracker (`forecast_snapshots` u SQLite)

### `GET /api/tracker`
Vraća listu sirovih sačuvanih snapshot-a iz SQLite baze.

### `POST /api/tracker/sync`
Vraća i po potrebi obnavlja snapshot-e iz klijentskog `localStorage` kada backend nije perzistentan.

### `GET /api/tracker/live` i `POST /api/tracker/live`
Paralelno dohvata žive cene za sve praćene pozicije, računa `% P&L`, usmereni prinos, status (`TARGET_HIT`, `STOP_HIT`, `ON_TRACK`, `OFF_TRACK`), zbirni `win_rate_pct`, `avg_return_pct` i `storage` info. `POST` varijanta podržava opciono obnavljanje snapshot-a iz tela zahteva i `force: true` za zaobilaženje 60s keša žive cene.

### `POST /api/tracker`
Dodaje novu swing poziciju u SQLite bazu (odbija duplikate za isti `asset_id` sa statusom `400`).

**Request Body:**
```json
{
  "asset_id": "solana",
  "asset_name": "Solana",
  "ticker": "SOL",
  "asset_type": "crypto",
  "current_price": 82.40,
  "expected_price_7d": 91.50,
  "bull_case": 98.00,
  "bear_case": 74.55,
  "stop_loss": 74.55,
  "target_price": 94.95,
  "risk_reward": 1.6,
  "stance": "LONG",
  "model_confidence": 72
}
```

### `DELETE /api/tracker/:snapshotId?asset_id=...`
Briše praćenu poziciju iz SQLite baze.

---

## 5. Finansijski Izveštaji (`analysis_reports` u SQLite)

### `POST /api/analysis/run`
Pokreće puni `FinancialAgentService` pipeline (200D indikatori, RVOL/OBV, RS, L2/Futures, vesti, Polymarket, dinamičke smernice po klasi imovine, LLM sa auto-nastavkom i `isCompleteReport` validacijom ili kvantitativni fallback) i opcionalno čuva izveštaj u bazu (`save: true`). Keširano 15 min po tikeru (opciono `force: true` zaobilazi keš i vuče sveže podatke).

**Request Body:**
```json
{
  "instrument_name": "Gold Futures",
  "asset_type": "commodity",
  "ticker": "GC=F",
  "save": true,
  "force": false
}
```

### `GET /api/analysis`
Lista svih sačuvanih izveštaja (sa `preview` odsečkom od 200 karaktera).

### `POST /api/analysis/sync`
Sinhronizuje sačuvane izveštaje iz klijentskog `localStorage` na ephemeralnim serverless instancama.

### `GET /api/analysis/:reportId`
Vraća kompletan Markdown tekst za izabrani izveštaj.

### `DELETE /api/analysis/:reportId?ticker=...&created_at=...`
Briše izveštaj iz SQLite baze.
