-- NEXUS Initial Seed Data (UTC Timestamps, Explicit Simulated / Illustrative Labeling)

INSERT INTO cities (id, name, subtitle, data_classification, center_lat, center_lon, timezone) VALUES
  ('coimbatore', 'Coimbatore, Tamil Nadu', 'Illustrative Coimbatore Urban Corridor Network', 'ILLUSTRATIVE_CONFIGURED_NETWORK', 11.0168, 76.9558, 'Asia/Kolkata'),
  ('generic_indian_city', 'Generic Indian City', 'Reusable Indian Mixed-Traffic Arterial & Local Network', 'SYNTHETIC_REFERENCE_NETWORK', 20.5937, 78.9629, 'Asia/Kolkata')
ON CONFLICT (id) DO NOTHING;

INSERT INTO agents (id, name, role_summary, status) VALUES
  ('traffic_monitoring_agent', 'Traffic Monitoring Agent', 'Monitors mixed-traffic counts, queue lengths, road occupancy, and density.', 'ACTIVE'),
  ('congestion_prediction_agent', 'Congestion Prediction Agent', 'Forecasts 5/10/15-minute traffic density, queue growth, and spillover propagation.', 'ACTIVE'),
  ('incident_detection_agent', 'Incident Detection Agent', 'Detects sudden slowdowns, unusual queues, and possible road obstructions.', 'ACTIVE'),
  ('road_safety_agent', 'Road Safety Agent', 'Enforces pedestrian crossing windows, safety envelopes, and hard rules.', 'ACTIVE'),
  ('emergency_coordination_agent', 'Emergency Coordination Agent', 'Processes verified simulated emergency corridors and tracks travel progress.', 'ACTIVE'),
  ('road_context_agent', 'Road Context Agent', 'Tracks weather, rain friction, roadwork, closures, and external-data freshness.', 'ACTIVE')
ON CONFLICT (id) DO NOTHING;
