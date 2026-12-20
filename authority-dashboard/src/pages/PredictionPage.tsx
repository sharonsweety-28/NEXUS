import React, { useState } from 'react';
import { AlertTriangle, Play } from 'lucide-react';
import type { SimulationSnapshot } from '../shared/types.ts';
import { PredictionForecastChart } from '../components/Charts.tsx';
import { TrafficStatusInline } from '../components/TrafficHelpers.tsx';

interface PredictionPageProps {
  snapshot: SimulationSnapshot;
  onRunPrediction: (intersectionId?: string) => void;
}

export function PredictionPage({ snapshot, onRunPrediction }: PredictionPageProps) {
  const [selectedId, setSelectedId] = useState(
    snapshot.prediction_reports[0]?.intersection_id ?? snapshot.intersections[0]?.id ?? ''
  );

  const report =
    snapshot.prediction_reports.find((r) => r.intersection_id === selectedId) ??
    snapshot.prediction_reports[0];

  if (!report) {
    return <div className="text-sm text-slate-400">No prediction reports available yet.</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="text-xs text-cyan-400 font-medium">
            {report.model_name}
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            AI Congestion Prediction
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Short-horizon density and queue forecasts derived from live simulation history, upstream corridor inflow, and weather friction.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Select intersection for prediction"
            value={report.intersection_id}
            onChange={(e) => setSelectedId(e.target.value)}
            className="bg-[#111827] border border-slate-700 text-slate-100 text-xs rounded-md px-3 py-2 focus:outline-none focus:border-cyan-500"
          >
            {snapshot.prediction_reports.map((r) => (
              <option key={r.intersection_id} value={r.intersection_id}>
                {r.intersection_name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => onRunPrediction(report.intersection_id)}
            className="px-4 py-2 text-xs font-semibold rounded-md bg-cyan-500 text-slate-950 hover:bg-cyan-400 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            RUN PREDICTION
          </button>
        </div>
      </div>

      {/* Current + 5m + 10m + 15m Forecast Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <div className="rounded-lg border border-slate-800 bg-[#111827] p-4 space-y-2">
          <div className="text-xs text-slate-400">Current Condition</div>
          <div className="font-mono-tabular text-2xl font-semibold text-white">
            {Math.round(report.current_density * 100)}%
          </div>
          <TrafficStatusInline level={report.current_level} />
        </div>

        {report.horizons.map((h) => (
          <div key={h.horizon_minutes} className="rounded-lg border border-slate-800 bg-[#111827] p-4 space-y-2">
            <div className="text-xs text-slate-400">{h.horizon_minutes}-Minute Forecast</div>
            <div className="flex items-baseline justify-between">
              <span className="font-mono-tabular text-2xl font-semibold text-white">
                {Math.round(h.predicted_density * 100)}%
              </span>
              <span className="font-mono-tabular text-xs text-slate-300">
                {h.predicted_queue_m.toFixed(0)}m queue
              </span>
            </div>
            <div className="flex items-center justify-between">
              <TrafficStatusInline level={h.predicted_level} />
              <span className="text-[11px] font-mono-tabular text-slate-400">
                Conf {Math.round(h.confidence * 100)}%
              </span>
            </div>
          </div>
        ))}

        <div className="rounded-lg border border-slate-800 bg-[#111827] p-4 space-y-2">
          <div className="text-xs text-slate-400">Predicted Queue Growth (+10m)</div>
          <div className="font-mono-tabular text-2xl font-semibold text-white">
            {report.predicted_queue_growth_m >= 0 ? '+' : ''}
            {report.predicted_queue_growth_m.toFixed(1)} m
          </div>
          <div className="text-[11px] text-slate-400">
            {report.propagation_warning
              ? `Spillover risk toward ${report.propagation_targets.join(', ')}`
              : 'No corridor spillover alert'}
          </div>
        </div>
      </div>

      {/* Propagation Warning Banner if active */}
      {report.propagation_warning && (
        <div className="rounded-lg border border-orange-500/40 bg-orange-500/10 px-4 py-3 flex items-center gap-3 text-xs text-orange-200">
          <AlertTriangle className="w-4 h-4 text-orange-400 shrink-0" />
          <span>
            <strong>Congestion Propagation Warning:</strong> Projected queue build-up at{' '}
            {report.intersection_name} risks spilling onto connected junctions:{' '}
            {report.propagation_targets.join(', ')}.
          </span>
        </div>
      )}

      {/* Forecast Chart + Model Performance + Feature Contributions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-lg border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Actual vs Predicted Traffic Density
              </h2>
              <p className="text-xs text-slate-400">
                Cyan line = observed history · Dashed amber = baseline forecast horizons
              </p>
            </div>
            <span className="text-[11px] text-slate-400">Origin: {report.data_origin}</span>
          </div>
          <PredictionForecastChart timeline={report.timeline} />
        </div>

        <div className="lg:col-span-5 space-y-6">
          {/* Model Performance Panel (Real Measured Error Only) */}
          <div className="rounded-lg border border-slate-800 bg-[#111827] p-5 space-y-3">
            <h2 className="font-display text-base font-semibold text-white">
              Evaluated Model Performance
            </h2>
            <p className="text-xs text-slate-400">
              Measured strictly on observed vs previously forecasted simulation steps (no fabricated accuracy).
            </p>
            <div className="grid grid-cols-3 gap-3 pt-1">
              <div className="p-3 rounded-md bg-[#0F172A] border border-slate-800">
                <div className="text-[11px] text-slate-400">Measured MAE</div>
                <div className="font-mono-tabular text-lg font-semibold text-white mt-0.5">
                  {report.evaluated_mae !== null ? `${(report.evaluated_mae * 100).toFixed(2)}%` : 'Pending'}
                </div>
              </div>
              <div className="p-3 rounded-md bg-[#0F172A] border border-slate-800">
                <div className="text-[11px] text-slate-400">Measured RMSE</div>
                <div className="font-mono-tabular text-lg font-semibold text-white mt-0.5">
                  {report.evaluated_rmse !== null ? `${(report.evaluated_rmse * 100).toFixed(2)}%` : 'Pending'}
                </div>
              </div>
              <div className="p-3 rounded-md bg-[#0F172A] border border-slate-800">
                <div className="text-[11px] text-slate-400">Eval Samples</div>
                <div className="font-mono-tabular text-lg font-semibold text-white mt-0.5">
                  {report.evaluation_samples}
                </div>
              </div>
            </div>
          </div>

          {/* Feature Contribution Summary */}
          <div className="rounded-lg border border-slate-800 bg-[#111827] p-5 space-y-3">
            <h2 className="font-display text-base font-semibold text-white">
              Feature Contribution Summary
            </h2>
            <div className="space-y-2.5">
              {report.feature_contributions.map((fc) => (
                <div key={fc.feature} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-300">{fc.feature}</span>
                    <span className="font-mono-tabular text-slate-200">
                      {fc.impact_pct}% · {fc.direction.toLowerCase()}
                    </span>
                  </div>
                  <div className="h-1.5 bg-slate-800 rounded-xs overflow-hidden">
                    <div
                      className="h-full bg-cyan-400"
                      style={{ width: `${fc.impact_pct}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
