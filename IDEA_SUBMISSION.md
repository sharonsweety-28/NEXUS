# Nexus — Idea Submission (Road Safety Hackathon 2027, IIT Madras)

## 1. Theme
**Primary Theme:** Emergency Care that Saves Crash Victims (Theme 3)  
**Supporting Focus (High-Risk Victims):** Protecting Two-Wheeler Riders and Pedestrians (Theme 2)

> Navigation and traffic routing inside **Nexus** are used strictly as safety mechanisms—to clear corridors for ambulances, prevent secondary crashes around stranded vehicles, and warn two-wheeler riders of hazards—never as standalone congestion or parking tools.

---

## 2. Problem Definition
India's crash severity has climbed to **36.3 deaths per 100 accidents** (up from 21.6 in 2005; *Road Safety Hackathon 2027 problem brief, 2024 data*). Two-wheeler occupants (**46.2%**) and pedestrians (**20.6%**) account for over two-thirds of road deaths, and ages 18–45 make up **66.1%**.

Three specific failures turn survivable crashes into fatalities inside the **Golden Hour**:
1. **Delayed detection & dispatch:** Response often waits for a bystander call, with no simultaneous pre-alert to hospital trauma bays or nearby trained responders.
2. **Blocked ambulance corridors & secondary crashes:** Drivers ahead of an ambulance aren't told in time to move left or hold at junctions, and stranded riders on roadsides risk secondary collisions.
3. **Noisy, screen-heavy hazard reporting:** Mass alerts distract riders, especially on two wheels, and slow down verification of dangerous potholes, waterlogging, or crashes.

---

## 3. Target Road Users & Place
- **Primary users:** Crash victims (especially two-wheeler riders), ambulance crews, hospital trauma desks, police dispatch, and community first-aid / roadside helpers.
- **Proof-of-concept location:** **Gandhipuram, Coimbatore, Tamil Nadu** — mapped on real OpenStreetMap roads and real hospitals, police stations, and repair shops (`data/roads.json`, `data/places.json`, `data/services.json`).

---

## 4. Proposed Solution: Nexus
**Nexus** connects the **control room** (`index.html`), **driver/rider phones** (`user.html`), and a **live sync relay** (`tools/serve.py`) across five integrated safety pillars:

1. **Golden Hour Emergency & Trauma-Readiness Loop:**
   - Automatic crash detection (`DeviceMotion` impact > 28 m/s² with a **10-second voice-spoken cancel countdown** to prevent false alarms) or one-tap SOS.
   - Simultaneous dispatch to hospital (with **Trauma Bay Pre-Alert**), police, ambulance, and nearest trained first-aid volunteers.
   - Live ambulance lane-clearing alerts (*"Move to the left and slow down"*, *"Stop at the junction"*, *"Don't overtake"* — shown once per pass with tap-to-dismiss).
   - Live **Golden Hour tracker** monitoring elapsed time, first-aid arrival, ambulance arrival, and hospital arrival.
2. **Two-Tier Community First-Response ("My People" + "Nearby Now"):**
   - Alerts **My people** (trusted contacts anywhere in the city) and **Nearby now** (helpers within 2 km).
   - First-aid requests show **Golden Hour elapsed**, triage context, **responder ETA vs. ambulance ETA**, Google Maps turn-by-turn directions, and a structured on-scene checklist (keep rider still & helmet on, pressure on bleeding, hazard lights on).
   - Stranded-rider roadside help matches riders to nearby helpers and real repair shops while warning approaching traffic to shift right.
3. **"Ask the Crowd" 3-Rider Hazard Verification:**
   - When a pothole, blocked road, or waterlogging is reported, Nexus asks **only the 3 closest, highest-trust riders** heading toward that spot—no spam to unrelated drivers.
4. **Zero-Glance Two-Wheeler & Pedestrian Protection:**
   - Built-in device text-to-speech announces turns, hazard speed drops (**15 km/h** for potholes on two wheels), wet-road warnings, and interrupting ambulance alerts.
   - Traffic overlay is hidden by default while riding to reduce visual distraction.
5. **Fail-Safe 6-Agent Safety Engine:**
   - Six specialized agents (*Traffic Monitoring, Congestion Forecast, Incident Detection, Road Safety, Emergency Coordination, Road Context*) report to one coordinator with a **30-second freshness rule**.
   - Deterministic guardrails: `SAFE-01` (never skip pedestrian crossings), `SAFE-02` (never push traffic into a blocked road), `SAFE-03` (require fresh Road Safety Agent confirmation), `SAFE-04` (extra all-red crossing time on wet roads). If the Road Safety Agent stops responding, unsafe rerouting **halts automatically**.

---

## 5. Novelty
1. **Safety-Gated Multi-Agent Coordination (not black-box AI):** Every reroute or corridor decision is vetoed by deterministic rules (`SAFE-01` to `SAFE-04`) and a 30 s liveness heartbeat—provably safe under failure.
2. **Targeted 3-Rider "Ask the Crowd" Verification:** Cuts verification time by **83%** with **0 wrong outcomes** and disturbs only **3.1 of ~119** nearby riders.
3. **Dual-Tier Community Golden Hour Mesh:** Pairs trusted contacts (*My people*) with a dynamic 2 km hyperlocal mesh (*Nearby now*) to start first aid **minutes before an ambulance arrives** and prevent secondary crashes.
4. **Zero-Glance, Impact-Triggered Two-Wheeler Protection:** Combines `DeviceMotion` Auto-SOS (10 s cancel window) with hands-free voice alerts tuned specifically to two-wheelers.

---

## 6. Evidence & Measured Road Safety Impact
All results are reproducible from the repository (synthetic simulation on real Gandhipuram OpenStreetMap geometry):

| Experiment | Command | Baseline | Nexus | Improvement |
|---|---|---|---|---|
| **Crash-to-First-Aid** | `node tools/headless-run.mjs 20` | 291 s | **120 s** | **171 s faster (59%)** |
| **Ambulance on Scene** | `node tools/headless-run.mjs 20` | 291 s | **125 s** | **166 s faster (57%)** |
| **Patient at Hospital** | `node tools/headless-run.mjs 20` | 702 s | **549 s** | **153 s faster (22%)** |
| **Real Pothole Confirmed** | `node tools/crowd-check.mjs` | 22/24 in 170 s | **24/24 in 29 s** | **83% faster** |
| **False Alarm Cleared** | `node tools/crowd-check.mjs` | 20/27 in 279 s | **26/27 in 73 s** | **74% faster, 0 wrong** |
| **Riders Disturbed / Report** | `node tools/crowd-check.mjs` | Passers-by | **3.1 / ~119 riders** | Minimal distraction |
| **Forecast Error (MAE, n=200)** | `node tools/agents-check.mjs` | 0.097 (naive) | **0.091** | Modest gain over baseline |

*(Sources: Road Safety Hackathon 2027 problem brief for 2024 national statistics; OpenStreetMap for Gandhipuram roads/hospitals/police/repair shops; our repository scripts for all simulation metrics.)*

---

## 7. Honest Limitations & Failure Cases
- **Urban prototype vs. rural highways:** 70.8% of road deaths occur in rural areas. Our prototype runs on dense urban Gandhipuram roads; rural deployment needs **SMS/offline relay fallback** and wider responder radii.
- **Sensor false positives (potholes/drops):** Phone accelerometer spikes can mimic a crash on bad roads or phone drops, which is why Nexus enforces a **10-second voice-spoken cancel countdown**. Real deployment should fuse speed-drop + audio + GPS deceleration.
- **Night & heavy rain:** Rain speed/braking margins (`SAFE-04`) are modeled, while real-world night visibility hazards are not yet detected by camera.
- **Privacy & persistence:** Prototype relays events in server memory over HTTP Wi-Fi with simulated positions. Production requires HTTPS, real GPS, OS push notifications, end-to-end encrypted contact lists, and role-based hospital access.
- **Forecast accuracy:** Our synthetic forecast (`MAE 0.091`) beats naive "no change" (`0.097`) only modestly; real field data is required before production reliance.

---

## 8. Feasibility & Post-Pilot Deployment Plan
- **Phase 1 — Campus / Ward Pilot (Months 1–3):** Deploy HTTPS progressive web app (PWA) with 100–300 student/delivery two-wheeler volunteers around one Coimbatore corridor + 1 partner hospital ER & local police station. Measure real false-SOS rate, alert-response latency, and battery use.
- **Phase 2 — Emergency Integration (Months 4–6):** Connect webhook/API dispatch to 108/EMS control rooms, add multi-language voice (Tamil, Hindi, English), and add SMS fallback for low-signal rural highways.
- **Phase 3 — City & Highway Scale (Months 6–12):** Fuse real GPS/speed-drop crash confirmation with municipal pothole/waterlogging work-order tracking and trauma-bed availability APIs.
