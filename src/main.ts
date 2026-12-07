import './style.css';
import { gatherIceCandidates, type GatherResult, type ParsedCandidate } from './ice';
import { classifyNatMapping, type NatClassification, type SrflxObservation } from './nat';
import { LoopbackCall, type StatsSample } from './loopback';
import { measureLatency, measureThroughput, type LatencyResult, type ThroughputResult } from './datachannel';
import { buildReport, formatSummary } from './report';

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

const state = {
  gatherResults: [] as GatherResult[],
  nat: null as NatClassification | null,
  loopbackSamples: null as StatsSample[] | null,
  latency: null as LatencyResult | null,
  throughput: null as ThroughputResult | null,
};

/* ---------------------------------- ICE / NAT ---------------------------------- */

const stunA = el<HTMLInputElement>('stun-a');
const stunB = el<HTMLInputElement>('stun-b');
const runIceBtn = el<HTMLButtonElement>('run-ice');
const iceStatus = el('ice-status');
const candidateTable = el<HTMLTableElement>('candidate-table');
const candidateBody = candidateTable.querySelector('tbody') as HTMLTableSectionElement;
const natResult = el('nat-result');
const natLabel = el('nat-label');
const natExplanation = el('nat-explanation');

function renderCandidates(results: GatherResult[]): void {
  candidateBody.replaceChildren();
  const all: ParsedCandidate[] = results.flatMap((r) => r.candidates);
  candidateTable.hidden = all.length === 0;
  for (const c of all) {
    const tr = document.createElement('tr');
    const cells = [
      c.server,
      '',
      c.protocol,
      c.ip,
      String(c.port),
      c.relatedAddress ? `${c.relatedAddress}:${c.relatedPort ?? ''}` : '—',
    ];
    cells.forEach((text, i) => {
      const td = document.createElement('td');
      if (i === 1) {
        const badge = document.createElement('span');
        badge.className = `type-badge type-${c.type}`;
        badge.textContent = c.type;
        td.appendChild(badge);
      } else {
        td.textContent = text;
      }
      tr.appendChild(td);
    });
    candidateBody.appendChild(tr);
  }
}

runIceBtn.addEventListener('click', async () => {
  const servers = [stunA.value.trim(), stunB.value.trim()].filter((s) => s.length > 0);
  if (servers.length === 0) {
    iceStatus.textContent = 'Enter at least one STUN server.';
    return;
  }
  runIceBtn.disabled = true;
  iceStatus.textContent = 'Gathering candidates…';
  natResult.hidden = true;
  try {
    const results: GatherResult[] = [];
    for (const server of servers) {
      results.push(await gatherIceCandidates(server));
    }
    state.gatherResults = results;

    const observations: SrflxObservation[] = [];
    for (const r of results) {
      const srflx = r.candidates.find((c) => c.type === 'srflx');
      if (srflx) observations.push({ server: r.server, ip: srflx.ip, port: srflx.port });
    }
    state.nat = classifyNatMapping(observations);

    renderCandidates(results);
    natLabel.textContent = state.nat.label;
    natExplanation.textContent = state.nat.explanation;
    natResult.hidden = false;

    const total = results.reduce((n, r) => n + r.candidates.length, 0);
    const errors = results.filter((r) => r.error).length;
    iceStatus.textContent =
      `Done: ${total} candidates from ${results.length} server(s)` +
      (errors ? `, ${errors} server(s) errored` : '') +
      '.';
  } catch (err) {
    iceStatus.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    runIceBtn.disabled = false;
  }
});

/* --------------------------------- Loopback call --------------------------------- */

const loopback = new LoopbackCall();
const startBtn = el<HTMLButtonElement>('start-loopback');
const stopBtn = el<HTMLButtonElement>('stop-loopback');
const loopbackStatus = el('loopback-status');
const remoteVideo = el<HTMLVideoElement>('remote-video');
const localPreview = el('local-preview');
localPreview.appendChild(loopback.sourceCanvas);

const statEls = {
  rtt: el('stat-rtt'),
  jitter: el('stat-jitter'),
  loss: el('stat-loss'),
  fps: el('stat-fps'),
  bitrate: el('stat-bitrate'),
};

let statsTimer = 0;
const rttHistory: number[] = [];
const bitrateHistory: number[] = [];
const MAX_HISTORY = 60;

function showSample(s: StatsSample): void {
  statEls.rtt.textContent = s.rttMs === null ? '—' : `${s.rttMs.toFixed(1)} ms`;
  statEls.jitter.textContent = s.jitterMs === null ? '—' : `${s.jitterMs.toFixed(1)} ms`;
  statEls.loss.textContent =
    s.packetsLost === null ? '—' : `${s.packetsLost} / ${s.packetsReceived ?? '—'}`;
  statEls.fps.textContent = s.fps === null ? '—' : s.fps.toFixed(1);
  statEls.bitrate.textContent = s.bitrateMbps === null ? '—' : `${s.bitrateMbps.toFixed(2)} Mbps`;
}

const chart = el<HTMLCanvasElement>('stats-chart');
function drawChart(): void {
  const ctx = chart.getContext('2d');
  if (!ctx) return;
  const { width, height } = chart;
  ctx.clearRect(0, 0, width, height);

  const drawSeries = (values: number[], color: string, label: string, unit: string, yOffset: number) => {
    if (values.length === 0) return;
    const max = Math.max(...values, 0.001) * 1.2;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    values.forEach((v, i) => {
      const x = (i / (MAX_HISTORY - 1)) * (width - 16) + 8;
      const y = height - 14 - (v / max) * (height - 42);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.font = '12px system-ui, sans-serif';
    const last = values[values.length - 1];
    ctx.fillText(`${label}: ${last.toFixed(2)} ${unit} (peak scale ${max.toFixed(2)})`, 10, yOffset);
  };

  drawSeries(rttHistory, '#2f81f7', 'RTT', 'ms', 18);
  drawSeries(bitrateHistory, '#f0883e', 'Bitrate', 'Mbps', 36);
  if (rttHistory.length === 0 && bitrateHistory.length === 0) {
    ctx.fillStyle = '#9aa7b4';
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillText('Start the loopback call to see live RTT and bitrate.', 10, 24);
  }
}
drawChart();

async function ensureLoopback(): Promise<void> {
  if (loopback.isRunning) return;
  loopbackStatus.textContent = 'Starting…';
  await loopback.start();
  if (loopback.remoteStream) remoteVideo.srcObject = loopback.remoteStream;
  state.loopbackSamples = [];
  rttHistory.length = 0;
  bitrateHistory.length = 0;
  startBtn.disabled = true;
  stopBtn.disabled = false;
  loopbackStatus.textContent = 'Running — sampling stats every second.';
  statsTimer = window.setInterval(() => {
    void (async () => {
      const sample = await loopback.sampleStats();
      state.loopbackSamples?.push(sample);
      showSample(sample);
      if (sample.rttMs !== null) rttHistory.push(sample.rttMs);
      if (sample.bitrateMbps !== null) bitrateHistory.push(sample.bitrateMbps);
      if (rttHistory.length > MAX_HISTORY) rttHistory.shift();
      if (bitrateHistory.length > MAX_HISTORY) bitrateHistory.shift();
      drawChart();
      if (loopback.remoteStream && remoteVideo.srcObject !== loopback.remoteStream) {
        remoteVideo.srcObject = loopback.remoteStream;
      }
    })();
  }, 1000);
}

startBtn.addEventListener('click', () => {
  void ensureLoopback().catch((err: unknown) => {
    loopbackStatus.textContent = `Failed to start: ${err instanceof Error ? err.message : String(err)}`;
  });
});

stopBtn.addEventListener('click', () => {
  window.clearInterval(statsTimer);
  loopback.stop();
  remoteVideo.srcObject = null;
  startBtn.disabled = false;
  stopBtn.disabled = true;
  loopbackStatus.textContent = 'Stopped.';
});

/* -------------------------------- Data channel tests ------------------------------ */

const dcStatus = el('dc-status');
const dcResult = el<HTMLPreElement>('dc-result');
const latencyBtn = el<HTMLButtonElement>('run-latency');
const throughputBtn = el<HTMLButtonElement>('run-throughput');

latencyBtn.addEventListener('click', () => {
  void (async () => {
    latencyBtn.disabled = true;
    dcStatus.textContent = 'Measuring latency…';
    try {
      await ensureLoopback();
      const dc = loopback.dataChannel;
      if (!dc) throw new Error('Data channel unavailable.');
      if (dc.readyState !== 'open') {
        await new Promise<void>((resolve) => dc.addEventListener('open', () => resolve(), { once: true }));
      }
      const result = await measureLatency(dc, 20);
      state.latency = result;
      dcResult.hidden = false;
      dcResult.textContent =
        `Latency over data channel (${result.received}/${result.sent} replies)\n` +
        `  min ${result.minMs.toFixed(2)} ms · avg ${result.avgMs.toFixed(2)} ms · max ${result.maxMs.toFixed(2)} ms`;
      dcStatus.textContent = 'Latency test complete.';
    } catch (err) {
      dcStatus.textContent = `Latency test failed: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      latencyBtn.disabled = false;
    }
  })();
});

throughputBtn.addEventListener('click', () => {
  void (async () => {
    throughputBtn.disabled = true;
    dcStatus.textContent = 'Measuring throughput (4 MB)…';
    try {
      await ensureLoopback();
      const dc = loopback.dataChannel;
      if (!dc) throw new Error('Data channel unavailable.');
      if (dc.readyState !== 'open') {
        await new Promise<void>((resolve) => dc.addEventListener('open', () => resolve(), { once: true }));
      }
      const result = await measureThroughput(dc);
      state.throughput = result;
      dcResult.hidden = false;
      dcResult.textContent =
        `Throughput over data channel\n` +
        `  ${(result.bytesReceived / 1_000_000).toFixed(2)} MB delivered in ${(result.durationMs / 1000).toFixed(2)} s` +
        ` → ${result.mbps.toFixed(2)} Mbps`;
      dcStatus.textContent = 'Throughput test complete.';
    } catch (err) {
      dcStatus.textContent = `Throughput test failed: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      throughputBtn.disabled = false;
    }
  })();
});

/* ------------------------------------- Export ------------------------------------- */

const exportStatus = el('export-status');
const summaryPreview = el<HTMLPreElement>('summary-preview');

function currentReport() {
  return buildReport({
    userAgent: navigator.userAgent,
    gatherResults: state.gatherResults,
    nat: state.nat,
    loopbackSamples: state.loopbackSamples,
    latency: state.latency,
    throughput: state.throughput,
  });
}

el<HTMLButtonElement>('download-json').addEventListener('click', () => {
  const report = currentReport();
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `webrtc-diagnostics-${report.generatedAt.replace(/[:.]/g, '-')}.json`;
  a.click();
  URL.revokeObjectURL(url);
  exportStatus.textContent = 'JSON report downloaded.';
});

el<HTMLButtonElement>('copy-summary').addEventListener('click', () => {
  void (async () => {
    const summary = formatSummary(currentReport());
    summaryPreview.hidden = false;
    summaryPreview.textContent = summary;
    try {
      await navigator.clipboard.writeText(summary);
      exportStatus.textContent = 'Summary copied to clipboard.';
    } catch {
      exportStatus.textContent = 'Clipboard unavailable — copy the summary below manually.';
    }
  })();
});
