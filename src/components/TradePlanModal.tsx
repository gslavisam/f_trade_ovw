import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Crosshair, X } from 'lucide-react';
import type { LiveTrackedItem, SwingTradeSetup, TrackedSnapshot } from '../types.ts';

export type TradeStrategyKey = 'BAZNI' | 'PULLBACK' | 'BREAKOUT' | 'CUSTOM';

export interface TradePlanPayload {
  current_price: number;
  stop_loss: number;
  target_price: number;
  target_price_2: number;
  risk_reward: number;
  stance: 'LONG' | 'SHORT';
  strategy_label: TradeStrategyKey | string;
  position_size_pct: number;
  position_size_usd: number;
  notes: string;
  position_status: 'OPEN' | 'CLOSED';
  exit_price: number;
}

interface TradePlanModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  asset: {
    id: string;
    name: string;
    ticker: string;
    asset_type: string;
    current_price: number;
  };
  tradeSetup?: SwingTradeSetup | null;
  existingSnapshot?: LiveTrackedItem | TrackedSnapshot | null;
  defaultCapitalUsd?: number;
  onClose: () => void;
  onSave: (payload: TradePlanPayload) => Promise<void>;
}

function fmtNum(v: number | undefined | null): string {
  if (v === undefined || v === null || !Number.isFinite(v) || v <= 0) return '';
  if (v < 1) return Number(v.toFixed(4)).toString();
  if (v < 100) return Number(v.toFixed(3)).toString();
  return Number(v.toFixed(2)).toString();
}

function fmtPrice(v: number): string {
  return `$${v.toLocaleString('en-US', {
    minimumFractionDigits: v > 0 && v < 1 ? 4 : 2,
    maximumFractionDigits: v > 0 && v < 1 ? 4 : 2,
  })}`;
}

export function normalizeStrategyLabel(label?: string): string {
  const up = String(label || 'BAZNI').toUpperCase();
  if (up === 'PULLBACK') return 'Pullback';
  if (up === 'BREAKOUT') return 'Breakout';
  if (up === 'CUSTOM' || up === 'PRILAGOĐENO') return 'Prilagođeno';
  if (up === 'BAZNI') return 'Bazni';
  return label || 'Bazni';
}

export function TradePlanModal({
  isOpen,
  mode,
  asset,
  tradeSetup,
  existingSnapshot,
  defaultCapitalUsd = 10000,
  onClose,
  onSave,
}: TradePlanModalProps) {
  const [strategy, setStrategy] = useState<TradeStrategyKey>('BAZNI');
  const [direction, setDirection] = useState<'LONG' | 'SHORT'>('LONG');
  const [entryStr, setEntryStr] = useState('');
  const [slStr, setSlStr] = useState('');
  const [tp1Str, setTp1Str] = useState('');
  const [tp2Str, setTp2Str] = useState('');
  const [sizePctStr, setSizePctStr] = useState('');
  const [sizeUsdStr, setSizeUsdStr] = useState('');
  const [notes, setNotes] = useState('');
  const [notesEdited, setNotesEdited] = useState(false);
  const [positionStatus, setPositionStatus] = useState<'OPEN' | 'CLOSED'>('OPEN');
  const [exitStr, setExitStr] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const livePriceRef =
    existingSnapshot && 'live_price' in existingSnapshot && existingSnapshot.live_price > 0
      ? existingSnapshot.live_price
      : asset.current_price || 0;

  function applyTemplate(key: TradeStrategyKey, forceAutoNote = false) {
    setStrategy(key);
    setFormError(null);
    const canReplaceNote = forceAutoNote || !notesEdited;

    if (key === 'CUSTOM') {
      if (canReplaceNote) {
        setNotes('');
        setNotesEdited(false);
      }
      return;
    }

    const baseDir: 'LONG' | 'SHORT' =
      tradeSetup?.direction === 'SHORT' ? 'SHORT' : 'LONG';

    if (key === 'PULLBACK' && tradeSetup?.pullback_strategy) {
      const b = tradeSetup.pullback_strategy;
      const midEntry = (b.entry_low + b.entry_high) / 2;
      setDirection(b.stop_loss > midEntry ? 'SHORT' : 'LONG');
      setEntryStr(fmtNum(midEntry));
      setSlStr(fmtNum(b.stop_loss));
      setTp1Str(fmtNum(b.target_1));
      setTp2Str(fmtNum(b.target_2));
      const pct = b.position_size_pct || 0;
      setSizePctStr(pct > 0 ? String(pct) : '');
      setSizeUsdStr(pct > 0 && defaultCapitalUsd > 0 ? String(Math.round((defaultCapitalUsd * pct) / 100)) : '');
      if (canReplaceNote) {
        const autoNote = `Pullback plan: ${b.condition}${b.invalidation ? `\nInvalidacija: ${b.invalidation}` : ''}`;
        setNotes(autoNote.slice(0, 500));
        setNotesEdited(false);
      }
      return;
    }

    if (key === 'BREAKOUT' && tradeSetup?.breakout_strategy) {
      const b = tradeSetup.breakout_strategy;
      const midEntry = (b.entry_low + b.entry_high) / 2;
      setDirection(b.stop_loss > midEntry ? 'SHORT' : 'LONG');
      setEntryStr(fmtNum(midEntry));
      setSlStr(fmtNum(b.stop_loss));
      setTp1Str(fmtNum(b.target_1));
      setTp2Str(fmtNum(b.target_2));
      const pct = b.position_size_pct || 0;
      setSizePctStr(pct > 0 ? String(pct) : '');
      setSizeUsdStr(pct > 0 && defaultCapitalUsd > 0 ? String(Math.round((defaultCapitalUsd * pct) / 100)) : '');
      if (canReplaceNote) {
        const autoNote = `Breakout plan: ${b.condition}${b.invalidation ? `\nInvalidacija: ${b.invalidation}` : ''}`;
        setNotes(autoNote.slice(0, 500));
        setNotesEdited(false);
      }
      return;
    }

    // Default: BAZNI
    const entry = asset.current_price || tradeSetup?.entry_ref || 0;
    const sl = tradeSetup?.stop_loss || (baseDir === 'SHORT' ? entry * 1.05 : entry * 0.95);
    const tp1 = tradeSetup?.target_1 || (baseDir === 'SHORT' ? entry * 0.92 : entry * 1.08);
    const tp2 = tradeSetup?.target_2 || 0;
    setDirection(baseDir);
    setEntryStr(fmtNum(entry));
    setSlStr(fmtNum(sl));
    setTp1Str(fmtNum(tp1));
    setTp2Str(fmtNum(tp2));
    setSizePctStr('');
    setSizeUsdStr('');
    if (canReplaceNote) {
      const autoNote = tradeSetup
        ? `Bazni plan (${baseDir}, ${tradeSetup.horizon})${tradeSetup.atr_pct ? ` · ATR(14) ${tradeSetup.atr_pct}%` : ''}.`
        : '';
      setNotes(autoNote.slice(0, 500));
      setNotesEdited(false);
    }
  }

  useEffect(() => {
    if (!isOpen) return;
    setFormError(null);
    setSubmitting(false);

    if (mode === 'edit' && existingSnapshot) {
      const rawStrat = String(existingSnapshot.strategy_label || 'BAZNI').toUpperCase();
      setStrategy(
        rawStrat === 'PULLBACK' || rawStrat === 'BREAKOUT' || rawStrat === 'CUSTOM'
          ? rawStrat
          : 'BAZNI'
      );
      const st = String(existingSnapshot.stance || 'LONG').toUpperCase();
      setDirection(st === 'SHORT' || st === 'BEARISH' ? 'SHORT' : 'LONG');
      setEntryStr(fmtNum(existingSnapshot.current_price));
      setSlStr(fmtNum(existingSnapshot.stop_loss || existingSnapshot.bear_case));
      setTp1Str(fmtNum(existingSnapshot.target_price || existingSnapshot.expected_price_7d));
      setTp2Str(fmtNum(existingSnapshot.target_price_2));
      setSizePctStr(
        existingSnapshot.position_size_pct && existingSnapshot.position_size_pct > 0
          ? String(existingSnapshot.position_size_pct)
          : ''
      );
      setSizeUsdStr(
        existingSnapshot.position_size_usd && existingSnapshot.position_size_usd > 0
          ? String(existingSnapshot.position_size_usd)
          : ''
      );
      setNotes(existingSnapshot.notes || '');
      setNotesEdited(Boolean(existingSnapshot.notes && existingSnapshot.notes.trim()));
      const status: 'OPEN' | 'CLOSED' =
        existingSnapshot.position_status === 'CLOSED' ? 'CLOSED' : 'OPEN';
      setPositionStatus(status);
      setExitStr(
        status === 'CLOSED' && existingSnapshot.exit_price && existingSnapshot.exit_price > 0
          ? fmtNum(existingSnapshot.exit_price)
          : fmtNum(livePriceRef)
      );
    } else {
      setNotes('');
      setNotesEdited(false);
      setPositionStatus('OPEN');
      setExitStr(fmtNum(livePriceRef));
      applyTemplate('BAZNI', true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, mode, asset.id, existingSnapshot?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const metrics = useMemo(() => {
    const entry = Number(entryStr);
    const sl = Number(slStr);
    const tp1 = Number(tp1Str);
    const tp2 = Number(tp2Str);
    const sizeUsd = Number(sizeUsdStr) > 0 ? Number(sizeUsdStr) : 0;
    const exit = Number(exitStr);

    const validEntry = Number.isFinite(entry) && entry > 0;
    const validSl = Number.isFinite(sl) && sl > 0;
    const validTp1 = Number.isFinite(tp1) && tp1 > 0;

    const riskDist = validEntry && validSl ? (direction === 'SHORT' ? sl - entry : entry - sl) : 0;
    const rewardDist =
      validEntry && validTp1 ? (direction === 'SHORT' ? entry - tp1 : tp1 - entry) : 0;

    const rr = riskDist > 0 && rewardDist > 0 ? Number((rewardDist / riskDist).toFixed(2)) : 0;
    const slPct = validEntry && validSl ? (riskDist / entry) * 100 : null;
    const tp1Pct = validEntry && validTp1 ? (rewardDist / entry) * 100 : null;
    const riskUsd = sizeUsd > 0 && slPct !== null && slPct > 0 ? (sizeUsd * slPct) / 100 : null;
    const rewardUsd = sizeUsd > 0 && tp1Pct !== null && tp1Pct > 0 ? (sizeUsd * tp1Pct) / 100 : null;

    const invertedLevels =
      validEntry && ((validSl && riskDist <= 0) || (validTp1 && rewardDist <= 0));

    let realizedPct: number | null = null;
    let realizedUsd: number | null = null;
    if (positionStatus === 'CLOSED' && validEntry && Number.isFinite(exit) && exit > 0) {
      const raw = ((exit - entry) / entry) * 100;
      realizedPct = direction === 'SHORT' ? -raw : raw;
      if (sizeUsd > 0) realizedUsd = (sizeUsd * realizedPct) / 100;
    }

    return {
      entry,
      sl,
      tp1,
      tp2: Number.isFinite(tp2) && tp2 > 0 ? tp2 : 0,
      rr,
      slPct,
      tp1Pct,
      riskUsd,
      rewardUsd,
      invertedLevels,
      realizedPct,
      realizedUsd,
    };
  }, [direction, entryStr, exitStr, positionStatus, sizeUsdStr, slStr, tp1Str, tp2Str]);

  if (!isOpen) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    const entry = Number(entryStr);
    const sl = Number(slStr);
    const tp1 = Number(tp1Str);
    const tp2 = tp2Str.trim() ? Number(tp2Str) : 0;
    const sizePct = sizePctStr.trim() ? Math.max(0, Math.min(100, Number(sizePctStr) || 0)) : 0;
    const sizeUsd = sizeUsdStr.trim() ? Math.max(0, Number(sizeUsdStr) || 0) : 0;
    const exitPrice =
      positionStatus === 'CLOSED' ? (exitStr.trim() ? Number(exitStr) : livePriceRef) : 0;

    if (!Number.isFinite(entry) || entry <= 0) {
      setFormError('Unesi važeću pozitivnu ulaznu cenu (Entry).');
      return;
    }
    if (!Number.isFinite(sl) || sl <= 0 || !Number.isFinite(tp1) || tp1 <= 0) {
      setFormError('Unesi važeće Stop-Loss i Target 1 nivoe.');
      return;
    }
    const offScale = (v: number) => v > 0 && (v < entry * 0.1 || v > entry * 10);
    if (offScale(sl) || offScale(tp1) || offScale(tp2) || offScale(exitPrice)) {
      setFormError('Neki od nivoa je van razumnog raspona u odnosu na ulaznu cenu (0.1× – 10×).');
      return;
    }
    if (metrics.invertedLevels) {
      setFormError(
        direction === 'LONG'
          ? 'Za LONG poziciju Stop-Loss mora biti ispod ulaza, a Target 1 iznad ulaza.'
          : 'Za SHORT poziciju Stop-Loss mora biti iznad ulaza, a Target 1 ispod ulaza.'
      );
      return;
    }
    if (positionStatus === 'CLOSED' && (!Number.isFinite(exitPrice) || exitPrice <= 0)) {
      setFormError('Unesi važeću izlaznu cenu (Exit) za zatvorenu poziciju.');
      return;
    }

    setSubmitting(true);
    try {
      await onSave({
        current_price: entry,
        stop_loss: sl,
        target_price: tp1,
        target_price_2: tp2 > 0 ? tp2 : 0,
        risk_reward: metrics.rr,
        stance: direction,
        strategy_label: strategy,
        position_size_pct: sizePct,
        position_size_usd: sizeUsd,
        notes: notes.trim().slice(0, 500),
        position_status: positionStatus,
        exit_price: positionStatus === 'CLOSED' ? exitPrice : 0,
      });
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Greška pri čuvanju pozicije.');
    } finally {
      setSubmitting(false);
    }
  }

  const hasPullback = Boolean(tradeSetup?.pullback_strategy);
  const hasBreakout = Boolean(tradeSetup?.breakout_strategy);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#131720] border border-white/[0.1] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Crosshair className="w-4 h-4 text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white truncate">
                {mode === 'edit' ? 'Uredi Paper Trade' : 'Zaprati Paper Trade'} — {asset.ticker.toUpperCase()}
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                {asset.name}
                {livePriceRef > 0 ? ` · Trenutna cena ${fmtPrice(livePriceRef)}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
            aria-label="Zatvori"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Strategy Templates (Create mode) */}
          {mode === 'create' && (
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                Šablon strategije
              </label>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { key: 'BAZNI', label: 'Bazni plan', available: true },
                    { key: 'PULLBACK', label: 'Pullback', available: hasPullback },
                    { key: 'BREAKOUT', label: 'Breakout', available: hasBreakout },
                    { key: 'CUSTOM', label: 'Prilagođeno', available: true },
                  ] as const
                )
                  .filter((t) => t.available)
                  .map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => applyTemplate(t.key)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        strategy === t.key
                          ? 'bg-blue-500/20 border-blue-400/40 text-blue-300'
                          : 'bg-[#0d1016] border-white/[0.08] text-slate-400 hover:text-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
              </div>
            </div>
          )}

          {/* Direction & Status */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-400">Smer</label>
              <div className="inline-flex rounded-lg bg-[#0d1016] border border-white/[0.08] p-0.5">
                <button
                  type="button"
                  onClick={() => setDirection('LONG')}
                  className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                    direction === 'LONG'
                      ? 'bg-green-500/20 text-green-300'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  LONG
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('SHORT')}
                  className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                    direction === 'SHORT'
                      ? 'bg-red-500/20 text-red-300'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  SHORT
                </button>
              </div>
            </div>

            {mode === 'edit' && (
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-400">Status pozicije</label>
                <div className="inline-flex rounded-lg bg-[#0d1016] border border-white/[0.08] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPositionStatus('OPEN')}
                    className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                      positionStatus === 'OPEN'
                        ? 'bg-blue-500/20 text-blue-300'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Otvorena
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPositionStatus('CLOSED');
                      if (!exitStr && livePriceRef > 0) setExitStr(fmtNum(livePriceRef));
                    }}
                    className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                      positionStatus === 'CLOSED'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Zatvorena
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Price Levels Grid */}
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-300">Ulazna cena (Entry $)</span>
              <input
                type="number"
                step="any"
                required
                value={entryStr}
                onChange={(e) => {
                  setEntryStr(e.target.value);
                  if (mode === 'create' && strategy !== 'CUSTOM') setStrategy('CUSTOM');
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1016] border border-white/[0.12] text-xs font-mono text-white focus:outline-none focus:border-blue-400"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-red-400">Stop-Loss (SL $)</span>
              <input
                type="number"
                step="any"
                required
                value={slStr}
                onChange={(e) => {
                  setSlStr(e.target.value);
                  if (mode === 'create' && strategy !== 'CUSTOM') setStrategy('CUSTOM');
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1016] border border-red-400/25 text-xs font-mono text-white focus:outline-none focus:border-red-400"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-emerald-400">Target 1 (TP1 $)</span>
              <input
                type="number"
                step="any"
                required
                value={tp1Str}
                onChange={(e) => {
                  setTp1Str(e.target.value);
                  if (mode === 'create' && strategy !== 'CUSTOM') setStrategy('CUSTOM');
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1016] border border-emerald-400/25 text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-400">Target 2 (opciono $)</span>
              <input
                type="number"
                step="any"
                placeholder="Opciono"
                value={tp2Str}
                onChange={(e) => setTp2Str(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1016] border border-white/[0.12] text-xs font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-400"
              />
            </label>
          </div>

          {/* Close Exit Price (when CLOSED) */}
          {mode === 'edit' && positionStatus === 'CLOSED' && (
            <div className="p-3 rounded-xl bg-amber-400/5 border border-amber-400/20 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-amber-300">
                  Izlazna cena zatvaranja (Exit $)
                </label>
                {livePriceRef > 0 && (
                  <button
                    type="button"
                    onClick={() => setExitStr(fmtNum(livePriceRef))}
                    className="text-[11px] font-medium text-blue-400 hover:text-blue-300 transition-colors"
                  >
                    Koristi live cenu ({fmtPrice(livePriceRef)})
                  </button>
                )}
              </div>
              <input
                type="number"
                step="any"
                required
                value={exitStr}
                onChange={(e) => setExitStr(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1016] border border-amber-400/30 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
              />
              {metrics.realizedPct !== null && (
                <div className="text-[11px] font-mono tabular-nums text-slate-300">
                  Ostvareni P&amp;L:{' '}
                  <strong className={metrics.realizedPct >= 0 ? 'text-green-400' : 'text-red-400'}>
                    {metrics.realizedPct >= 0 ? '+' : ''}
                    {metrics.realizedPct.toFixed(2)}%
                    {metrics.realizedUsd !== null &&
                      ` (${metrics.realizedUsd >= 0 ? '+' : ''}$${metrics.realizedUsd.toFixed(2)})`}
                  </strong>
                </div>
              )}
            </div>
          )}

          {/* Paper Sizing */}
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-400">Alokacija (opciono %)</span>
              <input
                type="number"
                step="any"
                min={0}
                max={100}
                placeholder="npr. 10"
                value={sizePctStr}
                onChange={(e) => setSizePctStr(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1016] border border-white/[0.12] text-xs font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-400"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-400">Paper iznos (opciono $)</span>
              <input
                type="number"
                step="any"
                min={0}
                placeholder="npr. 1000"
                value={sizeUsdStr}
                onChange={(e) => setSizeUsdStr(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1016] border border-white/[0.12] text-xs font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-400"
              />
            </label>
          </div>

          {/* Live R:R Preview */}
          <div className="px-3 py-2 rounded-lg bg-[#0d1016] border border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
            <span className="text-slate-300">
              R:R:{' '}
              <strong className={metrics.rr >= 1.5 ? 'text-green-400' : metrics.rr > 0 ? 'text-white' : 'text-slate-500'}>
                {metrics.rr > 0 ? `1:${metrics.rr}` : '—'}
              </strong>
            </span>
            {metrics.slPct !== null && (
              <span className="text-red-400">
                SL {metrics.slPct > 0 ? `-${metrics.slPct.toFixed(1)}%` : `${metrics.slPct.toFixed(1)}%`}
                {metrics.riskUsd !== null ? ` (-$${Math.round(metrics.riskUsd)})` : ''}
              </span>
            )}
            {metrics.tp1Pct !== null && (
              <span className="text-emerald-400">
                TP1 {metrics.tp1Pct > 0 ? `+${metrics.tp1Pct.toFixed(1)}%` : `${metrics.tp1Pct.toFixed(1)}%`}
                {metrics.rewardUsd !== null ? ` (+$${Math.round(metrics.rewardUsd)})` : ''}
              </span>
            )}
          </div>

          {/* Notes */}
          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-400">Beleška / teza (opciono)</span>
              <span className="font-mono text-slate-500">{notes.length}/500</span>
            </div>
            <textarea
              rows={2}
              maxLength={500}
              placeholder="Zašto ulaziš, uslov invalidacije ili podsetnik..."
              value={notes}
              onChange={(e) => {
                const val = e.target.value;
                setNotes(val);
                setNotesEdited(val.trim().length > 0);
              }}
              className="w-full px-3 py-2 rounded-lg bg-[#0d1016] border border-white/[0.12] text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-400 resize-none"
            />
          </label>

          {formError && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-xs font-medium text-slate-300 transition-colors"
            >
              Otkaži
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {submitting
                  ? 'Čuvanje...'
                  : mode === 'edit'
                    ? 'Sačuvaj izmene'
                    : 'Sačuvaj u Tracker'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
