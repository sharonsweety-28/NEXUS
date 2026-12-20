-- NEXUS PostgreSQL (+ optional PostGIS) Relational Database Schema
-- All timestamps stored in UTC (TIMESTAMPTZ).
-- Data origins are explicitly distinguished across simulated, external, detected, reported, and verified sources.

CREATE TABLE IF NOT EXISTS cities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  data_classification TEXT NOT NULL CHECK (data_classification IN ('ILLUSTRATIVE_CONFIGURED_NETWORK', 'SYNTHETIC_REFERENCE_NETWORK', 'VERIFIED_GIS_NETWORK')),
  center_lat DOUBLE PRECISION NOT NULL,
  center_lon DOUBLE PRECISION NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS intersections (
  id TEXT PRIMARY KEY,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  road_type TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL,
  lanes INTEGER NOT NULL CHECK (lanes > 0),
  has_pedestrian_crossing BOOLEAN NOT NULL DEFAULT TRUE,
  has_bus_stop BOOLEAN NOT NULL DEFAULT FALSE,
  zone_type TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS road_segments (
  id TEXT PRIMARY KEY,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  from_intersection_id TEXT NOT NULL REFERENCES intersections(id) ON DELETE CASCADE,
  to_intersection_id TEXT NOT NULL REFERENCES intersections(id) ON DELETE CASCADE,
  road_class TEXT NOT NULL CHECK (road_class IN ('arterial', 'local')),
  length_m INTEGER NOT NULL CHECK (length_m > 0),
  speed_limit_kmph INTEGER NOT NULL CHECK (speed_limit_kmph > 0),
  capacity_pcu_hr INTEGER NOT NULL CHECK (capacity_pcu_hr > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cameras (
  id TEXT PRIMARY KEY,
  intersection_id TEXT NOT NULL REFERENCES intersections(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  source_mode TEXT NOT NULL CHECK (source_mode IN ('SIMULATED_FEED', 'SAMPLE_VIDEO', 'RTSP_UNCONFIGURED')),
  roi_polygon_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS simulation_runs (
  id TEXT PRIMARY KEY,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  scenario_id TEXT NOT NULL,
  engine_type TEXT NOT NULL CHECK (engine_type IN ('PYTHON_MESOSCOPIC_FALLBACK', 'NODE_MESOSCOPIC_FALLBACK', 'SUMO_TRACI')),
  status TEXT NOT NULL CHECK (status IN ('RUNNING', 'PAUSED', 'COMPLETED', 'RESET')),
  speed_multiplier NUMERIC(4,2) NOT NULL DEFAULT 1.00,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS traffic_observations (
  id BIGSERIAL PRIMARY KEY,
  simulation_run_id TEXT REFERENCES simulation_runs(id) ON DELETE CASCADE,
  intersection_id TEXT NOT NULL REFERENCES intersections(id) ON DELETE CASCADE,
  data_origin TEXT NOT NULL CHECK (data_origin IN ('SIMULATED', 'DETECTED', 'EXTERNAL', 'VERIFIED')),
  vehicle_count INTEGER NOT NULL DEFAULT 0,
  two_wheeler_count INTEGER NOT NULL DEFAULT 0,
  car_count INTEGER NOT NULL DEFAULT 0,
  auto_rickshaw_count INTEGER NOT NULL DEFAULT 0,
  bus_count INTEGER NOT NULL DEFAULT 0,
  truck_count INTEGER NOT NULL DEFAULT 0,
  van_count INTEGER NOT NULL DEFAULT 0,
  cycle_count INTEGER NOT NULL DEFAULT 0,
  pedestrian_count INTEGER NOT NULL DEFAULT 0,
  queue_length_m NUMERIC(6,2) NOT NULL DEFAULT 0,
  occupancy_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
  density_score NUMERIC(5,3) NOT NULL DEFAULT 0,
  traffic_level TEXT NOT NULL CHECK (traffic_level IN ('FREE_FLOW', 'MODERATE', 'HEAVY', 'SEVERE')),
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS predictions (
  id TEXT PRIMARY KEY,
  intersection_id TEXT NOT NULL REFERENCES intersections(id) ON DELETE CASCADE,
  model_name TEXT NOT NULL,
  data_origin TEXT NOT NULL CHECK (data_origin IN ('SIMULATED', 'ILLUSTRATIVE', 'EVALUATED')),
  horizon_minutes INTEGER NOT NULL CHECK (horizon_minutes IN (5, 10, 15)),
  predicted_density NUMERIC(5,3) NOT NULL,
  predicted_queue_m NUMERIC(6,2) NOT NULL,
  predicted_level TEXT NOT NULL CHECK (predicted_level IN ('FREE_FLOW', 'MODERATE', 'HEAVY', 'SEVERE')),
  confidence NUMERIC(4,3) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  propagation_warning BOOLEAN NOT NULL DEFAULT FALSE,
  feature_contributions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  intersection_id TEXT NOT NULL REFERENCES intersections(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('SUDDEN_SLOWDOWN', 'POSSIBLE_STALLED_VEHICLE', 'ROAD_OBSTRUCTION', 'UNUSUAL_QUEUE_FORMATION', 'ROAD_CLOSURE')),
  evidence_source TEXT NOT NULL,
  data_origin TEXT NOT NULL CHECK (data_origin IN ('SIMULATED', 'DETECTED', 'REPORTED')),
  verification_status TEXT NOT NULL CHECK (verification_status IN ('UNVERIFIED_ANOMALY', 'VERIFIED', 'FALSE_ALERT', 'RESOLVED')),
  confidence NUMERIC(4,3) NOT NULL,
  description TEXT NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS weather_observations (
  id BIGSERIAL PRIMARY KEY,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  data_origin TEXT NOT NULL CHECK (data_origin IN ('SIMULATED', 'EXTERNAL')),
  condition TEXT NOT NULL,
  rain_intensity_mm_hr NUMERIC(5,2) NOT NULL DEFAULT 0,
  visibility_km NUMERIC(4,1) NOT NULL DEFAULT 10.0,
  road_friction_factor NUMERIC(3,2) NOT NULL DEFAULT 1.00,
  freshness_seconds INTEGER NOT NULL DEFAULT 0,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS emergency_requests (
  id TEXT PRIMARY KEY,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  emergency_type TEXT NOT NULL CHECK (emergency_type IN ('AMBULANCE', 'FIRE_TENDER', 'TRAUMA_CONVOY')),
  origin_intersection_id TEXT NOT NULL REFERENCES intersections(id),
  destination_intersection_id TEXT NOT NULL REFERENCES intersections(id),
  route_intersection_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('VERIFIED_SIMULATED', 'PENDING_VERIFICATION')),
  request_status TEXT NOT NULL CHECK (request_status IN ('ACTIVE', 'CORRIDOR_PRIORITIZED', 'SAFETY_HELD', 'COMPLETED')),
  progress_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role_summary TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'WAITING', 'DEGRADED')),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agent_messages (
  message_id TEXT PRIMARY KEY,
  correlation_id TEXT NOT NULL,
  sender TEXT NOT NULL REFERENCES agents(id),
  receiver TEXT NOT NULL,
  message_type TEXT NOT NULL,
  intersection_id TEXT REFERENCES intersections(id) ON DELETE SET NULL,
  priority TEXT NOT NULL CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  confidence NUMERIC(4,3) NOT NULL,
  payload JSONB NOT NULL,
  processing_status TEXT NOT NULL CHECK (processing_status IN ('DELIVERED', 'PROCESSED', 'STALE_REJECTED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS recommendations (
  id TEXT PRIMARY KEY,
  correlation_id TEXT NOT NULL,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  intersection_id TEXT NOT NULL REFERENCES intersections(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  explanation TEXT NOT NULL,
  expected_impact TEXT NOT NULL,
  conflicts_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  safety_constraints_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  feasible_actions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  rejected_actions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  approval_status TEXT NOT NULL CHECK (approval_status IN ('PENDING_OPERATOR_APPROVAL', 'APPROVED_SIMULATED', 'REJECTED_BY_OPERATOR')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS recommendation_evaluations (
  id BIGSERIAL PRIMARY KEY,
  simulation_run_id TEXT NOT NULL REFERENCES simulation_runs(id) ON DELETE CASCADE,
  strategy TEXT NOT NULL CHECK (strategy IN ('FIXED_TIME', 'QUEUE_RESPONSIVE', 'NEXUS_COORDINATED')),
  data_origin TEXT NOT NULL CHECK (data_origin IN ('SIMULATED_RUN', 'ILLUSTRATIVE_BENCHMARK')),
  avg_wait_time_s NUMERIC(6,2) NOT NULL,
  avg_travel_time_s NUMERIC(7,2) NOT NULL,
  max_queue_m NUMERIC(6,2) NOT NULL,
  throughput_veh_hr INTEGER NOT NULL,
  pedestrian_wait_s NUMERIC(6,2) NOT NULL,
  emergency_delay_s NUMERIC(6,2) NOT NULL,
  prediction_mae NUMERIC(5,3) NOT NULL,
  incident_precision NUMERIC(4,3) NOT NULL,
  incident_recall NUMERIC(4,3) NOT NULL,
  coordination_latency_ms NUMERIC(6,2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_role TEXT NOT NULL,
  action_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_traffic_obs_intersection_time ON traffic_observations(intersection_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_messages_corr ON agent_messages(correlation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_city_status ON incidents(city_id, verification_status);
CREATE INDEX IF NOT EXISTS idx_recommendations_city_time ON recommendations(city_id, created_at DESC);
