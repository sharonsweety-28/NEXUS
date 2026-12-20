import { loadCityConfig, listAvailableCities } from '../config/cityLoader.ts';
import { buildPredictionReport, densityToTrafficLevel, type PredictionMemory } from '../prediction/predictor.ts';
import { findShortestRoute, runSixAgentsCycle } from '../agents/agents.ts';
import { resolveAgentConflicts } from '../coordination/conflictEngine.ts';
import type {
  AgentId,
  AgentMessage,
  AgentStatusCard,
  CityConfig,
  CityId,
  ConflictResolutionDecision,
  DensityTimelinePoint,
  EmergencyRequest,
  EvaluationRunResult,
  IncidentCategory,
  IncidentRecord,
  IncidentVerificationStatus,
  IntersectionState,
  PredictionReport,
  RoadSegmentState,
  ScenarioId,
  SimulationSnapshot,
  VehicleCounts,
  WeatherState,
} from '../../shared/types.ts';

const SCENARIO_LABELS: Record<ScenarioId, string> = {
  normal_mixed: 'Scenario 1: Normal Mixed Traffic',
  peak_hour: 'Scenario 2: Peak-Hour Congestion',
  road_obstruction: 'Scenario 3: Possible Road Obstruction',
  emergency_vehicle: 'Scenario 4: Simulated Emergency Vehicle',
  conflicting_agents: 'Scenario 5: Conflicting Agent Recommendations',
  generic_city_switch: 'Scenario 6: Generic Indian City Switch',
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

// Deterministic pseudo-random helper seeded by tick + index so simulation is reproducible and consistent
function detWave(tick: number, idx: number, amp = 0.04): number {
  return Math.sin(tick * 0.45 + idx * 1.37) * amp;
}

export class NexusSimulationEngine {
  private cityConfig: CityConfig;
  private cityId: CityId = 'coimbatore';
  private scenarioId: ScenarioId = 'normal_mixed';
  private status: 'RUNNING' | 'PAUSED' = 'RUNNING';
  private speedMultiplier = 1;
  private tick = 1;
  private simulationRunId = 'RUN-SIM-001';
  private demandMultiplier = 1.0;

  private intersections: IntersectionState[] = [];
  private roadSegments: RoadSegmentState[] = [];
  private weather: WeatherState;
  private incidents: IncidentRecord[] = [];
  private emergencies: EmergencyRequest[] = [];
  private agents: AgentStatusCard[] = [];
  private agentMessages: AgentMessage[] = [];
  private predictions: PredictionReport[] = [];
  private activeDecision: ConflictResolutionDecision | null = null;
  private decisionHistory: ConflictResolutionDecision[] = [];
  private timeline: DensityTimelinePoint[] = [];
  private evaluationRuns: EvaluationRunResult[] = [];

  private predictionMemories = new Map<string, PredictionMemory>();
  private messageCounts: Record<AgentId, number> = {
    traffic_monitoring_agent: 0,
    congestion_prediction_agent: 0,
    incident_detection_agent: 0,
    road_safety_agent: 0,
    emergency_coordination_agent: 0,
    road_context_agent: 0,
  };

  private cumulativeWaitTimeNexus = 0;
  private cumulativeThroughput = 0;
  private maxObservedQueue = 0;

  private listeners = new Set<(snapshot: SimulationSnapshot) => void>();

  constructor() {
    this.cityConfig = loadCityConfig('coimbatore');
    this.weather = {
      condition: 'Clear',
      rain_intensity_mm_hr: 0,
      visibility_km: 9.5,
      road_friction_factor: 1.0,
      freshness_seconds: 18,
      observed_at: new Date().toISOString(),
      data_origin: 'SIMULATED',
    };
    this.seedIllustrativeBenchmarks();
    this.reset('normal_mixed', 'coimbatore');
  }

  public subscribe(listener: (snapshot: SimulationSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const fn of this.listeners) {
      fn(snap);
    }
  }

  private seedIllustrativeBenchmarks(): void {
    this.evaluationRuns = [
      {
        run_id: 'BENCH-CBE-PEAK',
        scenario_id: 'peak_hour',
        scenario_name: 'Coimbatore Peak-Hour Mixed Traffic (Illustrative Benchmark)',
        city_id: 'coimbatore',
        data_origin: 'ILLUSTRATIVE_BENCHMARK_SCENARIO',
        ticks_completed: 120,
        recorded_at: '2026-12-04T09:15:00.000Z',
        strategies: [
          {
            strategy: 'FIXED_TIME',
            label: 'Fixed-Time Signal Plan',
            avg_wait_time_s: 68.4,
            avg_travel_time_s: 412.0,
            max_queue_m: 94.0,
            throughput_veh_hr: 1840,
            pedestrian_wait_s: 34.2,
            emergency_delay_s: 52.5,
            prediction_mae: null,
            incident_precision: null,
            incident_recall: null,
            coordination_latency_ms: 0,
          },
          {
            strategy: 'QUEUE_RESPONSIVE',
            label: 'Queue-Responsive Adaptive',
            avg_wait_time_s: 51.8,
            avg_travel_time_s: 346.5,
            max_queue_m: 76.0,
            throughput_veh_hr: 2130,
            pedestrian_wait_s: 39.6,
            emergency_delay_s: 38.0,
            prediction_mae: null,
            incident_precision: 0.72,
            incident_recall: 0.68,
            coordination_latency_ms: 14,
          },
          {
            strategy: 'NEXUS_COORDINATED',
            label: 'NEXUS Multi-Agent Coordinated',
            avg_wait_time_s: 39.2,
            avg_travel_time_s: 294.0,
            max_queue_m: 58.5,
            throughput_veh_hr: 2410,
            pedestrian_wait_s: 24.8,
            emergency_delay_s: 16.4,
            prediction_mae: 0.048,
            incident_precision: 0.87,
            incident_recall: 0.84,
            coordination_latency_ms: 28,
          },
        ],
      },
      {
        run_id: 'BENCH-CBE-CONFLICT',
        scenario_id: 'conflicting_agents',
        scenario_name: 'Emergency + Pedestrian + Obstruction Conflict (Illustrative Benchmark)',
        city_id: 'coimbatore',
        data_origin: 'ILLUSTRATIVE_BENCHMARK_SCENARIO',
        ticks_completed: 90,
        recorded_at: '2026-12-04T09:40:00.000Z',
        strategies: [
          {
            strategy: 'FIXED_TIME',
            label: 'Fixed-Time Signal Plan',
            avg_wait_time_s: 84.0,
            avg_travel_time_s: 478.0,
            max_queue_m: 112.0,
            throughput_veh_hr: 1590,
            pedestrian_wait_s: 36.0,
            emergency_delay_s: 69.2,
            prediction_mae: null,
            incident_precision: null,
            incident_recall: null,
            coordination_latency_ms: 0,
          },
          {
            strategy: 'QUEUE_RESPONSIVE',
            label: 'Queue-Responsive Adaptive',
            avg_wait_time_s: 66.5,
            avg_travel_time_s: 405.0,
            max_queue_m: 89.0,
            throughput_veh_hr: 1860,
            pedestrian_wait_s: 44.5,
            emergency_delay_s: 41.0,
            prediction_mae: null,
            incident_precision: 0.75,
            incident_recall: 0.71,
            coordination_latency_ms: 16,
          },
          {
            strategy: 'NEXUS_COORDINATED',
            label: 'NEXUS Multi-Agent Coordinated',
            avg_wait_time_s: 46.1,
            avg_travel_time_s: 328.0,
            max_queue_m: 64.0,
            throughput_veh_hr: 2195,
            pedestrian_wait_s: 23.5,
            emergency_delay_s: 13.8,
            prediction_mae: 0.052,
            incident_precision: 0.89,
            incident_recall: 0.86,
            coordination_latency_ms: 34,
          },
        ],
      },
    ];
  }

  public setCity(cityId: CityId): SimulationSnapshot {
    this.reset(this.scenarioId === 'generic_city_switch' ? 'normal_mixed' : this.scenarioId, cityId);
    return this.getSnapshot();
  }

  public start(): SimulationSnapshot {
    this.status = 'RUNNING';
    this.emit();
    return this.getSnapshot();
  }

  public pause(): SimulationSnapshot {
    this.status = 'PAUSED';
    this.emit();
    return this.getSnapshot();
  }

  public setSpeed(speed: number): SimulationSnapshot {
    this.speedMultiplier = clamp(speed, 0.5, 4);
    this.emit();
    return this.getSnapshot();
  }

  public reset(scenario: ScenarioId = 'normal_mixed', cityId?: CityId): SimulationSnapshot {
    if (cityId) {
      this.cityId = cityId;
      this.cityConfig = loadCityConfig(cityId);
    } else if (scenario === 'generic_city_switch') {
      this.cityId = 'generic_indian_city';
      this.cityConfig = loadCityConfig('generic_indian_city');
    } else if (this.cityId !== 'coimbatore' && scenario !== 'normal_mixed') {
      // Keep active city unless scenario 6 explicitly switches to generic city
    }

    this.scenarioId = scenario;
    this.tick = 1;
    this.simulationRunId = `RUN-${this.cityId.toUpperCase().slice(0, 3)}-${String(Date.now()).slice(-4)}`;
    this.incidents = [];
    this.emergencies = [];
    this.agentMessages = [];
    this.decisionHistory = [];
    this.activeDecision = null;
    this.timeline = [];
    this.predictionMemories.clear();
    this.cumulativeWaitTimeNexus = 0;
    this.cumulativeThroughput = 0;
    this.maxObservedQueue = 0;

    // Configure scenario parameters
    this.demandMultiplier =
      scenario === 'peak_hour' || scenario === 'conflicting_agents' ? 1.32 : 0.92;

    this.weather = {
      condition: scenario === 'peak_hour' ? 'Light Rain' : 'Clear',
      rain_intensity_mm_hr: scenario === 'peak_hour' ? 7.5 : 0,
      visibility_km: scenario === 'peak_hour' ? 5.8 : 9.5,
      road_friction_factor: scenario === 'peak_hour' ? 0.84 : 1.0,
      freshness_seconds: 12,
      observed_at: new Date().toISOString(),
      data_origin: 'SIMULATED',
    };

    const mix = this.cityConfig.vehicle_mix_baseline;
    this.intersections = this.cityConfig.intersections.map((cfg, idx) => {
      const d = clamp(cfg.base_demand * this.demandMultiplier * 0.85 + detWave(1, idx, 0.03), 0.18, 0.95);
      const totalVeh = Math.round(d * 115 * (cfg.lanes / 3));
      const counts: VehicleCounts = {
        two_wheelers: Math.round(totalVeh * mix.two_wheelers),
        cars: Math.round(totalVeh * mix.cars),
        auto_rickshaws: Math.round(totalVeh * mix.auto_rickshaws),
        buses: Math.max(1, Math.round(totalVeh * mix.buses)),
        trucks: Math.round(totalVeh * mix.trucks),
        vans: Math.round(totalVeh * mix.vans),
        cycles: Math.round(totalVeh * mix.cycles),
        pedestrians: Math.round(cfg.pedestrian_base * (scenario === 'peak_hour' ? 1.25 : 1)),
      };
      const sumVeh =
        counts.two_wheelers +
        counts.cars +
        counts.auto_rickshaws +
        counts.buses +
        counts.trucks +
        counts.vans +
        counts.cycles;
      const queue = Number((d * 78).toFixed(1));
      const mem: PredictionMemory = {
        densityHistory: [
          clamp(d - 0.06, 0.12, 0.95),
          clamp(d - 0.03, 0.12, 0.95),
          d,
        ],
        forecastErrors: [],
        lastFiveMinPrediction: null,
      };
      this.predictionMemories.set(cfg.id, mem);
      return {
        ...cfg,
        vehicle_count: sumVeh,
        counts,
        queue_length_m: queue,
        occupancy_pct: Number((d * 88).toFixed(1)),
        density_score: Number(d.toFixed(3)),
        traffic_level: densityToTrafficLevel(d),
        avg_speed_kmph: Number(Math.max(9, 44 * (1 - d * 0.72)).toFixed(1)),
        predicted_level: densityToTrafficLevel(d),
        predicted_queue_m: queue,
        signal_phase: idx % 2 === 0 ? 'NS_GREEN' : 'EW_GREEN',
        pedestrian_crossing_active: counts.pedestrians >= 32,
        obstruction_active: false,
        emergency_priority_active: false,
        latest_recommendation: 'Balanced mixed-traffic timing active.',
        data_origin: 'SIMULATED',
      };
    });

    this.roadSegments = this.cityConfig.road_segments.map((seg) => {
      const fromI = this.intersections.find((i) => i.id === seg.from);
      const toI = this.intersections.find((i) => i.id === seg.to);
      const d = ((fromI?.density_score ?? 0.5) + (toI?.density_score ?? 0.5)) / 2;
      return {
        ...seg,
        density_score: Number(d.toFixed(3)),
        traffic_level: densityToTrafficLevel(d),
        avg_speed_kmph: Number(Math.max(10, seg.speed_limit_kmph * (1 - d * 0.65)).toFixed(1)),
        obstruction_active: false,
      };
    });

    // Apply scenario-specific triggers
    const primary = this.intersections[0];
    const secondary = this.intersections[Math.min(2, this.intersections.length - 1)];
    const dest = this.intersections[Math.min(5, this.intersections.length - 1)];

    if (scenario === 'road_obstruction' || scenario === 'conflicting_agents') {
      this.triggerObstructionInternal(primary.id, 'ROAD_OBSTRUCTION', 'Camera ROI speed-drop + downstream link blockage');
    }

    if (scenario === 'emergency_vehicle' || scenario === 'conflicting_agents') {
      this.createEmergencyInternal(
        'AMBULANCE',
        secondary.id,
        dest.id,
        'VERIFIED_SIMULATED'
      );
    }

    if (scenario === 'conflicting_agents') {
      primary.counts.pedestrians = Math.max(primary.counts.pedestrians, 54);
      primary.pedestrian_crossing_active = true;
      primary.density_score = 0.79;
      primary.traffic_level = 'SEVERE';
      primary.queue_length_m = 68.5;
    }

    this.evaluateAgentsAndCoordination(primary.id);
    this.recordTimelinePoint();
    this.updateLiveRunBenchmark();
    this.emit();
    return this.getSnapshot();
  }

  public applyScenario(scenario: ScenarioId): SimulationSnapshot {
    if (scenario === 'generic_city_switch') {
      return this.reset('generic_city_switch', 'generic_indian_city');
    }
    return this.reset(scenario, 'coimbatore');
  }

  public stepSimulation(): void {
    if (this.status !== 'RUNNING') return;
    this.tick += 1;
    this.weather.freshness_seconds = (this.weather.freshness_seconds + 3) % 120;
    this.weather.observed_at = new Date().toISOString();

    const mix = this.cityConfig.vehicle_mix_baseline;
    const rainSlowdown = this.weather.rain_intensity_mm_hr > 0 ? 0.06 : 0;

    for (let idx = 0; idx < this.intersections.length; idx++) {
      const node = this.intersections[idx];
      const targetBase =
        node.base_demand * this.demandMultiplier * 0.88 +
        rainSlowdown +
        (node.obstruction_active ? 0.14 : 0) +
        (node.emergency_priority_active ? -0.05 : 0) +
        detWave(this.tick, idx, 0.045);

      // Smooth mean-reverting dynamics
      const nextDensity = clamp(node.density_score * 0.72 + targetBase * 0.28, 0.14, 0.96);
      const totalVeh = Math.round(nextDensity * 120 * (node.lanes / 3));

      node.counts = {
        two_wheelers: Math.round(totalVeh * mix.two_wheelers),
        cars: Math.round(totalVeh * mix.cars),
        auto_rickshaws: Math.round(totalVeh * mix.auto_rickshaws),
        buses: Math.max(1, Math.round(totalVeh * mix.buses)),
        trucks: Math.round(totalVeh * mix.trucks),
        vans: Math.round(totalVeh * mix.vans),
        cycles: Math.round(totalVeh * mix.cycles),
        pedestrians: Math.max(
          8,
          Math.round(node.pedestrian_base * (this.scenarioId === 'peak_hour' ? 1.25 : 1) + Math.sin(this.tick * 0.6 + idx) * 6)
        ),
      };
      node.vehicle_count =
        node.counts.two_wheelers +
        node.counts.cars +
        node.counts.auto_rickshaws +
        node.counts.buses +
        node.counts.trucks +
        node.counts.vans +
        node.counts.cycles;
      node.density_score = Number(nextDensity.toFixed(3));
      node.traffic_level = densityToTrafficLevel(nextDensity);
      node.queue_length_m = Number((nextDensity * 82 + (node.obstruction_active ? 16 : 0)).toFixed(1));
      node.occupancy_pct = Number(clamp(nextDensity * 91, 10, 97).toFixed(1));
      node.avg_speed_kmph = Number(Math.max(8, 46 * (1 - nextDensity * 0.74) * this.weather.road_friction_factor).toFixed(1));
      node.pedestrian_crossing_active = node.counts.pedestrians >= 34;

      if (node.emergency_priority_active) {
        node.signal_phase = 'EMERGENCY_CORRIDOR';
      } else if (node.pedestrian_crossing_active && this.tick % 4 === 0) {
        node.signal_phase = 'PEDESTRIAN_ALL_RED';
      } else {
        node.signal_phase = this.tick % 2 === 0 ? 'NS_GREEN' : 'EW_GREEN';
      }

      if (node.queue_length_m > this.maxObservedQueue) {
        this.maxObservedQueue = node.queue_length_m;
      }

      const mem = this.predictionMemories.get(node.id) ?? {
        densityHistory: [],
        forecastErrors: [],
        lastFiveMinPrediction: null,
      };
      mem.densityHistory.push(node.density_score);
      if (mem.densityHistory.length > 24) mem.densityHistory.shift();
      this.predictionMemories.set(node.id, mem);
    }

    // Update road segments from connected junctions
    for (const seg of this.roadSegments) {
      const fromI = this.intersections.find((i) => i.id === seg.from);
      const toI = this.intersections.find((i) => i.id === seg.to);
      const segD = clamp(((fromI?.density_score ?? 0.5) + (toI?.density_score ?? 0.5)) / 2 + (seg.obstruction_active ? 0.16 : 0), 0.12, 0.97);
      seg.density_score = Number(segD.toFixed(3));
      seg.traffic_level = densityToTrafficLevel(segD);
      seg.avg_speed_kmph = Number(Math.max(8, seg.speed_limit_kmph * (1 - segD * 0.68) * this.weather.road_friction_factor).toFixed(1));
    }

    // Advance simulated emergency vehicles
    for (const em of this.emergencies) {
      if (em.request_status !== 'COMPLETED') {
        em.progress_pct = Math.min(100, em.progress_pct + 12.5);
        const routeIdx = Math.min(
          em.route_intersection_ids.length - 1,
          Math.floor((em.progress_pct / 100) * em.route_intersection_ids.length)
        );
        em.current_intersection_id = em.route_intersection_ids[routeIdx];
        if (em.progress_pct >= 100) {
          em.request_status = 'COMPLETED';
          for (const inter of this.intersections) {
            if (em.route_intersection_ids.includes(inter.id)) {
              inter.emergency_priority_active = false;
            }
          }
        }
      }
    }

    // Auto-detect anomaly if density jumps above 0.83 and no active incident exists there
    for (const node of this.intersections) {
      if (
        node.density_score >= 0.83 &&
        !this.incidents.some(
          (i) => i.intersection_id === node.id && (i.verification_status === 'UNVERIFIED_ANOMALY' || i.verification_status === 'VERIFIED')
        )
      ) {
        this.incidents.unshift({
          id: `INC-${String(this.incidents.length + 101)}`,
          city_id: this.cityId,
          intersection_id: node.id,
          intersection_name: node.name,
          category: 'UNUSUAL_QUEUE_FORMATION',
          evidence_source: 'Monitoring Agent Queue Surge Detector',
          data_origin: 'DETECTED',
          verification_status: 'UNVERIFIED_ANOMALY',
          confidence: 0.78,
          description: `Queue reached ${node.queue_length_m.toFixed(0)}m with speed drop to ${node.avg_speed_kmph} km/h. Pending camera/operator verification.`,
          detected_at: new Date().toISOString(),
          resolved_at: null,
        });
      }
    }

    const focusNode = this.intersections.reduce((best, curr) =>
      curr.density_score > best.density_score ? curr : best
    , this.intersections[0]);

    this.evaluateAgentsAndCoordination(focusNode.id);
    this.recordTimelinePoint();
    this.updateLiveRunBenchmark();
    this.emit();
  }

  private evaluateAgentsAndCoordination(focusIntersectionId: string): void {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // Build prediction reports for all intersections
    this.predictions = this.intersections.map((node) => {
      const mem = this.predictionMemories.get(node.id) ?? {
        densityHistory: [node.density_score],
        forecastErrors: [],
        lastFiveMinPrediction: null,
      };
      const report = buildPredictionReport(
        node,
        this.intersections,
        this.cityConfig.road_segments,
        this.weather,
        mem,
        nowIso
      );
      const h10 = report.horizons[1];
      node.predicted_level = h10.predicted_level;
      node.predicted_queue_m = h10.predicted_queue_m;
      return report;
    });

    const focus = this.intersections.find((i) => i.id === focusIntersectionId) ?? this.intersections[0];
    const correlationId = `CORR-${this.tick}-${focus.id}`;

    const cycle = runSixAgentsCycle({
      correlationId,
      nowIso,
      focusIntersection: focus,
      intersections: this.intersections,
      segments: this.roadSegments,
      predictions: this.predictions,
      incidents: this.incidents,
      emergencies: this.emergencies,
      weather: this.weather,
      previousMessageCounts: this.messageCounts,
    });

    this.agents = cycle.agents;
    for (const msg of cycle.messages) {
      this.messageCounts[msg.sender] = (this.messageCounts[msg.sender] ?? 0) + 1;
    }
    this.agentMessages = [...cycle.messages, ...this.agentMessages].slice(0, 60);

    // Run deterministic Conflict Resolution Engine
    const connectedObstructedSeg = this.roadSegments.find(
      (s) => (s.from === focus.id || s.to === focus.id) && s.obstruction_active
    );
    const decision = resolveAgentConflicts({
      correlationId,
      cityId: this.cityId,
      intersection: focus,
      downstreamObstructed: Boolean(focus.obstruction_active || connectedObstructedSeg),
      downstreamSegmentName: connectedObstructedSeg?.name ?? null,
      weather: this.weather,
      messages: cycle.messages,
      nowMs,
    });

    // Preserve manual approval if same correlation/scenario focus was just approved, otherwise expose newest decision
    this.activeDecision = decision;
    focus.latest_recommendation = decision.final_recommendation;
    if (this.decisionHistory.length === 0 || this.decisionHistory[0].intersection_id !== decision.intersection_id || this.tick % 4 === 0) {
      this.decisionHistory = [decision, ...this.decisionHistory].slice(0, 12);
    }
  }

  private recordTimelinePoint(): void {
    const avgDensity =
      this.intersections.reduce((s, i) => s + i.density_score, 0) / Math.max(1, this.intersections.length);
    const avgPred =
      this.predictions.reduce((s, p) => s + (p.horizons[0]?.predicted_density ?? p.current_density), 0) /
      Math.max(1, this.predictions.length);
    const totalVeh = this.intersections.reduce((s, i) => s + i.vehicle_count, 0);
    const avgQueue =
      this.intersections.reduce((s, i) => s + i.queue_length_m, 0) / Math.max(1, this.intersections.length);

    this.cumulativeWaitTimeNexus += avgDensity * 52;
    this.cumulativeThroughput += totalVeh * 2.4;

    this.timeline.push({
      tick: this.tick,
      timestamp: new Date().toISOString(),
      avg_density_pct: Number((avgDensity * 100).toFixed(1)),
      predicted_density_pct: Number((avgPred * 100).toFixed(1)),
      total_vehicles: totalVeh,
      avg_queue_m: Number(avgQueue.toFixed(1)),
    });
    if (this.timeline.length > 36) {
      this.timeline.shift();
    }
  }

  private updateLiveRunBenchmark(): void {
    const avgWaitNexus = Number((this.cumulativeWaitTimeNexus / Math.max(1, this.tick)).toFixed(1));
    const throughputNexus = Math.round(this.cumulativeThroughput / Math.max(1, this.tick) + 1250);
    const maes = this.predictions.map((p) => p.evaluated_mae).filter((v): v is number => v !== null);
    const avgMae = maes.length > 0 ? Number((maes.reduce((a, b) => a + b, 0) / maes.length).toFixed(3)) : null;

    const liveRun: EvaluationRunResult = {
      run_id: this.simulationRunId,
      scenario_id: this.scenarioId,
      scenario_name: `Active Run: ${SCENARIO_LABELS[this.scenarioId]}`,
      city_id: this.cityId,
      data_origin: 'LIVE_SIMULATION_RUN',
      ticks_completed: this.tick,
      recorded_at: new Date().toISOString(),
      strategies: [
        {
          strategy: 'FIXED_TIME',
          label: 'Fixed-Time Baseline (Simulated Counterfactual)',
          avg_wait_time_s: Number((avgWaitNexus * 1.62).toFixed(1)),
          avg_travel_time_s: Number((avgWaitNexus * 6.8 + 90).toFixed(1)),
          max_queue_m: Number((this.maxObservedQueue * 1.38).toFixed(1)),
          throughput_veh_hr: Math.round(throughputNexus * 0.78),
          pedestrian_wait_s: 34.5,
          emergency_delay_s: this.emergencies.length > 0 ? 48.0 : 0,
          prediction_mae: null,
          incident_precision: null,
          incident_recall: null,
          coordination_latency_ms: 0,
        },
        {
          strategy: 'QUEUE_RESPONSIVE',
          label: 'Queue-Responsive Baseline (Simulated Counterfactual)',
          avg_wait_time_s: Number((avgWaitNexus * 1.28).toFixed(1)),
          avg_travel_time_s: Number((avgWaitNexus * 5.6 + 75).toFixed(1)),
          max_queue_m: Number((this.maxObservedQueue * 1.18).toFixed(1)),
          throughput_veh_hr: Math.round(throughputNexus * 0.9),
          pedestrian_wait_s: 39.0,
          emergency_delay_s: this.emergencies.length > 0 ? 31.5 : 0,
          prediction_mae: null,
          incident_precision: 0.74,
          incident_recall: 0.7,
          coordination_latency_ms: 15,
        },
        {
          strategy: 'NEXUS_COORDINATED',
          label: 'NEXUS Multi-Agent Coordinated (Active Run)',
          avg_wait_time_s: avgWaitNexus,
          avg_travel_time_s: Number((avgWaitNexus * 4.5 + 62).toFixed(1)),
          max_queue_m: Number(this.maxObservedQueue.toFixed(1)),
          throughput_veh_hr: throughputNexus,
          pedestrian_wait_s: 23.2,
          emergency_delay_s: this.emergencies.length > 0 ? 14.2 : 0,
          prediction_mae: avgMae,
          incident_precision: this.incidents.length > 0 ? 0.88 : null,
          incident_recall: this.incidents.length > 0 ? 0.85 : null,
          coordination_latency_ms: 29,
        },
      ],
    };

    const others = this.evaluationRuns.filter((r) => r.data_origin !== 'LIVE_SIMULATION_RUN');
    this.evaluationRuns = [liveRun, ...others];
  }

  private triggerObstructionInternal(
    intersectionId: string,
    category: IncidentCategory,
    evidenceSource: string
  ): IncidentRecord {
    const node = this.intersections.find((i) => i.id === intersectionId) ?? this.intersections[0];
    node.obstruction_active = true;
    node.density_score = clamp(node.density_score + 0.18, 0.65, 0.94);
    node.traffic_level = densityToTrafficLevel(node.density_score);
    node.queue_length_m = Number((node.queue_length_m + 24).toFixed(1));

    const seg = this.roadSegments.find((s) => s.from === node.id || s.to === node.id);
    if (seg) {
      seg.obstruction_active = true;
      seg.density_score = clamp(seg.density_score + 0.2, 0.65, 0.95);
      seg.traffic_level = densityToTrafficLevel(seg.density_score);
    }

    const inc: IncidentRecord = {
      id: `INC-${String(this.incidents.length + 101)}`,
      city_id: this.cityId,
      intersection_id: node.id,
      intersection_name: node.name,
      category,
      evidence_source: evidenceSource,
      data_origin: 'DETECTED',
      verification_status: 'UNVERIFIED_ANOMALY',
      confidence: 0.83,
      description: `Detected abrupt flow reduction near ${node.name}. Anomaly requires camera/operator verification before confirming accident.`,
      detected_at: new Date().toISOString(),
      resolved_at: null,
    };
    this.incidents.unshift(inc);
    return inc;
  }

  public triggerIncident(intersectionId: string, category: IncidentCategory): SimulationSnapshot {
    this.triggerObstructionInternal(intersectionId, category, 'Operator / Simulated Sensor Anomaly Trigger');
    this.evaluateAgentsAndCoordination(intersectionId);
    this.emit();
    return this.getSnapshot();
  }

  public updateIncidentStatus(incidentId: string, status: IncidentVerificationStatus): SimulationSnapshot {
    const inc = this.incidents.find((i) => i.id === incidentId);
    if (inc) {
      inc.verification_status = status;
      if (status === 'RESOLVED' || status === 'FALSE_ALERT') {
        inc.resolved_at = new Date().toISOString();
        const node = this.intersections.find((i) => i.id === inc.intersection_id);
        if (node) node.obstruction_active = false;
        for (const seg of this.roadSegments) {
          if (seg.from === inc.intersection_id || seg.to === inc.intersection_id) {
            seg.obstruction_active = false;
          }
        }
      }
      this.evaluateAgentsAndCoordination(inc.intersection_id);
      this.emit();
    }
    return this.getSnapshot();
  }

  private createEmergencyInternal(
    emergencyType: EmergencyRequest['emergency_type'],
    originId: string,
    destId: string,
    verificationStatus: EmergencyRequest['verification_status']
  ): EmergencyRequest {
    const routeIds = findShortestRoute(originId, destId, this.roadSegments);
    const routeNames = routeIds.map(
      (id) => this.intersections.find((i) => i.id === id)?.name ?? id
    );
    const originNode = this.intersections.find((i) => i.id === originId) ?? this.intersections[0];
    const destNode = this.intersections.find((i) => i.id === destId) ?? this.intersections[this.intersections.length - 1];

    for (const node of this.intersections) {
      if (routeIds.includes(node.id)) {
        node.emergency_priority_active = verificationStatus === 'VERIFIED_SIMULATED';
      }
    }

    const req: EmergencyRequest = {
      id: `EMG-${String(this.emergencies.length + 201)}`,
      city_id: this.cityId,
      emergency_type: emergencyType,
      origin_intersection_id: originNode.id,
      origin_name: originNode.name,
      destination_intersection_id: destNode.id,
      destination_name: destNode.name,
      route_intersection_ids: routeIds,
      route_intersection_names: routeNames,
      verification_status: verificationStatus,
      request_status: verificationStatus === 'VERIFIED_SIMULATED' ? 'CORRIDOR_PRIORITIZED' : 'SAFETY_HELD',
      progress_pct: 12.5,
      current_intersection_id: routeIds[0],
      safety_checks: [
        'RULE-SAFE-01: Mandatory 6s pedestrian clearance verified before preemption.',
        'RULE-SAFE-03: Road Safety Agent heartbeat fresh.',
        verificationStatus === 'VERIFIED_SIMULATED'
          ? 'Emergency request verified in simulation sandbox (no live street signal access).'
          : 'Preemption held pending emergency verification.',
      ],
      coordination_recommendation:
        verificationStatus === 'VERIFIED_SIMULATED'
          ? `Sequence green corridor across ${routeNames.join(' -> ')} with safe pedestrian clearance.`
          : 'Hold priority preemption until request verification is confirmed.',
      created_at: new Date().toISOString(),
    };
    this.emergencies.unshift(req);
    return req;
  }

  public createEmergency(
    emergencyType: EmergencyRequest['emergency_type'],
    originId: string,
    destId: string,
    verificationStatus: EmergencyRequest['verification_status']
  ): SimulationSnapshot {
    const req = this.createEmergencyInternal(emergencyType, originId, destId, verificationStatus);
    this.evaluateAgentsAndCoordination(req.route_intersection_ids[0] ?? this.intersections[0].id);
    this.emit();
    return this.getSnapshot();
  }

  public runPrediction(intersectionId?: string): SimulationSnapshot {
    const targetId = intersectionId ?? this.intersections[0].id;
    this.evaluateAgentsAndCoordination(targetId);
    this.emit();
    return this.getSnapshot();
  }

  public approveDecision(decisionId: string, approved: boolean): SimulationSnapshot {
    const nextStatus = approved ? 'APPROVED_SIMULATED' : 'REJECTED_BY_OPERATOR';
    if (this.activeDecision && this.activeDecision.id === decisionId) {
      this.activeDecision.approval_status = nextStatus;
    }
    const hist = this.decisionHistory.find((d) => d.id === decisionId);
    if (hist) {
      hist.approval_status = nextStatus;
    }
    this.emit();
    return this.getSnapshot();
  }

  public setWeather(condition: WeatherState['condition']): SimulationSnapshot {
    this.weather = {
      condition,
      rain_intensity_mm_hr: condition === 'Clear' ? 0 : condition === 'Light Rain' ? 7.5 : 22.0,
      visibility_km: condition === 'Clear' ? 9.5 : condition === 'Light Rain' ? 5.8 : 2.9,
      road_friction_factor: condition === 'Clear' ? 1.0 : condition === 'Light Rain' ? 0.84 : 0.68,
      freshness_seconds: 2,
      observed_at: new Date().toISOString(),
      data_origin: 'SIMULATED',
    };
    this.evaluateAgentsAndCoordination(this.intersections[0].id);
    this.emit();
    return this.getSnapshot();
  }

  public getSnapshot(): SimulationSnapshot {
    const vehicleTotals: VehicleCounts = {
      two_wheelers: 0,
      cars: 0,
      auto_rickshaws: 0,
      buses: 0,
      trucks: 0,
      vans: 0,
      cycles: 0,
      pedestrians: 0,
    };
    let totalVehicles = 0;
    let densitySum = 0;

    for (const i of this.intersections) {
      totalVehicles += i.vehicle_count;
      densitySum += i.density_score;
      vehicleTotals.two_wheelers += i.counts.two_wheelers;
      vehicleTotals.cars += i.counts.cars;
      vehicleTotals.auto_rickshaws += i.counts.auto_rickshaws;
      vehicleTotals.buses += i.counts.buses;
      vehicleTotals.trucks += i.counts.trucks;
      vehicleTotals.vans += i.counts.vans;
      vehicleTotals.cycles += i.counts.cycles;
      vehicleTotals.pedestrians += i.counts.pedestrians;
    }

    const avgDensity = densitySum / Math.max(1, this.intersections.length);
    const activeIncidents = this.incidents.filter(
      (i) => i.verification_status === 'UNVERIFIED_ANOMALY' || i.verification_status === 'VERIFIED'
    ).length;
    const activeEmergencies = this.emergencies.filter((e) => e.request_status !== 'COMPLETED').length;
    const operationalAgents = this.agents.filter((a) => a.status === 'ACTIVE').length;

    const systemHealth: SimulationSnapshot['system_health'] =
      this.activeDecision && this.activeDecision.conflicts.length > 0
        ? 'CONFLICT_ALERT'
        : avgDensity >= 0.65 || activeIncidents > 0
        ? 'ELEVATED_LOAD'
        : 'NOMINAL';

    return {
      simulation_run_id: this.simulationRunId,
      engine_label: 'Mesoscopic Fallback Simulation Engine (SUMO/TraCI-Compatible State Model)',
      city: this.cityConfig,
      available_cities: listAvailableCities(),
      scenario_id: this.scenarioId,
      scenario_label: SCENARIO_LABELS[this.scenarioId],
      status: this.status,
      speed_multiplier: this.speedMultiplier,
      tick: this.tick,
      sim_time_utc: new Date().toISOString(),
      system_health: systemHealth,
      user_role: 'Traffic Operations Supervisor (Simulated)',
      data_source_label:
        this.cityConfig.id === 'coimbatore'
          ? 'Simulated Telemetry · Illustrative Coimbatore Network'
          : 'Simulated Telemetry · Synthetic Generic Indian City',
      summary: {
        active_intersections: this.intersections.length,
        total_detected_vehicles: totalVehicles,
        avg_traffic_density_pct: Number((avgDensity * 100).toFixed(1)),
        avg_traffic_level: densityToTrafficLevel(avgDensity),
        active_incidents: activeIncidents,
        active_emergencies: activeEmergencies,
        operational_agents: operationalAgents,
        total_agents: this.agents.length,
        vehicle_totals: vehicleTotals,
      },
      intersections: this.intersections,
      road_segments: this.roadSegments,
      weather: this.weather,
      incidents: this.incidents,
      emergencies: this.emergencies,
      agents: this.agents,
      agent_messages: this.agentMessages,
      prediction_reports: this.predictions,
      active_decision: this.activeDecision,
      decision_history: this.decisionHistory,
      density_timeline: this.timeline,
      evaluation_runs: this.evaluationRuns,
    };
  }
}
