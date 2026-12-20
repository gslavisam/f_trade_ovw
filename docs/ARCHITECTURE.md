# Arhitektura sistema — Market Pulse AI

Ovaj dokument opisuje internu arhitekturu aplikacije, modularnu organizaciju backend-a, tok podataka između klijenta i servera, način rada u lokalnom okruženju naspram Vercel serverless okruženja, šemu SQLite baze podataka i strategiju keširanja.

---

## 1. Pregled arhitekture

Aplikacija koristi jedinstveni **TypeScript / Node.js** kod za frontend, deljena domenska pravila (`shared/`) i backend, sa zajedničkim Express ruterom (`server/apiApp.ts`) koji se montira na dva načina u zavisnosti od okruženja:

```text
+------------------------------------------------------------------------+
|                     React 19 SPA (Vite 8 + Tailwind v4 + PWA)          |
|  App.tsx (Top Bar + Global Search + 3-Column Desktop / Mobile UI)      |
|  ├── Left:   SidebarWatchlist (Swing Tracker + Watchlist po klasama)   |
|  ├── Center: DashboardTab (+ Makro traka + Screener + AppGuideModal)   |
|  │           DetailsView (4 pod-taba + PriceChart + IndicatorGuide)    |
|  │           TrackerTab (Paper Trading) | TradePlanModal | ReportsTab  |
|  │           InstrumentPickerModal                                     |
|  └── Right:  ExplorePanel ("Istražite" kontekstualni AI kopilot)       |
|  └── Shared: shared/ (assetClassRules, screenerStats, types)           |
|  └── Sync:   src/utils/localPersistence, indicatorGuide, appDocs, tv    |
+------------------------------------+-----------------------------------+
                                     | fetch('/api/...')
                                     v
+------------------------------------------------------------------------+
|          Express 5 API sloj (server/apiApp.ts + middleware.ts)         |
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
|   daily_history_meta,              |  | │   forecastEngine.ts (v2)     |
|   screener_snapshots               |  | │   reportBuilder.ts (v2.1)    |
| - In-memory TTL keševi:            |  | ├── ai/                        |
|   PriceHistory (12h)               |  | │   promptBuilder.ts           |
|   NewsSentiment (6h)               |  | │   llmRouter.ts               |
|   AssetIndicators (4h)             |  | └── services/                  |
+------------------------------------+  |     analysisOrchestrator.ts    |
                                        +----------------+---------------+
                                                         |
                                                         v
                                        CoinGecko · Binance Spot/L2/Futures
                                        Yahoo Finance (Chart/Search/RSS/Makro)
                                        SEC EDGAR (XBRL & Submissions)
                                        TradingView Scanner (Tech & Analitičari)
                                        Google News · CoinDesk · TheBlock · CT
                                        Polymarket (Gamma & CLOB) · Alt.me
                                        Anthropic / OpenRouter / Groq / Nvidia / Gemini
```

---

## 2. Modularna organizacija (`shared/` i `server/`)

Deljena poslovna logika (`shared/`) garantuje da frontend i backend primenjuju identična pravila po klasama imovine i metrike skenera:

- **`shared/types.ts`**: Zajednički TypeScript ugovori za frontend i backend (`AssetClassKey`, `ForecastEngineResult`, `HorizonForecastResult`, `SwingTradeSetup`, `FuturesContractSpec`, `EtfProfileInfo`, `MacroContextInfo`, itd.).
- **`shared/assetClassRules.ts`**: Pravila po klasama imovine (`resolveAssetClassProfile`, `isTokenizedRwaAsset`, `isEtfAsset`, `evaluateFuturesContractRisk`, `derivePortfolioActionNote`) — razdvajanje stablecoin/RWA, ETF profila, indeksa kao proxy-ja i ugovornih specifikacija fjučersa.
- **`shared/screenerStats.ts`**: Računanje 4 zaglavlja kartica skenera (`computeScreenerHeaderCards`) sa prioritetom za potvrđene/verifikovane R:R prilike.

Backend je podeljen po domenskim celinama radi lakšeg održavanja i testiranja, dok `server/externalApis.ts` služi kao kompatibilni barrel re-export za `server/apiApp.ts`:

- **`server/types.ts`**: Re-export iz `shared/types.ts` plus serverski tipovi i pomoćne funkcije za formatiranje i XML/RSS parsiranje.
- **`server/middleware.ts`**: Bezbednosni sloj (CORS allowlist preko `CORS_ALLOWED_ORIGINS`, validacija ulaznih parametara, `aiRateLimiter` po IP adresi za AI rute).
- **`server/providers/marketDataProvider.ts`**: `CryptoDataProvider` i `MultiAssetDataProvider` — dohvatanje cena, do 750D OHLCV istorije, trajna SQLite sinhronizacija dnevnih svećica (`syncDailyHistoryWithMeta` sa 30D delta osvežavanjem i automatskim resetom pri splitu akcija), `evaluateDataQuality` (Data Quality Gate i detekcija tržišne sesije), živi makro kontekst (`^VIX`, `DX-Y.NYB`, `^TNX` + `deriveMacroRiskMood`), globalne statistike, relativna snaga (`5D/30D/60D` + 1Y Beta/Vol/MaxDD), pretraga (`searchAssets` sa srpskim/engleskim alijasima) i discovery (`trending`, `most_traded`, `movers`).
- **`server/providers/newsAndSentiment.ts`**: `PolymarketProvider` (Gamma API + CLOB), `PremiumNewsProvider`, `getOrderBookZones` (Binance L2), `getBinanceFuturesMetrics` (Funding Rate & Open Interest), `classifyNewsEventType` (12 tipova događaja), `isQuotePageHeadline` i `getNewsAndSentiment`.
- **`server/providers/secEdgarProvider.ts`**: `SecEdgarProvider` — povlači `company_tickers.json`, XBRL `companyfacts` i `submissions` sa `data.sec.gov`; računa godišnje, TTM (4 uzastopna kvartala za prihod, EBIT, neto dobit, OCF, CapEx, FCF, dug/gotovina/STI) i poslednji samostalni kvartal, valuacione odnose (`P/S`, `EV/EBIT`, `FCF Yield`), detekciju jednokratnih dobitaka (`one_time_gain_anomaly`), proveru datuma prijava (`filing_date_check`) i kompaktan **`company_profile`** (`SIC`, berze, kategorija emitenta, sedište, kraj fiskalne godine, bivše ime, sanitizovani `http(s)` linkovi).
- **`server/providers/tradingViewProvider.ts`**: `TradingViewProvider` — upit ka `scanner.tradingview.com` (`crypto` i `america` tržišta) za tehnički skor (MA + Oscilatori), Wall Street ocenu analitičara (`1.0–5.0` skala), distribuciju preporuka i 1Y ciljne cene.
- **`server/quant/calculator.ts`**: Čista kvantitativna logika (`calcIndicators`, `sliceTrailingOneYear`, `getUsRegularSessionProgress`, `computeFullIndicators`, `deriveMarketRegimeContext`, `computeMarketStructure`, `calcStrategyPositionSizing` sa `25%` cap-om, `calcSwingTradeSetup`, `reconcileForecastWithSetup`, `buildSignalExplanation`, `buildQuantitativeAnalysis`).
- **`server/quant/forecastEngine.ts`**: **Forecast Engine v2** (`runForecastEngine`, `computeEwmaVolatilitySeries`, `predictSingleModel`) — out-of-sample evaluacija 3 centralna modela (`RANDOM_WALK`, `EXPONENTIAL_SMOOTHING`, `REGULARIZED_TREND_REGRESSION`) i nezavisni izbor najboljeg intervalnog modela (`ADAPTIVE_EWMA_CONFORMAL` vs `STATIC_EMPIRICAL_CONFORMAL`) uz strogi `h`-dnevni embargo, Winkler Interval Score i nepreklapajuću blok pokrivenost na horizontima `3D`, `7D` i `14D`.
- **`server/quant/reportBuilder.ts`**: `buildQuantitativeReport` — primarni deterministički generator Markdown izveštaja (`Quant Engine v2.1` + `Forecast Engine v2` + 5 analitičkih pitanja + konflikti + uslovni scenariji + `Self-Check 5/5` provera konzistentnosti) uz sanitizaciju teksta (`sanitizeNarrativeEnrichment`, `normalizeEkavicaText`).
- **`server/ai/promptBuilder.ts`**: Dinamičke analitičke smernice po klasi imovine (`getAssetClassPromptGuidelines`), konstruktor za uski JSON sloj izveštaja (`buildReportNarrativeEnrichmentMessages`), Swing JSON prompt (`buildMarketAnalysisMessages`) i validator kompletnosti (`isCompleteReport`).
- **`server/ai/llmRouter.ts`**: Učitavanje `.env` konfiguracije, izbor i fallback lanac provajdera (`getProviderCandidates`, `resolveProviderOrder` uključujući `anthropic`, `openrouter`, `groq`, `nvidia`, `gemini`, `openai`, `zai`, `lmstudio`).
- **`server/services/analysisOrchestrator.ts`**: `AIServiceProvider` i `FinancialAgentService` — spajaju tržišne podatke, SEC EDGAR, TradingView, kvantitativne odluke i Opcija 1 narativno obogaćenje.
- **`server/tests/quantAndPrompts.test.ts`**: Deterministički unit testovi (`npm test`) za swing matematiku, strukturni R:R, pravila odluke, SEC/TradingView/Forecast Engine v2, Market Intelligence vodič, Asset-Class Rules v2.1, bezbednosni middleware, SQLite delta sync i Opciju 1.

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

- **`src/App.tsx`**: Upravlja globalnim stanjem (`activeTab`, `selectedAssetType`, `selectedAsset`, `dashboardContext`, `trackerRefreshKey`, `watchlistRefreshKey`, `promptTrigger`), prečicama na tastaturi (`/` pretraga, `A` AI drawer, `Esc` zatvori), globalnom pretragom sa debounce-om (260 ms) i responzivnim prelazom između trokolonskog desktop prikaza i donje mobilne navigacije (`Tržište`, `Tracker`, `Istraži`, `Izveštaji`).
- **`src/components/SidebarWatchlist.tsx`**: Jasno razdvaja **Swing Tracker** (praćene pozicije sa distancom do `TP1%`) i **Watchlist** (brzi prelazak između 4 klase imovine i sačuvane liste instrumenata). Odmah prikazuje lokalnu listu, otkazuje zastarele odgovore i poštuje `X-Storage-Persistent` zaglavlje da ne vraća obrisane stavke sa ephemeralnih servera.
- **`src/components/DashboardTab.tsx`**: Prikazuje 4 globalne KPI kartice prilagođene klasi imovine, kompaktnu **Makro traku** (`US 10Y`, `DXY`, `VIX`, `Risk Mood`), brze trijažne kartice, **Swing Screener** sa filterima po klasi/ETF-ovima/statusu potvrde, dugme za `InstrumentPickerModal` i pristup za `AppGuideModal` (*Vodič*). Kod ne-perzistentnog skladišta (`X-Storage-Persistent: false`) ne spaja zastarele serverske Tracker ID-eve preko lokalne liste.
- **`src/components/InstrumentPickerModal.tsx`**: Modal za pretragu instrumenata (uključujući srpske/engleske alijase), pregled tržišnih kategorija (`Trending`, `Najtrgovaniji`, `Najveći pokreti`) i dodavanje/uklanjanje instrumenata sa Watchlist-a uz atomski `/api/watchlist/sync` i poštovanje `X-Storage-Persistent`.
- **`src/components/DetailsView.tsx`**: Glavni analitički radni prostor za izabrani instrument. Sadrži banere za dnevni pokret / `Earnings <72h` / `Data Quality`, grafikon, 4 pod-taba (**`Swing Pregled`** sa SVG skalom nivoa SL/Entry/Spot/T1/T2, upozorenjima iznad Strategija A/B, 25%-capped kalkulatorom baznog plana i `Market Bias` karticom pune širine bez dupliranja ciljeva; **`Indikatori & L2 / Fundamenti / Makro`** sa 3-nivoa *Market Intelligence* vodičem na samom vrhu taba, sklopljenom karticom **Profil kompanije**, `SEC EDGAR`, `TradingView Konsenzusom` i ETF/Futures specifikacijama; **`Vesti & Polymarket`**; **`Forecast`** sa *Forecast Engine v2*, `deepLoading` spinerom, zajedničkom P10–P90 SVG skalom i Winkler poređenjem sa statičkim baseline modelom) i prečice `5 pitanja & Scenariji` (automatski otvara vodič) / `Vodič`.
- **`src/components/IndicatorGuideSection.tsx` & `src/utils/indicatorGuide.ts`**: Interaktivni 3-nivoa **Market Intelligence Vodič** (postavljen iznad indikatorskih kartica; podržava automatsko otvaranje preko `expandSignal`; Nivo 1: 5 analitičkih pitanja + konfliktni signali; Nivo 2: 3 uslovna scenarija + pravila kombinovanja; Nivo 3: Priručnik svih indikatora sa modalom za detalje).
- **`src/components/TradePlanModal.tsx`**: Višekratni modal za **paper trading** koji se koristi i u `DetailsView` (kreiranje preko šablona *Bazni / Pullback / Breakout / Prilagođeno*) i u `TrackerTab` (naknadno uređivanje i zatvaranje pozicije). Automatski postavlja smer (`LONG`/`SHORT`), preračunava R:R i rizik uživo, i osvežava automatsku belešku pri promeni šablona bez prepisivanja ručnog teksta korisnika.
- **`src/components/AppGuideModal.tsx` & `src/utils/appDocs.ts`**: Korisnički vodič kroz celu aplikaciju u 4 taba: tok rada u 4 koraka, pravila za kripto/akcije/indekse/robe, česta pitanja discipline i **Dokumentacija** (ugrađeni Markdown pregledač za `readme.md` i `docs/*.md` putem Vite `?raw` importa, sa internom navigacijom preko linkova i `.md` preuzimanjem).
- **`src/components/PriceChart.tsx`**: Prilagođeni SVG grafikon bez spoljnih biblioteka za crtanje (OHLC svećice, linija, `SMA(20)`, `Bollinger (2σ)`, volumen, hover krstić i referentne linije za `Target 1` i `Stop-Loss`).
- **`src/components/ExplorePanel.tsx`**: Kontekstualni AI chat panel (*Istražite*) koji pri promeni instrumenta automatski učitava vesti i šalje aktivni `asset_context` uz opcionalni Tracker portfolio.
- **`src/components/TrackerTab.tsx`**: **Swing Tracker & Paper Trading** dnevnik. Povlači `/api/tracker/live`, prikazuje ukupni Win-Rate, prosečan usmereni P&L (i ukupan `$` P&L kada je unet iznos), filtere *Sve / Otvorene / Zatvorene*, strategiju (`Bazni` / `Pullback` / `Breakout` / `Prilagođeno`), `LONG`/`SHORT` smer, `TP1`/`TP2`, veličinu pozicije, beleške, uređivanje/zatvaranje preko `TradePlanModal` (`PATCH /api/tracker/:id`) i mini 7D grafikone za otvorene pozicije. Koristi optimističko brisanje sa trenutnim preračunom sažetka i redni brojač zahteva (`loadSeqRef`) kako zastareli odgovori ne bi vratili obrisanu stavku.
- **`src/components/ReportsTab.tsx`**: Omogućava pokretanje `FinancialAgentService` analize uz pametnu pretragu instrumenata u modalu za novi izveštaj, čitanje arhive kroz `react-markdown` + `remark-gfm`, osvežavanje i izvoz u `.md` ili `.json`.
- **`src/components/PWAInstallButton.tsx` & `OfflineIndicator.tsx`**: Instalacija aplikacije na uređaj (`vite-plugin-pwa`) i detekcija offline stanja.
- **`src/utils/localPersistence.ts` & `src/utils/tradingView.ts`**: Prvi fajl čuva lokalnu kopiju Watchlist-a, Tracker/paper-trading snapshot-a (uključujući `strategy_label`, `target_price_2`, sizing, `notes`, `position_status`, `exit_price`, `closed_at`), parametara kalkulatora i izveštaja u `localStorage`; drugi generiše eksterne linkove (TradingView, RTH Analyzer, SEC/Finance) i mapira tagove uticaja vesti.

---

## 5. Perzistencija podataka (`server/store.ts`)

Za čuvanje podataka koristi se ugrađeni **`node:sqlite`** (`DatabaseSync`) bez potrebe za C++ build alatima ili eksternim serverom baze.

- **Putanja baze**:
  - Ako je postavljen `SQLITE_DB_PATH`, koristi se ta putanja.
  - Na Vercelu (`process.env.VERCEL`), baza se automatski otvara u `/tmp/market_pulse.db` (ephemeralno po serverless instanci, dopunjeno klijentskom `localStorage` sinhronizacijom).
  - Lokalno se kreira trajna baza u `data/market_pulse.db` sa uključenim `PRAGMA journal_mode = WAL;`.
  - Ako SQLite nije dostupan u okruženju, sistem automatski prelazi na bezbedni in-memory fallback.

### Šema SQLite tabela

1. **`forecast_snapshots`**: Čuva praćene swing / paper-trading pozicije i zamrznute ciljeve (`asset_id`, `asset_name`, `ticker`, `asset_type`, `current_price`, `expected_price_7d`, `bull_case`, `bear_case`, `stop_loss`, `target_price`, `risk_reward`, `stance`, `model_confidence`, `tracked_at`, plus paper-trading kolone: `strategy_label`, `target_price_2`, `position_size_pct`, `position_size_usd`, `notes`, `position_status`, `exit_price`, `closed_at`).
2. **`analysis_reports`**: Čuva kompletne generisane izveštaje (`id`, `instrument_name`, `asset_type`, `ticker`, `current_price`, `report_text`, `ai_provider` npr. `quantitative-engine + ai-json` ili `quantitative-engine`, `created_at`).
3. **`watchlist_instruments`**: Čuva korisnički dodate instrumente po klasi imovine (`asset_id`, `asset_name`, `ticker`, `asset_type`, `icon`, `added_at`, jedinstveno po `(asset_id, asset_type)`).
4. **`daily_price_bars`**: Trajni dnevni OHLCV repozitorijum indeksiran po `(asset_id, asset_type, bar_day)` radi izbegavanja nepotrebnog povlačenja celokupne istorije i dupliranja intraday svećice.
5. **`daily_history_meta`**: Metapodaci sinhronizacije istorije (`covered_days`, `last_synced_at`, `as_of_ts`, `session`, `currency`, `source`, `adjustment`), uz automatski potpuni reset ako delta svećice detektuju stock split.
6. **`screener_snapshots`**: Trajni snapshot poslednjih rezultata Swing Screener-a (`cache_key`, `asset_type`, `items_json`, `updated_at`) radi trenutnog učitavanja i SWR osvežavanja.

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
| `macro_ctx_v1` | 600s (10m) | Živi DXY, US 10Y prinos, `^VIX` i izvedeni `Risk Mood` (`RISK_ON` / `NEUTRAL` / `RISK_OFF`) |
| `tv_consensus_v1_{symbol}` | 900s (15m) | TradingView Scanner tehnički i analitičarski konsenzus |
| `run_{TICKER}_{type}` | 900s (15m) | Generisani izveštaj Financial Agent-a |
| `bench_ret_btc_30d` / `bench_ret_sp500_30d` | 1h | Prinos benchmarka za Relativnu snagu |
| `poly_struct_v2_{type}_{asset}_{ticker}` | 3h | Filtrirane Polymarket opklade |
| `news_v6_{type}_{ticker}` | 4h | Agregirani, deduplirani i klasifikovani RSS naslovi |
| `sec_fund_v2_{ticker}` | 6h | SEC EDGAR XBRL fundamenti + `company_profile` iz `submissions` (obogaćuju se svežom cenom i proverom datuma pri svakom čitanju) |
| `PriceHistoryCacheService` | 12h | Istorijske serije cena u memoriji + SQLite `daily_price_bars` delta TTL (`3m` za sveži dnevni delta check) |
| `sec_ticker_cik_map_v1` / `tv_symbol_v1_*` | 24h | Mapiranje tikera na SEC CIK i TradingView exchange simbol |

Na klijentskoj strani (`src/utils/localPersistence.ts`), `DetailsView` dodatno drži **7-minutni keš** (memorija + `sessionStorage`) za već otvorene instrumente, dok dugme **Osveži sveže** zaobilazi oba keša i povlači sveže podatke.
