// Escenas animadas en 3D "de cubitos" para los videos del Gestor (opción "Animado" o "Mixto").
// Sin librerías: el dibujo lo hace una página HTML (motor propio de cubitos en un <canvas>) y Chrome (el que ya trae
// GitHub Actions) la filma cuadro por cuadro hablándole por su protocolo de depuración (WebSocket de Node 22).
// Cada escena: { plantilla, equipo, pieza, accion, mascota, etiqueta, sub, paso, total, items, valor, antes, despues, medida }.
// Antes de filmar, la página se revisa sola: que el título quepa, que el muñeco y el equipo queden dentro de la pantalla
// (si no, la cámara se aleja), y que las etiquetas no se salgan. Lo que no se pueda arreglar se devuelve como aviso.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const PLANTILLAS = ['presenta', 'problema', 'por_dentro', 'paso', 'antes_despues', 'lista', 'dato', 'celebra'];
export const EQUIPOS = {
  portatil: ['tapa', 'ventilador', 'pasta', 'disipador', 'ram', 'disco', 'bateria', 'placa', 'pantalla', 'teclado'],
  pc: ['tapa', 'ventilador', 'pasta', 'disipador', 'ram', 'disco', 'fuente', 'grafica', 'placa'],
  impresora: ['tapa', 'cabezal', 'tinta', 'rodillo', 'papel'],
  consola: ['tapa', 'ventilador', 'pasta', 'lector', 'fuente', 'control'],
};
export const ACCIONES = ['mostrar', 'limpiar', 'cambiar', 'quitar', 'poner', 'aplicar', 'falla'];
export const POSES = ['saluda', 'senala', 'repara', 'celebra', 'preocupado', 'ninguna'];
const PIEZAS_FUERA = new Set(['pantalla', 'teclado']); // del portátil: se ven por fuera

// Acorta sin partir palabras ("temperatur" se veía cortado): corta en el último espacio antes del límite.
const corto = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); if (t.length <= n) return t; const c = t.slice(0, n + 1); const k = c.lastIndexOf(' '); return (k > n * 0.5 ? c.slice(0, k) : t.slice(0, n)).replace(/[\s,;:.\-–—]+$/u, '').replace(/(\s+(de|del|la|el|los|las|y|o|con|para|a|al|en|por|que|tu|su|sus|tus|un|una|sin))+$/iu, '').trim(); };
// La IA a veces escribe "Portátil", "laptop", "señala"…: se pasa a la palabra que entiende el dibujo.
const clave = (x) => String(x ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/[\s-]+/g, '_');
const SINONIMOS = {
  equipo: { laptop: 'portatil', notebook: 'portatil', computador_portatil: 'portatil', computadora_portatil: 'portatil', macbook: 'portatil',
    computador: 'pc', computadora: 'pc', escritorio: 'pc', pc_de_escritorio: 'pc', torre: 'pc', ordenador: 'pc', desktop: 'pc', all_in_one: 'pc',
    impresoras: 'impresora', printer: 'impresora', multifuncional: 'impresora', playstation: 'consola', ps4: 'consola', ps5: 'consola', xbox: 'consola', videojuego: 'consola', consola_de_videojuegos: 'consola' },
  pieza: { pasta_termica: 'pasta', ventilador_cpu: 'ventilador', fan: 'ventilador', memoria: 'ram', memoria_ram: 'ram', ssd: 'disco', disco_duro: 'disco', hdd: 'disco',
    pila: 'bateria', board: 'placa', board_madre: 'placa', placa_madre: 'placa', motherboard: 'placa', tarjeta_madre: 'placa', tarjeta_grafica: 'grafica', gpu: 'grafica',
    fuente_de_poder: 'fuente', cartucho: 'tinta', cartuchos: 'tinta', disipador_de_calor: 'disipador', carcasa: 'tapa', tapa_inferior: 'tapa', mando: 'control' },
  plantilla: { presentacion: 'presenta', por_dentro_del_equipo: 'por_dentro', pasos: 'paso', antes_y_despues: 'antes_despues', datos: 'dato', celebracion: 'celebra' },
  mascota: { senalar: 'senala', saludar: 'saluda', reparar: 'repara', celebrar: 'celebra', preocupada: 'preocupado', sin_mascota: 'ninguna', no: 'ninguna' },
};
// Deja una escena con valores válidos (lo que no cuadre se reemplaza por algo sensato según su posición en el video).
export function normalizarAnim(a, i = 0, n = 1, texto = '') {
  a = a && typeof a === 'object' ? { ...a } : {};
  for (const k of ['equipo', 'plantilla', 'pieza', 'accion', 'mascota']) a[k] = clave(a[k]);
  a.equipo = SINONIMOS.equipo[a.equipo] || a.equipo; a.pieza = SINONIMOS.pieza[a.pieza] || a.pieza;
  a.plantilla = SINONIMOS.plantilla[a.plantilla] || a.plantilla; a.mascota = SINONIMOS.mascota[a.mascota] || a.mascota;
  const equipo = EQUIPOS[a.equipo] ? a.equipo : 'portatil';
  let plantilla = PLANTILLAS.includes(a.plantilla) ? a.plantilla : (i === 0 ? 'problema' : i === n - 1 ? 'celebra' : 'por_dentro');
  const pieza = EQUIPOS[equipo].includes(a.pieza) ? a.pieza : (equipo === 'impresora' ? 'cabezal' : 'ventilador');
  if ((plantilla === 'por_dentro' || plantilla === 'paso') && PIEZAS_FUERA.has(pieza)) plantilla = 'problema';
  const items = (Array.isArray(a.items) ? a.items : []).map((x) => corto(x, 26)).filter(Boolean).slice(0, 4);
  if (plantilla === 'lista' && items.length < 2) plantilla = 'presenta';
  return {
    plantilla, equipo, pieza,
    accion: ACCIONES.includes(a.accion) ? a.accion : (plantilla === 'paso' ? 'limpiar' : plantilla === 'problema' ? 'falla' : 'mostrar'),
    mascota: POSES.includes(a.mascota) ? a.mascota : ({ presenta: 'saluda', problema: 'preocupado', celebra: 'celebra', antes_despues: 'celebra', lista: 'senala', dato: 'senala' })[plantilla] || 'senala',
    titulo: corto(a.titulo || texto, 60), etiqueta: corto(a.etiqueta, 30), sub: corto(a.sub, 44),
    paso: Math.max(1, Math.min(9, Number(a.paso) || 1)), total: Math.max(1, Math.min(9, Number(a.total) || 1)),
    items, valor: corto(a.valor, 10), antes: corto(a.antes, 10), despues: corto(a.despues, 10), medida: corto(a.medida, 18),
  };
}

// Una versión más sencilla de la escena, según lo que la revisión vio raro.
export function variante(a, problema = '') {
  const p = String(problema).toLowerCase(), v = {};
  if (/mu[ñn]eco|mascota|personaje|mano|brazo|cara|cabeza|pierna|persona|cuerpo/.test(p)) v.mascota = a.plantilla === 'lista' || a.plantilla === 'dato' ? 'senala' : 'ninguna';
  if (/texto|t[ií]tulo|etiqueta|letra|cortad|tapa|encima|superpuest/.test(p)) { v.etiqueta = ''; v.sub = ''; }
  if (/pieza|flota|raro|extra|deform|fuera de lugar|no se entiende|confus|no coincide|no tiene que ver/.test(p)) {
    if (a.plantilla === 'paso' || a.plantilla === 'por_dentro') v.accion = 'mostrar'; else v.plantilla = 'presenta';
  }
  if (!Object.keys(v).length) { v.mascota = 'ninguna'; v.accion = 'mostrar'; }
  return v;
}

/* ---------- La página que dibuja ---------- */
export function htmlAnimado(letraDir) {
  const letra = letraDir && fs.existsSync(path.join(letraDir, 'Poppins-Bold.ttf')) ? 'file://' + path.join(letraDir, 'Poppins-Bold.ttf') : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
${letra ? `@font-face { font-family: 'Pop'; src: url('${letra}'); font-weight: 700; }` : ''}
html, body { margin: 0; background: #0b1020; overflow: hidden; }
#lienzo, #capa { position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; }
#capa { font-family: 'Pop', 'DejaVu Sans', sans-serif; font-weight: 700; overflow: hidden; }
.titulo { position: absolute; left: 30px; right: 30px; top: 235px; text-align: center; line-height: 1.02; }
.lin { display: block; color: #fff; text-transform: uppercase; letter-spacing: -2px; white-space: nowrap; text-shadow: 0 7px 0 rgba(0,0,0,.35), 0 0 36px rgba(0,0,0,.45); transform-origin: 50% 70%; }
.lin.am { color: #FFD400; }
.paso { position: absolute; left: 0; right: 0; top: 128px; text-align: center; letter-spacing: 8px; font-size: 36px; color: #FFD400; }
.cuadros { position: absolute; left: 0; right: 0; top: 186px; display: flex; justify-content: center; gap: 12px; }
.cuadros i { width: 58px; height: 13px; border-radius: 7px; background: rgba(255,255,255,.2); display: block; }
.cuadros i.on { background: #FFD400; }
.eti { position: absolute; padding: 14px 26px; border-radius: 18px; background: #fff; color: #13183a; font-size: 40px; max-width: 600px; width: max-content; text-align: center; line-height: 1.15; box-shadow: 0 8px 0 rgba(0,0,0,.3); }
.eti small { display: block; font-size: 27px; color: #4a5070; margin-top: 4px; }
.tarjeta { position: absolute; right: 56px; top: 560px; padding: 22px 28px; border-radius: 26px; background: rgba(10,14,32,.85); border: 3px solid rgba(255,255,255,.16); color: #fff; font-size: 30px; min-width: 230px; }
.tarjeta b { display: block; font-size: 80px; line-height: 1.05; }
.barra { height: 15px; border-radius: 8px; background: rgba(255,255,255,.14); margin-top: 12px; overflow: hidden; }
.barra i { display: block; height: 100%; border-radius: 8px; }
.items { position: absolute; right: 50px; top: 600px; width: 520px; display: flex; flex-direction: column; gap: 22px; }
.item { display: flex; align-items: center; gap: 18px; padding: 20px 24px; border-radius: 22px; background: rgba(255,255,255,.96); color: #13183a; font-size: 38px; box-shadow: 0 8px 0 rgba(0,0,0,.3); }
.item i { flex: none; width: 50px; height: 50px; border-radius: 14px; background: #3ddc84; color: #fff; display: flex; align-items: center; justify-content: center; font-style: normal; font-size: 34px; }
.dato { position: absolute; left: 0; right: 0; top: 400px; text-align: center; color: #FFD400; font-size: 210px; line-height: 1; text-shadow: 0 10px 0 rgba(0,0,0,.35); }
.dato small { display: block; color: #fff; font-size: 48px; margin-top: 10px; }
</style></head><body><canvas id="lienzo" width="1080" height="1920"></canvas><div id="capa"></div><script>
${PAGINA}
</script></body></html>`;
}

// El motor y la biblioteca de escenas (corre dentro de Chrome).
const PAGINA = String.raw`
const W = 1080, H = 1920;
const ctx = document.getElementById('lienzo').getContext('2d');
const capa = document.getElementById('capa');
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const ease = (x) => { x = clamp(x); return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const out = (x) => 1 - Math.pow(1 - clamp(x), 3);
const back = (x) => { x = clamp(x); const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const lerp = (a, b, x) => a + (b - a) * x;
const hex = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
const rnd = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function rotX(p, a) { const c = Math.cos(a), s = Math.sin(a); return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c]; }
function rotY(p, a) { const c = Math.cos(a), s = Math.sin(a); return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]; }
function rotZ(p, a) { const c = Math.cos(a), s = Math.sin(a); return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]]; }
const CARAS = [[[0, 1, 2, 3], [0, 0, -1]], [[5, 4, 7, 6], [0, 0, 1]], [[4, 0, 3, 7], [-1, 0, 0]], [[1, 5, 6, 2], [1, 0, 0]], [[3, 2, 6, 7], [0, 1, 0]], [[4, 5, 1, 0], [0, -1, 0]]];
const LUZ = (() => { const l = [-0.45, 0.8, -0.55]; const n = Math.hypot(...l); return l.map((x) => x / n); })();
let caras = [], cam = {}, tinte = 0, caja2d = null, MIDIENDO = false;
function caja(x, y, z, w, h, d, color, tr, alfa = 1) {
  const v = [];
  for (const [sx, sy, sz] of [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]) v.push(tr([x + sx * w / 2, y + sy * h / 2, z + sz * d / 2]));
  let c = hex(color);
  if (tinte > 0) c = c.map((x, k) => lerp(x, [255, 212, 0][k], tinte));
  for (const [idx, nl] of CARAS) {
    const o = tr([x, y, z]), m = tr([x + nl[0], y + nl[1], z + nl[2]]);
    caras.push({ pts: idx.map((i) => v[i]), n: [m[0] - o[0], m[1] - o[1], m[2] - o[2]], c, alfa });
  }
}
function aCam(p) { let q = [p[0] - cam.tx, p[1] - cam.ty, p[2] - cam.tz]; q = rotY(q, cam.yaw); q = rotX(q, cam.pitch); return [q[0], q[1], q[2] + cam.dist]; }
const proj = (p) => { const q = aCam(p); return [cam.cx + cam.f * q[0] / q[2], cam.oy - cam.f * q[1] / q[2]]; };
function pintar() {
  const vis = [];
  for (const f of caras) {
    const pc = f.pts.map(aCam);
    const n = rotX(rotY(f.n, cam.yaw), cam.pitch);
    const ce = pc.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4, a[2] + p[2] / 4], [0, 0, 0]);
    if (n[0] * ce[0] + n[1] * ce[1] + n[2] * ce[2] >= 0 || pc.some((p) => p[2] < 1)) continue;
    const luz = Math.max(0, f.n[0] * LUZ[0] + f.n[1] * LUZ[1] + f.n[2] * LUZ[2]);
    const k = 0.5 + 0.55 * luz + (f.n[1] > 0.9 ? 0.08 : 0);
    vis.push({ z: Math.max(...pc.map((p) => p[2])) * 0.35 + ce[2] * 0.65, pc, col: f.c.map((x) => Math.min(255, Math.round(x * k))), alfa: f.alfa });
  }
  vis.sort((a, b) => b.z - a.z);
  for (const f of vis) {
    ctx.globalAlpha = f.alfa; ctx.beginPath();
    f.pc.forEach((p, i) => { const sx = cam.cx + cam.f * p[0] / p[2], sy = cam.oy - cam.f * p[1] / p[2]; i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy);
      if (caja2d && f.alfa > 0.5) { caja2d[0] = Math.min(caja2d[0], sx); caja2d[1] = Math.min(caja2d[1], sy); caja2d[2] = Math.max(caja2d[2], sx); caja2d[3] = Math.max(caja2d[3], sy); } });
    ctx.closePath(); ctx.fillStyle = 'rgb(' + f.col + ')'; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.22)'; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.globalAlpha = 1; caras = [];
}
const T = (padre, o = {}) => { const { px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0, tx = 0, ty = 0, tz = 0 } = o; return (p) => {
  let q = [p[0] - px, p[1] - py, p[2] - pz]; q = rotZ(q, rz); q = rotX(q, rx); q = rotY(q, ry);
  return padre([q[0] + px + tx, q[1] + py + ty, q[2] + pz + tz]); }; };
const MUNDO = (p) => p;

/* ----- La mascota ----- */
let COL = { camisa: '#2f6fe0', gorra: '#1b2a6b' };
function mascota(e) {
  const C = { piel: '#f1c08f', pantalon: '#1c2340', zapato: '#2a2a2a', ojo: '#15182a', boca: '#6b2a1f' };
  const base = T(MUNDO, { tx: e.x, ty: e.y || 0, ry: e.giro || 0 });
  const pI = T(base, { px: -1.3, py: 6, rx: e.paso || 0 }), pD = T(base, { px: 1.3, py: 6, rx: -(e.paso || 0) });
  caja(-1.3, 3.25, 0, 2.2, 5.5, 2.4, C.pantalon, pI); caja(-1.3, 0.5, -0.4, 2.4, 1, 3.2, C.zapato, pI);
  caja(1.3, 3.25, 0, 2.2, 5.5, 2.4, C.pantalon, pD); caja(1.3, 0.5, -0.4, 2.4, 1, 3.2, C.zapato, pD);
  caja(0, 9, 0, 6, 6, 3.2, COL.camisa, base); caja(0, 6.4, 0, 6.2, 0.8, 3.4, '#14193a', base); caja(0, 6.4, -1.75, 1.2, 0.8, 0.2, '#FFD400', base);
  caja(-1.4, 10.2, -1.65, 1.8, 1.4, 0.15, '#ffffff', base); caja(-1.4, 10.2, -1.75, 1.0, 0.6, 0.12, COL.gorra, base);
  const bI = T(base, { px: -3.6, py: 11.4, rz: e.bI || 0, rx: e.bIx || 0 });
  caja(-3.9, 9.3, 0, 1.8, 4.6, 2, COL.camisa, bI); caja(-3.9, 6.3, 0, 1.8, 1.8, 2, C.piel, bI);
  if (e.pulgar) caja(-3.9, 7.6, -0.6, 0.6, 1.1, 0.6, C.piel, bI);
  const bD = T(base, { px: 3.6, py: 11.4, rx: e.bD || 0, rz: e.bDz || 0 });
  caja(3.9, 9.3, 0, 1.8, 4.6, 2, COL.camisa, bD); caja(3.9, 6.3, 0, 1.8, 1.8, 2, C.piel, bD);
  if (e.herramienta) { const dz = T(bD, { px: 3.9, py: 6.3, rx: -Math.PI / 2 }); caja(3.9, 5.2, 0, 0.9, 2.2, 0.9, '#FFD400', dz); caja(3.9, 3.0, 0, 0.35, 2.4, 0.35, '#c9d1da', dz); }
  const cab = T(base, { py: 12, ry: e.cabeza || 0, rz: e.ladeo || 0 });
  caja(0, 15.2, 0, 6.2, 6.2, 6.2, C.piel, cab);
  caja(0, 18.5, 0, 6.6, 1.4, 6.6, COL.gorra, cab); caja(0, 17.95, -4.1, 6.0, 0.5, 2.6, COL.gorra, cab); caja(0, 18.6, -3.35, 1.4, 0.9, 0.15, '#FFD400', cab);
  caja(-3.15, 16.6, 1.2, 0.3, 2.2, 3.6, '#4a2a17', cab); caja(3.15, 16.6, 1.2, 0.3, 2.2, 3.6, '#4a2a17', cab);
  const ab = e.ojos == null ? 1 : e.ojos;
  caja(-1.4, 15.6, -3.15, 1.1, 1.5 * ab + 0.1, 0.15, C.ojo, cab); caja(1.4, 15.6, -3.15, 1.1, 1.5 * ab + 0.1, 0.15, C.ojo, cab);
  if (ab > 0.5) { caja(-1.2, 16.0, -3.25, 0.4, 0.4, 0.1, '#ffffff', cab); caja(1.6, 16.0, -3.25, 0.4, 0.4, 0.1, '#ffffff', cab); }
  if (e.cejas) { caja(-1.4, 17.0, -3.15, 1.4, 0.3, 0.12, '#4a2a17', T(cab, { px: -1.4, py: 17, rz: 0.35 })); caja(1.4, 17.0, -3.15, 1.4, 0.3, 0.12, '#4a2a17', T(cab, { px: 1.4, py: 17, rz: -0.35 })); }
  caja(-2.3, 14.1, -3.12, 0.9, 0.6, 0.1, '#f29a85', cab); caja(2.3, 14.1, -3.12, 0.9, 0.6, 0.1, '#f29a85', cab);
  if (e.triste) { caja(0, 13.4, -3.15, 1.6, 0.4, 0.15, C.boca, cab); caja(-1.0, 13.05, -3.15, 0.45, 0.45, 0.15, C.boca, cab); caja(1.0, 13.05, -3.15, 0.45, 0.45, 0.15, C.boca, cab); }
  else { const s = e.boca || 0.5; caja(0, 13.15 - s * 0.2, -3.15, 1.6, 0.45 + s * 0.5, 0.15, C.boca, cab); caja(-1.0, 13.55, -3.15, 0.45, 0.45, 0.15, C.boca, cab); caja(1.0, 13.55, -3.15, 0.45, 0.45, 0.15, C.boca, cab); }
}
// Poses: siempre con los brazos en ángulos naturales (nada de brazos dentro de la cabeza ni manos al revés).
function pose(nombre, t, u) {
  const parpadeo = (t % 2.3) < 0.11 ? 0.1 : 1;
  if (nombre === 'saluda') return { bI: -2.5 + Math.sin(t * 11) * 0.3, bIx: -0.25, bD: 0.1, ojos: parpadeo, boca: 0.8 };
  if (nombre === 'senala') return { bD: -1.45, bDz: 0.25, bI: 0.12, ojos: parpadeo, boca: 0.6, cabeza: -0.25 };
  if (nombre === 'repara') return { bD: -1.35 + Math.sin(t * 14) * 0.22, bDz: 0.15, bI: -0.45, herramienta: true, ojos: parpadeo, boca: 0.4, cabeza: -0.2 };
  if (nombre === 'celebra') return { y: Math.max(0, Math.sin(t * 5.5)) * 1.8, bI: -2.4, bIx: -0.6, pulgar: true, bD: -0.2, ojos: 1, boca: 1, ladeo: Math.sin(t * 3) * 0.06 };
  if (nombre === 'preocupado') return { bI: -2.2, bIx: -0.9, bD: -0.9, bDz: 2.2, ojos: parpadeo, triste: true, cejas: true, ladeo: Math.sin(t * 2) * 0.05 };
  return { ojos: parpadeo, boca: 0.5 };
}

/* ----- Equipos vistos por fuera ----- */
function fueraPortatil(x, est, t) {
  const b = T(MUNDO, { tx: x, ry: -0.35 });
  caja(0, 0.45, 0, 11, 0.9, 7.5, '#a7b0bb', b); caja(0, 0.95, -0.4, 9.6, 0.12, 4.6, est.resaltar === 'teclado' ? '#ffd400' : '#3a4250', b); caja(0, 0.95, 2.6, 3.2, 0.12, 1.6, '#8a929d', b);
  const tapa = T(b, { pz: 3.7, py: 0.9, rx: 1.85 });
  caja(0, 1.2, -0.1, 11, 0.6, 7.6, '#a7b0bb', tapa);
  const scr = est.estado === 'falla' ? (Math.sin(t * 8) > 0 ? '#9b1c1c' : '#6e1515') : est.estado === 'feliz' ? '#0f5132' : '#16213e';
  caja(0, 0.86, -0.1, 10, 0.12, 6.6, est.resaltar === 'pantalla' ? '#3a6df0' : scr, tapa);
  if (est.estado === 'feliz') { for (const [a, c] of [[-1.6, -0.6], [1.6, -0.6]]) caja(a, 0.78, c, 0.9, 0.1, 0.9, '#5ef08f', tapa); caja(0, 0.78, 1.4, 3.4, 0.1, 0.7, '#5ef08f', tapa); caja(-1.9, 0.78, 0.9, 0.7, 0.1, 0.7, '#5ef08f', tapa); caja(1.9, 0.78, 0.9, 0.7, 0.1, 0.7, '#5ef08f', tapa); }
  else if (est.estado === 'falla') { caja(0, 0.78, -0.4, 0.9, 0.1, 2.6, '#ffd2d2', tapa); caja(0, 0.78, 1.8, 0.9, 0.1, 0.9, '#ffd2d2', tapa); }
  return [x, 4, 0];
}
function fueraPC(x, est, t) {
  const b = T(MUNDO, { tx: x, ry: -0.45 });
  caja(0, 7, 0, 6.5, 14, 13, '#2c313c', b);
  caja(0, 7, -6.55, 6.1, 13.4, 0.2, '#363c49', b);
  for (let i = 0; i < 7; i++) caja(0, 2.2 + i * 1.5, -6.7, 4.6, 0.4, 0.1, '#20242c', b);
  caja(0, 13, -6.7, 1.1, 1.1, 0.15, est.estado === 'falla' ? '#ff4d4d' : '#3ba3ff', b);
  const luz = est.estado === 'feliz' ? '#3ddc84' : est.estado === 'falla' ? '#ff4d4d' : '#7b5cff';
  caja(-3.3, 7, 0, 0.15, 12.5, 12, '#11151c', b); caja(-3.4, 7, 0, 0.1, 0.4, 11.5, luz, b); caja(-3.4, 1.2, 0, 0.1, 0.4, 11.5, luz, b);
  return [x, 9, 0];
}
function fueraImpresora(x, est, t) {
  const b = T(MUNDO, { tx: x, ry: -0.35 });
  caja(0, 2.6, 0, 14, 5.2, 9.5, '#e8ebf0', b); caja(0, 5.4, 0.5, 13.4, 0.5, 8.4, '#d2d7df', b);
  caja(0, 6.9, 4.6, 8, 0.15, 4, '#ffffff', T(b, { px: 0, py: 5.6, pz: 3.4, rx: 1.0 }));
  caja(4.8, 4.0, -4.8, 2.6, 1.0, 0.2, '#2b3245', b);
  caja(5.5, 4.0, -4.95, 0.5, 0.5, 0.1, est.estado === 'falla' ? (Math.sin(t * 9) > 0 ? '#ff4d4d' : '#5a1d1d') : '#3ddc84', b);
  caja(0, 1.4, -4.9, 10, 0.4, 0.3, '#9aa3ad', b);
  const sale = est.estado === 'feliz' ? clamp((t % 2.2) / 2.2) * 4 : 1.2;
  caja(0, 1.5, -4.75 - sale / 2, 7.6, 0.08, sale, '#ffffff', b);
  if (est.estado === 'falla') for (let i = 0; i < 6; i++) caja((rnd(i) - 0.5) * 5, 1.9 + rnd(i + 2) * 0.8, -5.2 - rnd(i + 4) * 1.4, 1.1, 0.7, 0.9, '#f4f4f4', T(b, { ry: rnd(i) * 3 }));
  return [x, 4, 0];
}
function fueraConsola(x, est, t) {
  const b = T(MUNDO, { tx: x, ry: -0.3 });
  caja(0, 1.4, 0, 12, 2.8, 9, '#1d2028', b); caja(0, 2.9, 0, 12.2, 0.25, 9.2, '#f0f2f5', b);
  caja(0, 1.4, -4.55, 9, 0.25, 0.1, est.estado === 'falla' ? '#ff4d4d' : est.estado === 'feliz' ? '#3ddc84' : '#3ba3ff', b);
  caja(-3.5, 2.0, -4.55, 3, 0.25, 0.1, '#0d0f14', b);
  controlMando(T(MUNDO, { tx: x + 1, tz: -8.5, ry: -0.2 }), est, t, false);
  return [x, 3, 0];
}
function controlMando(b, est, t, abierto) {
  const ab = abierto ? est.mover('control') : { ty: 0 };
  caja(0, 0.6, 0, 6, 1.2, 3.2, '#2a2e38', b); caja(-2.8, 0.55, 1.2, 2, 1.1, 2.6, '#2a2e38', b); caja(2.8, 0.55, 1.2, 2, 1.1, 2.6, '#2a2e38', b);
  caja(-1.4, 1.35 + ab.ty, -0.3, 0.9, 0.7, 0.9, '#11131a', b); caja(1.4, 1.35 + ab.ty, 0.6, 0.9, 0.7, 0.9, '#11131a', b);
  for (const [a, c, col] of [[2.4, -0.6, '#3ddc84'], [3.0, -0.1, '#ff4d4d'], [1.8, -0.1, '#3ba3ff'], [2.4, 0.4, '#FFD400']]) caja(a, 1.3, c, 0.4, 0.2, 0.4, col, b);
  caja(-2.6, 1.3, -0.3, 1.0, 0.2, 0.35, '#5a6070', b); caja(-2.6, 1.3, -0.3, 0.35, 0.2, 1.0, '#5a6070', b);
}

/* ----- Equipos por dentro (vistos desde arriba) ----- */
// Cada pieza se dibuja con su movimiento (est.mover) y, si es la que se explica, con brillo amarillo que late.
function pieza(nombre, est, dibujar) {
  const m = est.mover(nombre);
  if (m.alfa <= 0.02) return;
  const viejo = tinte;
  tinte = est.resaltar === nombre ? est.brillo : 0;
  dibujar(T(MUNDO, { tx: m.tx, ty: m.ty, tz: m.tz || 0, rz: m.rz || 0 }), m.alfa);
  tinte = viejo;
}
function dentroPortatil(est, t) {
  const A = {};
  caja(0, 0.8, 0, 26, 1.6, 17, '#7d8794', MUNDO);
  pieza('placa', est, (tr) => { caja(0, 1.8, 0, 24, 0.4, 15, '#1f6b45', tr); for (const [x, z, w] of [[1.5, 5.5, 1.6], [3.8, 5.5, 1.2], [1.2, -1.8, 1]]) caja(x, 2.15, z, w, 0.3, w, '#20242e', tr); }); A.placa = [-8, 2, -2];
  pieza('bateria', est, (tr, a) => { caja(-4, 2.35, -5.2, 15, 0.7, 4.2, '#2b3245', tr, a); caja(-4, 2.75, -5.2, 6, 0.06, 1.4, '#4b5570', tr, a); }); A.bateria = [-4, 2.8, -5.2];
  pieza('ram', est, (tr, a) => { for (const z of [2.5, 5.2]) { caja(-10, 2.2, z, 5, 0.35, 1.6, '#30384a', tr, a); caja(-10, 2.42, z, 4, 0.1, 0.9, '#c9a227', tr, a); } }); A.ram = [-10, 2.4, 3.8];
  pieza('disco', est, (tr, a) => { caja(-2, 2.2, 5.6, 4.6, 0.3, 2.0, '#1a1d24', tr, a); caja(-2.6, 2.4, 5.6, 1.6, 0.1, 1.2, '#c9d1da', tr, a); }); A.disco = [-2, 2.4, 5.6];
  caja(-3, 2.15, 1.2, 3.6, 0.3, 3.6, '#2a5a3c', MUNDO); caja(-3, 2.38, 1.2, 2.2, 0.16, 2.2, '#b9c3cf', MUNDO);
  pastaYJeringa(est, t, [-3, 2.46, 1.2]); A.pasta = [-3, 2.5, 1.2];
  ventilador(est, t, 7, -0.6, 3.4, 2.1); A.ventilador = [7, 3.2, -0.6];
  pieza('disipador', est, (tr, a) => { caja(-3, 2.68, 1.2, 3.8, 0.35, 3.8, '#c8743a', tr, a); caja(3.8, 2.95, 1.2, 13.4, 0.5, 1.0, '#c8743a', tr, a); for (let i = 0; i < 9; i++) caja(10.9, 2.8, -3.6 + i * 0.85, 1.6, 1.4, 0.3, '#d38a52', tr, a); }); A.disipador = [3.8, 3.2, 1.2];
  pintar();
  pieza('tapa', est, (tr, a) => { caja(0, 4.0, 0, 26, 0.6, 17, '#8e98a5', tr, a); for (let i = 0; i < 9; i++) caja(5 + i * 0.7, 4.32, -0.6, 0.3, 0.05, 6, '#6f7884', tr, a);
    for (const [x, z] of [[-12, -7.5], [-4, -7.5], [4, -7.5], [12, -7.5], [-12, 7.5], [-4, 7.5], [4, 7.5], [12, 7.5]]) caja(x, 4.45, z, 0.8, 0.3, 0.8, '#c9d1da', tr, a); }); A.tapa = [8, 4.3, 5];
  return A;
}
function dentroPC(est, t) {
  const A = {};
  caja(0, 0.3, 0, 16, 0.6, 24, '#2c313c', MUNDO);
  for (const [x, z, w, d] of [[-8, 0, 0.5, 24], [8, 0, 0.5, 24], [0, -12, 16, 0.5], [0, 12, 16, 0.5]]) caja(x, 3.2, z, w, 5.8, d, '#363c49', MUNDO);
  pieza('placa', est, (tr) => { caja(-0.5, 0.8, -3, 13, 0.4, 15, '#1f5a3c', tr); for (const [x, z] of [[-4, 2], [-5.5, -8], [2, 3.5]]) caja(x, 1.15, z, 1.6, 0.3, 1.6, '#20242e', tr); }); A.placa = [-5, 1.2, -8];
  caja(-1.5, 1.15, -5, 3.4, 0.3, 3.4, '#2a5a3c', MUNDO); caja(-1.5, 1.38, -5, 2.2, 0.16, 2.2, '#b9c3cf', MUNDO);
  pastaYJeringa(est, t, [-1.5, 1.46, -5]); A.pasta = [-1.5, 1.5, -5];
  pieza('ram', est, (tr, a) => { for (let i = 0; i < 4; i++) { caja(3.2 + i * 0.8, 2.3, -5, 0.35, 2.8, 6.5, i % 2 ? '#3a2a5a' : '#30384a', tr, a); caja(3.2 + i * 0.8, 3.75, -5, 0.4, 0.2, 6.5, '#7b5cff', tr, a); } }); A.ram = [4.4, 3.8, -5];
  pieza('disipador', est, (tr, a) => { caja(-1.5, 1.75, -5, 3.6, 0.4, 3.6, '#c8743a', tr, a); for (let i = 0; i < 10; i++) caja(-1.5, 2.3 + i * 0.42, -5, 4.4, 0.16, 4.4, '#cfd5de', tr, a); }); A.disipador = [-1.5, 6.5, -5];
  ventilador(est, t, -1.5, -5, 2.2, 6.6); A.ventilador = [-1.5, 7.2, -5];
  pieza('grafica', est, (tr, a) => { caja(-1, 1.9, 3.5, 12.5, 1.8, 4.2, '#1d2028', tr, a); caja(-1, 2.85, 3.5, 12.3, 0.1, 4.0, '#2d3240', tr, a);
    for (const fx of [-4, 2]) { const asp = T(tr, { px: fx, pz: 3.5, ry: est.aspa * 1.2 }); for (let i = 0; i < 7; i++) caja(fx + 0.9, 3.0, 3.5, 1.6, 0.12, 0.5, '#454c5c', T(asp, { px: fx, pz: 3.5, ry: i / 7 * Math.PI * 2 }), a); caja(fx, 3.05, 3.5, 0.8, 0.2, 0.8, '#7b5cff', tr, a); } }); A.grafica = [-1, 3, 3.5];
  pieza('fuente', est, (tr, a) => { caja(-2.5, 2.8, 9.3, 10, 4.4, 4.6, '#1a1d24', tr, a); for (let i = 0; i < 6; i++) caja(-2.5, 5.05, 7.6 + i * 0.65, 6, 0.1, 0.25, '#3a404c', tr, a); }); A.fuente = [-2.5, 5, 9.3];
  pieza('disco', est, (tr, a) => { caja(5.2, 1.2, 9.3, 3, 0.5, 4, '#2b3245', tr, a); caja(5.2, 1.5, 9.3, 2, 0.1, 2.6, '#c9d1da', tr, a); }); A.disco = [5.2, 1.6, 9.3];
  pintar();
  pieza('tapa', est, (tr, a) => { caja(0, 6.4, 0, 16.4, 0.4, 24.4, '#11151c', tr, a * 0.95); caja(0, 6.65, 0, 15.6, 0.1, 23.6, '#1d2433', tr, a); }); A.tapa = [5, 6.6, 6];
  return A;
}
function dentroImpresora(est, t) {
  const A = {};
  caja(0, 1.5, 0, 18, 3, 12, '#e8ebf0', MUNDO);
  for (const [x, z, w, d] of [[-8.75, 0, 0.5, 12], [8.75, 0, 0.5, 12], [0, 5.75, 18, 0.5], [0, -5.75, 18, 0.5]]) caja(x, 4, z, w, 2.4, d, '#dfe3ea', MUNDO);
  caja(0, 3.1, 0, 17, 0.2, 11, '#2a2f3a', MUNDO);
  caja(0, 4.2, 1.2, 16, 0.4, 0.4, '#9aa3ad', MUNDO);
  pieza('rodillo', est, (tr, a) => { caja(0, 3.6, -2.5, 15, 0.9, 0.9, '#11131a', tr, a); for (let i = 0; i < 6; i++) caja(-6 + i * 2.4, 3.6, -2.5, 0.5, 1.0, 1.0, '#3a404c', T(tr, { px: -6 + i * 2.4, py: 3.6, pz: -2.5, rx: est.aspa }), a); }); A.rodillo = [4, 3.6, -2.5];
  pieza('papel', est, (tr, a) => { caja(0, 3.35, -0.8 - (est.papel || 0) * 4, 8.5, 0.06, 6, '#ffffff', tr, a); }); A.papel = [-2, 3.4, -1];
  const carro = Math.sin(t * 1.6) * 5;
  pieza('cabezal', est, (tr, a) => { caja(carro, 4.8, 1.2, 4.6, 1.3, 2.6, '#3b4252', tr, a); }); A.cabezal = [carro, 5.2, 1.2];
  pieza('tinta', est, (tr, a) => { ['#00b4d8', '#e0218a', '#ffd60a', '#1a1a1a'].forEach((c, i) => caja(carro - 1.65 + i * 1.1, 6.2, 1.2, 0.9, 1.6, 2.0, c, tr, a)); }); A.tinta = [carro, 6.6, 1.2];
  pintar();
  pieza('tapa', est, (tr, a) => { caja(0, 5.6, 0, 18, 0.6, 12, '#d2d7df', tr, a); caja(0, 5.95, 0, 14, 0.1, 8, '#c4cad3', tr, a); }); A.tapa = [6, 6, 3];
  return A;
}
function dentroConsola(est, t) {
  const A = {};
  if (est.resaltar === 'control') { controlMando(T(MUNDO, { tx: 0 }), est, t, true); pintar(); A.control = [-1.4, 1.8, -0.3]; return A; }
  caja(0, 0.6, 0, 20, 1.2, 14, '#1d2028', MUNDO);
  for (const [x, z, w, d] of [[-9.75, 0, 0.5, 14], [9.75, 0, 0.5, 14], [0, 6.75, 20, 0.5], [0, -6.75, 20, 0.5]]) caja(x, 2.2, z, w, 2.4, d, '#2a2e38', MUNDO);
  pieza('placa', est, (tr) => caja(-2, 1.4, 0, 12, 0.3, 11, '#1f5a3c', tr));
  caja(-3, 1.75, 0.5, 3.4, 0.3, 3.4, '#2a5a3c', MUNDO); caja(-3, 1.98, 0.5, 2.2, 0.16, 2.2, '#b9c3cf', MUNDO);
  pastaYJeringa(est, t, [-3, 2.06, 0.5]); A.pasta = [-3, 2.1, 0.5];
  pieza('disipador', est, (tr, a) => { caja(-3, 2.3, 0.5, 4, 0.4, 4, '#c8743a', tr, a); for (let i = 0; i < 7; i++) caja(-3, 2.9, -1.2 + i * 0.6, 4.6, 0.8, 0.2, '#cfd5de', tr, a); });
  ventilador(est, t, 5.5, 2.5, 3.0, 2.4); A.ventilador = [5.5, 2.8, 2.5];
  pieza('lector', est, (tr, a) => { caja(5, 1.7, -3.8, 7, 0.8, 4.4, '#30343f', tr, a); caja(5, 2.15, -3.8, 3.6, 0.08, 3.6, '#cfd8e6', T(tr, { px: 5, pz: -3.8, ry: est.aspa }), a); caja(5, 2.2, -3.8, 0.8, 0.1, 0.8, '#30343f', tr, a); }); A.lector = [5, 2.2, -3.8];
  pieza('fuente', est, (tr, a) => { caja(-7.2, 1.9, -3.6, 4, 1.6, 5, '#14161c', tr, a); for (let i = 0; i < 5; i++) caja(-7.2, 2.75, -5.4 + i * 0.9, 3, 0.08, 0.3, '#3a404c', tr, a); }); A.fuente = [-7.2, 2.8, -3.6];
  pintar();
  pieza('tapa', est, (tr, a) => { caja(0, 3.6, 0, 20.4, 0.4, 14.4, '#f0f2f5', tr, a); caja(0, 3.85, -3, 16, 0.1, 0.8, '#d0d4da', tr, a); }); A.tapa = [6, 3.8, 3];
  return A;
}
function ventilador(est, t, fx, fz, R, y) {
  pieza('ventilador', est, (tr, a) => {
    caja(fx, y - 0.6, fz, R * 2.2, 0.2, R * 2.2, '#2a2f3a', tr, a);
    for (let i = 0; i < 18; i++) { const g = i / 18 * Math.PI * 2; caja(fx + Math.cos(g) * R, y, fz + Math.sin(g) * R, 1.1, 1.0, 1.1, '#323846', tr, a); }
    const asp = T(tr, { px: fx, pz: fz, ry: est.aspa });
    for (let i = 0; i < 7; i++) caja(fx + R * 0.48, y - 0.1, fz, R * 0.75, 0.16, R * 0.27, '#3d4556', T(asp, { px: fx, pz: fz, ry: i / 7 * Math.PI * 2 }), a);
    caja(fx, y, fz, R * 0.45, 0.5, R * 0.45, '#596276', tr, a);
  });
  if (est.polvo > 0.02 && est.dePolvo === 'ventilador') polvo(est, fx, y + 0.6, fz, R);
}
function polvo(est, x, y, z, R) {
  if (MIDIENDO) return;
  const g0 = R / 3.4;
  const vuelo = 1 - est.polvo;
  for (let i = 0; i < 24; i++) { const g = rnd(i + 60) * Math.PI * 2, r = rnd(i + 70) * R;
    caja(x + Math.cos(g) * r + vuelo * (rnd(i) - 0.3) * 18 * g0, y + vuelo * (6 + rnd(i + 1) * 10) * g0, z + Math.sin(g) * r + vuelo * (rnd(i + 2) - 0.5) * 8 * g0,
      (0.45 + rnd(i + 5) * 0.5) * g0, 0.32 * g0, (0.45 + rnd(i + 6) * 0.5) * g0, rnd(i) > 0.5 ? '#9b9185' : '#b8ad9c', MUNDO, Math.min(1, est.polvo * 2)); }
}
function pastaYJeringa(est, t, [x, y, z]) {
  if (est.vieja > 0.02) for (let i = 0; i < 6; i++) caja(x + (rnd(i + 40) - 0.5) * 1.6, y + 0.04, z + (rnd(i + 50) - 0.5) * 1.6, 0.5 + rnd(i) * 0.6, 0.08, 0.5 + rnd(i + 3) * 0.5, '#8a8f88', MUNDO, est.vieja);
  if (est.nueva > 0.02) { const k = 0.25 + est.nueva * 0.95; caja(x, y + 0.02 + k * 0.18, z, k, k * 0.38, k, '#d9dde3', MUNDO); }
  if (est.jeringa > 0.01) { const j = y + 0.5 + (1 - out(est.jeringa)) * 10; caja(x, j + 3.2, z, 1.1, 4.2, 1.1, '#f2f4f7', MUNDO); caja(x, j + 0.8, z, 0.5, 1.0, 0.5, '#9aa3ad', MUNDO); caja(x, j + 5.6, z, 1.6, 0.4, 1.6, '#3b82f6', MUNDO); }
  if (est.copo >= 0) { const cx2 = x + Math.sin(est.copo * Math.PI * 6) * 1.2, cz = z + Math.cos(est.copo * Math.PI * 4) * 0.8;
    caja(cx2, y + 0.6, cz, 0.9, 0.7, 0.9, '#ffffff', MUNDO); caja(cx2 + 1.6, y + 1.2, cz, 3, 0.25, 0.25, '#e9d9b5', T(MUNDO, { px: cx2, py: y + 0.6, pz: cz, rz: 0.4 })); }
}

/* ----- Fondo ----- */
function fondo(t, tono) {
  const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, tono[0]); g.addColorStop(0.55, tono[1]); g.addColorStop(1, '#05070f');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const r = ctx.createRadialGradient(540, 1000, 50, 540, 1000, 720); r.addColorStop(0, tono[2]); r.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = r; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 2;
  for (let i = -12; i <= 12; i++) { ctx.beginPath(); ctx.moveTo(540 + i * 40, 1180); ctx.lineTo(540 + i * 260, H); ctx.stroke(); }
  for (let k = 0; k < 10; k++) { const y = 1180 + Math.pow(((k + (t * 0.6) % 1) / 10), 2) * 760; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.restore();
}
const TONOS = { problema: ['#1a0f14', '#2a1216', 'rgba(255,80,40,0.35)'], celebra: ['#081c18', '#0c2b24', 'rgba(61,220,132,0.35)'], antes_despues: ['#081c18', '#0c2b24', 'rgba(61,220,132,0.3)'],
  paso: ['#101a1f', '#132a33', 'rgba(60,200,255,0.3)'], por_dentro: ['#121731', '#18204a', 'rgba(80,120,255,0.35)'], presenta: ['#121731', '#18204a', 'rgba(80,120,255,0.35)'],
  lista: ['#141228', '#1f1a40', 'rgba(150,110,255,0.3)'], dato: ['#1a1410', '#2a1d14', 'rgba(255,170,60,0.3)'] };
function plataforma() { for (let i = -7; i <= 7; i++) for (let j = -4; j <= 4; j++) { const x = i * 2.4, z = j * 2.4; if ((x * x) / 300 + (z * z) / 110 > 1) continue; caja(x, -1.0, z, 2.4, 2.0, 2.4, (i + j) % 2 ? '#eef1f7' : '#e3e8f1', MUNDO); } pintar(); }
function sombra(x, z, k = 1) { const [sx, sy] = proj([x, 0.05, z]); ctx.save(); ctx.fillStyle = 'rgba(20,25,45,0.3)'; ctx.beginPath(); ctx.ellipse(sx, sy, 150 * k * cam.f / 1500, 40 * k * cam.f / 1500, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }

/* ----- Textos ----- */
let TAM = 118;
function linea(txt, x, cls) { const e = back(x); return '<span class="lin ' + (cls || '') + '" style="font-size:' + TAM + 'px;opacity:' + clamp(x * 3) + ';transform:translateY(' + ((1 - e) * 70) + 'px) scale(' + (0.6 + 0.4 * e) + ')">' + esc(txt) + '</span>'; }
function partir(t) { const p = String(t || '').trim().split(/\s+/).filter(Boolean); if (p.length < 2) return [p.join(' '), '']; const k = Math.ceil(p.length / 2); return [p.slice(0, k).join(' '), p.slice(k).join(' ')]; }
function etiqueta(txt, sub, p3, x, amplia) {
  if (x <= 0 || !txt) return '';
  const [px, py] = proj(p3); const lado = px < 540 ? 1 : -1;
  // En tomas amplias va arriba a la derecha del equipo (nunca sobre la cara del muñeco).
  const ex = amplia ? clamp(px + 140, 300, 820) : clamp(px + lado * 330, 230, 850), ey = amplia ? clamp(py - 330, 560, 1000) : clamp(py - 210, 620, 1150);
  const e = back(x);
  ctx.save(); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 5; ctx.globalAlpha = clamp(x * 3);
  ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(lerp(px, ex, clamp(x * 1.5)), lerp(py, ey, clamp(x * 1.5))); ctx.stroke();
  ctx.fillStyle = '#FFD400'; ctx.beginPath(); ctx.arc(px, py, 13, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#13183a'; ctx.lineWidth = 4; ctx.stroke(); ctx.restore();
  return '<div class="eti" data-eti="1" style="left:' + ex + 'px;top:' + ey + 'px;opacity:' + clamp(x * 3) + ';transform:translate(-50%,-50%) scale(' + e + ')">' + esc(txt) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>';
}
function tarjetaValor(medida, valor, col, x, pct) {
  const e = back(x);
  return '<div class="tarjeta" style="opacity:' + clamp(x * 3) + ';transform:translateX(' + ((1 - e) * 120) + 'px)">' + esc(medida || 'Temperatura') + '<b style="color:' + col + '">' + esc(valor) + '</b><div class="barra"><i style="width:' + Math.round(clamp(pct) * 100) + '%;background:' + col + '"></i></div></div>';
}
// Un valor que se puede animar: "95°C" → "45°C" cuenta hacia abajo; si no son números, cambia a la mitad.
function mezclaValor(a, b, x) { const na = parseFloat(String(a).replace(',', '.')), nb = parseFloat(String(b).replace(',', '.'));
  if (isFinite(na) && isFinite(nb)) { const suf = String(b).replace(/^[\d.,\s-]+/, ''); const v = lerp(na, nb, x); return (Math.abs(nb) < 10 && nb % 1 ? v.toFixed(1) : Math.round(v)) + suf; }
  return x < 0.5 ? a : b; }

/* ----- La escena ----- */
let S = null, AJ = { f: 1, dy: 0 };
window.configurar = function (cfg) {
  S = cfg; COL = { camisa: cfg.colores && cfg.colores.camisa || '#2f6fe0', gorra: cfg.colores && cfg.colores.gorra || '#1b2a6b' };
  AJ = { f: 1, dy: 0, dx: 0 };
  // Revisión 1: el título cabe en el ancho (si no, letra más pequeña).
  const [l1, l2] = partir(S.anim.titulo);
  TAM = 118;
  const medir = document.createElement('span'); medir.className = 'lin'; medir.style.cssText = 'position:absolute;visibility:hidden;font-size:118px'; capa.appendChild(medir);
  for (const l of [l1, l2]) { medir.textContent = l; const w = medir.getBoundingClientRect().width; if (w > 980) TAM = Math.min(TAM, Math.floor(118 * 980 / w)); }
  medir.remove();
  const avisos = [];
  if (TAM < 64) avisos.push('título muy largo');
  // Revisión 2: el dibujo (muñeco, equipo, piezas) queda dentro del escenario; si no, la cámara se aleja o se centra.
  let bb = [1e9, 1e9, -1e9, -1e9];
  MIDIENDO = true; // sin humo, polvo, destellos ni la caída inicial: solo lo que debe quedar siempre a la vista
  for (let k = 0; k <= 8; k++) { caja2d = [1e9, 1e9, -1e9, -1e9]; window.render(S.dur * (0.25 + 0.75 * k / 8), true); bb = [Math.min(bb[0], caja2d[0]), Math.min(bb[1], caja2d[1]), Math.max(bb[2], caja2d[2]), Math.max(bb[3], caja2d[3])]; }
  caja2d = null; MIDIENDO = false;
  const zona = [50, 540, 1030, 1270]; // izquierda, arriba, derecha, abajo (debajo van los subtítulos)
  if (bb[2] > bb[0]) {
    const fx = (zona[2] - zona[0]) / (bb[2] - bb[0]), fy = (zona[3] - zona[1]) / (bb[3] - bb[1]);
    const f = Math.min(1, fx, fy);
    AJ.f = f < 1 ? f * 0.97 : 1;
    const cxn = 540 + (( bb[0] + bb[2]) / 2 - 540) * AJ.f, cyn = 1000 + ((bb[1] + bb[3]) / 2 - 1000) * AJ.f;
    AJ.dx = clamp(((zona[0] + zona[2]) / 2) - cxn, -300, 300) * (bb[0] * AJ.f < zona[0] || bb[2] > zona[2] ? 1 : 0);
    AJ.dy = clamp(((zona[1] + zona[3]) / 2) - cyn, -300, 300) * (bb[1] < zona[1] || bb[3] > zona[3] ? 1 : 0);
    if (f < 0.55) avisos.push('el dibujo no cabía y quedó pequeño');
  }
  window.render(0);
  // Revisión 3: etiquetas, listas y tarjetas dentro de la pantalla.
  for (let k = 0; k <= 4; k++) { window.render(S.dur * (0.5 + k / 10)); for (const el of capa.querySelectorAll('.eti,.item,.tarjeta')) { const r = el.getBoundingClientRect(); if (r.left < 0 || r.right > W || r.top < 0 || r.bottom > H) { if (!avisos.includes('etiqueta fuera')) avisos.push('etiqueta fuera'); } } }
  window.render(0);
  return { tam: TAM, ajuste: AJ, avisos };
};
window.render = function (t, medir) {
  const a = S.anim, D = S.dur, u = t / D;
  ctx.clearRect(0, 0, W, H);
  const dentro = a.plantilla === 'por_dentro' || a.plantilla === 'paso';
  fondo(t, TONOS[a.plantilla] || TONOS.presenta);
  // Movimientos de la pieza según la acción (ventana: 25 % a 80 % de la escena).
  const w = clamp((u - 0.22) / 0.55);
  const est = { resaltar: a.pieza, brillo: dentro ? 0.35 * (0.5 + 0.5 * Math.sin(t * 6)) * (a.accion === 'mostrar' || a.accion === 'falla' ? 1 : 0.5) : 0, aspa: t * 4, polvo: 0, dePolvo: '', vieja: 0, nueva: 0, jeringa: 0, copo: -1, papel: 0 };
  const mov = {};
  const quitarDe = (n, x) => { mov[n] = { ty: ease(x) * 9, tx: ease(x) * 14, alfa: 1 - clamp((x - 0.7) / 0.3) }; };
  if (dentro) {
    if (a.pieza !== 'tapa') mov.tapa = { alfa: 0 };
    if (a.pieza === 'tapa') { if (a.accion === 'poner') mov.tapa = { ty: (1 - ease(w)) * 10, tx: (1 - ease(w)) * 16, alfa: clamp(w * 3) }; else if (a.accion !== 'mostrar') quitarDe('tapa', w); }
    else if (a.pieza === 'pasta') {
      const lev = a.accion === 'mostrar' || a.accion === 'falla' ? ease(clamp(u / 0.3)) : 1;
      mov.disipador = { ty: lev * 7, tx: -lev * 1.5, rz: -lev * 0.12, alfa: 1 };
      est.vieja = a.accion === 'aplicar' ? 0 : a.accion === 'cambiar' ? 1 - ease(clamp(w / 0.45)) : a.accion === 'limpiar' ? 1 - ease(w) : 1;
      if (a.accion === 'limpiar' || (a.accion === 'cambiar' && w < 0.45)) est.copo = a.accion === 'limpiar' ? (w > 0 && w < 1 ? w : -1) : (w > 0 && w < 0.45 ? w / 0.45 : -1);
      if (a.accion === 'aplicar' || a.accion === 'cambiar') { const k = a.accion === 'aplicar' ? w : clamp((w - 0.5) / 0.5); est.nueva = ease(clamp((k - 0.35) / 0.5)); est.jeringa = k > 0 && k < 0.95 ? clamp(k / 0.25) * (k > 0.8 ? 1 - (k - 0.8) / 0.15 : 1) : 0; }
    } else {
      if (a.accion === 'limpiar') { est.polvo = 1 - ease(w); est.dePolvo = a.pieza === 'ventilador' ? 'ventilador' : 'pieza'; }
      if (a.accion === 'quitar') quitarDe(a.pieza, w);
      if (a.accion === 'poner') mov[a.pieza] = { ty: (1 - out(w)) * 10, alfa: clamp(w * 4) };
      if (a.accion === 'cambiar') { if (w < 0.5) quitarDe(a.pieza, w * 2); else mov[a.pieza] = { ty: (1 - out((w - 0.5) * 2)) * 10, alfa: clamp((w - 0.5) * 8) }; }
      if (a.pieza === 'ventilador') est.aspa = t * (a.accion === 'limpiar' ? 9 : 4);
      if (a.pieza === 'papel') est.papel = ease(w);
    }
  }
  est.mover = (n) => Object.assign({ tx: 0, ty: 0, tz: 0, rz: 0, alfa: 1 }, mov[n] || {});
  let s = '';
  if (dentro) {
    const AN = ({ portatil: { tapa: [8, 4.3, 5], ventilador: [7, 3.2, -0.6], pasta: [-3, 2.5, 1.2], disipador: [3.8, 3.2, 1.2], ram: [-10, 2.4, 3.8], disco: [-2, 2.4, 5.6], bateria: [-4, 2.8, -5.2], placa: [-8, 2, -2] },
      pc: { tapa: [5, 6.6, 6], ventilador: [-1.5, 7.2, -5], pasta: [-1.5, 1.5, -5], disipador: [-1.5, 6.5, -5], ram: [4.4, 3.8, -5], disco: [5.2, 1.6, 9.3], fuente: [-2.5, 5, 9.3], grafica: [-1, 3, 3.5], placa: [-5, 1.2, -8] },
      impresora: { tapa: [6, 6, 3], cabezal: [0, 5.2, 1.2], tinta: [0, 6.6, 1.2], rodillo: [4, 3.6, -2.5], papel: [-2, 3.4, -1] },
      consola: { tapa: [6, 3.8, 3], ventilador: [5.5, 2.8, 2.5], pasta: [-3, 2.1, 0.5], lector: [5, 2.2, -3.8], fuente: [-7.2, 2.8, -3.6], control: [0, 1.4, 0] } })[a.equipo] || {};
    const foco = AN[a.pieza] || [0, 2, 0];
    const tam = { portatil: 74, pc: 78, impresora: 64, consola: a.pieza === 'control' ? 30 : 60 }[a.equipo] || 70;
    const acerca = a.pieza === 'tapa' ? 1 : 0.72;
    const k = ease(clamp(u / 0.35));
    cam = { yaw: -0.1 + Math.sin(t * 0.5) * 0.04, pitch: lerp(-0.6, -0.92, k), dist: lerp(tam * 1.05, tam * acerca, k), tx: lerp(0, foco[0] * 0.7, k), ty: lerp(3, foco[1] * 0.5 + 1.5, k), tz: lerp(0, foco[2] * 0.7, k), f: 1500, cx: 540, oy: 960 };
    cam.f *= AJ.f; cam.cx += AJ.dx || 0; cam.oy += AJ.dy || 0;
    const p = proj([0, 0.02, 0]); ctx.save(); ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(p[0], p[1], 600 * cam.f / 1500 * 60 / cam.dist, 200 * cam.f / 1500 * 60 / cam.dist, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    const A = (({ portatil: dentroPortatil, pc: dentroPC, impresora: dentroImpresora, consola: dentroConsola })[a.equipo] || dentroPortatil)(est, t);
    if (est.polvo > 0.02 && est.dePolvo === 'pieza') polvo(est, foco[0], foco[1] + 0.4, foco[2], a.pieza === 'control' ? 1.4 : 2.6);
    pintar();
    if (!medir) {
      if (a.plantilla === 'paso') { s += '<div class="paso" style="opacity:' + clamp(u * 6) + '">PASO ' + a.paso + ' / ' + Math.max(a.paso, a.total) + '</div><div class="cuadros">'; for (let i = 1; i <= Math.max(a.paso, a.total); i++) s += '<i class="' + (i <= a.paso ? 'on' : '') + '"></i>'; s += '</div>'; }
      s += etiqueta(a.etiqueta, a.sub, A[a.pieza] || foco, (t - 0.9) / 0.45);
    }
  } else {
    // Vistas amplias: la mascota a la izquierda y el equipo a la derecha, sobre una plataforma.
    const k = t;
    cam = { yaw: -0.15 + Math.sin(k * 0.6) * 0.06, pitch: -0.2, dist: 66 - Math.min(5, t * 0.8), tx: 0, ty: 9, tz: 0, f: 1500, cx: 540, oy: a.plantilla === 'dato' ? 1140 : 1010 };
    cam.f *= AJ.f; cam.cx += AJ.dx || 0; cam.oy += AJ.dy || 0;
    plataforma();
    const estado = a.plantilla === 'problema' ? 'falla' : (a.plantilla === 'celebra' || (a.plantilla === 'antes_despues' && u > 0.55)) ? 'feliz' : 'normal';
    const conMascota = a.mascota !== 'ninguna';
    const sinEquipo = a.plantilla === 'lista';
    const xe = sinEquipo ? 60 : conMascota ? 6.5 : 0;
    const xm = sinEquipo ? -9 : -6.5;
    if (!sinEquipo) sombra(xe, 0, 1.1); if (conMascota) sombra(xm, 0, 0.8);
    const fuera = ({ portatil: fueraPortatil, pc: fueraPC, impresora: fueraImpresora, consola: fueraConsola })[a.equipo] || fueraPortatil;
    const ancla = sinEquipo ? [xe, 4, 0] : fuera(xe, { estado, resaltar: a.pieza, mover: () => ({ ty: 0 }) }, t);
    // humo o destellos
    if (estado === 'falla' && !MIDIENDO) for (let i = 0; i < 12; i++) { const f = (t * 0.55 + rnd(i)) % 1, q = 0.6 + f * 1.5; caja(xe + (rnd(i + 3) - 0.5) * 5, ancla[1] + f * 12, (rnd(i + 7) - 0.5) * 3, q, q, q, f < 0.25 ? '#ff7a3d' : '#9aa0ab', MUNDO, (1 - f) * 0.8); }
    if (estado === 'feliz' && !MIDIENDO) for (let i = 0; i < 10; i++) { const f = (t * 0.8 + rnd(i)) % 1, q = 0.7 * Math.sin(f * Math.PI); caja(0, 0, 0, q, q, q, '#FFD400', T(MUNDO, { tx: xe + (rnd(i + 1) - 0.5) * 11, ty: 3 + rnd(i + 4) * 9, tz: (rnd(i + 9) - 0.5) * 3, ry: t * 3 + i, rx: t * 2 })); }
    if (conMascota) {
      const entra = a.plantilla === 'presenta' ? out(clamp(u / 0.15)) : 1;
      const caida = a.plantilla === 'presenta' ? (1 - entra) * 30 : 0;
      mascota(Object.assign({ x: xm, giro: sinEquipo ? 0.5 : 0.35 }, pose(a.mascota, t, u), { y: (pose(a.mascota, t, u).y || 0) + caida }));
    }
    pintar();
    if (!medir) {
      if (a.plantilla === 'antes_despues' || (a.plantilla === 'problema' && a.antes)) {
        const x = a.plantilla === 'problema' ? 1 : ease(clamp((u - 0.25) / 0.45));
        const v = a.plantilla === 'problema' ? (a.antes || '95°C') : mezclaValor(a.antes || '95°C', a.despues || '45°C', x);
        const bien = a.plantilla !== 'problema' && x > 0.6;
        s += tarjetaValor(a.medida, v, bien ? '#3ddc84' : x > 0.3 && a.plantilla !== 'problema' ? '#ffb020' : '#ff4d4d', (t - 0.5) / 0.45, bien ? 0.4 : 0.92);
      }
      if (a.plantilla === 'lista') s += '<div class="items">' + a.items.map((it, i) => { const x = (t - 0.5 - i * 0.45) / 0.4, e = back(x); return '<div class="item" style="opacity:' + clamp(x * 3) + ';transform:translateX(' + ((1 - e) * 140) + 'px)"><i>✓</i>' + esc(it) + '</div>'; }).join('') + '</div>';
      if (a.plantilla === 'dato' && a.valor) { const e = back((t - 0.3) / 0.5); s += '<div class="dato" style="opacity:' + clamp((t - 0.3) * 4) + ';transform:scale(' + e + ')">' + esc(a.valor) + (a.etiqueta ? '<small>' + esc(a.etiqueta) + '</small>' : '') + '</div>'; }
      if (a.etiqueta && (a.plantilla === 'presenta' || a.plantilla === 'problema' || a.plantilla === 'celebra') && !a.antes) s += etiqueta(a.etiqueta, a.sub, ancla, (t - 1.0) / 0.45, true);
    }
  }
  if (medir) return;
  const [l1, l2] = partir(a.titulo);
  if (a.plantilla !== 'dato') s += '<div class="titulo">' + linea(l1, (t - 0.1) / 0.45) + (l2 ? linea(l2, (t - 0.35) / 0.45, 'am') : '') + '</div>';
  else s += '<div class="titulo" style="top:200px">' + linea(l1 + ' ' + l2, (t - 0.1) / 0.45, 'am') + '</div>';
  capa.innerHTML = s;
  // Ninguna etiqueta se sale de la pantalla: si el texto es largo, parte en renglones (máx. 600 px) y se corre hacia adentro.
  for (const el of capa.querySelectorAll('.eti')) {
    const w = el.offsetWidth, h = el.offsetHeight, L = parseFloat(el.style.left), T0 = parseFloat(el.style.top);
    el.style.left = clamp(L, 44 + w / 2, W - 44 - w / 2) + 'px'; el.style.top = clamp(T0, 330 + h / 2, H - 260 - h / 2) + 'px';
  }
};
`;

/* ---------- Chrome sin librerías (protocolo de depuración por WebSocket) ---------- */
let nav = null;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
export function chromeDisponible() {
  return [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'].find((p) => p && fs.existsSync(p)) || '';
}
export async function abrirNavegador(html) {
  if (nav) return nav;
  const exe = chromeDisponible();
  if (!exe) throw new Error('no hay Chrome en esta máquina');
  if (typeof WebSocket === 'undefined') throw new Error('Node sin WebSocket (use Node 22)');
  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-'));
  const pagina = path.join(perfil, 'animado.html');
  fs.writeFileSync(pagina, html);
  const proc = spawn(exe, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run', '--allow-file-access-from-files',
    '--remote-debugging-port=0', `--user-data-dir=${perfil}`, '--window-size=1080,1920', 'about:blank'], { stdio: 'ignore' });
  const puertoF = path.join(perfil, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !fs.existsSync(puertoF); i++) await dormir(100);
  if (!fs.existsSync(puertoF)) { proc.kill('SIGKILL'); throw new Error('Chrome no arrancó'); }
  await dormir(150);
  const puerto = fs.readFileSync(puertoF, 'utf8').split('\n')[0].trim();
  const lista = await (await fetch(`http://127.0.0.1:${puerto}/json/list`)).json();
  const pag = lista.find((x) => x.type === 'page');
  const ws = new WebSocket(pag.webSocketDebuggerUrl);
  await new Promise((ok, mal) => { ws.onopen = ok; ws.onerror = () => mal(new Error('no se pudo hablar con Chrome')); });
  let id = 0; const espera = new Map(); const eventos = [];
  ws.onmessage = (m) => { const d = JSON.parse(typeof m.data === 'string' ? m.data : Buffer.from(m.data).toString());
    if (d.id && espera.has(d.id)) { const { ok, mal } = espera.get(d.id); espera.delete(d.id); d.error ? mal(new Error(d.error.message)) : ok(d.result); } else if (d.method) eventos.push(d.method); };
  const cdp = (method, params = {}) => new Promise((ok, mal) => { const n = ++id; espera.set(n, { ok, mal }); ws.send(JSON.stringify({ id: n, method, params })); });
  await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1920, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: 'file://' + pagina });
  for (let i = 0; i < 100 && !eventos.includes('Page.loadEventFired'); i++) await dormir(100);
  const evalua = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text); return r.result.value; };
  await evalua('document.fonts.ready.then(() => true)');
  nav = { proc, ws, cdp, evalua, perfil };
  return nav;
}
export function cerrarNavegador() {
  if (!nav) return;
  try { nav.ws.close(); } catch (_e) { /* ya cerrado */ }
  try { nav.proc.kill('SIGKILL'); } catch (_e) { /* ya cerrado */ }
  try { fs.rmSync(nav.perfil, { recursive: true, force: true }); } catch (_e) { /* nada */ }
  nav = null;
}
// Filma una escena (dur segundos) a un mp4 1080×1920 sin sonido. Devuelve la revisión automática de la escena.
export async function filmarEscena({ anim, dur, colores, salida, fps = 30, letraDir, ffmpeg = 'ffmpeg', extra = {} }) {
  const n = await abrirNavegador(htmlAnimado(letraDir));
  const revision = await n.evalua(`configurar(${JSON.stringify({ anim: normalizarAnim({ ...anim, ...extra }), dur, colores })})`);
  const tmp = salida.replace(/\.mp4$/, '.tmp.mp4');
  const ff = spawn(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-crf', '19', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', String(fps), tmp], { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; ff.stderr.on('data', (d) => { err += d; });
  const cierre = new Promise((r) => ff.on('close', r));
  const total = Math.max(1, Math.round(dur * fps));
  for (let i = 0; i < total; i++) {
    await n.evalua(`render(${(i / fps).toFixed(4)})`);
    const { data } = await n.cdp('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
    if (!ff.stdin.write(Buffer.from(data, 'base64'))) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  const code = await cierre;
  if (code !== 0) throw new Error('ffmpeg: ' + err.slice(-300));
  fs.renameSync(tmp, salida);
  return revision;
}
// Una foto de un momento de la escena (para la revisión con IA).
export async function fotoEscena({ anim, dur, colores, t, letraDir, extra = {} }) {
  const n = await abrirNavegador(htmlAnimado(letraDir));
  await n.evalua(`configurar(${JSON.stringify({ anim: normalizarAnim({ ...anim, ...extra }), dur, colores })})`);
  await n.evalua(`render(${t.toFixed(3)})`);
  const { data } = await n.cdp('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
  return Buffer.from(data, 'base64');
}
