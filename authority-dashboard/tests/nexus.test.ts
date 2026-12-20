import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createNexusApp } from '../server.ts';
import { validateAgentMessage } from '../src/server/agents/agents.ts';
import { resolveAgentConflicts } from '../src/server/coordination/conflictEngine.ts';
import { NexusSimulationEngine } from '../src/server/simulation/engine.ts';
import type { AgentMessage, IntersectionState, WeatherState } from '../src/shared/types.ts';

function sampleIntersection(): IntersectionState {
  return {
    id: 'CBE-J01',
    name: 'Gandhipuram Central',
    road_type: 'arterial',
    lat: 11.0183,
    lon: 76.9674,
    map_x: 490,
    map_y: 230,
    lanes: 4,
    has_pedestrian_crossing: true,
    has_bus_stop: true,
    zone_type: 'commercial_transit_hub',
    base_demand: 0.72,
    pedestrian_base: 48,
    vehicle_count: 112,
    counts: {
      two_wheelers: 48,
      cars: 25,
      auto_rickshaws: 20,
      buses: 7,
      trucks: 4,
      vans: 5,
      cycles: 3,
      pedestrians: 54,
    },
    queue_length_m: 68.5,
    occupancy_pct: 79.0,
    density_score: 0.79,
    traffic_level: 'SEVERE',
    avg_speed_kmph: 12.4,
    predicted_level: 'SEVERE',
    predicted_queue_m: 74.0,
    signal_phase: 'NS_GREEN',
    pedestrian_crossing_active: true,
    obstruction_active: true,
    emergency_priority_active: true,
    latest_recommendation: '',
    data_origin: 'SIMULATED',
  };
}

const CLEAR_WEATHER: WeatherState = {
  condition: 'Clear',
  rain_intensity_mm_hr: 0,
  visibility_km: 9.5,
  road_friction_factor: 1.0,
  freshness_seconds: 10,
  observed_at: '2026-12-04T10:00:00.000Z',
  data_origin: 'SIMULATED',
};

test('Agent message validation enforces structured JSON schema', () => {
  const validMsg: AgentMessage = {
    message_id: 'MSG-0001',
    correlation_id: 'EVENT-101',
    sender: 'congestion_prediction_agent',
    receiver: 'coordination_engine',
    message_type: 'CONGESTION_FORECAST',
    timestamp: '2026-12-04T10:00:00.000Z',
    intersection_id: 'CBE-J01',
    priority: 'HIGH',
    confidence: 0.84,
    payload: { horizon_minutes: 10, predicted_level: 'HEAVY', predicted_queue: 28 },
    processing_status: 'PROCESSED',
  };
  assert.equal(validateAgentMessage(validMsg).valid, true);

  const invalidMsg = { ...validMsg, message_id: 'BAD-1', confidence: 1.5 };
  const result = validateAgentMessage(invalidMsg);
  assert.equal(result.valid, false);
  assert.ok(result.errors.length >= 2);
});

test('Safety constraint validation rejects missing/stale Road Safety Agent response', () => {
  const nowMs = Date.parse('2026-12-04T10:05:00.000Z');
  const staleSafety: AgentMessage = {
    message_id: 'MSG-0002',
    correlation_id: 'CORR-1',
    sender: 'road_safety_agent',
    receiver: 'coordination_engine',
    message_type: 'SAFETY_CONSTRAINT_CHECK',
    timestamp: '2026-12-04T10:00:00.000Z', // 5 minutes old -> stale
    intersection_id: 'CBE-J01',
    priority: 'CRITICAL',
    confidence: 0.98,
    payload: { recommendation: 'Pedestrian crossing active' },
    processing_status: 'PROCESSED',
  };

  const decision = resolveAgentConflicts({
    correlationId: 'CORR-1',
    cityId: 'coimbatore',
    intersection: sampleIntersection(),
    downstreamObstructed: false,
    downstreamSegmentName: null,
    weather: CLEAR_WEATHER,
    messages: [staleSafety],
    nowMs,
    freshnessLimitMs: 30_000,
  });

  assert.equal(decision.freshness_verified, false);
  assert.ok(decision.stale_or_missing_agents.includes('road_safety_agent'));
  assert.ok(decision.rejected_actions.some((a) => a.rule_id === 'RULE-SAFE-03'));
  assert.match(decision.final_recommendation, /Fail-Safe/i);
});

test('Conflict resolution handles 4-agent conflict safely and explainably', () => {
  const nowMs = Date.parse('2026-12-04T10:00:10.000Z');
  const ts = '2026-12-04T10:00:05.000Z';
  const msgs: AgentMessage[] = [
    {
      message_id: 'MSG-0101',
      correlation_id: 'CORR-CONF',
      sender: 'congestion_prediction_agent',
      receiver: 'coordination_engine',
      message_type: 'CONGESTION_FORECAST',
      timestamp: ts,
      intersection_id: 'CBE-J01',
      priority: 'HIGH',
      confidence: 0.85,
      payload: { recommendation: 'Flush queue at Gandhipuram Central' },
      processing_status: 'PROCESSED',
    },
    {
      message_id: 'MSG-0102',
      correlation_id: 'CORR-CONF',
      sender: 'emergency_coordination_agent',
      receiver: 'coordination_engine',
      message_type: 'EMERGENCY_CORRIDOR_REQUEST',
      timestamp: ts,
      intersection_id: 'CBE-J01',
      priority: 'CRITICAL',
      confidence: 0.96,
      payload: { emergency_active: true, recommendation: 'Priority corridor required' },
      processing_status: 'PROCESSED',
    },
    {
      message_id: 'MSG-0103',
      correlation_id: 'CORR-CONF',
      sender: 'road_safety_agent',
      receiver: 'coordination_engine',
      message_type: 'SAFETY_CONSTRAINT_CHECK',
      timestamp: ts,
      intersection_id: 'CBE-J01',
      priority: 'CRITICAL',
      confidence: 0.98,
      payload: { recommendation: 'Pedestrian crossing constraint active' },
      processing_status: 'PROCESSED',
    },
    {
      message_id: 'MSG-0104',
      correlation_id: 'CORR-CONF',
      sender: 'road_context_agent',
      receiver: 'coordination_engine',
      message_type: 'DOWNSTREAM_RESTRICTION',
      timestamp: ts,
      intersection_id: 'CBE-J01',
      priority: 'HIGH',
      confidence: 0.91,
      payload: { recommendation: 'Downstream road obstruction reported' },
      processing_status: 'PROCESSED',
    },
  ];

  const decision = resolveAgentConflicts({
    correlationId: 'CORR-CONF',
    cityId: 'coimbatore',
    intersection: sampleIntersection(),
    downstreamObstructed: true,
    downstreamSegmentName: 'Avinashi Rd Central',
    weather: CLEAR_WEATHER,
    messages: msgs,
    nowMs,
  });

  assert.equal(decision.freshness_verified, true);
  assert.ok(decision.conflicts.length >= 2);
  assert.ok(decision.rejected_actions.some((a) => a.action_id === 'ACT-IMMEDIATE-FLUSH'));
  assert.ok(decision.rejected_actions.some((a) => a.action_id === 'ACT-INSTANT-PREEMPT'));
  assert.equal(decision.feasible_actions[0].action_id, 'ACT-SAFE-PREEMPT-DIVERT');
  assert.equal(decision.approval_status, 'PENDING_OPERATOR_APPROVAL');
});

test('Simulation state updates consistently across steps and city switches', () => {
  const engine = new NexusSimulationEngine();
  const initial = engine.getSnapshot();
  assert.equal(initial.city.id, 'coimbatore');
  assert.equal(initial.agents.length, 6);

  engine.stepSimulation();
  engine.stepSimulation();
  const afterSteps = engine.getSnapshot();
  assert.equal(afterSteps.tick, 3);
  assert.ok(afterSteps.prediction_reports[0].evaluation_samples >= 1);

  const switched = engine.applyScenario('generic_city_switch');
  assert.equal(switched.city.id, 'generic_indian_city');
  assert.equal(switched.intersections.length, 7);
});

test('Main REST API endpoints respond cleanly with valid payloads', async () => {
  const { app, stopLoop } = createNexusApp({ enableLoop: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 3000}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { status: string };
    assert.equal(health.status, 'ok');

    const predRes = await fetch(`${baseUrl}/api/prediction/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(predRes.status, 200);
    const predSnap = (await predRes.json()) as { prediction_reports: unknown[] };
    assert.ok(predSnap.prediction_reports.length > 0);

    const conflictRes = await fetch(`${baseUrl}/api/simulation/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'scenario', scenario: 'conflicting_agents' }),
    });
    assert.equal(conflictRes.status, 200);
    const conflictSnap = (await conflictRes.json()) as {
      active_decision: { id: string; conflicts: unknown[] } | null;
    };
    assert.ok(conflictSnap.active_decision);
    assert.ok(conflictSnap.active_decision.conflicts.length >= 1);

    const approveRes = await fetch(
      `${baseUrl}/api/decisions/${encodeURIComponent(conflictSnap.active_decision.id)}/approval`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approved: true }),
      }
    );
    assert.equal(approveRes.status, 200);
    const approvedSnap = (await approveRes.json()) as {
      active_decision: { approval_status: string } | null;
    };
    assert.equal(approvedSnap.active_decision?.approval_status, 'APPROVED_SIMULATED');
  } finally {
    stopLoop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
