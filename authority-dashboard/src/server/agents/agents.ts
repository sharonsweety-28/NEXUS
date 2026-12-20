import type {
  AgentId,
  AgentMessage,
  AgentStatusCard,
  EmergencyRequest,
  IncidentRecord,
  IntersectionState,
  PredictionReport,
  RoadSegmentState,
  WeatherState,
} from '../../shared/types.ts';

let msgSequence = 100;

export function nextMessageId(): string {
  msgSequence += 1;
  return `MSG-${String(msgSequence).padStart(4, '0')}`;
}

export function validateAgentMessage(msg: AgentMessage): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!msg.message_id || !msg.message_id.startsWith('MSG-')) {
    errors.push('message_id must start with MSG-');
  }
  if (!msg.correlation_id) errors.push('correlation_id is required');
  if (!msg.sender) errors.push('sender is required');
  if (!msg.receiver) errors.push('receiver is required');
  if (!msg.message_type) errors.push('message_type is required');
  if (!msg.timestamp || Number.isNaN(Date.parse(msg.timestamp))) {
    errors.push('timestamp must be valid ISO-8601 UTC string');
  }
  if (typeof msg.confidence !== 'number' || msg.confidence < 0 || msg.confidence > 1) {
    errors.push('confidence must be within [0, 1]');
  }
  if (!msg.payload || typeof msg.payload !== 'object') {
    errors.push('payload must be a JSON object');
  }
  return { valid: errors.length === 0, errors };
}

export function findShortestRoute(
  originId: string,
  destId: string,
  segments: RoadSegmentState[]
): string[] {
  if (originId === destId) return [originId];
  const adj = new Map<string, Array<{ to: string; weight: number }>>();
  for (const seg of segments) {
    const congestionFactor = 1 + seg.density_score * 2 + (seg.obstruction_active ? 4 : 0);
    const weight = seg.length_m * congestionFactor;
    if (!adj.has(seg.from)) adj.set(seg.from, []);
    if (!adj.has(seg.to)) adj.set(seg.to, []);
    adj.get(seg.from)!.push({ to: seg.to, weight });
    adj.get(seg.to)!.push({ to: seg.from, weight });
  }

  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const visited = new Set<string>();
  const queue: string[] = [originId];
  dist.set(originId, 0);
  prev.set(originId, null);

  while (queue.length > 0) {
    queue.sort((a, b) => (dist.get(a) ?? Infinity) - (dist.get(b) ?? Infinity));
    const u = queue.shift()!;
    if (visited.has(u)) continue;
    visited.add(u);
    if (u === destId) break;

    for (const edge of adj.get(u) ?? []) {
      const alt = (dist.get(u) ?? Infinity) + edge.weight;
      if (alt < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, alt);
        prev.set(edge.to, u);
        queue.push(edge.to);
      }
    }
  }

  const path: string[] = [];
  let curr: string | null = destId;
  while (curr) {
    path.unshift(curr);
    curr = prev.get(curr) ?? null;
  }
  return path[0] === originId ? path : [originId, destId];
}

export interface AgentCycleContext {
  correlationId: string;
  nowIso: string;
  focusIntersection: IntersectionState;
  intersections: IntersectionState[];
  segments: RoadSegmentState[];
  predictions: PredictionReport[];
  incidents: IncidentRecord[];
  emergencies: EmergencyRequest[];
  weather: WeatherState;
  previousMessageCounts: Record<AgentId, number>;
}

export interface AgentCycleOutput {
  agents: AgentStatusCard[];
  messages: AgentMessage[];
}

export function runSixAgentsCycle(ctx: AgentCycleContext): AgentCycleOutput {
  const focus = ctx.focusIntersection;
  const focusPred =
    ctx.predictions.find((p) => p.intersection_id === focus.id) ?? ctx.predictions[0];
  const h10 = focusPred?.horizons.find((h) => h.horizon_minutes === 10) ?? focusPred?.horizons[0];
  const activeIncidents = ctx.incidents.filter(
    (i) => i.verification_status === 'UNVERIFIED_ANOMALY' || i.verification_status === 'VERIFIED'
  );
  const activeEmergency = ctx.emergencies.find((e) => e.request_status !== 'COMPLETED');
  const downstreamObstructed =
    focus.obstruction_active ||
    ctx.segments.some(
      (s) => (s.from === focus.id || s.to === focus.id) && s.obstruction_active
    );

  // 1. Traffic Monitoring Agent
  const monMsg: AgentMessage = {
    message_id: nextMessageId(),
    correlation_id: ctx.correlationId,
    sender: 'traffic_monitoring_agent',
    receiver: 'coordination_engine',
    message_type: 'TRAFFIC_STATE_OBSERVATION',
    timestamp: ctx.nowIso,
    intersection_id: focus.id,
    priority: focus.density_score >= 0.7 ? 'HIGH' : 'MEDIUM',
    confidence: 0.94,
    payload: {
      vehicle_count: focus.vehicle_count,
      queue_length_m: focus.queue_length_m,
      occupancy_pct: focus.occupancy_pct,
      two_wheelers: focus.counts.two_wheelers,
      auto_rickshaws: focus.counts.auto_rickshaws,
      recommendation:
        focus.queue_length_m >= 42
          ? `Balance signal phase (+10s) to drain ${focus.queue_length_m.toFixed(0)}m queue at ${focus.name}.`
          : `Maintain balanced mixed-traffic phase at ${focus.name}.`,
    },
    processing_status: 'PROCESSED',
  };

  // 2. Congestion Prediction Agent
  const predMsg: AgentMessage = {
    message_id: nextMessageId(),
    correlation_id: ctx.correlationId,
    sender: 'congestion_prediction_agent',
    receiver: 'coordination_engine',
    message_type: 'CONGESTION_FORECAST',
    timestamp: ctx.nowIso,
    intersection_id: focus.id,
    priority: h10 && (h10.predicted_level === 'HEAVY' || h10.predicted_level === 'SEVERE') ? 'HIGH' : 'MEDIUM',
    confidence: h10 ? h10.confidence : 0.82,
    payload: {
      horizon_minutes: 10,
      predicted_level: h10 ? h10.predicted_level : focus.predicted_level,
      predicted_queue_m: h10 ? h10.predicted_queue_m : focus.predicted_queue_m,
      propagation_warning: focusPred?.propagation_warning ?? false,
      recommendation:
        h10 && h10.predicted_density >= 0.62
          ? `Recommend reducing queue at ${focus.name}; ${h10.predicted_level} congestion predicted within 10 minutes.`
          : `Nominal flow projected for ${focus.name} over next 10 minutes.`,
    },
    processing_status: 'PROCESSED',
  };

  // 3. Incident Detection Agent
  const focusIncident = activeIncidents.find((i) => i.intersection_id === focus.id) ?? activeIncidents[0];
  const incMsg: AgentMessage = {
    message_id: nextMessageId(),
    correlation_id: ctx.correlationId,
    sender: 'incident_detection_agent',
    receiver: 'coordination_engine',
    message_type: focusIncident ? 'POSSIBLE_INCIDENT_ALERT' : 'ANOMALY_SCAN_CLEAR',
    timestamp: ctx.nowIso,
    intersection_id: focusIncident ? focusIncident.intersection_id : focus.id,
    priority: focusIncident ? 'HIGH' : 'LOW',
    confidence: focusIncident ? focusIncident.confidence : 0.9,
    payload: {
      incident_id: focusIncident?.id ?? null,
      category: focusIncident?.category ?? null,
      verification_status: focusIncident?.verification_status ?? 'NONE',
      note: 'Detected anomaly does not establish a confirmed accident without operator/camera verification.',
      summary: focusIncident
        ? `Possible ${focusIncident.category.toLowerCase().replace(/_/g, ' ')} detected at ${focusIncident.intersection_name} (${focusIncident.verification_status}).`
        : `No abnormal speed-drop anomalies across ${ctx.intersections.length} monitored junctions.`,
    },
    processing_status: 'PROCESSED',
  };

  // 4. Road Safety Agent
  const pedActive = focus.pedestrian_crossing_active || focus.counts.pedestrians >= 25;
  const safetyMsg: AgentMessage = {
    message_id: nextMessageId(),
    correlation_id: ctx.correlationId,
    sender: 'road_safety_agent',
    receiver: 'coordination_engine',
    message_type: 'SAFETY_CONSTRAINT_CHECK',
    timestamp: ctx.nowIso,
    intersection_id: focus.id,
    priority: pedActive ? 'CRITICAL' : 'MEDIUM',
    confidence: 0.98,
    payload: {
      pedestrians_present: focus.counts.pedestrians,
      pedestrian_constraint_active: pedActive,
      wet_road_buffer_required: ctx.weather.rain_intensity_mm_hr >= 5,
      recommendation: pedActive
        ? `Pedestrian crossing constraint active at ${focus.name} (${focus.counts.pedestrians} pedestrians). Protected clearance required.`
        : `Pedestrian safety envelope clear at ${focus.name}; standard intergreen rules enforced.`,
    },
    processing_status: 'PROCESSED',
  };

  // 5. Emergency Coordination Agent
  const emergencyAtFocus =
    activeEmergency && activeEmergency.route_intersection_ids.includes(focus.id);
  const emergMsg: AgentMessage = {
    message_id: nextMessageId(),
    correlation_id: ctx.correlationId,
    sender: 'emergency_coordination_agent',
    receiver: 'coordination_engine',
    message_type: activeEmergency ? 'EMERGENCY_CORRIDOR_REQUEST' : 'EMERGENCY_STANDBY',
    timestamp: ctx.nowIso,
    intersection_id: activeEmergency ? activeEmergency.current_intersection_id : focus.id,
    priority: activeEmergency ? 'CRITICAL' : 'LOW',
    confidence: activeEmergency ? 0.96 : 0.99,
    payload: {
      emergency_active: Boolean(emergencyAtFocus || activeEmergency),
      request_id: activeEmergency?.id ?? null,
      emergency_type: activeEmergency?.emergency_type ?? null,
      route_ids: activeEmergency?.route_intersection_ids ?? [],
      progress_pct: activeEmergency?.progress_pct ?? 0,
      recommendation: activeEmergency
        ? `Verified simulated ${activeEmergency.emergency_type.toLowerCase().replace(/_/g, ' ')} requires priority corridor through ${focus.name}.`
        : 'No active simulated emergency requests in corridor queue.',
    },
    processing_status: 'PROCESSED',
  };

  // 6. Road Context Agent
  const contextFresh = ctx.weather.freshness_seconds <= 300;
  const ctxMsg: AgentMessage = {
    message_id: nextMessageId(),
    correlation_id: ctx.correlationId,
    sender: 'road_context_agent',
    receiver: 'coordination_engine',
    message_type: downstreamObstructed ? 'DOWNSTREAM_RESTRICTION' : 'CONTEXT_TELEMETRY_UPDATE',
    timestamp: ctx.nowIso,
    intersection_id: focus.id,
    priority: downstreamObstructed || ctx.weather.rain_intensity_mm_hr >= 5 ? 'HIGH' : 'LOW',
    confidence: contextFresh ? 0.91 : 0.65,
    payload: {
      weather_condition: ctx.weather.condition,
      rain_intensity_mm_hr: ctx.weather.rain_intensity_mm_hr,
      road_friction_factor: ctx.weather.road_friction_factor,
      external_data_freshness_s: ctx.weather.freshness_seconds,
      downstream_obstructed: downstreamObstructed,
      recommendation: downstreamObstructed
        ? `Downstream road obstruction reported near ${focus.name}; avoid unconditional upstream queue flush.`
        : `Weather ${ctx.weather.condition} (${ctx.weather.rain_intensity_mm_hr.toFixed(1)} mm/hr); external context fresh (${ctx.weather.freshness_seconds}s).`,
    },
    processing_status: 'PROCESSED',
  };

  const messages = [monMsg, predMsg, incMsg, safetyMsg, emergMsg, ctxMsg];

  const agents: AgentStatusCard[] = [
    {
      id: 'traffic_monitoring_agent',
      name: 'Traffic Monitoring Agent',
      role_summary: 'Mixed-traffic counts, PCU density, road occupancy & queue length estimation.',
      status: 'ACTIVE',
      current_task: `Aggregating 8-class counts at ${focus.name}`,
      latest_message: String(monMsg.payload.recommendation),
      last_update: ctx.nowIso,
      confidence: monMsg.confidence,
      messages_emitted: (ctx.previousMessageCounts.traffic_monitoring_agent ?? 0) + 1,
    },
    {
      id: 'congestion_prediction_agent',
      name: 'Congestion Prediction Agent',
      role_summary: '5/10/15-min density forecasts, queue growth & downstream spillover warnings.',
      status: 'ACTIVE',
      current_task: `Forecasting 5/10/15m horizons (${ctx.intersections.length} junctions)`,
      latest_message: String(predMsg.payload.recommendation),
      last_update: ctx.nowIso,
      confidence: predMsg.confidence,
      messages_emitted: (ctx.previousMessageCounts.congestion_prediction_agent ?? 0) + 1,
    },
    {
      id: 'incident_detection_agent',
      name: 'Incident Detection Agent',
      role_summary: 'Detects sudden slowdowns, unusual queue surges & possible obstructions.',
      status: 'ACTIVE',
      current_task: focusIncident ? `Tracking ${focusIncident.id}` : 'Scanning speed/queue anomalies',
      latest_message: String(incMsg.payload.summary),
      last_update: ctx.nowIso,
      confidence: incMsg.confidence,
      messages_emitted: (ctx.previousMessageCounts.incident_detection_agent ?? 0) + 1,
    },
    {
      id: 'road_safety_agent',
      name: 'Road Safety Agent',
      role_summary: 'Enforces pedestrian crossing windows, wet-braking buffers & hard constraints.',
      status: 'ACTIVE',
      current_task: pedActive ? `Enforcing ped clearance at ${focus.name}` : 'Validating safety envelopes',
      latest_message: String(safetyMsg.payload.recommendation),
      last_update: ctx.nowIso,
      confidence: safetyMsg.confidence,
      messages_emitted: (ctx.previousMessageCounts.road_safety_agent ?? 0) + 1,
    },
    {
      id: 'emergency_coordination_agent',
      name: 'Emergency Coordination Agent',
      role_summary: 'Plans simulated emergency corridors, requests priority & tracks route progress.',
      status: 'ACTIVE',
      current_task: activeEmergency
        ? `Routing ${activeEmergency.emergency_type} (${activeEmergency.progress_pct.toFixed(0)}%)`
        : 'Monitoring emergency dispatch queue',
      latest_message: String(emergMsg.payload.recommendation),
      last_update: ctx.nowIso,
      confidence: emergMsg.confidence,
      messages_emitted: (ctx.previousMessageCounts.emergency_coordination_agent ?? 0) + 1,
    },
    {
      id: 'road_context_agent',
      name: 'Road Context Agent',
      role_summary: 'Tracks weather, rain friction, roadwork closures & external-data freshness.',
      status: contextFresh ? 'ACTIVE' : 'DEGRADED',
      current_task: `Checking ${ctx.weather.condition} & link closures`,
      latest_message: String(ctxMsg.payload.recommendation),
      last_update: ctx.nowIso,
      confidence: ctxMsg.confidence,
      messages_emitted: (ctx.previousMessageCounts.road_context_agent ?? 0) + 1,
    },
  ];

  return { agents, messages };
}
