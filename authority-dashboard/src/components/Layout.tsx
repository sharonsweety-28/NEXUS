import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  ChevronLeft,
  ChevronRight,
  Cpu,
  LayoutDashboard,
  Map as MapIcon,
  MessageSquare,
  Play,
  Presentation,
  RotateCcw,
  Scale,
  Siren,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import type { PageId } from '../hooks/useNexusState.ts';
import type { CityId, ScenarioId, SimulationSnapshot } from '../shared/types.ts';
import { formatUtcTime } from './TrafficHelpers.tsx';

interface LayoutProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  snapshot: SimulationSnapshot;
  wsConnected: boolean;
  onSelectCity: (cityId: CityId) => void;
  onRunScenario: (scenario: ScenarioId) => void;
  onResetDemo: () => void;
  onStartJudgeDemo: () => void;
  judgeDemoActive: boolean;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: PageId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Command Center', icon: LayoutDashboard },
  { id: 'map', label: 'Live Traffic Map', icon: MapIcon },
  { id: 'mixed-traffic', label: 'Mixed Traffic & CV', icon: Activity },
  { id: 'prediction', label: 'AI Prediction', icon: TrendingUp },
  { id: 'agents', label: 'Six AI Agents', icon: Bot },
  { id: 'communication', label: 'Agent Bus', icon: MessageSquare },
  { id: 'incidents', label: 'Incident Center', icon: AlertTriangle },
  { id: 'emergency', label: 'Emergency Routing', icon: Siren },
  { id: 'conflict', label: 'Conflict Resolution', icon: Scale },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
];

const DEMO_SCENARIOS: Array<{ id: ScenarioId; title: string; summary: string; targetPage: PageId }> = [
  {
    id: 'normal_mixed',
    title: '1. Normal Mixed Traffic',
    summary: 'Coimbatore baseline flow with 8 Indian vehicle classes.',
    targetPage: 'overview',
  },
  {
    id: 'peak_hour',
    title: '2. Peak-Hour Congestion',
    summary: 'Elevated demand + light rain friction & spillover forecasts.',
    targetPage: 'prediction',
  },
  {
    id: 'road_obstruction',
    title: '3. Possible Road Obstruction',
    summary: 'Unverified anomaly flagged at Gandhipuram Central.',
    targetPage: 'incidents',
  },
  {
    id: 'emergency_vehicle',
    title: '4. Simulated Emergency Vehicle',
    summary: 'Ambulance corridor routed across Coimbatore junctions.',
    targetPage: 'emergency',
  },
  {
    id: 'conflicting_agents',
    title: '5. Conflicting Agent Recommendations',
    summary: 'Emergency + Queue flush vs Pedestrians + Downstream blockage.',
    targetPage: 'conflict',
  },
  {
    id: 'generic_city_switch',
    title: '6. Switch to Generic Indian City',
    summary: 'Loads reusable arterial, local, school & market zone network.',
    targetPage: 'map',
  },
];

export function Layout({
  activePage,
  onNavigate,
  snapshot,
  wsConnected,
  onSelectCity,
  onRunScenario,
  onResetDemo,
  onStartJudgeDemo,
  judgeDemoActive,
  children,
}: LayoutProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [demoMenuOpen, setDemoMenuOpen] = useState(false);

  const healthLabel =
    snapshot.system_health === 'NOMINAL'
      ? 'Nominal'
      : snapshot.system_health === 'ELEVATED_LOAD'
      ? 'Elevated Load'
      : 'Conflict Active';
  const healthColor =
    snapshot.system_health === 'NOMINAL'
      ? 'text-emerald-400'
      : snapshot.system_health === 'ELEVATED_LOAD'
      ? 'text-amber-400'
      : 'text-orange-400';

  return (
    <div className="min-h-screen flex bg-[#0B111E] text-slate-100">
      {/* Collapsible Sidebar */}
      <aside
        className={`shrink-0 border-r border-slate-800/90 bg-[#0F172A] flex flex-col transition-all duration-200 ${
          collapsed ? 'w-[72px]' : 'w-[252px]'
        }`}
      >
        <div className="h-16 px-4 border-b border-slate-800/90 flex items-center justify-between gap-2">
          {!collapsed ? (
            <div className="min-w-0">
              <div className="font-display text-lg font-bold tracking-tight text-white flex items-center gap-2">
                <Cpu className="w-4 h-4 text-cyan-400 shrink-0" />
                <span>NEXUS</span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                Intelligent Multi-Agent Traffic System
              </p>
            </div>
          ) : (
            <Cpu className="w-5 h-5 text-cyan-400 mx-auto" />
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 py-3 px-2.5 space-y-1 overflow-y-auto" aria-label="Primary sections">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-cyan-500/12 text-cyan-300 border border-cyan-500/30'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/70 border border-transparent'
                }`}
                title={collapsed ? item.label : undefined}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-cyan-400' : 'text-slate-400'}`} />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        {!collapsed && (
          <div className="p-3.5 border-t border-slate-800/90 text-[11px] text-slate-400 space-y-1">
            <div className="text-slate-300 font-medium">Data Origin Notice</div>
            <p className="leading-relaxed">
              Simulation sandbox active. Illustrative networks do not connect to live street signals.
            </p>
          </div>
        )}
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Navigation & Operational Context Bar */}
        <header className="h-16 border-b border-slate-800/90 bg-[#0F172A]/95 px-6 flex items-center justify-between gap-4 shrink-0">
          {/* Zone 1: Active City & Operational Metadata */}
          <div className="flex items-center gap-4 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <label htmlFor="city-selector" className="text-xs text-slate-400 whitespace-nowrap">
                Network
              </label>
              <select
                id="city-selector"
                value={snapshot.city.id}
                onChange={(e) => onSelectCity(e.target.value as CityId)}
                className="bg-[#131C2E] border border-slate-700/80 text-slate-100 text-xs font-medium rounded-md px-2.5 py-1.5 focus:outline-none focus:border-cyan-500"
              >
                {snapshot.available_cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="hidden xl:flex items-center gap-2 text-xs text-slate-400 truncate">
              <span className={healthColor}>{healthLabel}</span>
              <span aria-hidden="true">·</span>
              <span className={snapshot.status === 'RUNNING' ? 'text-cyan-400' : 'text-slate-300'}>
                {snapshot.status === 'RUNNING' ? 'Simulation Running' : 'Simulation Paused'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{snapshot.data_source_label}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular text-slate-300">
                {formatUtcTime(snapshot.sim_time_utc)} IST/UTC
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-slate-300 truncate">{snapshot.user_role}</span>
              <span aria-hidden="true">·</span>
              <span className={wsConnected ? 'text-emerald-400' : 'text-amber-400'}>
                {wsConnected ? 'Live Stream' : 'Reconnecting'}
              </span>
            </div>
          </div>

          {/* Zone 2: Demo & Judge Presentation Controls */}
          <div className="flex items-center gap-2.5 shrink-0 relative">
            <button
              type="button"
              onClick={() => setDemoMenuOpen((v) => !v)}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-[#131C2E] text-slate-200 hover:border-cyan-500/60 hover:text-white transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
              DEMO MODE
            </button>

            <button
              type="button"
              onClick={onStartJudgeDemo}
              disabled={judgeDemoActive}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Presentation className="w-3.5 h-3.5" />
              {judgeDemoActive ? 'JUDGE DEMO ACTIVE' : 'START JUDGE DEMO'}
            </button>

            {demoMenuOpen && (
              <div className="absolute right-0 top-11 z-40 w-[360px] rounded-lg border border-slate-700 bg-[#111827] shadow-2xl p-3 space-y-2">
                <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                  <div>
                    <div className="text-xs font-semibold text-white">Prepared Demo Scenarios</div>
                    <div className="text-[11px] text-slate-400">
                      Active: {snapshot.scenario_label}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onResetDemo();
                      setDemoMenuOpen(false);
                    }}
                    className="px-2.5 py-1 text-[11px] font-medium rounded border border-slate-700 text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    RESET DEMO
                  </button>
                </div>

                <div className="space-y-1.5">
                  {DEMO_SCENARIOS.map((sc) => {
                    const active = snapshot.scenario_id === sc.id;
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => {
                          onRunScenario(sc.id);
                          onNavigate(sc.targetPage);
                          setDemoMenuOpen(false);
                        }}
                        className={`w-full text-left p-2.5 rounded-md border transition-colors ${
                          active
                            ? 'bg-cyan-500/10 border-cyan-500/40 text-white'
                            : 'bg-[#0F172A] border-slate-800 text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs font-medium">
                          <span>{sc.title}</span>
                          <Play className="w-3 h-3 text-cyan-400 shrink-0" />
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">{sc.summary}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Secondary compact metadata strip on smaller screens */}
        <div className="xl:hidden px-6 py-2 border-b border-slate-800/80 bg-[#0F172A]/60 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
          <span className={healthColor}>{healthLabel}</span>
          <span>·</span>
          <span>{snapshot.status === 'RUNNING' ? 'Simulation Running' : 'Paused'}</span>
          <span>·</span>
          <span>{snapshot.data_source_label}</span>
          <span>·</span>
          <span className="font-mono-tabular">{formatUtcTime(snapshot.sim_time_utc)}</span>
        </div>

        {/* Main Viewport */}
        <main className="flex-1 p-6 max-w-[1600px] w-full mx-auto space-y-6">
          {children}
        </main>
      </div>
    </div>
  );
}
