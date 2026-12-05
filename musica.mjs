// Música incluida del Gestor: canciones cortas compuestas por código (sin derechos de autor, sin descargar nada).
// El mismo archivo suena en el gestor (botón "Escuchar") y en GitHub Actions (cuando se arma el video).
// sintetizar(estilo, segundos, { sr, semilla }) → Float32Array mono entre −1 y 1.
export const ESTILOS_MUSICA = [
  ['alegre', 'Alegre', 'Pop alegre y luminoso, para consejos y antes/después.'],
  ['energia', 'Energía', 'Ritmo fuerte y rápido, para ganchos y promociones.'],
  ['tranquila', 'Tranquila (lo-fi)', 'Suave y relajada, para explicaciones largas.'],
  ['tecno', 'Tecno', 'Electrónica moderna, para tecnología y reparaciones.'],
  ['corporativa', 'Corporativa', 'Piano y ritmo suave, profesional.'],
  ['divertida', 'Divertida', 'Juguetona, para videos animados y humor.'],
];
const NOTA = (n) => 440 * Math.pow(2, (n - 69) / 12); // número MIDI → Hz
// Acordes (raíz MIDI y tipo) por estilo; cada acorde dura un compás.
const PROG = {
  alegre: [[60, 'M'], [67, 'M'], [69, 'm'], [65, 'M']],
  energia: [[57, 'm'], [53, 'M'], [60, 'M'], [55, 'M']],
  tranquila: [[65, 'M7'], [64, 'm7'], [62, 'm7'], [60, 'M7']],
  tecno: [[57, 'm'], [57, 'm'], [53, 'M'], [55, 'M']],
  corporativa: [[60, 'M'], [57, 'm'], [65, 'M'], [67, 'M']],
  divertida: [[60, 'M'], [65, 'M'], [67, 'M'], [60, 'M']],
};
const TIPOS = { M: [0, 4, 7], m: [0, 3, 7], M7: [0, 4, 7, 11], m7: [0, 3, 7, 10] };
const BPM = { alegre: 112, energia: 124, tranquila: 80, tecno: 126, corporativa: 100, divertida: 118 };

function azar(semilla) { let s = (semilla >>> 0) || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; }; }

export function sintetizar(estilo, segundos, op = {}) {
  if (!PROG[estilo]) estilo = 'alegre';
  const sr = op.sr || 44100, n = Math.max(1, Math.floor(segundos * sr));
  const y = new Float32Array(n);
  const r = azar(op.semilla || 7);
  const bpm = BPM[estilo], negra = 60 / bpm, compas = negra * 4;
  const prog = PROG[estilo];
  const swing = estilo === 'tranquila' ? 0.08 : 0;
  // Suma un sonido (función de t local) desde el segundo t0 por d segundos.
  const poner = (t0, d, f, vol) => {
    const a = Math.floor(t0 * sr), b = Math.min(n, a + Math.floor(d * sr));
    // Cada sonido termina con un desvanecido de 10 ms (sin "clics" al cortarlo).
    for (let i = Math.max(0, a); i < b; i++) { const t = (i - a) / sr; y[i] += f(t) * vol * Math.min(1, (d - t) / 0.01); }
  };
  const ruido = (() => { const t = new Float32Array(sr); for (let i = 0; i < sr; i++) t[i] = r() * 2 - 1; return (s) => t[Math.floor(s * sr) % sr]; })();
  // Instrumentos.
  const bombo = (t) => Math.sin(2 * Math.PI * (45 * t + (75 / 30) * (1 - Math.exp(-30 * t)))) * Math.exp(-7 * t);
  const caja = (t) => (ruido(t) * 0.7 * Math.exp(-22 * t) + Math.sin(2 * Math.PI * 190 * t) * 0.5 * Math.exp(-30 * t));
  const palmas = (t) => ruido(t + 0.3) * (Math.exp(-35 * t) + 0.6 * Math.exp(-35 * Math.max(0, t - 0.012)) * (t > 0.012) + 0.4 * Math.exp(-25 * Math.max(0, t - 0.024)) * (t > 0.024));
  let hPrev = 0;
  const platillo = (t) => { const x = ruido(t + 0.6); const v = x - hPrev; hPrev = x; return v * Math.exp(-55 * t); };
  const bajo = (hz) => { let lp = 0; return (t) => { const saw = 2 * ((t * hz) % 1) - 1; lp += 0.08 * (saw - lp); return lp * Math.min(1, t * 200) * Math.exp(-1.8 * t); }; };
  const piano = (hz) => (t) => (Math.sin(2 * Math.PI * hz * t) + 0.35 * Math.sin(4 * Math.PI * hz * t) * Math.exp(-3 * t) + 0.12 * Math.sin(6 * Math.PI * hz * t) * Math.exp(-5 * t)) * Math.exp(-2.2 * t) * Math.min(1, t * 300);
  const pulso = (hz) => (t) => { const s = Math.sin(2 * Math.PI * hz * t); return Math.sign(s) * Math.pow(Math.abs(s), 0.4) * Math.exp(-9 * t) * Math.min(1, t * 400); };
  const colchon = (hzs, d) => (t) => { let s = 0; for (const hz of hzs) s += Math.sin(2 * Math.PI * hz * t) + 0.3 * Math.sin(2 * Math.PI * hz * 2.003 * t); return s / hzs.length * Math.min(1, t / 0.4) * Math.min(1, (d - t) / 0.3); };
  const silbido = (hz) => (t) => Math.sin(2 * Math.PI * hz * t + 0.8 * Math.sin(2 * Math.PI * 5 * t) * Math.min(1, t * 3)) * Math.exp(-3 * t) * Math.min(1, t * 80);
  const compases = Math.ceil(segundos / compas) + 1;
  for (let c = 0; c < compases; c++) {
    const t0 = c * compas;
    const [raiz, tipo] = prog[c % prog.length];
    const notas = TIPOS[tipo].map((x) => raiz + x);
    const seccion = Math.floor(c / 4) % 4; // cada 4 compases cambia un poco (intro, verso, coro…)
    const lleno = c >= 2 && seccion !== 3;
    // Batería
    for (let k = 0; k < 4; k++) {
      const tb = t0 + k * negra;
      if (estilo === 'tranquila') { if (k === 0 || k === 2 && r() > 0.3) poner(tb, 0.5, bombo, 0.55); if (k === 1 || k === 3) poner(tb + swing, 0.3, caja, 0.22); }
      else if (estilo === 'corporativa') { if (k === 0 || k === 2) poner(tb, 0.5, bombo, 0.5); if ((k === 1 || k === 3) && lleno) poner(tb, 0.3, palmas, 0.2); }
      else { if (lleno || k === 0) poner(tb, 0.5, bombo, 0.75); if ((k === 1 || k === 3) && lleno) poner(tb, 0.3, estilo === 'energia' ? caja : palmas, estilo === 'energia' ? 0.38 : 0.3); }
      // platillos en corcheas (en tecno y energía, semicorcheas)
      const div = estilo === 'tecno' || estilo === 'energia' ? 4 : 2;
      for (let h = 0; h < div; h++) { if (!lleno && h % 2 === 0) continue; const th = tb + h * negra / div + (h % 2 ? swing : 0); poner(th, 0.08, platillo, (h % 2 ? 0.12 : 0.07) * (estilo === 'tranquila' ? 0.6 : 1)); }
    }
    // Bajo
    const bajoHz = NOTA(raiz - 24);
    if (estilo === 'tecno') for (let k = 0; k < 16; k++) { if (k % 4 === 0) continue; poner(t0 + k * negra / 4, negra / 4, bajo(bajoHz), 0.5); }
    else if (estilo === 'tranquila' || estilo === 'corporativa') { poner(t0, negra * 2, bajo(bajoHz), 0.55); poner(t0 + negra * 2, negra * 2, bajo(NOTA(raiz - 24 + (r() > 0.5 ? 7 : 0))), 0.5); }
    else for (let k = 0; k < 8; k++) poner(t0 + k * negra / 2, negra / 2, bajo(k % 2 && estilo === 'divertida' ? NOTA(raiz - 12) : bajoHz), 0.5);
    // Armonía
    if (estilo === 'tranquila' || estilo === 'corporativa') {
      for (const nn of notas) poner(t0, compas, piano(NOTA(nn)), estilo === 'tranquila' ? 0.12 : 0.1);
      if (estilo === 'corporativa') for (let k = 0; k < 8; k++) poner(t0 + k * negra / 2, negra, piano(NOTA(notas[[0, 1, 2, 1, 0, 2, 1, 2][k]] + 12)), 0.07);
    } else {
      poner(t0, compas, colchon(notas.map((x) => NOTA(x)), compas), estilo === 'tecno' ? 0.05 : 0.07);
      // Arpegio o acordes cortos
      const pasos = estilo === 'tecno' ? 16 : 8;
      for (let k = 0; k < pasos; k++) {
        if (!lleno && k % 2) continue;
        const nn = notas[(k + (seccion % 2)) % notas.length] + 12 + (k % 4 === 3 ? 12 : 0);
        poner(t0 + k * compas / pasos, compas / pasos, pulso(NOTA(nn)), estilo === 'energia' ? 0.09 : 0.075);
      }
    }
    // Melodía silbada en "divertida" y un "ding" en alegre
    if (estilo === 'divertida' && lleno) for (let k = 0; k < 4; k++) if (r() > 0.35) poner(t0 + k * negra, negra * 0.9, silbido(NOTA(notas[Math.floor(r() * notas.length)] + 12)), 0.08);
    if (estilo === 'alegre' && c % 4 === 0) poner(t0, 1, piano(NOTA(raiz + 24)), 0.06);
  }
  // Suave compresión y volumen final (pico ≈ −1 dB).
  let pico = 0;
  for (let i = 0; i < n; i++) { y[i] = Math.tanh(y[i] * 1.2); pico = Math.max(pico, Math.abs(y[i])); }
  const g = pico > 0 ? 0.89 / pico : 1;
  for (let i = 0; i < n; i++) y[i] *= g;
  return y;
}
// WAV de 16 bits (para ffmpeg en GitHub).
export function aWav(y, sr = 44100) {
  const b = Buffer.alloc(44 + y.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + y.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(y.length * 2, 40);
  for (let i = 0; i < y.length; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(y[i] * 32767))), 44 + i * 2);
  return b;
}
