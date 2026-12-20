import type {
  FeatureContribution,
  IntersectionState,
  PredictionHorizon,
  PredictionReport,
  PredictionTimelinePoint,
  RoadSegmentConfig,
  TrafficLevel,
  WeatherState,
} from '../../shared/types.ts';

export function densityToTrafficLevel(density: number): TrafficLevel {
  if (density >= 0.78) return 'SEVERE';
  if (density >= 0.58) return 'HEAVY';
  if (density >= 0.36) return 'MODERATE';
  return 'FREE_FLOW';
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export interface PredictionMemory {
  densityHistory: number[];
  // Pairs of (predictedDensityForNextStep, actualObservedDensity) once time passes
  forecastErrors: number[];
  lastFiveMinPrediction: number | null;
}

export function buildPredictionReport(
  intersection: IntersectionState,
  allIntersections: IntersectionState[],
  segments: RoadSegmentConfig[],
  weather: WeatherState,
  memory: PredictionMemory,
  nowIso: string
): PredictionReport {
  const hist = memory.densityHistory.length > 0 ? memory.densityHistory : [intersection.density_score];
  const current = intersection.density_score;

  // Evaluate previous 1-step-ahead forecast against current observed density (real measured error)
  if (memory.lastFiveMinPrediction !== null) {
    const err = Math.abs(current - memory.lastFiveMinPrediction);
    memory.forecastErrors.push(err);
    if (memory.forecastErrors.length > 30) {
      memory.forecastErrors.shift();
    }
  }

  // Moving average over recent ticks
  const windowSize = Math.min(6, hist.length);
  const recent = hist.slice(-windowSize);
  const movingAvg = recent.reduce((sum, x) => sum + x, 0) / recent.length;

  // Linear trend slope across recent window
  let slope = 0;
  if (recent.length >= 2) {
    slope = (recent[recent.length - 1] - recent[0]) / (recent.length - 1);
  }

  // Upstream pressure from connected segments feeding into or adjacent to this junction
  const connectedIds = segments
    .filter((s) => s.to === intersection.id || s.from === intersection.id)
    .map((s) => (s.to === intersection.id ? s.from : s.to));
  const neighborStates = allIntersections.filter((i) => connectedIds.includes(i.id));
  const avgNeighborDensity =
    neighborStates.length > 0
      ? neighborStates.reduce((sum, n) => sum + n.density_score, 0) / neighborStates.length
      : current;
  const upstreamPressure = (avgNeighborDensity - current) * 0.25;

  // Rain friction & obstruction adjustments
  const rainPenalty = weather.rain_intensity_mm_hr > 0 ? (1 - weather.road_friction_factor) * 0.45 : 0;
  const obstructionPenalty = intersection.obstruction_active ? 0.14 : 0;

  // Two-wheeler + auto-rickshaw non-lane saturation effect
  const nonLaneShare =
    intersection.vehicle_count > 0
      ? (intersection.counts.two_wheelers + intersection.counts.auto_rickshaws) / intersection.vehicle_count
      : 0.55;
  const frictionImpact = nonLaneShare > 0.6 ? 0.03 : 0.01;

  const horizons: PredictionHorizon[] = ([5, 10, 15] as const).map((mins) => {
    const stepFactor = mins / 5;
    const rawPred =
      0.55 * current +
      0.45 * movingAvg +
      slope * (0.85 * stepFactor) +
      upstreamPressure * stepFactor +
      rainPenalty * (0.6 + 0.2 * stepFactor) +
      obstructionPenalty +
      frictionImpact * stepFactor;
    const predictedDensity = Number(clamp(rawPred, 0.08, 0.98).toFixed(3));
    const predictedQueue = Number((predictedDensity * 92 + (intersection.obstruction_active ? 22 : 0)).toFixed(1));
    // Confidence decreases slightly with horizon and spikes in variance
    const variance = recent.reduce((acc, v) => acc + Math.pow(v - movingAvg, 2), 0) / recent.length;
    const baseConf = 0.91 - (mins / 15) * 0.12 - Math.min(0.14, Math.sqrt(variance) * 0.8);
    return {
      horizon_minutes: mins,
      predicted_density: predictedDensity,
      predicted_queue_m: predictedQueue,
      predicted_level: densityToTrafficLevel(predictedDensity),
      confidence: Number(clamp(baseConf, 0.58, 0.94).toFixed(2)),
    };
  });

  memory.lastFiveMinPrediction = horizons[0].predicted_density;

  const h10 = horizons[1];
  const h15 = horizons[2];
  const queueGrowth = Number((h10.predicted_queue_m - intersection.queue_length_m).toFixed(1));

  // Propagation warning if this junction is heavy/severe and connected neighbors are below saturation
  const propagationTargets =
    h10.predicted_density >= 0.62
      ? neighborStates
          .filter((n) => n.density_score >= 0.42)
          .slice(0, 2)
          .map((n) => n.name)
      : [];
  const propagationWarning = propagationTargets.length > 0 && h10.predicted_density >= 0.65;

  // Normalized feature contribution breakdown
  const rawFeatures: Array<{ feature: string; score: number; direction: 'INCREASING' | 'DECREASING' | 'NEUTRAL' }> = [
    {
      feature: 'Rolling Density Trend',
      score: Math.abs(slope) * 180 + 24,
      direction: slope >= 0.005 ? 'INCREASING' : slope <= -0.005 ? 'DECREASING' : 'NEUTRAL',
    },
    {
      feature: 'Upstream Corridor Inflow',
      score: Math.abs(upstreamPressure) * 140 + 18,
      direction: upstreamPressure >= 0.01 ? 'INCREASING' : upstreamPressure <= -0.01 ? 'DECREASING' : 'NEUTRAL',
    },
    {
      feature: 'Mixed-Traffic Friction (2W/Auto)',
      score: nonLaneShare * 28,
      direction: nonLaneShare > 0.55 ? 'INCREASING' : 'NEUTRAL',
    },
    {
      feature: 'Weather & Road Friction',
      score: weather.rain_intensity_mm_hr > 0 ? rainPenalty * 160 + 10 : 6,
      direction: weather.rain_intensity_mm_hr > 0 ? 'INCREASING' : 'NEUTRAL',
    },
    {
      feature: 'Obstruction / Bus-Stop Dwell',
      score: (intersection.obstruction_active ? 26 : 0) + (intersection.has_bus_stop ? 10 : 3),
      direction: intersection.obstruction_active || intersection.has_bus_stop ? 'INCREASING' : 'NEUTRAL',
    },
  ];
  const totalScore = rawFeatures.reduce((s, f) => s + f.score, 0) || 1;
  const featureContributions: FeatureContribution[] = rawFeatures.map((f) => ({
    feature: f.feature,
    impact_pct: Math.round((f.score / totalScore) * 100),
    direction: f.direction,
  }));

  // Build compact chart timeline: past 5 actuals + current + 3 forecast points
  const pastSlice = hist.slice(-5);
  const timeline: PredictionTimelinePoint[] = pastSlice.map((val, idx) => ({
    label: `T-${(pastSlice.length - 1 - idx) * 2}m`,
    actual_density: Number((val * 100).toFixed(1)),
    predicted_density: Number((val * 100).toFixed(1)),
  }));
  if (timeline.length > 0) {
    timeline[timeline.length - 1].label = 'Now';
  }
  timeline.push(
    { label: '+5m', actual_density: null, predicted_density: Number((horizons[0].predicted_density * 100).toFixed(1)) },
    { label: '+10m', actual_density: null, predicted_density: Number((h10.predicted_density * 100).toFixed(1)) },
    { label: '+15m', actual_density: null, predicted_density: Number((h15.predicted_density * 100).toFixed(1)) }
  );

  // Real measured MAE & RMSE from simulation history (never fabricated!)
  const sampleCount = memory.forecastErrors.length;
  const evaluatedMae =
    sampleCount >= 2
      ? Number((memory.forecastErrors.reduce((s, e) => s + e, 0) / sampleCount).toFixed(3))
      : null;
  const evaluatedRmse =
    sampleCount >= 2
      ? Number(
          Math.sqrt(
            memory.forecastErrors.reduce((s, e) => s + e * e, 0) / sampleCount
          ).toFixed(3)
        )
      : null;

  return {
    intersection_id: intersection.id,
    intersection_name: intersection.name,
    model_name: 'Baseline Moving-Average + Trend & Corridor Pressure Regressor (Simulated)',
    data_origin: 'SIMULATED',
    generated_at: nowIso,
    current_density: Number(current.toFixed(3)),
    current_level: intersection.traffic_level,
    predicted_queue_growth_m: queueGrowth,
    horizons,
    propagation_warning: propagationWarning,
    propagation_targets: propagationTargets,
    feature_contributions: featureContributions,
    timeline,
    evaluated_mae: evaluatedMae,
    evaluated_rmse: evaluatedRmse,
    evaluation_samples: sampleCount,
  };
}
