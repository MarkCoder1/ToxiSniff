'use client';

import {
  LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, ReferenceLine
} from 'recharts';
import { AlertCircle, CheckCircle2, Wifi, WifiOff, Bell, BellOff } from 'lucide-react';
import { useState, useEffect, useCallback, useRef } from 'react';

const API = 'http://localhost:5000';

interface Reading { value: number; unit: string; status: string; color?: string; }
interface AiAnalysis {
  overall_status: string; overall_color: string;
  above_baseline_percent: number; baseline_value: number | null;
  baseline_established: boolean; baseline_days: number;
  baseline_progress_pct?: number; ml_prediction: string;
  ml_confidence: number; ml_accuracy: number | null;
  recommendation: string; science: string; citation?: string;
  compounds: string[]; measured_range: string;
  source_citation: string; rise_rate: number; epa_threshold: number;
}
interface EventLog { type: string; voc_level: number; confidence: number; timestamp: string; status: string; }
interface LatestData {
  timestamp: string; alert_threshold?: number;
  readings: { voc: Reading; co2: Reading; temperature: Reading; humidity: Reading; };
  ai_analysis: AiAnalysis; event_log: EventLog[];
  model_info: {
    accuracy: number | null; cv_accuracy: number | null;
    training_samples: number | null; num_classes: number | null;
    per_class?: Record<string, { precision: number; recall: number; f1: number }>;
    data_source: string;
  };
}
interface HistoryPoint { voc: number; timestamp: string; }

const CLASS_CONFIG: Record<string, { bg: string; border: string; text: string; badge: string; badgeText: string; }> = {
  'Safe':                   { bg: 'bg-green-50',  border: 'border-green-200',  text: 'text-green-900',  badge: 'bg-green-100',  badgeText: 'text-green-800'  },
  'Chemical Spike':         { bg: 'bg-red-50',    border: 'border-red-200',    text: 'text-red-900',    badge: 'bg-red-100',    badgeText: 'text-red-800'    },
  'Overnight Accumulation': { bg: 'bg-yellow-50', border: 'border-yellow-200', text: 'text-yellow-900', badge: 'bg-yellow-100', badgeText: 'text-yellow-800' },
  'Cooking Fumes':          { bg: 'bg-orange-50', border: 'border-orange-200', text: 'text-orange-900', badge: 'bg-orange-100', badgeText: 'text-orange-800' },
  'Candles / Incense':      { bg: 'bg-purple-50', border: 'border-purple-200', text: 'text-purple-900', badge: 'bg-purple-100', badgeText: 'text-purple-800' },
  'Poor Ventilation':       { bg: 'bg-blue-50',   border: 'border-blue-200',   text: 'text-blue-900',   badge: 'bg-blue-100',   badgeText: 'text-blue-800'   },
};

function getConfig(prediction: string) {
  for (const key of Object.keys(CLASS_CONFIG)) {
    if (prediction?.includes(key)) return CLASS_CONFIG[key];
  }
  return CLASS_CONFIG['Safe'];
}

function parseTimestamp(ts: string, fallback: string): string {
  if (!ts) return fallback;
  try {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return fallback;
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch { return fallback; }
}

// ── Notification urgency config per class ────────────────────────────────
const ALERT_CONFIG: Record<string, { emoji: string; urgency: 'critical' | 'warning' | 'info'; }> = {
  'Chemical Spike':         { emoji: '🚨', urgency: 'critical' },
  'Overnight Accumulation': { emoji: '🌙', urgency: 'warning'  },
  'Cooking Fumes':          { emoji: '🍳', urgency: 'info'     },
  'Candles / Incense':      { emoji: '🕯️', urgency: 'warning'  },
  'Poor Ventilation':       { emoji: '💨', urgency: 'warning'  },
};

export default function ToxiSniffDashboard() {
  const [data, setData]             = useState<LatestData | null>(null);
  const [history, setHistory]       = useState<{ time: string; voc: number }[]>([]);
  const [connected, setConnected]   = useState(false);
  const [lastUpdated, setLastUpdated] = useState('--');
  const [isMobile, setIsMobile]     = useState(false);
  const [roomName, setRoomName]     = useState("Child's Bedroom");
  const [editingRoom, setEditingRoom] = useState(false);
  const [roomInput, setRoomInput]   = useState("Child's Bedroom");
  const [threshold, setThreshold]   = useState(660);
  const [showModelInfo, setShowModelInfo] = useState(false);

  // ── Notification state ──────────────────────────────────────────────────
  const [notifEnabled, setNotifEnabled]   = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>('default');
  const [notifStatus, setNotifStatus]     = useState('');
  const lastAlertRef  = useRef<string>('');   // last event type alerted
  const lastAlertTime = useRef<number>(0);    // timestamp of last alert (ms)
  const ALERT_COOLDOWN_MS = 5 * 60 * 1000;   // 5 minutes between same-type alerts

  // ── Init ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    setIsMobile(window.innerWidth < 640);
    const handleResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', handleResize);

    const savedRoom = localStorage.getItem('toxisniff_room');
    if (savedRoom) { setRoomName(savedRoom); setRoomInput(savedRoom); }
    const savedThreshold = localStorage.getItem('toxisniff_threshold');
    if (savedThreshold) setThreshold(parseInt(savedThreshold));

    // Restore notification preference
    const savedNotif = localStorage.getItem('toxisniff_notif');
    if (savedNotif === 'true' && 'Notification' in window) {
      setNotifEnabled(true);
      setNotifPermission(Notification.permission);
    }
    if ('Notification' in window) {
      setNotifPermission(Notification.permission);
    }

    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // ── Request notification permission ────────────────────────────────────
  const enableNotifications = async () => {
    if (!('Notification' in window)) {
      setNotifStatus('❌ Your browser does not support notifications.');
      return;
    }
    if (Notification.permission === 'denied') {
      setNotifStatus('❌ Notifications are blocked. Go to browser settings → Site Settings → Notifications → Allow for this site.');
      return;
    }
    const permission = await Notification.requestPermission();
    setNotifPermission(permission);
    if (permission === 'granted') {
      setNotifEnabled(true);
      localStorage.setItem('toxisniff_notif', 'true');
      setNotifStatus('✅ Alerts enabled! You will receive phone notifications.');
      // Send a test notification
      sendNotification(
        '✅ ToxiSniff Alerts Active',
        `Monitoring ${roomName}. You will be alerted if air quality becomes unsafe.`,
        'info'
      );
    } else {
      setNotifStatus('❌ Permission denied. Please allow notifications in your browser settings.');
    }
  };

  const disableNotifications = () => {
    setNotifEnabled(false);
    localStorage.setItem('toxisniff_notif', 'false');
    setNotifStatus('');
  };

  // ── Core notification sender ────────────────────────────────────────────
  const sendNotification = useCallback((title: string, body: string, urgency: string) => {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const n = new Notification(title, {
        body,
        icon: '/favicon.ico',
        badge: '/favicon.ico',
        tag: 'toxisniff-alert',       // replaces previous notification instead of stacking
        requireInteraction: urgency === 'critical',  // critical alerts stay until dismissed
        silent: urgency === 'info',
      });
      // Auto-close info/warning after 8 seconds
      if (urgency !== 'critical') {
        setTimeout(() => n.close(), 8000);
      }
      // Clicking opens / focuses the dashboard tab
      n.onclick = () => { window.focus(); n.close(); };
    } catch (e) {
      console.warn('Notification failed:', e);
    }
  }, []);

  // ── Check if we should fire an alert ───────────────────────────────────
  const checkAndAlert = useCallback((currentData: LatestData, currentThreshold: number) => {
    if (!notifEnabled || Notification.permission !== 'granted') return;

    const voc       = currentData.readings.voc.value;
    const pred      = currentData.ai_analysis.ml_prediction;
    const conf      = currentData.ai_analysis.ml_confidence;
    const above     = currentData.ai_analysis.above_baseline_percent;
    const rec       = currentData.ai_analysis.recommendation;
    const isSafe    = pred === 'Safe';
    const now       = Date.now();

    if (isSafe) return;

    // Threshold breach alert
    if (voc >= currentThreshold) {
      const key = `threshold_${pred}`;
      const sameRecent = lastAlertRef.current === key && (now - lastAlertTime.current) < ALERT_COOLDOWN_MS;
      if (!sameRecent) {
        const alertCfg = ALERT_CONFIG[pred] ?? { emoji: '⚠️', urgency: 'warning' };
        const urgency  = voc > 1100 ? 'critical' : alertCfg.urgency;
        sendNotification(
          `${alertCfg.emoji} ToxiSniff — ${pred}`,
          `VOC: ${voc} ppb (${above}% above baseline) · ${voc >= currentThreshold ? 'Threshold exceeded!' : ''}\n${rec}`,
          urgency
        );
        lastAlertRef.current  = key;
        lastAlertTime.current = now;
      }
    }

    // Chemical spike is ALWAYS critical regardless of threshold
    if (pred === 'Chemical Spike' && conf >= 70) {
      const key = 'chemical_spike_critical';
      const sameRecent = lastAlertRef.current === key && (now - lastAlertTime.current) < ALERT_COOLDOWN_MS;
      if (!sameRecent) {
        sendNotification(
          `🚨 ToxiSniff — Chemical Spike Detected!`,
          `VOC: ${voc} ppb · ${above}% above baseline · ${conf}% confidence\n${rec}`,
          'critical'
        );
        lastAlertRef.current  = key;
        lastAlertTime.current = now;
      }
    }

    // Hazardous level — always alert immediately
    if (voc > 2200) {
      sendNotification(
        '🚨🚨 HAZARDOUS AIR QUALITY — REMOVE CHILD NOW',
        `VOC: ${voc} ppb — exceeds WHO hazardous threshold (2200 ppb). Remove child from room immediately.`,
        'critical'
      );
    }
  }, [notifEnabled, sendNotification]);

  // ── Data fetching ────────────────────────────────────────────────────────
  const fetchLatest = useCallback(async () => {
    try {
      const res  = await fetch(`${API}/api/latest`);
      if (!res.ok) throw new Error('err');
      const json: LatestData = await res.json();
      setData(json);
      setConnected(true);
      setLastUpdated(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      checkAndAlert(json, threshold);
    } catch { setConnected(false); }
  }, [checkAndAlert, threshold]);

  const fetchHistory = useCallback(async () => {
    try {
      const res  = await fetch(`${API}/api/history?limit=80`);
      if (!res.ok) return;
      const json = await res.json();
      const points = (json.history as HistoryPoint[]).map((r, i) => ({
        time: i % 5 === 0 ? parseTimestamp(r.timestamp, `${i * 8}s`) : '',
        voc: r.voc,
      }));
      setHistory(points);
    } catch { /* silent */ }
  }, []);

  useEffect(() => {
    fetchLatest(); fetchHistory();
    const li = setInterval(fetchLatest, 3000);
    const hi = setInterval(fetchHistory, 8000);
    return () => { clearInterval(li); clearInterval(hi); };
  }, [fetchLatest, fetchHistory]);

  const saveRoomName = () => {
    setRoomName(roomInput);
    localStorage.setItem('toxisniff_room', roomInput);
    setEditingRoom(false);
  };

  const handleThresholdChange = async (val: number) => {
    setThreshold(val);
    localStorage.setItem('toxisniff_threshold', val.toString());
    try {
      await fetch(`${API}/api/set-threshold`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threshold: val })
      });
    } catch { /* silent */ }
  };

  const trigger = (endpoint: string) => () => fetch(`${API}/${endpoint}`, { method: 'POST' });

  const getStatusBg = (status: string) => {
    if (!status) return 'bg-gray-100 text-gray-700';
    if (['Excellent', 'Good', 'Normal', 'Safe'].includes(status)) return 'bg-green-100 text-green-800';
    if (['Moderate', 'Elevated'].includes(status)) return 'bg-yellow-100 text-yellow-800';
    if (['Poor', 'Unhealthy', 'High'].includes(status)) return 'bg-red-100 text-red-800';
    if (status === 'Hazardous') return 'bg-red-200 text-red-900';
    return 'bg-blue-100 text-blue-800';
  };

  const getRiseRateLabel = (rate: number) => {
    if (rate > 60)  return 'Extremely fast — consistent with aerosol spray or chemical spill';
    if (rate > 30)  return 'Fast — consistent with cleaning products or candle burning';
    if (rate > 10)  return 'Moderate — consistent with cooking or accumulation';
    if (rate > 2)   return 'Slow gradual rise — off-gassing or poor ventilation';
    if (rate > -5)  return 'Stable — levels holding, no new active source';
    return 'Declining — active source ending, levels returning toward baseline';
  };

  const getReasoningText = (pred: string, rise: number, aboveBaseline: number, co2: number) => {
    if (pred.includes('Chemical Spike'))
      return `The AI detected a fast rise rate of ${rise} ppb/reading with VOC ${aboveBaseline}% above baseline. This matches cleaning product aerosols or solvents — LBNL (2008) documented 3–10× baseline spikes within minutes. CO₂ stays low because chemical sprays don't produce carbon dioxide.`;
    if (pred.includes('Overnight Accumulation'))
      return `Slow VOC rise overnight with CO₂ at ${co2} ppm from occupant breathing in a closed room. PMC11080066 (2024) found 25 VOC compounds correlated with CO₂ at R > 0.70 during sleep — formaldehyde and benzene off-gassing amplified by closed-room humidity.`;
    if (pred.includes('Cooking'))
      return `Moderate VOC rise during meal hours with CO₂ at ${co2} ppm and slightly elevated temperature. Indoor Air Journal 2024: pan-frying 260 ppb median, deep-frying 230 ppb, stir-frying 110 ppb. Aldehydes and ketones from cooking oils are the primary compounds.`;
    if (pred.includes('Candle') || pred.includes('Incense'))
      return `Elevated VOC during evening hours with slight CO₂ rise from combustion. ScienceDirect (2024): burning incense raises indoor benzene 73× above background, TVOC 300–800 ppb. Environ. Int. 2021 confirmed levels exceeding WHO indoor guidance.`;
    if (pred.includes('Poor Ventilation'))
      return `Elevated CO₂ at ${co2} ppm — primary signal for inadequate ventilation (ASHRAE 62.1: >1000 ppm = insufficient fresh air). Rise rate of ${rise > 0 ? '+' : ''}${rise} ppb/reading indicates ${rise < 0 ? 'levels stabilizing after buildup — room still needs ventilation' : 'ongoing VOC accumulation'}. Frontiers Env. Health 2024: CO₂ >1200 ppm odds ratio 3.73 for poor air exchange.`;
    return 'VOC within WHO/UBA Excellent range (<220 ppb). All sensors within safe limits.';
  };

  const prediction      = data?.ai_analysis?.ml_prediction ?? 'Safe';
  const cfg             = getConfig(prediction);
  const isSafe          = prediction === 'Safe' || data?.ai_analysis?.overall_status?.includes('Safe — Excellent');
  const currentVoc      = data?.readings?.voc?.value ?? 0;
  const baseline        = data?.ai_analysis?.baseline_value ?? 220;
  const progressPct     = Math.min((currentVoc / threshold) * 100, 100);
  const baselineProgress = data?.ai_analysis?.baseline_progress_pct ?? 0;
  const baselineLabel   = data?.ai_analysis?.baseline_established
    ? `${baseline} ppb (established ✓)`
    : `${baseline} ppb — WHO default until room baseline ready`;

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
              <div>
                <h1 className="text-lg sm:text-2xl font-bold text-gray-900">ToxiSniff</h1>
                <p className="text-xs sm:text-sm text-gray-600">AI Bedroom Air Safety Monitor</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs sm:text-sm">
              <div className="flex items-center gap-1">
                {connected
                  ? <><Wifi className="w-4 h-4 text-green-600" /><span className="font-medium text-green-700">Connected</span></>
                  : <><WifiOff className="w-4 h-4 text-red-500" /><span className="font-medium text-red-600">Connecting...</span></>}
              </div>
              {/* Notification toggle button in header */}
              <button
                onClick={notifEnabled ? disableNotifications : enableNotifications}
                className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors ${
                  notifEnabled
                    ? 'bg-green-100 text-green-700 hover:bg-green-200'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {notifEnabled
                  ? <><Bell className="w-3 h-3" /> Alerts ON</>
                  : <><BellOff className="w-3 h-3" /> Enable Alerts</>}
              </button>
              {data?.model_info?.accuracy && (
                <button
                  onClick={() => setShowModelInfo(v => !v)}
                  className="text-xs bg-blue-50 text-blue-700 px-2 py-1 rounded font-medium hover:bg-blue-100 transition-colors"
                >
                  AI: {data.model_info.accuracy}% · {data.model_info.num_classes ?? 6} classes ▾
                </button>
              )}
              <div className="text-gray-500 text-xs">Updated: <span className="font-medium">{lastUpdated}</span></div>
            </div>
          </div>

          {/* Notification status message */}
          {notifStatus && (
            <div className={`mt-2 px-3 py-2 rounded text-xs font-medium ${
              notifStatus.startsWith('✅') ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'
            }`}>
              {notifStatus}
            </div>
          )}

          {/* Expandable model info */}
          {showModelInfo && data?.model_info && (
            <div className="mt-3 pt-3 border-t border-gray-100 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {data.model_info.per_class && Object.entries(data.model_info.per_class).map(([name, m]) => (
                <div key={name} className="bg-gray-50 rounded px-2 py-1.5">
                  <div className="text-xs font-medium text-gray-700 truncate">{name}</div>
                  <div className="text-xs text-gray-500">F1: <span className="font-bold text-gray-800">{m.f1}%</span></div>
                </div>
              ))}
              <div className="col-span-full text-xs text-gray-400 mt-1">
                {data.model_info.training_samples?.toLocaleString()} samples · {data.model_info.data_source?.split('+')[0].trim()}...
              </div>
            </div>
          )}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8">

        {/* Notification setup banner — shown when not yet enabled */}
        {!notifEnabled && notifPermission !== 'denied' && (
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-6 flex flex-col sm:flex-row sm:items-center gap-3">
            <Bell className="w-5 h-5 text-blue-600 shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-medium text-blue-900">Enable phone alerts for unsafe air quality</p>
              <p className="text-xs text-blue-700 mt-0.5">Get notified immediately when VOC exceeds your threshold or a chemical spike is detected — even when this tab is in the background.</p>
            </div>
            <button
              onClick={enableNotifications}
              className="shrink-0 bg-blue-600 text-white text-xs font-medium px-4 py-2 rounded hover:bg-blue-700 transition-colors"
            >
              Enable Alerts
            </button>
          </div>
        )}

        {/* Notifications blocked warning */}
        {notifPermission === 'denied' && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-6 flex items-start gap-3">
            <BellOff className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-red-900">Notifications are blocked</p>
              <p className="text-xs text-red-700 mt-0.5">To enable alerts: open your browser settings → Site Settings → Notifications → find this site → change to Allow.</p>
            </div>
          </div>
        )}

        {/* Metric Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
          {[
            { label: 'VOC Level',    val: data?.readings?.voc?.value,                  unit: 'ppb', status: data?.readings?.voc?.status },
            { label: 'CO₂ Level',   val: data?.readings?.co2?.value?.toLocaleString(), unit: 'ppm', status: data?.readings?.co2?.status },
            { label: 'Temperature', val: data?.readings?.temperature?.value,            unit: '°F',  status: data?.readings?.temperature?.status },
            { label: 'Humidity',    val: data?.readings?.humidity?.value,               unit: '%',   status: data?.readings?.humidity?.status },
          ].map((c) => (
            <div key={c.label} className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6">
              <div className="flex items-center justify-between mb-2 gap-1">
                <h3 className="text-xs sm:text-sm font-medium text-gray-600">{c.label}</h3>
                <span className={`px-2 py-0.5 rounded text-xs font-semibold shrink-0 ${getStatusBg(c.status ?? '')}`}>
                  {c.status ?? '--'}
                </span>
              </div>
              <p className="text-2xl sm:text-3xl font-bold text-gray-900">{c.val ?? '--'}</p>
              <p className="text-xs sm:text-sm text-gray-500">{c.unit}</p>
            </div>
          ))}
        </div>

        {/* Overall AI Status */}
        <div className={`border-2 rounded-lg p-4 sm:p-6 lg:p-8 mb-6 ${cfg.bg} ${cfg.border}`}>
          <div className="flex flex-col sm:flex-row sm:items-start gap-3">
            <div className="shrink-0">
              {isSafe ? <CheckCircle2 className="w-6 h-6 text-green-700" /> : <AlertCircle className={`w-6 h-6 ${cfg.text}`} />}
            </div>
            <div className="flex-1">
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <h2 className={`text-lg sm:text-2xl font-bold ${cfg.text}`}>
                  {data?.ai_analysis?.overall_status ?? 'Loading...'}
                </h2>
                {!isSafe && data?.ai_analysis?.measured_range && (
                  <span className={`text-xs px-2 py-0.5 rounded font-medium ${cfg.badge} ${cfg.badgeText}`}>
                    Typical: {data.ai_analysis.measured_range}
                  </span>
                )}
              </div>
              {(data?.ai_analysis?.above_baseline_percent ?? 0) > 0 && (
                <p className={`text-sm mb-3 ${cfg.text}`}>
                  VOC level is {data!.ai_analysis.above_baseline_percent}% above your room&apos;s personal baseline.
                </p>
              )}
              <div className="mb-4">
                <div className="flex justify-between mb-1 text-xs text-gray-600">
                  <span>0</span><span>{threshold} ppb (alert threshold)</span>
                </div>
                <div className="relative h-4 bg-gray-200 rounded-full overflow-hidden">
                  <div className="h-full rounded-full transition-all duration-700"
                    style={{ width: `${progressPct}%`, background: progressPct > 80 ? '#dc2626' : progressPct > 50 ? '#f59e0b' : '#16a34a' }} />
                </div>
                <div className="flex justify-between text-xs text-gray-500 mt-1">
                  <span>Baseline: {baselineLabel}</span>
                  <span>Current: {currentVoc} ppb</span>
                </div>
              </div>
              <p className={`text-xs sm:text-sm font-medium ${cfg.text}`}>
                <strong>Recommendation:</strong> {data?.ai_analysis?.recommendation ?? '--'}
              </p>
              {!isSafe && data?.ai_analysis?.science && (
                <p className="text-xs text-gray-500 mt-2 italic">{data.ai_analysis.science}</p>
              )}
            </div>
          </div>
        </div>

        {/* AI Reasoning */}
        {data && !isSafe && (
          <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 mb-6">
            <h2 className="text-base font-bold text-gray-900 mb-4">Why the AI classified this event</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
              <div className="bg-gray-50 rounded-lg p-3">
                <div className="text-xs text-gray-500 mb-1">VOC rise rate</div>
                <div className={`text-lg font-bold ${data.ai_analysis.rise_rate > 40 ? 'text-red-700' : data.ai_analysis.rise_rate > 10 ? 'text-yellow-700' : data.ai_analysis.rise_rate < -5 ? 'text-blue-600' : 'text-green-700'}`}>
                  {data.ai_analysis.rise_rate > 0 ? '+' : ''}{data.ai_analysis.rise_rate} ppb/reading
                </div>
                <div className="text-xs text-gray-500 mt-1">{getRiseRateLabel(data.ai_analysis.rise_rate)}</div>
              </div>
              <div className="bg-gray-50 rounded-lg p-3">
                <div className="text-xs text-gray-500 mb-1">Above baseline</div>
                <div className={`text-lg font-bold ${data.ai_analysis.above_baseline_percent > 150 ? 'text-red-700' : data.ai_analysis.above_baseline_percent > 40 ? 'text-yellow-700' : 'text-green-700'}`}>
                  {data.ai_analysis.above_baseline_percent}%
                </div>
                <div className="text-xs text-gray-500 mt-1">
                  {data.ai_analysis.above_baseline_percent > 150 ? 'Extreme elevation — acute source likely' :
                   data.ai_analysis.above_baseline_percent > 40  ? 'Moderate elevation — source is active' : 'Near normal range'}
                </div>
              </div>
              <div className="bg-gray-50 rounded-lg p-3">
                <div className="text-xs text-gray-500 mb-1">CO₂ level</div>
                <div className={`text-lg font-bold ${(data.readings.co2.value ?? 0) > 1500 ? 'text-red-700' : (data.readings.co2.value ?? 0) > 1000 ? 'text-yellow-700' : 'text-green-700'}`}>
                  {data.readings.co2.value} ppm
                </div>
                <div className="text-xs text-gray-500 mt-1">
                  {(data.readings.co2.value ?? 0) > 1500 ? 'Very elevated — CO₂ confirms poor ventilation' :
                   (data.readings.co2.value ?? 0) > 1000 ? 'Elevated — reduced fresh air exchange' : 'Normal — chemical source (sprays don\'t produce CO₂)'}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
              <div className="bg-gray-50 rounded-lg p-3">
                <div className="text-xs text-gray-500 mb-1">Humidity</div>
                <div className={`text-lg font-bold ${(data.readings.humidity.value ?? 0) > 65 ? 'text-yellow-700' : 'text-green-700'}`}>
                  {data.readings.humidity.value}%
                </div>
                <div className="text-xs text-gray-500 mt-1">
                  {(data.readings.humidity.value ?? 0) > 65 ? 'Elevated — LBNL: >60%RH causes 2–4× more formaldehyde off-gassing' : 'Normal — no humidity-driven amplification'}
                </div>
              </div>
              <div className="bg-gray-50 rounded-lg p-3">
                <div className="text-xs text-gray-500 mb-1">Temperature</div>
                <div className="text-lg font-bold text-gray-800">{data.readings.temperature.value}°F</div>
                <div className="text-xs text-gray-500 mt-1">
                  {(data.readings.temperature.value ?? 72) > 76 ? 'Elevated — cooking or candle heat signature' : 'Normal — no heat amplification'}
                </div>
              </div>
              <div className="bg-gray-50 rounded-lg p-3">
                <div className="text-xs text-gray-500 mb-1">Model confidence</div>
                <div className={`text-lg font-bold ${data.ai_analysis.ml_confidence >= 80 ? 'text-green-700' : data.ai_analysis.ml_confidence >= 60 ? 'text-yellow-700' : 'text-red-700'}`}>
                  {data.ai_analysis.ml_confidence}%
                </div>
                <div className="text-xs text-gray-500 mt-1">
                  {data.ai_analysis.ml_confidence >= 80 ? 'High confidence' :
                   data.ai_analysis.ml_confidence >= 60 ? 'Moderate — pattern partially ambiguous' : 'Low — multiple sources possible'}
                </div>
              </div>
            </div>
            <div className={`rounded-lg p-4 border ${cfg.bg} ${cfg.border}`}>
              <div className="text-xs font-semibold text-gray-600 mb-1">
                AI conclusion — {data.ai_analysis.ml_confidence}% confidence · Random Forest · 6 classes · 4 sensors
              </div>
              <div className={`text-sm font-bold mb-2 ${cfg.text}`}>{data.ai_analysis.ml_prediction}</div>
              <div className="text-xs text-gray-700 mb-3 leading-relaxed">
                {getReasoningText(data.ai_analysis.ml_prediction, data.ai_analysis.rise_rate, data.ai_analysis.above_baseline_percent, data.readings.co2.value ?? 0)}
              </div>
              {(data.ai_analysis.source_citation || data.ai_analysis.citation) && (
                <div className="text-xs text-gray-500 italic border-t border-gray-200 pt-2 mt-2">
                  Source: {data.ai_analysis.source_citation || data.ai_analysis.citation}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Chart + Settings */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-8 mb-6">
          <div className="lg:col-span-2 bg-white rounded-lg border border-gray-200 p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="text-base sm:text-lg font-bold text-gray-900">VOC Reading — Live</h2>
              <div className="flex flex-wrap gap-2">
                <button onClick={trigger('api/trigger-spike')}   className="text-xs bg-red-100    text-red-700    px-2 py-1 rounded hover:bg-red-200">Chemical spike</button>
                <button onClick={trigger('api/trigger-cooking')} className="text-xs bg-orange-100 text-orange-700 px-2 py-1 rounded hover:bg-orange-200">Cooking fumes</button>
                <button onClick={trigger('api/trigger-candle')}  className="text-xs bg-purple-100 text-purple-700 px-2 py-1 rounded hover:bg-purple-200">Candle / incense</button>
                <button onClick={trigger('api/trigger-accumulation')} className="text-xs bg-yellow-100 text-yellow-700 px-2 py-1 rounded hover:bg-yellow-200">Overnight buildup</button>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={isMobile ? 200 : 280}>
              <LineChart data={history.length > 0 ? history : [{ time: '0s', voc: 220 }]}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="time" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
                <YAxis tick={{ fontSize: 10 }} domain={[0, 1200]} />
                <Tooltip formatter={(v) => [`${v} ppb`, 'VOC']} />
                <ReferenceLine y={threshold} stroke="#dc2626" strokeDasharray="5 5" label={{ value: `Alert (${threshold})`, fill: '#dc2626', fontSize: 10 }} />
                <ReferenceLine y={baseline}  stroke="#f97316" strokeDasharray="5 5" label={{ value: 'Baseline', fill: '#f97316', fontSize: 10 }} />
                <ReferenceLine y={220}       stroke="#16a34a" strokeDasharray="3 6" label={{ value: 'WHO safe', fill: '#16a34a', fontSize: 10 }} />
                <Line type="monotone" dataKey="voc" stroke="#3b82f6" strokeWidth={2} dot={false} name="VOC (ppb)" />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6">
            <h2 className="text-base sm:text-lg font-bold text-gray-900 mb-4">Settings</h2>
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Room Name</label>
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
              </div>
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="text-xs font-medium text-gray-700">Alert Threshold</label>
                  <span className="text-sm font-bold text-blue-700">{threshold} ppb</span>
                </div>
                <input type="range" min="300" max="900" step="10" value={threshold}
                  onChange={e => handleThresholdChange(parseInt(e.target.value))}
                  className="w-full cursor-pointer" />
                <div className="flex justify-between text-xs text-gray-400 mt-1">
                  <span>300 (sensitive)</span><span>900 (lenient)</span>
                </div>
              </div>

              {/* Notification settings card */}
              <div className={`border rounded-md p-3 ${notifEnabled ? 'bg-green-50 border-green-200' : 'bg-gray-50 border-gray-200'}`}>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-medium text-gray-800 flex items-center gap-1">
                    {notifEnabled ? <Bell className="w-3 h-3 text-green-600" /> : <BellOff className="w-3 h-3 text-gray-400" />}
                    Parent Phone Alerts
                  </p>
                  <button
                    onClick={notifEnabled ? disableNotifications : enableNotifications}
                    className={`text-xs px-2 py-0.5 rounded font-medium ${notifEnabled ? 'bg-green-600 text-white hover:bg-green-700' : 'bg-blue-600 text-white hover:bg-blue-700'}`}
                  >
                    {notifEnabled ? 'ON' : 'Enable'}
                  </button>
                </div>
                {notifEnabled ? (
                  <div className="space-y-1">
                    <p className="text-xs text-green-700">✓ Chemical spikes → instant critical alert</p>
                    <p className="text-xs text-green-700">✓ Threshold breach → alert with recommendation</p>
                    <p className="text-xs text-green-700">✓ Hazardous levels → emergency alert</p>
                  </div>
                ) : (
                  <p className="text-xs text-gray-500">Tap Enable to get notified when air quality is unsafe — works even when this tab is in the background.</p>
                )}
              </div>

              <div className="bg-blue-50 border border-blue-200 rounded-md p-3">
                <p className="text-xs text-blue-900 font-medium mb-1">Baseline Learning</p>
                {data?.ai_analysis?.baseline_established ? (
                  <p className="text-xs text-blue-800">✓ Established — Day {data.ai_analysis.baseline_days}</p>
                ) : (
                  <>
                    <div className="w-full bg-blue-100 rounded-full h-1.5 mb-1">
                      <div className="bg-blue-500 h-1.5 rounded-full transition-all duration-500" style={{ width: `${baselineProgress}%` }} />
                    </div>
                    <p className="text-xs text-blue-700">{baselineProgress}% complete</p>
                  </>
                )}
                <p className="text-xs text-blue-600 mt-1">
                  {data?.ai_analysis?.baseline_established ? `Room baseline: ${baseline} ppb` : 'Using WHO default 220 ppb until ready'}
                </p>
              </div>

              {/* {data?.model_info?.accuracy && (
                <div className="bg-green-50 border border-green-200 rounded-md p-3">
                  <p className="text-xs text-green-900 font-medium mb-2">AI Model Performance</p>
                  <div className="grid grid-cols-2 gap-1">
                    <div><p className="text-xs text-green-700">Accuracy</p><p className="text-sm font-bold text-green-900">{data.model_info.accuracy}%</p></div>
                    <div><p className="text-xs text-green-700">CV Score</p><p className="text-sm font-bold text-green-900">{data.model_info.cv_accuracy}%</p></div>
                  </div>
                  <p className="text-xs text-green-600 mt-2">{data.model_info.num_classes} classes · {data.model_info.training_samples?.toLocaleString()} samples</p>
                  <p className="text-xs text-green-500 mt-1">4 sensors · EPA + WHO + LBNL + ASHRAE</p>
                </div>
              )} */}
            </div>
          </div>
        </div>

        {/* Event Log */}
        <div className="mb-6">
          <h2 className="text-base sm:text-lg font-bold text-gray-900 mb-3">AI Event Log</h2>
          {data?.event_log && data.event_log.length > 0 ? (
            <div className="space-y-3">
              {data.event_log.slice().reverse().map((event, i) => {
                const evCfg = getConfig(event.type);
                return (
                  <div key={i} className={`rounded-lg border p-4 ${evCfg.bg} ${evCfg.border}`}>
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 mb-2">
                      <div>
                        <h3 className={`font-semibold text-sm ${evCfg.text}`}>{event.type}</h3>
                        <p className="text-xs text-gray-500 mt-0.5">{parseTimestamp(event.timestamp, 'Just now')}</p>
                      </div>
                      <span className={`px-2 py-1 rounded-full text-xs font-semibold shrink-0 ${evCfg.badge} ${evCfg.badgeText}`}>
                        {event.confidence}% confidence
                      </span>
                    </div>
                    <p className="text-xs text-gray-700">VOC at detection: <strong>{event.voc_level} ppb</strong></p>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-white rounded-lg border border-gray-200 p-6 text-center text-gray-500 text-sm">
              No events detected yet — air quality is normal.
            </div>
          )}
        </div>

        <footer className="border-t border-gray-200 pt-6 mt-8">
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-between sm:items-center text-xs text-gray-500">
            <p>Referenced against <strong>EPA IAQ Guidelines</strong> · <strong>WHO Air Quality Standards</strong> · <strong>ASHRAE 62.1</strong></p>
            <p><strong>ToxiSniff</strong> by Mark Habib — <strong>3M Young Scientist Challenge 2026</strong></p>
          </div>
        </footer>
      </main>
    </div>
  );
}