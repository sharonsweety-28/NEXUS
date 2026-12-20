import React, { useState } from 'react';
import { ShieldAlert, Siren } from 'lucide-react';
import type { EmergencyRequest, SimulationSnapshot } from '../shared/types.ts';

interface EmergencyPageProps {
  snapshot: SimulationSnapshot;
  onCreateEmergency: (
    emergencyType: EmergencyRequest['emergency_type'],
    originId: string,
    destinationId: string,
    verificationStatus: EmergencyRequest['verification_status']
  ) => void;
}

export function EmergencyPage({ snapshot, onCreateEmergency }: EmergencyPageProps) {
  const firstId = snapshot.intersections[0]?.id ?? '';
  const lastId = snapshot.intersections[snapshot.intersections.length - 1]?.id ?? '';

  const [emergencyType, setEmergencyType] = useState<EmergencyRequest['emergency_type']>('AMBULANCE');
  const [originId, setOriginId] = useState(firstId);
  const [destId, setDestId] = useState(lastId);
  const [verification, setVerification] =
    useState<EmergencyRequest['verification_status']>('VERIFIED_SIMULATED');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!originId || !destId || originId === destId) return;
    onCreateEmergency(emergencyType, originId, destId, verification);
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs text-cyan-400 font-medium">
          Simulation-Only Corridor Preemption
        </div>
        <h1 className="font-display text-2xl font-bold text-white">
          Emergency Coordination Module
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Dispatches simulated emergency vehicles, computes congestion-aware routes, and enforces Road Safety Agent clearance rules.
        </p>
      </div>

      {/* Mandatory Safety Disclaimer */}
      <div className="rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-4 py-3 flex items-center gap-3 text-xs text-cyan-200">
        <ShieldAlert className="w-4 h-4 text-cyan-400 shrink-0" />
        <span>
          <strong>Simulation Boundary:</strong> This module operates strictly inside the NEXUS digital sandbox and never connects to or controls real public traffic signals.
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Create Simulated Emergency Request Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-4 rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-white">
            Create Simulated Emergency Request
          </h2>

          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <label htmlFor="emg-type" className="block text-slate-300">
                Emergency Type
              </label>
              <select
                id="emg-type"
                value={emergencyType}
                onChange={(e) => setEmergencyType(e.target.value as EmergencyRequest['emergency_type'])}
                className="w-full bg-[#0F172A] border border-slate-700 rounded-md px-3 py-2 text-slate-100"
              >
                <option value="AMBULANCE">Ambulance (ALS)</option>
                <option value="FIRE_TENDER">Fire Tender</option>
                <option value="TRAUMA_CONVOY">Trauma Convoy</option>
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="emg-origin" className="block text-slate-300">
                Origin Junction
              </label>
              <select
                id="emg-origin"
                value={originId}
                onChange={(e) => setOriginId(e.target.value)}
                className="w-full bg-[#0F172A] border border-slate-700 rounded-md px-3 py-2 text-slate-100"
              >
                {snapshot.intersections.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="emg-dest" className="block text-slate-300">
                Destination Junction
              </label>
              <select
                id="emg-dest"
                value={destId}
                onChange={(e) => setDestId(e.target.value)}
                className="w-full bg-[#0F172A] border border-slate-700 rounded-md px-3 py-2 text-slate-100"
              >
                {snapshot.intersections.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="emg-verif" className="block text-slate-300">
                Verification Status
              </label>
              <select
                id="emg-verif"
                value={verification}
                onChange={(e) =>
                  setVerification(e.target.value as EmergencyRequest['verification_status'])
                }
                className="w-full bg-[#0F172A] border border-slate-700 rounded-md px-3 py-2 text-slate-100"
              >
                <option value="VERIFIED_SIMULATED">Verified (Simulated Dispatch)</option>
                <option value="PENDING_VERIFICATION">Pending Verification (Safety Hold)</option>
              </select>
            </div>
          </div>

          {originId === destId && (
            <p className="text-[11px] text-amber-300">
              Select distinct origin and destination junctions.
            </p>
          )}

          <button
            type="submit"
            disabled={originId === destId}
            className="w-full py-2.5 text-xs font-semibold rounded-md bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 inline-flex items-center justify-center gap-2"
          >
            <Siren className="w-4 h-4" />
            Dispatch Simulated Emergency Corridor
          </button>
        </form>

        {/* Active & Historical Emergency Requests */}
        <div className="lg:col-span-8 space-y-4">
          {snapshot.emergencies.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-[#111827] p-8 text-center space-y-2">
              <div className="text-sm font-medium text-white">No Simulated Emergency Requests</div>
              <p className="text-xs text-slate-400">
                Create a request using the form on the left or run Scenario 4 in Demo Mode.
              </p>
            </div>
          ) : (
            snapshot.emergencies.map((em) => (
              <div
                key={em.id}
                className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div>
                    <div className="text-xs font-mono-tabular text-cyan-300">
                      {em.id} · {em.emergency_type.replace(/_/g, ' ')} · {em.verification_status.replace(/_/g, ' ')}
                    </div>
                    <h3 className="font-display text-base font-semibold text-white mt-0.5">
                      {em.origin_name} -&gt; {em.destination_name}
                    </h3>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-semibold text-emerald-400">
                      {em.request_status.replace(/_/g, ' ')}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-400">
                      Progress: {em.progress_pct.toFixed(0)}%
                    </div>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs text-slate-400">
                    <span>Corridor Route ({em.route_intersection_names.length} junctions)</span>
                    <span className="font-mono-tabular text-cyan-300">
                      Current: {em.current_intersection_id}
                    </span>
                  </div>
                  <div className="h-2 bg-slate-800 rounded-xs overflow-hidden">
                    <div
                      className="h-full bg-cyan-400 transition-all duration-300"
                      style={{ width: `${em.progress_pct}%` }}
                    />
                  </div>
                  <div className="text-xs text-slate-200 pt-1">
                    {em.route_intersection_names.join(' -> ')}
                  </div>
                </div>

                {/* Safety Checks & Coordination Recommendation */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                  <div className="p-3.5 rounded-md bg-[#0F172A] border border-slate-800 space-y-1.5">
                    <div className="text-xs font-semibold text-emerald-400">
                      Road Safety Agent Checks
                    </div>
                    <ul className="space-y-1 text-[11px] text-slate-300">
                      {em.safety_checks.map((chk, idx) => (
                        <li key={idx}>· {chk}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-md bg-[#0F172A] border border-slate-800 space-y-1.5">
                    <div className="text-xs font-semibold text-cyan-300">
                      Coordination Engine Recommendation
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {em.coordination_recommendation}
                    </p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
