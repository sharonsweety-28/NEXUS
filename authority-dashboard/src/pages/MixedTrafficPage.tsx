import React, { useRef, useState } from 'react';
import { Camera, Layers, Upload } from 'lucide-react';
import type { SimulationSnapshot } from '../shared/types.ts';
import { VehicleMixBars } from '../components/Charts.tsx';
import { getTrafficColor } from '../components/TrafficHelpers.tsx';

interface DemoDetectionBox {
  id: string;
  label: 'Two-Wheeler' | 'Auto-Rickshaw' | 'Bus' | 'Car' | 'Pedestrian';
  confidence: number;
  x: number; // %
  y: number; // %
  w: number; // %
  h: number; // %
  color: string;
}

const SAMPLE_FRAME_DETECTIONS: DemoDetectionBox[] = [
  { id: 'TRK-01', label: 'Bus', confidence: 0.94, x: 23, y: 31, w: 19, h: 22, color: '#8B5CF6' },
  { id: 'TRK-02', label: 'Bus', confidence: 0.92, x: 60, y: 29, w: 20, h: 22, color: '#8B5CF6' },
  { id: 'TRK-03', label: 'Auto-Rickshaw', confidence: 0.89, x: 55, y: 63, w: 11, h: 18, color: '#F59E0B' },
  { id: 'TRK-04', label: 'Auto-Rickshaw', confidence: 0.88, x: 73, y: 74, w: 13, h: 19, color: '#F59E0B' },
  { id: 'TRK-05', label: 'Auto-Rickshaw', confidence: 0.86, x: 51, y: 37, w: 7, h: 13, color: '#F59E0B' },
  { id: 'TRK-06', label: 'Car', confidence: 0.91, x: 16, y: 50, w: 13, h: 14, color: '#3B82F6' },
  { id: 'TRK-07', label: 'Car', confidence: 0.90, x: 44, y: 47, w: 10, h: 12, color: '#3B82F6' },
  { id: 'TRK-08', label: 'Car', confidence: 0.89, x: 67, y: 60, w: 14, h: 14, color: '#3B82F6' },
  { id: 'TRK-09', label: 'Two-Wheeler', confidence: 0.85, x: 42, y: 60, w: 7, h: 12, color: '#22D3EE' },
  { id: 'TRK-10', label: 'Two-Wheeler', confidence: 0.84, x: 48, y: 55, w: 7, h: 11, color: '#22D3EE' },
  { id: 'TRK-11', label: 'Two-Wheeler', confidence: 0.83, x: 52, y: 79, w: 8, h: 13, color: '#22D3EE' },
  { id: 'TRK-12', label: 'Pedestrian', confidence: 0.88, x: 17, y: 76, w: 4, h: 15, color: '#10B981' },
  { id: 'TRK-13', label: 'Pedestrian', confidence: 0.87, x: 23, y: 78, w: 5, h: 16, color: '#10B981' },
];

export function MixedTrafficPage({ snapshot }: { snapshot: SimulationSnapshot }) {
  const [selectedJunctionId, setSelectedJunctionId] = useState(snapshot.intersections[0]?.id ?? '');
  const [showRoiPolygons, setShowRoiPolygons] = useState(true);
  const [showBoxes, setShowBoxes] = useState(true);
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const junction =
    snapshot.intersections.find((i) => i.id === selectedJunctionId) ?? snapshot.intersections[0];

  const handleVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (uploadedVideoUrl) URL.revokeObjectURL(uploadedVideoUrl);
    setUploadedVideoUrl(URL.createObjectURL(file));
    setUploadedFileName(file.name);
  };

  const demoClassSummary = [
    { cls: 'Two-Wheelers', count: 3, conf: '84.0%' },
    { cls: 'Auto-Rickshaws', count: 3, conf: '87.7%' },
    { cls: 'Cars', count: 3, conf: '90.0%' },
    { cls: 'Buses', count: 2, conf: '93.0%' },
    { cls: 'Pedestrians', count: 2, conf: '87.5%' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="text-xs text-cyan-400 font-medium">
            Non-Lane Indian Mixed-Traffic Analysis
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            Mixed-Traffic Intelligence & Vision Demo
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Tracks 8 Indian road-user classes with zone-based road occupancy instead of rigid lane assumptions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="mixed-junction" className="text-xs text-slate-400">
            Junction
          </label>
          <select
            id="mixed-junction"
            value={junction?.id ?? ''}
            onChange={(e) => setSelectedJunctionId(e.target.value)}
            className="bg-[#111827] border border-slate-700 text-slate-100 text-xs rounded-md px-3 py-1.5 focus:outline-none focus:border-cyan-500"
          >
            {snapshot.intersections.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Top Grid: 8-Class Distribution + Occupancy & Queue Visualization */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Vehicle-Class Distribution — {junction?.name}
            </h2>
            <p className="text-xs text-slate-400">
              Two-wheelers, cars, auto-rickshaws, buses, trucks, vans, cycles & pedestrians (simulated)
            </p>
          </div>
          {junction && <VehicleMixBars counts={junction.counts} />}
        </div>

        <div className="lg:col-span-6 rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Road Occupancy, Queue Length & Density
            </h2>
            <p className="text-xs text-slate-400">
              Area-occupancy metrics calibrated for mixed non-lane Indian traffic streams
            </p>
          </div>

          {junction && (
            <div className="space-y-4">
              {/* Road Occupancy Bar */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-300">Zone Road Occupancy</span>
                  <span className="font-mono-tabular text-white font-semibold">
                    {junction.occupancy_pct.toFixed(1)}%
                  </span>
                </div>
                <div className="h-3 bg-slate-800 rounded-xs overflow-hidden">
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${Math.min(100, junction.occupancy_pct)}%`,
                      backgroundColor: getTrafficColor(junction.traffic_level),
                    }}
                  />
                </div>
              </div>

              {/* Queue Length Bar */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-300">Estimated Queue Length</span>
                  <span className="font-mono-tabular text-white font-semibold">
                    {junction.queue_length_m.toFixed(1)} m / 120 m approach
                  </span>
                </div>
                <div className="h-3 bg-slate-800 rounded-xs overflow-hidden">
                  <div
                    className="h-full bg-cyan-400 transition-all duration-300"
                    style={{ width: `${Math.min(100, (junction.queue_length_m / 120) * 100)}%` }}
                  />
                </div>
              </div>

              {/* Vehicle Count Timeline Mini-Bars */}
              <div className="pt-2 space-y-2">
                <div className="text-xs text-slate-300">Network Vehicle-Count Timeline</div>
                <div className="h-24 flex items-end gap-1.5 pt-2 border-b border-slate-800">
                  {snapshot.density_timeline.slice(-18).map((pt) => {
                    const h = Math.max(12, Math.min(100, Math.round((pt.total_vehicles / 850) * 100)));
                    return (
                      <div key={pt.tick} className="flex-1 flex flex-col items-center gap-1">
                        <div
                          className="w-full bg-blue-500/70 rounded-t-xs transition-all duration-200"
                          style={{ height: `${h}%` }}
                          title={`Tick ${pt.tick}: ${pt.total_vehicles} vehicles`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-between text-[11px] text-slate-400 font-mono-tabular">
                  <span>Earlier ticks</span>
                  <span>Latest: {snapshot.summary.total_detected_vehicles} vehicles</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Computer Vision Demonstration Panel */}
      <section className="rounded-lg border border-slate-800/90 bg-[#111827] p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-amber-300 font-medium">
              <Camera className="w-3.5 h-3.5" />
              <span>
                {uploadedVideoUrl
                  ? 'User Uploaded Video Preview (Local Browser Playback — YOLO Backend Weights Not Loaded)'
                  : 'Demo-Data Vision Mode (Illustrative Pre-Annotated Sample Frame — Not Live CCTV)'}
              </span>
            </div>
            <h2 className="font-display text-lg font-semibold text-white">
              Non-Lane Road-Region Configuration & Object Detection Demo
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowRoiPolygons((v) => !v)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border inline-flex items-center gap-1.5 ${
                showRoiPolygons
                  ? 'border-cyan-500/50 bg-cyan-500/12 text-cyan-300'
                  : 'border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              {showRoiPolygons ? 'Hide Road Regions' : 'Show Road Regions'}
            </button>

            <button
              type="button"
              onClick={() => setShowBoxes((v) => !v)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border ${
                showBoxes
                  ? 'border-cyan-500/50 bg-cyan-500/12 text-cyan-300'
                  : 'border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {showBoxes ? 'Hide Detections' : 'Show Detections'}
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              onChange={handleVideoUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-cyan-500 text-slate-950 hover:bg-cyan-400 inline-flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Traffic Video
            </button>
            {uploadedVideoUrl && (
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(uploadedVideoUrl);
                  setUploadedVideoUrl(null);
                  setUploadedFileName(null);
                }}
                className="px-3 py-1.5 text-xs rounded-md border border-slate-700 text-slate-300 hover:bg-slate-800"
              >
                Restore Sample Frame
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Frame / Video Canvas */}
          <div className="lg:col-span-8 relative rounded-md overflow-hidden border border-slate-800 bg-[#090E1A]">
            {uploadedVideoUrl ? (
              <div className="space-y-2 p-2">
                <video
                  src={uploadedVideoUrl}
                  controls
                  className="w-full aspect-video rounded bg-black"
                />
                <p className="text-xs text-amber-300 px-2 pb-1">
                  Uploaded file &ldquo;{uploadedFileName}&rdquo; is playing locally. Because YOLO/OpenCV model binaries are not attached in this browser sandbox, NEXUS does not fabricate synthetic detection counts over custom uploads.
                </p>
              </div>
            ) : (
              <div className="relative aspect-video w-full">
                <img
                  src="/src/assets/images/coimbatore_traffic_cam_1796372946865.jpg"
                  alt="Illustrative Coimbatore mixed-traffic intersection camera frame"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />

                {/* Non-Lane Road-Region Polygons + Bounding Boxes Overlay */}
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full pointer-events-none"
                >
                  {showRoiPolygons && (
                    <>
                      {/* Primary Mixed-Traffic Box Polygon (no lane dividers assumed) */}
                      <polygon
                        points="14,34 86,26 95,88 6,75"
                        fill="rgba(6, 182, 212, 0.08)"
                        stroke="#22D3EE"
                        strokeWidth="0.45"
                        strokeDasharray="1.5 1"
                      />
                      {/* Pedestrian Crosswalk Safety Zone */}
                      <polygon
                        points="2,65 26,56 38,94 3,96"
                        fill="rgba(16, 185, 129, 0.14)"
                        stroke="#10B981"
                        strokeWidth="0.45"
                      />
                    </>
                  )}

                  {showBoxes &&
                    SAMPLE_FRAME_DETECTIONS.map((box) => (
                      <g key={box.id}>
                        <rect
                          x={box.x}
                          y={box.y}
                          width={box.w}
                          height={box.h}
                          fill="none"
                          stroke={box.color}
                          strokeWidth="0.45"
                        />
                        <rect
                          x={box.x}
                          y={Math.max(0, box.y - 3.6)}
                          width={Math.max(12, box.label.length * 1.15 + 4)}
                          height="3.6"
                          fill={box.color}
                        />
                        <text
                          x={box.x + 0.8}
                          y={Math.max(2.6, box.y - 0.9)}
                          className="fill-slate-950 font-semibold"
                          style={{ fontSize: '2.3px' }}
                        >
                          {box.label} {Math.round(box.confidence * 100)}%
                        </text>
                      </g>
                    ))}
                </svg>
              </div>
            )}
          </div>

          {/* Detection Summary & ROI Concept */}
          <div className="lg:col-span-4 space-y-4">
            <div className="p-4 rounded-md bg-[#0F172A] border border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Processing Status</span>
                <span className="text-cyan-300 font-medium">
                  {uploadedVideoUrl ? 'Local Video Loaded (Model Standby)' : 'Sample Frame Demo Mode'}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Road Region Mode</span>
                <span className="text-slate-200">Polygon Area Occupancy</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed pt-1">
                Instead of assuming vehicles stay inside painted lane lines, NEXUS computes area occupancy inside the cyan junction polygon and monitors vulnerable users inside the green crosswalk polygon.
              </p>
            </div>

            <div className="rounded-md bg-[#0F172A] border border-slate-800 overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-800 text-xs font-semibold text-white">
                {uploadedVideoUrl ? 'Uploaded Video Status' : 'Sample Frame Object Counts (Demo)'}
              </div>
              {uploadedVideoUrl ? (
                <div className="p-4 text-xs text-slate-400">
                  Awaiting server-side YOLO/OpenCV inference worker for custom video files. Switch back to Sample Frame to inspect pre-annotated mixed-traffic detections.
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="text-left px-4 py-2 font-medium">Detected Class</th>
                      <th className="text-right px-4 py-2 font-medium">Count</th>
                      <th className="text-right px-4 py-2 font-medium">Avg Conf</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {demoClassSummary.map((row) => (
                      <tr key={row.cls}>
                        <td className="px-4 py-2 text-slate-200">{row.cls}</td>
                        <td className="px-4 py-2 text-right font-mono-tabular text-white">{row.count}</td>
                        <td className="px-4 py-2 text-right font-mono-tabular text-cyan-300">{row.conf}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
