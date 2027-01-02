// Arma el video final de "Videos para redes" del Gestor de Órdenes, con FFmpeg (gratis), en GitHub Actions.
// 1. Le pide al gestor la receta (tomas, textos, voz, música, logo) con el token de un solo uso del pedido.
// 2. Baja los clips y fotos y arma cada toma en vertical 1080x1920 (con su voz y el logo).
// 3. Une las tomas con transiciones, pone títulos animados, subtítulos palabra por palabra, barra de progreso,
//    la música (que baja sola cuando habla la voz) y el cierre con el logo; lo sube al gestor.
// Voz: la de Google Gemini (la del gestor), todo el video en una sola grabación, y Whisper (gratis) para el tiempo
// exacto de cada palabra; si Google no responde, las voces de Microsoft Edge en español de Colombia de respaldo.
// Sonido: voz limpia y volumen parejo al estándar de las redes (−14 LUFS). Variables: URL_FUNCION, TRABAJO, TOKEN y CLAVE (las pone
// el flujo armar-video.yml). No guarda nada en el repositorio.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Escenas animadas en 3D (opción "Animado" o "Mixto"): animado.mjs, junto a este archivo. Si falta, esas escenas
// quedan con fondo de color y su título (el video se arma igual).
let ANIM = null;
try { ANIM = await import('./animado.mjs'); } catch (_e) { ANIM = null; }

const { URL_FUNCION, TRABAJO, TOKEN, CLAVE } = process.env;
const ANCHO = 1080, ALTO = 1920, FPS = 30;
const FUENTE = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf'].find((f) => fs.existsSync(f));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'armar-'));
const TRANSICION = 0.3; // segundos que dura cada transición entre tomas
const ACENTO = '#FFD400'; // color de la palabra que se está diciendo y de la barra de progreso
let receta = null;
const avisos = [];
const sinDibujo = new Set(); // escenas animadas que no se pudieron dibujar
const log = (...x) => console.log('[armar]', ...x);

const ESPERA_RED = Number(process.env.ESPERA_RED || 4000);
async function llamar(accion, extra = {}) {
  const h = { 'content-type': 'application/json' };
  if (CLAVE) { h.apikey = CLAVE; h.authorization = 'Bearer ' + CLAVE; }
  // Un corte de red o un servidor ocupado no tumba el video: se intenta hasta 4 veces.
  let r = null, d = {};
  for (let k = 0; k < 4; k++) {
    try {
      r = await fetch(URL_FUNCION, { method: 'POST', headers: h, body: JSON.stringify({ accion, trabajo: TRABAJO, token: TOKEN, ...extra }), signal: AbortSignal.timeout(170000) });
      d = await r.json().catch(() => ({}));
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) { if (k === 3) throw new Error('No hubo conexión con el gestor (' + e.message + ').'); r = null; }
    if (k < 3) await new Promise((ok) => setTimeout(ok, ESPERA_RED * (k + 1)));
  }
  if (!r) throw new Error('No hubo conexión con el gestor.');
  if (!d.ok && !['render_voz', 'render_stock', 'render_veo', 'render_veo_estado', 'render_imagen', 'render_svg', 'render_svg_aprender', 'render_mirar'].includes(accion)) throw new Error(d.motivo || `El gestor respondió ${r.status} a ${accion}`);
  return d;
}
function correr(cmd, args, ms = 0) {
  return new Promise((ok, mal) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    if (ms) setTimeout(() => { try { p.kill('SIGKILL'); } catch (_e) { /* ya terminó */ } }, ms).unref();
    let err = '', out = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    p.on('error', mal);
    p.on('close', (c) => (c === 0 ? ok(out) : mal(new Error(`${cmd} falló: ${err.split('\n').filter(Boolean).slice(-3).join(' | ')}`))));
  });
}
const ffmpeg = (args) => correr('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
async function sonda(f) {
  const j = JSON.parse(await correr('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', f]));
  return { dur: Number((j.format || {}).duration) || 0, audio: (j.streams || []).some((s) => s.codec_type === 'audio') };
}
// Si la IA dejó franjas negras arriba y abajo, se recorta la parte útil y se llena el cuadro (máximo 1,6 veces más cerca).
async function sinFranjas(f) {
  const W = 72, H = 128, crudo = f + '.gris';
  await ffmpeg(['-i', f, '-vf', `scale=${W}:${H}:flags=area,format=gray`, '-frames:v', '1', '-f', 'rawvideo', crudo]);
  const g = fs.readFileSync(crudo), negra = (y) => { let n = 0; for (let x = 0; x < W; x++) if (g[y * W + x] > 20) n++; return n <= 2; };
  let a = 0, b = H - 1;
  while (a < H && negra(a)) a++;
  while (b > a && negra(b)) b--;
  const arriba = a / H, abajo = (H - 1 - b) / H, alto = 1 - arriba - abajo;
  if (arriba < 0.05 || abajo < 0.05 || alto < 0.55) return f;
  const k = Math.max(alto - 0.02, 0.625), y = Math.min(Math.max(arriba + alto / 2 - k / 2, 0), 1 - k), s = f + '.llena.jpg';
  await ffmpeg(['-i', f, '-vf', `crop=iw*${k.toFixed(3)}:ih*${k.toFixed(3)}:(iw-ow)/2:ih*${y.toFixed(3)},scale=1080:1920:flags=lanczos`, '-frames:v', '1', '-q:v', '2', s]);
  return s;
}
async function bajar(url, nombre) {
  let ultimo = '';
  for (let k = 0; k < 3; k++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(120000) });
      if (r.ok) {
        const f = path.join(dir, nombre);
        fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
        return f;
      }
      ultimo = String(r.status);
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) { ultimo = e.message; }
    await new Promise((ok) => setTimeout(ok, ESPERA_RED * (k + 1)));
  }
  throw new Error(`No se pudo bajar un archivo del video (${ultimo}).`);
}
async function subirArchivo(url, f, tipo) {
  let ultimo = '';
  for (let k = 0; k < 4; k++) {
    try {
      const r = await fetch(url, { method: 'PUT', headers: { 'content-type': tipo, 'x-upsert': 'true' }, body: fs.readFileSync(f), signal: AbortSignal.timeout(180000) });
      if (r.ok) return;
      ultimo = String(r.status);
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) { ultimo = e.message; }
    await new Promise((ok) => setTimeout(ok, ESPERA_RED * (k + 1)));
  }
  throw new Error(`No se pudo subir el archivo al gestor (${ultimo}).`);
}
// Texto limpio para la fuente (sin emojis) y partido en renglones.
const limpio = (t) => String(t || '').replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '').replace(/\s+/g, ' ').trim();
function renglones(t, max, maxLineas) {
  const l = [];
  for (const p of limpio(t).split(' ')) {
    if (!p) continue;
    if (l.length && (l[l.length - 1] + ' ' + p).length <= max) l[l.length - 1] += ' ' + p; else l.push(p);
  }
  if (l.length > maxLineas) { l.length = maxLineas; l[maxLineas - 1] = l[maxLineas - 1].replace(/\s*\S*$/, '') + '…'; }
  return l;
}
let nArchivo = 0;
// Un drawtext por renglón (centrados). enable: entre qué segundos se ve. borde: letra blanca con contorno negro (sin caja).
function textos(lineas, { tam, y, caja = 'black@0.55', enable, borde = 0, color = 'white' }) {
  return lineas.map((ln, i) => {
    const f = path.join(dir, `t${nArchivo++}.txt`);
    fs.writeFileSync(f, ln);
    return `drawtext=fontfile=${LETRA.nombre === 'Poppins' ? path.join(LETRA.dir, 'Poppins-Bold.ttf') : FUENTE}:textfile=${f}:expansion=none:fontcolor=${color}:fontsize=${tam}:` +
      (borde ? `borderw=${borde}:bordercolor=black@0.95:shadowcolor=black@0.5:shadowx=3:shadowy=3:` : `box=1:boxcolor=${caja}:boxborderw=18:`) +
      `x=(w-text_w)/2:y=${y}+${i}*${Math.round(tam * 1.32)}` + (enable ? `:enable='${enable}'` : '');
  });
}
// Dónde habla la voz: los silencios del audio (ffmpeg silencedetect) → tramos con voz [[desde, hasta], …].
async function tramosVoz(f, dur) {
  const sil = [];
  try {
    await new Promise((ok) => {
      const p = spawn('ffmpeg', ['-hide_banner', '-i', f, '-af', 'silencedetect=n=-33dB:d=0.18', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] });
      let e = ''; p.stderr.on('data', (d) => (e += d)); p.on('close', () => {
        let a = null;
        for (const m of e.matchAll(/silence_(start|end): ([\d.]+)/g)) { if (m[1] === 'start') a = Number(m[2]); else if (a != null) { sil.push([a, Number(m[2])]); a = null; } }
        if (a != null) sil.push([a, dur]);
        ok();
      }); p.on('error', ok);
    });
  } catch (_e) { /* sin tramos */ }
  const tramos = []; let t = 0;
  for (const [a, b] of sil) { if (a - t > 0.08) tramos.push([t, a]); t = b; }
  if (dur - t > 0.08) tramos.push([t, dur]);
  return tramos.length ? tramos : [[0, dur]];
}
/* ---------- Letra ----------
   Poppins (Google Fonts, licencia libre OFL) para títulos y subtítulos; si no se puede bajar, DejaVu Sans. */
let LETRA = { nombre: 'DejaVu Sans', dir: path.dirname(FUENTE || '/usr/share/fonts') };
async function prepararLetra() {
  if (process.env.FUENTES_DIR && fs.existsSync(path.join(process.env.FUENTES_DIR, 'Poppins-Bold.ttf'))) { LETRA = { nombre: 'Poppins', dir: process.env.FUENTES_DIR }; return; }
  if (process.env.FUENTES_URL === 'no') return;
  const d = path.join(dir, 'letras');
  fs.mkdirSync(d, { recursive: true });
  try {
    const r = await fetch(process.env.FUENTES_URL || 'https://raw.githubusercontent.com/google/fonts/main/ofl/poppins/Poppins-Bold.ttf', { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(String(r.status));
    fs.writeFileSync(path.join(d, 'Poppins-Bold.ttf'), Buffer.from(await r.arrayBuffer()));
    LETRA = { nombre: 'Poppins', dir: d };
  } catch (e) { log('No se pudo bajar la letra Poppins; se usa DejaVu Sans.', e.message); }
}

/* ---------- Voz ----------
   Principal: Google Gemini. Respaldo: voces de Microsoft Edge (es-CO: Salomé y Gonzalo), gratis, sin límite diario y
   con el tiempo exacto de cada palabra. Se instalan solas (paquete libre edge-tts) solo si hacen falta. */
const PY_EDGE = `import asyncio, json, sys
import edge_tts
async def main():
    texto, voz, salida, tiempos, rate = sys.argv[1:6]
    try:
        c = edge_tts.Communicate(texto, voz, rate=rate, boundary="WordBoundary")
    except TypeError:
        c = edge_tts.Communicate(texto, voz, rate=rate)
    palabras = []
    with open(salida, "wb") as f:
        async for ch in c.stream():
            if ch["type"] == "audio":
                f.write(ch["data"])
            elif ch["type"] == "WordBoundary":
                palabras.append({"t": ch["text"], "a": ch["offset"] / 1e7, "d": ch["duration"] / 1e7})
    json.dump(palabras, open(tiempos, "w"), ensure_ascii=False)
asyncio.run(main())
`;
let pythonEdge;
async function prepararEdge() {
  if (pythonEdge !== undefined) return pythonEdge;
  pythonEdge = null;
  if (process.env.EDGE_TTS === 'no' || !receta || !receta.vozEdge) return null;
  if (process.env.EDGE_TTS_SIM) return (pythonEdge = 'simulado');
  fs.writeFileSync(path.join(dir, 'voz_edge.py'), PY_EDGE);
  try { await correr('python3', ['-c', 'import edge_tts']); return (pythonEdge = 'python3'); } catch (_e) { /* se instala */ }
  try {
    const venv = path.join(os.tmpdir(), 'venv-voz');
    if (!fs.existsSync(path.join(venv, 'bin', 'python'))) await correr('python3', ['-m', 'venv', venv]);
    await correr(path.join(venv, 'bin', 'pip'), ['install', '-q', '--disable-pip-version-check', 'edge-tts>=6.1,<9']);
    pythonEdge = path.join(venv, 'bin', 'python');
  } catch (e) { log('No se pudo instalar la voz de Edge; se usa la de Gemini.', e.message); }
  return pythonEdge;
}
// Lo que se dice: los números largos (teléfonos) se leen por grupos ("300 482 04 72"), no como una cifra gigante.
const paraVoz = (t) => limpio(t).replace(/\d{7,}/g, (n) => n.length === 10 ? `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6, 8)} ${n.slice(8)}` : n.replace(/(\d{3})(?=\d)/g, '$1 '));
async function vozEdge(texto, n) {
  const py = await prepararEdge();
  if (!py) return null;
  const mp3 = path.join(dir, `voz${n}.mp3`), wav = path.join(dir, `voz${n}.wav`), tj = path.join(dir, `voz${n}.json`);
  for (let intento = 0; intento < 2; intento++) {
    try {
      if (py === 'simulado' && process.env.EDGE_TTS_SIM === 'falla') throw new Error('sin conexión (prueba)');
      if (py === 'simulado') {
        // Pruebas: un tono con la duración de una voz real y los tiempos de cada palabra.
        const pal = texto.split(/\s+/).filter(Boolean);
        await ffmpeg(['-f', 'lavfi', '-i', `sine=f=220:d=${(pal.length * 0.32 + 0.2).toFixed(2)}`, '-ar', '24000', mp3]);
        fs.writeFileSync(tj, JSON.stringify(pal.map((t, k) => ({ t: t.replace(/[^\p{L}\p{N}]/gu, ''), a: 0.1 + k * 0.32, d: 0.28 }))));
      } else await correr(py, [path.join(dir, 'voz_edge.py'), texto, receta.vozEdge, mp3, tj, receta.vozVelocidad || '+8%']);
      await ffmpeg(['-i', mp3, '-ar', '44100', '-ac', '1', wav]);
      const { dur } = await sonda(wav);
      if (dur < 0.3) throw new Error('voz vacía');
      let palabras = [];
      try { palabras = JSON.parse(fs.readFileSync(tj, 'utf8')); } catch (_e) { /* sin tiempos */ }
      return { f: wav, dur, palabras: Array.isArray(palabras) && palabras.length ? palabras : null };
    } catch (e) { log(`Voz de Edge falló (${e.message})${intento ? '; se usa la de Gemini' : '; otro intento'}.`); }
  }
  return null;
}
/* ---------- Whisper: el "oído" que dice en qué momento exacto se dice cada palabra ----------
   faster-whisper (libre, MIT), modelo "small" (bueno en español), en la CPU de GitHub. Solo escucha; luego sus palabras se emparejan
   con las del guion y se usan sus tiempos (el texto de los subtítulos es siempre el del guion). Si no se puede instalar
   o falla, los tiempos se calculan con los silencios de la voz (como antes). */
const PY_WHISPER = `import json, sys
import numpy as np
from faster_whisper import WhisperModel
crudo, salida, pista = sys.argv[1:4]
# El audio llega ya decodificado (16 kHz, mono, float32): así no depende de la librería PyAV para leerlo.
audio = np.fromfile(crudo, dtype=np.float32)
m = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=4)
# Sin "pista" (initial_prompt): con el guion como pista, Whisper repite el texto en vez de escuchar.
segs, _ = m.transcribe(audio, language="es", word_timestamps=True, beam_size=5, condition_on_previous_text=False, vad_filter=False)
pal = []
for s in segs:
    for w in (s.words or []):
        pal.append({"t": w.word.strip(), "a": round(w.start, 3), "d": round(max(0.04, w.end - w.start), 3)})
json.dump(pal, open(salida, "w"), ensure_ascii=False)
`;
let pythonWhisper;
async function prepararWhisper() {
  if (pythonWhisper !== undefined) return pythonWhisper;
  pythonWhisper = null;
  if (process.env.WHISPER === 'no') return null;
  if (process.env.WHISPER_SIM) return (pythonWhisper = 'simulado');
  fs.writeFileSync(path.join(dir, 'whisper.py'), PY_WHISPER);
  try {
    const venv = path.join(os.tmpdir(), 'venv-voz');
    if (!fs.existsSync(path.join(venv, 'bin', 'python'))) await correr('python3', ['-m', 'venv', venv]);
    await correr(path.join(venv, 'bin', 'pip'), ['install', '-q', '--disable-pip-version-check', 'faster-whisper>=1.0,<2', 'av==18.1.1'], 240000);
    pythonWhisper = path.join(venv, 'bin', 'python');
  } catch (e) { log('No se pudo instalar Whisper; los subtítulos se reparten por los silencios de la voz.', e.message); }
  return pythonWhisper;
}
// Tiempos de cada palabra de un audio de Google: [{ t, a, d }] o null.
async function alinear(wav, texto, n) {
  const py = await prepararWhisper();
  if (!py) return null;
  const tj = path.join(dir, `whisper-${n}.json`);
  try {
    if (py === 'simulado') {
      if (process.env.WHISPER_SIM === 'falla') throw new Error('sin Whisper (prueba)');
      // Pruebas: los mismos tiempos con que suena la voz simulada (0,06 s por letra y 0,6 s entre párrafos).
      // "ruido": como Whisper de verdad, no oye un párrafo entero ni una de cada cuatro palabras, y oye mal los números.
      const ruido = process.env.WHISPER_SIM === 'ruido';
      const pal = []; let t0 = 0;
      texto.split(/\n\n+/).forEach((par, ip) => {
        let k = 0;
        for (const m of par.matchAll(/\S+/g)) {
          k++;
          if (ruido && (ip === 1 || k % 4 === 0)) continue;
          pal.push({ t: ruido && /\d/.test(m[0]) ? 'numero' : m[0], a: +(t0 + m.index * 0.06).toFixed(3), d: +(m[0].length * 0.06).toFixed(3) });
        }
        t0 += par.length * 0.06 + 0.6;
      });
      fs.writeFileSync(tj, JSON.stringify(pal));
    } else {
      const crudo = path.join(dir, `whisper-${n}.f32`);
      await ffmpeg(['-i', wav, '-ar', '16000', '-ac', '1', '-f', 'f32le', crudo]);
      await correr(py, [path.join(dir, 'whisper.py'), crudo, tj, texto.replace(/\s+/g, ' ')], 300000);
    }
    const pal = JSON.parse(fs.readFileSync(tj, 'utf8'));
    if (py !== 'simulado') log(`Whisper oyó (${pal.length} palabras): ${pal.map((p) => p.t).join(' ').slice(0, 160)}…`);
    return Array.isArray(pal) && pal.length ? pal : null;
  } catch (e) { log('Whisper no pudo escuchar la voz:', e.message); return null; }
}

/* ---------- La voz ----------
   Principal: Google Gemini, TODO el video en una sola grabación (cada escena es un párrafo): suena como una sola
   locución y gasta un solo audio del cupo gratis del día. Luego se corta por escenas donde termina cada una (con los
   tiempos de Whisper o, si no hay, con las pausas entre párrafos). Si no se puede cortar bien, se pide por escena.
   Respaldo: Microsoft Edge (si Google no responde o se acabó el cupo del día). */
const vocesListas = new Map(); // escena (número o 'cierre') → { f, dur, palabras, dicho }
let googleAgotada = ''; // motivo, si Google ya dijo que se acabó el cupo de hoy (no se le vuelve a pedir)
let cortadaPorWhisper = false; // si los cortes entre escenas salieron de Whisper (si no, de las pausas)
// Empareja las palabras del guion con las que oyó Whisper (alineación de secuencias, como un "diff"): tolera palabras
// que Whisper no oyó, oyó distinto (números) o juntó. Las que no se emparejan toman el tiempo entre sus vecinas.
// Devuelve { t: [{ a, b }] por palabra del guion, bien: cuántas se emparejaron }.
const parecidas = (x, y) => {
  if (!x || !y) return 0;
  if (x === y) return 3;
  if (x.length >= 3 && y.length >= 3 && (x.startsWith(y) || y.startsWith(x))) return 2;
  if (Math.min(x.length, y.length) < 4) return 0;
  // Distancia de edición corta (tildes y letras cambiadas).
  const d = Array.from({ length: y.length + 1 }, (_v, j) => j);
  for (let i = 1; i <= x.length; i++) { let prev = d[0]; d[0] = i; for (let j = 1; j <= y.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (x[i - 1] === y[j - 1] ? 0 : 1)); prev = t; } }
  return d[y.length] <= Math.max(1, Math.floor(Math.max(x.length, y.length) * 0.25)) ? 1.5 : 0;
};
function tiemposDe(tokens, palabras) {
  const A = tokens.map((t) => normal(t)), B = palabras.map((p) => normal(p.t));
  const n = A.length, m = B.length;
  const P = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const s = parecidas(A[i - 1], B[j - 1]);
    P[i][j] = Math.max(P[i - 1][j], P[i][j - 1], s ? P[i - 1][j - 1] + s : -1);
  }
  const t = tokens.map(() => ({ a: null, b: null }));
  let bien = 0;
  for (let i = n, j = m; i > 0 && j > 0;) {
    const s = parecidas(A[i - 1], B[j - 1]);
    if (s && P[i][j] === P[i - 1][j - 1] + s) { t[i - 1] = { a: palabras[j - 1].a, b: palabras[j - 1].a + palabras[j - 1].d, j: j - 1 }; bien++; i--; j--; }
    else if (P[i][j] === P[i - 1][j]) i--; else j--;
  }
  if (!bien) return { t, bien };
  // Whisper a veces junta varias palabras en una ("300-482-0472"): su tiempo se reparte entre ellas.
  for (let k = 0; k < n; k++) {
    if (t[k].j == null || B[t[k].j].length <= A[k].length) continue;
    let f = k, junto = A[k];
    while (f + 1 < n && t[f + 1].a == null && B[t[k].j].startsWith(junto + A[f + 1])) { f++; junto += A[f]; }
    if (f === k) continue;
    const { a: a0, b: b0 } = t[k], largo = junto.length;
    let h = a0;
    for (let q = k; q <= f; q++) { const d = ((b0 - a0) * A[q].length) / largo; t[q] = { a: h, b: h + d }; h += d; }
    bien += f - k; k = f;
  }
  // Las que faltan: repartidas entre la anterior y la siguiente emparejada, según lo largo de cada palabra.
  const peso = (k) => (A[k] || '').length + 1;
  for (let k = 0; k < n;) {
    if (t[k].a != null) { k++; continue; }
    let f = k; while (f < n && t[f].a == null) f++;
    const ini = k > 0 ? t[k - 1].b : Math.max(0, t[f].a - [...Array(f - k).keys()].reduce((x, q) => x + peso(k + q) * 0.07, 0));
    const fin = f < n ? t[f].a : t[k - 1].b + [...Array(f - k).keys()].reduce((x, q) => x + peso(k + q) * 0.07, 0);
    const total = [...Array(f - k).keys()].reduce((x, q) => x + peso(k + q), 0) || 1;
    let h = ini;
    for (let q = k; q < f; q++) { const d = ((fin - ini) * peso(q)) / total; t[q] = { a: h, b: h + Math.max(0.02, d) }; h += d; }
    k = f;
  }
  return { t, bien };
}
// Dónde cortar la grabación entera entre escenas. Devuelve [[desde, hasta], …] por escena, o null si no cuadra.
async function cortesVoz(dichos, palabras, wav, dur) {
  const tramos = await tramosVoz(wav, dur);
  const huecos = []; // silencios entre tramos con voz
  for (let k = 1; k < tramos.length; k++) huecos.push([tramos[k - 1][1], tramos[k][0]]);
  const N = dichos.length;
  // Dónde empieza y termina cada escena según Whisper (si lo hay).
  let marcas = null;
  if (palabras) {
    const tokens = [], deEscena = [];
    dichos.forEach((d, s) => limpio(d).split(' ').filter((x) => normal(x)).forEach((x) => { tokens.push(x); deEscena.push(s); }));
    const { t, bien } = tiemposDe(tokens, palabras);
    marcas = dichos.map((_d, s) => { const k = deEscena.indexOf(s), u = deEscena.lastIndexOf(s); return k < 0 || t[k].a == null ? null : [t[k].a, t[u].b]; });
    log(`Whisper reconoció ${bien} de ${tokens.length} palabras del guion.`);
    if (bien < tokens.length * 0.5 || marcas.some((m) => !m)) { log('Muy pocas para cortar por escenas; se corta por las pausas.'); marcas = null; }
  }
  cortadaPorWhisper = !!marcas;
  const cortes = [];
  if (marcas) {
    for (let s = 0; s < N - 1; s++) {
      const fin = marcas[s][1], ini = marcas[s + 1][0];
      if (ini < fin - 0.05) return null;
      // El silencio más largo entre el final de una escena y el comienzo de la otra; si no hay, la mitad.
      const h = huecos.filter(([a, b]) => b > fin - 0.15 && a < ini + 0.15).sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0];
      cortes.push(h ? (h[0] + h[1]) / 2 : (fin + ini) / 2);
    }
  } else {
    // Sin Whisper: cada corte va en la pausa más larga cerca de donde debería terminar la escena (según lo largo del texto).
    const pesos = dichos.map((d) => limpio(d).length + 4), total = pesos.reduce((x, p) => x + p, 0);
    const habla = tramos.reduce((x, [a, b]) => x + (b - a), 0) + 0.6 * (N - 1);
    let acum = 0, desde = 0;
    for (let s = 0; s < N - 1; s++) {
      acum += pesos[s];
      const esperado = tramos[0][0] + (habla * acum) / total;
      // Entre las pausas cercanas a donde debería terminar, la más larga (la de cambio de párrafo es más larga que la de una coma).
      const tol = Math.max(2, habla * 0.2);
      const h = huecos.filter(([a, b]) => b - a >= 0.2 && a > desde + 0.3 && Math.abs((a + b) / 2 - esperado) <= tol)
        .sort((x, y) => (y[1] - y[0]) - Math.abs((y[0] + y[1]) / 2 - esperado) * 0.15 - ((x[1] - x[0]) - Math.abs((x[0] + x[1]) / 2 - esperado) * 0.15))[0];
      if (!h) { log(`Sin pausa cerca del final de la escena ${s + 1} (esperado ${esperado.toFixed(1)} s; pausas: ${huecos.map(([a, b]) => `${a.toFixed(1)}-${b.toFixed(1)}`).join(' ')}).`); return null; }
      cortes.push((h[0] + h[1]) / 2); desde = h[1];
    }
  }
  // Cada escena: desde un poquito antes de que empiece a hablar hasta un poquito después de que termina.
  const limites = [0, ...cortes, dur];
  const res = [];
  for (let s = 0; s < N; s++) {
    const a0 = limites[s], b0 = limites[s + 1];
    const dentro = tramos.filter(([a, b]) => b > a0 && a < b0);
    if (!dentro.length) return null;
    const a = Math.max(a0, dentro[0][0] - 0.06), b = Math.min(b0, dentro[dentro.length - 1][1] + 0.12);
    if (b - a < 0.4) return null;
    res.push([a, b]);
  }
  return res;
}
const pcmAWav = async (audio, nombre) => {
  const pcm = path.join(dir, `${nombre}.pcm`), wav = path.join(dir, `${nombre}.wav`);
  fs.writeFileSync(pcm, Buffer.from(audio, 'base64'));
  await ffmpeg(['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', pcm, wav]);
  return { f: wav, dur: fs.statSync(pcm).size / 48000 };
};
/* ---------- Voz clonada gratis (voz_clonada.py) ----------
   Se instala solo cuando el video la usa. La grabación se limpia (ruido grave, volumen) y se corta a lo mejor de ella. */
const CHATTERBOX = 'cc812d31d4a9b05452a1b906b086f5417a4cbd4a'; // versión fija: si el proyecto cambia o se cierra, esta sigue igual
// av 19 no funciona con faster-whisper 1.2.1 (quitó una opción que usa): por eso va fijada en la 18.
// Voz "natural": programa VoxCPM2 (se compila aquí) y sus dos archivos, con versión fija y huella revisada. Queda guardado entre videos.
const VOX = { programa: '2bdc182e2d1525e64791101ddbd61e7c84d14b11', modelo: '169f64d8b98bbaab1761e4ca3a83e6af653456cc', archivos: [['VoxCPM2-BaseLM-Q8_0.gguf', '0113177abd11303503bf0b705e1613ec5f0a8508cc74a7dfd0f99312b962a962'], ['VoxCPM2-Acoustic-F16.gguf', '5bde898488ad635ff55d24da53543768fa33d5e5cdc538ce190e5ef831038e85']] };
async function instalarVox() {
  const casa = path.join(os.homedir(), '.cache', 'vox'), fin = path.join(casa, 'listo-' + VOX.programa.slice(0, 8));
  if (fs.existsSync(fin)) return;
  fs.mkdirSync(casa, { recursive: true });
  await correr('bash', ['-c', `set -e; command -v cmake > /dev/null || sudo apt-get install -y -qq cmake; rm -rf /tmp/vox; git init -q /tmp/vox; cd /tmp/vox; git fetch -q --depth 1 https://github.com/tc-mb/llama.cpp-omni.git ${VOX.programa}; git checkout -q FETCH_HEAD
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON > /tmp/vox-cmake.log 2>&1; cmake --build build --target voxcpm2-cli -j$(nproc) > /tmp/vox-make.log 2>&1; cp build/bin/voxcpm2-cli "${casa}/"`], 1200000);
  for (const [n, huella] of VOX.archivos) await correr('bash', ['-c', `set -e; curl -sfL --retry 4 -o "${casa}/${n}" https://huggingface.co/DennisHuang648/VoxCPM2-GGUF/resolve/${VOX.modelo}/${n}; echo "${huella}  ${casa}/${n}" | sha256sum -c --quiet`], 900000);
  fs.writeFileSync(fin, '1');
}
async function instalarClon(estilo) {
  if (estilo === 'natural') { await instalarVox(); estilo = 'imitada'; } // usa el mismo "oído" que la imitada
  const casa = path.join(os.homedir(), estilo === 'imitada' ? 'venv-imitada' : 'venv-clon'), py = path.join(casa, 'bin', 'python');
  if (fs.existsSync(path.join(casa, 'listo'))) return py;
  const uv = ['pip', 'install', '-q', '--python', py], cpu = 'https://download.pytorch.org/whl/cpu';
  await correr('bash', ['-c', 'command -v uv || pipx install -q uv || pip install -q --break-system-packages uv'], 120000);
  const bin = [path.join(os.homedir(), '.local', 'bin', 'uv'), '/usr/local/bin/uv', '/opt/pipx_bin/uv'].find((x) => fs.existsSync(x)) || 'uv';
  await correr(bin, ['venv', '-q', '--clear', '--python', '3.11', casa], 180000);
  await correr(bin, [...uv, 'torch==2.6.0+cpu', 'torchaudio==2.6.0+cpu', '--index-url', cpu], 400000);
  const paquetes = estilo === 'imitada' ? ['qwen-tts==0.1.1', 'faster-whisper==1.2.1', 'av==18.1.1', 'soundfile', 'librosa'] : [`chatterbox-tts @ git+https://github.com/resemble-ai/chatterbox@${CHATTERBOX}`, 'soundfile', 'setuptools<81', 'edge-tts', 'resampy', 'rich', 'matplotlib', 'pandas', 'omegaconf', 'scipy', 'tqdm'];
  await correr(bin, [...uv, ...paquetes, '--extra-index-url', cpu, '--index-strategy', 'unsafe-best-match'], 400000);
  // Sin sus dependencias: pide una tarjeta gráfica que aquí no hay (ver limpiar en voz_clonada.py).
  if (estilo !== 'imitada') await correr(bin, [...uv, '--no-deps', 'resemble-enhance==0.0.1'], 120000).catch((e) => log('Sin limpieza de voz:', e.message));
  fs.writeFileSync(path.join(casa, 'listo'), '1');
  return py;
}
async function clonar(clon, textos, estilo) {
  const muestra = path.join(dir, 'muestra.wav'), salida = path.join(dir, 'clon-' + estilo);
  if (!fs.existsSync(muestra)) {
    const crudo = await bajar(clon.url, 'muestra.bin');
    // La grabación limpia ya viene sin ruido: no se le pasa otro filtro.
    await ffmpeg(['-i', crudo, '-vn', '-af', (clon.limpia ? '' : 'highpass=f=70,afftdn=nf=-28,') + 'silenceremove=start_periods=1:start_threshold=-42dB,loudnorm=I=-18:TP=-2:LRA=9', '-ar', '24000', '-ac', '1', '-t', '60', muestra]);
  }
  const tj = path.join(dir, 'clon.json');
  fs.writeFileSync(tj, JSON.stringify(textos));
  if (process.env.CLON_SIM) { // pruebas: un tono por párrafo, del largo que tendría la voz ("falla" o el estilo que falla)
    if (['falla', estilo].includes(process.env.CLON_SIM)) throw new Error('sin modelo (prueba)');
    fs.mkdirSync(salida, { recursive: true });
    for (let i = 0; i < textos.length; i++) await ffmpeg(['-f', 'lavfi', '-i', `sine=f=300:d=${(textos[i].length * 0.06).toFixed(2)}`, '-ar', '24000', path.join(salida, `${i}.wav`)]);
    fs.writeFileSync(path.join(salida, 'listo.json'), JSON.stringify({ parecido: 0.9, genero: 'hombre' }));
  } else {
    const py = await instalarClon(estilo);
    log(await correr(py, [path.join(import.meta.dirname, 'voz_clonada.py'), muestra, tj, salida, estilo], 1300000));
  }
  return { archivos: textos.map((_t, i) => path.join(salida, `${i}.wav`)), ...JSON.parse(fs.readFileSync(path.join(salida, 'listo.json'), 'utf8')) };
}
// La IA limpia la grabación (ruido, eco y sonido apagado del celular) antes de copiarla. Si falla, se usa la original.
async function limpiarMuestra(clon, subida) {
  const crudo = await bajar(clon.url, 'grabacion.bin'), antes = path.join(dir, 'antes.wav'), limpia = path.join(dir, 'limpia.wav'), mp3 = path.join(dir, 'limpia.mp3');
  await ffmpeg(['-i', crudo, '-vn', '-af', 'highpass=f=60,silenceremove=start_periods=1:start_threshold=-50dB,loudnorm=I=-20:TP=-3:LRA=11', '-ar', '44100', '-ac', '1', '-t', '95', antes]);
  if (process.env.CLON_SIM) { if (process.env.CLON_SIM === 'limpia') throw new Error('sin limpieza (prueba)'); fs.copyFileSync(antes, limpia); }
  else log(await correr(await instalarClon('colombiana'), [path.join(import.meta.dirname, 'voz_clonada.py'), antes, '-', limpia, 'limpiar'], 900000));
  await ffmpeg(['-i', limpia, '-af', 'loudnorm=I=-18:TP=-2:LRA=9', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '192k', mp3]);
  await ffmpeg(['-i', mp3, '-ar', '24000', '-ac', '1', '-t', '60', path.join(dir, 'muestra.wav')]);
  await subirArchivo(subida.url, mp3, 'audio/mpeg');
}
// Prueba de una voz recién grabada: dice tres frases en cada estilo y las manda para oírlas y escoger en la app.
async function probarVoz(subidas) {
  const variantes = []; let genero = '', fallo = '';
  const sl = subidas.find((s) => s.estilo === 'limpia');
  if (sl) try { await limpiarMuestra(receta.vozClon, sl); variantes.push({ estilo: 'limpia' }); } catch (e) { log('No se pudo limpiar la grabación; se usa la original:', e.message); }
  for (const s of subidas.filter((x) => x.estilo !== 'limpia')) {
    try {
      const c = await clonar(receta.vozClon, receta.pruebaVoz, s.estilo), n = c.archivos.length, f = path.join(dir, `prueba-${s.estilo}.mp3`);
      await ffmpeg([...c.archivos.flatMap((x) => ['-i', x]), '-filter_complex', c.archivos.map((_x, i) => `[${i}:a]aresample=44100,apad=pad_dur=0.45[a${i}]`).join(';') + ';' + c.archivos.map((_x, i) => `[a${i}]`).join('') + `concat=n=${n}:v=0:a=1,loudnorm=I=-16:TP=-1.5[s]`, '-map', '[s]', '-c:a', 'libmp3lame', '-b:a', '160k', f]);
      await subirArchivo(s.url, f, 'audio/mpeg');
      variantes.push({ estilo: s.estilo, parecido: c.parecido || 0 }); genero = genero || c.genero || '';
    } catch (e) { fallo = e.message; log(`El estilo ${s.estilo} falló:`, e.message); }
  }
  if (!variantes.some((v) => v.estilo !== 'limpia')) throw new Error('No se pudo copiar la voz: ' + fallo);
  await llamar('render_fin', { ok: true, variantes, genero });
  log('Prueba de voz lista:', JSON.stringify(variantes));
}
async function prepararVoces() {
  if (!receta.voz) return;
  const items = receta.escenas.map((e, i) => ({ k: i, dicho: e.voz ? paraVoz(e.voz) : '' }));
  const c = receta.cierre || {};
  if (c.voz) items.push({ k: 'cierre', dicho: paraVoz(c.voz) });
  const con = items.filter((x) => x.dicho);
  if (con.length < 2) return;
  if (receta.vozClon && receta.vozClon.motor === 'gratis') {
    log(`Grabando la voz de ${receta.vozClon.nombre} (voz clonada, gratis)…`);
    try {
      const v = await clonar(receta.vozClon, con.map((x) => x.dicho), ['imitada', 'natural'].includes(receta.vozClon.estilo) ? receta.vozClon.estilo : 'colombiana');
      for (let s = 0; s < con.length; s++) {
        const { dur } = await sonda(v.archivos[s]);
        const f = path.join(dir, `voz-${con[s].k}.wav`);
        await ffmpeg(['-i', v.archivos[s], '-ar', '44100', '-ac', '1', f]);
        vocesListas.set(con[s].k, { f, dur, palabras: await alinear(f, con[s].dicho, 'c' + s), dicho: con[s].dicho });
      }
      return;
    } catch (e) {
      log('La voz clonada falló:', e.message);
      avisos.push(`Voz: no se pudo usar la voz de ${receta.vozClon.nombre} (falló al generarla) y se usó la voz con IA de siempre. Toca "Armar otra vez" para volver a intentar.`);
    }
  }
  const texto = con.map((x) => x.dicho).join('\n\n');
  log('Grabando la voz de todo el video (una sola toma)…');
  let r = await llamar('render_voz', { texto });
  if (r.codigo === 'clon') {
    avisos.push(`Voz: ${r.motivo} Se usó la voz con IA de siempre en vez de la de ${receta.vozClon.nombre}.`);
    r = await llamar('render_voz', { texto, sinClon: true });
  }
  if (!(r.ok && r.audio)) { if (r.codigo === 'voz_dia') googleAgotada = r.motivo || 'se acabó el cupo de hoy'; log('La voz de Google no respondió:', r.motivo || ''); return; }
  const todo = await pcmAWav(r.audio, 'voz-todo');
  const palabras = await alinear(todo.f, texto, 'todo');
  const tramos = await cortesVoz(con.map((x) => x.dicho), palabras, todo.f, todo.dur);
  if (!tramos) { log('No se pudo cortar la voz por escenas; se graba por escena.'); return; }
  const porWhisper = !!palabras && cortadaPorWhisper;
  for (let s = 0; s < con.length; s++) {
    const [a, b] = tramos[s];
    const f = path.join(dir, `voz-${con[s].k}.wav`);
    await ffmpeg(['-i', todo.f, '-ss', a.toFixed(3), '-to', b.toFixed(3), f]);
    const pal = palabras ? palabras.filter((p) => p.a >= a - 0.02 && p.a < b).map((p) => ({ ...p, a: Math.max(0, p.a - a) })) : null;
    vocesListas.set(con[s].k, { f, dur: b - a, palabras: pal && pal.length ? pal : null, dicho: con[s].dicho });
  }
  log(porWhisper ? 'Voz lista: una sola toma, alineada con Whisper (tiempo exacto de cada palabra).' : 'Voz lista: una sola toma, cortada por sus pausas.');
}
// La voz de una escena: la ya grabada; si no, Google para esa escena; si no, Edge (para que el video nunca quede mudo).
async function voz(texto, n) {
  if (vocesListas.has(n)) return vocesListas.get(n);
  const r0 = await vozNueva(texto, n);
  if (r0) vocesListas.set(n, r0); // si hay que volver a dibujar la escena, no se graba otra vez
  return r0;
}
async function vozNueva(texto, n) {
  const dicho = paraVoz(texto);
  const r = googleAgotada ? { ok: false, motivo: googleAgotada } : await llamar('render_voz', { texto: dicho });
  if (r.ok && r.audio) {
    const w = await pcmAWav(r.audio, `voz${n}`);
    return { ...w, palabras: await alinear(w.f, dicho, n), dicho };
  }
  if (r.codigo === 'voz_dia') googleAgotada = r.motivo || 'se acabó el cupo de hoy';
  const e = await vozEdge(dicho, n);
  if (e) { if (!avisos.some((x) => x.startsWith('Voz'))) avisos.push('Voz: Google no respondió (' + (r.motivo || 'sin respuesta') + '); en esas tomas se usó la voz de respaldo.'); return { ...e, dicho }; }
  if (!avisos.some((x) => x.startsWith('Sin voz'))) avisos.push('Sin voz con IA: ' + (r.motivo || 'no respondió') + ' El video quedó con textos y subtítulos.');
  return null;
}

/* ---------- Subtítulos palabra por palabra (ASS) ----------
   Trozos de 1 a 3 palabras (cortando en comas y puntos); la palabra que se está diciendo se pinta del color de acento
   y crece un poco; cada trozo entra con un "salto". Los tiempos son exactos con Whisper (voz de Google) o con Edge;
   si no hay, se reparten donde la voz habla (según sus silencios). */
const normal = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
async function tiemposPalabras(v, texto) {
  const tokens = limpio(texto).split(' ').filter(Boolean);
  const res = tokens.map((t) => ({ txt: t, a: null, b: null }));
  if (v && v.palabras) {
    const { t, bien } = tiemposDe(tokens, v.palabras);
    if (bien) t.forEach((x, k) => { res[k].a = x.a; res[k].b = x.b; });
  }
  if (res.every((r) => r.a == null)) {
    // Sin tiempos: se reparten las palabras solo donde la voz habla (saltando silencios), según lo largo de cada una.
    const dur = v ? v.dur : Math.max(1, tokens.length * 0.35);
    const tramos = v ? await tramosVoz(v.f, v.dur) : [[0, dur]];
    const habla = tramos.reduce((x, [a, b]) => x + (b - a), 0) || dur;
    const enReal = (h) => { let r = h; for (const [a, b] of tramos) { if (r <= b - a) return a + r; r -= b - a; } return tramos[tramos.length - 1][1]; };
    const peso = (x) => normal(x).length + 1.5 + (/[.,;:!?…]$/.test(x) ? 2 : 0);
    const total = res.reduce((x, r) => x + peso(r.txt), 0) || 1;
    let h = 0;
    res.forEach((r) => { r.a = enReal(h); h += (habla * peso(r.txt)) / total; r.b = enReal(h); });
  } else {
    // Las que no se emparejaron toman el tiempo entre sus vecinas.
    for (let k = 0; k < res.length; k++) {
      if (res[k].a != null) continue;
      const antes = res.slice(0, k).reverse().find((r) => r.a != null), despues = res.slice(k + 1).find((r) => r.a != null);
      res[k].a = antes ? antes.b : (despues ? Math.max(0, despues.a - 0.25) : 0);
      res[k].b = despues ? Math.max(res[k].a + 0.05, despues.a) : res[k].a + 0.3;
    }
  }
  return res;
}
const tiempoAss = (s) => { s = Math.max(0, s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return `${h}:${String(m).padStart(2, '0')}:${x.toFixed(2).padStart(5, '0')}`; };
const textoAss = (t) => limpio(t).replace(/\\/g, '/').replace(/[{}]/g, (c) => (c === '{' ? '(' : ')'));
const colorTag = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '')) || [0, 'FFFFFF']; return `&H${m[1].slice(4, 6)}${m[1].slice(2, 4)}${m[1].slice(0, 2)}&`.toUpperCase(); };
const colorAss = (hex, alfa = '00') => { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '')) || [0, '000000']; return `&H${alfa}${m[1].slice(4, 6)}${m[1].slice(2, 4)}${m[1].slice(0, 2)}`.toUpperCase(); };
function eventosSubtitulos(palabras, desde) {
  const trozos = [];
  let act = [];
  palabras.forEach((p, k) => {
    act.push(p);
    const fin = /[.,;:!?…]$/.test(p.txt) || act.length >= 3 || act.map((x) => x.txt).join(' ').length >= 16 || k === palabras.length - 1;
    if (fin) { trozos.push(act); act = []; }
  });
  const ev = [];
  trozos.forEach((t, i) => {
    const ini = t[0].a, fin = i + 1 < trozos.length ? Math.min(trozos[i + 1][0].a, t[t.length - 1].b + 0.6) : t[t.length - 1].b + 0.35;
    t.forEach((p, k) => {
      const a = k === 0 ? ini : p.a, b = k + 1 < t.length ? t[k + 1].a : fin;
      if (b - a < 0.02) return;
      const txt = t.map((x, m) => (m === k ? `{\\c${colorTag(ACENTO)}\\fscx112\\fscy112}${textoAss(x.txt)}{\\c&HFFFFFF&\\fscx100\\fscy100}` : textoAss(x.txt))).join(' ');
      const salto = k === 0 ? '{\\fscx78\\fscy78\\t(0,110,\\fscx106\\fscy106)\\t(110,190,\\fscx100\\fscy100)}' : '';
      ev.push(`Dialogue: 1,${tiempoAss(desde + a)},${tiempoAss(desde + b)},Sub,,0,0,0,,${salto}${txt}`);
    });
  });
  return ev;
}
function archivoAss(eventos, colorTitulo) {
  const f = path.join(dir, 'textos.ass');
  const negrita = -1;
  fs.writeFileSync(f, ['[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${ANCHO}`, `PlayResY: ${ALTO}`, 'WrapStyle: 0', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Sub,${LETRA.nombre},88,&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,${negrita},0,0,0,100,100,0,0,1,7,3,2,60,60,540,1`,
    `Style: Titulo,${LETRA.nombre},66,&H00FFFFFF,&H00FFFFFF,${colorAss(colorTitulo)},${colorAss(colorTitulo)},${negrita},0,0,0,100,100,0,0,3,16,0,8,90,90,200,1`,
    '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text', ...eventos].join('\n') + '\n');
  return f;
}
const SALIDA = ['-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2'];
const AJUSTE = `scale=${ANCHO}:${ALTO}:force_original_aspect_ratio=increase,crop=${ANCHO}:${ALTO},setsar=1`;
const AUDIO = 'aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo';
const COLOR = 'eq=contrast=1.05:saturation=1.12,unsharp=5:5:0.35:5:5:0';
// Voz de estudio: sin retumbe, sin "eses" chillonas y pareja (compresor suave).
const LIMPIAR_VOZ = 'highpass=f=75,deesser=i=0.35,acompressor=threshold=0.1:ratio=2.5:attack=8:release=150:makeup=1.6';

// Una toma: sus imágenes (uno o varios clips/fotos cortos, ritmo de Reel; las fotos con un acercamiento suave),
// sus textos, la voz y el sonido original.
/* ---------- Sello del logo (arriba a la derecha) ----------
   Un logo de 190 px deja ilegible la letra pequeña que trae debajo (p. ej. "MANTENIMIENTO CALI"). Se arma una tarjeta
   blanca de esquinas redondas con sombra suave: a la izquierda la figura del logo (si debajo trae su nombre en letra
   pequeña, se recorta para no repetirlo) y a la derecha el nombre de la empresa en letra gruesa que sí se lee en el celular.
   Si el logo es claro (hecho para fondo oscuro), la tarjeta es oscura y la letra blanca. Si algo falla, el logo de siempre. */
let SELLO = '';
async function selloLogo(logo, nombre) {
  try {
    const W = 400, raw = path.join(dir, 'logo.rgba');
    await ffmpeg(['-i', logo, '-vf', `scale=${W}:-2:flags=lanczos,format=rgba`, '-frames:v', '1', '-f', 'rawvideo', raw]);
    const px = fs.readFileSync(raw), H = Math.floor(px.length / (W * 4));
    if (H < 20) return '';
    // Con fondo transparente, tinta = lo que no es transparente; con fondo sólido (JPG), lo que no es casi blanco.
    let transp = 0; for (let o = 3; o < px.length; o += 4) if (px[o] < 30) transp++;
    const tinta = transp > W * H * 0.1 ? (o) => px[o + 3] > 70 : (o) => !(px[o] > 232 && px[o + 1] > 232 && px[o + 2] > 232);
    const fila = new Array(H).fill(0);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (tinta((y * W + x) * 4)) fila[y]++;
    const conTinta = (y) => fila[y] > 1;
    let t0 = 0; while (t0 < H && !conTinta(t0)) t0++;
    let b0 = H - 1; while (b0 > t0 && !conTinta(b0)) b0--;
    if (b0 - t0 < 10) return '';
    // ¿Trae el nombre en letra pequeña debajo? Primer hueco vacío en la mitad de abajo, con poca altura de tinta debajo.
    let corte = b0, hueco = 0;
    for (let y = t0 + Math.round((b0 - t0) * 0.5); y <= b0; y++) {
      if (!conTinta(y)) { hueco++; continue; }
      if (hueco >= Math.max(2, (b0 - t0) * 0.02)) { corte = y - hueco - 1; break; }
      hueco = 0;
    }
    // Debajo del corte solo hay renglones finos (raya y letra pequeña): menos del 25 % de la altura con tinta.
    let filasAbajo = 0; for (let y = corte + 1; y <= b0; y++) if (conTinta(y)) filasAbajo++;
    const recortado = !!limpio(nombre) && corte < b0 && filasAbajo < (b0 - t0) * 0.25;
    const y1 = recortado ? corte : b0;
    // Columnas con tinta de la figura (para no dejar aire a los lados) y su color (para la letra del nombre).
    let x0 = W, x1 = 0, r = 0, g = 0, b = 0, k = 0;
    for (let y = t0; y <= y1; y++) for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4; if (!tinta(o)) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; r += px[o]; g += px[o + 1]; b += px[o + 2]; k++;
    }
    if (!k || x1 - x0 < 8) return '';
    r = Math.round(r / k); g = Math.round(g / k); b = Math.round(b / k);
    const claro = 0.299 * r + 0.587 * g + 0.114 * b > 185;
    const hex = (v) => v.toString(16).padStart(2, '0');
    const colorLetra = claro ? 'white' : (0.299 * r + 0.587 * g + 0.114 * b < 150 ? `0x${hex(r)}${hex(g)}${hex(b)}` : '0x1d2433');
    const fondo = claro ? '0x15181e' : 'white';
    // Medidas (en el video de 1080 px de ancho).
    const AF = 104, P = 16, SEP = 16, R = 22;
    const prop = (x1 - x0 + 1) / (y1 - t0 + 1);
    const wF = Math.max(30, Math.min(230, Math.round(prop * AF))), hF = Math.max(30, Math.min(AF, Math.round(wF / prop)));
    const lineas = recortado ? renglones(String(nombre).replace(/([a-záéíóúñ])([A-ZÁÉÍÓÚÑ])/g, '$1 $2').toUpperCase(), 14, 2) : []; // "MantenimientoCali" → MANTENIMIENTO / CALI
    const anchoTexto = 260;
    const larga = Math.max(0, ...lineas.map((l) => l.length));
    const tam = larga ? Math.max(20, Math.min(36, Math.floor(anchoTexto / (larga * (LETRA.nombre === 'Poppins' ? 0.72 : 0.74))))) : 0;
    const altoTexto = lineas.length ? Math.round(tam * 1.18) * lineas.length : 0;
    const wTxt = larga ? Math.min(anchoTexto, Math.ceil(larga * tam * 0.74)) : 0;
    const CW = P + wF + (lineas.length ? SEP + wTxt : 0) + P + 4, CH = Math.max(AF, altoTexto) + P * 2;
    const fuente = LETRA.nombre === 'Poppins' ? path.join(LETRA.dir, 'Poppins-Bold.ttf') : FUENTE;
    const textos2 = lineas.map((l, i) => {
      const f = path.join(dir, `sello${i}.txt`); fs.writeFileSync(f, l);
      return `drawtext=fontfile=${fuente}:textfile=${f}:expansion=none:fontcolor=${colorLetra}:fontsize=${tam}:x=${P + wF + SEP}:y=${Math.round((CH - altoTexto) / 2 + i * tam * 1.18 + tam * 0.06)}`;
    });
    const esquina = `if(gt(abs(X-W/2),W/2-${R})*gt(abs(Y-H/2),H/2-${R}),if(lte(hypot(abs(X-W/2)-(W/2-${R}),abs(Y-H/2)-(H/2-${R})),${R}),${claro ? 215 : 255},0),${claro ? 215 : 255})`;
    const salida = path.join(dir, 'sello.png');
    await ffmpeg(['-f', 'lavfi', '-i', `color=c=${fondo}:s=${CW}x${CH}`, '-i', logo, '-filter_complex', [
      `[0:v]format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${esquina}'${textos2.length ? ',' + textos2.join(',') : ''}[tarjeta]`,
      `[1:v]scale=${W}:-2:flags=lanczos,format=rgba,crop=${x1 - x0 + 1}:${y1 - t0 + 1}:${x0}:${t0},scale=${wF}:${hF}:flags=lanczos[fig]`,
      `[tarjeta][fig]overlay=${P}:${Math.round((CH - hF) / 2)}[t2]`,
      `[t2]split[a][s0]`, `[s0]colorchannelmixer=rr=0:gg=0:bb=0:aa=0.32,pad=iw+28:ih+28:14:14:color=black@0,boxblur=9:2[sombra]`,
      `[sombra][a]overlay=14:10,format=rgba[sello]`].join(';'), '-map', '[sello]', '-frames:v', '1', salida]);
    log(`Logo: tarjeta ${CW}x${CH}${recortado ? ' (se recortó el nombre pequeño del logo y se escribió grande)' : ''}.`);
    return salida;
  } catch (e) { log('No se pudo armar la tarjeta del logo; va el logo solo.', e.message); return ''; }
}

// Movimiento de cámara sobre una imagen: cada toma se mueve distinto para que nada se quede quieto ni se vea igual.
function movimiento(mov, seg) {
  const N = Math.max(2, Math.round(seg * FPS)), p = `min(on/${N},1)`, cx = 'iw/2-(iw/zoom/2)', cy = 'ih/2-(ih/zoom/2)';
  const M = { acercar: [`1+0.20*${p}`, cx, cy], alejar: [`1.22-0.20*${p}`, cx, cy], izquierda: ['1.18', `(iw-iw/zoom)*(1-${p})`, cy], derecha: ['1.18', `(iw-iw/zoom)*${p}`, cy],
    arriba: ['1.18', cx, `(ih-ih/zoom)*(1-${p})`], abajo: ['1.18', cx, `(ih-ih/zoom)*${p}`], diagonal: [`1.08+0.14*${p}`, `(iw-iw/zoom)*${p}`, `(ih-ih/zoom)*(1-${p})`],
    golpe: [`if(lt(on,8),1.32-0.028*on,1.096+0.10*${p})`, cx, cy] };
  const [z, x, y] = M[mov] || M.acercar;
  // Se agranda antes de mover: así el movimiento no tiembla.
  return `,scale=${ANCHO * 1.5}:${ALTO * 1.5}:flags=bicubic,zoompan=z='${z}':x='${x}':y='${y}':d=1:s=${ANCHO}x${ALTO}:fps=${FPS},eq=saturation=0.92,noise=alls=6:allf=t`;
}
const MOVS = ['acercar', 'derecha', 'alejar', 'arriba', 'diagonal', 'izquierda', 'abajo'];
async function toma(e, i, receta, archivos, logo, intento = 0) {
  const v = receta.voz && e.voz ? await voz(e.voz, i) : null;
  // Un poco de aire al final para la transición (la voz empieza a los 0,2 s).
  // Con voz, la escena dura lo que dura su voz (más un respiro para la transición): así el video nunca se queda callado.
  const dur = Math.min(40, v ? Math.max(2.2, v.dur + 0.2 + TRANSICION + 0.25) : e.seg);
  let vis = e.usarAnim ? [] : (e.clips && e.clips.length ? e.clips : e.archivo ? [e.archivo] : []).map((c) => ({ ...c, a: archivos.get(c.url) })).filter((c) => c.a);
  // Escena animada en 3D: la dibuja animado.mjs con Chrome, del largo exacto de la escena (ya con su título adentro).
  let animada = false;
  if (!vis.length && e.anim && ANIM && ANIM.chromeDisponible()) {
    // Si el plano de la escena falla, se intenta otra vez con un plano sencillo y seguro (mismo título) antes de dejar color.
    const planos = [ANIM.normalizarAnim(e.anim, i, receta.escenas.length, e.texto), ANIM.normalizarAnim({ titulo: e.anim.titulo, estilo: e.anim.estilo, semilla: e.anim.semilla, ...(e.anim.plantilla === 'festejo' ? { plantilla: 'festejo', tema: e.anim.tema, vista: (e.anim.vista || 0) + 1, mascota: 'ninguna' } : {}) }, i, receta.escenas.length, e.texto)];
    for (let p = 0; p < planos.length && !animada; p++) {
      try {
        const fa = path.join(dir, `anim${String(i).padStart(2, '0')}-${intento}-${p}.mp4`);
        const rev = await ANIM.filmarEscena({ anim: planos[p], dur, colores: coloresMascota(receta), salida: fa, letraDir: LETRA.dir, fps: FPS });
        if (rev && rev.avisos && rev.avisos.length) log(`Escena ${i + 1}: revisión automática → ${rev.avisos.join(', ')}.`);
        if (p) log(`Escena ${i + 1}: se dibujó con el plano sencillo.`);
        vis = [{ tipo: 'video/mp4', a: { f: fa, audio: false }, animada: true }];
        animada = true;
      } catch (err) {
        log(`No se pudo dibujar la escena animada ${i + 1}${p ? ' (plano sencillo)' : ''}:`, err.message);
      }
    }
    if (animada ? sinDibujo.delete(i) : !sinDibujo.has(i) && sinDibujo.add(i)) {
      const k = avisos.findIndex((x) => x.startsWith('Animación')); if (k >= 0) avisos.splice(k, 1);
      if (sinDibujo.size) avisos.push(sinDibujo.size === 1 ? 'Animación: una escena no se pudo dibujar y quedó con fondo de color.' : `Animación: ${sinDibujo.size} escenas no se pudieron dibujar y quedaron con fondo de color.`);
    }
  }
  const ent = [], fil = [];
  let n = 0;
  const parte = vis.length ? dur / vis.length : dur;
  if (!vis.length) {
    ent.push('-f', 'lavfi', '-t', String(dur), '-i', `color=c=${receta.color.replace('#', '0x')}:s=${ANCHO}x${ALTO}:r=${FPS}`);
    fil.push(`[0:v]format=yuv420p[c0]`); n = 1;
  } else {
    vis.forEach((c, j) => {
      const foto = /^image\//.test(c.tipo);
      if (foto) ent.push('-loop', '1', '-framerate', String(FPS), '-t', parte.toFixed(3), '-i', c.a.f);
      else ent.push('-stream_loop', '-1', '-t', parte.toFixed(3), '-i', c.a.f);
      const zoom = foto ? movimiento(c.mov || MOVS[(i * 2 + j) % MOVS.length], parte) : '';
      // Color parejo entre tomas de distinto origen: un poco más de contraste, color y nitidez (como un filtro de Reels).
      fil.push(`[${j}:v]${AJUSTE}${zoom},fps=${FPS},${c.animada ? '' : COLOR + ','}format=yuv420p,trim=duration=${parte.toFixed(3)},setpts=PTS-STARTPTS[c${j}]`);
    });
    n = vis.length;
  }
  const iClip = 0;
  // Los títulos y subtítulos se ponen al final, sobre todo el video (animados y al ritmo de la voz).
  const cadena = vis.length > 1 ? `${vis.map((_c, j) => `[c${j}]`).join('')}concat=n=${vis.length}:v=1:a=0` : '[c0]null';
  fil.push(cadena + '[base]');
  let vid = '[base]';
  if (logo && SELLO) { ent.push('-loop', '1', '-i', SELLO); fil.push(`${vid}[${n++}:v]overlay=W-w-22:26:shortest=1[conlogo]`); vid = '[conlogo]'; }
  else if (logo) { ent.push('-loop', '1', '-i', logo); const il = n++; // Sin marco: un brillo blanco suave alrededor de la forma del logo (se lee sobre tomas oscuras o claras).
    fil.push(`[${il}:v]scale='min(190,iw*1.5)':-2:flags=lanczos,format=rgba,pad=iw+28:ih+28:14:14:color=black@0,split=3[lgA][lgB][lgC]`,
      `[lgB]lutrgb=r=255:g=255:b=255,boxblur=4:1[h1]`, `[lgC]lutrgb=r=255:g=255:b=255,boxblur=10:1[h2]`, `[h2][h1]overlay[halo]`,
      `[halo][lgA]overlay=0:0[lg]`, `${vid}[lg]overlay=W-w-24:30:shortest=1[conlogo]`); vid = '[conlogo]'; }
  // Audio: sonido original (más bajito si hay voz) o silencio, más la voz.
  const uno = vis.length === 1 && !/^image\//.test(vis[0].tipo) ? vis[0].a : null;
  if (uno && uno.audio && receta.audioOriginal) fil.push(`[${iClip}:a]atrim=0:${dur},asetpts=PTS-STARTPTS,volume=${v ? 0.25 : 1},${AUDIO}[ao]`);
  else { ent.push('-f', 'lavfi', '-t', String(dur), '-i', 'anullsrc=r=44100:cl=stereo'); fil.push(`[${n++}:a]${AUDIO}[ao]`); }
  let aud = '[ao]';
  if (v) { ent.push('-i', v.f); fil.push(`[${n++}:a]${LIMPIAR_VOZ},adelay=200|200,${AUDIO},apad[av]`, `[ao][av]amix=inputs=2:duration=first:normalize=0[amez]`); aud = '[amez]'; }
  const f = path.join(dir, `toma${String(i).padStart(2, '0')}.mp4`);
  await ffmpeg([...ent, '-filter_complex', fil.join(';'), '-map', vid, '-map', aud, '-t', String(dur), ...SALIDA, f]);
  return { f, v, texto: animada ? '' : e.texto, dicho: v ? v.dicho : paraVoz(e.voz || ''), animada, i };
}
// Cierre: tarjeta corta con el logo (tal cual, sin marco y sin agrandarlo de más para que se vea nítido), el nombre, el WhatsApp y la red.
// La voz invita a escribir, salvo que la voz de la última escena ya lo haya dicho (eso lo decide el gestor).
// Un color oscuro de la marca para letras sobre blanco (si la marca es muy clara, gris oscuro).
function colorSobreBlanco(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return '0x222222';
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) < 150 ? '0x' + m[1] : '0x222222';
}
async function cierre(receta, logo) {
  const c = receta.cierre || {};
  if (!c.titulo && !c.texto && !c.whatsapp && !logo) return null;
  const v = receta.voz && c.voz ? await voz(c.voz, 'cierre') : null;
  const dur = Math.max(c.texto ? 3.5 : 2.8, v ? v.dur + 0.6 : 0);
  // Fondo blanco: el logo se ve nítido y con sus colores de verdad (casi todos los logos se hacen para fondo blanco).
  const marca = colorSobreBlanco(receta.color);
  const ent = ['-f', 'lavfi', '-t', String(dur), '-i', `color=c=white:s=${ANCHO}x${ALTO}:r=${FPS}`];
  const fil = [];
  let n = 1, vid = '[0:v]';
  if (logo) { ent.push('-loop', '1', '-i', logo); fil.push(`[${n++}:v]scale='min(520,iw*1.5)':-2:flags=lanczos,format=rgba[lg]`, `[0:v][lg]overlay=(W-w)/2:H*0.43-h:shortest=1[cl]`); vid = '[cl]'; }
  const d = [
    ...textos(renglones(c.titulo, 20, 2), { tam: 84, y: 'h*0.50', caja: 'white@0', color: marca }),
    ...(c.whatsapp ? textos([limpio(c.whatsapp)], { tam: 64, y: 'h*0.62', caja: marca + '@1' }) : []),
    ...(c.red ? textos([limpio(c.red)], { tam: 50, y: 'h*0.695', caja: 'white@0', color: '0x444444' }) : []),
    ...(c.texto ? textos(renglones(c.texto, 26, 3), { tam: 48, y: 'h*0.77', caja: 'white@0', color: '0x333333' }) : []),
  ];
  fil.push(`${vid}format=yuv420p${d.length ? ',' + d.join(',') : ''},fade=t=in:st=0:d=0.35[v]`);
  ent.push('-f', 'lavfi', '-t', String(dur), '-i', 'anullsrc=r=44100:cl=stereo'); fil.push(`[${n++}:a]${AUDIO}[ao]`);
  let aud = '[ao]';
  if (v) { ent.push('-i', v.f); fil.push(`[${n++}:a]${LIMPIAR_VOZ},adelay=300|300,${AUDIO},apad[av]`, `[ao][av]amix=inputs=2:duration=first:normalize=0[amez]`); aud = '[amez]'; }
  const f = path.join(dir, 'zz-cierre.mp4');
  await ffmpeg([...ent, '-filter_complex', fil.join(';'), '-map', '[v]', '-map', aud, '-t', String(dur), ...SALIDA, f]);
  return { f, cierre: true };
}

/* ---------- Unir con transiciones ----------
   Cada cambio de toma lleva una transición corta (deslizar, subir, destello, acercar) y un "whoosh" suave. Si FFmpeg
   no pudiera hacerlo, se unen con corte directo (igual queda bien). Devuelve en qué segundo empieza cada toma. */
const TIPOS_TRANSICION = ['smoothleft', 'zoomin', 'smoothup', 'fadewhite', 'slideleft', 'circleopen', 'slideup', 'hblur', 'smoothdown', 'diagtl', 'radial', 'smoothright'];
const giroTransicion = Math.floor(Math.random() * TIPOS_TRANSICION.length); // cada video arranca en una distinta
async function unir(partes) {
  const durs = [];
  for (const p of partes) durs.push((await sonda(p.f)).dur);
  const base = path.join(dir, 'base.mp4');
  const inicios = [];
  if (partes.length > 1) {
    try {
      const ent = partes.flatMap((p) => ['-i', p.f]), fil = [];
      partes.forEach((_p, k) => fil.push(`[${k}:v]settb=AVTB,fps=${FPS},format=yuv420p[v${k}]`, `[${k}:a]${AUDIO}[a${k}]`));
      let v = '[v0]', a = '[a0]', t = durs[0];
      inicios.push(0);
      for (let k = 1; k < partes.length; k++) {
        const off = t - TRANSICION;
        inicios.push(off);
        const tipo = partes[k].cierre ? 'fade' : TIPOS_TRANSICION[(giroTransicion + k - 1) % TIPOS_TRANSICION.length];
        fil.push(`${v}[v${k}]xfade=transition=${tipo}:duration=${TRANSICION}:offset=${off.toFixed(3)}[x${k}]`, `${a}[a${k}]acrossfade=d=${TRANSICION}:c1=tri:c2=tri[y${k}]`);
        v = `[x${k}]`; a = `[y${k}]`; t = off + durs[k];
      }
      await ffmpeg([...ent, '-filter_complex', fil.join(';'), '-map', v, '-map', a, ...SALIDA, base]);
      return { base, inicios, cortes: inicios.slice(1) };
    } catch (e) { log('Transiciones no disponibles; se une con corte directo.', e.message); inicios.length = 0; }
  }
  let t = 0;
  for (const d of durs) { inicios.push(t); t += d; }
  const lista = path.join(dir, 'lista.txt');
  fs.writeFileSync(lista, partes.map((p) => `file '${p.f}'`).join('\n'));
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', lista, '-c', 'copy', base]);
  return { base, inicios, cortes: [] };
}
// "Whoosh" suave hecho con ruido filtrado (sin archivos de sonido con derechos).
async function whoosh() {
  const f = path.join(dir, 'whoosh.wav');
  await ffmpeg(['-f', 'lavfi', '-i', 'anoisesrc=d=0.45:c=pink:a=0.6', '-af', 'highpass=f=500,lowpass=f=5000,afade=t=in:d=0.18,afade=t=out:st=0.18:d=0.27,volume=0.28', '-ar', '44100', '-ac', '2', f]);
  return f;
}
// "Golpe" grave suave bajo el gancho del comienzo (como en los Reels profesionales), hecho con una onda que baja de tono.
async function golpe() {
  const f = path.join(dir, 'golpe.wav');
  await ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.55*sin(2*PI*(95-45*t)*t)*exp(-5*t)+0.22*sin(2*PI*(190-90*t)*t)*exp(-7*t)':d=0.8:s=44100", '-af', 'afade=t=in:d=0.01,volume=0.6', '-ar', '44100', '-ac', '2', f]);
  return f;
}

// Colores de la mascota: camisa del color de la marca (si es muy clara, azul) y gorra en su tono oscuro.
function coloresMascota(receta) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(receta.color || ''));
  const n = m ? parseInt(m[1], 16) : 0x2f6fe0, luz = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  const gorra = colorSobreBlanco(receta.color).replace('0x', '#');
  return { camisa: m && luz < 200 ? '#' + m[1] : '#2f6fe0', gorra: gorra === '#222222' ? '#1b2a6b' : gorra };
}
// Revisión final con IA: fotos de cada escena del video terminado (2 de las animadas: a mitad y casi al final).
async function revisarVideo(final, inicios, partes, dur) {
  const fotos = [], escenas = [];
  for (let k = 0; k < partes.length; k++) {
    const p = partes[k];
    if (p.cierre) continue;
    const ini = inicios[k] || 0, fin = k + 1 < inicios.length ? inicios[k + 1] : dur, e = receta.escenas[k] || {};
    for (const x of p.animada ? [0.45, 0.85] : [0.5]) {
      const f = path.join(dir, `revision-${k}-${Math.round(x * 100)}.jpg`);
      try {
        await ffmpeg(['-ss', (ini + (fin - ini) * x).toFixed(2), '-i', final, '-frames:v', '1', '-vf', 'scale=360:640', '-q:v', '6', f]);
        fotos.push({ n: k, b64: fs.readFileSync(f).toString('base64') });
      } catch (_e) { /* sin foto de ese momento */ }
    }
    escenas.push({ n: k, tipo: p.animada ? 'animada' : (e.clips && e.clips.length) || e.archivo ? 'toma real' : 'fondo de color', titulo: e.texto || '', voz: String(e.voz || '').slice(0, 160),
      se_ve: String(e.se_ve || '').slice(0, 160), plan: p.animada && e.anim ? `${e.anim.plantilla}, ${e.anim.equipo}, ${e.anim.pieza}, ${e.anim.accion}` : '' });
  }
  if (!fotos.length) return [];
  log('Revisando el video terminado con la IA…');
  const r = await llamar('render_revisar', { fotos: fotos.slice(0, 20), escenas });
  if (!r.ok) { log('No se pudo revisar con la IA:', r.motivo || ''); return []; }
  const malas = (Array.isArray(r.escenas) ? r.escenas : []).filter((x) => x && x.grave && Number.isInteger(x.n) && x.n >= 0 && x.n < partes.length)
    .map((x) => ({ n: x.n, problema: String(x.problema || 'se ve raro').slice(0, 160) }));
  log(malas.length ? `La IA vio ${malas.length} escena(s) por mejorar.` : 'Revisión de la IA: todo se ve bien.');
  return malas;
}
// Une las tomas, pone títulos, subtítulos, barra, whoosh, música y volumen parejo. Devuelve el archivo final.
async function ensamblar(partes, c, vuelta) {
  log('Uniendo con transiciones…');
  const { base, inicios, cortes } = await unir(partes);
  const { dur } = await sonda(base);
  // Títulos animados y subtítulos palabra por palabra, sobre todo el video.
  const eventos = [];
  for (let k = 0; k < partes.length; k++) {
    const p = partes[k];
    if (p.cierre) continue;
    const ini = inicios[k] || 0, fin = (k + 1 < inicios.length ? inicios[k + 1] + TRANSICION : dur);
    if (p.texto) eventos.push(`Dialogue: 0,${tiempoAss(ini + 0.05)},${tiempoAss(fin - 0.05)},Titulo,,0,0,0,,{\\fad(120,150)\\fscx70\\fscy70\\t(0,170,\\fscx104\\fscy104)\\t(170,260,\\fscx100\\fscy100)}${textoAss(p.texto)}`);
    if (receta.subtitulos && p.dicho) eventos.push(...eventosSubtitulos(await tiemposPalabras(p.v, p.dicho), ini + (p.v ? 0.2 : 0)));
  }
  const ass = archivoAss(eventos, colorSobreBlanco(receta.color).replace('0x', '#'));
  const durCuerpo = c ? (inicios[inicios.length - 1] || dur) : dur;
  const final = path.join(dir, `final-${vuelta}.mp4`);
  const ent = ['-i', base], fil = [];
  // Video: textos + barra de progreso (se llena de izquierda a derecha hasta el cierre).
  const fuentes = `:fontsdir=${LETRA.dir.replace(/:/g, '\\:')}`;
  fil.push(`[0:v]subtitles=${ass.replace(/:/g, '\\:')}${fuentes}[vt]`, // (si falla, se cambia por "null" abajo)
    `color=c=${ACENTO.replace('#', '0x')}:s=${ANCHO}x12:r=${FPS}:d=${dur.toFixed(2)}[barra]`,
    `[vt][barra]overlay=x='-w+w*min(t/${durCuerpo.toFixed(2)},1)':y=H-12:shortest=1:enable='lt(t,${durCuerpo.toFixed(2)})'[v]`);
  // Audio: voces + "whoosh" en cada transición + música que baja cuando habla la voz.
  let n = 1, aud = '[0:a]';
  fil.push(`[0:a]${AUDIO}[a0]`); aud = '[a0]';
  if (cortes.length) {
    const w = await whoosh();
    ent.push('-i', w);
    const iw = n++;
    fil.push(`[${iw}:a]asplit=${cortes.length}${cortes.map((_x, k) => `[w${k}]`).join('')}`);
    cortes.forEach((t, k) => fil.push(`[w${k}]adelay=${Math.max(0, Math.round((t - 0.12) * 1000))}:all=1[wd${k}]`));
    fil.push(`${aud}${cortes.map((_x, k) => `[wd${k}]`).join('')}amix=inputs=${cortes.length + 1}:duration=first:normalize=0[aw]`);
    aud = '[aw]';
  }
  let mus = null;
  if (receta.musica) {
    log('Poniendo la música…');
    try {
      if (receta.musica.libreria) {
        // Música incluida: se compone aquí mismo (musica.mjs), del largo justo del video.
        const M = await import('./musica.mjs');
        mus = path.join(dir, 'musica.wav');
        fs.writeFileSync(mus, M.aWav(M.sintetizar(receta.musica.libreria, dur + 1, { semilla: Math.floor(dur * 1000) })));
      } else mus = await bajar(receta.musica.url, 'musica.audio');
    } catch (e) { log('Sin música:', e.message); if (!avisos.some((x) => x.startsWith('Música'))) avisos.push('Música: no se pudo poner en este video.'); mus = null; }
  }
  if (mus) {
    ent.push('-stream_loop', '-1', '-i', mus);
    const im = n++;
    const vol = Math.min(1, Math.max(0.05, Number(receta.musica.volumen) || 0.18)) * 1.6;
    fil.push(`${aud}asplit=2[av][sc]`,
      `[${im}:a]volume=${vol.toFixed(2)},${AUDIO},afade=t=in:d=0.6,afade=t=out:st=${Math.max(0, dur - 1.8).toFixed(2)}:d=1.8[m0]`,
      `[m0][sc]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=450:makeup=1[md]`,
      `[av][md]amix=inputs=2:duration=first:normalize=0[am]`);
    aud = '[am]';
  }
  try {
    const g = await golpe();
    ent.push('-i', g);
    const ig = n++;
    fil.push(`[${ig}:a]${AUDIO}[gp]`, `${aud}[gp]amix=inputs=2:duration=first:normalize=0[ag]`);
    aud = '[ag]';
  } catch (e) { log('Sin golpe de inicio:', e.message); }
  // Volumen parejo al estándar de TikTok, Reels y YouTube (−14 LUFS, sin saturar).
  fil.push(`${aud}loudnorm=I=-14:TP=-1.5:LRA=11,${AUDIO}[afin]`);
  aud = '[afin]';
  const salida = (f) => [...ent, '-filter_complex', f.join(';'), '-map', '[v]', '-map', aud, '-t', dur.toFixed(2), ...SALIDA, '-movflags', '+faststart', final];
  try {
    await ffmpeg(salida(fil));
  } catch (e) {
    // Plan B: sin textos animados (por si la letra o libass fallaran), con todo lo demás; plan C: solo unido.
    log('Textos animados no disponibles:', e.message);
    avisos.push('No se pudieron poner los títulos y subtítulos animados en este video.');
    try { await ffmpeg(salida([`[0:v]null[vt]`, ...fil.slice(1)])); } catch (e2) { log('Sin barra ni música:', e2.message); await ffmpeg(['-i', base, '-c', 'copy', '-movflags', '+faststart', final]); }
  }
  return { final, dur, inicios };
}

async function principal() {
  if (!URL_FUNCION || !TRABAJO || !TOKEN) throw new Error('Faltan los datos del pedido (URL_FUNCION, TRABAJO, TOKEN).');
  if (!FUENTE) throw new Error('No está la fuente DejaVu Sans (fonts-dejavu-core).');
  log('Tomando el pedido…');
  const tomado = await llamar('render_tomar');
  receta = tomado.receta;
  const { subida } = tomado;
  if (receta.pruebaVoz) return await probarVoz(tomado.subidas);
  await prepararLetra();
  // Videos sin grabar: las escenas sin clip se llenan con stock gratis (Pixabay o Pexels) o con video hecho por IA (Veo).
  const extras = [];
  const sinClip = receta.escenas.filter((e) => !e.archivo);
  // Dibujo gratis de una escena. También reemplaza las escenas que fallan en el video de pago.
  const dibujar = async (e, n, corregir = '') => {
    log(`Dibujando la escena ${n + 1} con IA…`);
    const r = await llamar('render_imagen', { prompt: e.prompt_img || e.prompt || e.se_ve || e.texto, n, referencia: receta.refIlustrado || '', ...(corregir ? { corregir } : {}) });
    if (!r.ok) { if (!avisos.some((x) => x.startsWith('Dibujo con IA'))) avisos.push('Dibujo con IA: ' + (r.motivo || 'no respondió') + ' Esa escena va con dibujos animados.'); return false; }
    e.archivo = { url: r.url, tipo: r.tipo }; e.ilustrada = r.ruta; extras.push(r.ruta);
    if (!receta.refIlustrado) try {
      const g = path.join(dir, 'referencia.jpg'); await ffmpeg(['-i', await bajar(r.url, 'referencia.img'), '-vf', 'scale=288:-2', '-q:v', '4', g]); receta.refIlustrado = fs.readFileSync(g).toString('base64');
    } catch (err) { log('Sin imagen de referencia:', err.message); }
    return true;
  };
  if (receta.origen === 'stock') {
    // El gestor ya eligió las tomas de stock (la IA miró las miniaturas). Solo si a alguna escena no le tocó nada, se busca aquí.
    for (let i = 0; i < sinClip.length; i++) {
      const e = sinClip[i];
      if (e.clips && e.clips.length) continue;
      log(`Buscando video de stock: ${e.buscar}…`);
      const r = await llamar('render_stock', { consulta: e.buscar, n: i });
      if (r.ok) e.archivo = { url: r.url, tipo: r.tipo }; else if (!avisos.some((x) => x.startsWith('Stock'))) avisos.push('Stock: ' + (r.motivo || 'sin resultados') + ' Esa escena va con dibujos animados.');
    }
  } else if (receta.origen === 'ilustrado') {
    // Ilustrado con IA (gratis): un dibujo por escena. El primero sirve de referencia (mismo personaje y estilo) para los demás.
    const conIndice = receta.escenas.map((e, n) => ({ e, n })).filter((x) => !x.e.archivo);
    if (conIndice.length) await dibujar(conIndice[0].e, conIndice[0].n);
    for (let i = 1; i < conIndice.length; i += 3) await Promise.all(conIndice.slice(i, i + 3).map((x) => dibujar(x.e, x.n)));
  } else if (receta.origen === 'creativo') {
    // Escenas nuevas: se crea cada imagen, la IA las mira todas y las flojas se hacen otra vez (queda la mejor de las dos).
    const pend = receta.escenas.flatMap((e, n) => (e.archivo || (e.clips || []).length || !e.tomasIA || e.visual === 'stock' ? [] : e.tomasIA.map((t, k) => ({ e, n, k, t })))).map((x, id) => ({ ...x, id }));
    let sinCupo = '';
    const crear = async (x, corregir = '') => {
      if (sinCupo) return null;
      const r = await llamar('render_imagen', { prompt: x.t.prompt, n: x.id, ...(corregir ? { corregir } : {}) });
      if (!r.ok) { log(`Escena ${x.n + 1}: ${r.motivo || 'sin imagen'}`); if (/dia|clave/.test(r.codigo || '')) sinCupo = r.motivo; return null; }
      extras.push(r.ruta);
      const chica = path.join(dir, `mirar-${x.id}${corregir ? 'b' : ''}.jpg`);
      await ffmpeg(['-i', await bajar(r.url, `nueva-${x.id}.img`), '-vf', 'scale=288:-2', '-frames:v', '1', '-q:v', '5', chica]);
      const b64 = fs.readFileSync(chica).toString('base64');
      return { url: r.url, tipo: r.tipo, b64 };
    };
    const mirar = async (l) => { const r = await llamar('render_mirar', { imagenes: l.map((x) => ({ n: x.id, b64: x.b64, debia: x.t.resumen, voz: x.e.voz })) }); return r.ok ? r.notas || [] : []; };
    log(`Creando ${pend.length} escenas nuevas (estilo ${receta.look})…`);
    // Sin imagen de referencia: con ella el modelo copiaba también la pose y los objetos, y las escenas salían iguales.
    for (let i = 0; i < pend.length; i += 3) await Promise.all(pend.slice(i, i + 3).map(async (x) => { x.img = await crear(x); }));
    const hechas = pend.filter((x) => x.img), notas = hechas.length ? await mirar(hechas.map((x) => ({ ...x, b64: x.img.b64 }))) : [];
    const flojas = hechas.map((x) => ({ x, m: notas.find((y) => y.n === x.id) })).filter((y) => y.m && y.m.nota < 7).sort((a, b) => a.m.nota - b.m.nota).slice(0, 5);
    if (flojas.length) {
      log(`La IA miró las escenas: ${flojas.length} se hacen otra vez (${flojas.map((y) => `${y.x.n + 1}: ${y.m.problema || 'floja'}`).join('; ')}).`);
      const otras = [];
      for (const y of flojas) { const img = await crear(y.x, y.m.problema || 'boring and unclear image'); if (img) otras.push({ ...y.x, x0: y.x, img, b64: img.b64, antes: y.m.nota }); }
      const n2 = otras.length ? await mirar(otras) : [];
      for (const o of otras) { const m = n2.find((y) => y.n === o.id); if (!m || m.nota >= o.antes) { o.x0.img = o.img; o.antes = m ? m.nota : 7; } }
      // Lo que siga muy mal no sale: si la escena tiene otra toma, se queda con esa.
      for (const y of flojas) { const o = otras.find((z) => z.x0 === y.x), nota = o ? o.antes : y.m.nota; if (nota <= 4) y.x.img = null; }
    } else if (notas.length) log('La IA miró las escenas: todas sirven.');
    for (const e of receta.escenas) { const l = pend.filter((x) => x.e === e && x.img); if (l.length) e.clips = l.map((x) => ({ url: x.img.url, tipo: x.img.tipo, mov: x.t.mov })); }
    if (sinCupo) avisos.push('Escenas nuevas: ' + sinCupo + ' Las que faltaron van con videos reales o dibujos.');
    for (const e of receta.escenas.filter((x) => !x.archivo && !(x.clips || []).length)) {
      const r = await llamar('render_stock', { consulta: e.buscar || 'computer repair', n: receta.escenas.indexOf(e) });
      if (r.ok) e.archivo = { url: r.url, tipo: r.tipo };
    }
  } else if (receta.origen === 'ia') {
    // Se piden todas las escenas a la vez y se espera a que Google las termine (cada una tarda 1 a 3 minutos).
    const ops = [];
    for (const e of sinClip) {
      log(`Pidiendo escena con IA: ${(e.prompt || '').slice(0, 60)}…`);
      const r = await llamar('render_veo', { prompt: e.prompt, segundos: e.seg });
      if (r.ok) ops.push({ e, op: r.operacion }); else if (!avisos.some((x) => x.startsWith('IA'))) avisos.push('IA: ' + (r.motivo || 'no respondió') + ' Esa escena va con dibujos gratis.');
    }
    const hasta = Date.now() + 12 * 60e3;
    while (ops.some((o) => !o.listo) && Date.now() < hasta) {
      await new Promise((ok) => setTimeout(ok, Number(process.env.VEO_ESPERA_MS || 10000)));
      for (const o of ops.filter((x) => !x.listo)) {
        const r = await llamar('render_veo_estado', { operacion: o.op });
        if (r.ok && r.listo) { o.listo = true; o.e.archivo = { url: r.url, tipo: r.tipo }; if (r.ruta) extras.push(r.ruta); }
        else if (!r.ok) { o.listo = true; if (!avisos.some((x) => x.startsWith('IA'))) avisos.push('IA: ' + (r.motivo || 'falló') + ' Esa escena va con dibujos gratis.'); }
      }
    }
    if (ops.some((o) => !o.listo)) avisos.push('IA: alguna escena tardó demasiado y va con dibujos gratis.');
    for (const e of sinClip.filter((x) => !x.archivo)) if (!(await dibujar(e, receta.escenas.indexOf(e)))) break;
  }
  // Archivos: cada clip o foto una sola vez.
  const archivos = new Map();
  let k = 0;
  for (const e of receta.escenas) {
    for (const c of (e.clips && e.clips.length ? e.clips : e.archivo ? [e.archivo] : [])) {
      if (archivos.has(c.url)) continue;
      try {
        let f = await bajar(c.url, `clip${k++}${/^image\//.test(c.tipo) ? '.img' : '.vid'}`);
        if (receta.origen === 'creativo' && /^image\//.test(c.tipo)) f = await sinFranjas(f).catch(() => f);
        archivos.set(c.url, { f, ...(/^image\//.test(c.tipo) ? { audio: false } : await sonda(f)) });
      } catch (err) {
        // Un clip de stock que no se pudo bajar no tumba el video: esa toma usa los demás.
        if (!e.clips || !e.clips.length) throw err;
        log('No se pudo bajar un clip de stock; se usan los demás.');
      }
    }
  }
  let logo = '';
  if (receta.logo) {
    const m = /^data:image\/(png|jpe?g|webp);base64,(.+)$/.exec(receta.logo);
    if (m) { logo = path.join(dir, 'logo.' + (m[1] === 'jpeg' ? 'jpg' : m[1])); fs.writeFileSync(logo, Buffer.from(m[2], 'base64')); }
  }
  if (logo) SELLO = await selloLogo(logo, (receta.cierre || {}).titulo || '');
  // Videos animados o mixtos: las escenas sin clip se dibujan (si el gestor no mandó el plano de la escena, uno sensato).
  if ((receta.origen === 'animado' || receta.origen === 'mixto') && ANIM) receta.escenas.forEach((e, i) => {
    e.anim = ANIM.normalizarAnim(e.anim || {}, i, receta.escenas.length, e.texto);
  });
  // Ninguna escena queda vacía: la que no consiguió imagen se hace con dibujos animados.
  if (ANIM) receta.escenas.forEach((e, i) => { if (!e.archivo && !(e.clips || []).length && !e.anim) e.anim = ANIM.normalizarAnim({ titulo: e.texto, estilo: 'plano' }, i, receta.escenas.length, e.texto); });
  await prepararVoces();
  // Dibujos "libres" (gratis): la IA de texto dibuja en SVG lo que ninguna plantilla muestra (una fecha nueva, una metáfora…).
  const libres = ANIM ? receta.escenas.map((e, n) => ({ e, n })).filter((x) => x.e.anim && x.e.anim.plantilla === 'libre' && !x.e.anim.svg) : [];
  for (let k = 0; k < libres.length; k += 2) await Promise.all(libres.slice(k, k + 2).map(async ({ e, n }) => {
    log(`Dibujando la escena ${n + 1} (dibujo nuevo con la IA gratis)…`);
    const r = await llamar('render_svg', { dibujo: e.anim.dibujo || e.se_ve || e.texto, n });
    if (r.ok && r.svg) e.anim.svg = r.svg; else log(`La escena ${n + 1} usa una escena prediseñada (${r.motivo || 'sin dibujo'}).`);
  }));
  const aprender = { malos: [] };
  let ultimasMalas = [];
  const partes = [];
  for (let i = 0; i < receta.escenas.length; i++) { log(`Toma ${i + 1} de ${receta.escenas.length}…`); partes.push(await toma(receta.escenas[i], i, receta, archivos, logo)); }
  const c = await cierre(receta, logo);
  if (c) partes.push(c);
  let { final, dur, inicios } = await ensamblar(partes, c, 0);
  // Revisión final: la IA mira fotos del video terminado (muñecos, manos, piezas, textos). Si una escena animada se ve
  // rara, se vuelve a dibujar más sencilla; si una toma de stock no tiene que ver (en "Mixto"), se cambia por animación.
  const ilustrado = receta.origen === 'ilustrado';
  if ((ANIM && (partes.some((p) => p.animada) || receta.origen === 'mixto')) || ilustrado) {
    const malas = await revisarVideo(final, inicios, partes, dur);
    const arreglar = malas.filter((m) => partes[m.n] && !partes[m.n].cierre && (partes[m.n].animada || (receta.origen === 'mixto' && receta.escenas[m.n].anim) || (ilustrado && receta.escenas[m.n].ilustrada)));
    if (arreglar.length) {
      for (const m of arreglar) {
        const e = receta.escenas[m.n];
        log(`Volviendo a dibujar la escena ${m.n + 1}: ${m.problema}`);
        if (ilustrado) {
          // Se pide el dibujo otra vez diciéndole qué se veía mal (mismo personaje de referencia).
          if (await dibujar(e, m.n, m.problema)) archivos.set(e.archivo.url, { f: await bajar(e.archivo.url, `clip-r${m.n}.img`), audio: false });
          else continue;
        } else if (e.anim && e.anim.plantilla === 'libre' && e.anim.svg && !e.libreOtraVez) {
          // Dibujo libre que salió mal: se anota el error (la IA aprende) y se pide otra vez diciéndole qué corregir.
          aprender.malos.push({ dibujo: e.anim.dibujo || '', problema: m.problema });
          e.libreOtraVez = true;
          const r = await llamar('render_svg', { dibujo: e.anim.dibujo || e.se_ve || e.texto, n: m.n, corregir: m.problema });
          e.anim = r.ok && r.svg ? { ...e.anim, svg: r.svg } : { ...e.anim, ...ANIM.variante(e.anim, m.problema) };
        } else if (partes[m.n].animada) e.anim = { ...e.anim, ...ANIM.variante(e.anim, m.problema) }; else e.usarAnim = true;
        partes[m.n] = await toma(e, m.n, receta, archivos, logo, 1);
      }
      ({ final, dur, inicios } = await ensamblar(partes, c, 1));
      const otra = await revisarVideo(final, inicios, partes, dur);
      ultimasMalas = otra;
      for (const m of otra) if (!avisos.some((x) => x.includes(`escena ${m.n + 1}:`))) avisos.push(`Revisión de la IA, escena ${m.n + 1}: ${m.problema}`);
    } else if (malas.length) {
      ultimasMalas = malas;
      for (const m of malas.slice(0, 3)) avisos.push(`Revisión de la IA, escena ${m.n + 1}: ${m.problema}`);
    }
  }
  if (ANIM) ANIM.cerrarNavegador();
  // Si pesa más de lo que deja guardar el gestor (50 MB), se comprime más.
  if (fs.statSync(final).size > 49 * 1048576) {
    log('Comprimiendo…');
    const chico = path.join(dir, 'final-720.mp4');
    await ffmpeg(['-i', final, '-vf', 'scale=720:1280', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-c:a', 'copy', '-movflags', '+faststart', chico]);
    final = chico;
  }
  const tam = fs.statSync(final).size;
  log(`Subiendo (${(tam / 1048576).toFixed(1)} MB, ${dur.toFixed(1)} s)…`);
  await subirArchivo(subida.url, final, 'video/mp4');
  // Lo aprendido: los dibujos libres que quedaron bien van a la biblioteca del taller; los errores también (para no repetirlos).
  let dibujos = [];
  const buenos = receta.escenas.map((e, n) => ({ e, n })).filter((x) => x.e.anim && x.e.anim.plantilla === 'libre' && x.e.anim.svg && !ultimasMalas.some((m) => m.n === x.n))
    .map((x) => ({ dibujo: x.e.anim.dibujo || x.e.se_ve || '', svg: x.e.anim.svg }));
  if (buenos.length || aprender.malos.length) { const r = await llamar('render_svg_aprender', { buenos, malos: aprender.malos }); dibujos = (r && r.ids) || []; }
  await llamar('render_fin', { ok: true, tam, duracion: Math.round(dur * 10) / 10, avisos, extras, dibujos });
  log('Listo.');
}

principal().catch(async (e) => {
  console.error('[armar] Error:', e.message);
  try { await llamar('render_fin', { ok: false, error: e.message }); } catch (_e) { /* el gestor lo marca vencido */ }
  process.exit(1);
}).finally(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_e) { /* nada */ } });
