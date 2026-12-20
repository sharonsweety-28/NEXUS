import React, { useState } from 'react';
import type { SimulationSnapshot } from '../shared/types.ts';

export function AnalyticsPage({ snapshot }: { snapshot: SimulationSnapshot }) {
  const [selectedRunId, setSelectedRunId] = useState(snapshot.evaluation_runs[0]?.run_id ?? '');

  const run =
    snapshot.evaluation_runs.find((r) => r.run_id === selectedRunId) ??
    snapshot.evaluation_runs[0];

  if (!run) {
    return <div className="text-sm text-slate-400">No simulation evaluation runs recorded yet.</div>;
  }

  const maxWait = Math.max(1, ...run.strategies.map((s) => s.avg_wait_time_s));
  const maxTravel = Math.max(1, ...run.strategies.map((s) => s.avg_travel_time_s));
  const maxThroughput = Math.max(1, ...run.strategies.map((s) => s.throughput_veh_hr));

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="text-xs text-cyan-400 font-medium">
            {run.data_origin === 'LIVE_SIMULATION_RUN'
              ? 'Active Simulation Run Metrics (Counterfactual Baselines)'
              : 'Illustrative Completed Benchmark Scenario'}
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            Analytics & Performance Comparison
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Compares Fixed-Time, Queue-Responsive Adaptive, and NEXUS Multi-Agent Coordination across mobility, safety, and latency metrics.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="run-selector" className="text-xs text-slate-400 whitespace-nowrap">
            Simulation Run
          </label>
          <select
            id="run-selector"
            value={run.run_id}
            onChange={(e) => setSelectedRunId(e.target.value)}
            className="bg-[#111827] border border-slate-700 text-slate-100 text-xs rounded-md px-3 py-2 focus:outline-none focus:border-cyan-500"
          >
            {snapshot.evaluation_runs.map((r) => (
              <option key={r.run_id} value={r.run_id}>
                {r.scenario_name} ({r.ticks_completed} ticks)
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Visual Strategy Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-white">
            Avg Vehicle Waiting Time (Lower is Better)
          </h2>
          <div className="space-y-3">
            {run.strategies.map((s) => (
              <div key={s.strategy} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-300 truncate pr-2">{s.label}</span>
                  <span className="font-mono-tabular text-white">{s.avg_wait_time_s}s</span>
                </div>
                <div className="h-2.5 bg-slate-800 rounded-xs overflow-hidden">
                  <div
                    className={`h-full ${
                      s.strategy === 'NEXUS_COORDINATED'
                        ? 'bg-cyan-400'
                        : s.strategy === 'QUEUE_RESPONSIVE'
                        ? 'bg-blue-500'
                        : 'bg-slate-500'
                    }`}
                    style={{ width: `${Math.round((s.avg_wait_time_s / maxWait) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-white">
            Avg Travel Time (Lower is Better)
          </h2>
          <div className="space-y-3">
            {run.strategies.map((s) => (
              <div key={s.strategy} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-300 truncate pr-2">{s.label}</span>
                  <span className="font-mono-tabular text-white">{s.avg_travel_time_s}s</span>
                </div>
                <div className="h-2.5 bg-slate-800 rounded-xs overflow-hidden">
                  <div
                    className={`h-full ${
                      s.strategy === 'NEXUS_COORDINATED'
                        ? 'bg-emerald-400'
                        : s.strategy === 'QUEUE_RESPONSIVE'
                        ? 'bg-blue-500'
                        : 'bg-slate-500'
                    }`}
                    style={{ width: `${Math.round((s.avg_travel_time_s / maxTravel) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-white">
            Vehicle Throughput (Higher is Better)
          </h2>
          <div className="space-y-3">
            {run.strategies.map((s) => (
              <div key={s.strategy} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-300 truncate pr-2">{s.label}</span>
                  <span className="font-mono-tabular text-white">{s.throughput_veh_hr} veh/hr</span>
                </div>
                <div className="h-2.5 bg-slate-800 rounded-xs overflow-hidden">
                  <div
                    className={`h-full ${
                      s.strategy === 'NEXUS_COORDINATED'
                        ? 'bg-cyan-400'
                        : s.strategy === 'QUEUE_RESPONSIVE'
                        ? 'bg-blue-500'
                        : 'bg-slate-500'
                    }`}
                    style={{ width: `${Math.round((s.throughput_veh_hr / maxThroughput) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Full Comparison Matrix */}
      <section className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-white">
            Complete Strategy Evaluation Matrix
          </h2>
          <span className="text-[11px] font-mono-tabular text-slate-400">
            Run ID: {run.run_id} · Origin: {run.data_origin.replace(/_/g, ' ')}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="text-left py-2.5 pr-4 font-medium">Strategy</th>
                <th className="text-right py-2.5 px-3 font-medium">Avg Wait</th>
                <th className="text-right py-2.5 px-3 font-medium">Travel Time</th>
                <th className="text-right py-2.5 px-3 font-medium">Max Queue</th>
                <th className="text-right py-2.5 px-3 font-medium">Throughput</th>
                <th className="text-right py-2.5 px-3 font-medium">Ped Wait</th>
                <th className="text-right py-2.5 px-3 font-medium">Emg Delay</th>
                <th className="text-right py-2.5 px-3 font-medium">Pred MAE</th>
                <th className="text-right py-2.5 px-3 font-medium">Inc P / R</th>
                <th className="text-right py-2.5 pl-3 font-medium">Coord Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {run.strategies.map((s) => (
                <tr
                  key={s.strategy}
                  className={
                    s.strategy === 'NEXUS_COORDINATED' ? 'bg-cyan-500/8' : 'hover:bg-slate-800/30'
                  }
                >
                  <td className="py-3 pr-4 font-medium text-white whitespace-nowrap">{s.label}</td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-slate-200">{s.avg_wait_time_s}s</td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-slate-200">{s.avg_travel_time_s}s</td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-slate-200">{s.max_queue_m}m</td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-slate-200">{s.throughput_veh_hr}/hr</td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-emerald-300">{s.pedestrian_wait_s}s</td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-cyan-300">{s.emergency_delay_s}s</td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-slate-300">
                    {s.prediction_mae !== null ? `${(s.prediction_mae * 100).toFixed(2)}%` : 'N/A'}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-slate-300">
                    {s.incident_precision !== null && s.incident_recall !== null
                      ? `${Math.round(s.incident_precision * 100)}% / ${Math.round(s.incident_recall * 100)}%`
                      : 'N/A'}
                  </td>
                  <td className="py-3 pl-3 text-right font-mono-tabular text-slate-300">
                    {s.coordination_latency_ms}ms
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
