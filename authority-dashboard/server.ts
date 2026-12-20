import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { NexusSimulationEngine } from './src/server/simulation/engine.ts';
import type {
  CityId,
  EmergencyRequest,
  IncidentCategory,
  IncidentVerificationStatus,
  ScenarioId,
  WeatherState,
} from './src/shared/types.ts';

export function createNexusApp(options?: { enableLoop?: boolean }) {
  const app = express();
  app.use(express.json());

  const engine = new NexusSimulationEngine();

  // REST API endpoints
  app.get('/api/health', (_req, res) => {
    const snap = engine.getSnapshot();
    res.json({
      status: 'ok',
      engine: snap.engine_label,
      city: snap.city.id,
      tick: snap.tick,
      timestamp_utc: new Date().toISOString(),
    });
  });

  app.get('/api/state', (_req, res) => {
    res.json(engine.getSnapshot());
  });

  app.post('/api/simulation/control', (req, res) => {
    const { action, speed, scenario, cityId } = req.body ?? {};
    if (action === 'start' || action === 'resume') {
      return res.json(engine.start());
    }
    if (action === 'pause') {
      return res.json(engine.pause());
    }
    if (action === 'reset') {
      return res.json(engine.reset(scenario ?? 'normal_mixed', cityId));
    }
    if (action === 'speed' && typeof speed === 'number') {
      return res.json(engine.setSpeed(speed));
    }
    if (action === 'city' && (cityId === 'coimbatore' || cityId === 'generic_indian_city')) {
      return res.json(engine.setCity(cityId as CityId));
    }
    if (action === 'scenario' && typeof scenario === 'string') {
      return res.json(engine.applyScenario(scenario as ScenarioId));
    }
    return res.status(400).json({ error: 'Unsupported simulation control action' });
  });

  app.post('/api/prediction/run', (req, res) => {
    const { intersectionId } = req.body ?? {};
    res.json(engine.runPrediction(typeof intersectionId === 'string' ? intersectionId : undefined));
  });

  app.post('/api/incidents', (req, res) => {
    const { intersectionId, category } = req.body ?? {};
    if (!intersectionId || !category) {
      return res.status(400).json({ error: 'intersectionId and category are required' });
    }
    res.json(engine.triggerIncident(intersectionId, category as IncidentCategory));
  });

  app.patch('/api/incidents/:id', (req, res) => {
    const { status } = req.body ?? {};
    const allowed: IncidentVerificationStatus[] = ['UNVERIFIED_ANOMALY', 'VERIFIED', 'FALSE_ALERT', 'RESOLVED'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'Invalid verification status' });
    }
    res.json(engine.updateIncidentStatus(req.params.id, status));
  });

  app.post('/api/emergencies', (req, res) => {
    const { emergencyType, originId, destinationId, verificationStatus } = req.body ?? {};
    if (!emergencyType || !originId || !destinationId) {
      return res.status(400).json({ error: 'emergencyType, originId, and destinationId are required' });
    }
    res.json(
      engine.createEmergency(
        emergencyType as EmergencyRequest['emergency_type'],
        originId,
        destinationId,
        (verificationStatus ?? 'VERIFIED_SIMULATED') as EmergencyRequest['verification_status']
      )
    );
  });

  app.post('/api/decisions/:id/approval', (req, res) => {
    const { approved } = req.body ?? {};
    if (typeof approved !== 'boolean') {
      return res.status(400).json({ error: 'approved boolean is required' });
    }
    res.json(engine.approveDecision(req.params.id, approved));
  });

  app.post('/api/weather', (req, res) => {
    const { condition } = req.body ?? {};
    if (!['Clear', 'Light Rain', 'Heavy Rain'].includes(condition)) {
      return res.status(400).json({ error: 'Invalid weather condition' });
    }
    res.json(engine.setWeather(condition as WeatherState['condition']));
  });

  // Simulation loop timer scaled by speed_multiplier
  let timer: NodeJS.Timeout | null = null;
  if (options?.enableLoop !== false) {
    let elapsedMs = 0;
    timer = setInterval(() => {
      const snap = engine.getSnapshot();
      if (snap.status !== 'RUNNING') return;
      elapsedMs += 250 * snap.speed_multiplier;
      if (elapsedMs >= 2200) {
        elapsedMs = 0;
        engine.stepSimulation();
      }
    }, 250);
  }

  return { app, engine, stopLoop: () => timer && clearInterval(timer) };
}

async function startServer() {
  const { app, engine } = createNexusApp({ enableLoop: true });
  const server = http.createServer(app);

  // WebSocket server attached on port 3000 alongside Express HTTP
  const wss = new WebSocketServer({ server, path: '/ws/live' });
  const clients = new Set<WebSocket>();

  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.send(JSON.stringify({ type: 'snapshot:init', payload: engine.getSnapshot() }));
    ws.on('close', () => clients.delete(ws));
  });

  engine.subscribe((snapshot) => {
    const data = JSON.stringify({ type: 'snapshot:update', payload: snapshot });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NEXUS Command Center running on http://0.0.0.0:${PORT}`);
  });
}

// Only auto-start when executed directly as server entry point
const isDirectRun = process.argv[1] && process.argv[1].endsWith('server.ts');
if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start NEXUS server:', err);
    process.exit(1);
  });
}
