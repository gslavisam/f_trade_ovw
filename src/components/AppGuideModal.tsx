import { useEffect, useState } from 'react';
import { BookOpen, X } from 'lucide-react';

type GuideTabKey = 'workflow' | 'assets' | 'discipline';

interface AppGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  onJumpToIndicatorGuide?: () => void;
}

const WORKFLOW_STEPS = [
  {
    num: '01.',
    title: 'Pregled tržišta i Kvantitativni Skener',
    subtitle: 'Brza trijaža za 30 sekundi bez trošenja AI tokena',
    points: [
      'Izaberite klasu imovine (Kripto, Akcije, Indeksi, Robe) i proverite Makro traku (US 10Y prinos, DXY dolar, VIX strah) da vidite da li je opšte okruženje RISK ON, NEUTRAL ili RISK OFF.',
      'Koristite brze filtere („U Entry zoni“, „R:R ≥ 1:2.0“, „BUY / SELL“, „Setup: CONFIRMED“) da suzite korpu na samo nekoliko kvalitetnih kandidata.',
      'Broj R:R u skeneru je indikativan: uvek prvo proverite status postavke (CONFIRMED vs CONDITIONAL) i kvalitet podataka (VERIFIED vs STALE) pre dublje analize.',
    ],
  },
  {
    num: '02.',
    title: 'Swing Pregled i 5 Analitičkih Pitanja',
    subtitle: 'Razumevanje strukture, smera, rizika i uslova promene',
    points: [
      'Na vrhu detalja proverite razdvojene oznake: Market Outlook (širi smer), Trade Action (preporuka akcije) i Setup Status (da li su uslovi već potvrđeni ili uslovni).',
      'Uporedite Strategiju A (povlačenje ka zoni podrške) i Strategiju B (potvrđen proboj), a kalkulator pozicije automatski ograničava izloženost na najviše 25% portfolija.',
      'U tabu Indikatori otvorite Market Intelligence (3 nivoa) za odgovor na 5 ključnih pitanja (Pravac, Snaga, Potvrda, Rizik, Kontekst), pregled konflikata signala i tri uslovna scenarija.',
    ],
  },
  {
    num: '03.',
    title: 'Statistički Forecast Engine v2 (3D / 7D / 14D)',
    subtitle: 'Kalibrisani raspon neizvesnosti nezavisan od trejd signala',
    points: [
      'Forecast koristi 3 transparentna centralna modela i dinamički bira između Adaptive EWMA + Conformal (v2) i Static Empirical Conformal (v1) intervala.',
      'Cilj nije pogađanje tačne buduće cene, već pouzdan 80% raspon (P10–P90): pratite status kalibracije (KALIBRISAN vs UPOZORENJE), Winkler Score i nepreklapajuću pokrivenost.',
      'Statistički P10–P90 raspon meri očekivani raspon prinosa i namerno je odvojen od Swing Target 1 i Stop-Loss nivoa.',
    ],
  },
  {
    num: '04.',
    title: 'Finansijski Izveštaj, Watchlist i Swing Tracker',
    subtitle: 'Dokumentovana analiza i praćenje ishoda u realnom vremenu',
    points: [
      'Pokrenite AI Izveštaj kada želite kompletan sažetak sa podacima, konfliktima, SEC EDGAR fundamentima i automatskom Self-Check (5/5) proverom doslednosti.',
      'Watchlist u bočnoj traci služi za vašu listu instrumenata koje posmatrate; Swing Tracker čuva konkretan ulaz, Target 1 i Stop-Loss da bi pratio uspešnost ideje.',
    ],
  },
];

const ASSET_CLASS_RULES = [
  {
    title: 'Kriptovalute (24/7 tržište)',
    meta: 'Kalendarski dani · L2 knjiga naloga · Stablecoin & RWA zaštita',
    body: 'Trguju se neprekidno 24/7, pa su svi forecast horizonti (3D, 7D, 14D) u kalendarskim danima. Stablecoin parovi ($1.00 paritet) i tokenizovani RWA / kreditni instrumenti automatski isključuju swing ciljeve i statistički forecast kako ne bi davali lažne trejd signale.',
  },
  {
    title: 'Akcije i ETF-ovi (US & globalne)',
    meta: 'Trgovački dani · SEC EDGAR · Earnings <72h zaštita',
    body: 'Pojedinačne akcije prikazuju fundamente iz SEC EDGAR izveštaja i upozoravaju kada je objava kvartalnih rezultata (Earnings) bliža od 72 sata. ETF-ovi (sektorski, indeksni, obveznički) nemaju earnings rizik i prikazuju profil fonda, ekspoziciju i napomenu o trajanju.',
  },
  {
    title: 'Berzanski indeksi (^GSPC, ^DJI, ^NDX, STOXX50E)',
    meta: 'Tržišni benchmark · Egzekucija isključivo preko proxy-ja',
    body: 'Samim indeksom se ne može direktno trgovati. Tehnički nivoi na indeksu služe kao referentni orijentir i teorijska struktura, dok se svaka eventualna pozicija sprovodi preko likvidnih ETF ili fjučers proxy instrumenata (npr. SPY, QQQ, DIA).',
  },
  {
    title: 'Robe i fjučersi (CL=F, GC=F, NG=F, poljoprivreda)',
    meta: 'Specifikacija ugovora · Minimalni rizik 1 ugovora · Roll & likvidnost',
    body: 'Fjučers ugovori imaju multiplikator i minimalnu jedinicu od 1 ugovora. Kalkulator rizika prikazuje stvarnu dolarsku izloženost i poredi rizik 1 ugovora do Stop-Loss nivoa sa vašim budžetom rizika (npr. $100), uz upozorenje kada 1 ugovor premašuje dozvoljeni limit.',
  },
];

const DISCIPLINE_FAQ = [
  {
    q: 'Zašto instrument može imati Market Outlook: BEARISH, a Setup Status: CONDITIONAL?',
    a: 'Market Outlook opisuje širi smer trenda, dok Trade Action (npr. REDUCE ili WAIT) i Setup Status (CONFIRMED vs CONDITIONAL) govore da li je trenutak povoljan za akciju. Ako je cena u downtrendu, ali neposredno iznad jake podrške, novi short je rizičan dok se ne potvrdi proboj.',
  },
  {
    q: 'Zašto se razlikuju Forecast P10–P90 raspon i Swing Target 1 / Stop-Loss?',
    a: 'Forecast v2 procenjuje statističku distribuciju cene u narednih 3, 7 ili 14 dana na osnovu istorijskih grešaka i EWMA volatilnosti. Swing Target 1 i Stop-Loss su tehnički nivoi likvidnosti, podrške/otpora i ATR-a za upravljanje konkretnom pozicijom.',
  },
  {
    q: 'Koja je razlika između Watchlist-a i Swing Tracker-a?',
    a: 'Watchlist je vaša lista praćenih instrumenata na pregledu tržišta (ono što posmatrate). Swing Tracker čuva snimak konkretne ideje u trenutku ulaska (ulazna cena, Target 1, Stop-Loss) i meri da li se tržište kreće ka cilju ili je probilo zaštitu.',
  },
  {
    q: 'Šta znače statusi podataka VERIFIED, STALE i INSUFFICIENT_DATA?',
    a: 'VERIFIED znači svežu tržišnu seriju sa punom istorijom. STALE upozorava da poslednja sveća kasni ili da je tržište zatvoreno duže nego uobičajeno, dok INSUFFICIENT_DATA znači da nema dovoljno istorije za pouzdanu 200D ili statističku evaluaciju.',
  },
];

export function AppGuideModal({
  isOpen,
  onClose,
  onJumpToIndicatorGuide,
}: AppGuideModalProps) {
  const [activeTab, setActiveTab] = useState<GuideTabKey>('workflow');

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-guide-title"
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] overflow-y-auto rounded-xl bg-[#11151d] border border-white/[0.1] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="sticky top-0 z-10 bg-[#11151d] border-b border-white/[0.08] px-5 py-4 flex items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-blue-400 shrink-0" />
              <h2 id="app-guide-title" className="text-base font-bold text-white">
                Vodič za korišćenje Market Pulse aplikacije
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              Od kvantitativnog skenera do disciplinovane procene rizika, forecast kalibracije i praćenja pozicija
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zatvori vodič"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Guide Tabs */}
        <div className="px-5 pt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#0d1016] border border-white/[0.08]">
            {(
              [
                { key: 'workflow', label: 'Tok rada (4 koraka)' },
                { key: 'assets', label: 'Klase imovine' },
                { key: 'discipline', label: 'Pravila & Česta pitanja' },
              ] as const
            ).map(({ key, label }) => {
              const active = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-blue-500/20 text-blue-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {onJumpToIndicatorGuide && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onJumpToIndicatorGuide();
              }}
              className="px-3 py-1.5 rounded-lg border border-white/[0.1] hover:bg-white/[0.05] text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 transition-colors"
            >
              Otvori Vodič indikatora (3 nivoa)
            </button>
          )}
        </div>

        {/* Modal Body */}
        <div className="p-5 space-y-6">
          {activeTab === 'workflow' && (
            <div className="divide-y divide-white/[0.07]">
              {WORKFLOW_STEPS.map((step, idx) => (
                <div key={step.num} className={idx === 0 ? 'pb-5' : 'py-5 last:pb-0'}>
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-xs font-mono font-bold text-blue-400 tabular-nums">
                      {step.num}
                    </span>
                    <h3 className="text-sm font-bold text-white">{step.title}</h3>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5 ml-7">{step.subtitle}</p>
                  <ul className="mt-2.5 ml-7 space-y-1.5 text-xs text-slate-300 leading-relaxed list-disc pl-4">
                    {step.points.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'assets' && (
            <div className="divide-y divide-white/[0.07]">
              {ASSET_CLASS_RULES.map((rule, idx) => (
                <div key={rule.title} className={idx === 0 ? 'pb-5' : 'py-5 last:pb-0'}>
                  <h3 className="text-sm font-bold text-white">{rule.title}</h3>
                  <div className="text-[11px] text-blue-300/90 mt-0.5">{rule.meta}</div>
                  <p className="text-xs text-slate-300 leading-relaxed mt-2">{rule.body}</p>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'discipline' && (
            <div className="divide-y divide-white/[0.07]">
              {DISCIPLINE_FAQ.map((item, idx) => (
                <div key={item.q} className={idx === 0 ? 'pb-5' : 'py-5 last:pb-0'}>
                  <h3 className="text-sm font-semibold text-white">{item.q}</h3>
                  <p className="text-xs text-slate-300 leading-relaxed mt-1.5">{item.a}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-white/[0.08] px-5 py-3.5 flex items-center justify-between gap-3 bg-[#0e121a]">
          <span className="text-[11px] text-slate-400">
            Prečice na tastaturi: <span className="font-mono text-slate-300">/</span> pretraga ·{' '}
            <span className="font-mono text-slate-300">A</span> AI asistent ·{' '}
            <span className="font-mono text-slate-300">Esc</span> zatvori
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors"
          >
            Razumem
          </button>
        </div>
      </div>
    </div>
  );
}
