// Arma el video final de "Videos para redes" del Gestor de Órdenes, con FFmpeg (gratis), en GitHub Actions.
// 1. Le pide al gestor la receta (tomas, textos, voz, música, logo) con el token de un solo uso del pedido.
// 2. Baja los clips y fotos, arma cada toma en vertical 1080x1920 con su texto, subtítulos y voz con IA.
// 3. Agrega el cierre con el logo y el llamado a la acción, une todo, pone la música y lo sube al gestor.
// Variables: URL_FUNCION, TRABAJO, TOKEN y CLAVE (las pone el flujo armar-video.yml). No guarda nada en el repositorio.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { URL_FUNCION, TRABAJO, TOKEN, CLAVE } = process.env;
const ANCHO = 1080, ALTO = 1920, FPS = 30;
const FUENTE = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf'].find((f) => fs.existsSync(f));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'armar-'));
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
// Un drawtext por renglón (centrados). enable: entre qué segundos se ve.
function textos(lineas, { tam, y, caja = 'black@0.55', enable }) {
  return lineas.map((ln, i) => {
    const f = path.join(dir, `t${nArchivo++}.txt`);
    fs.writeFileSync(f, ln);
    return `drawtext=fontfile=${FUENTE}:textfile=${f}:expansion=none:fontcolor=white:fontsize=${tam}:box=1:boxcolor=${caja}:boxborderw=18:` +
      `x=(w-text_w)/2:y=${y}+${i}*${Math.round(tam * 1.45)}` + (enable ? `:enable='${enable}'` : '');
  });
}
// Subtítulos: la voz partida en trozos de pocas palabras, cada uno el tiempo que le toca.
function subtitulos(texto, desde, dur) {
  const palabras = limpio(texto).split(' ').filter(Boolean);
  if (!palabras.length) return [];
  const trozos = [];
  for (let i = 0; i < palabras.length; i += 7) trozos.push(palabras.slice(i, i + 7).join(' '));
  const total = trozos.reduce((t, x) => t + x.length, 0);
  let t = desde;
  return trozos.flatMap((x) => {
    const d = (dur * x.length) / total, a = t; t += d;
    return textos(renglones(x, 26, 2), { tam: 50, y: 'h*0.72', caja: 'black@0.6', enable: `between(t,${a.toFixed(2)},${(t - 0.05).toFixed(2)})` });
  });
}
async function voz(texto, n) {
  const r = await llamar('render_voz', { texto });
  if (!r.ok || !r.audio) { if (!avisos.length) avisos.push('Sin voz con IA: ' + (r.motivo || 'no respondió') + ' El video quedó con textos y subtítulos.'); return null; }
  const pcm = path.join(dir, `voz${n}.pcm`), wav = path.join(dir, `voz${n}.wav`);
  fs.writeFileSync(pcm, Buffer.from(r.audio, 'base64'));
  await ffmpeg(['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', pcm, wav]);
  return { f: wav, dur: fs.statSync(pcm).size / 48000 };
}
const SALIDA = ['-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2'];
const AJUSTE = `scale=${ANCHO}:${ALTO}:force_original_aspect_ratio=increase,crop=${ANCHO}:${ALTO},setsar=1`;
const AUDIO = 'aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo';

// Una toma: sus imágenes (uno o varios clips/fotos cortos, ritmo de Reel; las fotos con un acercamiento suave),
// sus textos, la voz y el sonido original.
async function toma(e, i, receta, archivos, logo) {
  const v = receta.voz && e.voz ? await voz(e.voz, i) : null;
  const dur = Math.min(40, Math.max(e.seg, v ? v.dur + 0.5 : 0));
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
  let cadena = vis.length > 1 ? `${vis.map((_c, j) => `[c${j}]`).join('')}concat=n=${vis.length}:v=1:a=0` : '[c0]null';
  const dibujos = [...(e.texto ? textos(renglones(e.texto, 20, 3), { tam: 70, y: 'h*0.11', caja: receta.color.replace('#', '0x') + '@0.85' }) : []), ...(receta.subtitulos && e.voz ? subtitulos(e.voz, v ? 0.2 : 0, v ? v.dur : dur) : [])];
  if (dibujos.length) cadena += ',' + dibujos.join(',');
  fil.push(cadena + '[base]');
  let vid = '[base]';
  if (logo) { ent.push('-loop', '1', '-i', logo); const il = n++; fil.push(`[${il}:v]scale=170:-1[lg]`, `${vid}[lg]overlay=W-w-36:48:shortest=1[conlogo]`); vid = '[conlogo]'; }
  // Audio: sonido original (más bajito si hay voz) o silencio, más la voz.
  const uno = vis.length === 1 && !/^image\//.test(vis[0].tipo) ? vis[0].a : null;
  if (uno && uno.audio && receta.audioOriginal) fil.push(`[${iClip}:a]atrim=0:${dur},asetpts=PTS-STARTPTS,volume=${v ? 0.25 : 1},${AUDIO}[ao]`);
  else { ent.push('-f', 'lavfi', '-t', String(dur), '-i', 'anullsrc=r=44100:cl=stereo'); fil.push(`[${n++}:a]${AUDIO}[ao]`); }
  let aud = '[ao]';
  if (v) { ent.push('-i', v.f); fil.push(`[${n++}:a]adelay=200|200,${AUDIO},apad[av]`, `[ao][av]amix=inputs=2:duration=first:normalize=0[amez]`); aud = '[amez]'; }
  const f = path.join(dir, `toma${String(i).padStart(2, '0')}.mp4`);
  await ffmpeg([...ent, '-filter_complex', fil.join(';'), '-map', vid, '-map', aud, '-t', String(dur), ...SALIDA, f]);
  return f;
}
// Cierre: fondo del color de la marca, logo, nombre y llamado a la acción (con voz si hay).
async function cierre(receta, logo) {
  const c = receta.cierre || {};
  if (!c.titulo && !c.texto && !logo) return null;
  const v = receta.voz && c.voz ? await voz(c.voz, 'cierre') : null;
  const dur = Math.max(3.5, v ? v.dur + 0.6 : 0);
  const ent = ['-f', 'lavfi', '-t', String(dur), '-i', `color=c=${receta.color.replace('#', '0x')}:s=${ANCHO}x${ALTO}:r=${FPS}`];
  const fil = [];
  let n = 1, vid = '[0:v]';
  if (logo) { ent.push('-loop', '1', '-i', logo); fil.push(`[${n++}:v]scale=520:-1[lg]`, `[0:v][lg]overlay=(W-w)/2:H*0.22:shortest=1[cl]`); vid = '[cl]'; }
  const d = [...textos(renglones(c.titulo, 20, 2), { tam: 80, y: 'h*0.52', caja: 'black@0' }), ...textos(renglones(c.texto, 26, 4), { tam: 56, y: 'h*0.66', caja: 'black@0.35' })];
  fil.push(`${vid}format=yuv420p${d.length ? ',' + d.join(',') : ''}[v]`);
  ent.push('-f', 'lavfi', '-t', String(dur), '-i', 'anullsrc=r=44100:cl=stereo'); fil.push(`[${n++}:a]${AUDIO}[ao]`);
  let aud = '[ao]';
  if (v) { ent.push('-i', v.f); fil.push(`[${n++}:a]adelay=300|300,${AUDIO},apad[av]`, `[ao][av]amix=inputs=2:duration=first:normalize=0[amez]`); aud = '[amez]'; }
  const f = path.join(dir, 'zz-cierre.mp4');
  await ffmpeg([...ent, '-filter_complex', fil.join(';'), '-map', vid === '[0:v]' ? '[v]' : '[v]', '-map', aud, '-t', String(dur), ...SALIDA, f]);
  return f;
}

async function principal() {
  if (!URL_FUNCION || !TRABAJO || !TOKEN) throw new Error('Faltan los datos del pedido (URL_FUNCION, TRABAJO, TOKEN).');
  if (!FUENTE) throw new Error('No está la fuente DejaVu Sans (fonts-dejavu-core).');
  log('Tomando el pedido…');
  const { receta, subida } = await llamar('render_tomar');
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
  log('Uniendo…');
  const lista = path.join(dir, 'lista.txt');
  fs.writeFileSync(lista, partes.map((p) => `file '${p}'`).join('\n'));
  const base = path.join(dir, 'base.mp4');
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', lista, '-c', 'copy', base]);
  const { dur } = await sonda(base);
  let final = path.join(dir, 'final.mp4');
  if (receta.musica) {
    log('Poniendo la música…');
    const mus = await bajar(receta.musica.url, 'musica.audio');
    await ffmpeg(['-i', base, '-stream_loop', '-1', '-i', mus, '-filter_complex',
      `[1:a]volume=${receta.musica.volumen},afade=t=out:st=${Math.max(0, dur - 2).toFixed(2)}:d=2,${AUDIO}[m];[0:a]${AUDIO}[b];[b][m]amix=inputs=2:duration=first:normalize=0[a]`,
      '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-t', dur.toFixed(2), '-movflags', '+faststart', final]);
  } else await ffmpeg(['-i', base, '-c', 'copy', '-movflags', '+faststart', final]);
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
