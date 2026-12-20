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
    "path": "data/market_pulse.db",
    "persistent": true
  }
}
```

---

## 2. Tržište, Discovery, Watchlist & Instrumenti

### `GET /api/market/global?asset_type=crypto`
Vraća 4 globalne KPI kartice prilagođene klasi imovine (`crypto | stock | index | commodity`). Keširano 60s.

### `GET /api/market/macro`
Vraća živu makro traku za pregled tržišta: `^VIX`, `DX-Y.NYB` (DXY), `^TNX` (US 10Y prinos) sa `1D` i `20D` promenama i deterministički izvedeni `risk_mood` (`RISK_ON | NEUTRAL | RISK_OFF`). Keširano 600s (`force=1` zaobilazi keš).

### `GET /api/market/top?asset_type=crypto&limit=10`
Vraća rangiranu listu top instrumenata za zadatu klasu (`crypto` sa CoinGecko/Binance, ostale klase sa Yahoo Finance), objedinjenu sa korisnički dodatim instrumentima iz `watchlist_instruments` (`is_custom: true`). Keširano 60s.

### `GET /api/market/screener?asset_type=crypto&limit=10&force=1`
Deterministički **Swing Screener** endpoint (bez LLM poziva i bez trošenja AI tokena). Za celu listu instrumenata računa 200D `trend_regime` (`STRONG_UPTREND`, `UPTREND`, `TRANSITION`, `RANGE`, `DOWNTREND`, `STRONG_DOWNTREND`, `STABLECOIN`), `asset_class_key` (`CRYPTO_SPOT`, `STABLECOIN`, `TOKENIZED_RWA`, `EQUITY`, `ETF`, `INDEX_BENCHMARK`, `COMMODITY_FUTURES`), `is_etf`, `is_tokenized_rwa`, `futures_contract`, `adx14`, `data_quality_status`, `market_outlook` (`BULLISH | NEUTRAL | BEARISH`), `trade_action` (`BUY | WAIT | HOLD | REDUCE | SELL`), `setup_status` (`CONFIRMED | CONDITIONAL | INVALIDATED | INSUFFICIENT_DATA`), `setup_quality`, `entry_caution`, `RSI(14)`, `rsi_caution`, `RVOL`, `OBV`, `ATR%`, `recommendation`, `risk_reward` (strukturni spot), `net_risk_reward`, `best_rr` (najbolja ivica ulazne zone), `rr_meets_2` (`>= 1:2.0`), `dist_to_entry_pct`, `target_pct`, `in_entry_zone`, `target_2`, `is_stablecoin`, `stablecoin_metrics` i `earnings_alert`, koristeći živi makro kontekst za `index`/`commodity`/`stock`. Keširano 180s (parametar `force=1` zaobilazi keš).

### `GET /api/market/discover?asset_type=crypto&mode=trending`
Otkrivanje tržišnih prilika za `InstrumentPickerModal`. Podržani režimi (`mode`): `trending`, `most_traded` i `movers`. Keširano 120s.

### `GET /api/watchlist?asset_type=stock`
Vraća korisnički dodate instrumente (opciono filtrirane po `asset_type`).

### `POST /api/watchlist`
Dodaje prilagođeni instrument u `watchlist_instruments` tabelu (`asset_id`, `asset_name`, `ticker`, `asset_type`, `icon`).

### `POST /api/watchlist/sync`
Atomski sinhronizuje listu instrumenata iz klijentskog `localStorage` kada server radi u ephemeralnom serverless režimu (`!storage.persistent`): poziva `WatchlistService.replaceItems(...)` (zamenjuje celu listu uključujući brisanja i praznu listu `[]`, uz promenu `watchlistRevision` samo ako se skup zaista promenio). Vraća zaglavlje `X-Storage-Persistent: true|false`.

### `DELETE /api/watchlist?asset_id=AMD&asset_type=stock`
Uklanja instrument sa korisničke liste praćenja (parametre prima kroz query string ili request body).

### `GET /api/asset/search?q=NVDA&asset_type=stock`
Objedinjena pretraga instrumenata preko predefinisanih alijasa, Yahoo Finance pretrage (akcije/indeksi/robe) i CoinGecko pretrage (kripto), sa opcionim filterom `asset_type`. Keširano 120s.

### `GET /api/asset/:assetId?asset_type=crypto`
Detalji pojedinačnog instrumenta (trenutna cena, 24h promena, volumen, market cap, ikona).

### `GET /api/asset/:assetId/history?days=30&asset_type=crypto&force=1`
Vraća niz OHLCV tačaka (`date`, `ts`, `price`, `open`, `high`, `low`, `volume`) iz SQLite `daily_price_bars` uz automatski delta sync. Podržava bilo koji opseg (`7`, `30`, `90`, `200`, `750`). Keširano 12h u `PriceHistoryCacheService` + 3m delta TTL (`force=1` zaobilazi keš).

### `GET /api/asset/:assetId/brief?asset_type=crypto&name=...&ticker=...`
Lagani deterministički brzi pregled instrumenta (živa cena + sažeti indikatori i vesti) za kontekstualni chat i brza osvežavanja.

### `GET /api/asset/:assetId/telemetry?asset_type=crypto&name=Solana&ticker=SOL&force=1`
Centralna telemetrijska ruta za `DetailsView` i `ExplorePanel`. Paralelno prikuplja do 750D istoriju, indikatore (`ADX`, nagibi `SMA-50/200`, intraday RVOL, 25D divergencija), `data_quality`, `market_structure`, `trade_setup` (uključujući `pullback_strategy` / `breakout_strategy` i 25%-capped position sizing), klasifikaciju po klasi imovine (`asset_class_key`, `etf_profile`, `futures_contract`, `is_tokenized_rwa`), `sec_fundamentals` (za akcije: TTM, poslednji kvartal, `company_profile`, `one_time_gain_anomaly`, `filing_date_check`), `tradingview_consensus`, **`forecast_engine` v2** (`3D/7D/14D` sa `point_model`, `interval_model`, `ewma_daily_vol_pct`, `interval_scores`, `interval_width_pct`, `interval_score` Winkler, `non_overlapping_coverage_pct`, `interval_quality`), `signal_explanation`, `l2_zones`, `futures`, `relative_strength`, `macro_context` (`VIX`, `DXY` & `US 10Y`), klasifikovane vesti sa `age_label` i `event_type`, `earnings_alert` i Polymarket opklade. Keširano 300s (`force=1` osvežava sve žive izvore).

---

## 3. AI Analiza & Kontekstualni Chat

### `POST /api/ai/analysis`
Izvršava swing sintezu (LLM JSON sinteza + zaključana deterministička odluka i strukturni nivoi iz `buildQuantitativeAnalysis`), povezuje 200D+ indikatore, `data_quality`, `market_structure`, `trade_setup` (`rr_entry_low`, `rr_entry_high`, `net_risk_reward`, `soft_invalidation`, `pullback_strategy`, `breakout_strategy`), `sec_fundamentals`, `tradingview_consensus`, `l2_zones`, `futures`, `relative_strength`, `signal_explanation` i usklađenu 7D prognozu. Keširano 420s po bucket-u cene (opciono `force: true` zaobilazi keš cene, vesti, SEC/TV, L2/Futures, makro i LLM odgovora).

**Request Body:**
```json
{
  "asset_name": "NVIDIA Corporation",
  "ticker": "NVDA",
  "asset_type": "stock",
  "current_price": 145.20,
  "change_24h": 1.85,
  "history": [],
  "force": false
}
```

**Ključna polja odgovora:**
```json
{
  "news_sentiment": { "score": "BULLISH", "headline": "..." },
  "stance": "BULLISH",
  "market_outlook": "BULLISH",
  "trade_action": "BUY",
  "setup_status": "CONFIRMED",
  "setup_quality": "ACCEPTABLE_RR",
  "recommendation": "BUY",
  "risk_level": "MEDIUM",
  "trend_regime": "UPTREND",
  "rvol": 1.42,
  "obv_trend": "AKUMULACIJA",
  "earnings_alert": false,
  "horizon_label": "3–14 trgovačkih dana",
  "probability_status": "NOT_ESTIMATED",
  "data_quality": { "status": "VERIFIED", "bars_count": 260, "session": "REGULAR" },
  "market_structure": { "nearest_support": 137.40, "nearest_resistance": 162.80, "entry_caution": false },
  "signal_explanation": { "why_signal": "...", "what_changes": "...", "main_risk": "..." },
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
    "horizon": "3–14 trgovačkih dana",
    "entry_ref": 145.20,
    "entry_low": 143.60,
    "entry_high": 145.90,
    "stop_loss": 136.10,
    "target_1": 162.80,
    "target_2": 174.20,
    "risk_reward": 1.93,
    "net_risk_reward": 1.89,
    "rr_entry_low": 2.56,
    "rr_entry_high": 1.72,
    "soft_invalidation": 142.10,
    "atr14": 4.71,
    "atr_pct": 3.24,
    "support_level": 137.40,
    "resistance_level": 162.80,
    "pullback_strategy": { "name": "PULLBACK", "status": "CONDITIONAL", "risk_reward": 2.45 },
    "breakout_strategy": { "name": "BREAKOUT", "status": "CONDITIONAL", "risk_reward": 2.10 }
  }
}
```

### `POST /api/chat`
Kontekstualni AI kopilot za panel **Istražite** (automatski obogaćen telemetrijom uključujući `SEC EDGAR`, `SMA`, `ADX`, `L2`, `Futures`, vesti i Polymarket).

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

## 4. Swing Tracker & Paper Trading (`forecast_snapshots` u SQLite)

### `GET /api/tracker`
Vraća listu sirovih sačuvanih snapshot-a iz SQLite baze uz zaglavlje `X-Storage-Persistent: true|false`.

### `POST /api/tracker/sync`
Kada backend nije perzistentan (`!storage.persistent`), atomski zamenjuje snapshot-e tačnom listom iz klijentskog `localStorage` (`ForecastTrackerService.replaceSnapshots`, uključujući brisanja, paper-trading polja i praznu listu `[]`) kako druga serverless instanca ne bi vratila stare stavke. Vraća zaglavlje `X-Storage-Persistent: true|false`.

### `GET /api/tracker/live` i `POST /api/tracker/live`
Paralelno dohvata žive cene za sve praćene pozicije, računa `% P&L`, usmereni prinos (`directed_return_pct` za `LONG`/`SHORT`; za `CLOSED` pozicije koristi `exit_price`), `pnl_usd` (kada je unet `position_size_usd`), status (`TARGET_HIT`, `STOP_HIT`, `ON_TRACK`, `OFF_TRACK`, `CLOSED`), zbirni `summary` (`total`, `open_count`, `closed_count`, `on_track_count`, `target_hits`, `win_rate_pct`, `avg_return_pct`, `total_pnl_usd`) i `storage` info. `POST` varijanta na ne-perzistentnom skladištu atomski zamenjuje snapshot-e prosleđenim nizom (`snapshots`), postavlja `X-Storage-Persistent: true|false` i podržava `force: true` za zaobilaženje 60s keša žive cene.

### `POST /api/tracker`
Dodaje novu swing / paper-trading poziciju u SQLite bazu (odbija duplikate za isti `asset_id` sa statusom `400` i validira da su `stop_loss`, `target_price`, `target_price_2` i `exit_price` u razumnom opsegu `0.1× – 10×` u odnosu na ulaznu cenu).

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
  "target_price_2": 102.00,
  "risk_reward": 1.6,
  "stance": "LONG",
  "model_confidence": 72,
  "strategy_label": "PULLBACK",
  "position_size_pct": 10,
  "position_size_usd": 1000,
  "notes": "Retest podrške uz RVOL potvrdu",
  "position_status": "OPEN",
  "exit_price": 0
}
```

### `PATCH /api/tracker/:snapshotId`
Ažurira postojeću paper-trading poziciju (po numeričkom `snapshotId` ili `asset_id` fallback-u iz tela zahteva). Dozvoljava izmenu `current_price`, `stop_loss`, `target_price`, `target_price_2`, `risk_reward`, `stance` (`LONG`/`SHORT`), `strategy_label`, `position_size_pct` (`0–100`), `position_size_usd`, `notes` (maks. 500 karaktera), kao i zatvaranje/ponovno otvaranje pozicije (`position_status: "OPEN" | "CLOSED"`, `exit_price`). Primenjuje istu `0.1× – 10×` proveru razmere nivoa kada je prosleđena `current_price`.

### `DELETE /api/tracker/:snapshotId?asset_id=...`
Briše praćenu poziciju iz SQLite baze.

---

## 5. Finansijski Izveštaji (`analysis_reports` u SQLite)

### `POST /api/analysis/run`
Pokreće puni `FinancialAgentService` pipeline (**Opcija 1**, zaštićen `aiRateLimiter` limitatorom): prikuplja sve žive izvore (200D+ indikatore, strukturni `R:R`, `Asset-Class Rules v2.1`, `SEC EDGAR` TTM & anomalije, `TradingView Konsenzus`, **`Forecast Engine v2`** `3D/7D/14D`, vesti, Polymarket), opciono poziva uski AI JSON za narativno obogaćenje vesti/anomalija uz sanitizaciju ekavice/datuma, sklapa kompletan **Financial Intelligence Report v2.1** (sa 5 pitanja, tabelom konflikata, odvojenim stop-loss nivoima, 25%-capped sizingom i `Self-Check 5/5` proverom) preko `buildQuantitativeReport` i po potrebi čuva u bazu (`save: true`). Keširano 15 min po tikeru (`force: true` zaobilazi keš i vuče sveže podatke).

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

**Odgovor:**
```json
{
  "instrument_name": "Gold Futures",
  "asset_type": "commodity",
  "ticker": "GC=F",
  "current_price": 2685.40,
  "report": "# Finansijski Izveštaj: Gold Futures (GC=F) ...",
  "ai_provider": "quantitative-engine + ai-json",
  "saved_report": { "id": 12, "created_at": "2026-12-08 22:00:00" }
}
```
*(Ako nijedan AI ključ nije podešen ili JSON poziv ne uspe, `ai_provider` je `"quantitative-engine"` i izveštaj se isporučuje kompletan bez gubitka funkcionalnosti.)*

### `GET /api/analysis`
Lista svih sačuvanih izveštaja (sa `preview` odsečkom od 200 karaktera).

### `GET /api/analysis/sync` i `POST /api/analysis/sync`
Sinhronizuju listu i sačuvane izveštaje sa klijentskom `localStorage` arhivom na ephemeralnim serverless instancama (`persistent: false`). `GET` vraća listu i `persistent` status, dok `POST` prihvata lokalno sačuvane izveštaje radi obnavljanja sesije.

### `GET /api/analysis/:reportId`
Vraća kompletan Markdown tekst za izabrani izveštaj.

### `DELETE /api/analysis/:reportId?ticker=...&created_at=...`
Briše izveštaj iz SQLite baze.
