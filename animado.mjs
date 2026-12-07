// Escenas animadas para los videos del Gestor (opción "Animado" o "Mixto"): en 3D "de cubitos" o planas y redondeadas (2D).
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
// Solo en el estilo plano (2D redondeado). En cubitos se cambian por la más parecida.
export const PLANTILLAS_PLANO = ['reloj', 'grafica', 'comparar', 'festejo', 'libre'];
export const TEMAS = ['velitas', 'navidad', 'ano_nuevo', 'corazones', 'flores', 'globos', 'halloween', 'bandera', 'padre'];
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
  plantilla: { dibujo: 'libre', dibujo_libre: 'libre', personalizado: 'libre', nuevo: 'libre', fiesta: 'festejo', saludo: 'festejo', festivo: 'festejo', celebracion_fecha: 'festejo', presentacion: 'presenta', por_dentro_del_equipo: 'por_dentro', pasos: 'paso', antes_y_despues: 'antes_despues', datos: 'dato', celebracion: 'celebra',
    tiempo: 'reloj', cronometro: 'reloj', grafico: 'grafica', barras: 'grafica', comparacion: 'comparar', versus: 'comparar', vs: 'comparar' },
  mascota: { senalar: 'senala', saludar: 'saluda', reparar: 'repara', celebrar: 'celebra', preocupada: 'preocupado', sin_mascota: 'ninguna', no: 'ninguna' },
};
// Deja una escena con valores válidos (lo que no cuadre se reemplaza por algo sensato según su posición en el video).
export function normalizarAnim(a, i = 0, n = 1, texto = '') {
  a = a && typeof a === 'object' ? { ...a } : {};
  for (const k of ['equipo', 'plantilla', 'pieza', 'accion', 'mascota']) a[k] = clave(a[k]);
  a.equipo = SINONIMOS.equipo[a.equipo] || a.equipo; a.pieza = SINONIMOS.pieza[a.pieza] || a.pieza;
  a.plantilla = SINONIMOS.plantilla[a.plantilla] || a.plantilla; a.mascota = SINONIMOS.mascota[a.mascota] || a.mascota;
  const plano = clave(a.estilo) === 'plano';
  if (!plano && PLANTILLAS_PLANO.includes(a.plantilla)) a.plantilla = a.plantilla === 'reloj' ? 'dato' : (a.plantilla === 'festejo' || a.plantilla === 'libre') ? 'celebra' : 'antes_despues';
  // Dibujo libre sin SVG (la IA no lo entregó): se usa la escena festiva o la presentación.
  if (a.plantilla === 'libre' && !/^<svg[\s>]/i.test(String(a.svg || '').trim())) a.plantilla = a.tema ? 'festejo' : 'presenta';
  const equipo = EQUIPOS[a.equipo] ? a.equipo : 'portatil';
  let plantilla = PLANTILLAS.includes(a.plantilla) || (plano && PLANTILLAS_PLANO.includes(a.plantilla)) ? a.plantilla : (i === 0 ? 'problema' : i === n - 1 ? 'celebra' : 'por_dentro');
  const pieza = EQUIPOS[equipo].includes(a.pieza) ? a.pieza : (equipo === 'impresora' ? 'cabezal' : 'ventilador');
  if ((plantilla === 'por_dentro' || plantilla === 'paso') && PIEZAS_FUERA.has(pieza)) plantilla = 'problema';
  const items = (Array.isArray(a.items) ? a.items : []).map((x) => corto(x, 26)).filter(Boolean).slice(0, 4);
  if (plantilla === 'lista' && items.length < 2) plantilla = 'presenta';
  return {
    estilo: plano ? 'plano' : 'cubos', plantilla, equipo, pieza,
    svg: plantilla === 'libre' ? String(a.svg || '').slice(0, 40000) : '', dibujo: corto(a.dibujo, 400),
    tema: TEMAS.includes(clave(a.tema)) ? clave(a.tema) : (a.tema ? 'globos' : ''), vista: Math.max(0, Number(a.vista) || i), semilla: Math.max(0, Math.floor(Number(a.semilla) || 0)),
    accion: ACCIONES.includes(a.accion) ? a.accion : (plantilla === 'paso' ? 'limpiar' : plantilla === 'problema' ? 'falla' : 'mostrar'),
    mascota: POSES.includes(a.mascota) ? a.mascota : ({ festejo: 'saluda', presenta: 'saluda', problema: 'preocupado', celebra: 'celebra', antes_despues: 'celebra', lista: 'senala', dato: 'senala' })[plantilla] || 'senala',
    titulo: corto(a.titulo || texto, 60), etiqueta: corto(a.etiqueta, 30), sub: corto(a.sub, 44),
    paso: Math.max(1, Math.min(9, Number(a.paso) || 1)), total: Math.max(1, Math.min(9, Number(a.total) || 1)),
    items, valor: corto(a.valor, 10), antes: corto(a.antes, 10), despues: corto(a.despues, 10), medida: corto(a.medida, 18),
  };
}

// Una versión más sencilla de la escena, según lo que la revisión vio raro.
export function variante(a, problema = '') {
  const p = String(problema).toLowerCase(), v = {};
  if (a.plantilla === 'festejo') return { mascota: 'ninguna', vista: (Number(a.vista) || 0) + 1 }; // otra composición de la misma fiesta
  if (a.plantilla === 'libre') return { plantilla: a.tema ? 'festejo' : 'presenta', svg: '' }; // el dibujo libre salió mal: escena segura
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
let GORRO = false; // gorro de Navidad para el técnico
let SEM = 0; // semilla del video: cambia fondos, adornos y partículas de un video a otro
const rnd = (i) => { const x = Math.sin((i + SEM * 0.618) * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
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
  const [px, py] = proj(p3);
  return etiquetaEn(txt, sub, px, py, x, amplia);
}
function etiquetaEn(txt, sub, px, py, x, amplia) {
  if (x <= 0 || !txt) return '';
  const lado = px < 540 ? 1 : -1;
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

/* ===================== Estilo "plano": dibujo 2D redondeado (sin cubitos) ===================== */
const PAL = { presenta: ['#3346c4', '#1c2672'], problema: ['#b8323f', '#561224'], celebra: ['#14996a', '#08473a'], antes_despues: ['#1593a0', '#0a4556'],
  paso: ['#1677b3', '#0b3a63'], por_dentro: ['#3d4fd1', '#1a226b'], lista: ['#6a43c9', '#2b1b61'], dato: ['#d0782a', '#663210'],
  reloj: ['#2f5fd0', '#15285b'], grafica: ['#11869e', '#093c4f'], comparar: ['#5640c4', '#22195a'] };
const PIEL = '#f1c09a', OSCURO = '#232a40', LETRA = "700 Xpx Pop, 'DejaVu Sans', sans-serif";
const fuente = (px) => LETRA.replace('X', px);
function rr(x, y, w, h, r) { r = Math.max(0, Math.min(r, w / 2, h / 2)); ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function rrf(x, y, w, h, r, c) { rr(x, y, w, h, r); ctx.fillStyle = c; ctx.fill(); }
function circ(x, y, r, c) { ctx.beginPath(); ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2); ctx.fillStyle = c; ctx.fill(); }
function trazo(c, w) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(); }
function sombraP(x, y, w) { ctx.save(); ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.beginPath(); ctx.ellipse(x, y, w, w * 0.15, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
function texto(t, x, y, px, c, al) { ctx.font = fuente(px); ctx.fillStyle = c; ctx.textAlign = al || 'center'; ctx.textBaseline = 'middle'; ctx.fillText(t, x, y); }
function textoCabe(t, x, y, px, c, ancho) { ctx.font = fuente(px); const w = ctx.measureText(t).width; if (w > ancho) px = Math.floor(px * ancho / w); texto(t, x, y, px, c); }
const GIROS = [0, 28, -26, 52, -48, 80, 160];
function fondoPlano(t, pl) {
  const fiesta = pl === 'festejo' || (pl === 'libre' && !!S.anim.tema);
  const c = fiesta ? (PAL_FIESTA[S.anim.tema] || PAL_FIESTA.globos) : pl === 'libre' ? PAL[['presenta', 'por_dentro', 'reloj', 'lista', 'grafica'][SEM % 5]] : (PAL[pl] || PAL.presenta);
  // Cada video cambia el tono de los fondos (no los de las fiestas: esos van con los colores de la fecha).
  ctx.save(); if (!fiesta && SEM) ctx.filter = 'hue-rotate(' + GIROS[SEM % GIROS.length] + 'deg)';
  const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, c[0]); g.addColorStop(1, c[1]); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.restore();
  // Y el dibujo del fondo: manchas, rayas, puntos o rayos.
  const tipo = Math.floor(SEM / 3) % 4;
  if (tipo === 1) { ctx.save(); ctx.globalAlpha = 0.06; ctx.translate(540, 960); ctx.rotate(-0.5); for (let i = -14; i < 14; i++) rrf(i * 150 + ((t * 20) % 150), -1400, 60, 2800, 30, '#fff'); ctx.restore(); }
  else if (tipo === 2) { for (let yy = 300; yy < H; yy += 70) for (let xx = (yy / 70) % 2 ? 35 : 0; xx < W; xx += 70) circ(xx, yy + Math.sin(t + xx * 0.01) * 4, 4, 'rgba(255,255,255,0.08)'); }
  else if (tipo === 3) { ctx.save(); ctx.translate(540, 900); ctx.rotate(t * 0.08); ctx.fillStyle = 'rgba(255,255,255,0.05)'; for (let i = 0; i < 12; i++) { ctx.rotate(Math.PI / 6); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(1400, -160); ctx.lineTo(1400, 160); ctx.closePath(); ctx.fill(); } ctx.restore(); }
  for (let i = 0; i < 8; i++) { const x = rnd(i) * W + Math.sin(t * 0.4 + i) * 40, y = 260 + rnd(i + 9) * 1500 + Math.cos(t * 0.3 + i * 2) * 30, r = 80 + rnd(i + 4) * 210;
    circ(x, y, r, 'rgba(255,255,255,' + (0.035 + rnd(i + 2) * 0.05).toFixed(3) + ')'); }
  for (let i = 0; i < 14; i++) { const x = rnd(i + 30) * W, y = 300 + ((rnd(i + 40) * 1300 - t * 25 * (0.5 + rnd(i))) % 1300 + 1300) % 1300; circ(x, y, 4 + rnd(i + 50) * 5, 'rgba(255,255,255,0.18)'); }
}
function piso(y) { ctx.save(); ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.beginPath(); ctx.ellipse(540, y, 600, 110, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }

/* ----- El técnico (redondo y plano) ----- */
function brazoP(x, y, ang, largo, color) {
  ctx.beginPath(); ctx.moveTo(x, y); const ex = x + Math.cos(ang) * largo, ey = y + Math.sin(ang) * largo; ctx.lineTo(ex, ey); trazo(color, 38);
  circ(ex, ey, 23, PIEL); return [ex, ey];
}
function persona(x, y, s, pose, t, animo) {
  if (pose === 'ninguna') return null;
  sombraP(x, y, 120 * s);
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  let bote = Math.abs(Math.sin(t * 3)) * 7, ladeo = Math.sin(t * 1.6) * 0.03;
  if (pose === 'celebra') bote = Math.abs(Math.sin(t * 6)) * 38;
  if (pose === 'preocupado') ladeo = Math.sin(t * 9) * 0.035;
  ctx.translate(0, -bote); ctx.rotate(ladeo);
  // piernas y zapatos
  rrf(-58, -175, 50, 170, 25, '#2b3350'); rrf(8, -175, 50, 170, 25, '#2b3350');
  rrf(-76, -32, 72, 34, 17, '#161a28'); rrf(4, -32, 72, 34, 17, '#161a28');
  const cam = COL.camisa, mano = PIEL;
  // ángulos de los brazos (0 = a la derecha, PI/2 = abajo)
  let ai = Math.PI / 2 + 0.28, ad = Math.PI / 2 - 0.28;
  if (pose === 'saluda') ad = -1.05 + Math.sin(t * 8) * 0.35;
  if (pose === 'senala') ad = -0.12 + Math.sin(t * 2) * 0.05;
  if (pose === 'repara') ad = 0.35 + Math.sin(t * 10) * 0.22;
  if (pose === 'celebra') { ad = -1.15 + Math.sin(t * 7) * 0.2; ai = -1.99 - Math.sin(t * 7) * 0.2; }
  if (pose === 'preocupado') { ad = -1.73; ai = -1.41; }
  const largoI = pose === 'preocupado' ? 128 : 150, largoD = pose === 'preocupado' ? 128 : 150;
  brazoP(-82, -350, ai, largoI, cam);
  // cuerpo
  rrf(-100, -390, 200, 240, 74, cam);
  rrf(-100, -230, 200, 26, 13, 'rgba(0,0,0,0.18)');
  circ(52, -330, 18, 'rgba(255,255,255,0.85)');
  // cabeza
  circ(-93, -468, 19, PIEL); circ(93, -468, 19, PIEL);
  circ(0, -472, 96, PIEL);
  ctx.beginPath(); ctx.arc(0, -486, 101, Math.PI, 0); ctx.closePath(); ctx.fillStyle = COL.gorra; ctx.fill();
  rrf(20, -500, 128, 28, 14, COL.gorra);
  circ(0, -560, 12, 'rgba(255,255,255,0.5)');
  if (GORRO) { ctx.beginPath(); ctx.moveTo(-104, -490); ctx.quadraticCurveTo(-10, -720, 160, -610); ctx.lineTo(104, -490); ctx.closePath(); ctx.fillStyle = '#e0242b'; ctx.fill();
    rrf(-112, -520, 224, 44, 22, '#ffffff'); circ(160, -610, 28, '#ffffff'); }
  // ojos (parpadean)
  const parpadeo = (t % 3.3) < 0.12 ? 0.2 : 1;
  for (const ox of [-33, 33]) { ctx.beginPath(); ctx.ellipse(ox, -462, 11, 15 * parpadeo, 0, 0, Math.PI * 2); ctx.fillStyle = '#1d2238'; ctx.fill(); if (parpadeo > 0.5) circ(ox + 4, -468, 4, '#fff'); }
  circ(-58, -428, 16, 'rgba(255,110,110,0.35)'); circ(58, -428, 16, 'rgba(255,110,110,0.35)');
  // boca: habla, sonríe o se preocupa
  if (pose === 'preocupado' || animo === 'falla') { ctx.beginPath(); ctx.arc(0, -404, 22, Math.PI * 1.18, Math.PI * 1.82); trazo('#7a2b2b', 7);
    const g = (t * 1.3) % 1; ctx.beginPath(); ctx.moveTo(98, -540 + g * 60); ctx.quadraticCurveTo(112, -510 + g * 60, 98, -500 + g * 60); ctx.quadraticCurveTo(84, -510 + g * 60, 98, -540 + g * 60); ctx.fillStyle = 'rgba(140,210,255,' + (1 - g).toFixed(2) + ')'; ctx.fill(); }
  else if (pose === 'celebra' || animo === 'feliz') { ctx.beginPath(); ctx.arc(0, -440, 34, 0.12 * Math.PI, 0.88 * Math.PI); ctx.closePath(); ctx.fillStyle = '#7a2b2b'; ctx.fill(); }
  else { const ab = 4 + Math.abs(Math.sin(t * 13)) * 11 * (Math.sin(t * 2.1) > -0.4 ? 1 : 0.2); ctx.beginPath(); ctx.ellipse(0, -426, 20, ab, 0, 0, Math.PI * 2); ctx.fillStyle = '#7a2b2b'; ctx.fill(); }
  // brazo de adelante (con destornillador si repara)
  const m = brazoP(82, -350, ad, largoD, cam);
  if (pose === 'repara') { ctx.save(); ctx.translate(m[0], m[1]); ctx.rotate(ad); rrf(10, -11, 70, 22, 11, '#ffb020'); rrf(76, -5, 70, 10, 5, '#c9d1e3'); ctx.restore(); }
  ctx.restore();
  // punto de la mano de adelante en la pantalla (para que la etiqueta no le caiga encima)
  return [x + (82 + Math.cos(ad) * largoD) * s, y + (-350 - bote + Math.sin(ad) * largoD) * s];
}

/* ----- Los equipos vistos de frente ----- */
function pantallaEstado(x, y, w, h, estado, t) {
  const c = estado === 'falla' ? (Math.sin(t * 9) > 0 ? '#ff5a5a' : '#e04444') : estado === 'feliz' ? '#3ddc84' : '#5aa9ff';
  rrf(x, y, w, h, 16, c);
  ctx.save(); rr(x, y, w, h, 16); ctx.clip();
  circ(x + w * 0.85, y + h * 0.1, w * 0.35, 'rgba(255,255,255,0.12)');
  const cx = x + w / 2, cy = y + h / 2, k = Math.min(w, h);
  if (estado === 'falla') { ctx.beginPath(); ctx.moveTo(cx, cy - k * 0.3); ctx.lineTo(cx + k * 0.3, cy + k * 0.24); ctx.lineTo(cx - k * 0.3, cy + k * 0.24); ctx.closePath(); ctx.fillStyle = '#fff'; ctx.fill(); texto('!', cx, cy + k * 0.04, Math.round(k * 0.32), '#e04444'); }
  else if (estado === 'feliz') { ctx.beginPath(); ctx.moveTo(cx - k * 0.22, cy); ctx.lineTo(cx - k * 0.05, cy + k * 0.17); ctx.lineTo(cx + k * 0.25, cy - k * 0.18); trazo('#fff', k * 0.09); }
  else { for (let i = 0; i < 3; i++) rrf(x + w * 0.12, y + h * (0.2 + i * 0.22), w * (0.76 - i * 0.18), h * 0.12, h * 0.06, 'rgba(255,255,255,0.8)'); }
  ctx.restore();
}
function ventiladorP(cx, cy, r, ang, color) {
  circ(cx, cy, r, '#2a3148'); circ(cx, cy, r * 0.92, '#3b4463');
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
  for (let i = 0; i < 7; i++) { ctx.rotate(Math.PI * 2 / 7); ctx.beginPath(); ctx.ellipse(r * 0.48, 0, r * 0.42, r * 0.16, 0.5, 0, Math.PI * 2); ctx.fillStyle = color || '#9fb0d8'; ctx.fill(); }
  ctx.restore(); circ(cx, cy, r * 0.22, '#c9d1e3'); circ(cx, cy, r * 0.09, '#2a3148');
}
function equipoFrente(eq, x, y, s, estado, t) {
  ctx.save(); ctx.translate(x + (estado === 'falla' ? Math.sin(t * 40) * 4 : 0), y); ctx.scale(s, s);
  let ancla = [150, -320];
  if (eq === 'pc') {
    rrf(-130, -470, 260, 470, 34, '#d8deea'); rrf(-104, -440, 208, 410, 24, OSCURO);
    ventiladorP(0, -300, 76, t * (estado === 'falla' ? 2 : 6), estado === 'falla' ? '#ff8a8a' : '#7fd0ff');
    for (let i = 0; i < 4; i++) rrf(-70, -190 + i * 26, 140, 10, 5, 'rgba(255,255,255,0.12)');
    circ(0, -66, 15, estado === 'falla' ? (Math.sin(t * 9) > 0 ? '#ff4d4d' : '#7a2020') : estado === 'feliz' ? '#3ddc84' : '#5aa9ff');
    ancla = [110, -420];
  } else if (eq === 'impresora') {
    rrf(-170, -300, 340, 80, 30, '#cfd6e4');
    rrf(-215, -240, 430, 240, 42, '#e6eaf2'); rrf(-160, -130, 320, 22, 11, OSCURO);
    const p = (t * 0.35) % 1; ctx.save(); ctx.beginPath(); ctx.rect(-140, -119, 280, 200); ctx.clip(); rrf(-120, -119 + p * 90 - 60, 240, 110, 8, '#ffffff');
    for (let i = 0; i < 3; i++) rrf(-90, -119 + p * 90 - 40 + i * 22, 140 - i * 30, 8, 4, '#c9d1e3'); ctx.restore();
    ['#22c1ee', '#ee3d96', '#ffd400', '#222'].forEach((c, i) => circ(80 + i * 22, -190, 8, c));
    circ(-150, -190, 14, estado === 'falla' ? (Math.sin(t * 9) > 0 ? '#ff4d4d' : '#7a2020') : estado === 'feliz' ? '#3ddc84' : '#5aa9ff');
    ancla = [150, -270];
  } else if (eq === 'consola') {
    rrf(-240, -120, 480, 120, 44, '#20263a'); rrf(-240, -120, 480, 40, 20, '#2c3450');
    rrf(-200, -70, 180, 10, 5, '#11151f');
    rrf(-240, -26, 480, 10, 5, estado === 'falla' ? (Math.sin(t * 9) > 0 ? '#ff4d4d' : '#7a2020') : estado === 'feliz' ? '#3ddc84' : '#5aa9ff');
    // control
    ctx.save(); ctx.translate(150, -175 + Math.sin(t * 2) * 6); rrf(-90, -40, 180, 80, 40, '#2c3450'); circ(-55, 0, 32, '#2c3450'); circ(55, 0, 32, '#2c3450');
    rrf(-62, -6, 30, 12, 4, '#9fb0d8'); rrf(-53, -15, 12, 30, 4, '#9fb0d8'); ['#3ddc84', '#ff5d5d', '#5aa9ff', '#ffd400'].forEach((c, i) => circ(50 + [0, 14, -14, 0][i], [-14, 0, 0, 14][i], 7, c)); ctx.restore();
    ancla = [170, -110];
  } else {
    rrf(-232, -42, 464, 42, 21, '#c9d1e3'); rrf(-52, -42, 104, 12, 6, '#aab3c8');
    rrf(-205, -340, 410, 298, 28, OSCURO); pantallaEstado(-183, -318, 366, 254, estado, t);
    ancla = [150, -320];
  }
  ctx.restore();
  // humo si falla, destellos si quedó bien
  if (estado === 'falla') for (let i = 0; i < 9; i++) { const f = (t * 0.5 + rnd(i)) % 1; circ(x + (rnd(i + 3) - 0.5) * 220 * s + Math.sin(f * 6 + i) * 20, y - (330 + f * 380) * s, (18 + f * 44) * s, 'rgba(210,215,225,' + (0.55 * (1 - f)).toFixed(2) + ')'); }
  if (estado === 'feliz') for (let i = 0; i < 7; i++) { const f = (t * 0.9 + rnd(i)) % 1, q = Math.sin(f * Math.PI) * 26 * s; estrella(x + (rnd(i + 1) - 0.5) * 520 * s, y - (120 + rnd(i + 4) * 380) * s, q, '#FFD400'); }
  return [x + ancla[0] * s, y + ancla[1] * s];
}
function estrella(x, y, r, c) { if (r <= 0.5) return; ctx.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, k = i % 2 ? r * 0.35 : r; ctx.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k); } ctx.closePath(); ctx.fillStyle = c; ctx.fill(); }
function confeti(t) { const C = ['#FFD400', '#3ddc84', '#ff5d8f', '#5aa9ff', '#ffffff', '#ff9f1c']; for (let i = 0; i < 46; i++) { const f = (t * (0.25 + rnd(i) * 0.25) + rnd(i + 7)) % 1, x = rnd(i + 3) * W + Math.sin(t * 2 + i) * 30, y = 420 + f * 1000;
  ctx.save(); ctx.translate(x, y); ctx.rotate(t * 3 + i); rrf(-9, -5, 18, 10, 4, C[i % C.length]); ctx.restore(); } }

/* ----- Por dentro: el equipo abierto, visto desde arriba ----- */
// [cx, cy, ancho, alto, tipo]
const LAY = {
  portatil: { disipador: [610, 760, 300, 80, 'tubos'], ventilador: [780, 760, 230, 230, 'fan'], pasta: [400, 760, 130, 130, 'chip'], ram: [340, 975, 300, 120, 'ram'],
    disco: [730, 985, 230, 110, 'ssd'], bateria: [540, 1160, 720, 110, 'bateria'], placa: [540, 900, 760, 500, 'placa'] },
  pc: { pasta: [420, 760, 120, 120, 'chip'], disipador: [420, 760, 270, 270, 'aletas'], ventilador: [420, 760, 230, 230, 'fan'], ram: [640, 760, 90, 280, 'ramv'],
    grafica: [450, 1020, 540, 100, 'gpu'], fuente: [850, 1150, 170, 120, 'fuente'], disco: [850, 700, 150, 190, 'hdd'], placa: [450, 860, 560, 480, 'placa'] },
  impresora: { rodillo: [540, 1000, 680, 60, 'rodillo'], papel: [540, 1120, 460, 200, 'papel'], cabezal: [540, 760, 230, 150, 'cabezal'], tinta: [540, 740, 200, 90, 'tintas'] },
  consola: { ventilador: [770, 770, 280, 280, 'fan'], pasta: [400, 760, 150, 150, 'chip'], lector: [360, 1070, 340, 220, 'lector'], fuente: [770, 1085, 300, 190, 'fuente'], control: [540, 900, 520, 240, 'mando'] },
};
const TAPA_DE = { portatil: '#9aa3ba', pc: '#c9d1e3', impresora: '#e6eaf2', consola: '#2c3450' };
function pieza2d(tipo, cx, cy, w, h, est, t) {
  const x = cx - w / 2, y = cy - h / 2;
  if (tipo === 'fan') ventiladorP(cx, cy, w / 2, est.aspa, '#9fb0d8');
  else if (tipo === 'tubos') { for (const dy of [-18, 18]) { ctx.beginPath(); ctx.moveTo(x, cy + dy); ctx.lineTo(x + w, cy + dy); trazo('#d98b4a', 22); } }
  else if (tipo === 'aletas') { rrf(x, y, w, h, 20, '#b8c2d4'); for (let i = 1; i < 9; i++) rrf(x + i * w / 9 - 3, y + 10, 6, h - 20, 3, '#8f9ab0'); }
  else if (tipo === 'chip') { rrf(x, y, w, h, 14, '#2b2f3a'); rrf(x + w * 0.2, y + h * 0.2, w * 0.6, h * 0.6, 10, '#c9ccd4');
    for (let i = 0; i < 5; i++) { rrf(x - 10, y + 12 + i * (h - 24) / 4 - 3, 10, 6, 2, '#d9b36b'); rrf(x + w, y + 12 + i * (h - 24) / 4 - 3, 10, 6, 2, '#d9b36b'); } }
  else if (tipo === 'ram' || tipo === 'ramv') { const vert = tipo === 'ramv'; for (let k = 0; k < 2; k++) { const rx = vert ? x + k * (w / 2 + 4) : x, ry = vert ? y : y + k * (h / 2 + 4), rw = vert ? w / 2 - 4 : w, rh = vert ? h : h / 2 - 4;
      rrf(rx, ry, rw, rh, 8, '#1f7a4d'); for (let i = 0; i < 4; i++) vert ? rrf(rx + 6, ry + 14 + i * (rh - 28) / 4, rw - 12, (rh - 28) / 5, 4, '#1b1f2a') : rrf(rx + 14 + i * (rw - 28) / 4, ry + 6, (rw - 28) / 5, rh - 12, 4, '#1b1f2a'); } }
  else if (tipo === 'ssd') { rrf(x, y, w, h, 14, '#2b2f3a'); rrf(x + 14, y + 16, w * 0.45, h - 32, 8, '#3ddc84'); rrf(x + w * 0.6, y + 18, w * 0.3, h * 0.3, 6, '#c9ccd4'); }
  else if (tipo === 'hdd') { rrf(x, y, w, h, 16, '#b8c2d4'); circ(cx, cy - h * 0.08, w * 0.36, '#e7ebf3'); circ(cx, cy - h * 0.08, w * 0.08, '#8f9ab0');
    ctx.save(); ctx.translate(cx + w * 0.3, cy + h * 0.32); ctx.rotate(-2.3 + Math.sin(t * 3) * 0.2); rrf(0, -6, w * 0.45, 12, 6, '#5f6b85'); ctx.restore(); }
  else if (tipo === 'bateria') { rrf(x, y, w, h, 18, '#3b4256'); for (let i = 0; i < 4; i++) rrf(x + 14 + i * (w - 28) / 4, y + 14, (w - 28) / 4 - 12, h - 28, 10, '#4f5873'); rrf(x + w - 70, y + h / 2 - 16, 40, 32, 8, '#ffd400'); }
  else if (tipo === 'placa') { /* la placa es el fondo verde */ }
  else if (tipo === 'mando') { rrf(x, y, w, h, h / 2, '#2c3450'); circ(x + h * 0.45, y + h * 0.85, h * 0.45, '#2c3450'); circ(x + w - h * 0.45, y + h * 0.85, h * 0.45, '#2c3450');
    rrf(x + w * 0.14, cy - 14, 90, 28, 8, '#9fb0d8'); rrf(x + w * 0.14 + 31, cy - 45, 28, 90, 8, '#9fb0d8'); ['#3ddc84', '#ff5d5d', '#5aa9ff', '#ffd400'].forEach((c, i) => circ(x + w * 0.78 + [0, 34, -34, 0][i], cy + [-34, 0, 0, 34][i], 17, c));
    circ(cx - 60, cy + 50, 34, '#1b2030'); circ(cx + 60, cy + 50, 34, '#1b2030'); }
  else if (tipo === 'gpu') { rrf(x, y, w, h, 16, '#2b2f3a'); ventiladorP(x + w * 0.3, cy, h * 0.4, est.aspa, '#9fb0d8'); ventiladorP(x + w * 0.68, cy, h * 0.4, est.aspa + 1, '#9fb0d8'); rrf(x + 20, y + h - 10, w - 40, 10, 4, '#d9b36b'); }
  else if (tipo === 'fuente') { rrf(x, y, w, h, 16, '#3b4256'); circ(cx, cy, Math.min(w, h) * 0.36, '#2a3148'); for (let i = -2; i <= 2; i++) rrf(cx - Math.min(w, h) * 0.3, cy + i * 12 - 2, Math.min(w, h) * 0.6, 4, 2, '#5f6b85'); }
  else if (tipo === 'rodillo') { rrf(x, y, w, h, h / 2, '#2b2f3a'); for (let i = 0; i < 8; i++) rrf(x + 30 + ((i * 90 + t * 120) % (w - 60)), y + 8, 10, h - 16, 5, '#454b5c'); }
  else if (tipo === 'papel') { const p = est.papel || 0; rrf(x, y + p * 120, w, h, 10, '#ffffff'); for (let i = 0; i < 4; i++) rrf(x + 30, y + 30 + i * 36 + p * 120, w - 60 - i * 50, 10, 5, '#c9d1e3'); }
  else if (tipo === 'cabezal') { const dx = Math.sin(t * 1.6) * 220; ctx.beginPath(); ctx.moveTo(170, cy); ctx.lineTo(910, cy); trazo('#9aa3b5', 14); rrf(x + dx, y, w, h, 22, '#3b4256'); rrf(x + dx + 20, y + h - 26, w - 40, 12, 6, '#1b1f2a'); }
  else if (tipo === 'tintas') { const dx = Math.sin(t * 1.6) * 220; ['#22c1ee', '#ee3d96', '#ffd400', '#222'].forEach((c, i) => rrf(x + dx + 8 + i * (w - 16) / 4, y, (w - 16) / 4 - 8, h, 10, c)); }
  else if (tipo === 'lector') { rrf(x, y, w, h, 20, '#3b4256'); circ(cx, cy, h * 0.42, '#d7dde9'); circ(cx, cy, h * 0.42, 'rgba(120,180,255,0.25)'); circ(cx, cy, h * 0.1, '#3b4256');
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * 4); rrf(h * 0.15, -3, h * 0.25, 6, 3, 'rgba(255,255,255,0.7)'); ctx.restore(); }
}
function polvoP(cx, cy, w, h, alfa) { for (let i = 0; i < 26; i++) circ(cx + (rnd(i + 60) - 0.5) * w, cy + (rnd(i + 70) - 0.5) * h, 6 + rnd(i + 80) * 12, 'rgba(150,130,105,' + (alfa * (0.6 + rnd(i) * 0.4)).toFixed(2) + ')'); }
function brocha(x, y, ang) { ctx.save(); ctx.translate(x, y); ctx.rotate(ang); rrf(-16, -150, 32, 120, 14, '#ffb020'); rrf(-26, -40, 52, 26, 8, '#c9d1e3'); rrf(-24, -16, 48, 52, 10, '#2b2f3a'); ctx.restore(); }
function jeringaP(x, y, k) { if (k <= 0.01) return; const yy = y - 60 - (1 - out(k)) * 300; ctx.save(); ctx.globalAlpha = clamp(k * 4); rrf(x - 26, yy - 240, 52, 190, 18, '#f2f4f7'); rrf(x - 10, yy - 60, 20, 60, 8, '#9aa3ad'); rrf(x - 40, yy - 270, 80, 30, 12, '#3b82f6'); ctx.restore(); }
function vistaDentro(a, t, u) {
  const L = LAY[a.equipo] || LAY.portatil, foco = L[a.pieza] || [540, 900, 200, 200];
  const w = clamp((u - 0.22) / 0.55), est = { aspa: t * (a.accion === 'limpiar' ? 9 : 4), papel: 0 };
  if (a.pieza === 'papel') est.papel = ease(w);
  const mov = (n) => {
    if (n !== a.pieza) return { dx: 0, dy: 0, alfa: 1, nuevo: false };
    const q = (x) => ({ dx: ease(x) * 260, dy: -ease(x) * 220, alfa: 1 - clamp((x - 0.6) / 0.4), nuevo: false });
    const p = (x) => ({ dx: 0, dy: -(1 - out(x)) * 320, alfa: clamp(x * 4), nuevo: true });
    if (a.accion === 'quitar') return q(w);
    if (a.accion === 'poner') return p(w);
    if (a.accion === 'cambiar') return w < 0.5 ? q(w * 2) : p((w - 0.5) * 2);
    return { dx: 0, dy: 0, alfa: 1, nuevo: false };
  };
  const k = ease(clamp(u / 0.35)), z = 1 + (a.pieza === 'tapa' || a.pieza === 'placa' ? 0.05 : 0.32) * k;
  const fx = lerp(540, foco[0], k), fy = lerp(900, foco[1], k);
  const aPantalla = (x, y) => [540 + (x - fx) * z, 900 + (y - fy) * z];
  ctx.save(); rr(50, 530, 980, 750, 56); ctx.fillStyle = 'rgba(10,14,32,0.35)'; ctx.fill(); ctx.clip();
  ctx.translate(540, 900); ctx.scale(z, z); ctx.translate(-fx, -fy);
  // carcasa y placa
  rrf(90, 545, 900, 720, 60, a.equipo === 'consola' ? '#1b2030' : '#3a4160');
  const imp = a.equipo === 'impresora';
  rrf(130, 585, 820, 640, 40, imp ? '#cfd6e4' : '#1f8a5b');
  if (!imp) { ctx.save(); ctx.globalAlpha = 0.35; for (let i = 0; i < 9; i++) { ctx.beginPath(); ctx.moveTo(150, 620 + i * 70); ctx.lineTo(300 + rnd(i) * 300, 620 + i * 70); ctx.lineTo(340 + rnd(i) * 300, 660 + i * 70); ctx.lineTo(930, 660 + i * 70); trazo('#7be0a8', 4); } ctx.restore(); }
  for (const [x, y] of [[160, 615], [920, 615], [160, 1195], [920, 1195]]) { circ(x, y, 14, '#c9d1e3'); circ(x, y, 6, '#8f9ab0'); }
  // piezas (la que se trabaja, con su movimiento)
  let orden = Object.keys(L).filter((n) => n !== 'placa' && n !== 'control');
  if (a.pieza === 'control' && L.control) orden = ['control'];
  if (a.equipo === 'pc' && a.pieza !== 'disipador' && a.pieza !== 'pasta') orden.splice(orden.indexOf('disipador'), 1);
  if (a.equipo === 'pc' && (a.pieza === 'pasta')) { orden.splice(orden.indexOf('ventilador'), 1); orden.splice(orden.indexOf('disipador'), 1); }
  orden.sort((p, q) => (p === 'pasta' ? -1 : q === 'pasta' ? 1 : 0));
  for (const n of orden) {
    const [cx, cy, pw, ph, tipo] = L[n], m = mov(n);
    ctx.save(); ctx.globalAlpha = m.alfa; ctx.translate(m.dx, m.dy);
    pieza2d(tipo, cx, cy, pw, ph, est, t);
    if (m.nuevo && m.alfa > 0.5) estrella(cx + pw * 0.4, cy - ph * 0.4, 18 + Math.sin(t * 10) * 6, '#FFD400');
    ctx.restore();
  }
  // pasta térmica: vieja (gris y seca) o nueva
  if (a.pieza === 'pasta' && L.pasta) {
    const [cx, cy, pw] = L.pasta;
    const vieja = a.accion === 'aplicar' ? 0 : a.accion === 'cambiar' ? 1 - ease(clamp(w / 0.45)) : a.accion === 'limpiar' ? 1 - ease(w) : 1;
    if (vieja > 0.02) for (let i = 0; i < 7; i++) circ(cx + (rnd(i + 40) - 0.5) * pw * 0.5, cy + (rnd(i + 50) - 0.5) * pw * 0.5, pw * (0.08 + rnd(i) * 0.08), 'rgba(120,124,118,' + vieja.toFixed(2) + ')');
    if (a.accion === 'aplicar' || a.accion === 'cambiar') { const kk = a.accion === 'aplicar' ? w : clamp((w - 0.5) / 0.5), nueva = ease(clamp((kk - 0.35) / 0.5));
      if (nueva > 0.02) { ctx.beginPath(); ctx.ellipse(cx, cy, pw * 0.28 * nueva, pw * 0.22 * nueva, 0, 0, Math.PI * 2); ctx.fillStyle = '#e3e7ee'; ctx.fill(); }
      jeringaP(cx, cy, kk > 0 && kk < 0.95 ? clamp(kk / 0.25) * (kk > 0.8 ? 1 - (kk - 0.8) / 0.15 : 1) : 0); }
    if (a.accion === 'limpiar' || a.accion === 'cambiar') { const kk = a.accion === 'limpiar' ? w : w / 0.45; if (kk > 0 && kk < 1) { ctx.save(); ctx.translate(cx + Math.sin(kk * 18) * pw * 0.3, cy - 10); rrf(-50, -36, 100, 72, 24, '#ffffff'); ctx.restore(); } }
  }
  // polvo y brocha
  if (a.accion === 'limpiar' && a.pieza !== 'pasta') { polvoP(foco[0], foco[1], foco[2] * 0.9, foco[3] * 0.9, 1 - ease(w)); if (w > 0 && w < 1) brocha(foco[0] + Math.sin(w * 16) * foco[2] * 0.35, foco[1] + 40, 0.5 + Math.sin(w * 16) * 0.3); }
  if (a.accion === 'falla' || a.plantilla === 'problema') for (let i = 0; i < 6; i++) { const f = (t * 0.6 + rnd(i)) % 1; circ(foco[0] + (rnd(i + 3) - 0.5) * 80, foco[1] - f * 220, 14 + f * 30, 'rgba(220,220,230,' + (0.5 * (1 - f)).toFixed(2) + ')'); }
  // la tapa
  if (a.pieza === 'tapa') {
    let dy = 0, dx = 0, al = 1;
    if (a.accion === 'poner') { dy = -(1 - ease(w)) * 600; al = clamp(w * 3); } else if (a.accion !== 'mostrar' && a.accion !== 'falla') { dy = -ease(w) * 520; dx = ease(w) * 380; al = 1 - clamp((w - 0.7) / 0.3); }
    ctx.save(); ctx.globalAlpha = al; ctx.translate(dx, dy); rrf(100, 555, 880, 700, 56, TAPA_DE[a.equipo] || '#9aa3ba');
    for (let i = 0; i < 6; i++) rrf(620, 640 + i * 34, 260, 14, 7, 'rgba(0,0,0,0.18)');
    for (const [x, y] of [[150, 605], [930, 605], [150, 1205], [930, 1205], [540, 605], [540, 1205]]) { circ(x, y, 16, '#5f6b85'); ctx.beginPath(); ctx.moveTo(x - 8, y); ctx.lineTo(x + 8, y); trazo('#c9d1e3', 4); }
    ctx.restore();
  }
  // anillo que señala la pieza
  const pulso = 0.5 + 0.5 * Math.sin(t * 6), rr0 = Math.max(foco[2], foco[3]) * 0.62 + pulso * 14;
  if (a.pieza !== 'placa' && a.pieza !== 'tapa' && a.pieza !== 'control') { ctx.beginPath(); ctx.arc(foco[0], foco[1], rr0, 0, Math.PI * 2); trazo(a.accion === 'falla' ? 'rgba(255,90,90,0.95)' : 'rgba(255,212,0,0.95)', 10); }
  ctx.restore();
  // marco
  rr(50, 530, 980, 750, 56); trazo('rgba(255,255,255,0.25)', 6);
  const [ax, ay] = aPantalla(foco[0], foco[1] - foco[3] * 0.3);
  return [clamp(ax, 120, 960), clamp(ay, 600, 1220)];
}

/* ----- Plantillas propias del estilo plano ----- */
function reloj(a, t, u) {
  const cx = 600, cy = 950, r = 250, e = back(clamp(u / 0.25));
  ctx.save(); ctx.translate(cx, cy); ctx.scale(e, e); ctx.rotate(u < 0.25 ? Math.sin(t * 40) * 0.05 : 0);
  for (const s of [-1, 1]) { circ(s * 170, -215, 58, '#ffd400'); circ(s * 170, -215, 30, '#e6b800'); }
  rrf(-18, -300, 36, 50, 12, '#3b4256');
  circ(0, 0, r + 22, '#ff5d5d'); circ(0, 0, r, '#ffffff');
  const fin = ease(clamp((u - 0.15) / 0.75)) * Math.PI * 2 * 0.9;
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, r - 26, -Math.PI / 2, -Math.PI / 2 + fin); ctx.closePath(); ctx.fillStyle = 'rgba(90,169,255,0.28)'; ctx.fill();
  for (let i = 0; i < 12; i++) { const an = i * Math.PI / 6; ctx.beginPath(); ctx.moveTo(Math.cos(an) * (r - 22), Math.sin(an) * (r - 22)); ctx.lineTo(Math.cos(an) * (r - (i % 3 ? 42 : 60)), Math.sin(an) * (r - (i % 3 ? 42 : 60))); trazo('#2a3148', i % 3 ? 8 : 14); }
  const am = -Math.PI / 2 + fin, ah = -Math.PI / 2 + fin / 12 + 1.2;
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(ah) * 120, Math.sin(ah) * 120); trazo('#2a3148', 20);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(am) * 190, Math.sin(am) * 190); trazo('#ff5d5d', 12);
  circ(0, 0, 22, '#2a3148');
  ctx.restore();
  for (let i = 0; i < 3; i++) { const f = (t * 0.7 + i / 3) % 1; ctx.beginPath(); ctx.arc(cx, cy, r + 40 + f * 90, -2.4, -0.7); trazo('rgba(255,255,255,' + (0.4 * (1 - f)).toFixed(2) + ')', 8); }
  return [cx + 180, cy - 200];
}
function numeroDe(v) { const n = parseFloat(String(v || '').replace(',', '.').replace(/[^\d.-]/g, '')); return isFinite(n) ? n : NaN; }
function grafica(a, t, u) {
  let barras = [];
  const na = numeroDe(a.antes), nb = numeroDe(a.despues);
  if (isFinite(na) && isFinite(nb)) barras = [[a.items[0] || 'Antes', na, a.antes, '#ff5d5d'], [a.items[1] || 'Después', nb, a.despues, '#3ddc84']];
  else if (a.items.length >= 2) barras = a.items.map((it, i) => [it, i + 1, '', ['#5aa9ff', '#ffd400', '#3ddc84', '#ff5d8f'][i % 4]]);
  else barras = [['Antes', 3, '', '#ff5d5d'], ['Ahora', 10, '', '#3ddc84']];
  const max = Math.max(...barras.map((b) => Math.abs(b[1]))) || 1, n = barras.length, base = 1170, alto = 470;
  const ancho = Math.min(210, 680 / n), hueco = (820 - ancho * n) / (n + 1);
  rrf(110, 620, 860, 640, 40, 'rgba(255,255,255,0.10)');
  for (let i = 1; i <= 4; i++) { ctx.beginPath(); ctx.moveTo(150, base - alto * i / 4); ctx.lineTo(930, base - alto * i / 4); trazo('rgba(255,255,255,0.13)', 3); }
  ctx.beginPath(); ctx.moveTo(140, base); ctx.lineTo(940, base); trazo('rgba(255,255,255,0.7)', 6);
  barras.forEach((b, i) => {
    const x = 130 + hueco * (i + 1) + ancho * i, k = back(clamp((u - 0.12 - i * 0.14) / 0.35)), h = Math.max(24, alto * Math.abs(b[1]) / max) * clamp(k, 0, 1.15);
    rrf(x, base - h, ancho, h, Math.min(30, ancho / 2), b[3]);
    rrf(x + ancho * 0.12, base - h + 14, ancho * 0.18, Math.max(0, h - 28), ancho * 0.09, 'rgba(255,255,255,0.25)');
    if (b[2] && k > 0.3) textoCabe(mezclaValor('0', b[2], clamp(k)), x + ancho / 2, base - h - 42, 58, '#ffffff', ancho + 60);
    textoCabe(b[0], x + ancho / 2, base + 46, 38, '#ffffff', ancho + hueco * 0.9);
  });
  return [540, 700];
}
function comparar(a, t, u) {
  const nombres = [a.items[0] || 'Antes', a.items[1] || 'Después'], valores = [a.antes, a.despues], col = ['#ff5d5d', '#3ddc84'];
  const disco = a.pieza === 'disco';
  [0, 1].forEach((i) => {
    const e = back(clamp((u - 0.05 - i * 0.22) / 0.35)), x0 = i ? 560 : 70, dx = (1 - clamp(e, 0, 1)) * (i ? 520 : -520);
    ctx.save(); ctx.translate(dx, 0);
    if (i === 1 && u > 0.7) { ctx.save(); ctx.globalAlpha = 0.35 + 0.25 * Math.sin(t * 6); rrf(x0 - 14, 586, 478, 668, 52, '#3ddc84'); ctx.restore(); }
    rrf(x0, 600, 450, 640, 42, 'rgba(255,255,255,0.96)');
    rrf(x0, 600, 450, 110, 42, col[i]); rrf(x0, 660, 450, 50, 0, col[i]);
    textoCabe(nombres[i], x0 + 225, 655, 50, '#ffffff', 400);
    const cx = x0 + 225, cy = 900;
    if (disco) {
      if (i === 0) { rrf(cx - 130, cy - 150, 260, 300, 28, '#b8c2d4'); circ(cx, cy - 20, 105, '#e7ebf3'); ctx.save(); ctx.translate(cx, cy - 20); ctx.rotate(t * 0.8); rrf(0, -5, 95, 10, 5, 'rgba(90,100,130,0.35)'); ctx.restore(); circ(cx, cy - 20, 22, '#8f9ab0');
        ctx.save(); ctx.translate(cx + 95, cy + 110); ctx.rotate(-2.4 + Math.sin(t * 1.2) * 0.15); rrf(0, -8, 120, 16, 8, '#5f6b85'); ctx.restore(); }
      else { rrf(cx - 150, cy - 95, 300, 190, 26, '#2b2f3a'); for (let k = 0; k < 3; k++) rrf(cx - 120 + k * 82, cy - 55, 64, 70, 10, '#1b1f2a'); rrf(cx - 120, cy + 35, 240, 18, 9, '#d9b36b');
        if ((t * 3) % 1 < 0.5) { ctx.beginPath(); ctx.moveTo(cx + 20, cy - 190); ctx.lineTo(cx - 25, cy - 120); ctx.lineTo(cx + 5, cy - 120); ctx.lineTo(cx - 20, cy - 60); ctx.lineTo(cx + 45, cy - 140); ctx.lineTo(cx + 15, cy - 140); ctx.closePath(); ctx.fillStyle = '#ffd400'; ctx.fill(); } }
    } else equipoFrente(a.equipo, cx, cy + 130, 0.62, i ? 'feliz' : 'falla', t);
    if (valores[i]) textoCabe(valores[i], cx, 1110, 86, col[i], 400);
    if (a.medida) textoCabe(a.medida, cx, 1185, 34, '#4a5070', 400);
    if (i === 1 && u > 0.7) { const s = back(clamp((u - 0.7) / 0.2)); circ(x0 + 410, 610, 46 * s, '#3ddc84'); ctx.beginPath(); ctx.moveTo(x0 + 390, 610); ctx.lineTo(x0 + 405, 626); ctx.lineTo(x0 + 432, 594); trazo('#fff', 10 * s); }
    ctx.restore();
  });
  const v = back(clamp((u - 0.45) / 0.2)); if (v > 0.01) { circ(540, 920, 62 * v, '#FFD400'); texto('VS', 540, 922, Math.round(46 * v) || 1, '#13183a'); }
  return [800, 640];
}
function aro(a, t, u) {
  const cx = 540, cy = 1010, r = 210, n = numeroDe(a.valor), pct = /%/.test(a.valor) && isFinite(n) ? clamp(n / 100) : 1;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); trazo('rgba(255,255,255,0.16)', 44);
  const k = ease(clamp((u - 0.1) / 0.6)) * pct;
  if (k > 0.001) { ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); trazo('#FFD400', 44); }
  equipoFrente(a.equipo, cx, cy + 110, 0.5, 'normal', t);
  for (let i = 0; i < 6; i++) { const f = (t * 0.8 + rnd(i)) % 1; estrella(cx + Math.cos(i + t * 0.5) * (r + 70), cy + Math.sin(i + t * 0.5) * (r + 70), Math.sin(f * Math.PI) * 16, '#ffffff'); }
  return [cx + 160, cy - 160];
}

/* ===================== Escenas festivas (videos de saludo) ===================== */
const PAL_FIESTA = { velitas: ['#5a3fc0', '#1b1c66'], navidad: ['#127a52', '#06301f'], ano_nuevo: ['#2a1d6b', '#06041a'], corazones: ['#d6336c', '#5c0d2c'],
  flores: ['#e2629f', '#6e1f48'], globos: ['#2f8fe0', '#0f356a'], halloween: ['#d9621f', '#2e0f04'], bandera: ['#2050c4', '#0b1f52'], padre: ['#2a5bd7', '#0e2459'] };
function llama(x, y, s, t, i) {
  const f = 1 + 0.12 * Math.sin(t * 13 + i * 1.7) + 0.06 * Math.sin(t * 29 + i), dx = Math.sin(t * 7 + i) * 3 * s;
  const g = ctx.createRadialGradient(x, y - 12 * s, 0, x, y - 12 * s, 110 * s * f); g.addColorStop(0, 'rgba(255,200,90,0.55)'); g.addColorStop(1, 'rgba(255,200,90,0)');
  ctx.fillStyle = g; ctx.fillRect(x - 120 * s, y - 130 * s, 240 * s, 240 * s);
  ctx.beginPath(); ctx.moveTo(x + dx, y - 46 * s * f); ctx.quadraticCurveTo(x + 20 * s, y - 8 * s, x, y + 8 * s); ctx.quadraticCurveTo(x - 20 * s, y - 8 * s, x + dx, y - 46 * s * f); ctx.fillStyle = '#ffa41c'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(x + dx * 0.6, y - 26 * s * f); ctx.quadraticCurveTo(x + 9 * s, y - 2 * s, x, y + 5 * s); ctx.quadraticCurveTo(x - 9 * s, y - 2 * s, x + dx * 0.6, y - 26 * s * f); ctx.fillStyle = '#fff3b0'; ctx.fill();
}
function vela(x, y, h, s, c, t, i) {
  rrf(x - 15 * s, y - h, 30 * s, h, 12 * s, c);
  rrf(x - 15 * s, y - h, 9 * s, h, 6 * s, 'rgba(255,255,255,0.35)');
  ctx.beginPath(); ctx.moveTo(x, y - h); ctx.lineTo(x, y - h - 10 * s); trazo('#333', 3 * s);
  llama(x, y - h - 12 * s, s, t, i);
}
function farol(x, y, s, c, t, i) {
  const a = Math.sin(t * 1.3 + i) * 0.08;
  ctx.save(); ctx.translate(x, 470); ctx.rotate(a); const yy = y - 470;
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, yy - 66 * s); trazo('rgba(255,255,255,0.5)', 3);
  const g = ctx.createRadialGradient(0, yy, 0, 0, yy, 140 * s); g.addColorStop(0, 'rgba(255,190,90,0.45)'); g.addColorStop(1, 'rgba(255,190,90,0)'); ctx.fillStyle = g; ctx.fillRect(-150 * s, yy - 150 * s, 300 * s, 300 * s);
  ctx.beginPath(); ctx.ellipse(0, yy, 54 * s, 68 * s, 0, 0, Math.PI * 2); ctx.fillStyle = c; ctx.fill();
  for (const k of [-0.55, 0, 0.55]) { ctx.beginPath(); ctx.ellipse(0, yy, 54 * s * Math.abs(k), 68 * s, 0, 0, Math.PI * 2); trazo('rgba(0,0,0,0.18)', 3); }
  ctx.beginPath(); ctx.ellipse(0, yy, 30 * s, 40 * s, 0, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,240,180,0.45)'; ctx.fill();
  rrf(-26 * s, yy - 76 * s, 52 * s, 14 * s, 6 * s, '#3b2a1a'); rrf(-26 * s, yy + 62 * s, 52 * s, 14 * s, 6 * s, '#3b2a1a');
  ctx.restore();
}
function arbol(x, y, s, t) {
  rrf(x - 26 * s, y - 70 * s, 52 * s, 70 * s, 10 * s, '#7a4a25');
  for (let k = 0; k < 3; k++) { const w = (260 - k * 60) * s, top = y - (70 + k * 120 + 190) * s, base = y - (60 + k * 120) * s;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x + w / 2, base); ctx.lineTo(x - w / 2, base); ctx.closePath(); ctx.fillStyle = ['#1f9d5c', '#22ad66', '#27bd71'][k]; ctx.fill(); ctx.lineJoin = 'round'; trazo(['#1f9d5c', '#22ad66', '#27bd71'][k], 26 * s); }
  const C = ['#ff4d4d', '#ffd400', '#5aa9ff', '#ff5dd0', '#ffffff'];
  for (let i = 0; i < 16; i++) { const fy = 0.05 + rnd(i + 200) * 0.85, medio = (130 - fy * 95) * s, px = x + (rnd(i + 210) - 0.5) * 2 * medio * 0.8, py = y - (95 + fy * 380) * s;
    const on = ((t * 2 + rnd(i + 220)) % 1) < 0.6; circ(px, py, (on ? 11 : 8) * s, on ? C[i % C.length] : 'rgba(255,255,255,0.25)'); }
  estrella(x, y - 540 * s, (46 + Math.sin(t * 4) * 5) * s, '#FFD400');
}
function regalo(x, y, w, h, c, cinta) {
  rrf(x - w / 2, y - h, w, h, 14, c); rrf(x - w / 2 - 8, y - h, w + 16, h * 0.24, 12, c);
  rrf(x - 11, y - h, 22, h, 6, cinta); rrf(x - w / 2 - 8, y - h + h * 0.06, w + 16, 16, 6, cinta);
  circ(x - 22, y - h - 14, 20, cinta); circ(x + 22, y - h - 14, 20, cinta); circ(x, y - h - 6, 10, cinta);
}
function nieve(t) { for (let i = 0; i < 46; i++) { const f = (t * (0.08 + rnd(i + 300) * 0.08) + rnd(i + 310)) % 1; circ(rnd(i + 320) * W + Math.sin(t + i) * 25, 380 + f * 1000, 4 + rnd(i + 330) * 7, 'rgba(255,255,255,0.85)'); } }
function fuegos(t, n) {
  const C = ['#ffd400', '#ff5d8f', '#5aa9ff', '#3ddc84', '#ffffff', '#ff9f1c'];
  for (let k = 0; k < n; k++) { const per = 1.7, q = t + k * 0.57, ciclo = Math.floor(q / per), p = (q % per) / per;
    const cx = 160 + rnd(ciclo * 7 + k * 31) * 760, cy = 560 + rnd(ciclo * 11 + k * 17) * 380, c = C[(ciclo + k) % C.length];
    if (p < 0.18) { circ(cx, cy + (1 - p / 0.18) * 400, 6, c); continue; }
    const e = out((p - 0.18) / 0.82), al = 1 - (p - 0.18) / 0.82;
    for (let j = 0; j < 22; j++) { const an = j / 22 * Math.PI * 2, r = e * (150 + rnd(j + ciclo) * 40); circ(cx + Math.cos(an) * r, cy + Math.sin(an) * r + e * e * 40, 7 * al + 1, c); }
    ctx.save(); ctx.globalAlpha = al * 0.5; circ(cx, cy, 30 * (1 - e), '#fff'); ctx.restore(); }
}
function corazon(x, y, r, c) { ctx.beginPath(); ctx.moveTo(x, y + r * 0.9); ctx.bezierCurveTo(x - r * 1.6, y - r * 0.2, x - r * 0.6, y - r * 1.3, x, y - r * 0.45); ctx.bezierCurveTo(x + r * 0.6, y - r * 1.3, x + r * 1.6, y - r * 0.2, x, y + r * 0.9); ctx.fillStyle = c; ctx.fill(); }
function corazones(t) { const C = ['#ff4d6d', '#ff8fab', '#ffffff', '#ffd1dc']; for (let i = 0; i < 18; i++) { const f = (t * (0.12 + rnd(i + 400) * 0.1) + rnd(i + 410)) % 1; ctx.save(); ctx.globalAlpha = Math.sin(f * Math.PI); corazon(rnd(i + 420) * W + Math.sin(t * 2 + i) * 30, 1300 - f * 900, 18 + rnd(i + 430) * 26, C[i % C.length]); ctx.restore(); } }
function flor(x, y, r, c, t, i) {
  ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + Math.sin(t + i) * 20, y + 160, x - 10, y + 300); trazo('#2e9e55', 12);
  ctx.save(); ctx.translate(x, y); ctx.rotate(Math.sin(t * 1.5 + i) * 0.12);
  for (let k = 0; k < 6; k++) { const an = k * Math.PI / 3; circ(Math.cos(an) * r * 0.75, Math.sin(an) * r * 0.75, r * 0.55, c); }
  circ(0, 0, r * 0.5, '#ffd400'); ctx.restore();
}
function globo(x, y, r, c, t, i) {
  const dx = Math.sin(t * 1.4 + i) * 12;
  ctx.beginPath(); ctx.moveTo(x + dx, y + r * 1.2); ctx.quadraticCurveTo(x + dx + 20, y + r * 1.2 + 90, x + dx - 10, y + r * 1.2 + 200); trazo('rgba(255,255,255,0.6)', 3);
  ctx.beginPath(); ctx.ellipse(x + dx, y, r, r * 1.2, 0, 0, Math.PI * 2); ctx.fillStyle = c; ctx.fill();
  ctx.beginPath(); ctx.ellipse(x + dx - r * 0.35, y - r * 0.45, r * 0.18, r * 0.3, -0.5, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(x + dx - 10, y + r * 1.3); ctx.lineTo(x + dx + 10, y + r * 1.3); ctx.lineTo(x + dx, y + r * 1.16); ctx.closePath(); ctx.fillStyle = c; ctx.fill();
}
function globos(t, n) { const C = ['#ff4d6d', '#ffd400', '#3ddc84', '#5aa9ff', '#ff9f1c', '#c77dff']; for (let i = 0; i < n; i++) { const f = (t * (0.05 + rnd(i + 500) * 0.04) + rnd(i + 510)) % 1; globo(90 + rnd(i + 520) * 900, 1380 - f * 820, 52 + rnd(i + 530) * 22, C[i % C.length], t, i); } }
function calabaza(x, y, s, t) {
  for (const [dx, c] of [[-60, '#d9621f'], [60, '#d9621f'], [0, '#f07b2a']]) { ctx.beginPath(); ctx.ellipse(x + dx * s, y - 110 * s, 95 * s, 110 * s, 0, 0, Math.PI * 2); ctx.fillStyle = c; ctx.fill(); }
  rrf(x - 14 * s, y - 250 * s, 28 * s, 50 * s, 10 * s, '#3b7a2a');
  const luz = 0.75 + 0.25 * Math.sin(t * 11), cara = 'rgba(255,' + Math.round(200 * luz) + ',60,1)';
  for (const sx of [-1, 1]) { ctx.beginPath(); ctx.moveTo(x + sx * 45 * s, y - 160 * s); ctx.lineTo(x + sx * 75 * s, y - 115 * s); ctx.lineTo(x + sx * 15 * s, y - 115 * s); ctx.closePath(); ctx.fillStyle = cara; ctx.fill(); }
  ctx.beginPath(); ctx.moveTo(x - 70 * s, y - 75 * s); for (let k = 0; k <= 6; k++) ctx.lineTo(x - 70 * s + k * 23 * s, y - (k % 2 ? 50 : 75) * s); ctx.lineTo(x + 70 * s, y - 40 * s); ctx.quadraticCurveTo(x, y - 10 * s, x - 70 * s, y - 40 * s); ctx.closePath(); ctx.fillStyle = cara; ctx.fill();
}
function murcielagos(t) { for (let i = 0; i < 6; i++) { const x = (rnd(i + 600) * W + t * (60 + rnd(i) * 60)) % (W + 200) - 100, y = 560 + rnd(i + 610) * 300 + Math.sin(t * 3 + i) * 30, a = Math.sin(t * 14 + i) * 0.6;
  ctx.save(); ctx.translate(x, y); circ(0, 0, 14, '#1b1020'); for (const sx of [-1, 1]) { ctx.save(); ctx.scale(sx, 1); ctx.rotate(a); ctx.beginPath(); ctx.moveTo(8, 0); ctx.quadraticCurveTo(40, -30, 70, -6); ctx.quadraticCurveTo(50, 0, 40, 12); ctx.quadraticCurveTo(25, 4, 8, 6); ctx.closePath(); ctx.fillStyle = '#1b1020'; ctx.fill(); ctx.restore(); } ctx.restore(); } }
function banderaCol(x, y, w, h, t) {
  ctx.beginPath(); ctx.moveTo(x, y - 30); ctx.lineTo(x, y + h + 420); trazo('#c9d1e3', 14);
  const N = 40;
  for (let k = 0; k < N; k++) { const px = x + k * w / N, ola = Math.sin(t * 4 - k * 0.35) * 16 * (k / N);
    ctx.fillStyle = '#ffd400'; ctx.fillRect(px, y + ola, w / N + 1, h / 2); ctx.fillStyle = '#1f4fbf'; ctx.fillRect(px, y + ola + h / 2, w / N + 1, h / 4); ctx.fillStyle = '#e0242b'; ctx.fillRect(px, y + ola + h * 0.75, w / N + 1, h / 4); }
}
function confetiColores(t, C) { for (let i = 0; i < 40; i++) { const f = (t * (0.25 + rnd(i) * 0.25) + rnd(i + 7)) % 1, x = rnd(i + 3) * W + Math.sin(t * 2 + i) * 30, y = 420 + f * 1000;
  ctx.save(); ctx.translate(x, y); ctx.rotate(t * 3 + i); rrf(-9, -5, 18, 10, 4, C[i % C.length]); ctx.restore(); } }
function festejo(a, t, u) {
  const tema = a.tema || 'globos', v = ((a.vista || 0) + (a.semilla || 0)) % 3, conMascota = a.mascota !== 'ninguna' && v !== 1;
  const izq = ((a.semilla || 0) + (a.vista || 0)) % 2 === 0, xm = izq ? 280 : 800, xo = izq ? 720 : 300;
  const pose = a.mascota === 'celebra' || v === 2 ? 'celebra' : 'saluda';
  if (tema === 'velitas') {
    { const g = ctx.createLinearGradient(0, 900, 0, H); g.addColorStop(0, 'rgba(255,170,70,0)'); g.addColorStop(0.35, 'rgba(255,170,70,0.28)'); g.addColorStop(1, 'rgba(255,120,60,0.12)'); ctx.fillStyle = g; ctx.fillRect(0, 900, W, H - 900); }
    for (let i = 0; i < 7; i++) farol(80 + i * 153, 600 + (i % 2) * 70, 0.8 + rnd(i + 700) * 0.25, ['#ff6b6b', '#ffd400', '#3ddc84', '#5aa9ff', '#ff9f1c', '#c77dff', '#ff5d8f'][i], t, i);
    for (let i = 0; i < 40; i++) circ(rnd(i + 800) * W, 260 + rnd(i + 810) * 260, 2 + rnd(i + 820) * 3, 'rgba(255,255,255,' + (0.3 + 0.5 * Math.abs(Math.sin(t * 2 + i))).toFixed(2) + ')');
    piso(1240);
    if (v === 1) { const C = ['#ffffff', '#ffd400', '#ff6b6b']; [[540, 360], [380, 260], [700, 280]].forEach(([x, h], i) => vela(x, 1230, h * (0.7 + 0.3 * back(clamp((u - i * 0.12) / 0.4))), 1.6, C[i], t, i)); }
    else { const n = 9, k = 0.75 + 0.25 * back(clamp(u / 0.4)); for (let i = 0; i < n; i++) { const x = 70 + i * 117; if (conMascota && Math.abs(x - xm) < 150) continue; vela(x, 1250, (90 + rnd(i + 840) * 70) * Math.min(1, k), 1, ['#ffffff', '#ffd400', '#ff6b6b', '#5aa9ff'][i % 4], t, i); } }
  } else if (tema === 'navidad') {
    nieve(t); piso(1240);
    if (v === 1) { [[300, 220, 200, '#e0242b', '#ffd400'], [560, 170, 260, '#5aa9ff', '#ffffff'], [800, 200, 180, '#3ddc84', '#e0242b']].forEach(([x, w, h, c, ci], i) => regalo(x, 1240, w * back(clamp((u - i * 0.15) / 0.4)), h, c, ci)); arbol(540, 900, 0.6, t); }
    else { arbol(xo, 1240, 1, t); regalo(xo - 190, 1240, 130, 110, '#e0242b', '#ffd400'); regalo(xo + 190, 1240, 110, 140, '#5aa9ff', '#ffffff'); }
  } else if (tema === 'ano_nuevo') {
    fuegos(t, v === 1 ? 5 : 3); confeti(t); piso(1240);
    if (v === 1) { for (let i = 0; i < 3; i++) estrella(240 + i * 300, 1000 + Math.sin(t * 2 + i) * 30, 60 + Math.sin(t * 5 + i) * 12, '#FFD400'); }
  } else if (tema === 'corazones' || tema === 'flores') {
    corazones(t); piso(1240);
    const k = 1 + Math.sin(t * 5) * 0.06 * Math.max(0, Math.sin(t * 2.5));
    if (tema === 'flores') { const C = ['#ff5d8f', '#ffd400', '#ff9f1c', '#c77dff', '#ffffff']; const base = v === 1 ? 540 : xo; for (let i = 0; i < 5; i++) flor(base + (i - 2) * 80, 830 + Math.abs(i - 2) * 50 - out(clamp(u / 0.5)) * 60, 48, C[i], t, i); rrf(base - 90, 1050, 180, 190, 40, '#ff8fab'); }
    else corazon(v === 1 ? 540 : xo, 960, 170 * k * back(clamp(u / 0.35)), '#ff4d6d');
  } else if (tema === 'halloween') {
    circ(izq ? 860 : 220, 640, 110, '#fff3c4'); murcielagos(t); piso(1240);
    calabaza(v === 1 ? 540 : xo, 1240, v === 1 ? 1.5 : 1, t); if (v !== 1) calabaza(xo + (izq ? 230 : -230), 1240, 0.6, t + 1);
  } else if (tema === 'bandera') {
    confetiColores(t, ['#ffd400', '#1f4fbf', '#e0242b', '#ffffff']); piso(1240);
    banderaCol(v === 1 ? 260 : (izq ? 520 : 120), 620, v === 1 ? 560 : 440, v === 1 ? 360 : 290, t);
  } else {
    globos(t, v === 1 ? 12 : 8); confeti(t); piso(1240);
    if (v !== 1) regalo(xo, 1240, 200, 180, '#ff5d8f', '#ffd400');
    else for (let i = 0; i < 3; i++) estrella(240 + i * 300, 980 + Math.sin(t * 2 + i) * 30, 54, '#FFD400');
  }
  if (conMascota) {
    const entra = (a.vista || 0) === 0 ? 1 : out(clamp(u / 0.2)), x = lerp(izq ? -260 : W + 260, xm, entra);
    GORRO = tema === 'navidad'; persona(x, 1240, 0.9, pose, t, 'feliz'); GORRO = false;
    if (tema === 'velitas' && pose !== 'celebra') vela(x - 110, 1240 - 178, 70, 0.8, '#ffffff', t, 9); // una velita en la mano
  }
  // Destellos de fiesta al empezar la primera escena (que arranque alegre).
  if ((a.vista || 0) === 0 && t < 1.6) for (let i = 0; i < 14; i++) { const f = clamp(t / 1.6), an = i / 14 * Math.PI * 2; estrella(540 + Math.cos(an) * (80 + f * 520), 900 + Math.sin(an) * (80 + f * 420), 30 * (1 - f), ['#FFD400', '#ffffff', '#ff9f1c'][i % 3]); }
  return [540, 700];
}


/* ----- Dibujo libre: un SVG que la IA dibujó para esta escena; el gestor lo anima ----- */
const CLASES_ANIM = ['flota', 'pulso', 'gira', 'brilla', 'balancea'];
let LIBRE = { fuente: '', listo: '' };
function prepararSvg(fuente) {
  if (LIBRE.fuente === fuente) return LIBRE.listo;
  let listo = '';
  try {
    const doc = new DOMParser().parseFromString(fuente, 'image/svg+xml');
    const svg = doc.documentElement;
    if (svg && svg.nodeName.toLowerCase() === 'svg' && !doc.querySelector('parsererror')) {
      // Seguridad (otra vez, por si acaso): fuera scripts, objetos, imágenes, enlaces y eventos.
      doc.querySelectorAll('script,foreignObject,iframe,object,embed,image,a,text,use,style,audio,video').forEach((n) => n.remove());
      doc.querySelectorAll('*').forEach((n) => { for (const at of [...n.attributes]) if (/^on|href$|^src$/i.test(at.name) || /javascript:|data:/i.test(at.value)) n.removeAttribute(at.name); });
      // Un grupo animado con su propio "transform" se envuelve, para que la animación no lo mueva de sitio.
      doc.querySelectorAll(CLASES_ANIM.map((c) => '.' + c).join(',')).forEach((n, i) => {
        const c = CLASES_ANIM.find((k) => n.classList.contains(k));
        const w = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
        w.setAttribute('class', 'an-' + c + ' f' + (i % 3)); n.classList.remove(c);
        n.parentNode.insertBefore(w, n); w.appendChild(n);
      });
      svg.setAttribute('width', '1080'); svg.setAttribute('height', '760'); svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      listo = new XMLSerializer().serializeToString(svg);
    }
  } catch (_e) { listo = ''; }
  LIBRE = { fuente, listo };
  return listo;
}
function dibujoLibre(a, t, u) {
  const svg = prepararSvg(String(a.svg || ''));
  if (!svg) return '';
  const k = (f) => Math.sin(t * 2.2 + f * 2.1);
  let css = '.libre g{transform-box:fill-box;transform-origin:center}';
  for (let f = 0; f < 3; f++) {
    css += '.an-flota.f' + f + '{transform:translateY(' + (k(f) * 16).toFixed(1) + 'px)}' +
      '.an-pulso.f' + f + '{transform:scale(' + (1 + 0.07 * Math.sin(t * 5 + f)).toFixed(3) + ')}' +
      '.an-gira.f' + f + '{transform:rotate(' + ((t * 80 + f * 40) % 360).toFixed(1) + 'deg)}' +
      '.an-brilla.f' + f + '{opacity:' + (0.55 + 0.45 * Math.abs(Math.sin(t * 3 + f))).toFixed(2) + '}' +
      '.an-balancea.f' + f + '{transform:rotate(' + (Math.sin(t * 2.4 + f) * 7).toFixed(1) + 'deg)}';
  }
  const e = back(clamp(t / 0.6)), z = 1 + 0.04 * u; // entra con un pequeño rebote y se acerca despacio
  return '<style>' + css + '</style><div class="libre" style="position:absolute;left:0;top:510px;width:1080px;height:760px;opacity:' + clamp(t * 3) +
    ';transform:scale(' + (0.85 + 0.15 * e) * z + ');transform-origin:540px 760px">' + svg + '</div>';
}

/* ----- La escena en estilo plano ----- */
function renderPlano(a, t, u) {
  ctx.clearRect(0, 0, W, H);
  fondoPlano(t, a.plantilla);
  let s = '', ancla = null, amplia = true;
  const conMascota = a.mascota !== 'ninguna';
  if (a.plantilla === 'por_dentro' || a.plantilla === 'paso') {
    ancla = vistaDentro(a, t, u); amplia = false;
    if (a.plantilla === 'paso') { s += '<div class="paso" style="opacity:' + clamp(u * 6) + '">PASO ' + a.paso + ' / ' + Math.max(a.paso, a.total) + '</div><div class="cuadros">'; for (let i = 1; i <= Math.max(a.paso, a.total); i++) s += '<i class="' + (i <= a.paso ? 'on' : '') + '"></i>'; s += '</div>'; }
    if (conMascota) persona(150, 1270, 0.5, a.mascota === 'celebra' || a.mascota === 'preocupado' ? a.mascota : 'senala', t, 'normal');
    s += etiquetaEn(a.etiqueta, a.sub, ancla[0], ancla[1], (t - 0.9) / 0.45, false);
  } else if (a.plantilla === 'reloj') {
    piso(1250); ancla = reloj(a, t, u);
    if (conMascota) persona(170, 1260, 0.55, 'senala', t, 'normal');
    const pill = a.valor || a.etiqueta; if (pill) { const e = back((t - 0.6) / 0.4); s += '<div class="eti" style="left:600px;top:600px;font-size:54px;opacity:' + clamp((t - 0.6) * 3) + ';transform:translate(-50%,-50%) scale(' + e + ')">' + esc(pill) + (a.valor && a.etiqueta ? '<small>' + esc(a.etiqueta) + '</small>' : '') + '</div>'; }
  } else if (a.plantilla === 'grafica') {
    ancla = grafica(a, t, u);
    if (a.medida) s += '<div class="paso" style="top:560px;opacity:' + clamp(u * 5) + '">' + esc(a.medida.toUpperCase()) + '</div>';
  } else if (a.plantilla === 'libre') {
    piso(1240); s += dibujoLibre(a, t, u); ancla = [540, 700];
  } else if (a.plantilla === 'festejo') {
    ancla = festejo(a, t, u);
  } else if (a.plantilla === 'comparar') {
    ancla = comparar(a, t, u);
  } else if (a.plantilla === 'dato') {
    ancla = aro(a, t, u);
    if (a.valor) { const e = back((t - 0.3) / 0.5); s += '<div class="dato" style="opacity:' + clamp((t - 0.3) * 4) + ';transform:scale(' + e + ')">' + esc(a.valor) + (a.etiqueta ? '<small>' + esc(a.etiqueta) + '</small>' : '') + '</div>'; }
  } else {
    // Vistas amplias: el técnico a la izquierda y el equipo a la derecha.
    piso(1240);
    const estado = a.plantilla === 'problema' ? 'falla' : (a.plantilla === 'celebra' || (a.plantilla === 'antes_despues' && u > 0.55)) ? 'feliz' : 'normal';
    const sinEquipo = a.plantilla === 'lista';
    const entra = a.plantilla === 'presenta' ? out(clamp(u / 0.18)) : 1;
    // Según el video, el técnico va a la izquierda o a la derecha y el equipo entra de una forma distinta.
    const espejo = !sinEquipo && !(a.plantilla === 'antes_despues' || (a.plantilla === 'problema' && a.antes)) && ((SEM + (a.vista || 0)) % 2 === 1);
    const xm = sinEquipo ? 250 : conMascota ? (espejo ? 790 : 290) : 0, xe = sinEquipo ? 0 : conMascota ? (espejo ? 340 : 740) : 540;
    const entrada = (SEM + (a.vista || 0) * 2) % 3, ke = clamp((t - 0.15) / 0.55);
    if (!sinEquipo) { const pop = a.plantilla === 'presenta' || entrada === 0 ? back(ke) : 1, dy = entrada === 1 ? -(1 - out(ke)) * 700 : 0, dx = entrada === 2 ? (1 - out(ke)) * (espejo ? -700 : 700) : 0;
      ancla = equipoFrente(a.equipo, xe + dx, 1240 + dy, (conMascota ? 0.95 : 1.25) * Math.max(0.01, pop), estado, t); }
    if (conMascota) {
      const pose = a.plantilla === 'antes_despues' ? (u > 0.55 ? 'celebra' : 'senala') : a.mascota;
      persona(lerp(espejo ? W + 260 : -260, xm, entra), 1240, sinEquipo ? 0.95 : 0.9, pose, t, estado);
    }
    if (a.plantilla === 'celebra') confeti(t);
    if (a.plantilla === 'antes_despues' || (a.plantilla === 'problema' && a.antes)) {
      const x = a.plantilla === 'problema' ? 1 : ease(clamp((u - 0.25) / 0.45));
      const v = a.plantilla === 'problema' ? (a.antes || '95°C') : mezclaValor(a.antes || '95°C', a.despues || '45°C', x);
      const bien = a.plantilla !== 'problema' && x > 0.6;
      s += tarjetaValor(a.medida, v, bien ? '#3ddc84' : x > 0.3 && a.plantilla !== 'problema' ? '#ffb020' : '#ff4d4d', (t - 0.5) / 0.45, bien ? 0.4 : 0.92);
    }
    if (a.plantilla === 'lista') s += '<div class="items">' + a.items.map((it, i) => { const x = (t - 0.5 - i * 0.45) / 0.4, e = back(x); return '<div class="item" style="opacity:' + clamp(x * 3) + ';transform:translateX(' + ((1 - e) * 140) + 'px)"><i>✓</i>' + esc(it) + '</div>'; }).join('') + '</div>';
    if (ancla && a.etiqueta && (a.plantilla === 'presenta' || a.plantilla === 'problema' || a.plantilla === 'celebra') && !a.antes) s += etiquetaEn(a.etiqueta, a.sub, ancla[0], ancla[1], (t - 1.0) / 0.45, true);
  }
  return s;
}

/* ----- La escena ----- */
let S = null, AJ = { f: 1, dy: 0 };
window.configurar = function (cfg) {
  S = cfg; SEM = (Number(cfg.anim && cfg.anim.semilla) || 0) % 9973; COL = { camisa: cfg.colores && cfg.colores.camisa || '#2f6fe0', gorra: cfg.colores && cfg.colores.gorra || '#1b2a6b' };
  AJ = { f: 1, dy: 0, dx: 0 };
  // Revisión 1: el título cabe en el ancho (si no, letra más pequeña).
  const [l1, l2] = partir(S.anim.titulo);
  TAM = 118;
  const medir = document.createElement('span'); medir.className = 'lin'; medir.style.cssText = 'position:absolute;visibility:hidden;font-size:118px'; capa.appendChild(medir);
  // En "dato" el título va en un solo renglón: se mide entero.
  for (const l of (S.anim.plantilla === 'dato' ? [l1 + ' ' + l2] : [l1, l2])) { medir.textContent = l; const w = medir.getBoundingClientRect().width; if (w > 980) TAM = Math.min(TAM, Math.floor(118 * 980 / w)); }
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
function render3D(t, medir) {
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
  return s;
}
window.render = function (t, medir) {
  const a = S.anim;
  // Estilo plano: no necesita medir (el dibujo ya está pensado para caber); en cubitos la cámara se ajusta.
  const s0 = a.estilo === 'plano' ? (medir ? '' : renderPlano(a, t, t / S.dur)) : render3D(t, medir);
  if (medir) return;
  let s = s0;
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
