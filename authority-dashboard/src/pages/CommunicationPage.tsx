import React, { useState } from 'react';
import type { AgentId, SimulationSnapshot } from '../shared/types.ts';
import { formatUtcTime } from '../components/TrafficHelpers.tsx';

const AGENT_GRAPH_POSITIONS: Array<{
  id: AgentId;
  short: string;
  x: number;
  y: number;
  color: string;
}> = [
  { id: 'traffic_monitoring_agent', short: 'Monitoring Agent', x: 140, y: 75, color: '#22D3EE' },
  { id: 'congestion_prediction_agent', short: 'Prediction Agent', x: 140, y: 185, color: '#F59E0B' },
  { id: 'incident_detection_agent', short: 'Incident Agent', x: 140, y: 295, color: '#F97316' },
  { id: 'road_safety_agent', short: 'Road Safety Agent', x: 820, y: 75, color: '#10B981' },
  { id: 'emergency_coordination_agent', short: 'Emergency Agent', x: 820, y: 185, color: '#3B82F6' },
  { id: 'road_context_agent', short: 'Road Context Agent', x: 820, y: 295, color: '#A855F7' },
];

export function CommunicationPage({ snapshot }: { snapshot: SimulationSnapshot }) {
  const [filterSender, setFilterSender] = useState<'ALL' | AgentId>('ALL');

  const filteredMessages =
    filterSender === 'ALL'
      ? snapshot.agent_messages
      : snapshot.agent_messages.filter((m) => m.sender === filterSender);

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs text-cyan-400 font-medium">
          Structured JSON Message Bus & Correlation Tracking
        </div>
        <h1 className="font-display text-2xl font-bold text-white">
          Multi-Agent Communication Center
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Visualizes how the six independent AI agents transmit typed, freshness-checked messages into the Coordination Engine.
        </p>
      </div>

      {/* Visual Agent Communication Graph */}
      <section className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-white">
            Agent-to-Coordination Engine Topology
          </h2>
          <span className="text-xs font-mono-tabular text-slate-400">
            Latest Correlation: {snapshot.active_decision?.correlation_id ?? 'N/A'}
          </span>
        </div>

        <svg viewBox="0 0 960 370" className="w-full h-auto rounded-md bg-[#090E1A] border border-slate-800">
          {/* Links from Agents to Central Coordination Engine */}
          {AGENT_GRAPH_POSITIONS.map((node) => {
            const latestMsg = snapshot.agent_messages.find((m) => m.sender === node.id);
            const activePriority = latestMsg?.priority === 'CRITICAL' || latestMsg?.priority === 'HIGH';
            return (
              <g key={`edge-${node.id}`}>
                <line
                  x1={node.x + (node.x < 480 ? 95 : -95)}
                  y1={node.y}
                  x2={480 + (node.x < 480 ? -105 : 105)}
                  y2={185}
                  stroke={node.color}
                  strokeWidth={activePriority ? 2.4 : 1.5}
                  strokeOpacity={activePriority ? 0.9 : 0.45}
                  strokeDasharray={activePriority ? undefined : '5 4'}
                />
                <circle
                  cx={(node.x + (node.x < 480 ? 95 : -95) + 480 + (node.x < 480 ? -105 : 105)) / 2}
                  cy={(node.y + 185) / 2}
                  r="4"
                  fill={node.color}
                />
              </g>
            );
          })}

          {/* Central Coordination Engine Node */}
          <g transform="translate(375, 130)">
            <rect
              width="210"
              height="110"
              rx="8"
              fill="#111827"
              stroke="#22D3EE"
              strokeWidth="2"
            />
            <text x="105" y="42" textAnchor="middle" className="fill-cyan-300 text-[13px] font-semibold">
              Coordination Engine
            </text>
            <text x="105" y="64" textAnchor="middle" className="fill-slate-300 text-[11px]">
              Freshness + Safety Gate
            </text>
            <text x="105" y="84" textAnchor="middle" className="fill-slate-400 text-[10px] font-mono-tabular">
              {snapshot.active_decision?.conflicts.length ?? 0} conflict(s) resolved
            </text>
          </g>

          {/* Six Agent Nodes */}
          {AGENT_GRAPH_POSITIONS.map((node) => {
            const latestMsg = snapshot.agent_messages.find((m) => m.sender === node.id);
            return (
              <g
                key={node.id}
                transform={`translate(${node.x - 95}, ${node.y - 34})`}
                className="cursor-pointer"
                onClick={() => setFilterSender(filterSender === node.id ? 'ALL' : node.id)}
              >
                <rect
                  width="190"
                  height="68"
                  rx="6"
                  fill="#111827"
                  stroke={filterSender === node.id ? '#FFFFFF' : node.color}
                  strokeWidth={filterSender === node.id ? 2 : 1.25}
                />
                <text x="14" y="24" className="fill-white text-[12px] font-semibold">
                  {node.short}
                </text>
                <text x="14" y="42" className="fill-slate-400 text-[10px] font-mono-tabular">
                  {latestMsg?.message_type ?? 'STANDBY'}
                </text>
                <text x="14" y="56" className="fill-cyan-300 text-[10px] font-mono-tabular">
                  {latestMsg ? `${latestMsg.message_id} · ${Math.round(latestMsg.confidence * 100)}%` : ''}
                </text>
              </g>
            );
          })}
        </svg>
      </section>

      {/* Filter Bar + Structured JSON Feed */}
      <section className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Live Structured Message Feed
            </h2>
            <p className="text-xs text-slate-400">
              Includes Message ID, Correlation ID, Sender, Receiver, Confidence, Payload, and Processing Status
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilterSender('ALL')}
              className={`px-2.5 py-1 text-xs rounded-md ${
                filterSender === 'ALL'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'bg-[#0F172A] border border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              All Agents
            </button>
            {AGENT_GRAPH_POSITIONS.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setFilterSender(a.id)}
                className={`px-2.5 py-1 text-xs rounded-md ${
                  filterSender === a.id
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'bg-[#0F172A] border border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {a.short.replace(' Agent', '')}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
          {filteredMessages.slice(0, 24).map((msg) => (
            <div
              key={msg.message_id}
              className="rounded-md border border-slate-800 bg-[#0F172A] p-4 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2 font-mono-tabular">
                  <span className="text-cyan-300 font-semibold">{msg.message_id}</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-300">{msg.correlation_id}</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-white">{msg.sender}</span>
                  <span className="text-slate-500">-&gt;</span>
                  <span className="text-slate-300">{msg.receiver}</span>
                </div>
                <div className="flex items-center gap-2 font-mono-tabular text-[11px] text-slate-400">
                  <span>{msg.intersection_id}</span>
                  <span>·</span>
                  <span>Conf {Math.round(msg.confidence * 100)}%</span>
                  <span>·</span>
                  <span className="text-emerald-400">{msg.processing_status}</span>
                  <span>·</span>
                  <span>{formatUtcTime(msg.timestamp)}</span>
                </div>
              </div>

              <pre className="text-[11px] font-mono-tabular text-slate-300 bg-[#090E1A] border border-slate-800/80 rounded p-2.5 overflow-x-auto">
                {JSON.stringify(
                  {
                    message_type: msg.message_type,
                    priority: msg.priority,
                    payload: msg.payload,
                  },
                  null,
                  2
                )}
              </pre>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
