// The sound of the films: made from sines and noise, so nobody else owns a note of it. Returns a stereo WAV file.
const RATE = 44100; const TAU = Math.PI * 2;
export function sound(long, film = 'main') {
  const n = Math.round(long * RATE); const L = new Float32Array(n), R = new Float32Array(n); let seed = 7; const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741824 - 1; };
  const put = (from, time, f, pan = 0) => { const a = Math.round(from * RATE), m = Math.round(time * RATE); for (let i = 0; i < m && a + i < n; i++) { if (a + i < 0) continue; const v = f(i / RATE, i / m); L[a + i] += v * Math.cos((pan + 1) * Math.PI / 4); R[a + i] += v * Math.sin((pan + 1) * Math.PI / 4); } };
  /** A wooden bar, like a marimba. */ const bar = (at, hz, v = 0.2, pan = 0) => put(at, 0.9, (t) => v * Math.min(1, t * 400) * (Math.sin(TAU * hz * t) * Math.exp(-t * 6) + 0.35 * Math.sin(TAU * hz * 4 * t) * Math.exp(-t * 22)), pan);
  /** Air that passes by. */ const whoosh = (at, time, v = 0.22, up = true) => { let a = 0, b = 0; put(at, time, (t, k) => { const c = 0.015 + 0.16 * (up ? k : 1 - k) ** 1.6; a += c * (noise() - a); b += c * 0.5 * (a - b); return (a - b) * v * 5 * Math.sin(Math.PI * k) ** 1.6; }); };
  /** A pencil on paper. */ const pencil = (at, time, v = 0.05) => { let a = 0, b = 0; put(at, time, (t, k) => { const x = noise(); a += 0.5 * (x - a); b += 0.12 * (x - b); return (a - b) * v * (0.55 + 0.45 * Math.sin(TAU * 7 * t + Math.sin(t * 9))) * Math.min(1, k * 9, (1 - k) * 9); }); };
  /** A note falls on a table. */ const thud = (at, v = 0.3, pan = 0) => { let a = 0; put(at, 0.24, (t) => { a += 0.22 * (noise() - a); return v * (Math.sin(TAU * (92 * t - 90 * t * t)) * Math.exp(-t * 24) + a * 0.9 * Math.exp(-t * 60)); }, pan); };
  const click = (at, v = 0.14) => { let a = 0; put(at, 0.05, (t) => { const x = noise(); a += 0.4 * (x - a); return v * (a * Math.exp(-t * 260) * 2 + Math.sin(TAU * 1500 * t) * Math.exp(-t * 180) * 0.4); }); };
  const pad = (at, time, notes, v) => notes.forEach((hz, i) => put(at, time, (t, k) => v * Math.sin(Math.PI * k) * (Math.sin(TAU * hz * t) + 0.5 * Math.sin(TAU * hz * 1.004 * t) + 0.18 * Math.sin(TAU * hz * 2 * t)), i % 2 ? 0.5 : -0.5));
  if (film === 'main') {
  pad(0, 5.2, [130.8, 196, 246.9, 329.6], 0.018); pad(4.4, 5.8, [110, 164.8, 261.6], 0.02); pad(9.8, 3.4, [174.6, 220, 261.6, 392], 0.022); pad(12.2, 7.4, [130.8, 196, 293.7, 329.6], 0.019); pad(19, 3, [130.8, 196, 261.6, 392], 0.024);
  pencil(0.15, 1.5); whoosh(1.7, 0.8, 0.13); [523.3, 587.3, 659.3, 784].forEach((h, i) => bar(2.47 + i * 0.13, h, 0.17, -0.5 + i * 0.33)); [659.3, 784, 1046.5].forEach((h, i) => bar(3.25 + i * 0.12, h, 0.08));
  for (let i = 0; i < 7; i++) { thud(4.87 + i * 0.4, 0.34, [-0.5, 0.2, 0.5, -0.2, -0.5, 0.3, 0][i]); bar(4.87 + i * 0.4, [392, 370, 349.2, 329.6, 311.1, 293.7, 277.2][i], 0.06); }
  thud(9.0, 0.6); whoosh(9.05, 0.75, 0.32); bar(9.75, 261.6, 0.2); whoosh(10, 0.8, 0.26, false); [261.6, 329.6, 392, 523.3].forEach((h, i) => bar(10.45 + i * 0.07, h, 0.15, i * 0.2 - 0.3));
  whoosh(12.1, 0.8, 0.2); for (let i = 0; i < 28; i++) click(13 + i * (1.25 / 28), 0.05 + 0.03 * ((i * 37) % 5) / 5); click(14.6, 0.3); bar(14.76, 784, 0.18); bar(14.88, 1174.7, 0.18); whoosh(15.05, 0.5, 0.15); bar(15.35, 523.3, 0.14); click(16.12, 0.3); bar(16.22, 659.3, 0.17); bar(16.32, 987.8, 0.15);
  [523.3, 587.3, 659.3, 784, 880, 1046.5, 784, 880, 1046.5, 1174.7, 1318.5, 1568].forEach((h, i) => bar(16.78 + i * 0.09, h, 0.1, Math.cos((i / 12) * TAU) * 0.8)); whoosh(19.2, 0.9, 0.26, false); [261.6, 392, 523.3, 659.3, 784].forEach((h, i) => bar(19.8 + i * 0.09, h, 0.17, i * 0.2 - 0.4)); bar(20.5, 1046.5, 0.13); whoosh(21.4, 0.6, 0.12);
  } else {
    // The launch film: a calm beat of 120 a minute, and every move has its own small sound.
    pad(0, 5.4, [130.8, 196, 246.9, 329.6], 0.02); pad(4.8, 3.6, [110, 164.8, 261.6, 329.6], 0.02); pad(7.9, 3.1, [174.6, 220, 261.6, 392], 0.02); pad(10.5, 3, [146.8, 196, 293.7, 392], 0.02); pad(13, 3, [130.8, 196, 329.6, 392, 523.3], 0.022);
    const kick = (at, v) => put(at, 0.3, (t) => v * Math.sin(TAU * (52 * t + 4.2 * (1 - Math.exp(-t * 34)))) * Math.exp(-t * 13)); const hat = (at, v) => { let a = 0; put(at, 0.05, (t) => { const x = noise(); const y = x - a; a = x; return v * y * Math.exp(-t * 110); }, 0.25); };
    for (let i = 0; i < 23; i++) { const at = 1.8 + i * 0.5; kick(at, 0.3); hat(at + 0.25, 0.035); hat(at + 0.375, 0.014); } const tune = [523.3, 659.3, 784, 659.3, 880, 784, 659.3, 587.3]; for (let i = 0; i < 44; i++) if (i % 8 !== 5 && i % 8 !== 7) bar(2.05 + i * 0.25, tune[i % 8] / (i % 16 > 9 ? 1 : 2), 0.045, i % 2 ? 0.45 : -0.45);
    whoosh(0, 0.6, 0.2); thud(0.42, 0.4); [392, 523.3, 784].forEach((h, i) => bar(0.45 + i * 0.09, h, 0.14, i * 0.3 - 0.3)); whoosh(1.75, 0.7, 0.18);
    for (let i = 0; i < 28; i++) click(2.35 + i * (1.48 / 28), 0.06 + 0.03 * ((i * 37) % 5) / 5); click(4.6, 0.3); bar(4.68, 784, 0.15); bar(4.8, 1174.7, 0.14);
    whoosh(4.9, 0.6, 0.28); [523.3, 659.3, 784].forEach((h, i) => { thud(5.25 + i * 0.11, 0.2, i * 0.5 - 0.5); bar(5.27 + i * 0.11, h, 0.12, i * 0.5 - 0.5); }); whoosh(6, 0.55, 0.13); whoosh(6.62, 0.5, 0.1, false); click(7.6, 0.3); bar(7.66, 880, 0.13);
    whoosh(7.92, 0.6, 0.28); thud(8.35, 0.26); click(8.91, 0.18); for (let i = 0; i < 15; i++) { const k = Math.acos(1 - 2 * ((i + 0.5) / 15)) / Math.PI; bar(8.93 + k * 1.05, 392 * 2 ** (i / 15), 0.055); click(8.93 + k * 1.05, 0.05); } click(10, 0.26); bar(10.03, 1046.5, 0.14);
    whoosh(10.5, 0.6, 0.28); for (let i = 0; i < 5; i++) { bar(10.92 + i * 0.055, 1568 + i * 110, 0.05, -0.5); click(10.92 + i * 0.055, 0.1); } bar(11.35, 2093, 0.07, -0.5); bar(11.45, 2637, 0.06, -0.5); thud(11.25, 0.22, 0.5); bar(11.3, 659.3, 0.12, 0.5); bar(11.42, 987.8, 0.12, 0.5);
    whoosh(13.1, 0.65, 0.26, false); [261.6, 392, 523.3, 659.3, 784].forEach((h, i) => bar(13.55 + i * 0.07, h, 0.17, i * 0.2 - 0.4)); bar(14.1, 1046.5, 0.13); bar(14.25, 1318.5, 0.08);
  }
  // A small room and a soft ceiling, so nothing is sharp.
  for (const X of [L, R]) for (const [d, v] of [[0.083, 0.16], [0.127, 0.12], [0.211, 0.08]]) { const s = Math.round((d + (X === L ? 0 : 0.007)) * RATE); for (let i = s; i < n; i++) X[i] += X[i - s] * v; }
  const b = Buffer.alloc(44 + n * 4); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { const f = Math.min(1, i / 2000, (n - i) / 9000); b.writeInt16LE(Math.round(Math.tanh(L[i] * 1.3) * f * 30000), 44 + i * 4); b.writeInt16LE(Math.round(Math.tanh(R[i] * 1.3) * f * 30000), 46 + i * 4); } return b;
}
