/**
 * World sound effects, synthesized live with WebAudio. No recordings or audio files.
 * Footsteps on sand, grass and roads; the scooter motor; sea and wind ambience.
 * Loaded by worldSoundLoader.ts after the first play. Everything goes through the 音效 bus.
 */
import { audio } from './engine';
import { coastSdf } from '../../world/coast';
import { sample } from '../../world/height';
import { onWalkablePad } from '../../world/collision';
import type { WorldSoundProbe, WorldSoundReader } from './worldSoundLoader';

type Surface = 'sand' | 'grass' | 'road';

type EngineVoice = {
  a: OscillatorNode;
  b: OscillatorNode;
  pulse: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  tyre: AudioBufferSourceNode;
  tyreGain: GainNode;
  nodes: AudioNode[];
};

const clamp = (v: number): number => Math.max(0, Math.min(1, v));
const STRIDE = 1.8; // game units between footsteps (6.2 u/s walk → about 3.4 steps a second)

export function surfaceAt(x: number, z: number): Surface {
  const s = sample(x, z);
  if (s.road > 0.35 || onWalkablePad(x, z, 0)) return 'road';
  if (s.sand > 0.4) return 'sand';
  return 'grass';
}

function run(read: WorldSoundReader, c: AudioContext): void {
  let seed = 0x2f6e2b1;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const noiseValue = (): number => rnd() * 2 - 1;

  // One mono noise buffer; the extra tail is crossfaded into the start so the loop has no click.
  const rate = 22050;
  const length = rate * 2;
  const noise = c.createBuffer(1, length, rate);
  {
    const fade = Math.floor(rate * 0.08);
    const raw = new Float32Array(length + fade);
    let pink = 0;
    let low = 0;
    for (let i = 0; i < raw.length; i++) {
      const w = noiseValue();
      pink = 0.92 * pink + 0.08 * w;
      low = 0.995 * low + 0.005 * w;
      raw[i] = w * 0.18 + pink * 0.65 + low * 3.2;
    }
    const d = noise.getChannelData(0);
    let sq = 0;
    for (let i = 0; i < length; i++) {
      if (i < fade) {
        const t = i / fade;
        d[i] = raw[i] * Math.sqrt(t) + raw[length + i] * Math.sqrt(1 - t);
      } else d[i] = raw[i];
      sq += d[i] * d[i];
    }
    const k = 0.3 / Math.sqrt(sq / length || 1);
    for (let i = 0; i < length; i++) d[i] = Math.max(-1, Math.min(1, d[i] * k));
  }

  const out = c.createGain();
  out.gain.value = 0;
  out.connect(audio.sfxBus!);

  const steps: Record<Surface, AudioBuffer[]> = { sand: [], grass: [], road: [] };
  for (const surface of ['sand', 'grass', 'road'] as const) {
    for (let v = 0; v < 2; v++) {
      const dur = surface === 'sand' ? 0.2 : surface === 'grass' ? 0.17 : 0.11;
      const b = c.createBuffer(1, Math.ceil(rate * dur), rate);
      const d = b.getChannelData(0);
      let lo = 0;
      let band = 0;
      let peak = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        const u = t / dur;
        const w = noiseValue();
        let x: number;
        if (surface === 'sand') {
          lo += 0.16 * (w - lo);
          band += 0.025 * (w - band);
          const grain = rnd() < 0.045 ? noiseValue() * 1.8 : 0;
          x = (lo * 1.2 + band * 1.5 + grain * 0.22) * Math.min(1, t / 0.018) * Math.pow(1 - u, 1.8);
        } else if (surface === 'grass') {
          lo += 0.38 * (w - lo);
          band += 0.06 * (w - band);
          const rustle = 0.55 + 0.45 * Math.sin(t * (150 + v * 19) + v) ** 2;
          x = (lo - band) * rustle * Math.min(1, t / 0.012) * Math.pow(1 - u, 1.6);
        } else {
          lo += 0.3 * (w - lo);
          const heel = Math.sin(2 * Math.PI * (125 + v * 12) * t) * Math.exp(-t / 0.022);
          const toe = t > 0.035 ? lo * Math.exp(-(t - 0.035) / 0.018) : 0;
          x = (heel * 0.7 + lo * 0.8 * Math.exp(-t / 0.025) + toe * 0.5) * Math.min(1, t / 0.003) * (1 - u);
        }
        d[i] = x;
        peak = Math.max(peak, Math.abs(x));
      }
      for (let i = 0; i < d.length; i++) d[i] /= peak || 1;
      steps[surface].push(b);
    }
  }

  const set = (p: AudioParam, value: number, time = 0.15): void => {
    p.setTargetAtTime(value, c.currentTime, time);
  };

  const filter = (type: BiquadFilterType, frequency: number, q = 0.7): BiquadFilterNode => {
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    f.Q.value = q;
    return f;
  };
  const gain = (value: number): GainNode => {
    const g = c.createGain();
    g.gain.value = value;
    return g;
  };
  const loopNoise = (): AudioBufferSourceNode => {
    const s = c.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    s.start(c.currentTime, rnd() * 1.9);
    return s;
  };

  let beds: null | {
    sources: AudioBufferSourceNode[];
    nodes: AudioNode[];
    sea: GainNode;
    seaFilter: BiquadFilterNode;
    wind: GainNode;
    windFilter: BiquadFilterNode;
  } = null;
  let engine: EngineVoice | null = null;
  const oneshots = new Set<{ src: AudioScheduledSourceNode; nodes: AudioNode[] }>();

  let prev: WorldSoundProbe | null = null;
  let lastTime = performance.now();
  let speed = 0;
  let stride = STRIDE * 0.65;
  let lastMoved = 0;
  let stoppedFrames = 0;
  let stepIndex = 0;
  let placeAt = 0;
  let ambientAt = 0;
  let engineAt = 0;
  let coast = 0;
  let height = 0;
  let wasPlaying = false;
  let suspendedByMute = false;

  const stats = {
    loaded: true,
    running: false,
    footsteps: { sand: 0, grass: 0, road: 0 },
    scooterStarts: 0,
    scooterStops: 0,
    engine: false,
    engineHz: 0,
    coast: 0,
    sea: 0,
    wind: 0,
    bufferBytes: 0,
    output: out,
  };
  stats.bufferBytes = (noise.length + Object.values(steps).flat().reduce((n, b) => n + b.length, 0)) * 4;
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) {
    (window as unknown as { __worldSound?: typeof stats }).__worldSound = stats;
  }

  function startBeds(): void {
    if (beds) return;
    const seaSrc = loopNoise();
    const waveSrc = loopNoise();
    const windSrc = loopNoise();
    const seaFilter = filter('lowpass', 1000);
    const sea = gain(0);
    seaSrc.connect(seaFilter).connect(sea).connect(out);
    // lighter foam over the low wash of the waves
    const foam = filter('bandpass', 2300, 0.6);
    const foamGain = gain(0.32);
    waveSrc.connect(foam).connect(foamGain).connect(sea);

    const windFilter = filter('bandpass', 480, 0.8);
    const wind = gain(0);
    windSrc.connect(windFilter).connect(wind).connect(out);
    beds = {
      sources: [seaSrc, waveSrc, windSrc],
      nodes: [seaSrc, waveSrc, windSrc, seaFilter, sea, foam, foamGain, windFilter, wind],
      sea, seaFilter, wind, windFilter,
    };
  }

  function stopLater(sources: AudioScheduledSourceNode[], nodes: AudioNode[], g: GainNode, delay = 0.15): void {
    const now = c.currentTime;
    g.gain.cancelScheduledValues(now);
    g.gain.setTargetAtTime(0, now, delay / 4);
    for (const s of sources) {
      try { s.stop(now + delay); } catch { /* already stopped */ }
    }
    window.setTimeout(() => {
      for (const n of nodes) n.disconnect();
    }, (delay + 0.1) * 1000);
  }

  function stopBeds(): void {
    if (!beds) return;
    const b = beds;
    beds = null;
    for (const s of b.sources) {
      try { s.stop(c.currentTime + 0.15); } catch { /* already stopped */ }
    }
    set(b.sea.gain, 0, 0.035);
    set(b.wind.gain, 0, 0.035);
    window.setTimeout(() => { for (const n of b.nodes) n.disconnect(); }, 250);
    stats.sea = 0;
    stats.wind = 0;
  }

  function startEngine(): void {
    if (engine) return;
    const a = c.createOscillator();
    const b = c.createOscillator();
    const pulse = c.createOscillator();
    a.type = 'sawtooth';
    b.type = 'triangle';
    pulse.type = 'sine';
    a.frequency.value = 46;
    b.frequency.value = 92;
    pulse.frequency.value = 23;
    const f = filter('lowpass', 420, 1.1);
    const aGain = gain(0.3);
    const bGain = gain(0.7);
    const chop = gain(0.75);
    const depth = gain(0.22);
    const g = gain(0);
    a.connect(aGain).connect(f);
    b.connect(bGain).connect(f);
    pulse.connect(depth).connect(chop.gain);
    f.connect(chop).connect(g).connect(out);
    const tyre = loopNoise();
    const tyreFilter = filter('bandpass', 700, 0.8);
    const tyreGain = gain(0);
    tyre.connect(tyreFilter).connect(tyreGain).connect(out);
    a.start(); b.start(); pulse.start();
    engine = { a, b, pulse, filter: f, gain: g, tyre, tyreGain, nodes: [a, b, pulse, f, aGain, bGain, chop, depth, g, tyre, tyreFilter, tyreGain] };
    stats.engine = true;
    stats.engineHz = 46;
  }

  function stopEngine(): void {
    if (!engine) return;
    const e = engine;
    engine = null;
    set(e.tyreGain.gain, 0, 0.03);
    stopLater([e.a, e.b, e.pulse, e.tyre], e.nodes, e.gain);
    stats.engine = false;
    stats.engineHz = 0;
  }

  function track(src: AudioScheduledSourceNode, nodes: AudioNode[]): void {
    const item = { src, nodes };
    oneshots.add(item);
    src.onended = () => {
      for (const n of nodes) n.disconnect();
      oneshots.delete(item);
    };
  }

  function clearShots(): void {
    for (const { src, nodes } of oneshots) {
      try { src.stop(); } catch { /* already stopped */ }
      for (const n of nodes) n.disconnect();
    }
    oneshots.clear();
  }

  function footstep(x: number, z: number, intensity: number): void {
    const surface = surfaceAt(x, z);
    const src = c.createBufferSource();
    src.buffer = steps[surface][Math.floor(rnd() * 2)];
    src.playbackRate.value = 0.9 + rnd() * 0.2;
    const g = gain((stepIndex++ % 2 ? 0.075 : 0.085) * (0.65 + 0.35 * intensity));
    src.connect(g).connect(out);
    track(src, [src, g]);
    src.start();
    stats.footsteps[surface]++;
  }

  function scooterEvent(start: boolean): void {
    const t = c.currentTime;
    const dur = start ? 0.42 : 0.32;
    const o = c.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(start ? 35 : Math.max(46, stats.engineHz), t);
    o.frequency.exponentialRampToValueAtTime(start ? 100 : 25, t + dur * (start ? 0.55 : 1));
    if (start) o.frequency.exponentialRampToValueAtTime(48, t + dur);
    const f = filter('lowpass', 900);
    const g = gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.065, t + (start ? 0.04 : 0.015));
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(f).connect(g).connect(out);
    track(o, [o, f, g]);
    o.start(t);
    o.stop(t + dur + 0.02);

    const n = c.createBufferSource();
    n.buffer = noise;
    const nf = filter('bandpass', start ? 1200 : 1800, 1.2);
    const ng = gain(0);
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(start ? 0.07 : 0.1, t + 0.004);
    ng.gain.exponentialRampToValueAtTime(0.0005, t + 0.07);
    n.connect(nf).connect(ng).connect(out);
    track(n, [n, nf, ng]);
    n.start(t, 0.2 + rnd() * 1.6);
    n.stop(t + 0.09);
    if (start) stats.scooterStarts++;
    else stats.scooterStops++;
  }

  function silence(): void {
    stopBeds();
    stopEngine();
    speed = 0;
    stride = STRIDE * 0.65;
  }

  function tick(): void {
    const now = performance.now();
    const elapsed = Math.max(0.001, (now - lastTime) / 1000);
    lastTime = now;
    const p = read();
    const before = prev;
    prev = p;

    if (!p.playing) {
      if (beds || engine) silence();
      wasPlaying = false;
      stats.running = false;
      return;
    }
    const muted = audio.sfxGain() <= 0;
    if (muted) {
      if (!suspendedByMute) {
        silence();
        clearShots();
      }
      suspendedByMute = true;
      stats.running = false;
      return;
    }
    suspendedByMute = false;
    if (document.hidden || !audio.running || p.paused) {
      if (p.paused) set(out.gain, 0, 0.06);
      stats.running = false;
      return;
    }

    const transitions = !!before && before.playing && wasPlaying;
    if (transitions && before!.mode !== p.mode) {
      if (before!.mode === 'scooter') {
        scooterEvent(false);
        stopEngine();
      }
      if (p.mode === 'scooter') scooterEvent(true);
    }
    wasPlaying = true;
    stats.running = true;
    if (!beds) { startBeds(); ambientAt = 0; }
    if (now - ambientAt >= 100 || ambientAt === 0) set(out.gain, p.active ? 1 : 0.65, 0.25);

    // Player.travel excludes teleports, fast travel and loading.
    const moved = before && before.playing ? Math.max(0, p.travel - before.travel) : 0;
    const frames = before ? p.frame - before.frame : 0;
    if (moved > 0.001 && p.active) {
      const span = Math.max(0.016, Math.min(0.5, lastMoved ? (now - lastMoved) / 1000 : elapsed));
      const instant = moved / span;
      speed += (instant - speed) * (1 - Math.exp(-span / 0.12));
      lastMoved = now;
      stoppedFrames = 0;
    } else {
      if (before && p.frame !== before.frame) stoppedFrames += Math.max(0, frames);
      if (!p.active || (stoppedFrames >= 2 && now - lastMoved > 120) || now - lastMoved > 1500) {
        speed += (0 - speed) * (1 - Math.exp(-elapsed / 0.12));
      }
    }

    if (p.active && p.mode === 'walk' && (!before || before.mode === 'walk')) {
      if (moved > 0.001) {
        stride += moved;
        if (stride >= STRIDE) {
          stride %= STRIDE;
          footstep(p.x, p.z, clamp(speed / 6.2));
        }
      } else if ((stoppedFrames >= 2 && now - lastMoved > 120) || now - lastMoved > 1500) {
        stride = STRIDE * 0.65;
      }
    } else {
      stride = STRIDE * 0.65;
    }

    if (p.mode === 'scooter') {
      startEngine();
      const e = engine!;
      const k = clamp(speed < 0.15 ? 0 : speed / 15.4);
      const hz = 46 + 74 * k;
      if (now - engineAt >= 50 || engineAt === 0) {
        set(e.a.frequency, hz, 0.12);
        set(e.b.frequency, hz * 2, 0.12);
        set(e.pulse.frequency, hz / 2, 0.12);
        set(e.filter.frequency, 380 + 1100 * k, 0.12);
        set(e.gain.gain, (0.022 + 0.028 * k) * (p.active ? 1 : 0.5), 0.12);
        set(e.tyreGain.gain, 0.025 * k, 0.12);
        engineAt = now;
      }
      stats.engineHz = hz;
    } else if (engine) stopEngine();

    if (now - ambientAt < 100 && before?.playing) return;
    ambientAt = now;
    if (now - placeAt > 300 || !before?.playing || (before && Math.hypot(p.x - before.x, p.z - before.z) > 5)) {
      placeAt = now;
      coast = coastSdf(p.x, p.z);
      height = sample(p.x, p.z).height;
      stats.coast = coast;
    }
    if (beds) {
      const near = p.sea ? 1 : Math.exp(-Math.max(0, coast) / 16);
      const t = c.currentTime;
      const wave = 0.5 + 0.5 * Math.sin(t * 0.83) * (0.8 + 0.2 * Math.sin(t * 0.31));
      const gust = 0.5 + 0.3 * Math.sin(t * 0.47 + 1.2) + 0.2 * Math.sin(t * 1.13);
      const sea = near * (0.032 + 0.080 * wave * wave);
      const high = clamp(height / 35);
      const wind = (0.028 + 0.042 * (1 - near) + 0.028 * high) * (0.55 + 0.65 * gust);
      set(beds.sea.gain, sea, 0.35);
      set(beds.seaFilter.frequency, 550 + 1000 * wave, 0.35);
      set(beds.wind.gain, wind, 0.5);
      set(beds.windFilter.frequency, 360 + 320 * gust + 180 * high, 0.6);
      stats.sea = sea;
      stats.wind = wind;
    }
  }

  audio.onChange(() => {
    // stop the loops as soon as sound effects are turned off
    if (audio.sfxGain() <= 0 && !suspendedByMute) {
      silence();
      clearShots();
      suspendedByMute = true;
      stats.running = false;
    }
  });
  window.setInterval(tick, 50);
}

let waiting = false;

/** Start the synthesizer once audio is unlocked; until then wait for an interaction. */
export function runWorldSound(read: WorldSoundReader): void {
  if (waiting) return;
  waiting = true;
  const begin = (): void => {
    const c = audio.ctx;
    if (!c || !audio.sfxBus || !audio.running) return;
    audio.offChange(begin);
    run(read, c);
  };
  audio.onChange(begin);
  begin();
}
