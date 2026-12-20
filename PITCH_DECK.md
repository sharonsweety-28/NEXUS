# Nexus — 10-Slide Pitch Deck (Road Safety Hackathon 2027, IIT Madras)

**Theme 3:** Emergency Care that Saves Crash Victims *(with Two-Wheeler & Pedestrian Protection)*  
**Team / Prototype:** Nexus — Running on real Gandhipuram, Coimbatore roads (OpenStreetMap)

---

## Slide 1 — Novelty First: Saving Minutes in the Golden Hour
- **Title:** **Nexus** — Fail-Safe Emergency Care & Community First-Response
- **Tagline:** *Every second saved before the ambulance arrives saves a life.*
- **4 Core Novelties (at a glance):**
  1. **Safety-Gated 6-Agent Engine** — Deterministic rules (`SAFE-01`–`04`) + 30 s fail-safe halt.
  2. **Two-Tier Community Golden Hour Mesh** — *My people* + *Nearby now* (2 km) start care before EMS arrives.
  3. **Targeted "Ask the Crowd" (3 Riders)** — Confirms hazards **83% faster** with **0 wrong outcomes**.
  4. **Zero-Glance Auto-SOS** — `DeviceMotion` impact detection (10 s cancel) + hands-free voice guidance.

---

## Slide 2 — The Problem We Are Solving
- **36.3 deaths per 100 accidents** in India (2024 data, up from 21.6 in 2005).
- **Two-wheelers (46.2%) + Pedestrians (20.6%)** = over **two-thirds** of all fatalities.
- **Why survivable crashes turn fatal:**
  - Detection waits for a bystander call; no trauma-bay pre-alert.
  - Drivers ahead don't clear ambulance lanes; stranded riders face secondary crashes.
  - Noisy crowd-apps distract riders and delay hazard verification.

---

## Slide 3 — Meet Nexus (Theme 3 Solution Overview)
- **Control Room (`index.html`) + Driver Phone App (`user.html`) + Live Relay (`tools/serve.py`)**
- Built on real **Gandhipuram, Coimbatore** OpenStreetMap roads, hospitals, police stations, and repair shops.
- **Clear safety framing:** Routing is strictly a tool to clear ambulance corridors and keep riders away from crashes, potholes, and floods.

---

## Slide 4 — Pillar 1: Golden Hour Emergency & Trauma-Readiness
- **One crash triggers everyone at once:** Hospital (Trauma Bay Pre-Alert), Police, Ambulance, Nearby First-Aid Volunteers.
- **Auto-SOS:** Phone accelerometer (`> 28 m/s²`) triggers a **10-second voice-spoken cancel countdown**.
- **Lane-Clearing Alerts:** Drivers ahead hear *"Move to the left and slow down"* / *"Stop at the junction"* / *"Don't overtake"* (once per pass, tap-to-dismiss).
- **Live Golden Hour Bar:** Tracks elapsed `mm:ss / 60:00`, trauma pre-alert, first-aid, ambulance, and hospital arrival.

---

## Slide 5 — Pillar 2: Two-Tier Community First-Response
- **My People:** Trusted family/team contacts alerted **anywhere in the city**.
- **Nearby Now (2 km Mesh):** Registered helpers within 2 km receive crash first-aid requests showing **their ETA vs. the ambulance ETA**, Google Maps directions, and an actionable **First-Aid Checklist**.
- **Secondary-Crash Prevention:** Stranded-rider breakdowns warn approaching traffic to shift right while matching helpers and real OSM repair shops.

---

## Slide 6 — Pillar 3: "Ask the Crowd" (Targeted 3-Rider Verification)
- **No spam:** Nexus asks **only the 3 closest, highest-trust riders** heading to the reported pothole/flood/crash.
- **Reproducible Result (`node tools/crowd-check.mjs`):**
  - Real potholes confirmed: **24/24 in 29 s** vs. **22/24 in 170 s** (**83% faster**).
  - False alarms cleared: **26/27 in 73 s** vs. **20/27 in 279 s** (**74% faster**).
  - Wrong outcomes: **0** · Only **3.1 of ~119** nearby riders disturbed.

---

## Slide 7 — Pillar 4 & 5: Zero-Glance Safety + Fail-Safe 6-Agent Engine
- **Zero-Glance Two-Wheeler Mode:** Built-in device TTS speaks turns, **15 km/h** pothole slowdowns, and interrupting ambulance alerts.
- **6 Specialized Agents:** Traffic Monitoring · Congestion Forecast · Incident Detection · **Road Safety (Gatekeeper)** · Emergency Coordination · Road Context.
- **Fail-Safe Proof:** Every message expires after **30 s**. If the Road Safety Agent goes silent, unsafe rerouting **halts automatically** (`SAFE-01`–`04` never bypassed).

---

## Slide 8 — Measured Impact (Reproducible Benchmarks)
| Metric (Gandhipuram, Coimbatore) | Today's Apps | **Nexus** | Change |
|---|---:|---:|---:|
| Crash → First-Aid | 291 s | **120 s** | **-171 s (59% faster)** |
| Crash → Ambulance on Scene | 291 s | **125 s** | **-166 s (57% faster)** |
| Crash → Patient at Hospital | 702 s | **549 s** | **-153 s (22% faster)** |
| Pothole Verification | 170 s | **29 s** | **-141 s (83% faster)** |

*Run live: `node tools/headless-run.mjs 20` and `node tools/crowd-check.mjs`.*

---

## Slide 9 — Honest Limitations & Failure Cases
- **Urban vs. Rural:** Tested on urban Coimbatore; rural highways (**70.8% of road deaths**) require **SMS/offline fallback** and wider responder radius.
- **False Auto-SOS Triggers:** Hard potholes or dropped phones can spike accelerometers → mitigated by **10 s cancel countdown**; production needs speed-drop fusion.
- **Night & Rain:** Wet-road braking buffer (`SAFE-04`) is modeled; night camera hazard vision is future work.
- **Prototype Infra & Forecast:** In-memory HTTP relay / simulated GPS (needs HTTPS + real GPS + encryption for launch). Forecast `MAE 0.091` vs. naive `0.097` (`n = 200`).

---

## Slide 10 — Deployment Roadmap & Post-Pilot Plan
- **Months 1–3 (Ward Pilot):** HTTPS PWA with 100–300 two-wheeler volunteers on one Coimbatore corridor + 1 partner hospital ER & police station.
- **Months 4–6 (EMS + Rural):** 108/EMS dispatch integration, Tamil/Hindi/English voice, and SMS fallback for low-signal highways.
- **Months 6–12 (Scale):** Multi-signal crash verification, trauma-bed availability APIs, and municipal pothole/waterlogging work orders.
- **Ask:** Mentorship, hospital ER pilot partner, and support to move from simulation to real road trials.

---

## Bonus: 2-Minute Demo Video Storyboard (Max 2:00)
- **0:00–0:20 (Problem):** State 36.3 deaths/100 accidents & 46.2% two-wheeler deaths. Show Control Room in *Navigation apps today* mode — slow 291 s ambulance arrival, no pre-alert.
- **0:20–0:55 (Golden Hour Live):** Switch to *Coordinated by Nexus*, trigger crash from Control Room or phone **Simulate impact (10s SOS)** → show live **Golden Hour bar**, trauma-bay pre-alert, and bold red ambulance corridor with background traffic dimmed.
- **0:55–1:25 (Phone + Ambulance + Community):** Show `user.html` receiving **Ambulance behind me** lane-clear alert (and auto-dismiss after passing), then **First-aid request nearby** (ETA advantage + Google Maps + First-Aid Checklist) and **Crowd-verify pothole** (trust score + 15 km/h warning).
- **1:25–1:45 (Fail-Safe 6 Agents):** Show the **Agents** tab and trigger *"Road safety agent stops responding"* → safe halt fallback.
- **1:45–2:00 (Proof & Roadmap):** Show side-by-side results (**125 s vs 291 s**, **29 s vs 170 s**, **0 wrong outcomes**) + honest rural/SMS roadmap.
