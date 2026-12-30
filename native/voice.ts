export function encode(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 16384)
    s += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(s);
}
export function decode(data: string) {
  return Uint8Array.from(atob(data), (x) => x.charCodeAt(0));
}

// Single-channel 16 kHz PCM, little endian. Never start capture for an incoming ring.
export class Voice {
  private context?: AudioContext;
  private stream?: MediaStream;
  private node?: ScriptProcessorNode;
  private ring?: number;
  private scheduled = 0;
  private epoch = 0;
  active = false;
  private audio() {
    if (!this.context || this.context.state === "closed")
      this.context = new AudioContext();
    return this.context;
  }
  async prepare() {
    await this.audio().resume();
  }
  ringStart() {
    this.ringStop();
    const chime = () => {
      try {
        const ctx = this.audio(),
          osc = ctx.createOscillator(),
          g = ctx.createGain(),
          t = ctx.currentTime;
        osc.frequency.value = 585;
        g.gain.value = 0.07;
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
        osc.connect(g).connect(ctx.destination);
        osc.start();
        osc.stop(t + 0.72);
      } catch {}
    };
    chime();
    this.ring = window.setInterval(chime, 2200);
  }
  ringStop() {
    window.clearInterval(this.ring);
    this.ring = undefined;
  }
  async capture(write: (data: string) => void) {
    const epoch = ++this.epoch;
    await this.prepare();
    if (epoch !== this.epoch) return false;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (epoch !== this.epoch) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }
    this.stream = stream;
    const ctx = this.audio(),
      source = ctx.createMediaStreamSource(stream);
    const node = (this.node = ctx.createScriptProcessor(2048, 1, 1));
    let phase = 0,
      sum = 0,
      n = 0;
    node.onaudioprocess = (e) => {
      if (!this.active || epoch !== this.epoch) return;
      const data = e.inputBuffer.getChannelData(0);
      const bytes = new Uint8Array(
          2 * (Math.ceil((data.length * 16000) / ctx.sampleRate) + 1),
        ),
        view = new DataView(bytes.buffer);
      let at = 0;
      for (const x of data) {
        sum += x;
        n++;
        phase += 16000;
        if (phase >= ctx.sampleRate) {
          phase -= ctx.sampleRate;
          view.setInt16(
            at,
            Math.round(32767 * Math.max(-1, Math.min(1, sum / n))),
            true,
          );
          at += 2;
          sum = 0;
          n = 0;
        }
      }
      if (at) write(encode(bytes.subarray(0, at)));
    };
    source.connect(node);
    node.connect(ctx.destination);
    return true;
  }
  mute(on: boolean) {
    this.stream?.getAudioTracks().forEach((track) => (track.enabled = !on));
  }
  play(b64: string) {
    const c = this.context;
    if (!c || !this.active || !b64) return;
    const data = decode(b64),
      raw = new DataView(data.buffer),
      b = c.createBuffer(1, data.length / 2, 16000),
      out = b.getChannelData(0);
    for (let i = 0; i < out.length; i++)
      out[i] = raw.getInt16(i * 2, true) / 32768;
    if (this.scheduled > c.currentTime + 0.45) return;
    const src = c.createBufferSource();
    src.buffer = b;
    src.connect(c.destination);
    this.scheduled = Math.max(c.currentTime + 0.025, this.scheduled);
    src.start(this.scheduled);
    this.scheduled += b.duration;
  }
  stop() {
    this.active = false;
    this.epoch++;
    this.scheduled = 0;
    this.ringStop();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = undefined;
    if (this.node) {
      this.node.onaudioprocess = null;
      this.node.disconnect();
      this.node = undefined;
    }
    if (this.context) {
      void this.context.close().catch(() => {});
      this.context = undefined;
    }
  }
}
