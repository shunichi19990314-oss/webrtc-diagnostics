/**
 * Diagnostic report assembly and plain-text summary formatting.
 *
 * Both functions are pure so they can be unit-tested without a browser.
 */

import { countByType, type GatherResult, type IceCandidateType } from './ice';
import type { NatClassification } from './nat';
import type { StatsSample } from './loopback';
import type { LatencyResult, ThroughputResult } from './datachannel';

export interface IceSection {
  server: string;
  elapsedMs: number;
  error?: string;
  counts: Record<IceCandidateType, number>;
  srflxEndpoints: string[];
}

export interface LoopbackSection {
  sampleCount: number;
  latest: StatsSample | null;
}

export interface DataChannelSection {
  latency: LatencyResult | null;
  throughput: ThroughputResult | null;
}

export interface DiagnosticReport {
  tool: string;
  version: number;
  generatedAt: string;
  userAgent: string;
  ice: IceSection[];
  nat: Pick<NatClassification, 'behavior' | 'label' | 'explanation'> | null;
  loopback: LoopbackSection | null;
  dataChannel: DataChannelSection | null;
}

export interface ReportInput {
  userAgent: string;
  gatherResults: GatherResult[];
  nat: NatClassification | null;
  loopbackSamples: StatsSample[] | null;
  latency: LatencyResult | null;
  throughput: ThroughputResult | null;
}

export function buildReport(input: ReportInput, now: Date = new Date()): DiagnosticReport {
  const ice: IceSection[] = input.gatherResults.map((r) => ({
    server: r.server,
    elapsedMs: Math.round(r.elapsedMs),
    ...(r.error ? { error: r.error } : {}),
    counts: countByType(r.candidates),
    srflxEndpoints: r.candidates
      .filter((c) => c.type === 'srflx')
      .map((c) => `${c.ip}:${c.port}`),
  }));

  return {
    tool: 'webrtc-diagnostics',
    version: 1,
    generatedAt: now.toISOString(),
    userAgent: input.userAgent,
    ice,
    nat: input.nat
      ? {
          behavior: input.nat.behavior,
          label: input.nat.label,
          explanation: input.nat.explanation,
        }
      : null,
    loopback:
      input.loopbackSamples === null
        ? null
        : {
            sampleCount: input.loopbackSamples.length,
            latest:
              input.loopbackSamples.length > 0
                ? input.loopbackSamples[input.loopbackSamples.length - 1]
                : null,
          },
    dataChannel:
      input.latency === null && input.throughput === null
        ? null
        : { latency: input.latency, throughput: input.throughput },
  };
}

function fmt(value: number | null, digits: number, unit: string): string {
  return value === null || !Number.isFinite(value) ? 'n/a' : `${value.toFixed(digits)} ${unit}`;
}

/** Render a report as a human-readable plain-text summary. */
export function formatSummary(report: DiagnosticReport): string {
  const lines: string[] = [];
  lines.push('WebRTC Diagnostics Report');
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push(`Browser: ${report.userAgent}`);
  lines.push('');

  lines.push('== ICE gathering ==');
  if (report.ice.length === 0) {
    lines.push('Not run.');
  } else {
    for (const section of report.ice) {
      lines.push(`Server: ${section.server} (${section.elapsedMs} ms)`);
      if (section.error) {
        lines.push(`  Error: ${section.error}`);
      }
      lines.push(
        `  Candidates: host=${section.counts.host} srflx=${section.counts.srflx} ` +
          `prflx=${section.counts.prflx} relay=${section.counts.relay}`,
      );
      for (const endpoint of section.srflxEndpoints) {
        lines.push(`  srflx endpoint: ${endpoint}`);
      }
    }
  }
  lines.push('');

  lines.push('== NAT mapping behavior ==');
  if (report.nat === null) {
    lines.push('Not run.');
  } else {
    lines.push(report.nat.label);
    lines.push(report.nat.explanation);
  }
  lines.push('');

  lines.push('== Loopback call (latest stats sample) ==');
  if (report.loopback === null || report.loopback.latest === null) {
    lines.push('Not run.');
  } else {
    const s = report.loopback.latest;
    lines.push(`Samples collected: ${report.loopback.sampleCount}`);
    lines.push(`RTT: ${fmt(s.rttMs, 1, 'ms')}`);
    lines.push(`Jitter: ${fmt(s.jitterMs, 1, 'ms')}`);
    lines.push(
      `Packets lost: ${s.packetsLost === null ? 'n/a' : `${s.packetsLost} of ${s.packetsReceived ?? 'n/a'} received`}`,
    );
    lines.push(`Video frame rate: ${fmt(s.fps, 1, 'fps')}`);
    lines.push(`Video bitrate: ${fmt(s.bitrateMbps, 2, 'Mbps')}`);
  }
  lines.push('');

  lines.push('== Data channel ==');
  if (report.dataChannel === null) {
    lines.push('Not run.');
  } else {
    const { latency, throughput } = report.dataChannel;
    if (latency) {
      lines.push(
        `Latency: avg ${latency.avgMs.toFixed(2)} ms, min ${latency.minMs.toFixed(2)} ms, ` +
          `max ${latency.maxMs.toFixed(2)} ms (${latency.received}/${latency.sent} replies)`,
      );
    }
    if (throughput) {
      lines.push(
        `Throughput: ${throughput.mbps.toFixed(2)} Mbps ` +
          `(${(throughput.bytesReceived / 1_000_000).toFixed(2)} MB received in ` +
          `${(throughput.durationMs / 1000).toFixed(2)} s)`,
      );
    }
  }

  return lines.join('\n');
}
