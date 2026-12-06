# Market Pulse AI — Swing Trading & Research Copilot

**Market Pulse AI** je full-stack finansijska istraživačka i analitička platforma fokusirana na **swing trading (horizont 3–14 dana)** za **4 klase instrumenata**: kriptovalute (`crypto`), akcije (`stock`), berzanske indekse (`index`) i robe/futures ugovore (`commodity`).

Kombinuje žive tržišne podatke iz više javnih izvora, server-side kvantitativnu obradu (200D istorija, `ATR(14)`, `RVOL`, `OBV`, L2 dubina, Futures derivati, Relativna snaga, egzaktne R:R ivice zone ulaza i meka invalidacija), multi-provider AI sintezu sa dinamičkim smernicama po klasi imovine i determinističkim kvantitativnim fallback-om, kao i **SQLite** (+ `localStorage` sync za serverless) praćenje uspešnosti prognoza u realnom vremenu.

---

## Dokumentacija po oblastima

| Dokument | Sadržaj |
| :--- | :--- |
| **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** | Sistemska arhitektura, modularna backend struktura, trokolonski interfejs, lokalni server vs Vercel serverless, SQLite šema i keširanje |
| **[docs/DATA_SOURCES_AND_QUANT.md](docs/DATA_SOURCES_AND_QUANT.md)** | Živi izvori podataka, 200D tehnički indikatori, R:R matematika ivica ulaza, meka invalidacija, AI smernice po klasi imovine i fallback lanac |
| **[docs/API_REFERENCE.md](docs/API_REFERENCE.md)** | Kompletna specifikacija svih REST API ruta (`/api/*`), parametara i primera odgovora |
| **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** | Lokalno pokretanje, konfiguracija AI ključeva (`.env`), unit testovi, produkcioni build i Vercel deploy |

---

## Ključne funkcionalnosti

### 1. Trokolonski istraživački workspace (`Tržište` & `Detalji`)
- **Leva kolona (`SidebarWatchlist` + `InstrumentPickerModal`)**: Brzo prebacivanje klasa imovine (`Kripto`, `Akcije`, `Indeksi`, `Robe`), dodavanje/uklanjanje sopstvenih instrumenata u listu praćenja, otkrivanje tržišta (`Trending`, `Najtrgovaniji`, `Najveći pokreti`) i pregled aktivnih pozicija iz Trackera.
- **Centralni prikaz (`DashboardTab` & `DetailsView`)**:
  - **Swing Screener na početnoj tabli**: Brza kvantitativna ruta (`/api/market/screener`, bez trošenja AI tokena) odmah ocenjuje sve instrumente po klasi (`UPTREND / DOWNTREND / SIDEWAYS`, `RSI(14)` uz upozorenja `Oversold oprez` / `Overbought oprez`, `ATR%`, `BUY/SELL/HOLD`, udaljenost do zone ulaza `%`, očekivani pomak do `Target 1` i `R:R`), uz filtere (`BUY / SELL`, `UPTREND`, `DOWNTREND`, `R:R ≥ 1:2.0`), sortiranje (`Najbolji R:R`, `Najbliže zoni ulaza`, `ATR%`) i dodavanje u **Tracker** jednim klikom iz reda.
  - Globalne kartice tržišta (Market Cap, 24h Volume, BTC dominacija, Fear & Greed indeks; za akcije/indekse/robe: koncentracija, breadth, leader move i momentum).
  - **Interaktivni SVG grafikon (`PriceChart`)**: Preklopnik **Svećice (OHLC) / Linija**, periodi `7D / 1M / 3M / 6M / 1Y`, slojevi `SMA(20)`, `Bollinger Bands`, volumen, precizan X+Y crosshair sa živom cenom na osi i preklopnik `Swing Nivoi` (osenčena **Zona ulaza**, **Meka invalidacija**, **Stop-Loss** i **Target 1**).
  - **Swing Trade Plan (3–14 dana)** i **Force Refresh**: Automatski proračun ulazne zone, meke invalidacije uz pokretne proseke (`SMA_20`/`SMA_50`), `Stop-Loss (1.5×ATR)`, `Target 1`, `Target 2`, `Risk/Reward` odnosa sa trenutne cene i sa ivica zone ulaza (`rr_entry_low` / `rr_entry_high`), kalkulator veličine pozicije i dugme **Osveži sveže** (zaobilaženje keša za trenutnu cenu, vesti i AI analizu).
  - **Pod-tab `Indikatori & L2`**: 200D `Trend Režim`, `SMA(50) / SMA(200)`, `RVOL`, `OBV Tok (10D)`, `52W Opseg`, `RS vs Benchmark (S&P 500 / BTC)`, `RSI(14)`, `ATR(14)`, `MACD`, `Bollinger`, kumulativni **Binance L2 Order Book (`±2%` i `±5%` USD dubina + Imbalans)**, **Binance Futures (`Funding Rate` & `Open Interest`)** i živi **Makro kontekst (`DXY` & `US 10Y Prinos`)** za indekse i robe.
  - **Pod-tab `Vesti & Polymarket`**: Agregirani RSS naslovi (Google News, Yahoo Finance Ticker RSS za akcije/indekse/robe, CoinDesk, TheBlock, CoinTelegraph) sa oznakom starosti (`pre 3h`), ponderisanim sentimentom, upozorenjem na `Earnings prozor (<72h)` i filtriranim **Polymarket** opkladama.
- **Desna kolona (`ExplorePanel` — `Istražite`)**: Kontekstualni AI kopilot koji automatski čita telemetriju trenutno otvorenog instrumenta, opcionalno uključuje praćeni Tracker portfolio i navodi klikabilne izvore vesti.

### 2. `Tracker` (Praćenje tačnosti i P&L u realnom vremenu)
- Čuva snapshot-e swing setup-a (ulazna cena, `Target 1`, `Stop-Loss`, `Bull/Bear`, `R:R`, stav i pouzdanost) u lokalnu **SQLite** bazu (`data/market_pulse.db`), uz automatsku `localStorage` sinhronizaciju kada radi u ephemeralnom Vercel serverless okruženju.
- Ruta `/api/tracker/live` paralelno povlači trenutne cene, računa usmereni prinos (`%`), ukupni **Win-Rate** i automatski dodeljuje status: `Cilj dostignut`, `U pravom smeru`, `Suprotan smer` ili `Stop-Loss probijen`.

### 3. `Izveštaji` (Financial Agent + Markdown/JSON izvoz)
- Generiše dubinske analitičke izveštaje na srpskom jeziku (sekcije `0–5`) na osnovu 200D istorije, RVOL/OBV signala, relativne snage, L2/derivata, vesti i dinamičkih smernica specifičnih za klasu instrumenta (`crypto` BTC vs altcoini, `stock`, `index`, `commodity`).
- Podržava automatsko nastavljanje predugih LLM odgovora (`finish_reason === 'length'`), proveru kompletnosti izveštaja (`isCompleteReport`) sa fallback-om na sledeći model/provajder ili kvantitativni engine, čuvanje u SQLite bazi i eksport kao `.md` ili `.json`.

---

## Tehnološki stek

| Sloj | Tehnologija |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, `react-markdown` + `remark-gfm` |
| **Backend** | Node.js v22+, Express 5, `tsx`, OpenAI SDK (multi-provider adapter) |
| **Baza podataka** | Nativni `node:sqlite` (`DatabaseSync` u WAL modu) + `localStorage` fallback sync na serverless-u |
| **Testovi** | Nativni Node test runner (`node:test` + `tsx --test server/tests/*.test.ts`) |
| **Deployment** | Jedinstveni proces na portu `3000` (dev/prod) + Vercel Serverless funkcija (`/api/index.ts`) |

---

## Brzo pokretanje (lokalno)

Zahteva **Node.js v22+** (zbog ugrađenog `node:sqlite` modula).

```bash
# 1. Instalacija zavisnosti
npm install

# 2. Konfiguracija okruženja (opciono za LLM — aplikacija radi i bez ključa uz kvantitativni engine)
cp .env.example .env

# 3. Pokretanje dev servera (Express API + Vite na portu 3000)
npm run dev
```

Aplikacija je dostupna na `http://localhost:3000`.

### Provera tipova, testovi i produkcioni build

```bash
npm run lint     # TypeScript provera (tsc --noEmit)
npm test         # Deterministički unit testovi (quant matematika, R:R, promptovi, validacija)
npm run build    # Vite produkcioni bundle -> dist/
npm start        # Produkcijsko pokretanje (NODE_ENV=production ili preko server.ts)
```

---

## Struktura projekta

```text
market-pulse-ai/
├── api/
│   └── index.ts                         # Vercel Serverless ulazna tačka (exportuje Express app)
├── docs/
│   ├── ARCHITECTURE.md                  # Arhitektura sistema, SQLite, localStorage sync i keširanje
│   ├── DATA_SOURCES_AND_QUANT.md        # Izvori podataka, indikatori, swing math i AI fallback lanac
│   ├── API_REFERENCE.md                 # Dokumentacija svih /api/* ruta
│   └── DEPLOYMENT.md                    # Lokalni setup, .env, testovi i Vercel uputstvo
├── server/
│   ├── ai/
│   │   ├── llmRouter.ts                 # Multi-provider AI adapter, timeout i continuation petlja
│   │   └── promptBuilder.ts             # Dinamičke smernice po klasi imovine, promptovi i isCompleteReport
│   ├── providers/
│   │   ├── marketDataProvider.ts        # CoinGecko, Binance Spot/Klines, Yahoo Finance, pretraga & discovery
│   │   └── newsAndSentiment.ts          # Binance L2/Futures, Polymarket, Google/Yahoo/Crypto RSS sentiment
│   ├── quant/
│   │   ├── calculator.ts                # 200D indikatori, režim trenda, R:R ivice ulaza i meka invalidacija
│   │   └── reportBuilder.ts             # Deterministički 0–5 Markdown izveštaj (kvantitativni fallback)
│   ├── services/
│   │   └── analysisOrchestrator.ts      # AIServiceProvider i FinancialAgentService orkestracija
│   ├── tests/
│   │   └── quantAndPrompts.test.ts      # Unit testovi za kvantitativnu matematiku i prompt pravila
│   ├── apiApp.ts                        # Zajednički Express Router za sve /api/* rute
│   ├── cacheManager.ts                  # SmartCache (in-memory TTL + bucketed AI ključ)
│   ├── externalApis.ts                  # Barrel re-export sloj za kompatibilnost importa
│   ├── store.ts                         # node:sqlite perzistencija + in-memory vremenski keš
│   └── types.ts                         # Zajednički backend interfejsi i formatiranje
├── src/
│   ├── components/
│   │   ├── DashboardTab.tsx             # Početna tabla sa globalnim statistikama i listom instrumenata
│   │   ├── DetailsView.tsx              # Detaljan swing prikaz, kalkulator rizika, indikatori, L2, vesti
│   │   ├── ExplorePanel.tsx             # Kontekstualni desni AI panel ("Istražite")
│   │   ├── InstrumentPickerModal.tsx    # Modal za pretragu, discovery i dodavanje instrumenata u listu
│   │   ├── PriceChart.tsx               # Interaktivni SVG grafikon (Svećice/Linija + SL/TP1 overlay)
│   │   ├── ReportsTab.tsx               # Pregled, generisanje i eksport Markdown izveštaja
│   │   ├── SidebarWatchlist.tsx         # Leva bočna lista instrumenata i praćenih pozicija
│   │   └── TrackerTab.tsx               # Praćenje uspešnosti i live P&L
│   ├── utils/
│   │   └── localPersistence.ts          # localStorage sinhronizacija za ephemeralne serverless instance
│   ├── App.tsx                          # Trokolonski layout, globalna pretraga i navigacija
│   ├── types.ts                         # Zajednički frontend TypeScript interfejsi
│   ├── index.css                        # Tailwind CSS v4 i stilovi za Markdown izveštaje
│   └── main.tsx                         # React ulazna tačka
├── .env.example                         # Šablon za AI promenljive okruženja
├── server.ts                            # Glavni Node.js/Express server (port 3000)
├── vercel.json                          # Pravila rutiranja za Vercel build i /api/* funkcije
└── package.json
```

---

## Odricanje od odgovornosti

Aplikacija **Market Pulse AI** namenjena je isključivo za istraživačke, edukativne i analitičke svrhe. Prikazani tehnički signali, AI sinteze, nivoi Stop-Loss/Target i 7D projekcije nisu finansijski ni investicioni savet.
