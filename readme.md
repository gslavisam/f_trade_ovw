# Market Pulse AI

Multi-asset kvantitativna i AI analitička platforma za **kripto, akcije/ETF-ove, indekse i robe/fjučerse** sa determinističkim swing setup engine-om (`Quant Engine v2.1`), statističkim **Forecast Engine-om v2** (`3D / 7D / 14D` sa EWMA volatilnošću, Adaptive Conformal kalibracijom i zajedničkom P10–P90 skalom), pravilima po klasama imovine (stablecoin, RWA, ETF profil, indeks proxy, fjučers ugovori), **Market Intelligence** vodičem (5 analitičkih pitanja, konflikti signala i 3 uslovna scenarija), integracijom **SEC EDGAR** (uključujući **Profil kompanije**) i **TradingView** konsenzusa, **Swing Tracker & Paper Trading** dnevnikom (šabloni strategija, `LONG`/`SHORT`, `TP1/TP2`, veličina pozicije, beleške i zatvaranje pozicija), arhivom izveštaja (`Self-Check 5/5`), ugrađenim **Vodičem za korišćenje** (uključujući tab **Dokumentacija** sa pregledom i preuzimanjem ovih `.md` fajlova) i **PWA** podrškom.

## Brzi start (lokalno)

**Preduslovi:** Node.js `v22.0.0+` (zbog ugrađenog `node:sqlite` modula) i `npm`.

```bash
npm install
cp .env.example .env
npm run dev
```

Aplikacija radi potpuno funkcionalno i **bez podešenih AI API ključeva** zahvaljujući ugrađenom determinističkom kvantitativnom enginu. Za AI narativno obogaćenje izveštaja, Swing pregled i Chat kopilot dodajte jedan ili više ključeva u `.env` (videti [.env.example](./.env.example)).

## Skripte

- `npm run dev` — lokalni razvojni server (Express API + Vite middleware, podrazumevano `http://localhost:3000`, podesivo preko `PORT`)
- `npm run lint` — TypeScript provera tipova (`tsc --noEmit`)
- `npm test` — deterministički unit testovi (`tsx --test server/tests/*.test.ts`)
- `npm run build` — produkcioni frontend build u `dist/`
- `npm start` — pokretanje produkcionog servera (`tsx server.ts` uz `NODE_ENV=production` nakon `npm run build`)

## Dokumentacija

- [Arhitektura sistema](./docs/ARCHITECTURE.md)
- [API referenca](./docs/API_REFERENCE.md)
- [Izvori podataka i kvantitativna metodologija](./docs/DATA_SOURCES_AND_QUANT.md)
- [Instalacija, konfiguracija i Deployment](./docs/DEPLOYMENT.md)

