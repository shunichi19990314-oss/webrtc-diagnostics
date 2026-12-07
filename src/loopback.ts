/**
 * Loopback call: two RTCPeerConnections in the same page, connected to
 * each other. One sends a canvas-generated video stream plus a data
 * channel; the other receives. Because both ends live here, we can read
 * honest getStats() numbers (RTT, jitter, loss, fps, bitrate) for a real
 * encode -> packetize -> decode pipeline without any server.
 *
 * The receiving end also implements the tiny echo protocol used by the
 * data-channel tests in datachannel.ts:
 *   "ping:<seq>:<ts>"  -> replies "pong:<seq>:<ts>"
 *   "bulk:start"       -> resets the bulk byte counter
 *   <ArrayBuffer>      -> adds its length to the bulk byte counter
 *   "bulk:end"         -> replies "bulk:ack:<bytes counted>"
 */

export interface StatsSample {
  timestamp: number;
  rttMs: number | null;
  jitterMs: number | null;
  packetsLost: number | null;
  packetsReceived: number | null;
  fps: number | null;
  bitrateMbps: number | null;
}

const CANVAS_WIDTH = 480;
const CANVAS_HEIGHT = 270;

export class LoopbackCall {
  /** Sender-side data channel (the one tests write to). */
  dataChannel: RTCDataChannel | null = null;
  /** The generated canvas; attach it to the page to preview the source. */
  readonly sourceCanvas: HTMLCanvasElement;
  /** The stream arriving at the receiving peer. */
  remoteStream: MediaStream | null = null;

  private pcLocal: RTCPeerConnection | null = null;
  private pcRemote: RTCPeerConnection | null = null;
  private animHandle = 0;
  private prevBytesReceived = -1;
  private prevBytesTimestamp = 0;
  private running = false;

  constructor() {
    this.sourceCanvas = document.createElement('canvas');
    this.sourceCanvas.width = CANVAS_WIDTH;
    this.sourceCanvas.height = CANVAS_HEIGHT;
  }

  get isRunning(): boolean {
    return this.running;
  }

  async start(): Promise<void> {
    if (this.running) return;

    const pcLocal = new RTCPeerConnection();
    const pcRemote = new RTCPeerConnection();
    this.pcLocal = pcLocal;
    this.pcRemote = pcRemote;

    pcLocal.onicecandidate = (e) => {
      if (e.candidate) void pcRemote.addIceCandidate(e.candidate).catch(() => undefined);
    };
    pcRemote.onicecandidate = (e) => {
      if (e.candidate) void pcLocal.addIceCandidate(e.candidate).catch(() => undefined);
    };

    // Animated canvas -> video track. The content changes every frame so
    // the encoder does real work and framesPerSecond is meaningful.
    this.startCanvasAnimation();
    const stream = this.sourceCanvas.captureStream(30);
    for (const track of stream.getTracks()) {
      pcLocal.addTrack(track, stream);
    }

    pcRemote.ontrack = (e) => {
      this.remoteStream = e.streams[0] ?? new MediaStream([e.track]);
    };

    // Data channel + echo protocol on the receiving end.
    const dc = pcLocal.createDataChannel('diagnostics');
    this.dataChannel = dc;
    pcRemote.ondatachannel = (e) => {
      const rx = e.channel;
      let bulkBytes = 0;
      rx.onmessage = (msg) => {
        const data: unknown = msg.data;
        if (typeof data === 'string') {
          if (data.startsWith('ping:')) {
            rx.send(`pong:${data.slice('ping:'.length)}`);
          } else if (data === 'bulk:start') {
            bulkBytes = 0;
          } else if (data === 'bulk:end') {
            rx.send(`bulk:ack:${bulkBytes}`);
          }
        } else if (data instanceof ArrayBuffer) {
          bulkBytes += data.byteLength;
        } else if (ArrayBuffer.isView(data)) {
          bulkBytes += data.byteLength;
        }
      };
    };

    const offer = await pcLocal.createOffer();
    await pcLocal.setLocalDescription(offer);
    await pcRemote.setRemoteDescription(pcLocal.localDescription as RTCSessionDescriptionInit);
    const answer = await pcRemote.createAnswer();
    await pcRemote.setLocalDescription(answer);
    await pcLocal.setRemoteDescription(pcRemote.localDescription as RTCSessionDescriptionInit);

    this.prevBytesReceived = -1;
    this.prevBytesTimestamp = 0;
    this.running = true;
  }

  /** Take one getStats() sample from the receiving peer. */
  async sampleStats(): Promise<StatsSample> {
    const sample: StatsSample = {
      timestamp: Date.now(),
      rttMs: null,
      jitterMs: null,
      packetsLost: null,
      packetsReceived: null,
      fps: null,
      bitrateMbps: null,
    };
    if (!this.pcRemote) return sample;

    const stats = await this.pcRemote.getStats();
    let bytesReceived: number | null = null;
    let bytesTimestamp = 0;

    stats.forEach((report) => {
      const r = report as Record<string, unknown>;
      if (r.type === 'inbound-rtp' && (r.kind === 'video' || r.mediaType === 'video')) {
        if (typeof r.jitter === 'number') sample.jitterMs = r.jitter * 1000;
        if (typeof r.packetsLost === 'number') sample.packetsLost = r.packetsLost;
        if (typeof r.packetsReceived === 'number') sample.packetsReceived = r.packetsReceived;
        if (typeof r.framesPerSecond === 'number') sample.fps = r.framesPerSecond;
        if (typeof r.bytesReceived === 'number') {
          bytesReceived = r.bytesReceived;
          bytesTimestamp = typeof r.timestamp === 'number' ? r.timestamp : performance.now();
        }
      }
      if (
        r.type === 'candidate-pair' &&
        (r.state === 'succeeded' || r.nominated === true) &&
        typeof r.currentRoundTripTime === 'number'
      ) {
        sample.rttMs = r.currentRoundTripTime * 1000;
      }
    });

    if (bytesReceived !== null) {
      if (this.prevBytesReceived >= 0 && bytesTimestamp > this.prevBytesTimestamp) {
        const deltaBytes = bytesReceived - this.prevBytesReceived;
        const deltaSeconds = (bytesTimestamp - this.prevBytesTimestamp) / 1000;
        if (deltaSeconds > 0 && deltaBytes >= 0) {
          sample.bitrateMbps = (deltaBytes * 8) / deltaSeconds / 1_000_000;
        }
      }
      this.prevBytesReceived = bytesReceived;
      this.prevBytesTimestamp = bytesTimestamp;
    }
    return sample;
  }

  stop(): void {
    cancelAnimationFrame(this.animHandle);
    this.dataChannel?.close();
    this.pcLocal?.close();
    this.pcRemote?.close();
    this.dataChannel = null;
    this.pcLocal = null;
    this.pcRemote = null;
    this.remoteStream = null;
    this.running = false;
  }

  private startCanvasAnimation(): void {
    const ctx = this.sourceCanvas.getContext('2d');
    if (!ctx) return;
    const draw = (t: number) => {
      const hue = Math.floor(t / 20) % 360;
      const grad = ctx.createLinearGradient(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
      grad.addColorStop(0, `hsl(${hue}, 70%, 35%)`);
      grad.addColorStop(1, `hsl(${(hue + 80) % 360}, 70%, 20%)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

      const x = ((t / 8) % (CANVAS_WIDTH + 80)) - 40;
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.arc(x, CANVAS_HEIGHT / 2 + Math.sin(t / 300) * 60, 26, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 28px system-ui, sans-serif';
      ctx.fillText('WebRTC Diagnostics', 20, 44);
      ctx.font = '20px ui-monospace, monospace';
      ctx.fillText(new Date().toISOString().slice(11, 23), 20, CANVAS_HEIGHT - 20);

      this.animHandle = requestAnimationFrame(draw);
    };
    this.animHandle = requestAnimationFrame(draw);
  }
}
