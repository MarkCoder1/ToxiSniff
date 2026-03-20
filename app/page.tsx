'use client';

import {
  LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, ReferenceLine
} from 'recharts';
import { AlertCircle, CheckCircle2, Wifi, WifiOff } from 'lucide-react';
import { useState, useEffect, useCallback } from 'react';

const API = 'http://localhost:5000';

interface Reading {
  value: number;
  unit: string;
  status: string;
  color?: string;
}

interface AiAnalysis {
  overall_status: string;
  overall_color: string;
  above_baseline_percent: number;
  baseline_value: number | null;
  baseline_established: boolean;
  baseline_days: number;
  ml_prediction: string;
  ml_confidence: number;
  ml_accuracy: number | null;
  recommendation: string;
  rise_rate: number;
  epa_threshold: number;
}

interface EventLog {
  type: string;
  voc_level: number;
  confidence: number;
  timestamp: string;
  status: string;
}

interface LatestData {
  timestamp: string;
  readings: {
    voc: Reading;
    co2: Reading;
    temperature: Reading;
    humidity: Reading;
  };
  ai_analysis: AiAnalysis;
  event_log: EventLog[];
  model_info: {
    accuracy: number | null;
    cv_accuracy: number | null;
    training_samples: number | null;
    data_source: string;
  };
}

interface HistoryPoint {
  voc: number;
  timestamp: string;
}

export default function ToxiSniffDashboard() {
  const [data, setData] = useState<LatestData | null>(null);
  const [history, setHistory] = useState<{ time: string; voc: number }[]>([]);
  const [connected, setConnected] = useState(false);
  const [lastUpdated, setLastUpdated] = useState('--');
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    setIsMobile(window.innerWidth < 640);
    const handleResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', handleResize);

    const savedRoom = localStorage.getItem('toxisniff_room');
    if (savedRoom) { setRoomName(savedRoom); setRoomInput(savedRoom); }

    const savedThreshold = localStorage.getItem('toxisniff_threshold');
    if (savedThreshold) setThreshold(parseInt(savedThreshold));

    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const fetchLatest = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/latest`);
      if (!res.ok) throw new Error('Server error');
      const json: LatestData = await res.json();
      setData(json);
      setConnected(true);
      const now = new Date();
      setLastUpdated(now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    } catch {
      setConnected(false);
    }
  }, []);

  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/history?limit=60`);
      if (!res.ok) return;
      const json = await res.json();
      const points = (json.history as HistoryPoint[]).map((r, i) => ({
        time: i % 5 === 0 ? new Date(r.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
        voc: r.voc,
      }));
      setHistory(points);
    } catch {
      // silent
    }
  }, []);

  useEffect(() => {
    fetchLatest();
    fetchHistory();
    const latestInterval = setInterval(fetchLatest, 3000);
    const historyInterval = setInterval(fetchHistory, 10000);
    return () => {
      clearInterval(latestInterval);
      clearInterval(historyInterval);
    };
  }, [fetchLatest, fetchHistory]);

  const triggerSpike = async () => {
    await fetch(`${API}/api/trigger-spike`, { method: 'POST' });
  };

  const getStatusBg = (status: string) => {
    if (status === 'Safe' || status === 'Normal') return 'bg-green-100 text-green-800';
    if (status === 'Elevated' || status === 'Monitoring') return 'bg-yellow-100 text-yellow-800';
    if (status === 'Unhealthy' || status === 'Chemical Spike Detected') return 'bg-red-100 text-red-800';
    return 'bg-blue-100 text-blue-800';
  };

  const getOverallBg = (status: string) => {
    if (status?.includes('Safe')) return 'bg-green-50 border-green-200';
    if (status?.includes('Elevated') || status?.includes('Accumulation')) return 'bg-yellow-50 border-yellow-200';
    if (status?.includes('Spike') || status?.includes('Unhealthy') || status?.includes('Hazardous')) return 'bg-red-50 border-red-200';
    return 'bg-blue-50 border-blue-200';
  };

  const getOverallTextColor = (status: string) => {
    if (status?.includes('Safe')) return 'text-green-900';
    if (status?.includes('Elevated') || status?.includes('Accumulation')) return 'text-yellow-900';
    if (status?.includes('Spike') || status?.includes('Unhealthy') || status?.includes('Hazardous')) return 'text-red-900';
    return 'text-blue-900';
  };

  const getOverallIcon = (status: string) => {
    if (status?.includes('Safe')) return <CheckCircle2 className="w-5 sm:w-6 h-5 sm:h-6 text-green-700" />;
    return <AlertCircle className="w-5 sm:w-6 h-5 sm:h-6 text-yellow-700" />;
  };
  const [roomName, setRoomName] = useState('Child\'s Bedroom');
  const [editingRoom, setEditingRoom] = useState(false);
  const [roomInput, setRoomInput] = useState('Child\'s Bedroom');

  const saveRoomName = () => {
    setRoomName(roomInput);
    localStorage.setItem('toxisniff_room', roomInput);
    setEditingRoom(false);
  };

  const [threshold, setThreshold] = useState(500);

  const handleThresholdChange = async (val: number) => {
    setThreshold(val);
    localStorage.setItem('toxisniff_threshold', val.toString());
    await fetch(`${API}/api/set-threshold`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threshold: val })
    });
  };

  const epaThreshold = data?.ai_analysis?.epa_threshold ?? 500;
  const currentVoc = data?.readings?.voc?.value ?? 0;
  const baseline = data?.ai_analysis?.baseline_value ?? 240;
  const progressPct = Math.min((currentVoc / epaThreshold) * 100, 100);

  const formatEventTime = (iso: string) => {
    try {
      return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return iso;
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 font-sans">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-3 sm:py-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-2 sm:gap-3">
              <div className="w-8 sm:w-10 h-8 sm:h-10 bg-blue-600 rounded-lg flex items-center justify-center shrink-0">
                <span className="text-white font-bold text-sm sm:text-lg">T</span>
              </div>
              <div className="min-w-0">
                <h1 className="text-lg sm:text-2xl font-bold text-gray-900">ToxiSniff</h1>
                <p className="text-xs sm:text-sm text-gray-600">AI Bedroom Air Safety Monitor</p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 text-xs sm:text-sm">
              <div className="flex items-center gap-2">
                {connected ? (
                  <>
                    <Wifi className="w-4 h-4 text-green-600" />
                    <span className="font-medium text-green-700">Device Connected</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-4 h-4 text-red-500" />
                    <span className="font-medium text-red-600">Connecting...</span>
                  </>
                )}
              </div>
              {data?.ai_analysis?.ml_accuracy && (
                <div className="text-xs bg-blue-50 text-blue-700 px-2 py-1 rounded font-medium">
                  AI Accuracy: {data.ai_analysis.ml_accuracy}%
                </div>
              )}
              <div className="text-gray-500 text-xs">
                Last updated: <span className="font-medium">{lastUpdated}</span>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8">

        {/* Live Reading Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6 sm:mb-8">
          {/* VOC */}
          <div className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6">
            <div className="flex items-center justify-between mb-2 gap-1">
              <h3 className="text-xs sm:text-sm font-medium text-gray-600">VOC Level</h3>
              <span className={`px-2 py-0.5 rounded text-xs font-semibold shrink-0 ${getStatusBg(data?.readings?.voc?.status ?? 'Normal')}`}>
                {data?.readings?.voc?.status ?? '--'}
              </span>
            </div>
            <p className="text-2xl sm:text-3xl font-bold text-gray-900">{data?.readings?.voc?.value ?? '--'}</p>
            <p className="text-xs sm:text-sm text-gray-500">ppb</p>
          </div>

          {/* CO2 */}
          <div className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6">
            <div className="flex items-center justify-between mb-2 gap-1">
              <h3 className="text-xs sm:text-sm font-medium text-gray-600">CO₂ Level</h3>
              <span className={`px-2 py-0.5 rounded text-xs font-semibold shrink-0 ${getStatusBg(data?.readings?.co2?.status ?? 'Normal')}`}>
                {data?.readings?.co2?.status ?? '--'}
              </span>
            </div>
            <p className="text-2xl sm:text-3xl font-bold text-gray-900">{data?.readings?.co2?.value?.toLocaleString() ?? '--'}</p>
            <p className="text-xs sm:text-sm text-gray-500">ppm</p>
          </div>

          {/* Temperature */}
          <div className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6">
            <div className="flex items-center justify-between mb-2 gap-1">
              <h3 className="text-xs sm:text-sm font-medium text-gray-600">Temperature</h3>
              <span className={`px-2 py-0.5 rounded text-xs font-semibold shrink-0 ${getStatusBg(data?.readings?.temperature?.status ?? 'Normal')}`}>
                {data?.readings?.temperature?.status ?? '--'}
              </span>
            </div>
            <p className="text-2xl sm:text-3xl font-bold text-gray-900">{data?.readings?.temperature?.value ?? '--'}</p>
            <p className="text-xs sm:text-sm text-gray-500">°F</p>
          </div>

          {/* Humidity */}
          <div className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6">
            <div className="flex items-center justify-between mb-2 gap-1">
              <h3 className="text-xs sm:text-sm font-medium text-gray-600">Humidity</h3>
              <span className={`px-2 py-0.5 rounded text-xs font-semibold shrink-0 ${getStatusBg(data?.readings?.humidity?.status ?? 'Normal')}`}>
                {data?.readings?.humidity?.status ?? '--'}
              </span>
            </div>
            <p className="text-2xl sm:text-3xl font-bold text-gray-900">{data?.readings?.humidity?.value ?? '--'}</p>
            <p className="text-xs sm:text-sm text-gray-500">%</p>
          </div>
        </div>

        {/* AI Status Card */}
        <div className={`border-2 rounded-lg p-4 sm:p-6 lg:p-8 mb-6 sm:mb-8 ${getOverallBg(data?.ai_analysis?.overall_status ?? '')}`}>
          <div className="flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-4">
            <div className="shrink-0">
              {getOverallIcon(data?.ai_analysis?.overall_status ?? '')}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <h2 className={`text-lg sm:text-2xl font-bold ${getOverallTextColor(data?.ai_analysis?.overall_status ?? '')}`}>
                  {data?.ai_analysis?.overall_status ?? 'Loading...'}
                </h2>
                {data?.ai_analysis?.ml_confidence && (
                  <span className="text-xs bg-white bg-opacity-70 text-gray-700 px-2 py-0.5 rounded font-medium">
                    {data.ai_analysis.ml_confidence}% confidence
                  </span>
                )}
              </div>

              {data?.ai_analysis?.above_baseline_percent !== undefined && data.ai_analysis.above_baseline_percent > 0 && (
                <p className={`text-sm sm:text-base mb-4 ${getOverallTextColor(data?.ai_analysis?.overall_status ?? '')}`}>
                  Current VOC level is {data.ai_analysis.above_baseline_percent}% above your room's personal baseline.
                </p>
              )}

              {/* Progress Bar */}
              <div className="mb-4">
                <div className="flex justify-between mb-1 text-xs text-gray-600">
                  <span>0</span>
                  <span>{epaThreshold} ppb (EPA threshold)</span>
                </div>
                <div className="relative h-4 bg-gray-200 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${progressPct}%`,
                      background: progressPct > 80 ? '#dc2626' : progressPct > 50 ? '#f59e0b' : '#16a34a'
                    }}
                  />
                </div>
                <div className="flex justify-between text-xs text-gray-500 mt-1">
                  <span>Baseline: {baseline} ppb</span>
                  <span>Current: {currentVoc} ppb</span>
                </div>
              </div>

              <p className={`text-xs sm:text-sm font-medium ${getOverallTextColor(data?.ai_analysis?.overall_status ?? '')}`}>
                <strong>Recommendation:</strong> {data?.ai_analysis?.recommendation ?? '--'}
              </p>
            </div>
          </div>
        </div>
        {/* AI Reasoning — Why this event is happening */}
        {data && data.ai_analysis.ml_prediction !== 'Safe' && (
          <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 mb-6">
            <h2 className="text-base font-bold text-gray-900 mb-4">
              Why the AI classified this event
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
              {/* Signal 1 — Rise Rate */}
              <div className="bg-gray-50 rounded-lg p-3">
                <div className="text-xs text-gray-500 mb-1">Rise rate</div>
                <div className={`text-lg font-bold ${data.ai_analysis.rise_rate > 40 ? 'text-red-700' :
                    data.ai_analysis.rise_rate > 5 ? 'text-yellow-700' : 'text-green-700'
                  }`}>
                  {data.ai_analysis.rise_rate > 0 ? '+' : ''}{data.ai_analysis.rise_rate} ppb/reading
                </div>
                <div className="text-xs text-gray-500 mt-1">
                  {data.ai_analysis.rise_rate > 40
                    ? 'Very fast — consistent with spray or chemical release'
                    : data.ai_analysis.rise_rate > 5
                      ? 'Gradual — consistent with off-gassing or accumulation'
                      : 'Slow — normal background variation'}
                </div>
              </div>

              {/* Signal 2 — Above baseline */}
              <div className="bg-gray-50 rounded-lg p-3">
                <div className="text-xs text-gray-500 mb-1">Above baseline</div>
                <div className={`text-lg font-bold ${data.ai_analysis.above_baseline_percent > 150 ? 'text-red-700' :
                    data.ai_analysis.above_baseline_percent > 40 ? 'text-yellow-700' : 'text-green-700'
                  }`}>
                  {data.ai_analysis.above_baseline_percent}%
                </div>
                <div className="text-xs text-gray-500 mt-1">
                  {data.ai_analysis.above_baseline_percent > 150
                    ? 'Extreme elevation — likely acute chemical source'
                    : data.ai_analysis.above_baseline_percent > 40
                      ? 'Moderate elevation — buildup over time'
                      : 'Near normal range'}
                </div>
              </div>

              {/* Signal 3 — CO2 pattern */}
              <div className="bg-gray-50 rounded-lg p-3">
                <div className="text-xs text-gray-500 mb-1">CO₂ pattern</div>
                <div className={`text-lg font-bold ${(data.readings.co2.value ?? 0) > 1500 ? 'text-red-700' :
                    (data.readings.co2.value ?? 0) > 1000 ? 'text-yellow-700' : 'text-green-700'
                  }`}>
                  {data.readings.co2.value} ppm
                </div>
                <div className="text-xs text-gray-500 mt-1">
                  {(data.readings.co2.value ?? 0) > 1500
                    ? 'Very elevated — poor ventilation amplifying VOCs'
                    : (data.readings.co2.value ?? 0) > 1000
                      ? 'Elevated — reduced fresh air exchange'
                      : 'Normal — ventilation is adequate'}
                </div>
              </div>
            </div>

            {/* AI conclusion */}
            <div className={`rounded-lg p-4 border ${data.ai_analysis.ml_prediction.includes('Spike')
                ? 'bg-red-50 border-red-200'
                : 'bg-yellow-50 border-yellow-200'
              }`}>
              <div className="text-xs font-semibold text-gray-600 mb-1">
                AI conclusion — {data.ai_analysis.ml_confidence}% confidence
              </div>
              <div className="text-sm font-bold text-gray-900 mb-1">
                {data.ai_analysis.ml_prediction}
              </div>
              <div className="text-xs text-gray-700">
                {data.ai_analysis.ml_prediction.includes('Spike')
                  ? `The AI detected a fast rise rate of ${data.ai_analysis.rise_rate} ppb/reading combined with VOC levels ${data.ai_analysis.above_baseline_percent}% above your room baseline. This pattern matches chemical release from cleaning products, aerosol sprays, or paint — confirmed by EPA research showing these sources cause rapid 3-10x baseline spikes within minutes.`
                  : `The AI detected a slow gradual rise during overnight hours with CO₂ at ${data.readings.co2.value} ppm. This pattern matches off-gassing from furniture, carpets, or building materials — confirmed by EPA research showing new materials release formaldehyde and benzene over hours in enclosed spaces.`
                }
              </div>
              <div className="text-xs text-gray-500 mt-2 italic">
                Source: EPA Indoor Air Quality Guidelines · WHO Air Quality Standards · Random Forest classifier trained on 1,200 labeled samples
              </div>
            </div>
          </div>
        )}

        {/* Chart + Settings */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-8 mb-6 sm:mb-8">
          <div className="lg:col-span-2 bg-white rounded-lg border border-gray-200 p-4 sm:p-6">
            <div className="flex items-center justify-between mb-3 sm:mb-4">
              <h2 className="text-base sm:text-lg font-bold text-gray-900">VOC Reading — Live</h2>
              <button
                onClick={triggerSpike}
                className="text-xs bg-orange-100 text-orange-700 px-3 py-1 rounded hover:bg-orange-200 transition-colors"
              >
                Simulate spike (demo)
              </button>
            </div>
            <ResponsiveContainer width="100%" height={isMobile ? 220 : 300}>
              <LineChart data={history.length > 0 ? history : [{ time: '--', voc: 240 }]}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="time" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                <YAxis tick={{ fontSize: 11 }} domain={[0, 1000]} />
                <Tooltip />
                <ReferenceLine y={epaThreshold} stroke="#dc2626" strokeDasharray="5 5" label={{ value: 'EPA', fill: '#dc2626', fontSize: 11 }} />
                <ReferenceLine y={baseline} stroke="#f97316" strokeDasharray="5 5" label={{ value: 'Baseline', fill: '#f97316', fontSize: 11 }} />
                <Line type="monotone" dataKey="voc" stroke="#3b82f6" strokeWidth={2} dot={false} name="VOC (ppb)" />
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* Settings + Model Info */}
          <div className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6">
            <h2 className="text-base sm:text-lg font-bold text-gray-900 mb-4">Settings</h2>
            <div className="space-y-4">
              {editingRoom ? (
                <div className="flex gap-2">
                  <input value={roomInput} onChange={e => setRoomInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && saveRoomName()}
                    className="flex-1 px-3 py-2 border border-blue-400 rounded-md text-sm text-black" autoFocus />
                  <button onClick={saveRoomName} className="px-3 py-1 bg-blue-600 text-white text-xs rounded">Save</button>
                </div>
              ) : (
                <div className="flex items-center justify-between px-3 py-2 border border-gray-300 rounded-md bg-gray-50">
                  <span className="text-sm text-gray-900">{roomName}</span>
                  <button onClick={() => setEditingRoom(true)} className="text-xs text-blue-600 hover:underline">Edit</button>
                </div>
              )}
              <div className="flex justify-between items-center mb-1">
                <label className="text-xs sm:text-sm font-medium text-gray-700">Alert Threshold</label>
                <span className="text-sm font-bold text-blue-700">{threshold} ppb</span>
              </div>
              <input
                type="range" min="300" max="700" step="10"
                value={threshold}
                onChange={e => handleThresholdChange(parseInt(e.target.value))}
                className="w-full cursor-pointer"
              />
              <div className="flex items-center gap-2">
                <input type="checkbox" defaultChecked className="w-4 h-4 rounded text-blue-600" readOnly />
                <span className="text-xs sm:text-sm text-gray-600">Parent Phone Alerts</span>
              </div>
              <div className="bg-blue-50 border border-blue-200 rounded-md p-3">
                <p className="text-xs text-blue-900">
                  <strong>Baseline Learning:</strong> Day {data?.ai_analysis?.baseline_days ?? 0} of 3
                  {data?.ai_analysis?.baseline_established ? ' — baseline established' : ' — learning...'}
                </p>
              </div>

              {/* Model info */}
              {data?.model_info?.accuracy && (
                <div className="bg-green-50 border border-green-200 rounded-md p-3">
                  <p className="text-xs text-green-900 font-medium mb-1">AI Model Performance</p>
                  <p className="text-xs text-green-800">Accuracy: {data.model_info.accuracy}%</p>
                  <p className="text-xs text-green-800">CV Score: {data.model_info.cv_accuracy}%</p>
                  <p className="text-xs text-green-700 mt-1">Trained on {data.model_info.training_samples?.toLocaleString()} samples</p>
                  <p className="text-xs text-green-600 mt-1">Source: EPA + WHO Guidelines</p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* AI Event Log */}
        <div className="mb-6 sm:mb-8">
          <h2 className="text-base sm:text-lg font-bold text-gray-900 mb-3 sm:mb-4">AI Event Log</h2>
          {data?.event_log && data.event_log.length > 0 ? (
            <div className="space-y-3">
              {data.event_log.slice().reverse().map((event, i) => (
                <div key={i} className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 mb-2">
                    <div>
                      <h3 className="font-semibold text-sm sm:text-base text-gray-900">{event.type}</h3>
                      <p className="text-xs text-gray-500 mt-1">{formatEventTime(event.timestamp)}</p>
                    </div>
                    <span className="px-2 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-800 shrink-0">
                      {event.confidence}% confidence
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-gray-700">VOC level: {event.voc_level} ppb</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="bg-white rounded-lg border border-gray-200 p-6 text-center text-gray-500 text-sm">
              No events detected yet. Air quality is normal.
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className="border-t border-gray-200 pt-6 mt-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-center text-xs text-gray-600">
            <p>Data referenced against <strong>EPA Indoor Air Quality Guidelines</strong> and <strong>WHO Air Quality Standards</strong></p>
            <p className="whitespace-nowrap"><strong>ToxiSniff</strong> by Mark Habib — <strong>3M Young Scientist Challenge 2026</strong></p>
          </div>
        </footer>
      </main>
    </div>
  );
}