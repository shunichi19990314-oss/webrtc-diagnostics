import { describe, expect, it } from 'vitest';
import { countByType, parseCandidate } from './ice';

describe('parseCandidate', () => {
  it('parses a host candidate', () => {
    const c = parseCandidate(
      'candidate:842163049 1 udp 1677729535 192.168.1.10 51234 typ host generation 0',
      'stun:x',
    );
    expect(c).not.toBeNull();
    expect(c?.type).toBe('host');
    expect(c?.ip).toBe('192.168.1.10');
    expect(c?.port).toBe(51234);
    expect(c?.protocol).toBe('udp');
    expect(c?.server).toBe('stun:x');
  });

  it('parses an srflx candidate with related address', () => {
    const c = parseCandidate(
      'candidate:1 1 udp 1686052607 203.0.113.5 62000 typ srflx raddr 192.168.1.10 rport 51234 generation 0',
    );
    expect(c?.type).toBe('srflx');
    expect(c?.relatedAddress).toBe('192.168.1.10');
    expect(c?.relatedPort).toBe(51234);
  });

  it('works without the "candidate:" prefix', () => {
    const c = parseCandidate('2 1 udp 1234 10.0.0.1 9 typ relay');
    expect(c?.type).toBe('relay');
  });

  it('returns null for malformed input', () => {
    expect(parseCandidate('nonsense')).toBeNull();
    expect(parseCandidate('candidate:1 1 udp x y z typ host')).toBeNull();
  });
});

describe('countByType', () => {
  it('counts candidates per type', () => {
    const counts = countByType([
      { type: 'host' } as never,
      { type: 'host' } as never,
      { type: 'srflx' } as never,
    ]);
    expect(counts.host).toBe(2);
    expect(counts.srflx).toBe(1);
    expect(counts.relay).toBe(0);
  });
});
