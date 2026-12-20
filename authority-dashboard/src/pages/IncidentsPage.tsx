import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type { IncidentCategory, IncidentVerificationStatus, SimulationSnapshot } from '../shared/types.ts';
import { formatUtcTime } from '../components/TrafficHelpers.tsx';

interface IncidentsPageProps {
  snapshot: SimulationSnapshot;
  onTriggerIncident: (intersectionId: string, category: IncidentCategory) => void;
  onUpdateIncident: (id: string, status: IncidentVerificationStatus) => void;
}

const CATEGORIES: IncidentCategory[] = [
  'SUDDEN_SLOWDOWN',
  'POSSIBLE_STALLED_VEHICLE',
  'ROAD_OBSTRUCTION',
  'UNUSUAL_QUEUE_FORMATION',
  'ROAD_CLOSURE',
];

export function IncidentsPage({
  snapshot,
  onTriggerIncident,
  onUpdateIncident,
}: IncidentsPageProps) {
  const [targetJunction, setTargetJunction] = useState(snapshot.intersections[0]?.id ?? '');
  const [category, setCategory] = useState<IncidentCategory>('ROAD_OBSTRUCTION');

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="text-xs text-cyan-400 font-medium">
            Anomaly Detection & Operator Verification
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            Incident Management Center
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Tracks possible traffic anomalies and requires explicit camera/operator verification before confirmation.
          </p>
        </div>

        {/* Trigger Simulated Anomaly Bar */}
        <div className="flex flex-wrap items-center gap-2 bg-[#111827] border border-slate-800 rounded-lg p-2.5">
          <select
            aria-label="Target junction for anomaly"
            value={targetJunction}
            onChange={(e) => setTargetJunction(e.target.value)}
            className="bg-[#0F172A] border border-slate-700 text-xs text-slate-100 rounded px-2.5 py-1.5"
          >
            {snapshot.intersections.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Anomaly category"
            value={category}
            onChange={(e) => setCategory(e.target.value as IncidentCategory)}
            className="bg-[#0F172A] border border-slate-700 text-xs text-slate-100 rounded px-2.5 py-1.5"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onTriggerIncident(targetJunction, category)}
            className="px-3.5 py-1.5 text-xs font-semibold rounded bg-orange-500 text-slate-950 hover:bg-orange-400 whitespace-nowrap"
          >
            Simulate Anomaly
          </button>
        </div>
      </div>

      {/* Explicit Epistemic Caution Notice */}
      <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 flex items-start gap-3 text-xs text-amber-200">
        <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <span>
          <strong>Verification Safeguard:</strong> A detected traffic slowdown or queue anomaly does not automatically establish that an accident has occurred. All alerts start as <em>Unverified Anomaly</em> until confirmed or dismissed.
        </span>
      </div>

      {/* Incidents List */}
      {snapshot.incidents.length === 0 ? (
        <div className="rounded-lg border border-slate-800 bg-[#111827] p-8 text-center space-y-2">
          <div className="text-sm font-medium text-white">No Active Possible Incidents</div>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            All monitored corridors are operating without abnormal speed-drop detections. Use &ldquo;Simulate Anomaly&rdquo; above or Scenario 3 in Demo Mode to inspect the verification workflow.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {snapshot.incidents.map((inc) => (
            <div
              key={inc.id}
              className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
              <div className="space-y-2 max-w-3xl">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <AlertTriangle className="w-4 h-4 text-orange-400 shrink-0" />
                  <span className="font-mono-tabular font-semibold text-white">{inc.id}</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-orange-300 font-medium">
                    {inc.category.replace(/_/g, ' ')}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-200 font-medium">{inc.intersection_name}</span>
                  <span className="text-slate-500">·</span>
                  <span className="font-mono-tabular text-slate-400">
                    Detected {formatUtcTime(inc.detected_at)}
                  </span>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">{inc.description}</p>

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                  <span>Evidence: {inc.evidence_source}</span>
                  <span>·</span>
                  <span>
                    Confidence:{' '}
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(inc.confidence * 100)}%
                    </span>
                  </span>
                  <span>·</span>
                  <span>Origin: {inc.data_origin}</span>
                  <span>·</span>
                  <span
                    className={`font-semibold ${
                      inc.verification_status === 'VERIFIED'
                        ? 'text-red-400'
                        : inc.verification_status === 'RESOLVED'
                        ? 'text-emerald-400'
                        : inc.verification_status === 'FALSE_ALERT'
                        ? 'text-slate-400'
                        : 'text-amber-300'
                    }`}
                  >
                    Status: {inc.verification_status.replace(/_/g, ' ')}
                  </span>
                </div>
              </div>

              {/* Verification Actions */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={inc.verification_status === 'VERIFIED'}
                  onClick={() => onUpdateIncident(inc.id, 'VERIFIED')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20 disabled:opacity-40 inline-flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Mark as Verified
                </button>
                <button
                  type="button"
                  disabled={inc.verification_status === 'FALSE_ALERT'}
                  onClick={() => onUpdateIncident(inc.id, 'FALSE_ALERT')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-[#0F172A] text-slate-300 hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Mark as False Alert
                </button>
                <button
                  type="button"
                  disabled={inc.verification_status === 'RESOLVED'}
                  onClick={() => onUpdateIncident(inc.id, 'RESOLVED')}
                  className="px-3 py-1.5 text-xs font-semibold rounded-md bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
                >
                  Resolve Incident
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
