/**
 * NAT mapping-behavior inference.
 *
 * The idea (a simplified, browser-friendly relative of RFC 5780): ask two
 * different STUN servers for a server-reflexive (srflx) candidate. Each
 * answer reveals the public IP:port the NAT assigned for traffic to that
 * destination. Comparing the answers tells us how the NAT hands out
 * mappings:
 *
 * - Same IP and port for both destinations
 *     -> endpoint-independent mapping ("cone"-style). The easiest NAT for
 *        peer-to-peer: the endpoint you learn via STUN is the endpoint
 *        peers can reach you on.
 * - Same IP, different port per destination
 *     -> address-dependent mapping. The NAT reuses the public IP but picks
 *        a new port per destination address.
 * - Different IP (and port) per destination
 *     -> address-and-port-dependent mapping (often called "symmetric").
 *        The hardest case for direct peer-to-peer; a TURN relay is usually
 *        required.
 * - No srflx candidate at all
 *     -> either a symmetric NAT that filtered the response, or UDP is
 *        blocked entirely on this network.
 *
 * This is an inference heuristic, not a full RFC 5780 probe: a browser
 * cannot send the special binding requests RFC 5780 requires, so treat the
 * result as a strong hint rather than ground truth.
 */

export type NatMappingBehavior =
  | 'endpoint-independent'
  | 'address-dependent'
  | 'address-and-port-dependent'
  | 'symmetric-or-udp-blocked'
  | 'unknown';

/** One srflx endpoint learned from one STUN server. */
export interface SrflxObservation {
  /** Identifier of the STUN server the candidate came from (its URL). */
  server: string;
  /** Public IP of the srflx candidate. */
  ip: string;
  /** Public port of the srflx candidate. */
  port: number;
}

export interface NatClassification {
  behavior: NatMappingBehavior;
  /** Short human-readable label, e.g. "Endpoint-independent mapping". */
  label: string;
  /** Longer explanation of what the result means in practice. */
  explanation: string;
  /** The deduplicated observations the decision was based on. */
  observations: SrflxObservation[];
}

const LABELS: Record<NatMappingBehavior, string> = {
  'endpoint-independent': 'Endpoint-independent mapping',
  'address-dependent': 'Address-dependent mapping',
  'address-and-port-dependent': 'Address-and-port-dependent mapping (symmetric-style)',
  'symmetric-or-udp-blocked': 'No reflexive candidate (symmetric NAT or UDP blocked)',
  unknown: 'Unknown — not enough data',
};

const EXPLANATIONS: Record<NatMappingBehavior, string> = {
  'endpoint-independent':
    'Both STUN servers saw the same public IP:port. Your NAT assigns one ' +
    'mapping for all destinations, so the address discovered via STUN is ' +
    'the address peers can use to reach you. Direct peer-to-peer ' +
    'connections should work well.',
  'address-dependent':
    'Both STUN servers saw the same public IP but different ports. Your ' +
    'NAT creates a fresh mapping port per destination address. ' +
    'Peer-to-peer connections usually still work, but port prediction is ' +
    'not possible.',
  'address-and-port-dependent':
    'The two STUN servers saw different public endpoints (different IP ' +
    'and/or port). Your NAT creates a new mapping for every destination ' +
    'IP:port pair — the classic "symmetric NAT" behavior. Direct ' +
    'peer-to-peer connections will often fail; a TURN relay is usually ' +
    'needed.',
  'symmetric-or-udp-blocked':
    'No server-reflexive candidate was gathered from any STUN server. ' +
    'Either the NAT filtered the responses (symmetric NAT with address ' +
    'filtering) or UDP traffic to the STUN servers is blocked on this ' +
    'network (common on restrictive corporate or hotel Wi-Fi).',
  unknown:
    'Only one STUN server produced a reflexive candidate, so there is ' +
    'nothing to compare against. Add a second reachable STUN server and ' +
    'run the test again.',
};

/**
 * Classify NAT mapping behavior from srflx observations.
 *
 * If several observations come from the same server, only the first is
 * kept — the comparison is between destinations, so duplicates from one
 * destination carry no extra signal.
 */
export function classifyNatMapping(observations: SrflxObservation[]): NatClassification {
  const byServer = new Map<string, SrflxObservation>();
  for (const obs of observations) {
    if (!byServer.has(obs.server)) {
      byServer.set(obs.server, obs);
    }
  }
  const unique = [...byServer.values()];

  const make = (behavior: NatMappingBehavior): NatClassification => ({
    behavior,
    label: LABELS[behavior],
    explanation: EXPLANATIONS[behavior],
    observations: unique,
  });

  if (unique.length === 0) {
    return make('symmetric-or-udp-blocked');
  }
  if (unique.length < 2) {
    return make('unknown');
  }

  const endpoints = new Set(unique.map((o) => `${o.ip}:${o.port}`));
  if (endpoints.size === 1) {
    return make('endpoint-independent');
  }

  const ips = new Set(unique.map((o) => o.ip));
  if (ips.size === 1) {
    return make('address-dependent');
  }

  return make('address-and-port-dependent');
}
