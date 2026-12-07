import { describe, expect, it } from 'vitest';
import { classifyNatMapping, type SrflxObservation } from './nat';

const obs = (server: string, ip: string, port: number): SrflxObservation => ({ server, ip, port });

describe('classifyNatMapping', () => {
  it('returns symmetric-or-udp-blocked when there are no srflx observations', () => {
    const result = classifyNatMapping([]);
    expect(result.behavior).toBe('symmetric-or-udp-blocked');
    expect(result.observations).toHaveLength(0);
  });

  it('returns unknown when only one server produced a candidate', () => {
    const result = classifyNatMapping([obs('stun:a', '203.0.113.5', 5000)]);
    expect(result.behavior).toBe('unknown');
  });

  it('detects endpoint-independent mapping when both servers see the same endpoint', () => {
    const result = classifyNatMapping([
      obs('stun:a', '203.0.113.5', 5000),
      obs('stun:b', '203.0.113.5', 5000),
    ]);
    expect(result.behavior).toBe('endpoint-independent');
    expect(result.label).toContain('Endpoint-independent');
  });

  it('detects address-dependent mapping when the IP matches but ports differ', () => {
    const result = classifyNatMapping([
      obs('stun:a', '203.0.113.5', 5000),
      obs('stun:b', '203.0.113.5', 6123),
    ]);
    expect(result.behavior).toBe('address-dependent');
  });

  it('detects address-and-port-dependent mapping when IPs differ', () => {
    const result = classifyNatMapping([
      obs('stun:a', '203.0.113.5', 5000),
      obs('stun:b', '198.51.100.9', 5000),
    ]);
    expect(result.behavior).toBe('address-and-port-dependent');
  });

  it('ignores duplicate observations from the same server', () => {
    const result = classifyNatMapping([
      obs('stun:a', '203.0.113.5', 5000),
      obs('stun:a', '203.0.113.5', 9999),
    ]);
    // After dedupe only one server remains -> not enough data.
    expect(result.behavior).toBe('unknown');
    expect(result.observations).toHaveLength(1);
  });

  it('uses the first observation per server when duplicates disagree', () => {
    const result = classifyNatMapping([
      obs('stun:a', '203.0.113.5', 5000),
      obs('stun:a', '203.0.113.5', 9999),
      obs('stun:b', '203.0.113.5', 5000),
    ]);
    expect(result.behavior).toBe('endpoint-independent');
    expect(result.observations).toHaveLength(2);
  });
});
