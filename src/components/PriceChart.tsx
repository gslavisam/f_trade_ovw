import { useEffect, useMemo, useRef, useState } from 'react';
import type { PricePoint, SwingTradeSetup } from '../types.ts';

interface PriceChartProps {
  points: PricePoint[];
  days: 7 | 30 | 90 | 180 | 365;
  onChangeDays: (d: 7 | 30 | 90 | 180 | 365) => void;
  tradeSetup?: SwingTradeSetup | null;
  loading?: boolean;
}

function formatPriceShort(v: number): string {
  if (!Number.isFinite(v)) return '$0.00';
  if (Math.abs(v) >= 1000) {
    return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (Math.abs(v) >= 1) {
    return `$${v.toFixed(2)}`;
  }
  return `$${v.toFixed(4)}`;
}

function formatAxisPrice(v: number): string {
  if (!Number.isFinite(v)) return '0';
  if (Math.abs(v) >= 1000) return Math.round(v).toLocaleString('en-US');
  if (Math.abs(v) >= 1) return v.toFixed(2);
  return v.toFixed(4);
}

function formatVol(v: number): string {
  if (!v || v <= 0) return 'N/A';
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(Math.round(v));
}

export function PriceChart({ points, days, onChangeDays, tradeSetup, loading }: PriceChartProps) {
  const [chartMode, setChartMode] = useState<'line' | 'candles'>('candles');
  const [showSma, setShowSma] = useState(true);
  const [showBb, setShowBb] = useState(false);
  const [showVol, setShowVol] = useState(true);
  const [showLevels, setShowLevels] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverY, setHoverY] = useState<number | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(720);

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next >= 300) setContainerWidth(next);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => updateWidth());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const hasOhlc = useMemo(
    () =>
      points.some(
        (p) =>
          typeof p.open === 'number' &&
          typeof p.high === 'number' &&
          typeof p.low === 'number' &&
          p.high !== p.low
      ),
    [points]
  );

  const effectiveMode = chartMode === 'candles' && hasOhlc ? 'candles' : 'line';

  const computed = useMemo(() => {
    const n = points.length;
    if (n < 2) return null;

    const prices = points.map((p) => p.price);
    const highs = points.map((p) => p.high ?? p.price);
    const lows = points.map((p) => p.low ?? p.price);
    const volumes = points.map((p) => p.volume || 0);
    const hasVolume = volumes.some((v) => v > 0);

    const win = Math.min(20, Math.max(5, Math.floor(n / 2)));
    const sma: Array<number | null> = [];
    const bbUp: Array<number | null> = [];
    const bbLow: Array<number | null> = [];

    for (let i = 0; i < n; i++) {
      if (i < win - 1) {
        sma.push(null);
        bbUp.push(null);
        bbLow.push(null);
      } else {
        const slice = prices.slice(i - win + 1, i + 1);
        const mean = slice.reduce((a, b) => a + b, 0) / win;
        const std = Math.sqrt(slice.reduce((a, v) => a + (v - mean) ** 2, 0) / win);
        sma.push(mean);
        bbUp.push(mean + 2 * std);
        bbLow.push(mean - 2 * std);
      }
    }

    const baseMin = Math.min(...lows);
    const baseMax = Math.max(...highs);
    const allBounds = [...highs, ...lows];
    if (showBb) {
      for (const v of bbUp) if (v !== null) allBounds.push(v);
      for (const v of bbLow) if (v !== null) allBounds.push(v);
    }
    if (showLevels && tradeSetup) {
      const candidates = [
        tradeSetup.stop_loss,
        tradeSetup.target_1,
        tradeSetup.entry_low,
        tradeSetup.entry_high,
        tradeSetup.soft_invalidation,
      ].filter(
        (v): v is number =>
          typeof v === 'number' &&
          Number.isFinite(v) &&
          v > 0 &&
          v >= baseMin * 0.55 &&
          v <= baseMax * 1.65
      );
      allBounds.push(...candidates);
    }

    const minP = Math.min(...allBounds);
    const maxP = Math.max(...allBounds);
    const span = maxP - minP || Math.max(1, maxP * 0.02);
    const padMin = minP - span * 0.08;
    const padMax = maxP + span * 0.08;
    const padSpan = padMax - padMin || 1;

    const maxVol = Math.max(...volumes, 1);
    const firstP = prices[0];
    const lastP = prices[n - 1];
    const periodDeltaPct = firstP > 0 ? ((lastP - firstP) / firstP) * 100 : 0;

    return {
      prices,
      highs,
      lows,
      volumes,
      hasVolume,
      sma,
      bbUp,
      bbLow,
      padMin,
      padMax,
      padSpan,
      maxVol,
      periodDeltaPct,
      minP: baseMin,
      maxP: baseMax,
    };
  }, [points, showBb, showLevels, tradeSetup]);

  const W = Math.max(400, containerWidth);
  const H = 260;
  const padL = 8;
  const padR = 76;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const isUp = (computed?.periodDeltaPct ?? 0) >= 0;
  const strokeColor = isUp ? '#22c55e' : '#ef4444';
  const fillId = isUp ? 'chartGradUp' : 'chartGradDown';

  const activePointIdx =
    hoverIdx !== null && points[hoverIdx] ? hoverIdx : points.length > 0 ? points.length - 1 : null;
  const activePoint = activePointIdx !== null ? points[activePointIdx] : null;

  function toX(i: number, len: number): number {
    if (len <= 1) return padL;
    return padL + (i / (len - 1)) * plotW;
  }

  function toY(price: number, padMin: number, padSpan: number): number {
    return padT + plotH - ((price - padMin) / padSpan) * plotH;
  }

  function fromY(yPx: number, padMin: number, padSpan: number): number {
    const ratio = (padT + plotH - yPx) / plotH;
    return padMin + ratio * padSpan;
  }

  function buildPolyline(vals: Array<number | null>, padMin: number, padSpan: number): string {
    const segs: string[] = [];
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (v === null) continue;
      const x = toX(i, vals.length).toFixed(1);
      const y = toY(v, padMin, padSpan).toFixed(1);
      segs.push(`${segs.length === 0 ? 'M' : 'L'}${x},${y}`);
    }
    return segs.join(' ');
  }

  function handlePointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!points.length) return;
    const svg = svgRef.current ?? e.currentTarget;
    let svgX = 0;
    let svgY = 0;
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const mapped = pt.matrixTransform(ctm.inverse());
      svgX = mapped.x;
      svgY = mapped.y;
    } else {
      const rect = svg.getBoundingClientRect();
      svgX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W;
      svgY = ((e.clientY - rect.top) / Math.max(1, rect.height)) * H;
    }

    const clampedX = Math.max(padL, Math.min(padL + plotW, svgX));
    const ratioX = (clampedX - padL) / Math.max(1, plotW);
    const idx = Math.round(ratioX * (points.length - 1));
    setHoverIdx(Math.max(0, Math.min(points.length - 1, idx)));

    if (svgY >= padT && svgY <= padT + plotH) {
      setHoverY(svgY);
    } else {
      setHoverY(null);
    }
  }

  const candleW =
    points.length > 1 ? Math.max(1.8, Math.min(12, (plotW / points.length) * 0.68)) : 6;

  // Precompute overlay coordinates for collision-free badges
  const overlayCoords = useMemo(() => {
    if (!computed || !showLevels || !tradeSetup) return null;
    const yTp1 = toY(tradeSetup.target_1, computed.padMin, computed.padSpan);
    const ySl = toY(tradeSetup.stop_loss, computed.padMin, computed.padSpan);
    const yEntryLow = toY(tradeSetup.entry_low, computed.padMin, computed.padSpan);
    const yEntryHigh = toY(tradeSetup.entry_high, computed.padMin, computed.padSpan);
    const yInval =
      typeof tradeSetup.soft_invalidation === 'number' && tradeSetup.soft_invalidation > 0
        ? toY(tradeSetup.soft_invalidation, computed.padMin, computed.padSpan)
        : null;
    return { yTp1, ySl, yEntryLow, yEntryHigh, yInval };
  }, [computed, showLevels, tradeSetup, plotH]);

  const cursorPrice =
    computed && hoverY !== null ? fromY(hoverY, computed.padMin, computed.padSpan) : null;

  return (
    <div className="rounded-xl bg-[#131720] border border-white/[0.08] p-4 space-y-3">
      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 bg-[#0d1016] p-1 rounded-lg border border-white/[0.06]">
            {([
              { d: 7, label: '7D' },
              { d: 30, label: '1M' },
              { d: 90, label: '3M' },
              { d: 180, label: '6M' },
              { d: 365, label: '1Y' },
            ] as const).map(({ d, label }) => {
              const active = days === d;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => onChangeDays(d)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                    active ? 'bg-blue-500/20 text-blue-300' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {hasOhlc && (
            <div className="flex items-center gap-1 bg-[#0d1016] p-1 rounded-lg border border-white/[0.06]">
              <button
                type="button"
                onClick={() => setChartMode('candles')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                  effectiveMode === 'candles'
                    ? 'bg-white/[0.1] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Svećice
              </button>
              <button
                type="button"
                onClick={() => setChartMode('line')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                  effectiveMode === 'line'
                    ? 'bg-white/[0.1] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Linija
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setShowSma((v) => !v)}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
              showSma
                ? 'border-amber-400/40 bg-amber-400/10 text-amber-300'
                : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
            }`}
          >
            SMA(20)
          </button>
          <button
            type="button"
            onClick={() => setShowBb((v) => !v)}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
              showBb
                ? 'border-sky-400/40 bg-sky-400/10 text-sky-300'
                : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
            }`}
          >
            Bollinger
          </button>
          {tradeSetup && (
            <button
              type="button"
              onClick={() => setShowLevels((v) => !v)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
                showLevels
                  ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'
                  : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
              }`}
            >
              Swing Nivoi
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowVol((v) => !v)}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
              showVol
                ? 'border-slate-400/40 bg-white/[0.06] text-slate-200'
                : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
            }`}
          >
            Volumen
          </button>
        </div>
      </div>

      {/* Hover Readout Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs min-h-[20px]">
        {activePoint && computed ? (
          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            <span className="text-slate-400">{activePoint.date}</span>
            {effectiveMode === 'candles' && typeof activePoint.open === 'number' ? (
              <span className="font-mono text-[11px] text-slate-300">
                O <strong className="text-white">{formatPriceShort(activePoint.open)}</strong> · H{' '}
                <strong className="text-white">{formatPriceShort(activePoint.high ?? activePoint.price)}</strong> · L{' '}
                <strong className="text-white">{formatPriceShort(activePoint.low ?? activePoint.price)}</strong> · C{' '}
                <strong className="text-white">{formatPriceShort(activePoint.price)}</strong>
              </span>
            ) : (
              <span className="font-mono font-semibold text-white">
                {formatPriceShort(activePoint.price)}
              </span>
            )}
            {computed.hasVolume && activePoint.volume ? (
              <span className="text-slate-400">
                Vol <span className="text-slate-200 font-mono">{formatVol(activePoint.volume)}</span>
              </span>
            ) : null}
          </div>
        ) : (
          <span className="text-slate-500">Istorijsko kretanje cene</span>
        )}

        {computed && (
          <div className="flex items-center gap-3 text-xs tabular-nums">
            <span className="text-slate-500">
              Opseg {formatPriceShort(computed.minP)} – {formatPriceShort(computed.maxP)}
            </span>
            <span className={`font-semibold ${isUp ? 'text-green-400' : 'text-red-400'}`}>
              {isUp ? '+' : ''}
              {computed.periodDeltaPct.toFixed(2)}% (
              {days === 7 ? '7D' : days === 30 ? '1M' : days === 90 ? '3M' : days === 180 ? '6M' : '1Y'})
            </span>
          </div>
        )}
      </div>

      {/* SVG Canvas */}
      <div ref={wrapperRef} className="relative w-full select-none">
        {loading ? (
          <div className="h-[260px] rounded-lg bg-white/[0.02] flex items-center justify-center">
            <div className="w-6 h-6 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : !computed ? (
          <div className="h-[260px] rounded-lg bg-white/[0.02] flex items-center justify-center text-xs text-slate-500">
            Istorijski podaci grafikona nisu dostupni za ovaj period.
          </div>
        ) : (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-[260px] overflow-visible touch-none cursor-crosshair"
            onPointerLeave={() => {
              setHoverIdx(null);
              setHoverY(null);
            }}
            onPointerMove={handlePointerMove}
          >
            <defs>
              <linearGradient id="chartGradUp" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#22c55e" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#22c55e" stopOpacity="0.0" />
              </linearGradient>
              <linearGradient id="chartGradDown" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ef4444" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#ef4444" stopOpacity="0.0" />
              </linearGradient>
            </defs>

            {/* Horizontal Grid Lines + Right Y-Axis */}
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const y = padT + plotH * t;
              const val = computed.padMax - computed.padSpan * t;
              return (
                <g key={t}>
                  <line
                    x1={padL}
                    x2={padL + plotW}
                    y1={y}
                    y2={y}
                    stroke="rgba(255,255,255,0.06)"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={padL + plotW + 6}
                    y={y + 3}
                    fill="#64748b"
                    fontSize="10"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {formatAxisPrice(val)}
                  </text>
                </g>
              );
            })}

            {/* Shaded Entry Zone (entry_low .. entry_high) */}
            {overlayCoords && tradeSetup && (() => {
              const topY = Math.max(padT, Math.min(overlayCoords.yEntryLow, overlayCoords.yEntryHigh));
              const botY = Math.min(padT + plotH, Math.max(overlayCoords.yEntryLow, overlayCoords.yEntryHigh));
              const zoneH = Math.max(2, botY - topY);
              if (botY < padT || topY > padT + plotH) return null;
              return (
                <g>
                  <rect
                    x={padL}
                    y={topY}
                    width={plotW}
                    height={zoneH}
                    fill="rgba(59, 130, 246, 0.12)"
                  />
                  <line
                    x1={padL}
                    x2={padL + plotW}
                    y1={topY}
                    y2={topY}
                    stroke="#60a5fa"
                    strokeWidth="0.9"
                    strokeDasharray="2 3"
                    opacity="0.5"
                  />
                  <line
                    x1={padL}
                    x2={padL + plotW}
                    y1={botY}
                    y2={botY}
                    stroke="#60a5fa"
                    strokeWidth="0.9"
                    strokeDasharray="2 3"
                    opacity="0.5"
                  />
                  <rect
                    x={padL + 4}
                    y={Math.max(padT + 2, topY + 2)}
                    width="138"
                    height="13"
                    rx="3"
                    fill="rgba(15, 23, 42, 0.78)"
                    stroke="rgba(96, 165, 250, 0.35)"
                    strokeWidth="0.7"
                  />
                  <text
                    x={padL + 8}
                    y={Math.max(padT + 2, topY + 2) + 9.5}
                    fill="#93c5fd"
                    fontSize="8.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    ULAZ {formatAxisPrice(tradeSetup.entry_low)}–{formatAxisPrice(tradeSetup.entry_high)}
                  </text>
                </g>
              );
            })()}

            {/* Swing Trade Levels (Target 1, Stop-Loss & Soft Invalidation) */}
            {overlayCoords && tradeSetup && (
              <g>
                {[
                  { label: 'TP1', val: tradeSetup.target_1, color: '#22c55e', y: overlayCoords.yTp1, dash: '5 4' },
                  { label: 'SL', val: tradeSetup.stop_loss, color: '#ef4444', y: overlayCoords.ySl, dash: '5 4' },
                ].map((lvl) => {
                  if (lvl.y < padT - 4 || lvl.y > padT + plotH + 4) return null;
                  return (
                    <g key={lvl.label}>
                      <line
                        x1={padL}
                        x2={padL + plotW}
                        y1={lvl.y}
                        y2={lvl.y}
                        stroke={lvl.color}
                        strokeWidth="1.1"
                        strokeDasharray={lvl.dash}
                        opacity="0.8"
                      />
                      <rect
                        x={padL + plotW + 3}
                        y={lvl.y - 7}
                        width="70"
                        height="14"
                        rx="3"
                        fill={lvl.color}
                        opacity="0.22"
                      />
                      <text
                        x={padL + plotW + 6}
                        y={lvl.y + 3}
                        fill={lvl.color}
                        fontSize="9"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {lvl.label} {formatAxisPrice(lvl.val)}
                      </text>
                    </g>
                  );
                })}

                {overlayCoords.yInval !== null &&
                  tradeSetup.soft_invalidation &&
                  overlayCoords.yInval >= padT - 4 &&
                  overlayCoords.yInval <= padT + plotH + 4 && (() => {
                    const yI = overlayCoords.yInval;
                    const collidesRight =
                      Math.abs(yI - overlayCoords.yTp1) < 16 ||
                      Math.abs(yI - overlayCoords.ySl) < 16;
                    return (
                      <g>
                        <line
                          x1={padL}
                          x2={padL + plotW}
                          y1={yI}
                          y2={yI}
                          stroke="#f97316"
                          strokeWidth="1.15"
                          strokeDasharray="4 4"
                          opacity="0.85"
                        />
                        {collidesRight ? (
                          <>
                            <rect
                              x={padL + 4}
                              y={yI - 15}
                              width="92"
                              height="13"
                              rx="3"
                              fill="rgba(15, 23, 42, 0.82)"
                              stroke="rgba(249, 115, 22, 0.45)"
                              strokeWidth="0.7"
                            />
                            <text
                              x={padL + 8}
                              y={yI - 5.5}
                              fill="#fb923c"
                              fontSize="8.5"
                              fontWeight="700"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              INVAL {formatAxisPrice(tradeSetup.soft_invalidation)}
                            </text>
                          </>
                        ) : (
                          <>
                            <rect
                              x={padL + plotW + 3}
                              y={yI - 7}
                              width="70"
                              height="14"
                              rx="3"
                              fill="#f97316"
                              opacity="0.2"
                            />
                            <text
                              x={padL + plotW + 6}
                              y={yI + 3}
                              fill="#fb923c"
                              fontSize="9"
                              fontWeight="700"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              INVAL {formatAxisPrice(tradeSetup.soft_invalidation)}
                            </text>
                          </>
                        )}
                      </g>
                    );
                  })()}
              </g>
            )}

            {/* Volume Histogram */}
            {showVol && computed.hasVolume && (
              <g opacity="0.3">
                {computed.volumes.map((v, i) => {
                  if (v <= 0) return null;
                  const barH = (v / computed.maxVol) * (plotH * 0.25);
                  const barW = Math.max(1.2, (plotW / points.length) * 0.72);
                  const cx = toX(i, points.length);
                  const openP = points[i].open ?? (i > 0 ? computed.prices[i - 1] : computed.prices[i]);
                  const isBarUp = computed.prices[i] >= openP;
                  return (
                    <rect
                      key={i}
                      x={cx - barW / 2}
                      y={padT + plotH - barH}
                      width={barW}
                      height={barH}
                      rx="1"
                      fill={isBarUp ? '#22c55e' : '#ef4444'}
                    />
                  );
                })}
              </g>
            )}

            {/* Bollinger Bands */}
            {showBb && (
              <>
                <path
                  d={buildPolyline(computed.bbUp, computed.padMin, computed.padSpan)}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="1.2"
                  strokeDasharray="4 3"
                  opacity="0.7"
                />
                <path
                  d={buildPolyline(computed.bbLow, computed.padMin, computed.padSpan)}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="1.2"
                  strokeDasharray="4 3"
                  opacity="0.7"
                />
              </>
            )}

            {/* SMA20 */}
            {showSma && (
              <path
                d={buildPolyline(computed.sma, computed.padMin, computed.padSpan)}
                fill="none"
                stroke="#f59e0b"
                strokeWidth="1.4"
                opacity="0.85"
              />
            )}

            {/* Hovered Candle Column Highlight */}
            {hoverIdx !== null && activePointIdx !== null && (
              <rect
                x={toX(activePointIdx, points.length) - (candleW + 4) / 2}
                y={padT}
                width={candleW + 4}
                height={plotH}
                fill="rgba(255,255,255,0.035)"
              />
            )}

            {/* Candles OR Area+Line */}
            {effectiveMode === 'candles' ? (
              <g>
                {points.map((pt, i) => {
                  const o = pt.open ?? pt.price;
                  const h = pt.high ?? Math.max(o, pt.price);
                  const l = pt.low ?? Math.min(o, pt.price);
                  const c = pt.price;
                  const up = c >= o;
                  const col = up ? '#22c55e' : '#ef4444';
                  const cx = toX(i, points.length);
                  const yHigh = toY(h, computed.padMin, computed.padSpan);
                  const yLow = toY(l, computed.padMin, computed.padSpan);
                  const yOpen = toY(o, computed.padMin, computed.padSpan);
                  const yClose = toY(c, computed.padMin, computed.padSpan);
                  const bodyTop = Math.min(yOpen, yClose);
                  const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
                  const isHovered = hoverIdx === i;
                  return (
                    <g key={i} opacity={hoverIdx !== null && !isHovered ? 0.86 : 1}>
                      <line
                        x1={cx}
                        x2={cx}
                        y1={yHigh}
                        y2={yLow}
                        stroke={col}
                        strokeWidth={isHovered ? '1.6' : '1.2'}
                      />
                      <rect
                        x={cx - candleW / 2}
                        y={bodyTop}
                        width={candleW}
                        height={bodyH}
                        rx="0.8"
                        fill={col}
                      />
                    </g>
                  );
                })}
              </g>
            ) : (
              <>
                <path
                  d={`${buildPolyline(computed.prices, computed.padMin, computed.padSpan)} L${toX(
                    points.length - 1,
                    points.length
                  ).toFixed(1)},${(padT + plotH).toFixed(1)} L${toX(0, points.length).toFixed(1)},${(
                    padT + plotH
                  ).toFixed(1)} Z`}
                  fill={`url(#${fillId})`}
                />
                <path
                  d={buildPolyline(computed.prices, computed.padMin, computed.padSpan)}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="2.1"
                  strokeLinejoin="round"
                />
              </>
            )}

            {/* X-Axis Labels */}
            {[0, Math.floor((points.length - 1) / 2), points.length - 1].map((idx) => (
              <text
                key={idx}
                x={toX(idx, points.length)}
                y={H - 5}
                textAnchor={idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'}
                fill="#64748b"
                fontSize="10"
              >
                {points[idx]?.date || ''}
              </text>
            ))}

            {/* Pixel-Exact Hover Crosshair (X + Y + Y-Axis Price Badge) */}
            {hoverIdx !== null && activePointIdx !== null && activePoint && (
              <g>
                <line
                  x1={toX(activePointIdx, points.length)}
                  x2={toX(activePointIdx, points.length)}
                  y1={padT}
                  y2={padT + plotH}
                  stroke="rgba(148,163,184,0.45)"
                  strokeDasharray="3 3"
                />
                {hoverY !== null && cursorPrice !== null && (
                  <g>
                    <line
                      x1={padL}
                      x2={padL + plotW}
                      y1={hoverY}
                      y2={hoverY}
                      stroke="rgba(148,163,184,0.4)"
                      strokeDasharray="3 3"
                    />
                    <rect
                      x={padL + plotW + 3}
                      y={hoverY - 8}
                      width="70"
                      height="16"
                      rx="3"
                      fill="#1e293b"
                      stroke="#475569"
                      strokeWidth="0.8"
                    />
                    <text
                      x={padL + plotW + 6}
                      y={hoverY + 3.5}
                      fill="#f8fafc"
                      fontSize="9.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {formatAxisPrice(cursorPrice)}
                    </text>
                  </g>
                )}
                <circle
                  cx={toX(activePointIdx, points.length)}
                  cy={toY(activePoint.price, computed.padMin, computed.padSpan)}
                  r={effectiveMode === 'line' ? '4.5' : '3.2'}
                  fill={effectiveMode === 'line' ? strokeColor : '#f8fafc'}
                  stroke="#0d1016"
                  strokeWidth="1.8"
                />
              </g>
            )}
          </svg>
        )}
      </div>
    </div>
  );
}
