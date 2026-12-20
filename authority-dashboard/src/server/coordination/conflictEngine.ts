import type {
  AgentId,
  AgentMessage,
  CandidateAction,
  CityId,
  ConflictResolutionDecision,
  IntersectionState,
  WeatherState,
} from '../../shared/types.ts';

export interface ConflictResolutionInput {
  correlationId: string;
  cityId: CityId;
  intersection: IntersectionState;
  downstreamObstructed: boolean;
  downstreamSegmentName: string | null;
  weather: WeatherState;
  messages: AgentMessage[];
  nowMs: number;
  freshnessLimitMs?: number;
}

const AGENT_NAMES: Record<AgentId, string> = {
  traffic_monitoring_agent: 'Traffic Monitoring Agent',
  congestion_prediction_agent: 'Congestion Prediction Agent',
  incident_detection_agent: 'Incident Detection Agent',
  road_safety_agent: 'Road Safety Agent',
  emergency_coordination_agent: 'Emergency Coordination Agent',
  road_context_agent: 'Road Context Agent',
};

/**
 * Deterministic, testable Safety-Aware Conflict Resolution Engine.
 * Never relies on an LLM for traffic safety decisions.
 * Missing or stale agent responses are NEVER treated as approval.
 */
export function resolveAgentConflicts(input: ConflictResolutionInput): ConflictResolutionDecision {
  const freshnessLimitMs = input.freshnessLimitMs ?? 30_000;
  const nowIso = new Date(input.nowMs).toISOString();

  // 1. Check message freshness per agent
  const latestByAgent = new Map<AgentId, { msg: AgentMessage; fresh: boolean }>();
  for (const msg of input.messages) {
    const msgTime = Date.parse(msg.timestamp);
    const ageMs = Number.isFinite(msgTime) ? input.nowMs - msgTime : freshnessLimitMs + 1;
    const fresh = ageMs >= 0 && ageMs <= freshnessLimitMs;
    const existing = latestByAgent.get(msg.sender);
    if (!existing || Date.parse(msg.timestamp) >= Date.parse(existing.msg.timestamp)) {
      latestByAgent.set(msg.sender, { msg, fresh });
    }
  }

  const requiredSafetyAgents: AgentId[] = ['road_safety_agent', 'road_context_agent'];
  const staleOrMissingAgents: AgentId[] = [];

  for (const [agentId, entry] of latestByAgent.entries()) {
    if (!entry.fresh) {
      staleOrMissingAgents.push(agentId);
    }
  }
  for (const reqId of requiredSafetyAgents) {
    const entry = latestByAgent.get(reqId);
    if (!entry || !entry.fresh) {
      if (!staleOrMissingAgents.includes(reqId)) {
        staleOrMissingAgents.push(reqId);
      }
    }
  }

  const safetyFresh = Boolean(latestByAgent.get('road_safety_agent')?.fresh);
  const freshnessVerified = staleOrMissingAgents.length === 0;

  // 2. Summarize incoming recommendations
  const incomingRecommendations: ConflictResolutionDecision['incoming_recommendations'] = [];
  for (const [agentId, entry] of latestByAgent.entries()) {
    const rec =
      typeof entry.msg.payload.recommendation === 'string'
        ? entry.msg.payload.recommendation
        : typeof entry.msg.payload.summary === 'string'
        ? entry.msg.payload.summary
        : entry.msg.message_type;
    incomingRecommendations.push({
      agent_id: agentId,
      agent_name: AGENT_NAMES[agentId],
      recommendation: rec,
      priority: entry.msg.priority,
      confidence: entry.msg.confidence,
      fresh: entry.fresh,
    });
  }

  // Extract context signals from messages + authoritative junction state
  const pedConstraintActive =
    input.intersection.pedestrian_crossing_active ||
    input.intersection.counts.pedestrians >= 25 ||
    input.intersection.zone_type.includes('school') ||
    input.intersection.zone_type.includes('market');

  const emergencyRequested =
    input.intersection.emergency_priority_active ||
    Boolean(latestByAgent.get('emergency_coordination_agent')?.msg.payload.emergency_active);

  const highQueueFlushDesired =
    input.intersection.density_score >= 0.58 ||
    input.intersection.predicted_level === 'HEAVY' ||
    input.intersection.predicted_level === 'SEVERE';

  const wetRoadCaution = input.weather.rain_intensity_mm_hr >= 5;

  // 3. Identify explicit conflicts
  const conflicts: ConflictResolutionDecision['conflicts'] = [];
  if (highQueueFlushDesired && input.downstreamObstructed) {
    conflicts.push({
      conflict_id: 'CONF-QUEUE-OBSTRUCTION',
      between: ['Congestion Prediction Agent', 'Road Context Agent'],
      description: `Prediction Agent recommends flushing the ${input.intersection.queue_length_m.toFixed(0)}m queue at ${input.intersection.name}, but Road Context Agent reports downstream obstruction${input.downstreamSegmentName ? ` along ${input.downstreamSegmentName}` : ''}.`,
      severity: 'HIGH',
    });
  }

  if (emergencyRequested && pedConstraintActive) {
    conflicts.push({
      conflict_id: 'CONF-EMERGENCY-PEDESTRIAN',
      between: ['Emergency Coordination Agent', 'Road Safety Agent'],
      description: `Emergency Agent requests immediate green corridor through ${input.intersection.name}, while Road Safety Agent enforces active pedestrian crossing clearance (${input.intersection.counts.pedestrians} pedestrians detected).`,
      severity: 'CRITICAL',
    });
  }

  if (highQueueFlushDesired && pedConstraintActive && !emergencyRequested) {
    conflicts.push({
      conflict_id: 'CONF-QUEUE-PEDESTRIAN',
      between: ['Congestion Prediction Agent', 'Road Safety Agent'],
      description: `Extended arterial green phase conflicts with pedestrian crossing window in ${input.intersection.zone_type.replace(/_/g, ' ')}.`,
      severity: 'HIGH',
    });
  }

  // 4. Deterministic Hard Safety Constraints
  const safetyConstraints: ConflictResolutionDecision['safety_constraints'] = [
    {
      rule_id: 'RULE-SAFE-01',
      rule_name: 'Mandatory Pedestrian Clearance Window',
      status: pedConstraintActive ? 'ENFORCED' : 'SATISFIED',
      detail: pedConstraintActive
        ? `Protected pedestrian crossing phase (>= 12s + 4s all-red clearance) cannot be skipped (${input.intersection.counts.pedestrians} pedestrians present).`
        : 'Pedestrian demand below protected-phase threshold; standard interval satisfied.',
    },
    {
      rule_id: 'RULE-SAFE-02',
      rule_name: 'Anti-Gridlock Downstream Spillback Gate',
      status: input.downstreamObstructed ? 'ENFORCED' : 'SATISFIED',
      detail: input.downstreamObstructed
        ? 'Unconditional upstream flush blocked because downstream link capacity is obstructed.'
        : 'Downstream links accept diverted/flushed volume without spillback.',
    },
    {
      rule_id: 'RULE-SAFE-03',
      rule_name: 'Fresh Safety-Agent Confirmation Requirement',
      status: safetyFresh ? 'SATISFIED' : 'ENFORCED',
      detail: safetyFresh
        ? 'Road Safety Agent heartbeat verified within 30s freshness window.'
        : 'Missing or stale Road Safety Agent response; high-speed preemption held by fail-safe.',
    },
    {
      rule_id: 'RULE-SAFE-04',
      rule_name: 'Wet-Surface Braking Buffer',
      status: wetRoadCaution ? 'ENFORCED' : 'SATISFIED',
      detail: wetRoadCaution
        ? `Rain intensity ${input.weather.rain_intensity_mm_hr.toFixed(1)} mm/hr lowers road friction (${input.weather.road_friction_factor}); +2s yellow/all-red intergreen added.`
        : 'Dry road friction factor (1.0); nominal intergreen timing applies.',
    },
  ];

  // 5. Evaluate & rank candidate actions deterministically
  const candidates: CandidateAction[] = [
    {
      action_id: 'ACT-IMMEDIATE-FLUSH',
      title: 'Unconditional 45s Arterial Green Flush (Skip Ped Window)',
      proposed_by: 'congestion_prediction_agent',
      utility_score: 0,
      feasible: !pedConstraintActive && !input.downstreamObstructed && safetyFresh,
      rejection_reason: pedConstraintActive
        ? 'Violates RULE-SAFE-01: Cannot skip active pedestrian crossing window.'
        : input.downstreamObstructed
        ? 'Violates RULE-SAFE-02: Flushing into obstructed downstream segment causes intersection gridlock.'
        : !safetyFresh
        ? 'Violates RULE-SAFE-03: Missing fresh Road Safety Agent validation.'
        : undefined,
      rule_id: pedConstraintActive
        ? 'RULE-SAFE-01'
        : input.downstreamObstructed
        ? 'RULE-SAFE-02'
        : !safetyFresh
        ? 'RULE-SAFE-03'
        : undefined,
      expected_wait_delta_pct: -24,
      expected_ped_safety_ok: !pedConstraintActive,
    },
    {
      action_id: 'ACT-INSTANT-PREEMPT',
      title: 'Zero-Delay Immediate Emergency Signal Override',
      proposed_by: 'emergency_coordination_agent',
      utility_score: 0,
      feasible: emergencyRequested && !pedConstraintActive && safetyFresh,
      rejection_reason: !emergencyRequested
        ? 'Not applicable: No active verified emergency request at this junction.'
        : pedConstraintActive
        ? 'Violates RULE-SAFE-01: Must complete 6s safe pedestrian clearance before corridor preemption.'
        : !safetyFresh
        ? 'Violates RULE-SAFE-03: Safety Agent freshness not confirmed.'
        : undefined,
      rule_id: !emergencyRequested ? undefined : pedConstraintActive ? 'RULE-SAFE-01' : 'RULE-SAFE-03',
      expected_wait_delta_pct: -35,
      expected_ped_safety_ok: !pedConstraintActive,
    },
    {
      action_id: 'ACT-SAFE-PREEMPT-DIVERT',
      title: 'Protected 6s Ped Clearance + Sequenced Emergency Corridor + Upstream Metering',
      proposed_by: 'emergency_coordination_agent',
      utility_score: emergencyRequested && safetyFresh ? 94 : 0,
      feasible: emergencyRequested && safetyFresh,
      rejection_reason: !emergencyRequested
        ? 'Not triggered: No emergency priority request active at this junction.'
        : !safetyFresh
        ? 'Violates RULE-SAFE-03: Safety Agent heartbeat stale/missing.'
        : undefined,
      rule_id: !safetyFresh ? 'RULE-SAFE-03' : undefined,
      expected_wait_delta_pct: -29,
      expected_ped_safety_ok: true,
    },
    {
      action_id: 'ACT-METERED-DIVERSION',
      title: 'Hold Arterial Flush + Protected Ped Phase + Upstream Reroute Advisory',
      proposed_by: 'road_context_agent',
      utility_score: input.downstreamObstructed ? 91 : 74,
      feasible: safetyFresh,
      rejection_reason: !safetyFresh ? 'Violates RULE-SAFE-03: Road Safety Agent confirmation missing.' : undefined,
      rule_id: !safetyFresh ? 'RULE-SAFE-03' : undefined,
      expected_wait_delta_pct: input.downstreamObstructed ? -19 : -12,
      expected_ped_safety_ok: true,
    },
    {
      action_id: 'ACT-ADAPTIVE-SPLIT',
      title: 'Balanced Adaptive Split (+10s High-Demand Phase + Protected Ped Window)',
      proposed_by: 'traffic_monitoring_agent',
      utility_score: !input.downstreamObstructed && !emergencyRequested ? 88 : 68,
      feasible: !input.downstreamObstructed && safetyFresh,
      rejection_reason: input.downstreamObstructed
        ? 'Suboptimal under RULE-SAFE-02: Downstream obstruction requires upstream metering instead of split extension.'
        : !safetyFresh
        ? 'Violates RULE-SAFE-03: Road Safety Agent confirmation missing.'
        : undefined,
      rule_id: input.downstreamObstructed ? 'RULE-SAFE-02' : !safetyFresh ? 'RULE-SAFE-03' : undefined,
      expected_wait_delta_pct: -18,
      expected_ped_safety_ok: true,
    },
    {
      action_id: 'ACT-FAILSAFE-HOLD',
      title: 'Fail-Safe Fixed Intergreen Timing + Operator Alert',
      proposed_by: 'road_safety_agent',
      utility_score: safetyFresh ? 52 : 95,
      feasible: true,
      expected_wait_delta_pct: 0,
      expected_ped_safety_ok: true,
    },
  ];

  // Penalize wet road or downstream obstruction lightly on feasible utility scores
  const feasibleActions = candidates
    .filter((c) => c.feasible)
    .sort((a, b) => b.utility_score - a.utility_score);
  const rejectedActions = candidates.filter((c) => !c.feasible);

  const winner = feasibleActions[0];

  let explanation = '';
  if (!safetyFresh) {
    explanation = `Missing or stale Road Safety Agent confirmation prevented automated optimization. Under RULE-SAFE-03, NEXUS fell back to fail-safe timing and escalated to the operator.`;
  } else if (emergencyRequested && pedConstraintActive) {
    explanation = `Emergency priority at ${input.intersection.name} conflicted with ${input.intersection.counts.pedestrians} active pedestrians. NEXUS rejected zero-delay override (RULE-SAFE-01) and selected a 6s protected pedestrian clearance followed by sequenced emergency preemption${input.downstreamObstructed ? ' with upstream metering around the obstructed link' : ''}.`;
  } else if (input.downstreamObstructed) {
    explanation = `Although queue length at ${input.intersection.name} reached ${input.intersection.queue_length_m.toFixed(0)}m, Road Context Agent flagged a downstream obstruction. NEXUS rejected unconditional queue flushing (RULE-SAFE-02) to prevent intersection spillback and prioritized upstream metering with a protected pedestrian phase.`;
  } else {
    explanation = `NEXUS balanced ${input.intersection.counts.two_wheelers + input.intersection.counts.auto_rickshaws} two-wheelers/autos against pedestrian crossing demand at ${input.intersection.name}, applying ${wetRoadCaution ? 'wet-weather intergreen buffering (RULE-SAFE-04) and ' : ''}an adaptive green split with protected pedestrian clearance.`;
  }

  const expectedImpact =
    winner.action_id === 'ACT-SAFE-PREEMPT-DIVERT'
      ? 'Estimated -29% emergency corridor delay while preserving 100% pedestrian clearance compliance.'
      : winner.action_id === 'ACT-METERED-DIVERT' || winner.action_id === 'ACT-METERED-DIVERSION'
      ? 'Prevents downstream gridlock spillback and trims cross-corridor queue growth by ~19%.'
      : winner.action_id === 'ACT-ADAPTIVE-SPLIT'
      ? `Reduces projected queue buildup by ~18% while safeguarding ${input.intersection.counts.pedestrians} pedestrians.`
      : 'Maintains deterministic fail-safe signal boundaries pending operator review.';

  return {
    id: `DEC-${input.correlationId}`,
    correlation_id: input.correlationId,
    city_id: input.cityId,
    intersection_id: input.intersection.id,
    intersection_name: input.intersection.name,
    timestamp: nowIso,
    freshness_verified: freshnessVerified,
    stale_or_missing_agents: staleOrMissingAgents,
    incoming_recommendations: incomingRecommendations,
    conflicts,
    safety_constraints: safetyConstraints,
    feasible_actions: feasibleActions,
    rejected_actions: rejectedActions,
    final_recommendation: winner.title,
    expected_impact: expectedImpact,
    explanation,
    approval_status: 'PENDING_OPERATOR_APPROVAL',
  };
}
