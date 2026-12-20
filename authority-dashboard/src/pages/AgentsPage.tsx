import React from 'react';
import { Bot } from 'lucide-react';
import type { SimulationSnapshot } from '../shared/types.ts';
import { formatUtcTime } from '../components/TrafficHelpers.tsx';

export function AgentsPage({ snapshot }: { snapshot: SimulationSnapshot }) {
  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs text-cyan-400 font-medium">
          Modular Multi-Agent Software Architecture
        </div>
        <h1 className="font-display text-2xl font-bold text-white">
          Six AI Agents Control Center
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Each agent executes as an independent software module with defined inputs, outputs, confidence scoring, and message history.
        </p>
      </div>

      {/* Six Agent Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {snapshot.agents.map((agent, idx) => (
          <div
            key={agent.id}
            className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400 font-mono-tabular">AGENT 0{idx + 1}</span>
                <span
                  className={`font-mono-tabular font-semibold ${
                    agent.status === 'ACTIVE' ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {agent.status}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-cyan-400 shrink-0" />
                <h2 className="font-display text-base font-semibold text-white">
                  {agent.name}
                </h2>
              </div>

              <p className="text-xs text-slate-400 leading-relaxed">{agent.role_summary}</p>
            </div>

            <div className="space-y-2.5 pt-3 border-t border-slate-800/80 text-xs">
              <div>
                <span className="text-slate-400">Current Task: </span>
                <span className="text-slate-200">{agent.current_task}</span>
              </div>
              <div className="p-2.5 rounded-md bg-[#0F172A] border border-slate-800 text-slate-200 leading-relaxed">
                {agent.latest_message}
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono-tabular">
                <span>Updated {formatUtcTime(agent.last_update)}</span>
                <span>
                  Conf {agent.confidence !== null ? `${Math.round(agent.confidence * 100)}%` : 'N/A'} ·{' '}
                  {agent.messages_emitted} msgs
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Recent Agent Activity Timeline & History */}
      <section className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Agent-to-Coordination Communication History
            </h2>
            <p className="text-xs text-slate-400">
              Latest structured outputs emitted by the six agents into the coordination bus
            </p>
          </div>
          <span className="text-xs font-mono-tabular text-slate-400">
            {snapshot.agent_messages.length} buffered messages
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="text-left py-2.5 pr-3 font-medium">Time</th>
                <th className="text-left py-2.5 pr-3 font-medium">Msg ID</th>
                <th className="text-left py-2.5 pr-3 font-medium">Sender</th>
                <th className="text-left py-2.5 pr-3 font-medium">Type</th>
                <th className="text-left py-2.5 pr-3 font-medium">Junction</th>
                <th className="text-right py-2.5 pr-3 font-medium">Confidence</th>
                <th className="text-left py-2.5 font-medium">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {snapshot.agent_messages.slice(0, 12).map((msg) => {
                const summary =
                  typeof msg.payload.recommendation === 'string'
                    ? msg.payload.recommendation
                    : typeof msg.payload.summary === 'string'
                    ? msg.payload.summary
                    : msg.message_type;
                return (
                  <tr key={msg.message_id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 pr-3 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {formatUtcTime(msg.timestamp)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-cyan-300 whitespace-nowrap">
                      {msg.message_id}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-200 whitespace-nowrap">
                      {msg.sender.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-slate-300 whitespace-nowrap">
                      {msg.message_type}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-slate-300 whitespace-nowrap">
                      {msg.intersection_id}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right text-slate-200">
                      {Math.round(msg.confidence * 100)}%
                    </td>
                    <td className="py-2.5 text-slate-300 max-w-md truncate">{summary}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
