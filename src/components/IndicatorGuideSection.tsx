import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  Layers,
  Lightbulb,
  Sparkles,
  X,
} from 'lucide-react';
import {
  buildMarketIntelligenceSynthesis,
  INDICATOR_COMBINATION_RULES,
  INDICATOR_GUIDE_CATALOG,
  type GuideLiveContext,
  type GuideTone,
  type IndicatorGuideId,
} from '../utils/indicatorGuide.ts';

function toneTextClass(tone: GuideTone): string {
  switch (tone) {
    case 'bull':
      return 'text-emerald-400';
    case 'bear':
      return 'text-red-400';
    case 'warn':
      return 'text-amber-300';
    default:
      return 'text-slate-300';
  }
}

function toneLabel(tone: GuideTone): string {
  switch (tone) {
    case 'bull':
      return 'Konstruktivno';
    case 'bear':
      return 'Negativan pritisak';
    case 'warn':
      return 'Zahteva oprez';
    default:
      return 'Neutralno';
  }
}

interface IndicatorDetailModalProps {
  indicatorId: IndicatorGuideId | null;
  context: GuideLiveContext;
  onClose: () => void;
  onSelectIndicator: (id: IndicatorGuideId) => void;
  onAskExplore: (prompt: string) => void;
}

const ORDERED_GUIDE_IDS = Object.keys(INDICATOR_GUIDE_CATALOG) as IndicatorGuideId[];

export function IndicatorDetailModal({
  indicatorId,
  context,
  onClose,
  onSelectIndicator,
  onAskExplore,
}: IndicatorDetailModalProps) {
  useEffect(() => {
    if (!indicatorId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [indicatorId, onClose]);

  if (!indicatorId) return null;
  const spec = INDICATOR_GUIDE_CATALOG[indicatorId];
  if (!spec) return null;

  const live = spec.evaluate(context);
  const currentIdx = ORDERED_GUIDE_IDS.indexOf(indicatorId);
  const prevId = currentIdx > 0 ? ORDERED_GUIDE_IDS[currentIdx - 1] : ORDERED_GUIDE_IDS[ORDERED_GUIDE_IDS.length - 1];
  const nextId = currentIdx < ORDERED_GUIDE_IDS.length - 1 ? ORDERED_GUIDE_IDS[currentIdx + 1] : ORDERED_GUIDE_IDS[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="indicator-guide-modal-title"
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-xl bg-[#11151d] border border-white/[0.12] shadow-2xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] pb-3.5">
          <div className="space-y-1 min-w-0">
            <div className="text-[11px] text-slate-400">
              <span>{spec.group}</span>
              <span aria-hidden="true"> · </span>
              <span>{context.ticker}</span>
            </div>
            <h3 id="indicator-guide-modal-title" className="text-base font-semibold text-white">
              {spec.title}
            </h3>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onSelectIndicator(prevId)}
              title="Prethodni indikator"
              className="p-2 rounded-lg bg-[#171c27] border border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onSelectIndicator(nextId)}
              title="Sledeći indikator"
              className="p-2 rounded-lg bg-[#171c27] border border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Zatvori"
              className="p-2 rounded-lg bg-[#171c27] border border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live Value & Current Meaning */}
        <div className="p-3.5 rounded-lg bg-[#0d1016] border border-white/[0.08] space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-400 font-medium">Trenutna vrednost za {context.ticker}</span>
            <span className={`font-semibold ${toneTextClass(live.tone)}`}>{toneLabel(live.tone)}</span>
          </div>
          <div className="text-sm font-bold font-mono tabular-nums text-white">{live.currentValue}</div>
          <p className="text-xs text-slate-300 leading-relaxed">{live.summary}</p>
        </div>

        {/* What it measures & Calculation */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="space-y-1.5">
            <div className="font-semibold text-slate-200">Šta indikator meri</div>
            <p className="text-slate-400 leading-relaxed">{spec.whatItMeasures}</p>
          </div>
          <div className="space-y-1.5">
            <div className="font-semibold text-slate-200">Kako se računa u Market Pulse-u</div>
            <p className="text-slate-400 leading-relaxed">{spec.howCalculated}</p>
          </div>
        </div>

        {/* Thresholds Table */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-200">Tipične zone i tumačenje</div>
          <div className="rounded-lg border border-white/[0.08] divide-y divide-white/[0.06] bg-[#0d1016]">
            {spec.thresholds.map((row) => (
              <div
                key={row.zone}
                className="px-3 py-2 grid grid-cols-1 sm:grid-cols-[190px_1fr] gap-1 sm:gap-3 text-xs"
              >
                <div className="font-mono tabular-nums font-semibold text-slate-200">{row.zone}</div>
                <div className="text-slate-400 leading-relaxed">{row.meaning}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Combination & Limitations */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-1 border-t border-white/[0.08]">
          <div className="space-y-1.5">
            <div className="font-semibold text-slate-200">Kombinovanje sa ostalima</div>
            <p className="text-slate-400 leading-relaxed">{spec.combinationTips}</p>
          </div>
          <div className="space-y-1.5">
            <div className="font-semibold text-slate-200">Ograničenja i šta ne garantuje</div>
            <ul className="space-y-1 text-slate-400 list-disc pl-4 leading-relaxed">
              {spec.limitations.map((lim) => (
                <li key={lim}>{lim}</li>
              ))}
            </ul>
          </div>
        </div>

        {/* Footer Action */}
        <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500">
            Edukativno tumačenje analitičkog sistema — nije investicioni savet.
          </span>
          <button
            type="button"
            onClick={() => {
              onAskExplore(
                `Detaljno protumači indikator ${spec.title} za ${context.assetName} (${context.ticker}). Trenutna vrednost je "${live.currentValue}" u kontekstu Trend režima ${context.trendRegime || 'RANGE'}. Kako se uklapa sa ostalim indikatorima?`
              );
              onClose();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-500/15 border border-blue-400/30 text-xs font-semibold text-blue-300 hover:bg-blue-500/25 transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Pitaj AI za {spec.title}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface IndicatorGuideSectionProps {
  context: GuideLiveContext;
  onSelectIndicator: (id: IndicatorGuideId) => void;
  onAskExplore: (prompt: string) => void;
  expandSignal?: number;
}

type GuideTab = 'five_questions' | 'scenarios' | 'handbook';

export function IndicatorGuideSection({
  context,
  onSelectIndicator,
  onAskExplore,
  expandSignal = 0,
}: IndicatorGuideSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<GuideTab>('five_questions');

  useEffect(() => {
    if (expandSignal > 0) {
      setExpanded(true);
      setActiveTab('five_questions');
    }
  }, [expandSignal]);

  const synthesis = useMemo(() => buildMarketIntelligenceSynthesis(context), [context]);

  const groupedCatalog = useMemo(() => {
    const groups: Array<{
      name: IndicatorGuideDetailGroup;
      items: Array<(typeof INDICATOR_GUIDE_CATALOG)[IndicatorGuideId]>;
    }> = [
      { name: 'Trend & Struktura', items: [] },
      { name: 'Momentum & Relativna snaga', items: [] },
      { name: 'Volumen & Volatilnost', items: [] },
      { name: 'Makro & Tokovi', items: [] },
    ];
    for (const item of Object.values(INDICATOR_GUIDE_CATALOG)) {
      const target = groups.find((g) => g.name === item.group);
      if (target) target.items.push(item);
    }
    return groups;
  }, []);

  return (
    <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 text-left text-xs font-semibold text-white hover:text-blue-300 transition-colors cursor-pointer"
        >
          <Lightbulb className="w-4 h-4 text-amber-400 shrink-0" />
          <span>Market Intelligence Vodič &amp; Tumačenje (3 nivoa)</span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        </button>

        <button
          type="button"
          onClick={() =>
            onAskExplore(
              `Protumači trenutne tehničke indikatore za ${context.assetName} (${context.ticker}) kroz 5 ključnih pitanja (Pravac, Snaga, Potvrda, Rizik, Kontekst): Trend režim ${context.trendRegime || 'N/A'}, RSI(14)=${context.indicators.RSI_14 ?? 'N/A'}, RVOL=${context.rvol ?? 'N/A'}x, OBV=${context.obvTrend || 'N/A'}, ATR=${context.indicators.ATR_pct ?? 'N/A'}%.`
            )
          }
          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-400 hover:text-blue-300 whitespace-nowrap shrink-0 transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Objasni AI za {context.ticker}</span>
        </button>
      </div>

      {!expanded && (
        <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>Klikni bilo koju karticu ispod za Nivo 2 detalje (formulu i pragove)</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="text-blue-400 hover:text-blue-300 font-medium transition-colors"
          >
            Otvori Nivo 3 sintezu (5 pitanja, 3 scenarija i pravila kombinovanja)
          </button>
        </div>
      )}

      {expanded && (
        <div className="pt-3 border-t border-white/[0.08] space-y-4">
          {/* Segmented Tab Controls */}
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0d1016] border border-white/[0.06] w-fit">
            {(
              [
                { id: 'five_questions', label: '5 pitanja (Uživo)', icon: Layers },
                { id: 'scenarios', label: '3 uslovna scenarija', icon: GitBranch },
                { id: 'handbook', label: 'Pravila & Priručnik', icon: BookOpen },
              ] as const
            ).map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#1a2232] text-white border border-white/[0.12]'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* Tab 1: 5 Questions + Key Takeaways */}
          {activeTab === 'five_questions' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-white/[0.08] bg-[#0d1016] divide-y divide-white/[0.06]">
                {synthesis.fiveQuestions.map((item) => (
                  <div
                    key={item.pillar}
                    className="p-3 grid grid-cols-1 md:grid-cols-[185px_240px_1fr] gap-2 md:gap-4 items-start text-xs"
                  >
                    <div>
                      <div className="font-semibold text-white">{item.pillar}</div>
                      <div className="text-[11px] text-slate-500">{item.question}</div>
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-slate-300 leading-relaxed">
                      {item.observation}
                    </div>
                    <div className="space-y-0.5">
                      <div className={`text-[11px] font-semibold ${toneTextClass(item.tone)}`}>
                        {item.statusLabel || toneLabel(item.tone)}
                      </div>
                      <p className="text-slate-300 leading-relaxed">{item.conclusion}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-200">
                  Ključna zapažanja i eventualni konflikti za {context.ticker}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {synthesis.takeaways.map((tk) => (
                    <div
                      key={tk.title}
                      className="p-3 rounded-lg bg-[#0d1016] border border-white/[0.08] space-y-1 text-xs"
                    >
                      <div className={`font-semibold ${toneTextClass(tk.tone)}`}>{tk.title}</div>
                      <p className="text-slate-400 leading-relaxed">{tk.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Tab 2: 3 Conditional Scenarios */}
          {activeTab === 'scenarios' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                {synthesis.scenarios.map((sc) => (
                  <div
                    key={sc.id}
                    className="p-3.5 rounded-lg bg-[#0d1016] border border-white/[0.08] flex flex-col justify-between gap-3 text-xs"
                  >
                    <div className="space-y-2.5">
                      <div className="space-y-0.5">
                        <div className={`font-semibold ${toneTextClass(sc.tone)}`}>{sc.title}</div>
                        <div className="text-[11px] text-slate-500">{sc.subtitle}</div>
                      </div>
                      <ul className="space-y-1.5 text-slate-300 list-disc pl-4 leading-relaxed">
                        {sc.conditions.map((cond) => (
                          <li key={cond} className="tabular-nums">
                            {cond}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="pt-2.5 border-t border-white/[0.06] text-[11px] text-slate-400 leading-relaxed">
                      <span className="font-semibold text-slate-200">Tumačenje: </span>
                      {sc.interpretation}
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">
                Uslovni scenariji pokazuju šta tehnički uslovi potvrđuju ako se ispune — nisu prognoza sa utvrđenom verovatnoćom niti investiciona preporuka.
              </p>
            </div>
          )}

          {/* Tab 3: Combination Rules & Clickable Handbook */}
          {activeTab === 'handbook' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-200">
                  Najvažnija pravila kombinovanja indikatora
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {INDICATOR_COMBINATION_RULES.map((rule) => (
                    <div
                      key={rule.title}
                      className="p-3 rounded-lg bg-[#0d1016] border border-white/[0.08] space-y-1.5 text-xs"
                    >
                      <div className="font-semibold text-white">{rule.title}</div>
                      <div className="text-[11px] font-mono text-slate-400">{rule.indicators}</div>
                      <p className="text-slate-300 leading-relaxed">{rule.meaning}</p>
                      <p className="text-[11px] text-amber-300/90 leading-relaxed">
                        Oprez: {rule.caution}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-white/[0.08]">
                <div className="text-xs font-semibold text-slate-200">
                  Priručnik svih indikatora (klikni za Nivo 2 formulu i pragove za {context.ticker})
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {groupedCatalog.map((grp) => (
                    <div
                      key={grp.name}
                      className="p-3 rounded-lg bg-[#0d1016] border border-white/[0.08] space-y-2"
                    >
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        {grp.name}
                      </div>
                      <div className="divide-y divide-white/[0.06]">
                        {grp.items.map((ind) => {
                          const live = ind.evaluate(context);
                          return (
                            <button
                              key={ind.id}
                              type="button"
                              onClick={() => onSelectIndicator(ind.id)}
                              className="w-full py-2 first:pt-1 last:pb-0 text-left flex items-center justify-between gap-2 hover:text-blue-300 transition-colors cursor-pointer"
                            >
                              <span className="text-xs font-medium text-slate-200 truncate">
                                {ind.title}
                              </span>
                              <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                                {live.currentValue}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type IndicatorGuideDetailGroup =
  (typeof INDICATOR_GUIDE_CATALOG)[IndicatorGuideId]['group'];
