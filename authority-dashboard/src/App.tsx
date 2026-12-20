/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from 'react';
import { JUDGE_DEMO_STEPS, JudgeDemoOverlay } from './components/JudgeDemoOverlay.tsx';
import { Layout } from './components/Layout.tsx';
import { useNexusState, type PageId } from './hooks/useNexusState.ts';
import { AgentsPage } from './pages/AgentsPage.tsx';
import { AnalyticsPage } from './pages/AnalyticsPage.tsx';
import { CommunicationPage } from './pages/CommunicationPage.tsx';
import { ConflictResolutionPage } from './pages/ConflictResolutionPage.tsx';
import { EmergencyPage } from './pages/EmergencyPage.tsx';
import { IncidentsPage } from './pages/IncidentsPage.tsx';
import { MixedTrafficPage } from './pages/MixedTrafficPage.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { PredictionPage } from './pages/PredictionPage.tsx';
import { TrafficMapPage } from './pages/TrafficMapPage.tsx';

export default function App() {
  const [activePage, setActivePage] = useState<PageId>('overview');
  const [judgeStepIdx, setJudgeStepIdx] = useState<number | null>(null);

  const {
    snapshot,
    loading,
    error,
    wsConnected,
    startSimulation,
    pauseSimulation,
    resetSimulation,
    setSpeed,
    selectCity,
    runScenario,
    runPrediction,
    triggerIncident,
    updateIncident,
    createEmergency,
    approveDecision,
    setWeather,
  } = useNexusState();

  const handleStartJudgeDemo = () => {
    setJudgeStepIdx(0);
    const first = JUDGE_DEMO_STEPS[0];
    setActivePage(first.page);
    if (first.scenario) {
      runScenario(first.scenario);
    }
  };

  const handleJudgeStepChange = (nextIdx: number) => {
    const step = JUDGE_DEMO_STEPS[nextIdx];
    if (!step) return;
    setJudgeStepIdx(nextIdx);
    setActivePage(step.page);
    if (step.scenario) {
      runScenario(step.scenario);
    }
  };

  if (loading && !snapshot) {
    return (
      <div className="min-h-screen bg-[#0B111E] text-slate-200 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="font-display text-xl font-bold text-white">NEXUS</div>
          <p className="text-xs text-slate-400">Connecting to simulation and multi-agent coordination engine...</p>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="min-h-screen bg-[#0B111E] text-slate-200 flex items-center justify-center p-6">
        <div className="rounded-lg border border-red-500/40 bg-[#111827] p-6 max-w-md space-y-3">
          <div className="font-display text-lg font-bold text-white">Backend Connection Unavailable</div>
          <p className="text-xs text-slate-300">{error ?? 'Could not reach NEXUS API.'}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 text-xs font-semibold rounded-md bg-cyan-500 text-slate-950"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <Layout
      activePage={activePage}
      onNavigate={setActivePage}
      snapshot={snapshot}
      wsConnected={wsConnected}
      onSelectCity={selectCity}
      onRunScenario={runScenario}
      onResetDemo={() => {
        setJudgeStepIdx(null);
        resetSimulation('normal_mixed', 'coimbatore');
        setActivePage('overview');
      }}
      onStartJudgeDemo={handleStartJudgeDemo}
      judgeDemoActive={judgeStepIdx !== null}
    >
      {judgeStepIdx !== null && (
        <JudgeDemoOverlay
          activeStepIndex={judgeStepIdx}
          onStepChange={handleJudgeStepChange}
          onClose={() => setJudgeStepIdx(null)}
        />
      )}

      {activePage === 'overview' && (
        <OverviewPage
          snapshot={snapshot}
          onStart={startSimulation}
          onPause={pauseSimulation}
          onReset={() => resetSimulation(snapshot.scenario_id, snapshot.city.id)}
          onSetSpeed={setSpeed}
          onSetWeather={setWeather}
          onNavigate={setActivePage}
        />
      )}

      {activePage === 'map' && <TrafficMapPage snapshot={snapshot} />}
      {activePage === 'mixed-traffic' && <MixedTrafficPage snapshot={snapshot} />}
      {activePage === 'prediction' && (
        <PredictionPage snapshot={snapshot} onRunPrediction={runPrediction} />
      )}
      {activePage === 'agents' && <AgentsPage snapshot={snapshot} />}
      {activePage === 'communication' && <CommunicationPage snapshot={snapshot} />}
      {activePage === 'incidents' && (
        <IncidentsPage
          snapshot={snapshot}
          onTriggerIncident={triggerIncident}
          onUpdateIncident={updateIncident}
        />
      )}
      {activePage === 'emergency' && (
        <EmergencyPage snapshot={snapshot} onCreateEmergency={createEmergency} />
      )}
      {activePage === 'conflict' && (
        <ConflictResolutionPage
          snapshot={snapshot}
          onApproveDecision={approveDecision}
          onTriggerConflictDemo={() => runScenario('conflicting_agents')}
        />
      )}
      {activePage === 'analytics' && <AnalyticsPage snapshot={snapshot} />}
    </Layout>
  );
}
