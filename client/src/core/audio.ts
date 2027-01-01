import { onSettings, settings } from './settings.ts';

/** All sound is synthesised here, so there are no audio licences to track. Every meaningful cue has a caption. */
let ctx: AudioContext | undefined, master: GainNode, music: GainNode, fx: GainNode, noise: AudioBuffer;
export let onCaption: (text: string) => void = () => {};
export const captionsTo = (f: (t: string) => void) => { onCaption = f; };
export function startAudio(): void {
  if (ctx) { void ctx.resume(); return; }
  ctx = new AudioContext(); master = ctx.createGain(); music = ctx.createGain(); fx = ctx.createGain(); music.connect(master); fx.connect(master); master.connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  onSettings((s) => { master.gain.value = s.volMaster; music.gain.value = s.volMusic; fx.gain.value = s.volFx; });
}
function tone(f: number, t: number, len: number, vol: number, type: OscillatorType = 'sine', out = fx, slide = 1): void {
  if (!ctx) return; const o = ctx.createOscillator(), g = ctx.createGain(), s = ctx.currentTime + t; o.type = type; o.frequency.setValueAtTime(f, s); if (slide !== 1) o.frequency.exponentialRampToValueAtTime(f * slide, s + len);
  g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(vol, s + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, s + len); o.connect(g).connect(out); o.start(s); o.stop(s + len + 0.05);
}
function hiss(len: number, vol: number, freq: number, q = 1, type: BiquadFilterType = 'bandpass'): void {
  if (!ctx) return; const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime; s.buffer = noise; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len); s.connect(f).connect(g).connect(fx); s.start(t, Math.random()); s.stop(t + len);
}
const CAPTION: Partial<Record<Cue, string>> = { coin: '[coins]', good: '[cheerful chime]', bad: '[low buzz]', door: '[door opens]', horn: '[car horn]', message: '[message]', swish: '[net swish]', bounce: '[ball bounces]', gate: '[gate chime]', level: '[fanfare]', start: '[start signal]' };
export type Cue = 'click' | 'coin' | 'good' | 'bad' | 'door' | 'step' | 'horn' | 'message' | 'swish' | 'bounce' | 'gate' | 'level' | 'start' | 'place' | 'jump' | 'teleport';
export function play(c: Cue, caption = true): void {
  if (caption && CAPTION[c] && settings.captions) onCaption(CAPTION[c]!);
  switch (c) {
    case 'click': tone(620, 0, 0.06, 0.07, 'triangle'); break; case 'coin': tone(988, 0, 0.12, 0.13, 'triangle'); tone(1319, 0.08, 0.25, 0.13, 'triangle'); break;
    case 'good': [523, 659, 784].forEach((f, i) => tone(f, i * 0.08, 0.3, 0.1, 'triangle')); break; case 'bad': tone(196, 0, 0.22, 0.11, 'sawtooth', fx, 0.8); break;
    case 'door': hiss(0.35, 0.12, 500); tone(180, 0.05, 0.16, 0.12, 'sine', fx, 0.6); break; case 'step': hiss(0.06, 0.05, 900, 0.7); break; case 'horn': tone(392, 0, 0.4, 0.09, 'square'); tone(494, 0, 0.4, 0.07, 'square'); break;
    case 'message': tone(740, 0, 0.1, 0.1); tone(880, 0.09, 0.18, 0.1); break; case 'swish': hiss(0.35, 0.2, 3200, 0.8); break; case 'bounce': tone(150, 0, 0.12, 0.25, 'sine', fx, 0.5); break;
    case 'gate': tone(880, 0, 0.14, 0.12, 'triangle'); tone(1175, 0.07, 0.2, 0.12, 'triangle'); break; case 'level': [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.11, 0.5, 0.11, 'triangle')); break;
    case 'start': [440, 440, 880].forEach((f, i) => tone(f, i, 0.25, 0.14, 'triangle')); break; case 'place': tone(240, 0, 0.09, 0.16, 'sine', fx, 0.7); break; case 'jump': hiss(0.12, 0.05, 1400); break; case 'teleport': tone(420, 0, 0.14, 0.08, 'sine', fx, 1.7); break;
  }
}
/** Continuous sounds: city air, and the engine while driving. */
let air: GainNode | undefined, eng: { o: OscillatorNode; o2: OscillatorNode; g: GainNode } | undefined;
export function ambience(kind: 'city' | 'inside' | 'arena' | 'none'): void { if (!ctx) return; if (!air) { const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(); air = ctx.createGain(); s.buffer = noise; s.loop = true; f.type = 'lowpass'; f.frequency.value = 380; s.connect(f).connect(air).connect(fx); s.start(); } air.gain.setTargetAtTime(kind === 'city' ? 0.045 : 0.008, ctx.currentTime, 0.5); mood = kind; }
export function engine(speed: number | null, gas = 0): void {
  if (!ctx) return; if (speed === null) { if (eng) { eng.g.gain.setTargetAtTime(0, ctx.currentTime, 0.1); } return; }
  if (!eng) { const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter(); o.type = 'sawtooth'; o2.type = 'triangle'; f.type = 'lowpass'; f.frequency.value = 420; g.gain.value = 0; o.connect(f); o2.connect(f); f.connect(g).connect(fx); o.start(); o2.start(); eng = { o, o2, g }; }
  const v = Math.abs(speed), r = 46 + (v % 11) * 5 + v * 1.1, t = ctx.currentTime; eng.o.frequency.setTargetAtTime(r, t, 0.08); eng.o2.frequency.setTargetAtTime(r * 2.01, t, 0.08); eng.g.gain.setTargetAtTime(0.05 + gas * 0.05, t, 0.1);
}
let mood: 'city' | 'inside' | 'arena' | 'none' = 'none', bar = 0, next = 0;
/** A quiet generative loop: soft chords, with a beat in the arena and at plaza events. */
export function musicTick(party: boolean): void {
  if (!ctx || settings.volMusic <= 0 || ctx.currentTime < next) return; const beat = party ? 0.5 : 0.85, t0 = Math.max(0.05, next - ctx.currentTime), ch = [[262, 330, 392, 494], [220, 262, 330, 392], [175, 262, 349, 440], [196, 294, 349, 494]][bar % 4];
  ch.forEach((f, i) => tone(f / (party ? 1 : 2), t0 + i * beat * (party ? 0.5 : 1), beat * 3.2, party ? 0.07 : 0.05, party ? 'sawtooth' : 'sine', music)); if (!party && bar % 2) tone(ch[2] * 2, t0 + beat * 2.5, 1.6, 0.025, 'triangle', music);
  if (party) for (let i = 0; i < 4; i++) { tone(110, t0 + i * beat, 0.2, 0.4, 'sine', music, 0.4); tone(ch[0] / 4, t0 + (i + 0.5) * beat, 0.25, 0.22, 'triangle', music); }
  next = ctx.currentTime + t0 + beat * 4 - 0.05; bar++;
}
export const moodIsParty = () => mood === 'arena';
