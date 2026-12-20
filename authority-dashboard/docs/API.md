# NEXUS REST & WebSocket API Documentation

All timestamps are formatted in ISO-8601 UTC.

## WebSocket Endpoint

- `WS /ws/live`
  - On connect: emits `{ "type": "snapshot:init", "payload": SimulationSnapshot }`
  - On every simulation tick or state mutation: emits `{ "type": "snapshot:update", "payload": SimulationSnapshot }`

## REST Endpoints

### `GET /api/health`
Returns server health, active engine label, city ID, and current simulation tick.

### `GET /api/state`
Returns the full authoritative `SimulationSnapshot`.

### `POST /api/simulation/control`
Controls simulation lifecycle, speed, city network, and prepared demo scenarios.
Body examples:
- `{ "action": "start" | "pause" | "resume" }`
- `{ "action": "reset", "scenario": "normal_mixed", "cityId": "coimbatore" }`
- `{ "action": "speed", "speed": 2 }`
- `{ "action": "city", "cityId": "generic_indian_city" }`
- `{ "action": "scenario", "scenario": "conflicting_agents" }`

### `POST /api/prediction/run`
Triggers an immediate forecast cycle across all intersections (`{ "intersectionId"?: string }`).

### `POST /api/incidents`
Triggers a simulated anomaly (`{ "intersectionId": string, "category": IncidentCategory }`).

### `PATCH /api/incidents/:id`
Updates anomaly verification status (`{ "status": "VERIFIED" | "FALSE_ALERT" | "RESOLVED" }`).

### `POST /api/emergencies`
Creates a simulated emergency corridor request (`{ "emergencyType": "AMBULANCE" | "FIRE_TENDER" | "TRAUMA_CONVOY", "originId": string, "destinationId": string, "verificationStatus": "VERIFIED_SIMULATED" | "PENDING_VERIFICATION" }`).

### `POST /api/decisions/:id/approval`
Records simulated operator approval or rejection (`{ "approved": boolean }`).

### `POST /api/weather`
Updates simulated weather telemetry (`{ "condition": "Clear" | "Light Rain" | "Heavy Rain" }`).
