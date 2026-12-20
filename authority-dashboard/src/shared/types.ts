export type CityId = 'coimbatore' | 'generic_indian_city';

export type TrafficLevel = 'FREE_FLOW' | 'MODERATE' | 'HEAVY' | 'SEVERE';

export type DataOrigin = 'SIMULATED' | 'EXTERNAL' | 'DETECTED' | 'REPORTED' | 'VERIFIED' | 'ILLUSTRATIVE';

export type ScenarioId =
  | 'normal_mixed'
  | 'peak_hour'
  | 'road_obstruction'
  | 'emergency_vehicle'
  | 'conflicting_agents'
  | 'generic_city_switch';

export type AgentId =
  | 'traffic_monitoring_agent'
  | 'congestion_prediction_agent'
  | 'incident_detection_agent'
  | 'road_safety_agent'
  | 'emergency_coordination_agent'
  | 'road_context_agent';

export interface VehicleCounts {
  two_wheelers: number;
  cars: number;
  auto_rickshaws: number;
  buses: number;
  trucks: number;
  vans: number;
  cycles: number;
  pedestrians: number;
}

export interface IntersectionConfig {
  id: string;
  name: string;
  road_type: string;
  lat: number;
  lon: number;
  map_x: number;
  map_y: number;
  lanes: number;
  has_pedestrian_crossing: boolean;
  has_bus_stop: boolean;
  zone_type: string;
  base_demand: number;
  pedestrian_base: number;
}

export interface RoadSegmentConfig {
  id: string;
  name: string;
  from: string;
  to: string;
  road_class: 'arterial' | 'local';
  length_m: number;
  speed_limit_kmph: number;
  capacity_pcu_hr: number;
}

export interface CityConfig {
  id: CityId;
  name: string;
  subtitle: string;
  data_classification: string;
  geometry_notice: string;
  center: { lat: number; lon: number };
  timezone: string;
  weather_baseline: {
    condition: string;
    rain_intensity_mm_hr: number;
    visibility_km: number;
    road_friction_factor: number;
  };
  vehicle_mix_baseline: Record<keyof Omit<VehicleCounts, 'pedestrians'>, number>;
  intersections: IntersectionConfig[];
  road_segments: RoadSegmentConfig[];
}

export interface IntersectionState extends IntersectionConfig {
  vehicle_count: number;
  counts: VehicleCounts;
  queue_length_m: number;
  occupancy_pct: number;
  density_score: number;
  traffic_level: TrafficLevel;
  avg_speed_kmph: number;
  predicted_level: TrafficLevel;
  predicted_queue_m: number;
  signal_phase: 'NS_GREEN' | 'EW_GREEN' | 'PEDESTRIAN_ALL_RED' | 'EMERGENCY_CORRIDOR';
  pedestrian_crossing_active: boolean;
  obstruction_active: boolean;
  emergency_priority_active: boolean;
  latest_recommendation: string;
  data_origin: DataOrigin;
}

export interface RoadSegmentState extends RoadSegmentConfig {
  density_score: number;
  traffic_level: TrafficLevel;
  avg_speed_kmph: number;
  obstruction_active: boolean;
}

export interface WeatherState {
  condition: 'Clear' | 'Light Rain' | 'Heavy Rain';
  rain_intensity_mm_hr: number;
  visibility_km: number;
  road_friction_factor: number;
  freshness_seconds: number;
  observed_at: string;
  data_origin: DataOrigin;
}

export type IncidentCategory =
  | 'SUDDEN_SLOWDOWN'
  | 'POSSIBLE_STALLED_VEHICLE'
  | 'ROAD_OBSTRUCTION'
  | 'UNUSUAL_QUEUE_FORMATION'
  | 'ROAD_CLOSURE';

export type IncidentVerificationStatus =
  | 'UNVERIFIED_ANOMALY'
  | 'VERIFIED'
  | 'FALSE_ALERT'
  | 'RESOLVED';

export interface IncidentRecord {
  id: string;
  city_id: CityId;
  intersection_id: string;
  intersection_name: string;
  category: IncidentCategory;
  evidence_source: string;
  data_origin: DataOrigin;
  verification_status: IncidentVerificationStatus;
  confidence: number;
  description: string;
  detected_at: string;
  resolved_at: string | null;
}

export interface EmergencyRequest {
  id: string;
  city_id: CityId;
  emergency_type: 'AMBULANCE' | 'FIRE_TENDER' | 'TRAUMA_CONVOY';
  origin_intersection_id: string;
  origin_name: string;
  destination_intersection_id: string;
  destination_name: string;
  route_intersection_ids: string[];
  route_intersection_names: string[];
  verification_status: 'VERIFIED_SIMULATED' | 'PENDING_VERIFICATION';
  request_status: 'ACTIVE' | 'CORRIDOR_PRIORITIZED' | 'SAFETY_HELD' | 'COMPLETED';
  progress_pct: number;
  current_intersection_id: string;
  safety_checks: string[];
  coordination_recommendation: string;
  created_at: string;
}

export interface AgentMessage {
  message_id: string;
  correlation_id: string;
  sender: AgentId;
  receiver: 'coordination_engine' | AgentId;
  message_type: string;
  timestamp: string;
  intersection_id: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  confidence: number;
  payload: Record<string, unknown>;
  processing_status: 'DELIVERED' | 'PROCESSED' | 'STALE_REJECTED';
}

export interface AgentStatusCard {
  id: AgentId;
  name: string;
  role_summary: string;
  status: 'ACTIVE' | 'WAITING' | 'DEGRADED';
  current_task: string;
  latest_message: string;
  last_update: string;
  confidence: number | null;
  messages_emitted: number;
}

export interface PredictionHorizon {
  horizon_minutes: 5 | 10 | 15;
  predicted_density: number;
  predicted_queue_m: number;
  predicted_level: TrafficLevel;
  confidence: number;
}

export interface FeatureContribution {
  feature: string;
  impact_pct: number;
  direction: 'INCREASING' | 'DECREASING' | 'NEUTRAL';
}

export interface PredictionTimelinePoint {
  label: string;
  actual_density: number | null;
  predicted_density: number;
}

export interface PredictionReport {
  intersection_id: string;
  intersection_name: string;
  model_name: string;
  data_origin: 'SIMULATED' | 'ILLUSTRATIVE';
  generated_at: string;
  current_density: number;
  current_level: TrafficLevel;
  predicted_queue_growth_m: number;
  horizons: PredictionHorizon[];
  propagation_warning: boolean;
  propagation_targets: string[];
  feature_contributions: FeatureContribution[];
  timeline: PredictionTimelinePoint[];
  evaluated_mae: number | null;
  evaluated_rmse: number | null;
  evaluation_samples: number;
}

export interface CandidateAction {
  action_id: string;
  title: string;
  proposed_by: AgentId;
  utility_score: number;
  feasible: boolean;
  rejection_reason?: string;
  rule_id?: string;
  expected_wait_delta_pct: number;
  expected_ped_safety_ok: boolean;
}

export interface ConflictResolutionDecision {
  id: string;
  correlation_id: string;
  city_id: CityId;
  intersection_id: string;
  intersection_name: string;
  timestamp: string;
  freshness_verified: boolean;
  stale_or_missing_agents: AgentId[];
  incoming_recommendations: Array<{
    agent_id: AgentId;
    agent_name: string;
    recommendation: string;
    priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    confidence: number;
    fresh: boolean;
  }>;
  conflicts: Array<{
    conflict_id: string;
    between: [string, string];
    description: string;
    severity: 'HIGH' | 'CRITICAL';
  }>;
  safety_constraints: Array<{
    rule_id: string;
    rule_name: string;
    status: 'ENFORCED' | 'SATISFIED';
    detail: string;
  }>;
  feasible_actions: CandidateAction[];
  rejected_actions: CandidateAction[];
  final_recommendation: string;
  expected_impact: string;
  explanation: string;
  approval_status: 'PENDING_OPERATOR_APPROVAL' | 'APPROVED_SIMULATED' | 'REJECTED_BY_OPERATOR';
}

export interface StrategyMetricRow {
  strategy: 'FIXED_TIME' | 'QUEUE_RESPONSIVE' | 'NEXUS_COORDINATED';
  label: string;
  avg_wait_time_s: number;
  avg_travel_time_s: number;
  max_queue_m: number;
  throughput_veh_hr: number;
  pedestrian_wait_s: number;
  emergency_delay_s: number;
  prediction_mae: number | null;
  incident_precision: number | null;
  incident_recall: number | null;
  coordination_latency_ms: number;
}

export interface EvaluationRunResult {
  run_id: string;
  scenario_id: ScenarioId;
  scenario_name: string;
  city_id: CityId;
  data_origin: 'LIVE_SIMULATION_RUN' | 'ILLUSTRATIVE_BENCHMARK_SCENARIO';
  ticks_completed: number;
  recorded_at: string;
  strategies: StrategyMetricRow[];
}

export interface DensityTimelinePoint {
  tick: number;
  timestamp: string;
  avg_density_pct: number;
  predicted_density_pct: number;
  total_vehicles: number;
  avg_queue_m: number;
}

export interface SimulationSnapshot {
  simulation_run_id: string;
  engine_label: string;
  city: CityConfig;
  available_cities: Array<{ id: CityId; name: string; subtitle: string; data_classification: string }>;
  scenario_id: ScenarioId;
  scenario_label: string;
  status: 'RUNNING' | 'PAUSED';
  speed_multiplier: number;
  tick: number;
  sim_time_utc: string;
  system_health: 'NOMINAL' | 'ELEVATED_LOAD' | 'CONFLICT_ALERT';
  user_role: 'Traffic Operations Supervisor (Simulated)';
  data_source_label: string;
  summary: {
    active_intersections: number;
    total_detected_vehicles: number;
    avg_traffic_density_pct: number;
    avg_traffic_level: TrafficLevel;
    active_incidents: number;
    active_emergencies: number;
    operational_agents: number;
    total_agents: number;
    vehicle_totals: VehicleCounts;
  };
  intersections: IntersectionState[];
  road_segments: RoadSegmentState[];
  weather: WeatherState;
  incidents: IncidentRecord[];
  emergencies: EmergencyRequest[];
  agents: AgentStatusCard[];
  agent_messages: AgentMessage[];
  prediction_reports: PredictionReport[];
  active_decision: ConflictResolutionDecision | null;
  decision_history: ConflictResolutionDecision[];
  density_timeline: DensityTimelinePoint[];
  evaluation_runs: EvaluationRunResult[];
}
