import React from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { PageId } from '../hooks/useNexusState.ts';
import type { ScenarioId } from '../shared/types.ts';

export interface JudgeStep {
  stepNumber: number;
  title: string;
  narrative: string;
  page: PageId;
  scenario?: ScenarioId;
}

export const JUDGE_DEMO_STEPS: JudgeStep[] = [
  {
    stepNumber: 1,
    title: 'Command Center Overview',
    narrative:
      'NEXUS establishes a single authoritative simulation state for Coimbatore junctions, tracking live vehicle density, active incidents, and six operational AI agents.',
    page: 'overview',
    scenario: 'normal_mixed',
  },
  {
    stepNumber: 2,
    title: 'Indian Mixed-Traffic Intelligence',
    narrative:
      'Unlike lane-strict Western models, NEXUS analyzes non-lane mixed traffic—two-wheelers, auto-rickshaws, buses, cars, and pedestrians—using configurable road-region polygons.',
    page: 'mixed-traffic',
  },
  {
    stepNumber: 3,
    title: 'AI Congestion Prediction',
    narrative:
      'Forecasts 5, 10, and 15-minute traffic density and queue growth using moving-average trend slopes and corridor inflow pressure, explicitly labeling evaluated errors.',
    page: 'prediction',
    scenario: 'peak_hour',
  },
  {
    stepNumber: 4,
    title: 'Six Specialized AI Agents',
    narrative:
      'Six independent agent modules—Monitoring, Prediction, Incident, Safety, Emergency, and Road Context—emit structured JSON messages with confidence and correlation IDs.',
    page: 'agents',
  },
  {
    stepNumber: 5,
    title: 'Conflicting Agent Recommendations',
    narrative:
      'Under peak load, Emergency Coordination requests priority, Prediction wants queue flushing, Safety enforces pedestrian clearance, and Road Context flags downstream blockage.',
    page: 'conflict',
    scenario: 'conflicting_agents',
  },
  {
    stepNumber: 6,
    title: 'Deterministic Safety Constraints',
    narrative:
      'Safety rules are never delegated to an LLM alone. Hard deterministic constraints reject unconditional queue flushing and zero-delay overrides that violate pedestrian safety.',
    page: 'conflict',
  },
  {
    stepNumber: 7,
    title: 'Explainable Final Recommendation',
    narrative:
      'The Coordination Engine ranks feasible actions transparently, generates a human-readable explanation, and requires simulated operator approval.',
    page: 'conflict',
  },
  {
    stepNumber: 8,
    title: 'Strategy Performance Comparison',
    narrative:
      'NEXUS coordination is benchmarked against Fixed-Time and Queue-Responsive baselines across waiting time, pedestrian delay, emergency delay, and throughput.',
    page: 'analytics',
  },
  {
    stepNumber: 9,
    title: 'Switch to Generic Indian City Model',
    narrative:
      'The same six agents, rules, and dashboard seamlessly transfer to a reusable Generic Indian City network with arterial roads, local streets, school zones, and markets.',
    page: 'map',
    scenario: 'generic_city_switch',
  },
];

interface JudgeDemoOverlayProps {
  activeStepIndex: number;
  onStepChange: (nextIndex: number) => void;
  onClose: () => void;
}

export function JudgeDemoOverlay({
  activeStepIndex,
  onStepChange,
  onClose,
}: JudgeDemoOverlayProps) {
  const step = JUDGE_DEMO_STEPS[activeStepIndex];
  const isFirst = activeStepIndex === 0;
  const isLast = activeStepIndex === JUDGE_DEMO_STEPS.length - 1;

  return (
    <div className="rounded-lg border border-cyan-500/40 bg-[#111827] px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2 text-xs text-cyan-400 font-medium">
          <span>Judge Presentation Mode</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">
            Step {step.stepNumber} of {JUDGE_DEMO_STEPS.length}
          </span>
        </div>
        <h2 className="font-display text-base font-semibold text-white">{step.title}</h2>
        <p className="text-xs text-slate-300 leading-relaxed max-w-4xl">{step.narrative}</p>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          disabled={isFirst}
          onClick={() => onStepChange(activeStepIndex - 1)}
          className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Previous
        </button>

        {!isLast ? (
          <button
            type="button"
            onClick={() => onStepChange(activeStepIndex + 1)}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-cyan-500 text-slate-950 hover:bg-cyan-400 inline-flex items-center gap-1 whitespace-nowrap"
          >
            Next Step
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-emerald-500 text-slate-950 hover:bg-emerald-400 whitespace-nowrap"
          >
            Finish Presentation
          </button>
        )}

        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800"
          aria-label="Exit Judge Demo"
          title="Exit Judge Demo"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
