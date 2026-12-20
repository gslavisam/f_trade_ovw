# Instalacija, konfiguracija i Deployment vodič

---

## 1. Preduslovi

- **Node.js v22.0.0+** (obavezan zbog nativnog modula `node:sqlite`)
- **npm** (ili kompatibilni paket menadžer)

Provera verzije Node.js-a:
```bash
node -v
```

---

## 2. Lokalno pokretanje

```bash
# Kloniranje i instalacija
npm install

# Kreiranje lokalnog .env fajla
cp .env.example .env

# Pokretanje dev servera (Express API + Vite SPA na http://localhost:3000)
npm run dev
```

### Dostupne npm skripte (`package.json`)

| Komanda | Svrha |
| :--- | :--- |
| `npm run dev` | Pokreće `tsx server.ts` na portu `3000` (API + Vite middleware) |
| `npm run lint` | Pokreće TypeScript proveru (`tsc --noEmit`) |
| `npm test` | Pokreće unit testove (`tsx --test server/tests/*.test.ts`) |
| `npm run build` | Kompajlira frontend produkcioni bundle u `dist/` |
| `npm start` | Pokreće produkcioni server (`tsx server.ts`; koristi se uz `NODE_ENV=production`) |

> **Napomena za `npm start` u produkciji:** Pre pokretanja `npm start`, obavezno izvršite `npm run build` i postavite `NODE_ENV=production` kako bi Express servirao optimizovani `dist/` umesto Vite dev middleware-a.

---

## 3. Promenljive okruženja (`.env`)

Aplikacija radi potpuno funkcionalno i **bez ijednog API ključa** zahvaljujući ugrađenom kvantitativnom enginu (`buildQuantitativeReport`). Za dodatni AI JSON sloj u izveštajima (sažetak pokretača vesti, komentar anomalija i sinteza signala), Swing pregled i Chat kopilot dodajte jedan ili više ključeva u `.env` (`server.ts` i `server/ai/llmRouter.ts` automatski učitavaju `.env` sa `override: true`):

```env
# Redosled provajdera (zarezom odvojeno, npr. anthropic,nvidia,openrouter,groq,gemini)
ACTIVE_AI_PROVIDER=anthropic,openrouter,groq

# Anthropic (Claude) — direktan /v1/messages endpoint
ANTHROPIC_API_KEY=
ANTHROPIC_MODEL=claude-haiku-5-5,claude-sonnet-5-5

# Besplatni i komercijalni cloud provajderi
OPENROUTER_API_KEY=
OPENROUTER_MODEL=nvidia/nemotron-3.5-super-vl:free,nvidia/nemotron-3.5-lightning:free,openrouter/free
OPENROUTER_APPEND_FREE_FALLBACK=true

NVIDIA_API_KEY=
NVIDIA_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b,nvidia/nemotron-3.5-lightning-30b-a3b,z-ai/glm-5.3-flash

GROQ_API_KEY=
GROQ_MODEL=openai/gpt-oss-120b,llama-3.3-70b-versatile

GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash

OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini

ZAI_API_KEY=
ZAI_MODEL=glm-4-flash

# Lokalni offline LLM (LM Studio)
LMSTUDIO_API_KEY=
LMSTUDIO_BASE_URL=
LMSTUDIO_MODEL=local-model

# Opciono: eksplicitni redosled svih provajdera (ima prednost nad ACTIVE_AI_PROVIDER)
# AI_PROVIDER_ORDER=anthropic,openrouter,groq,nvidia,gemini,openai,zai,lmstudio

# Opciono: timeout za LLM pozive u milisekundama (min 3000; podrazumevano 45000 lokalno / 22000 na Vercelu)
# AI_REQUEST_TIMEOUT_MS=45000

# Opciona prilagođena putanja za SQLite bazu (podrazumevano data/market_pulse.db)
# SQLITE_DB_PATH=/putanja/do/baze/market_pulse.db

# Opciono: CORS allowlist (zarezom odvojeni domeni) i limit AI zahteva po minutu po IP-u
# CORS_ALLOWED_ORIGINS=https://your-app.vercel.app
# AI_RATE_LIMIT_PER_MIN=30
```

### Kako radi izbor AI provajdera i Opcija 1 za izveštaje
1. `resolveProviderOrder()` slaže listu počevši od `AI_PROVIDER_ORDER` / `ACTIVE_AI_PROVIDER`, a zatim dodaje preostale provajdere podrazumevanim redosledom: `anthropic → openrouter → groq → nvidia → gemini → openai → zai → lmstudio`.
2. Za `anthropic` se koristi direktni Anthropic `/v1/messages` API; za `openrouter` se podrazumevano pokušavaju `nvidia/nemotron-3.5-super-vl:free` → `nvidia/nemotron-3.5-lightning:free` → `openrouter/free` (uz `reasoning: { enabled: false }` za JSON/chat pozive i `maxRetries: 0`; automatsko dodavanje `openrouter/free` može se isključiti sa `OPENROUTER_APPEND_FREE_FALLBACK=false`).
3. Za generisanje finansijskih izveštaja koristi se **Opcija 1**: kompletan izveštaj (**Financial Intelligence Report v2.1** sa `Forecast Engine v2` i `Self-Check 5/5`) deterministički sastavlja `buildQuantitativeReport`, dok LLM (ako je dostupan) vraća samo strogo validiran JSON za narativno obogaćenje (`buildReportNarrativeEnrichmentMessages` → `sanitizeNarrativeEnrichment`). Ako nijedan model nije dostupan ili vrati nevalidan JSON, izveštaj i dalje izlazi kompletan (`ai_provider: "quantitative-engine"`).

---

## 4. Deploy na Vercel

Projekat je već konfigurisan za **Vercel** putem fajlova `vercel.json` i `api/index.ts`.

1. Povežite GitHub repozitorijum sa Vercel projektom.
2. U Vercel **Project Settings → General** proverite da je **Node.js Version** podešen na **22.x**.
3. U **Project Settings → Environment Variables** dodajte željene AI ključeve (`ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY` itd., po potrebi `ACTIVE_AI_PROVIDER`, `OPENROUTER_MODEL`, `GROQ_MODEL`).
4. Kliknite **Deploy** (Vercel automatski koristi `npm run build` i `dist/`, dok `/api/(.*)` rutira na `api/index.ts`).

### Napomena za SQLite i `localStorage` na Vercelu
Na Vercel Serverless funkcijama fajl sistem je read-only osim `/tmp` direktorijuma. Kada je detektovan `process.env.VERCEL`, aplikacija automatski smešta bazu u `/tmp/market_pulse.db` (`storage.persistent = false`).
- **Izveštaji**: Browser `localStorage` je trajna kopija po pregledaču. Lista se učitava preko `GET /api/analysis/sync` bez slanja sadržaja svih izveštaja; serverless odgovor označava `persistent: false`, a UI koristi i spaja lokalnu arhivu sa eventualnim podacima instance. Ako API nije dostupan, postojeća lokalna arhiva se i dalje prikazuje. Novi izveštaji se čuvaju lokalno nakon generisanja.
- **Watchlist i Tracker (Paper Trading)**: Na Vercelu je browser `localStorage` autoritativni izvor po pregledaču (čuva i paper-trading polja: `strategy_label`, `target_price_2`, veličinu pozicije, `notes`, `position_status`, `exit_price`, `closed_at`). Rute `/api/tracker/sync`, `/api/tracker/live`, `PATCH /api/tracker/:snapshotId` i `/api/watchlist/sync` u ne-perzistentnom režimu (`X-Storage-Persistent: false`) rade sa trenutnom listom iz klijenta (atomska zamena uključujući praznu listu `[]`), a UI koristi optimističko brisanje/uređivanje i ne prepisuje lokalnu listu zastarelim podacima druge serverless instance.
- **Ograničenje**: Stanje u `/tmp` (uključujući keš dnevnih svećica `daily_price_bars`) pripada jednoj instanci i pregledaču; za deljenu trajnu bazu između više uređaja preporučuje se VPS Node.js server (`npm run build && NODE_ENV=production npm start`) ili naknadno povezivanje eksterne baze.
