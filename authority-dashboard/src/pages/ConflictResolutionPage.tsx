import React from 'react';
import { Check, ShieldCheck, X } from 'lucide-react';
import type { SimulationSnapshot } from '../shared/types.ts';

interface ConflictResolutionPageProps {
  snapshot: SimulationSnapshot;
  onApproveDecision: (decisionId: string, approved: boolean) => void;
  onTriggerConflictDemo: () => void;
}

const PIPELINE_STEPS = [
  '1. Collect Agent Messages',
  '2. Check Freshness',
  '3. Identify Conflicts',
  '4. Apply Hard Safety Rules',
  '5. Evaluate Downstream',
  '6. Rank Feasible Actions',
  '7. Generate Explanation',
  '8. Operator Approval',
];

export function ConflictResolutionPage({
  snapshot,
  onApproveDecision,
  onTriggerConflictDemo,
}: ConflictResolutionPageProps) {
  const decision = snapshot.active_decision;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="text-xs text-cyan-400 font-medium">
            Deterministic Safety Rules + Transparent Utility Ranking
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            AI Decision & Conflict Resolution Center
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Resolves competing agent goals using testable safety constraints—never an unconstrained LLM—and produces a human-readable explanation.
          </p>
        </div>

        <button
          type="button"
          onClick={onTriggerConflictDemo}
          className="px-4 py-2 text-xs font-semibold rounded-md bg-cyan-500 text-slate-950 hover:bg-cyan-400 whitespace-nowrap shrink-0"
        >
          Load 4-Agent Conflict Scenario
        </button>
      </div>

      {/* 8-Step Decision-Flow Pipeline Visualization */}
      <section className="rounded-lg border border-slate-800/90 bg-[#111827] p-4 space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-white">Deterministic Coordination Pipeline</span>
          {decision && (
            <span className="font-mono-tabular text-cyan-300">
              {decision.correlation_id} · Target: {decision.intersection_name}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">
          {PIPELINE_STEPS.map((label, idx) => {
            const isApprovalStep = idx === 7;
            const completed =
              !isApprovalStep ||
              (decision && decision.approval_status !== 'PENDING_OPERATOR_APPROVAL');
            return (
              <div
                key={label}
                className={`p-2.5 rounded-md border text-[11px] font-medium transition-colors ${
                  completed
                    ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                }`}
              >
                {label}
              </div>
            );
          })}
        </div>
      </section>

      {!decision ? (
        <div className="rounded-lg border border-slate-800 bg-[#111827] p-8 text-center text-xs text-slate-400">
          No coordination decision available yet.
        </div>
      ) : (
        <>
          {/* Incoming Agent Recommendations + Freshness Check */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-white">
                  Incoming Agent Recommendations
                </h2>
                <span
                  className={`text-xs font-mono-tabular ${
                    decision.freshness_verified ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {decision.freshness_verified
                    ? 'All Freshness Checks Passed'
                    : `Stale/Missing: ${decision.stale_or_missing_agents.join(', ')}`}
                </span>
              </div>

              <div className="space-y-2.5">
                {decision.incoming_recommendations.map((rec) => (
                  <div
                    key={rec.agent_id}
                    className="p-3 rounded-md bg-[#0F172A] border border-slate-800 space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-100">{rec.agent_name}</span>
                      <span className="font-mono-tabular text-[11px] text-slate-400">
                        Priority {rec.priority} · Conf {Math.round(rec.confidence * 100)}% ·{' '}
                        {rec.fresh ? 'Fresh' : 'Stale'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300">{rec.recommendation}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Conflicting Requirements + Safety Constraints */}
            <div className="lg:col-span-6 space-y-6">
              <div className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-3">
                <h2 className="font-display text-base font-semibold text-white">
                  Identified Conflicts ({decision.conflicts.length})
                </h2>
                {decision.conflicts.length === 0 ? (
                  <div className="p-3 rounded-md bg-[#0F172A] border border-slate-800 text-xs text-slate-400">
                    No direct agent conflicts detected in this tick. Click &ldquo;Load 4-Agent Conflict Scenario&rdquo; above to demonstrate multi-agent conflict resolution.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {decision.conflicts.map((c) => (
                      <div
                        key={c.conflict_id}
                        className="p-3 rounded-md bg-orange-500/10 border border-orange-500/35 space-y-1"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-orange-200">
                            {c.between[0]} vs {c.between[1]}
                          </span>
                          <span className="font-mono-tabular text-[11px] text-orange-300">
                            {c.severity}
                          </span>
                        </div>
                        <p className="text-xs text-slate-200 leading-relaxed">{c.description}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <h2 className="font-display text-base font-semibold text-white">
                    Deterministic Safety Constraints
                  </h2>
                </div>
                <div className="space-y-2">
                  {decision.safety_constraints.map((rule) => (
                    <div
                      key={rule.rule_id}
                      className="p-3 rounded-md bg-[#0F172A] border border-slate-800 space-y-1"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-white">
                          <span className="font-mono-tabular text-cyan-300 mr-2">{rule.rule_id}</span>
                          {rule.rule_name}
                        </span>
                        <span
                          className={`font-mono-tabular text-[11px] ${
                            rule.status === 'ENFORCED' ? 'text-amber-300' : 'text-emerald-400'
                          }`}
                        >
                          {rule.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">{rule.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Feasible vs Rejected Actions */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-3">
              <h2 className="font-display text-base font-semibold text-white">
                Ranked Feasible Actions
              </h2>
              <div className="space-y-2.5">
                {decision.feasible_actions.map((act, idx) => (
                  <div
                    key={act.action_id}
                    className={`p-3.5 rounded-md border space-y-1 ${
                      idx === 0
                        ? 'bg-cyan-500/10 border-cyan-500/40'
                        : 'bg-[#0F172A] border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">
                        #{idx + 1} · {act.title}
                      </span>
                      <span className="font-mono-tabular text-cyan-300">
                        Score {act.utility_score}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Proposed by {act.proposed_by.replace(/_/g, ' ')} · Est. wait delta{' '}
                      <span className="font-mono-tabular">{act.expected_wait_delta_pct}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6 rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-3">
              <h2 className="font-display text-base font-semibold text-white">
                Rejected Actions & Safety Reasons
              </h2>
              {decision.rejected_actions.length === 0 ? (
                <div className="text-xs text-slate-400">No actions rejected under current conditions.</div>
              ) : (
                <div className="space-y-2.5">
                  {decision.rejected_actions.map((act) => (
                    <div
                      key={act.action_id}
                      className="p-3.5 rounded-md bg-red-500/8 border border-red-500/30 space-y-1"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-red-200">{act.title}</span>
                        {act.rule_id && (
                          <span className="font-mono-tabular text-[11px] text-red-300">
                            {act.rule_id}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-300">{act.rejection_reason}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Final Explainable Recommendation + Operator Approval */}
          <section className="rounded-lg border border-cyan-500/40 bg-[#111827] p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2 max-w-4xl">
              <div className="text-xs font-medium text-cyan-400">
                Final Explainable Recommendation · Approval:{' '}
                {decision.approval_status.replace(/_/g, ' ')}
              </div>
              <h2 className="font-display text-xl font-bold text-white">
                {decision.final_recommendation}
              </h2>
              <p className="text-sm text-slate-200 leading-relaxed">{decision.explanation}</p>
              <div className="text-xs text-emerald-300 pt-1">
                Expected Impact: {decision.expected_impact}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onApproveDecision(decision.id, true)}
                className="px-4 py-2.5 text-xs font-semibold rounded-md bg-emerald-500 text-slate-950 hover:bg-emerald-400 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Check className="w-4 h-4" />
                Approve (Simulated)
              </button>
              <button
                type="button"
                onClick={() => onApproveDecision(decision.id, false)}
                className="px-4 py-2.5 text-xs font-medium rounded-md border border-slate-700 bg-[#0F172A] text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <X className="w-4 h-4" />
                Reject Recommendation
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
