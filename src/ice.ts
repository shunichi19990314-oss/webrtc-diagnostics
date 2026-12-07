/**
 * ICE candidate gathering against a single STUN server.
 *
 * A throwaway RTCPeerConnection with a data channel is enough to trigger
 * ICE gathering in the browser; no media and no real call are involved.
 * Running the gather once per STUN server (rather than all at once) lets
 * us attribute every srflx candidate to the server that produced it,
 * which is what the NAT classifier needs.
 */

export type IceCandidateType = 'host' | 'srflx' | 'prflx' | 'relay' | 'unknown';

export interface ParsedCandidate {
  /** The raw candidate string, without the leading "candidate:". */
  raw: string;
  foundation: string;
  component: number;
  protocol: string;
  priority: number;
  ip: string;
  port: number;
  type: IceCandidateType;
  relatedAddress?: string;
  relatedPort?: number;
  /** The STUN server URL this candidate was gathered with. */
  server: string;
}

const CANDIDATE_TYPES: readonly string[] = ['host', 'srflx', 'prflx', 'relay'];

/** Parse one ICE candidate string. Returns null for malformed input. */
export function parseCandidate(raw: string, server = ''): ParsedCandidate | null {
  const body = raw.startsWith('candidate:') ? raw.slice('candidate:'.length) : raw;
  const parts = body.trim().split(/\s+/);
  // candidate:<foundation> <component> <protocol> <priority> <ip> <port> typ <type> [extensions]
  if (parts.length < 8) return null;

  const [foundation, componentStr, protocol, priorityStr, ip, portStr, typMarker, typeStr] = parts;
  if (typMarker !== 'typ') return null;

  const component = Number(componentStr);
  const priority = Number(priorityStr);
  const port = Number(portStr);
  if (!Number.isFinite(component) || !Number.isFinite(priority) || !Number.isFinite(port)) {
    return null;
  }

  const type: IceCandidateType = CANDIDATE_TYPES.includes(typeStr)
    ? (typeStr as IceCandidateType)
    : 'unknown';

  const candidate: ParsedCandidate = {
    raw: body,
    foundation,
    component,
    protocol: protocol.toLowerCase(),
    priority,
    ip,
    port,
    type,
    server,
  };

  for (let i = 8; i + 1 < parts.length; i += 2) {
    if (parts[i] === 'raddr') candidate.relatedAddress = parts[i + 1];
    if (parts[i] === 'rport') {
      const rp = Number(parts[i + 1]);
      if (Number.isFinite(rp)) candidate.relatedPort = rp;
    }
  }
  return candidate;
}

export interface GatherResult {
  server: string;
  candidates: ParsedCandidate[];
  elapsedMs: number;
  error?: string;
}

/**
 * Gather ICE candidates using exactly one STUN server.
 * Resolves when gathering completes or after `timeoutMs`, whichever first.
 */
export function gatherIceCandidates(serverUrl: string, timeoutMs = 6000): Promise<GatherResult> {
  const started = performance.now();
  return new Promise((resolve) => {
    const candidates: ParsedCandidate[] = [];
    let pc: RTCPeerConnection;
    try {
      pc = new RTCPeerConnection({ iceServers: [{ urls: serverUrl }] });
    } catch (err) {
      resolve({
        server: serverUrl,
        candidates,
        elapsedMs: performance.now() - started,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    let settled = false;
    const finish = (error?: string) => {
      if (settled) return;
      settled = true;
      try {
        pc.close();
      } catch {
        /* already closed */
      }
      resolve({
        server: serverUrl,
        candidates,
        elapsedMs: performance.now() - started,
        ...(error ? { error } : {}),
      });
    };

    const timer = setTimeout(() => finish(), timeoutMs);

    pc.onicecandidate = (event) => {
      if (event.candidate && event.candidate.candidate) {
        const parsed = parseCandidate(event.candidate.candidate, serverUrl);
        if (parsed) candidates.push(parsed);
      }
    };
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer);
        finish();
      }
    };

    // A data channel is enough to make the browser gather candidates.
    pc.createDataChannel('ice-probe');
    pc.createOffer()
      .then((offer) => pc.setLocalDescription(offer))
      .catch((err: unknown) => {
        clearTimeout(timer);
        finish(err instanceof Error ? err.message : String(err));
      });
  });
}

/** Count candidates by type, e.g. `{ host: 2, srflx: 1, relay: 0, prflx: 0 }`. */
export function countByType(candidates: ParsedCandidate[]): Record<IceCandidateType, number> {
  const counts: Record<IceCandidateType, number> = {
    host: 0,
    srflx: 0,
    prflx: 0,
    relay: 0,
    unknown: 0,
  };
  for (const c of candidates) counts[c.type] += 1;
  return counts;
}
