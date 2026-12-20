import React from 'react';
import type { DensityTimelinePoint, PredictionTimelinePoint, VehicleCounts } from '../shared/types.ts';

export function DensityTrendChart({ data }: { data: DensityTimelinePoint[] }) {
  if (data.length === 0) {
    return (
      <div className="h-52 flex items-center justify-center text-xs text-slate-400">
        Awaiting simulation telemetry samples...
      </div>
    );
  }

  const width = 640;
  const height = 210;
  const padL = 38;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const points = data.map((d, idx) => {
    const x = padL + (data.length === 1 ? plotW / 2 : (idx / (data.length - 1)) * plotW);
    const yActual = padT + plotH - (Math.min(100, Math.max(0, d.avg_density_pct)) / 100) * plotH;
    const yPred = padT + plotH - (Math.min(100, Math.max(0, d.predicted_density_pct)) / 100) * plotH;
    return { x, yActual, yPred, d };
  });

  const actualPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.yActual.toFixed(1)}`).join(' ');
  const predPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.yPred.toFixed(1)}`).join(' ');
  const areaPath = `${actualPath} L${points[points.length - 1].x.toFixed(1)},${padT + plotH} L${points[0].x.toFixed(1)},${padT + plotH} Z`;

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-52 overflow-visible" role="img" aria-label="Network traffic density trend chart">
        <defs>
          <linearGradient id="densityFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {[0, 25, 50, 75, 100].map((val) => {
          const y = padT + plotH - (val / 100) * plotH;
          return (
            <g key={val}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1E293B" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 3} textAnchor="end" className="fill-slate-400 text-[10px] font-mono-tabular">
                {val}%
              </text>
            </g>
          );
        })}

        <path d={areaPath} fill="url(#densityFill)" />
        <path d={predPath} fill="none" stroke="#F59E0B" strokeWidth="1.75" strokeDasharray="4 4" />
        <path d={actualPath} fill="none" stroke="#22D3EE" strokeWidth="2.25" />

        {points.map((p, idx) =>
          idx === points.length - 1 ? (
            <circle key={p.d.tick} cx={p.x} cy={p.yActual} r="3.5" fill="#22D3EE" stroke="#0B111E" strokeWidth="1.5" />
          ) : null
        )}

        {points
          .filter((_, idx) => idx === 0 || idx === points.length - 1 || idx % Math.max(1, Math.floor(points.length / 5)) === 0)
          .map((p) => (
            <text
              key={`lbl-${p.d.tick}`}
              x={p.x}
              y={height - 6}
              textAnchor="middle"
              className="fill-slate-400 text-[10px] font-mono-tabular"
            >
              T{p.d.tick}
            </text>
          ))}
      </svg>
      <div className="flex items-center gap-6 mt-2 text-xs text-slate-400">
        <span className="inline-flex items-center gap-2">
          <span className="w-3 h-0.5 bg-cyan-400 inline-block" /> Observed Network Density (%)
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-3 h-0.5 border-t-2 border-dashed border-amber-400 inline-block" /> 5m Predicted Density (%)
        </span>
      </div>
    </div>
  );
}

export function VehicleMixBars({ counts }: { counts: VehicleCounts }) {
  const items: Array<{ label: string; value: number; color: string }> = [
    { label: 'Two-Wheelers', value: counts.two_wheelers, color: '#22D3EE' },
    { label: 'Cars', value: counts.cars, color: '#3B82F6' },
    { label: 'Auto-Rickshaws', value: counts.auto_rickshaws, color: '#F59E0B' },
    { label: 'Pedestrians', value: counts.pedestrians, color: '#10B981' },
    { label: 'Buses', value: counts.buses, color: '#8B5CF6' },
    { label: 'Trucks', value: counts.trucks, color: '#F97316' },
    { label: 'Vans', value: counts.vans, color: '#64748B' },
    { label: 'Cycles', value: counts.cycles, color: '#14B8A6' },
  ];

  const maxVal = Math.max(1, ...items.map((i) => i.value));
  const total = items.reduce((s, i) => s + i.value, 0) || 1;

  return (
    <div className="space-y-2.5">
      {items.map((item) => {
        const pct = Math.round((item.value / total) * 100);
        const barW = Math.max(4, Math.round((item.value / maxVal) * 100));
        return (
          <div key={item.label} className="grid grid-cols-[120px_1fr_72px] items-center gap-3 text-xs">
            <span className="text-slate-300 truncate">{item.label}</span>
            <div className="h-2 bg-slate-800/90 rounded-xs overflow-hidden">
              <div
                className="h-full rounded-xs transition-all duration-300"
                style={{ width: `${barW}%`, backgroundColor: item.color }}
              />
            </div>
            <span className="font-mono-tabular text-right text-slate-200">
              {item.value} <span className="text-slate-400">({pct}%)</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function PredictionForecastChart({ timeline }: { timeline: PredictionTimelinePoint[] }) {
  if (timeline.length === 0) return null;
  const width = 620;
  const height = 210;
  const padL = 40;
  const padR = 20;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const coords = timeline.map((pt, idx) => {
    const x = padL + (timeline.length === 1 ? plotW / 2 : (idx / (timeline.length - 1)) * plotW);
    const yPred = padT + plotH - (pt.predicted_density / 100) * plotH;
    const yAct = pt.actual_density !== null ? padT + plotH - (pt.actual_density / 100) * plotH : null;
    return { x, yPred, yAct, pt };
  });

  const actualCoords = coords.filter((c) => c.yAct !== null);
  const actualPath = actualCoords
    .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.yAct!.toFixed(1)}`)
    .join(' ');
  const predPath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.yPred.toFixed(1)}`)
    .join(' ');

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-52 overflow-visible" role="img" aria-label="Actual versus predicted congestion chart">
      {[20, 40, 60, 80, 100].map((v) => {
        const y = padT + plotH - (v / 100) * plotH;
        return (
          <g key={v}>
            <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1E293B" strokeDasharray="3 3" />
            <text x={padL - 8} y={y + 3} textAnchor="end" className="fill-slate-400 text-[10px] font-mono-tabular">
              {v}%
            </text>
          </g>
        );
      })}
      {/* Heavy / Severe Threshold Band */}
      <line
        x1={padL}
        y1={padT + plotH - 0.58 * plotH}
        x2={width - padR}
        y2={padT + plotH - 0.58 * plotH}
        stroke="#F97316"
        strokeOpacity="0.4"
        strokeDasharray="2 3"
      />
      <path d={predPath} fill="none" stroke="#F59E0B" strokeWidth="2.2" strokeDasharray="5 4" />
      <path d={actualPath} fill="none" stroke="#22D3EE" strokeWidth="2.4" />
      {coords.map((c) => (
        <g key={c.pt.label}>
          {c.yAct !== null ? (
            <circle cx={c.x} cy={c.yAct} r="3.5" fill="#22D3EE" />
          ) : (
            <circle cx={c.x} cy={c.yPred} r="3.5" fill="#F59E0B" />
          )}
          <text x={c.x} y={height - 6} textAnchor="middle" className="fill-slate-400 text-[10px] font-mono-tabular">
            {c.pt.label}
          </text>
        </g>
      ))}
    </svg>
  );
}
