// Arma el video final de "Videos para redes" del Gestor de Órdenes, con FFmpeg (gratis), en GitHub Actions.
// 1. Le pide al gestor la receta (tomas, textos, voz, música, logo) con el token de un solo uso del pedido.
// 2. Baja los clips y fotos y arma cada toma en vertical 1080x1920 (con su voz y el logo).
// 3. Une las tomas con transiciones, pone títulos animados, subtítulos palabra por palabra, barra de progreso,
//    la música (que baja sola cuando habla la voz) y el cierre con el logo; lo sube al gestor.
// Voz: la de Google Gemini (la del gestor); si no responde, las voces de Microsoft Edge en español de Colombia
// (gratis, sin clave) de respaldo. Variables: URL_FUNCION, TRABAJO, TOKEN y CLAVE (las pone
// el flujo armar-video.yml). No guarda nada en el repositorio.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { URL_FUNCION, TRABAJO, TOKEN, CLAVE } = process.env;
const ANCHO = 1080, ALTO = 1920, FPS = 30;
const FUENTE = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf'].find((f) => fs.existsSync(f));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'armar-'));
const TRANSICION = 0.3; // segundos que dura cada transición entre tomas
const ACENTO = '#FFD400'; // color de la palabra que se está diciendo y de la barra de progreso
let receta = null;
const avisos = [];
const log = (...x) => console.log('[armar]', ...x);

async function llamar(accion, extra = {}) {
  const h = { 'content-type': 'application/json' };
  if (CLAVE) { h.apikey = CLAVE; h.authorization = 'Bearer ' + CLAVE; }
  const r = await fetch(URL_FUNCION, { method: 'POST', headers: h, body: JSON.stringify({ accion, trabajo: TRABAJO, token: TOKEN, ...extra }) });
  const d = await r.json().catch(() => ({}));
  if (!d.ok && !['render_voz', 'render_stock', 'render_veo', 'render_veo_estado'].includes(accion)) throw new Error(d.motivo || `El gestor respondió ${r.status} a ${accion}`);
  return d;
}
function correr(cmd, args) {
  return new Promise((ok, mal) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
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
async function bajar(url, nombre) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`No se pudo bajar un archivo del video (${r.status}).`);
  const f = path.join(dir, nombre);
  fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  return f;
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
    const venv = path.join(os.tmpdir(), 'venv-edge');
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
// Primero la voz de Google Gemini (la más natural); si Google no responde o se acabó el cupo del día, la de Edge
// (para que el video nunca quede sin voz).
async function voz(texto, n) {
  const dicho = paraVoz(texto);
  const r = await llamar('render_voz', { texto: dicho });
  if (r.ok && r.audio) {
    const pcm = path.join(dir, `voz${n}.pcm`), wav = path.join(dir, `voz${n}.wav`);
    fs.writeFileSync(pcm, Buffer.from(r.audio, 'base64'));
    await ffmpeg(['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', pcm, wav]);
    return { f: wav, dur: fs.statSync(pcm).size / 48000, palabras: null, dicho };
  }
  const e = await vozEdge(dicho, n);
  if (e) { if (!avisos.some((x) => x.startsWith('Voz'))) avisos.push('Voz: Google no respondió (' + (r.motivo || 'sin respuesta') + '); en esas tomas se usó la voz de respaldo.'); return { ...e, dicho }; }
  if (!avisos.some((x) => x.startsWith('Sin voz'))) avisos.push('Sin voz con IA: ' + (r.motivo || 'no respondió') + ' El video quedó con textos y subtítulos.');
  return null;
}

/* ---------- Subtítulos palabra por palabra (ASS) ----------
   Trozos de 1 a 3 palabras (cortando en comas y puntos); la palabra que se está diciendo se pinta del color de acento
   y crece un poco; cada trozo entra con un "salto". Con Edge los tiempos son exactos; con Gemini se reparten donde
   la voz habla (según sus silencios). */
const normal = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
async function tiemposPalabras(v, texto) {
  const tokens = limpio(texto).split(' ').filter(Boolean);
  const res = tokens.map((t) => ({ txt: t, a: null, b: null }));
  if (v && v.palabras) {
    let j = 0;
    res.forEach((r) => {
      const n = normal(r.txt);
      if (!n) return;
      for (let k = j; k < Math.min(v.palabras.length, j + 4); k++) {
        const p = normal(v.palabras[k].t);
        if (p && (p === n || n.startsWith(p) || p.startsWith(n) || n.includes(p))) { r.a = v.palabras[k].a; r.b = v.palabras[k].a + v.palabras[k].d; j = k + 1; break; }
      }
    });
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

// Una toma: sus imágenes (uno o varios clips/fotos cortos, ritmo de Reel; las fotos con un acercamiento suave),
// sus textos, la voz y el sonido original.
async function toma(e, i, receta, archivos, logo) {
  const v = receta.voz && e.voz ? await voz(e.voz, i) : null;
  // Un poco de aire al final para la transición (la voz empieza a los 0,2 s).
  const dur = Math.min(40, Math.max(e.seg, v ? v.dur + 0.2 + TRANSICION + 0.25 : 0));
  const vis = (e.clips && e.clips.length ? e.clips : e.archivo ? [e.archivo] : []).map((c) => ({ ...c, a: archivos.get(c.url) })).filter((c) => c.a);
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
      // Fotos: se acercan o se alejan despacio (alternando) para que no queden quietas.
      const zoom = foto ? (j % 2 === 0 ? `,zoompan=z='min(1+0.0012*on,1.15)'` : `,zoompan=z='max(1.15-0.0012*on,1)'`) + `:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${ANCHO}x${ALTO}:fps=${FPS}` : '';
      fil.push(`[${j}:v]${AJUSTE}${zoom},fps=${FPS},format=yuv420p,trim=duration=${parte.toFixed(3)},setpts=PTS-STARTPTS[c${j}]`);
    });
    n = vis.length;
  }
  const iClip = 0;
  // Los títulos y subtítulos se ponen al final, sobre todo el video (animados y al ritmo de la voz).
  const cadena = vis.length > 1 ? `${vis.map((_c, j) => `[c${j}]`).join('')}concat=n=${vis.length}:v=1:a=0` : '[c0]null';
  fil.push(cadena + '[base]');
  let vid = '[base]';
  if (logo) { ent.push('-loop', '1', '-i', logo); const il = n++; // Sin marco: un brillo blanco suave alrededor de la forma del logo (se lee sobre tomas oscuras o claras).
    fil.push(`[${il}:v]scale='min(190,iw*1.5)':-2:flags=lanczos,format=rgba,pad=iw+28:ih+28:14:14:color=black@0,split=3[lgA][lgB][lgC]`,
      `[lgB]lutrgb=r=255:g=255:b=255,boxblur=4:1[h1]`, `[lgC]lutrgb=r=255:g=255:b=255,boxblur=10:1[h2]`, `[h2][h1]overlay[halo]`,
      `[halo][lgA]overlay=0:0[lg]`, `${vid}[lg]overlay=W-w-24:30:shortest=1[conlogo]`); vid = '[conlogo]'; }
  // Audio: sonido original (más bajito si hay voz) o silencio, más la voz.
  const uno = vis.length === 1 && !/^image\//.test(vis[0].tipo) ? vis[0].a : null;
  if (uno && uno.audio && receta.audioOriginal) fil.push(`[${iClip}:a]atrim=0:${dur},asetpts=PTS-STARTPTS,volume=${v ? 0.25 : 1},${AUDIO}[ao]`);
  else { ent.push('-f', 'lavfi', '-t', String(dur), '-i', 'anullsrc=r=44100:cl=stereo'); fil.push(`[${n++}:a]${AUDIO}[ao]`); }
  let aud = '[ao]';
  if (v) { ent.push('-i', v.f); fil.push(`[${n++}:a]adelay=200|200,${AUDIO},apad[av]`, `[ao][av]amix=inputs=2:duration=first:normalize=0[amez]`); aud = '[amez]'; }
  const f = path.join(dir, `toma${String(i).padStart(2, '0')}.mp4`);
  await ffmpeg([...ent, '-filter_complex', fil.join(';'), '-map', vid, '-map', aud, '-t', String(dur), ...SALIDA, f]);
  return { f, v, texto: e.texto, dicho: v ? v.dicho : paraVoz(e.voz || '') };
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
  if (v) { ent.push('-i', v.f); fil.push(`[${n++}:a]adelay=300|300,${AUDIO},apad[av]`, `[ao][av]amix=inputs=2:duration=first:normalize=0[amez]`); aud = '[amez]'; }
  const f = path.join(dir, 'zz-cierre.mp4');
  await ffmpeg([...ent, '-filter_complex', fil.join(';'), '-map', '[v]', '-map', aud, '-t', String(dur), ...SALIDA, f]);
  return { f, cierre: true };
}

/* ---------- Unir con transiciones ----------
   Cada cambio de toma lleva una transición corta (deslizar, subir, destello, acercar) y un "whoosh" suave. Si FFmpeg
   no pudiera hacerlo, se unen con corte directo (igual queda bien). Devuelve en qué segundo empieza cada toma. */
const TIPOS_TRANSICION = ['smoothleft', 'smoothup', 'fadewhite', 'zoomin', 'slideleft', 'circleopen'];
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
        const tipo = partes[k].cierre ? 'fade' : TIPOS_TRANSICION[(k - 1) % TIPOS_TRANSICION.length];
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

async function principal() {
  if (!URL_FUNCION || !TRABAJO || !TOKEN) throw new Error('Faltan los datos del pedido (URL_FUNCION, TRABAJO, TOKEN).');
  if (!FUENTE) throw new Error('No está la fuente DejaVu Sans (fonts-dejavu-core).');
  log('Tomando el pedido…');
  const tomado = await llamar('render_tomar');
  receta = tomado.receta;
  const { subida } = tomado;
  await prepararLetra();
  // Videos sin grabar: las escenas sin clip se llenan con stock gratis (Pixabay o Pexels) o con video hecho por IA (Veo).
  const extras = [];
  const sinClip = receta.escenas.filter((e) => !e.archivo);
  if (receta.origen === 'stock') {
    // El gestor ya eligió las tomas de stock (la IA miró las miniaturas). Solo si a alguna escena no le tocó nada, se busca aquí.
    for (let i = 0; i < sinClip.length; i++) {
      const e = sinClip[i];
      if (e.clips && e.clips.length) continue;
      log(`Buscando video de stock: ${e.buscar}…`);
      const r = await llamar('render_stock', { consulta: e.buscar, n: i });
      if (r.ok) e.archivo = { url: r.url, tipo: r.tipo }; else if (!avisos.some((x) => x.startsWith('Stock'))) avisos.push('Stock: ' + (r.motivo || 'sin resultados') + ' Esa escena quedó con fondo de color.');
    }
  } else if (receta.origen === 'ia') {
    // Se piden todas las escenas a la vez y se espera a que Google las termine (cada una tarda 1 a 3 minutos).
    const ops = [];
    for (const e of sinClip) {
      log(`Pidiendo escena con IA: ${(e.prompt || '').slice(0, 60)}…`);
      const r = await llamar('render_veo', { prompt: e.prompt, segundos: e.seg });
      if (r.ok) ops.push({ e, op: r.operacion }); else if (!avisos.some((x) => x.startsWith('IA'))) avisos.push('IA: ' + (r.motivo || 'no respondió') + ' Esa escena quedó con fondo de color.');
    }
    const hasta = Date.now() + 12 * 60e3;
    while (ops.some((o) => !o.listo) && Date.now() < hasta) {
      await new Promise((ok) => setTimeout(ok, Number(process.env.VEO_ESPERA_MS || 10000)));
      for (const o of ops.filter((x) => !x.listo)) {
        const r = await llamar('render_veo_estado', { operacion: o.op });
        if (r.ok && r.listo) { o.listo = true; o.e.archivo = { url: r.url, tipo: r.tipo }; if (r.ruta) extras.push(r.ruta); }
        else if (!r.ok) { o.listo = true; if (!avisos.some((x) => x.startsWith('IA'))) avisos.push('IA: ' + (r.motivo || 'falló') + ' Esa escena quedó con fondo de color.'); }
      }
    }
    if (ops.some((o) => !o.listo)) avisos.push('IA: alguna escena tardó demasiado y quedó con fondo de color.');
  }
  // Archivos: cada clip o foto una sola vez.
  const archivos = new Map();
  let k = 0;
  for (const e of receta.escenas) {
    for (const c of (e.clips && e.clips.length ? e.clips : e.archivo ? [e.archivo] : [])) {
      if (archivos.has(c.url)) continue;
      try {
        const f = await bajar(c.url, `clip${k++}${/^image\//.test(c.tipo) ? '.img' : '.vid'}`);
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
  const partes = [];
  for (let i = 0; i < receta.escenas.length; i++) { log(`Toma ${i + 1} de ${receta.escenas.length}…`); partes.push(await toma(receta.escenas[i], i, receta, archivos, logo)); }
  const c = await cierre(receta, logo);
  if (c) partes.push(c);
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
  let final = path.join(dir, 'final.mp4');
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
  if (receta.musica) {
    log('Poniendo la música…');
    const mus = await bajar(receta.musica.url, 'musica.audio');
    ent.push('-stream_loop', '-1', '-i', mus);
    const im = n++;
    const vol = Math.min(1, Math.max(0.05, Number(receta.musica.volumen) || 0.18)) * 1.6;
    fil.push(`${aud}asplit=2[av][sc]`,
      `[${im}:a]volume=${vol.toFixed(2)},${AUDIO},afade=t=in:d=0.6,afade=t=out:st=${Math.max(0, dur - 1.8).toFixed(2)}:d=1.8[m0]`,
      `[m0][sc]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=450:makeup=1[md]`,
      `[av][md]amix=inputs=2:duration=first:normalize=0[am]`);
    aud = '[am]';
  }
  const salida = (f) => [...ent, '-filter_complex', f.join(';'), '-map', '[v]', '-map', aud, '-t', dur.toFixed(2), ...SALIDA, '-movflags', '+faststart', final];
  try {
    await ffmpeg(salida(fil));
  } catch (e) {
    // Plan B: sin textos animados (por si la letra o libass fallaran), con todo lo demás; plan C: solo unido.
    log('Textos animados no disponibles:', e.message);
    avisos.push('No se pudieron poner los títulos y subtítulos animados en este video.');
    try { await ffmpeg(salida([`[0:v]null[vt]`, ...fil.slice(1)])); } catch (e2) { log('Sin barra ni música:', e2.message); await ffmpeg(['-i', base, '-c', 'copy', '-movflags', '+faststart', final]); }
  }
  // Si pesa más de lo que deja guardar el gestor (50 MB), se comprime más.
  if (fs.statSync(final).size > 49 * 1048576) {
    log('Comprimiendo…');
    const chico = path.join(dir, 'final-720.mp4');
    await ffmpeg(['-i', final, '-vf', 'scale=720:1280', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-c:a', 'copy', '-movflags', '+faststart', chico]);
    final = chico;
  }
  const tam = fs.statSync(final).size;
  log(`Subiendo (${(tam / 1048576).toFixed(1)} MB, ${dur.toFixed(1)} s)…`);
  const r = await fetch(subida.url, { method: 'PUT', headers: { 'content-type': 'video/mp4', 'x-upsert': 'true' }, body: fs.readFileSync(final) });
  if (!r.ok) throw new Error(`No se pudo subir el video al gestor (${r.status}).`);
  await llamar('render_fin', { ok: true, tam, duracion: Math.round(dur * 10) / 10, avisos, extras });
  log('Listo.');
}

principal().catch(async (e) => {
  console.error('[armar] Error:', e.message);
  try { await llamar('render_fin', { ok: false, error: e.message }); } catch (_e) { /* el gestor lo marca vencido */ }
  process.exit(1);
}).finally(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_e) { /* nada */ } });
