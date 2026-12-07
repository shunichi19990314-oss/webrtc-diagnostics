import { describe, expect, it } from 'vitest';
import { buildReport, formatSummary } from './report';
import { classifyNatMapping } from './nat';
import type { GatherResult } from './ice';

const gather = (server: string, candidates: GatherResult['candidates']): GatherResult => ({
  server,
  candidates,
  elapsedMs: 123.4,
});

const cand = (type: 'host' | 'srflx', ip: string, port: number) => ({
  raw: '',
  foundation: '1',
  component: 1,
  protocol: 'udp',
  priority: 100,
  ip,
  port,
  type,
  server: '',
});

describe('buildReport + formatSummary', () => {
  it('summarizes an empty run as "Not run" everywhere', () => {
    const report = buildReport({
      userAgent: 'TestBrowser/1.0',
      gatherResults: [],
      nat: null,
      loopbackSamples: null,
      latency: null,
      throughput: null,
    });
    const summary = formatSummary(report);
    expect(summary).toContain('WebRTC Diagnostics Report');
    expect(summary).toContain('Browser: TestBrowser/1.0');
    expect(summary.match(/Not run\./g)?.length).toBe(4);
    expect(report.nat).toBeNull();
    expect(report.dataChannel).toBeNull();
  });

  it('includes ICE counts, srflx endpoints and the NAT verdict', () => {
    const results = [
      gather('stun:one', [cand('host', '192.168.0.2', 50000), cand('srflx', '203.0.113.5', 5000)]),
      gather('stun:two', [cand('srflx', '203.0.113.5', 5000)]),
    ];
    const nat = classifyNatMapping([
      { server: 'stun:one', ip: '203.0.113.5', port: 5000 },
      { server: 'stun:two', ip: '203.0.113.5', port: 5000 },
    ]);
    const report = buildReport({
      userAgent: 'TestBrowser/1.0',
      gatherResults: results,
      nat,
      loopbackSamples: null,
      latency: null,
      throughput: null,
    });
    expect(report.ice[0].counts.host).toBe(1);
    expect(report.ice[0].counts.srflx).toBe(1);
    expect(report.ice[0].srflxEndpoints).toEqual(['203.0.113.5:5000']);
    expect(report.nat?.behavior).toBe('endpoint-independent');

    const summary = formatSummary(report);
    expect(summary).toContain('Server: stun:one (123 ms)');
    expect(summary).toContain('host=1 srflx=1');
    expect(summary).toContain('srflx endpoint: 203.0.113.5:5000');
    expect(summary).toContain('Endpoint-independent mapping');
  });

  it('formats loopback and data-channel numbers', () => {
    const report = buildReport({
      userAgent: 'TestBrowser/1.0',
      gatherResults: [],
      nat: null,
      loopbackSamples: [
        {
          timestamp: 1,
          rttMs: 0.42,
          jitterMs: 0.1,
          packetsLost: 0,
          packetsReceived: 300,
          fps: 29.9,
          bitrateMbps: 1.234,
        },
      ],
      latency: { sent: 20, received: 20, minMs: 0.1, avgMs: 0.25, maxMs: 0.6, samplesMs: [] },
      throughput: { bytesSent: 4_194_304, bytesReceived: 4_194_304, durationMs: 250, mbps: 134.22 },
    });
    const summary = formatSummary(report);
    expect(summary).toContain('RTT: 0.4 ms');
    expect(summary).toContain('Packets lost: 0 of 300 received');
    expect(summary).toContain('Video bitrate: 1.23 Mbps');
    expect(summary).toContain('Latency: avg 0.25 ms');
    expect(summary).toContain('Throughput: 134.22 Mbps');
    expect(report.loopback?.sampleCount).toBe(1);
    expect(report.dataChannel?.latency?.received).toBe(20);
  });

  it('records gather errors in the ICE section', () => {
    const report = buildReport({
      userAgent: 'TestBrowser/1.0',
      gatherResults: [{ server: 'stun:bad', candidates: [], elapsedMs: 5, error: 'boom' }],
      nat: null,
      loopbackSamples: null,
      latency: null,
      throughput: null,
    });
    expect(report.ice[0].error).toBe('boom');
    expect(formatSummary(report)).toContain('Error: boom');
  });
});
