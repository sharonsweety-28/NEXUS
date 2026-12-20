# NEXUS — Adaptive and Explainable Traffic Intelligence System

NEXUS is an Indian-road-aware, predictive, and explainable multi-agent traffic intelligence prototype designed for smart-city operations and hackathon demonstration.

> **Simulation & Epistemic Transparency Notice:** All traffic telemetry, city network topologies, and evaluation runs in this prototype operate inside an isolated simulation sandbox. NEXUS never connects to or controls live public traffic signals, and clearly separates simulated, sample-frame demo, and illustrative benchmark data.

## Core Capabilities

1. **Two Configurable Road Networks**
   - `config/cities/coimbatore.yaml` — Illustrative Coimbatore corridor network (Gandhipuram, Avinashi Rd, RS Puram, Town Hall, Ukkadam, Peelamedu, Sungam, Singanallur).
   - `config/cities/generic_indian_city.yaml` — Reusable synthetic Indian urban network with arterial roads, local streets, school zones, and markets.
2. **Indian Mixed-Traffic & Vision Demo**
   - Models 8 road-user classes (two-wheelers, cars, auto-rickshaws, buses, trucks, vans, cycles, pedestrians) using non-lane polygon road-region occupancy.
3. **Baseline AI Congestion Prediction**
   - 5, 10, and 15-minute forecasts using moving-average trend slopes, corridor inflow pressure, and rain friction, reporting measured MAE/RMSE only after observed horizon samples accumulate.
4. **Six Independent AI Agent Modules**
   - Traffic Monitoring Agent
   - Congestion Prediction Agent
   - Incident Detection Agent
   - Road Safety Agent
   - Emergency Coordination Agent
   - Road Context Agent
5. **Deterministic Safety-Aware Conflict Resolution**
   - Validates message freshness (missing/stale responses are never treated as approval), enforces hard deterministic safety constraints (`RULE-SAFE-01` through `RULE-SAFE-04`), ranks feasible actions transparently, explains rejected actions, and requires simulated operator approval.
6. **Demo Mode & 9-Step Judge Presentation Mode**
   - Six prepared scenarios + one-click **START JUDGE DEMO** walkthrough.

## Tech Stack & Architecture

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Lucide Icons, live WebSocket synchronization (`/ws/live`).
- **Backend:** Express + WebSocket server (`server.ts`) on port `3000`, YAML city loader (`js-yaml`), modular simulation/prediction/agent/coordination engines under `src/server/`.
- **Database Schema:** Full 15-table PostgreSQL DDL and seed files provided in `database/schema.sql` and `database/seed.sql`.

## Local Setup & Run Instructions

```bash
# 1. Install dependencies
npm install

# 2. Start the full-stack server (Express + WebSockets + Vite) on port 3000
npm run dev

# 3. Run automated unit & API tests
npm test

# 4. Type-check and build production bundle
npm run lint
npm run build
```

Open `http://localhost:3000` in your browser. Use **DEMO MODE** or **START JUDGE DEMO** in the top navigation bar to run the guided presentation.
