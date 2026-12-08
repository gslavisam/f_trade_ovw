# Arhitektura sistema — Market Pulse AI

Ovaj dokument opisuje internu arhitekturu aplikacije, modularnu organizaciju backend-a, tok podataka između klijenta i servera, način rada u lokalnom okruženju naspram Vercel serverless okruženja, šemu SQLite baze podataka i strategiju keširanja.

---

## 1. Pregled arhitekture

Aplikacija koristi jedinstveni **TypeScript / Node.js** kod za frontend i backend, sa zajedničkim Express ruterom (`server/apiApp.ts`) koji se montira na dva načina u zavisnosti od okruženja:

```text
+------------------------------------------------------------------------+
|                        React 19 SPA (Vite 8 + Tailwind v4)             |
|  App.tsx (Top Bar + Global Search + 3-Column Desktop / Mobile UI)      |
|  ├── Left:   SidebarWatchlist (Klase, Watchlist + Tracker sažetak)     |
|  ├── Center: DashboardTab | DetailsView (+ PriceChart) |               |
|  │           TrackerTab | ReportsTab | InstrumentPickerModal           |
|  └── Right:  ExplorePanel ("Istražite" kontekstualni AI kopilot)       |
|  └── Sync:   src/utils/localPersistence.ts & src/utils/tradingView.ts  |
+------------------------------------+-----------------------------------+
                                     | fetch('/api/...')
                                     v
+------------------------------------------------------------------------+
|                  Express 5 API sloj (server/apiApp.ts)                 |
|     Lokalno (server.ts, port 3000)   |   Vercel (/api/index.ts)        |
+------------------+----------------------------------+------------------+
                   |                                  |
                   v                                  v
+------------------------------------+  +--------------------------------+
| server/store.ts                    |  | server/externalApis.ts (barrel)|
| - node:sqlite (DatabaseSync)       |  | ├── providers/                 |
|   data/market_pulse.db (lokalno)   |  | │   marketDataProvider.ts      |
|   /tmp/market_pulse.db (Vercel)    |  | │   newsAndSentiment.ts        |
| - Tabele: forecast_snapshots,      |  | │   secEdgarProvider.ts        |
|   analysis_reports,                |  | │   tradingViewProvider.ts     |
|   watchlist_instruments,           |  | ├── quant/                     |
|   daily_price_bars,                |  | │   calculator.ts              |
|   daily_history_meta               |  | │   forecastEngine.ts          |
| - In-memory TTL keševi:            |  | │   reportBuilder.ts           |
|   PriceHistory (12h)               |  | ├── ai/                        |
|   NewsSentiment (6h)               |  | │   promptBuilder.ts           |
|   AssetIndicators (4h)             |  | │   llmRouter.ts               |
+------------------------------------+  | └── services/                  |
                                        |     analysisOrchestrator.ts    |
                                        +----------------+---------------+
                                                         |
                                                         v
                                        CoinGecko · Binance Spot/L2/Futures
                                        Yahoo Finance (Chart/Search/RSS/Makro)
                                        SEC EDGAR (XBRL & Submissions)
                                        TradingView Scanner (Tech & Analitičari)
                                        Google News · CoinDesk · TheBlock · CT
                                        Polymarket · Alternative.me
                                        Anthropic / OpenRouter / Groq / Gemini
```

---

## 2. Modularna organizacija backend-a (`server/`)

Backend je podeljen po jasnim domenskim celinama radi lakšeg održavanja i testiranja, dok `server/externalApis.ts` služi kao kompatibilni barrel re-export za `server/apiApp.ts`:

- **`server/types.ts`**: Zajednički TypeScript tipovi (`MarketAssetItem`, `MarketStructureInfo`, `DataQualityInfo`, `SecEdgarFundamentals`, `TradingViewConsensusInfo`, `ForecastEngineResult`, `SwingTradeSetup`, `TradeStrategyBranch`, `ReportNarrativeEnrichment`, `OrderBookZones`, `BinanceFuturesMetrics`, `RelativeStrengthInfo`, `RssHeadlineItem`) i pomoćne funkcije za formatiranje i XML/RSS parsiranje.
- **`server/providers/marketDataProvider.ts`**: `CryptoDataProvider` i `MultiAssetDataProvider` — dohvatanje cena, do 750D OHLCV istorije, trajna SQLite sinhronizacija dnevnih svećica (`syncDailyHistoryWithMeta` sa 30D delta osvežavanjem i automatskim resetom pri splitu akcija), `evaluateDataQuality` (Data Quality Gate i detekcija tržišne sesije), makro kontekst (`DX-Y.NYB`, `^TNX`), globalne statistike, relativna snaga (`5D/30D/60D` + 1Y Beta/Vol/MaxDD), pretraga (`searchAssets`) i discovery (`trending`, `most_traded`, `movers`).
- **`server/providers/newsAndSentiment.ts`**: `PolymarketProvider`, `PremiumNewsProvider`, `getOrderBookZones` (Binance L2), `getBinanceFuturesMetrics` (Funding Rate & Open Interest), `classifyNewsEventType` (12 tipova događaja uključujući `DIVIDEND`, `CORPORATE`, `SEC_FILING`, `REGULATORY`, `LITIGATION`), `isQuotePageHeadline` i `getNewsAndSentiment`.
- **`server/providers/secEdgarProvider.ts`**: `SecEdgarProvider` — povlači `company_tickers.json`, XBRL `companyfacts` i `submissions` sa `data.sec.gov`; računa godišnje, TTM (4 uzastopna kvartala za prihod, EBIT, neto dobit, OCF, CapEx, FCF) i poslednji samostalni kvartal, valuacione odnose (`P/S`, `EV/EBIT`, `FCF Yield`), detekciju jednokratnih dobitaka (`one_time_gain_anomaly`) i determinističku proveru datuma prijava (`filing_date_check`).
- **`server/providers/tradingViewProvider.ts`**: `TradingViewProvider` — upit ka `scanner.tradingview.com` (`crypto` i `america` tržišta) za tehnički skor (MA + Oscilatori), Wall Street ocenu analitičara (`1.0–5.0` skala), distribuciju preporuka i 1Y ciljne cene.
- **`server/quant/calculator.ts`**: Čista kvantitativna logika (`calcIndicators`, `sliceTrailingOneYear`, `getUsRegularSessionProgress`, `computeFullIndicators`, `deriveMarketRegimeContext`, `computeMarketStructure`, `calcStrategyPositionSizing`, `calcSwingTradeSetup`, `reconcileForecastWithSetup`, `buildSignalExplanation`, `buildQuantitativeAnalysis`).
- **`server/quant/forecastEngine.ts`**: `runForecastEngine` i `predictSingleModel` (`simple-statistics`) — statistička rolling out-of-sample evaluacija 3 modela (`RANDOM_WALK`, `EXPONENTIAL_SMOOTHING`, `REGULARIZED_TREND_REGRESSION`) na horizontima `3D`, `7D` i `14D` sa empirijskim 80% `P10–P90` intervalima i izmerenom pokrivenošću.
- **`server/quant/reportBuilder.ts`**: `buildQuantitativeReport` — primarni deterministički generator Markdown izveštaja (`0–5` + Forecast Engine v1 tabela, plus poseban stablecoin peg format) sa podrškom za `ReportNarrativeEnrichment` i sanitizacijom teksta (`sanitizeNarrativeEnrichment`, `normalizeEkavicaText`).
- **`server/ai/promptBuilder.ts`**: Dinamičke analitičke smernice po klasi imovine (`getAssetClassPromptGuidelines`), konstruktor za uski JSON sloj izveštaja (`buildReportNarrativeEnrichmentMessages`), Swing JSON prompt (`buildMarketAnalysisMessages`) i validator kompletnosti (`isCompleteReport`).
- **`server/ai/llmRouter.ts`**: Učitavanje `.env` konfiguracije, izbor i fallback lanac provajdera (`getProviderCandidates`, `resolveProviderOrder`), direktni Anthropic `/v1/messages` klijent + OpenAI-kompatibilni adapteri (`callJsonCompletion`, `callChatCompletion`, `callReportWithContinuations`).
- **`server/services/analysisOrchestrator.ts`**: `AIServiceProvider` i `FinancialAgentService` — spajaju tržišne podatke, SEC EDGAR, TradingView, kvantitativne odluke i Opcija 1 narativno obogaćenje.
- **`server/tests/quantAndPrompts.test.ts`**: Deterministički unit testovi (`npm test`) za swing matematiku, strukturni R:R, pravila odluke, SEC/TradingView/Forecast Engine, SQLite delta sync i Opciju 1.

---

## 3. Dva režima izvršavanja (`server.ts` vs `api/index.ts`)

1. **Lokalni razvoj i klasični Node.js hosting (`server.ts`)**:
   - Učitava `.env` (`dotenv.config({ override: true })`) pre pokretanja API modula i podiže Express na `0.0.0.0:3000`.
   - Montira `apiRouter` na `/api`.
   - U dev režimu (`NODE_ENV !== 'production'`) pokreće Vite u `middlewareMode` (sa isključenim HMR WebSocket-om radi stabilnosti u iframe/proxy okruženjima).
   - U produkcijskom režimu servira statičke fajlove iz `dist/` sa SPA fallback-om ka `dist/index.html`.
2. **Vercel Serverless (`api/index.ts` + `vercel.json`)**:
   - `vercel.json` gradi frontend (`npm run build` -> `dist/`) i preusmerava sve `/api/(.*)` zahteve na serverless funkciju `/api/index`.
   - `api/index.ts` montira isti `apiRouter` i pod `/api` i pod `/` kako bi radio nezavisno od toga da li Vercel prosleđuje prefiks rute.

---

## 4. UI Arhitektura (Frontend komponente)

- **`src/App.tsx`**: Upravlja globalnim stanjem (`activeTab`, `selectedAssetType`, `selectedAsset`, `dashboardContext`, `trackerRefreshKey`, `watchlistRefreshKey`, `promptTrigger`), globalnom pretragom sa debounce-om (260 ms), sinhronizacijom sa `localStorage` pri startu ako backend nije perzistentan i responzivnim prelazom između trokolonskog desktop prikaza (`xl:flex`) i donje navigacije na mobilnim uređajima (`Tržište`, `Tracker`, `Istraži`, `Izveštaji`).
- **`src/components/DashboardTab.tsx`**: Prikazuje 4 globalne KPI kartice prilagođene klasi imovine, Swing Screener kolone (`market_outlook`, `trade_action`, `setup_status`, `ADX(14)`, `R:R`), filtere i dugme za otvaranje `InstrumentPickerModal`.
- **`src/components/InstrumentPickerModal.tsx`**: Modal za pretragu novih instrumenata, pregled tržišnih kategorija (`Trending`, `Najtrgovaniji`, `Najveći pokreti`) i dodavanje/uklanjanje instrumenata sa sopstvene watchlist-e.
- **`src/components/DetailsView.tsx`**: Glavni swing radni prostor za izabrani instrument. Sadrži baner za dnevni pokret, Data Quality status, upozorenje za `Earnings prozor (<72h)`, režim trenda u zaglavlju, grafikon, 3 pod-taba (`Swing Pregled` sa Strategijama A/B i `SignalExplanation`, `Indikatori & L2` sa `Forecast Engine v1`, `SEC EDGAR` i `TradingView Konsenzusom`, `Vesti & Polymarket` sa impact tagovima i linkovima ka spoljnim alatima) i kalkulator veličine pozicije.
- **`src/components/PriceChart.tsx`**: Prilagođeni SVG grafikon bez spoljnih biblioteka za crtanje. Automatski detektuje OHLC svećice, podržava liniju, `SMA(20)`, `Bollinger (2σ)`, histogram volumena, hover krstić sa tačnim vrednostima i isprekidane referentne linije za `Target 1` i `Stop-Loss`.
- **`src/components/ExplorePanel.tsx`**: Kontekstualni AI chat panel koji pri promeni instrumenta automatski učitava vesti sa linkovima i starošću objave, a pri slanju pitanja šalje i aktivni `asset_context` i opcionalni Tracker portfolio.
- **`src/components/TrackerTab.tsx`**: Povlači `/api/tracker/live`, prikazuje ukupni Win-Rate, prosečan usmereni prinos, status svake pozicije i mini 7D grafikone kretanja cene.
- **`src/components/ReportsTab.tsx`**: Omogućava pokretanje `FinancialAgentService` analize (Opcija 1), čitanje sačuvanih izveštaja kroz `react-markdown` + `remark-gfm` i preuzimanje u `.md` ili `.json` formatu.
- **`src/utils/localPersistence.ts` & `src/utils/tradingView.ts`**: Prvi fajl čuva lokalnu kopiju watchlist-e, Tracker snapshot-a i izveštaja u `localStorage` za serverless instance; drugi generiše direktne linkove (TradingView, RTH Analyzer, SEC/Finance) i mapira tagove uticaja vesti (`Podrška ceni`, `Pritisak na cenu`, `Rizik iznenađenja`, `Informativno`).

---

## 5. Perzistencija podataka (`server/store.ts`)

Za čuvanje podataka koristi se ugrađeni **`node:sqlite`** (`DatabaseSync`) bez potrebe za C++ build alatima ili eksternim serverom baze.

- **Putanja baze**:
  - Ako je postavljen `SQLITE_DB_PATH`, koristi se ta putanja.
  - Na Vercelu (`process.env.VERCEL`), baza se automatski otvara u `/tmp/market_pulse.db` (ephemeralno po serverless instanci, dopunjeno klijentskom `localStorage` sinhronizacijom).
  - Lokalno se kreira trajna baza u `data/market_pulse.db` sa uključenim `PRAGMA journal_mode = WAL;`.
  - Ako SQLite nije dostupan u okruženju, sistem automatski prelazi na bezbedni in-memory fallback.

### Šema SQLite tabela

1. **`forecast_snapshots`**: Čuva praćene swing pozicije i zamrznute ciljeve u trenutku dodavanja (`asset_id`, `asset_name`, `ticker`, `asset_type`, `current_price`, `expected_price_7d`, `bull_case`, `bear_case`, `stop_loss`, `target_price`, `risk_reward`, `stance`, `model_confidence`, `tracked_at`).
2. **`analysis_reports`**: Čuva kompletne generisane izveštaje (`id`, `instrument_name`, `asset_type`, `ticker`, `current_price`, `report_text`, `ai_provider` npr. `quantitative-engine + ai-json` ili `quantitative-engine`, `created_at`).
3. **`watchlist_instruments`**: Čuva korisnički dodate instrumente po klasi imovine (`asset_id`, `asset_name`, `ticker`, `asset_type`, `icon`, `added_at`, jedinstveno po `(asset_id, asset_type)`).
4. **`daily_price_bars`**: Trajni dnevni OHLCV repozitorijum indeksiran po `(asset_id, asset_type, bar_day)` radi izbegavanja nepotrebnog povlačenja celokupne istorije i dupliranja intraday svećice.
5. **`daily_history_meta`**: Metapodaci sinhronizacije istorije (`covered_days`, `last_synced_at`, `as_of_ts`, `session`, `currency`, `source`, `adjustment`), uz automatski potpuni reset ako delta svećice detektuju stock split.

---

## 6. Strategija keširanja

Podaci se keširaju kroz `SmartCache` (`server/cacheManager.ts`), SQLite `daily_price_bars` i vremenske mape u `server/store.ts`:

| Ključ / Servis | TTL | Šta čuva |
| :--- | :--- | :--- |
| `global_stats_{type}` | 60s | Globalne tržišne metrike |
| `top_assets_{type}_{limit}_v{rev}` | 60s | Lista top instrumenata + custom watchlist |
| `live_px_{type}_{id}` | 60s | Živa cena za Tracker live evaluaciju |
| `l2_zones_v1_{symbol}` | 60s | Kumulativna Binance L2 dubina i zidovi |
| `futures_v1_{symbol}` | 120s | Binance Futures Funding Rate i Open Interest |
| `discover_{type}_{mode}` | 120s | Discovery lista (`trending`, `most_traded`, `movers`) |
| `search_{filter}_{query}` | 120s | Rezultati globalne ili filtrirane pretrage |
| `telemetry_{type}_{id}` | 300s (5m) | Kompletni telemetrijski objekat za instrument |
| `ai_{md5(name+roundedPrice)}` | 420s (7m) | AI swing analiza (cena zaokružena na 2 značajne cifre radi stabilnosti keša) |
| `macro_ctx_v1` | 600s (10m) | Živi DXY i US 10Y prinos |
| `tv_consensus_v1_{symbol}` | 900s (15m) | TradingView Scanner tehnički i analitičarski konsenzus |
| `run_{TICKER}_{type}` | 900s (15m) | Generisani izveštaj Financial Agent-a |
| `bench_ret_btc_30d` / `bench_ret_sp500_30d` | 1h | Prinos benchmarka za Relativnu snagu |
| `poly_struct_v2_{type}_{asset}_{ticker}` | 3h | Filtrirane Polymarket opklade |
| `news_v6_{type}_{ticker}` | 4h | Agregirani, deduplirani i klasifikovani RSS naslovi |
| `sec_fund_v1_{ticker}` | 6h | SEC EDGAR XBRL fundamenti (obogaćuju se svežom cenom i proverom datuma pri svakom čitanju) |
| `PriceHistoryCacheService` | 12h | Istorijske serije cena u memoriji + SQLite `daily_price_bars` delta TTL (`3m` za sveži dnevni delta check) |
| `sec_ticker_cik_map_v1` / `tv_symbol_v1_*` | 24h | Mapiranje tikera na SEC CIK i TradingView exchange simbol |

Na klijentskoj strani (`src/utils/localPersistence.ts`), `DetailsView` dodatno drži **7-minutni keš** (memorija + `sessionStorage`) za već otvorene instrumente, dok dugme **Osveži sveže** zaobilazi oba keša i povlači sveže podatke.
