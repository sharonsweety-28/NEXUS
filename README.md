# Nexus: Golden Hour Emergency & Community Road-Safety Platform

**Road Safety Hackathon 2027 (IIT Madras) · Primary Theme: Emergency Care that Saves Crash Victims**

A working browser simulation and live multi-phone prototype running on real **Gandhipuram, Coimbatore** roads (OpenStreetMap). **Nexus** cuts crash-to-care time during the Golden Hour through five coordinated safety pillars:

- **Golden Hour Emergency & Trauma-Readiness Loop:** Automatic impact/fall detection (`DeviceMotion` > 28 m/s² with 10-second cancelable Auto-SOS countdown), simultaneous hospital/police/ambulance dispatch, trauma-bay pre-alerting, live ambulance lane-clearing voice alerts to drivers ahead, and a live Golden Hour countdown in the control room.
- **Two-Tier Community First-Response:** Alerts both *My people* (trusted contacts anywhere in the city) and *Nearby now* (registered helpers within 2 km) for crash first-aid and stranded-rider roadside rescue (preventing secondary crashes), with live pink route lines and Google Maps turn-by-turn links.
- **"Ask the Crowd" 3-Rider Hazard Verification:** Instead of spamming everyone, pings only the 3 closest, highest-trust riders heading toward a reported pothole, blocked road, or waterlogging—confirming real hazards in **29 s** avg instead of **170 s**.
- **Zero-Glance Two-Wheeler & Pedestrian Protection:** Built-in voice TTS navigation, vehicle-specific speed/lane advice (e.g., slow to 15 km/h for potholes on two wheels), and protected crossing priority.
- **Fail-Safe 6-Agent Safety Engine:** Six agents report to one coordinator with a 30-second freshness rule and deterministic safety guardrails (`SAFE-01` to `SAFE-04`). If the Road Safety Agent stops responding, unsafe rerouting halts automatically.

> *Note on scope:* Traffic routing in Nexus exists solely as a mechanism to clear lanes for ambulances, avoid flooded/blocked hazards, and protect vulnerable riders.

## Verified Simulation Results (Reproducible)

Run these yourself from the repo root:

| Check command | Key measured outcome |
|---|---|
| `node tools/headless-run.mjs 20` | **Coordinated vs. Today:** Ambulance on scene **125 s** vs. **291 s** (57% faster); Patient at hospital **549 s** vs. **702 s** (22% faster); First-aid **120 s** vs. **291 s** (59% faster). |
| `node tools/crowd-check.mjs` | **Ask 3 riders vs. Passive:** Real potholes confirmed **24/24 in 29 s** avg vs. **22/24 in 170 s**; False alarms cleared **26/27 in 73 s** vs. **20/27 in 279 s**; **0** wrong outcomes; only **3.1 of ~119** riders disturbed. |
| `node tools/agents-check.mjs` | **Fail-safe & Forecast:** `SAFE-01` crossing priority and `SAFE-02` anti-gridlock verified; silent Road Safety Agent triggers automatic fallback; forecast `MAE 0.091` vs. naive `0.097` (`n = 200`). |
| `node tools/reports-check.mjs` | Citizen pothole/traffic confirmation + two-wheeler **15 km/h** hazard warning verified. |

## Honest Limitations & Failure Cases

- **Simulated positions & HTTP Wi-Fi:** Phone GPS and OS-level push notifications require HTTPS; this prototype simulates phone positions over local Wi-Fi and keeps messages in server memory only.
- **Urban testbed vs. rural roads:** Tested on Gandhipuram, Coimbatore (dense urban grid). Rural highways and low-connectivity stretches (70.8% of road deaths) will require SMS/offline fallback and lower-density volunteer radius tuning.
- **Night, rain & glare:** Wet-road braking margins (`SAFE-04`) are modeled, but phone accelerometer Auto-SOS can produce false positives on heavy potholes/phone drops—hence the mandatory **10-second voice-spoken cancel countdown**.
- **Forecast margin:** Short-term congestion forecast (`MAE 0.091`) is only slightly better than naive "no change" (`0.097`) in this synthetic baseline; real deployment needs live loop/probe calibration.

## Run it

```bash
python tools/serve.py 8080
```
*(On Windows Command Prompt from another drive: `cd /d "E:\Compute 50"` first.)*

Then open http://localhost:8080 (Control Room) and http://localhost:8080/user.html (Driver Phone App). You need an internet connection for map tiles and Leaflet.

**On your phone:** the server prints a second address, like `http://10.1.212.95:8080/user.html`. Open it on a phone connected to the same Wi-Fi (or connect the laptop to the phone's hotspot). If Windows asks whether Python may accept connections, allow it. On a phone, the presenter buttons sit behind the **Demo** button.

**Shared crashes:** a crash placed in the control room appears on every open phone app (and crashes made on a phone appear in the control room). They are relayed through `tools/serve.py`, so start it with that command, not a plain static server. Each screen handles one crash at a time; reports that arrive during an emergency are ignored.

**Vehicle types change the route:** two-wheelers can use narrow lanes and filter through slow traffic; buses and trucks stay off residential lanes.

The user app (`user.html`) is the driver's phone: route suggestion, choice of vehicle, turn instructions, recommended speed, lane advice, nearby vehicles by type, ambulance alerts and first-aid help requests.

## Demo script

1. Leave it on **Navigation apps today** and press **Crash at Gandhipuram**. Nobody is warned, and the crash is reported only when a bystander calls.
2. Press **Restart**, switch to **Coordinated by Nexus**, then crash again. The right panel shows the **Golden Hour** tracker (elapsed time, trauma-bay pre-alert, first-aid & ambulance arrivals) plus what the ambulance crew, hospital, police, drivers, and volunteers each see at the same moment.
3. Click any car to see its personal suggestion, the reason for it, and its driver profile (what the system has learned vs. the hidden truth).
4. Open **Operator** to approve or deny traffic through protected residential streets.
5. Press **Compare both ways** for the side-by-side numbers.

## Files

- `js/graph.js`: road network and routing
- `js/sim.js`: traffic simulation and the coordination layer
- `js/emergency.js`: crash, dispatch, ambulance, lane-clearing alerts and volunteers
- `js/compare.js`: runs both modes on the same scenario
- `js/main.js`, `index.html`, `styles.css`: the screen
- `tools/fetch-map-data.mjs`: rebuilds `data/roads.json` and `data/places.json` (change `BBOX` for another area)
- `tools/headless-run.mjs`: prints the comparison in the terminal (`node tools/headless-run.mjs 60`)


## Nexus Multi-Agent Engine & Community Roadside Help

- **Guided demo** (control room, top bar): nine steps from normal traffic to the safety decision and the comparison.
- **Seven watched junctions** (Gandhipuram bus stand, Cross-Cut Road, 100 Feet Road, RS Puram, Lakshmi Mills, Saibaba Colony, Race Course). Positions are approximate, snapped to the nearest real main-road junction. Each shows vehicles by type, queue, and people waiting to cross (pedestrian numbers are simulated).
- **Forecast tab**: each junction 5, 10 and 15 minutes ahead, with the reasons. Every 5-minute forecast is checked against what really happened 5 minutes later; the error is shown next to the error of simply assuming "no change". The formula was fitted on simulated runs (`node tools/agents-check.mjs`).
- **Agents tab**: six agents (traffic monitoring, congestion forecast, incident detection, road safety, emergency coordination, road context) report to one coordinator. Messages older than 30 s stop counting. The "Road safety agent stops responding" test shows the fail-safe.
- **Operator tab**: safety decisions from deterministic rules (SAFE-01 crossings are never skipped, SAFE-02 never push traffic into a blocked road, SAFE-03 road safety must have confirmed recently, SAFE-04 extra time on wet roads), with rejected options and reasons. Approving changes the simulation for a few minutes (coordinated drivers sent around, longer green). Possible incidents (roads slow without being full) can be confirmed or marked as false alarms.
- **Conditions**: clear / light rain / heavy rain (lower speeds and capacity), block a road (broken-down bus), scenario buttons. Rain, blocked roads and roadside requests reach phones live.
- **Vans and cycles** join the traffic mix.
- **Community roadside help**: on the phone, "Vehicle problem?" lets a driver report a flat tyre, breakdown or running out of fuel. Nexus asks nearby community members in plain words ("A car has a flat tyre 490 m from you. Can you guide them to ...?"); one comes over and leads them to the nearest suitable real shop (tyre shops, mechanics, two-wheeler repair, fuel stations from OpenStreetMap, `data/services.json`, built by `python tools/extract-services.py`). Drivers behind are told to move right. The demo button "A car near me has a flat tyre" shows the helper's side.

The standalone React/Express authority dashboard is also included inside `authority-dashboard/` (rebranded to Nexus); the core browser simulation runs directly on the real road network without any build step.


## Citizen reports (potholes, accidents, traffic, blocked roads, waterlogging)

- **Phone:** tap **📣 Report**, then one of Accident, Pothole, Heavy traffic, Road blocked or Waterlogging. It's marked where you are; no typing. An accident starts the emergency response (ambulance, police, lane-clearing alerts).
- **Confirming:** drivers who reach a reported spot get "Pothole reported just ahead. Still there?" Three yeses confirm a report; three noes (more than the yeses) remove it. Heavy-traffic reports expire after 15 minutes, blocked roads after 30, waterlogging after 40. Simulated drivers report real (simulated) potholes and answer too, so the list fills on its own.
- **Effect on others:** speed and lane advice (pothole: slow to 25 km/h, or 15 on two wheels, keep right of it; waterlogging: slow, stay in the middle), and coordinated routes avoid flooded roads, especially for two-wheelers and cycles.
- **Control room, Operator tab, Citizen reports:** who reported, yes/no counts, status; **Send a road crew** (fixed in about 15 minutes) or **Mark fixed** (also clears it on phones).
- Headless check: `node tools/reports-check.mjs`.


## Riding with less on screen, and voice

- **Traffic on demand:** while riding, the phone map shows only you and your route (coloured by traffic). Tap **🚦 Traffic** to see other vehicles, a congestion summary for the next 2 km and the vehicles around you for 20 seconds; then they hide again.
- **Voice:** tap **🔇 Voice off** to switch to **🔊 Voice on** (remembered on that phone). It speaks turns ("In 200 metres, turn left onto ...", "Turn left now"), lane changes, speed drops for potholes, crashes, crossings and flooding, ambulance alerts (these interrupt anything else), crash and rain notices, "still there?" questions, community requests, the traffic summary when you tap Traffic, and arrival. It uses the phone's own text-to-speech (an Indian English voice if the phone has one); nothing is downloaded or sent. Answers are still by tapping.

## The community: people do what cameras can't

Everything the community does is in the control room's pink **Community** tab, on the map in pink, and on the phone. One click shows it all: **Scenarios → The community story** (also a step in the Guided demo).

- **Ask the crowd.** When a rider reports a pothole, a jam, a blocked road or flooding, the city doesn't wait for passers-by. It asks only the 3 riders heading to that spot, picked by how close they are and how often they've been right before. Right answers build a rider's track record; wrong ones lower it. On the phone this is "The city is asking you" (Demo → *Pothole reported ahead: the city asks me*).
  - Measured (`node tools/crowd-check.mjs`, 3 × 40 simulated minutes, 51 reports): real potholes confirmed in **41 s** on average instead of **186 s**, false alarms cleared in **58 s** instead of **208 s** (26 of 27 instead of 18 of 27), 0 wrong outcomes instead of 1. Only 3 of about 124 riders nearby are asked.
- **Give a minute** (parked for now, not in the app). When a main road is about to jam, or an ambulance is on its way, riders heading onto it are asked to take a road a minute or two longer. A yes reroutes them and earns community minutes; 3 minutes buy a trip that doesn't wait at full junctions. The control room shows who gave time, on which road, and how full that road is now. On the phone: Demo → *Road ahead is about to jam: ask me to give a minute*, and the ♥ pill.
  - Measured honestly (`node tools/pledge-check.mjs 90 coordinated`, 4 rush hours): slightly fewer jammed road segments in all 4 runs, but the change in average trip time is within noise, and clearing the ambulance's path didn't change its arrival time in this model (`tools/pledge-amb-check.mjs`). So the app shows the time riders gave, never a "time saved" figure.
- **Neighbours helping.** Roadside help (flat tyre, breakdown, fuel), as before, now also listed in the Community tab.

Also in this round: lane advice only appears when something blocks the road (a crash, a vehicle pulled over); on a normal day the phone just says "Turn left / Turn right". The phone map shows a 🏠 start badge and a red 🏢 destination pin.

## The real community between phones (team members)

This is what "community" means in Nexus: real people on their own phones helping each other. There is no group to join. A help request reaches two kinds of people:

- **Nearby now:** everyone with the app within 2 km of you right now, wherever they live. If you live in Race Course but are in Peelamedu today, you help and are helped in Peelamedu.
- **My people:** the people you added (team, family, friends). They get your request anywhere in the city, and you get theirs. Adding works both ways.

1. Run the server on a laptop: `python tools/serve.py`. It prints the address for phones, for example `http://192.168.1.5:8080/user.html`.
2. Each team member opens that address on their phone (same Wi-Fi), taps **👥 People who can help**, enters a name and, optionally, what they can help with (change a tyre, mechanic, knows the repair shops, first aid, can bring fuel).
3. The list shows **My people**, **Nearby now** and **Farther away**, with distances; people also appear on the map as coloured circles. Tap **+ Add** next to someone you know, or **Message** to chat with anyone.
4. Stranded? Tap **⚠ Vehicle problem?** (or **🆘 Ask for help**), pick what's wrong, add a note. Your people and everyone nearby get the request: their phones buzz, beep, speak and show it with how far away you are, why they got it ("one of your people" or "near you") and the nearest tyre shop or mechanic. You see "Sent to N of your people and M nearby".
5. Helpers tap **I'm coming** (they get a pink line to you on the map), **Can't now**, or **Message**. You see who's coming and can talk to them in the request's thread. Tap **I'm sorted, thanks** when done: everyone is told.
6. The control room's **Community** page shows the phones online and each request with how many of the person's people and how many nearby it reached.

To try several "phones" on one laptop, open `user.html?member=1`, `user.html?member=2`, … in separate tabs: each is a separate person.

Limits: positions are each phone's position in the simulation, and alerts appear inside the app (with vibration and sound). Real GPS and system notifications need an https address, which a phone on plain Wi-Fi doesn't get. Messages are kept in the server's memory only (gone when it restarts). The server relays every request to every phone and each phone shows only the ones meant for it, which is fine for a prototype but not private enough for a real launch. "Give a minute" is parked (js/pledge.js is not used).

## Google Maps

- **Directions (no key needed):** help requests, the roadside-help screens and the control room's Community page have "Google Maps" links. On a phone they open the Google Maps app with turn-by-turn directions to the stranded person or the repair shop (two-wheeler mode for two-wheelers).
- **Google's map as the base map (needs a key):** paste a Google Maps Platform API key into `js/config.js` (`googleMapsKey`). The key needs the **Map Tiles API** enabled in the Google Cloud console, and should be restricted to your site's address. With a key, both the phone and the control room (in a dark style) use Google's road map; without one, or if the key fails, they use Esri's free maps (no key, no sign-up): a street map on the phone and a dark map in the control room. Traffic, cars and routes are drawn on top either way.
