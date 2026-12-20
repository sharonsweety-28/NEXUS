import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CityId,
  EmergencyRequest,
  IncidentCategory,
  IncidentVerificationStatus,
  ScenarioId,
  SimulationSnapshot,
  WeatherState,
} from '../shared/types.ts';

export type PageId =
  | 'overview'
  | 'map'
  | 'mixed-traffic'
  | 'prediction'
  | 'agents'
  | 'communication'
  | 'incidents'
  | 'emergency'
  | 'conflict'
  | 'analytics';

export function useNexusState() {
  const [snapshot, setSnapshot] = useState<SimulationSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const fetchInitial = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as SimulationSnapshot;
      setSnapshot(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect to NEXUS backend');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchInitial();

    let reconnectTimer: number | null = null;
    let disposed = false;

    function connectWs() {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/live`);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        setError(null);
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'snapshot:init' || msg.type === 'snapshot:update') {
            setSnapshot(msg.payload as SimulationSnapshot);
            setLoading(false);
          }
        } catch {
          // Ignore malformed ws frame
        }
      };
      ws.onclose = () => {
        setWsConnected(false);
        if (!disposed) {
          reconnectTimer = window.setTimeout(connectWs, 2000);
        }
      };
      ws.onerror = () => {
        setWsConnected(false);
      };
    }

    connectWs();

    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [fetchInitial]);

  const postControl = useCallback(async (body: Record<string, unknown>) => {
    try {
      const res = await fetch('/api/simulation/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`Control request failed (${res.status})`);
      const data = (await res.json()) as SimulationSnapshot;
      setSnapshot(data);
      return data;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Control request failed');
      return null;
    }
  }, []);

  const startSimulation = useCallback(() => postControl({ action: 'start' }), [postControl]);
  const pauseSimulation = useCallback(() => postControl({ action: 'pause' }), [postControl]);
  const resetSimulation = useCallback(
    (scenario?: ScenarioId, cityId?: CityId) => postControl({ action: 'reset', scenario, cityId }),
    [postControl]
  );
  const setSpeed = useCallback((speed: number) => postControl({ action: 'speed', speed }), [postControl]);
  const selectCity = useCallback((cityId: CityId) => postControl({ action: 'city', cityId }), [postControl]);
  const runScenario = useCallback((scenario: ScenarioId) => postControl({ action: 'scenario', scenario }), [postControl]);

  const runPrediction = useCallback(async (intersectionId?: string) => {
    const res = await fetch('/api/prediction/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intersectionId }),
    });
    if (res.ok) {
      const data = (await res.json()) as SimulationSnapshot;
      setSnapshot(data);
    }
  }, []);

  const triggerIncident = useCallback(async (intersectionId: string, category: IncidentCategory) => {
    const res = await fetch('/api/incidents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intersectionId, category }),
    });
    if (res.ok) {
      const data = (await res.json()) as SimulationSnapshot;
      setSnapshot(data);
    }
  }, []);

  const updateIncident = useCallback(async (id: string, status: IncidentVerificationStatus) => {
    const res = await fetch(`/api/incidents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      const data = (await res.json()) as SimulationSnapshot;
      setSnapshot(data);
    }
  }, []);

  const createEmergency = useCallback(
    async (
      emergencyType: EmergencyRequest['emergency_type'],
      originId: string,
      destinationId: string,
      verificationStatus: EmergencyRequest['verification_status']
    ) => {
      const res = await fetch('/api/emergencies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emergencyType, originId, destinationId, verificationStatus }),
      });
      if (res.ok) {
        const data = (await res.json()) as SimulationSnapshot;
        setSnapshot(data);
      }
    },
    []
  );

  const approveDecision = useCallback(async (decisionId: string, approved: boolean) => {
    const res = await fetch(`/api/decisions/${encodeURIComponent(decisionId)}/approval`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approved }),
    });
    if (res.ok) {
      const data = (await res.json()) as SimulationSnapshot;
      setSnapshot(data);
    }
  }, []);

  const setWeather = useCallback(async (condition: WeatherState['condition']) => {
    const res = await fetch('/api/weather', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ condition }),
    });
    if (res.ok) {
      const data = (await res.json()) as SimulationSnapshot;
      setSnapshot(data);
    }
  }, []);

  return {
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
  };
}
