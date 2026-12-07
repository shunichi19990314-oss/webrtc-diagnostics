/**
 * Data-channel latency and throughput tests.
 *
 * Both run over the loopback data channel from loopback.ts, whose remote
 * end implements the echo protocol:
 *   "ping:<seq>:<ts>" -> "pong:<seq>:<ts>"
 *   "bulk:start" / ArrayBuffer chunks / "bulk:end" -> "bulk:ack:<bytes>"
 */

export interface LatencyResult {
  sent: number;
  received: number;
  minMs: number;
  avgMs: number;
  maxMs: number;
  samplesMs: number[];
}

export interface ThroughputResult {
  bytesSent: number;
  bytesReceived: number;
  durationMs: number;
  mbps: number;
}

function requireOpen(dc: RTCDataChannel): void {
  if (dc.readyState !== 'open') {
    throw new Error(`Data channel is not open (state: ${dc.readyState}). Start the loopback call first.`);
  }
}

/** Send `count` pings one at a time and measure each round trip. */
export function measureLatency(
  dc: RTCDataChannel,
  count = 20,
  perPingTimeoutMs = 3000,
): Promise<LatencyResult> {
  requireOpen(dc);
  const samples: number[] = [];

  return new Promise((resolve, reject) => {
    let seq = 0;
    let timer = 0;

    const cleanup = () => {
      dc.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
    };
    const fail = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onMessage = (event: MessageEvent) => {
      if (typeof event.data !== 'string' || !event.data.startsWith('pong:')) return;
      const parts = event.data.split(':');
      const gotSeq = Number(parts[1]);
      const sentAt = Number(parts[2]);
      if (gotSeq !== seq - 1 || !Number.isFinite(sentAt)) return;
      window.clearTimeout(timer);
      samples.push(performance.now() - sentAt);
      sendNext();
    };
    const sendNext = () => {
      if (seq >= count) {
        cleanup();
        const sorted = [...samples].sort((a, b) => a - b);
        resolve({
          sent: count,
          received: samples.length,
          minMs: sorted.length ? sorted[0] : 0,
          avgMs: samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0,
          maxMs: sorted.length ? sorted[sorted.length - 1] : 0,
          samplesMs: samples,
        });
        return;
      }
      const mySeq = seq;
      seq += 1;
      timer = window.setTimeout(
        () => fail(new Error(`Ping ${mySeq} timed out after ${perPingTimeoutMs} ms`)),
        perPingTimeoutMs,
      );
      dc.send(`ping:${mySeq}:${performance.now()}`);
    };

    dc.addEventListener('message', onMessage);
    sendNext();
  });
}

/**
 * Push `totalBytes` through the channel as fast as flow control allows
 * and report the acknowledged throughput. The remote end counts what it
 * actually received, so the number reflects delivered bytes, not just
 * how fast the local send buffer drained.
 */
export async function measureThroughput(
  dc: RTCDataChannel,
  totalBytes = 4 * 1024 * 1024,
  chunkSize = 16 * 1024,
): Promise<ThroughputResult> {
  requireOpen(dc);
  dc.bufferedAmountLowThreshold = 256 * 1024;
  const HIGH_WATER = 1024 * 1024;

  const ackPromise = new Promise<number>((resolve, reject) => {
    const onMessage = (event: MessageEvent) => {
      if (typeof event.data === 'string' && event.data.startsWith('bulk:ack:')) {
        dc.removeEventListener('message', onMessage);
        const n = Number(event.data.slice('bulk:ack:'.length));
        if (Number.isFinite(n)) resolve(n);
        else reject(new Error('Malformed bulk acknowledgement'));
      }
    };
    dc.addEventListener('message', onMessage);
  });

  const waitForDrain = (): Promise<void> => {
    if (dc.bufferedAmount <= HIGH_WATER) return Promise.resolve();
    return new Promise((resolve) => {
      const onLow = () => {
        dc.removeEventListener('bufferedamountlow', onLow);
        resolve();
      };
      dc.addEventListener('bufferedamountlow', onLow);
    });
  };

  const chunk = new ArrayBuffer(chunkSize);
  const started = performance.now();
  dc.send('bulk:start');
  let sent = 0;
  while (sent < totalBytes) {
    const n = Math.min(chunkSize, totalBytes - sent);
    dc.send(n === chunkSize ? chunk : chunk.slice(0, n));
    sent += n;
    if (dc.bufferedAmount > HIGH_WATER) {
      await waitForDrain();
    }
  }
  dc.send('bulk:end');

  const received = await ackPromise;
  const durationMs = performance.now() - started;
  return {
    bytesSent: sent,
    bytesReceived: received,
    durationMs,
    mbps: durationMs > 0 ? (received * 8) / (durationMs / 1000) / 1_000_000 : 0,
  };
}
