// Shares crash reports between the control room and phone apps through the local server.
const clientId = Math.random().toString(36).slice(2, 10);
let since = null;

export async function shareIncident(at, road, source, kind = "crash", value = "") {
  try {
    await fetch("api/incidents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat: at[0], lon: at[1], road, source, kind, value, client: clientId }),
    });
  } catch {
    // Opened without the relay server (e.g. as a plain file): crashes simply stay local.
  }
}

// Calls onIncident for crashes reported by other pages after this one opened.
export function listenForIncidents(onIncident, everyMs = 1500) {
  const poll = async () => {
    try {
      const res = await fetch(`api/incidents?since=${since ?? 0}`);
      if (!res.ok) return;
      const list = await res.json();
      const first = since === null;
      for (const inc of list) {
        since = Math.max(since ?? 0, inc.id);
        if (!first && inc.client !== clientId) onIncident(inc);
      }
      if (first && since === null) since = 0;
    } catch {
      // server not reachable right now; try again next time
    }
  };
  poll();
  setInterval(poll, everyMs);
}
