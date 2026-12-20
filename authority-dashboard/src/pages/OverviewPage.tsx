import React from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import type { PageId } from '../hooks/useNexusState.ts';
import type { SimulationSnapshot, WeatherState } from '../shared/types.ts';
import { DensityTrendChart, VehicleMixBars } from '../components/Charts.tsx';
import {
  formatTrafficLabel,
  formatUtcTime,
  getTrafficColor,
  TrafficStatusInline,
} from '../components/TrafficHelpers.tsx';

interface OverviewPageProps {
  snapshot: SimulationSnapshot;
  onStart: () => void;
  onPause: () => void;
  onReset: () => void;
  onSetSpeed: (speed: number) => void;
  onSetWeather: (condition: WeatherState['condition']) => void;
  onNavigate: (page: PageId) => void;
}

export function OverviewPage({
  snapshot,
  onStart,
  onPause,
  onReset,
  onSetSpeed,
  onSetWeather,
  onNavigate,
}: OverviewPageProps) {
  const { summary } = snapshot;

  const kpis = [
    {
      label: 'Active Intersections',
      value: String(summary.active_intersections),
      meta: `${snapshot.city.name} · ${snapshot.city.road_segments.length} links`,
    },
    {
      label: 'Detected Vehicles',
      value: summary.total_detected_vehicles.toLocaleString(),
      meta: `${summary.vehicle_totals.pedestrians} pedestrians tracked`,
    },
    {
      label: 'Avg Traffic Density',
      value: `${summary.avg_traffic_density_pct}%`,
      meta: formatTrafficLabel(summary.avg_traffic_level),
      level: summary.avg_traffic_level,
    },
    {
      label: 'Active Incidents',
      value: String(summary.active_incidents),
      meta: 'Unverified / verified anomalies',
    },
    {
      label: 'Emergency Requests',
      value: String(summary.active_emergencies),
      meta: 'Simulation sandbox only',
    },
    {
      label: 'Operational Agents',
      value: `${summary.operational_agents}/${summary.total_agents}`,
      meta: `System health: ${snapshot.system_health.replace('_', ' ')}`,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header + Prominent Simulation Control Bar */}
      <section className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs text-cyan-400 font-medium">
            {snapshot.city.data_classification.replace(/_/g, ' ')} · Tick #{snapshot.tick}
          </div>
          <h1 className="font-display text-2xl font-bold text-white tracking-tight">
            Traffic Intelligence Command Center
          </h1>
          <p className="text-xs text-slate-400 max-w-2xl">
            {snapshot.city.geometry_notice}
          </p>
        </div>

        {/* Simulation Controls */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {snapshot.status === 'RUNNING' ? (
            <button
              type="button"
              onClick={onPause}
              className="px-4 py-2 text-xs font-semibold rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Pause className="w-3.5 h-3.5" />
              Pause Simulation
            </button>
          ) : (
            <button
              type="button"
              onClick={onStart}
              className="px-4 py-2 text-xs font-semibold rounded-md bg-emerald-500 text-slate-950 hover:bg-emerald-400 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              Start Simulation
            </button>
          )}

          <button
            type="button"
            onClick={onReset}
            className="px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 bg-[#0F172A] text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Simulation
          </button>

          <div className="flex items-center gap-1 p-1 rounded-md bg-[#0F172A] border border-slate-800">
            {[0.5, 1, 2, 4].map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => onSetSpeed(spd)}
                className={`px-2.5 py-1 text-xs font-mono-tabular rounded transition-colors ${
                  snapshot.speed_multiplier === spd
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>

          <select
            aria-label="Simulated weather condition"
            value={snapshot.weather.condition}
            onChange={(e) => onSetWeather(e.target.value as WeatherState['condition'])}
            className="bg-[#0F172A] border border-slate-700 text-slate-200 text-xs rounded-md px-2.5 py-2 focus:outline-none focus:border-cyan-500"
          >
            <option value="Clear">Weather: Clear</option>
            <option value="Light Rain">Weather: Light Rain</option>
            <option value="Heavy Rain">Weather: Heavy Rain</option>
          </select>
        </div>
      </section>

      {/* Primary KPI Grid (6 metrics) */}
      <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-lg border border-slate-800/90 bg-[#111827] p-4 flex flex-col justify-between gap-2"
          >
            <span className="text-xs text-slate-400">{kpi.label}</span>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono-tabular text-2xl font-semibold text-white">
                {kpi.value}
              </span>
              {kpi.level && <TrafficStatusInline level={kpi.level} />}
            </div>
            <span className="text-[11px] text-slate-400 truncate">{kpi.meta}</span>
          </div>
        ))}
      </section>

      {/* Charts Row: Congestion Trend + Vehicle-Class Distribution */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Congestion Trend Over Time
              </h2>
              <p className="text-xs text-slate-400">
                Observed network density vs 5-minute forecast (simulated ticks)
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('prediction')}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium whitespace-nowrap"
            >
              Open Forecast View
            </button>
          </div>
          <DensityTrendChart data={snapshot.density_timeline} />
        </div>

        <div className="lg:col-span-5 rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Mixed Vehicle-Class Distribution
              </h2>
              <p className="text-xs text-slate-400">
                Network-wide counts across 8 Indian road-user classes
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('mixed-traffic')}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium whitespace-nowrap"
            >
              Analyze Mix
            </button>
          </div>
          <VehicleMixBars counts={summary.vehicle_totals} />
        </div>
      </section>

      {/* Junction Density Distribution + AI Recommendation & Incidents */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Live Traffic Status by Intersection */}
        <div className="lg:col-span-5 rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Traffic Density Distribution
              </h2>
              <p className="text-xs text-slate-400">Per-junction load & queue length</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('map')}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium whitespace-nowrap"
            >
              View Live Map
            </button>
          </div>

          <div className="space-y-3">
            {snapshot.intersections.map((node) => {
              const pct = Math.round(node.density_score * 100);
              return (
                <div key={node.id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-200 font-medium truncate pr-2">
                      {node.name}
                    </span>
                    <div className="flex items-center gap-3 shrink-0 font-mono-tabular">
                      <span className="text-slate-400">{node.queue_length_m.toFixed(0)}m</span>
                      <span className="text-slate-200 w-9 text-right">{pct}%</span>
                      <TrafficStatusInline level={node.traffic_level} />
                    </div>
                  </div>
                  <div className="h-1.5 bg-slate-800 rounded-xs overflow-hidden">
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: getTrafficColor(node.traffic_level),
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Recent AI Recommendations & Agent Summary */}
        <div className="lg:col-span-4 rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Latest AI Coordination Decision
              </h2>
              <p className="text-xs text-slate-400">Safety-checked explainable action</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('conflict')}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium whitespace-nowrap"
            >
              Decision Engine
            </button>
          </div>

          {snapshot.active_decision ? (
            <div className="space-y-3">
              <div className="text-xs text-slate-400">
                Target: <span className="text-slate-200 font-medium">{snapshot.active_decision.intersection_name}</span>
                <span aria-hidden="true"> · </span>
                <span className="font-mono-tabular">{snapshot.active_decision.correlation_id}</span>
              </div>
              <div className="p-3.5 rounded-md bg-[#0F172A] border border-slate-800 space-y-2">
                <div className="text-xs font-semibold text-cyan-300">
                  {snapshot.active_decision.final_recommendation}
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {snapshot.active_decision.explanation}
                </p>
                <div className="text-[11px] text-slate-400 pt-1 border-t border-slate-800/80">
                  Status: {snapshot.active_decision.approval_status.replace(/_/g, ' ')} ·{' '}
                  {snapshot.active_decision.conflicts.length} active conflict(s)
                </div>
              </div>

              <div className="pt-1 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Agent Activity Summary</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('agents')}
                    className="text-cyan-400 hover:text-cyan-300"
                  >
                    All 6 Agents
                  </button>
                </div>
                <div className="divide-y divide-slate-800/80 border-t border-slate-800/80">
                  {snapshot.agents.slice(0, 3).map((agent) => (
                    <div key={agent.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-200 truncate">{agent.name}</span>
                      <span className="text-emerald-400 font-mono-tabular shrink-0">
                        {agent.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-400">No coordination recommendations generated yet.</div>
          )}
        </div>

        {/* Recent Incidents */}
        <div className="lg:col-span-3 rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Recent Anomalies
              </h2>
              <p className="text-xs text-slate-400">Pending / verified events</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('incidents')}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium whitespace-nowrap"
            >
              Manage
            </button>
          </div>

          {snapshot.incidents.length === 0 ? (
            <div className="p-4 rounded-md bg-[#0F172A] border border-slate-800 text-xs text-slate-400 space-y-1">
              <div className="text-slate-200 font-medium">No active anomalies</div>
              <p>Flow across all intersections is within nominal variance.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {snapshot.incidents.slice(0, 4).map((inc) => (
                <div
                  key={inc.id}
                  className="p-3 rounded-md bg-[#0F172A] border border-slate-800 space-y-1"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-orange-300 truncate">
                      {inc.category.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-slate-400">
                      {formatUtcTime(inc.detected_at)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-200">{inc.intersection_name}</div>
                  <div className="text-[11px] text-slate-400">
                    {inc.verification_status.replace(/_/g, ' ')} · Conf{' '}
                    <span className="font-mono-tabular">{Math.round(inc.confidence * 100)}%</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
