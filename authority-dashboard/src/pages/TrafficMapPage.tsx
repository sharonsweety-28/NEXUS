import React, { useMemo, useState } from 'react';
import { AlertTriangle, Bus, Footprints, Siren } from 'lucide-react';
import type { SimulationSnapshot } from '../shared/types.ts';
import {
  formatTrafficLabel,
  getTrafficColor,
  TrafficStatusInline,
} from '../components/TrafficHelpers.tsx';

export function TrafficMapPage({ snapshot }: { snapshot: SimulationSnapshot }) {
  const [selectedId, setSelectedId] = useState<string>(snapshot.intersections[0]?.id ?? '');

  const selected = useMemo(() => {
    return (
      snapshot.intersections.find((i) => i.id === selectedId) ?? snapshot.intersections[0]
    );
  }, [snapshot.intersections, selectedId]);

  const activeEmergencies = snapshot.emergencies.filter((e) => e.request_status !== 'COMPLETED');
  const activeIncidents = snapshot.incidents.filter(
    (i) => i.verification_status === 'UNVERIFIED_ANOMALY' || i.verification_status === 'VERIFIED'
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="text-xs text-cyan-400 font-medium">
            {snapshot.city.data_classification.replace(/_/g, ' ')}
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            Live Traffic Network — {snapshot.city.name}
          </h1>
          <p className="text-xs text-slate-400 mt-1">{snapshot.city.geometry_notice}</p>
        </div>

        {/* Map Legend */}
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300 bg-[#111827] border border-slate-800 rounded-md px-4 py-2">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" /> Free Flow
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-yellow-500" /> Moderate
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-orange-500" /> Heavy
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-red-500" /> Severe
          </span>
          <span className="inline-flex items-center gap-1.5 text-cyan-300">
            <Siren className="w-3.5 h-3.5" /> Emergency Corridor
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Interactive Vector Corridor Map */}
        <div className="xl:col-span-8 rounded-lg border border-slate-800/90 bg-[#0F172A] p-4">
          <svg
            viewBox="0 0 1000 620"
            className="w-full h-auto rounded-md bg-[#090E1A] border border-slate-800/80"
            role="img"
            aria-label={`${snapshot.city.name} interactive traffic corridor map`}
          >
            {/* Subtle geospatial grid lines */}
            <defs>
              <pattern id="gridPattern" width="50" height="50" patternUnits="userSpaceOnUse">
                <path d="M 50 0 L 0 0 0 50" fill="none" stroke="#162033" strokeWidth="1" />
              </pattern>
            </defs>
            <rect width="1000" height="620" fill="url(#gridPattern)" />

            {/* Connected Road Segments */}
            {snapshot.road_segments.map((seg) => {
              const fromNode = snapshot.intersections.find((i) => i.id === seg.from);
              const toNode = snapshot.intersections.find((i) => i.id === seg.to);
              if (!fromNode || !toNode) return null;

              const color = getTrafficColor(seg.traffic_level);
              const onEmergencyRoute = activeEmergencies.some(
                (em) =>
                  em.route_intersection_ids.includes(seg.from) &&
                  em.route_intersection_ids.includes(seg.to)
              );
              const midX = (fromNode.map_x + toNode.map_x) / 2;
              const midY = (fromNode.map_y + toNode.map_y) / 2;

              return (
                <g key={seg.id}>
                  {/* Road casing */}
                  <line
                    x1={fromNode.map_x}
                    y1={fromNode.map_y}
                    x2={toNode.map_x}
                    y2={toNode.map_y}
                    stroke="#1E293B"
                    strokeWidth={seg.road_class === 'arterial' ? 12 : 8}
                    strokeLinecap="round"
                  />
                  {/* Live density color overlay */}
                  <line
                    x1={fromNode.map_x}
                    y1={fromNode.map_y}
                    x2={toNode.map_x}
                    y2={toNode.map_y}
                    stroke={onEmergencyRoute ? '#22D3EE' : color}
                    strokeWidth={seg.road_class === 'arterial' ? 5 : 3.5}
                    strokeOpacity={seg.obstruction_active ? 0.95 : 0.8}
                    strokeDasharray={seg.obstruction_active ? '8 6' : undefined}
                    strokeLinecap="round"
                  />
                  <text
                    x={midX}
                    y={midY - 8}
                    textAnchor="middle"
                    className="fill-slate-400 text-[10px] pointer-events-none"
                  >
                    {seg.name}
                  </text>
                </g>
              );
            })}

            {/* Intersections */}
            {snapshot.intersections.map((node) => {
              const isSelected = selected?.id === node.id;
              const color = getTrafficColor(node.traffic_level);
              const hasIncident = activeIncidents.some((i) => i.intersection_id === node.id);
              const isEmergencyLocation = activeEmergencies.some(
                (e) => e.current_intersection_id === node.id
              );

              return (
                <g
                  key={node.id}
                  className="cursor-pointer"
                  onClick={() => setSelectedId(node.id)}
                >
                  {isSelected && (
                    <circle
                      cx={node.map_x}
                      cy={node.map_y}
                      r={28}
                      fill="none"
                      stroke="#22D3EE"
                      strokeWidth="2"
                      strokeDasharray="4 3"
                    />
                  )}
                  <circle
                    cx={node.map_x}
                    cy={node.map_y}
                    r={18}
                    fill="#111827"
                    stroke={color}
                    strokeWidth="4"
                  />
                  <text
                    x={node.map_x}
                    y={node.map_y + 4}
                    textAnchor="middle"
                    className="fill-white text-[11px] font-mono-tabular font-semibold"
                  >
                    {Math.round(node.density_score * 100)}%
                  </text>

                  {/* Pedestrian Crossing Indicator */}
                  {node.has_pedestrian_crossing && (
                    <rect
                      x={node.map_x - 24}
                      y={node.map_y + 20}
                      width="10"
                      height="6"
                      rx="1"
                      fill={node.pedestrian_crossing_active ? '#10B981' : '#475569'}
                    />
                  )}

                  {/* Possible Incident Marker */}
                  {hasIncident && (
                    <g transform={`translate(${node.map_x + 14}, ${node.map_y - 24})`}>
                      <polygon points="8,0 16,14 0,14" fill="#EF4444" />
                      <text x="8" y="12" textAnchor="middle" className="fill-white text-[9px] font-bold">
                        !
                      </text>
                    </g>
                  )}

                  {/* Simulated Emergency Vehicle Marker */}
                  {isEmergencyLocation && (
                    <g transform={`translate(${node.map_x - 24}, ${node.map_y - 26})`}>
                      <rect width="16" height="14" rx="2" fill="#06B6D4" />
                      <text x="8" y="10" textAnchor="middle" className="fill-slate-950 text-[9px] font-bold">
                        E
                      </text>
                    </g>
                  )}

                  {/* Label */}
                  <text
                    x={node.map_x}
                    y={node.map_y + 38}
                    textAnchor="middle"
                    className={`text-[11px] font-medium ${
                      isSelected ? 'fill-cyan-300' : 'fill-slate-200'
                    }`}
                  >
                    {node.name}
                  </text>
                </g>
              );
            })}
          </svg>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 text-[11px] text-slate-400">
            <span>Click any junction node to inspect class-level counts, queue length, and latest AI decision.</span>
            <span>Dashed orange/red lines indicate active road obstructions.</span>
          </div>
        </div>

        {/* Selected Intersection Details Panel */}
        <div className="xl:col-span-4 rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-5">
          {selected ? (
            <>
              <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-4">
                <div>
                  <div className="text-xs font-mono-tabular text-slate-400">
                    {selected.id} · {selected.zone_type.replace(/_/g, ' ')}
                  </div>
                  <h2 className="font-display text-lg font-bold text-white mt-0.5">
                    {selected.name}
                  </h2>
                  <div className="flex items-center gap-3 mt-1.5 text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Footprints className="w-3.5 h-3.5 text-emerald-400" />
                      Crossing {selected.has_pedestrian_crossing ? 'Present' : 'None'}
                    </span>
                    {selected.has_bus_stop && (
                      <span className="inline-flex items-center gap-1">
                        <Bus className="w-3.5 h-3.5 text-cyan-400" />
                        Bus Stop
                      </span>
                    )}
                    {selected.obstruction_active && (
                      <span className="inline-flex items-center gap-1 text-red-400">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Obstruction
                      </span>
                    )}
                  </div>
                </div>
                <TrafficStatusInline level={selected.traffic_level} />
              </div>

              {/* Key Junction Metrics */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-md bg-[#0F172A] border border-slate-800">
                  <div className="text-[11px] text-slate-400">Total Vehicles</div>
                  <div className="font-mono-tabular text-xl font-semibold text-white mt-0.5">
                    {selected.vehicle_count}
                  </div>
                </div>
                <div className="p-3 rounded-md bg-[#0F172A] border border-slate-800">
                  <div className="text-[11px] text-slate-400">Estimated Queue</div>
                  <div className="font-mono-tabular text-xl font-semibold text-white mt-0.5">
                    {selected.queue_length_m.toFixed(1)} m
                  </div>
                </div>
                <div className="p-3 rounded-md bg-[#0F172A] border border-slate-800">
                  <div className="text-[11px] text-slate-400">Traffic Level</div>
                  <div className="text-sm font-semibold text-slate-100 mt-1">
                    {formatTrafficLabel(selected.traffic_level)} ({Math.round(selected.density_score * 100)}%)
                  </div>
                </div>
                <div className="p-3 rounded-md bg-[#0F172A] border border-slate-800">
                  <div className="text-[11px] text-slate-400">Predicted (+10m)</div>
                  <div className="mt-1">
                    <TrafficStatusInline level={selected.predicted_level} />
                  </div>
                </div>
              </div>

              {/* Class Breakdown */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-300">
                  Detected Mixed-Traffic Breakdown (Simulated)
                </h3>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs border-t border-slate-800 pt-3">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Two-Wheelers</span>
                    <span className="font-mono-tabular text-slate-100">{selected.counts.two_wheelers}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Cars</span>
                    <span className="font-mono-tabular text-slate-100">{selected.counts.cars}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Auto-Rickshaws</span>
                    <span className="font-mono-tabular text-slate-100">{selected.counts.auto_rickshaws}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Buses</span>
                    <span className="font-mono-tabular text-slate-100">{selected.counts.buses}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Trucks</span>
                    <span className="font-mono-tabular text-slate-100">{selected.counts.trucks}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Pedestrians</span>
                    <span className="font-mono-tabular text-emerald-300">{selected.counts.pedestrians}</span>
                  </div>
                </div>
              </div>

              {/* Latest AI Recommendation */}
              <div className="p-3.5 rounded-md bg-[#0F172A] border border-slate-800 space-y-1.5">
                <div className="text-xs font-semibold text-cyan-300">
                  Latest AI Recommendation
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {selected.latest_recommendation}
                </p>
                <div className="text-[11px] text-slate-400 font-mono-tabular">
                  Active Phase: {selected.signal_phase.replace(/_/g, ' ')}
                </div>
              </div>
            </>
          ) : (
            <div className="text-xs text-slate-400">Select an intersection on the map.</div>
          )}
        </div>
      </div>
    </div>
  );
}
