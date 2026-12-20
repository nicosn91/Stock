/**
 * STOCK (app aparte: https://nicosn91.github.io/Stock/)
 * Este archivo va en el MISMO proyecto de Apps Script que la asistencia: usa los mismos PIN,
 * la misma clave del local y la constante ID_GESTION de Code.gs.
 * En doPost (Code.gs) hay una sola línea que manda acá todo lo que empieza con "stock".
 *
 * Hojas de la planilla de Gestión que usa:
 *   Stock                 A Código | B Producto | C Categoría | D Unidad | E Ubicación | F Stock inicial |
 *                         G Entradas* | H Salidas* | I Stock actual* | J Mínimo | K Estado* | L En camino*
 *   Movimientos de stock  A Fecha | B Código | C Producto* | D Entrada | E Salida | F Motivo | G Quién
 *   Pedidos               A Fecha pedido | B Proveedor | C Pedido | D Código | E Producto | F Para qué |
 *                         G Pedido (cant.) | H Recibido (cant.) | I Pendiente* | J Última llegada
 *   (*) columnas con fórmula: el script nunca escribe ahí.
 */

const HOJA_STOCK = 'Stock';
const HOJA_MOVS = 'Movimientos de stock';
const HOJA_PEDIDOS = 'Pedidos';
const HOJA_LISTAS = 'Listas';
const PREFIJOS_STOCK = { 'Filamento': 'FIL', 'Descartables': 'DES', 'Packaging': 'PAC', 'Productos 3D': '3D',
  'Insumos 3D': 'INS', 'Insumos del local': 'LOC' };

/**
 * PIN DEL DUEÑO PARA STOCK: ejecutá esta función una vez desde el editor. Crea un PIN de 6 números
 * y lo muestra en el registro de ejecución. Con ese PIN la app de stock abre en modo dueño
 * (cargar productos, editar, corregir por conteo). Si la volvés a ejecutar, el PIN anterior deja de servir.
 */
function crearPinDuenoStock() {
  let pin = '';
  for (let i = 0; i < 6; i++) pin += Math.floor(Math.random() * 10);
  PropertiesService.getScriptProperties().setProperty('PIN_DUENO_STOCK', pin);
  Logger.log('PIN de dueño para la app de stock: ' + pin);
}

function stockApi_(d) {
  const u = usuarioStock_(d.pin);
  switch (d.accion) {
    case 'stockDatos': return stockDatos_(u);
    case 'stockMover': return conLock_(function () { return stockMover_(u, d); });
    case 'stockRecibir': return conLock_(function () { return stockRecibir_(u, d); });
    case 'stockProducto': soloDueno_(u); return conLock_(function () { return stockProducto_(u, d.datos || {}); });
    case 'stockAjuste': soloDueno_(u); return conLock_(function () { return stockAjuste_(u, d); });
    default: throw new Error('Acción inválida.');
  }
}

function usuarioStock_(pin) {
  const dueno = PropertiesService.getScriptProperties().getProperty('PIN_DUENO_STOCK');
  if (dueno && String(pin || '').trim() === dueno) return { nombre: 'Nicolás', dueno: true };
  return { nombre: validarPin_(pin), dueno: false };
}
function soloDueno_(u) { if (!u.dueno) throw new Error('Eso lo puede hacer solo el dueño.'); }
function conLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try { const r = fn(); SpreadsheetApp.flush(); return r; } finally { lock.releaseLock(); }
}
function gestion_() {
  if (!ID_GESTION) throw new Error('Falta conectar la planilla de gestión (ID_GESTION).');
  return SpreadsheetApp.openById(ID_GESTION);
}
function hojaG_(nombre) {
  const sh = gestion_().getSheetByName(nombre);
  if (!sh) throw new Error('No encuentro la pestaña "' + nombre + '" en la planilla de gestión.');
  return sh;
}
function plural_(n, u) {
  u = String(u || '');
  if (n === 1 || !u || /kg$/i.test(u)) return n + ' ' + u;
  return n + ' ' + (/[aeiou]$/i.test(u) ? u + 's' : u + 'es');
}
function numero_(v) { const n = Number(String(v).replace(',', '.')); return isFinite(n) ? n : 0; }
function cantidad_(v) {
  const n = numero_(v);
  if (!(n > 0) || n > 100000) throw new Error('Poné una cantidad mayor a cero.');
  return Math.round(n * 100) / 100;
}

/* ---------- Lectura ---------- */

function productos_() {
  const sh = hojaG_(HOJA_STOCK);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 12).getValues().map(function (f, i) {
    return { fila: i + 2, codigo: String(f[0]).trim(), producto: String(f[1]), categoria: String(f[2]), unidad: String(f[3]),
      ubicacion: String(f[4]), inicial: numero_(f[5]), stock: numero_(f[8]), minimo: f[9] === '' ? '' : numero_(f[9]),
      estado: String(f[10]), enCamino: numero_(f[11]) };
  }).filter(function (p) { return p.codigo; });
}

function stockDatos_(u) {
  const ss = gestion_();
  // Pedidos con algo pendiente o que llegó hace poco
  const pedidos = [];
  const shP = ss.getSheetByName(HOJA_PEDIDOS);
  if (shP && shP.getLastRow() > 1) {
    shP.getRange(2, 1, shP.getLastRow() - 1, 10).getValues().forEach(function (f, i) {
      if (!String(f[3]).trim()) return;
      pedidos.push({ fila: i + 2, fecha: f[0] instanceof Date ? Utilities.formatDate(f[0], TZ, 'dd/MM/yyyy') : String(f[0]),
        proveedor: String(f[1]), pedido: String(f[2]) || 'Sin nombre', codigo: String(f[3]).trim(), producto: String(f[4]),
        para: String(f[5]), cantidad: numero_(f[6]), recibido: numero_(f[7]), pendiente: numero_(f[6]) - numero_(f[7]) });
    });
  }
  // Últimos movimientos
  const movs = [];
  const shM = ss.getSheetByName(HOJA_MOVS);
  if (shM && shM.getLastRow() > 1) {
    const ult = shM.getLastRow(), ini = Math.max(2, ult - 59);
    shM.getRange(ini, 1, ult - ini + 1, 7).getValues().forEach(function (f) {
      if (!String(f[1]).trim()) return;
      movs.push({ fecha: f[0] instanceof Date ? Utilities.formatDate(f[0], TZ, 'dd/MM HH:mm') : String(f[0]),
        codigo: String(f[1]), producto: String(f[2]), entrada: numero_(f[3]), salida: numero_(f[4]),
        motivo: String(f[5]), quien: String(f[6]) });
    });
    movs.reverse();
  }
  // Listas para el formulario de productos
  let categorias = Object.keys(PREFIJOS_STOCK), unidades = ['unidad', 'paquete', 'caja', 'bobina', 'kg', 'metro'];
  const shL = ss.getSheetByName(HOJA_LISTAS);
  if (shL) {
    const enc = shL.getRange(1, 1, 1, shL.getLastColumn()).getValues()[0];
    const col = function (t) {
      const c = enc.indexOf(t);
      if (c < 0 || shL.getLastRow() < 2) return null;
      const v = shL.getRange(2, c + 1, shL.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]).trim(); })
        .filter(String);
      return v.length ? v : null;
    };
    categorias = col('Categorías de stock') || categorias;
    unidades = col('Unidades') || unidades;
  }
  return { nombre: u.nombre, dueno: u.dueno, productos: productos_(), pedidos: pedidos, movimientos: movs,
    categorias: categorias, unidades: unidades };
}

/* ---------- Escritura ---------- */

/** Agrega un movimiento sin tocar la columna C (tiene fórmula). */
function anotarMovimiento_(codigo, entrada, salida, motivo, quien) {
  const sh = hojaG_(HOJA_MOVS);
  const n = Math.max(sh.getLastRow() - 1, 1);
  const colB = sh.getRange(2, 2, n, 1).getValues();
  let fila = sh.getLastRow() + 1;
  for (let i = 0; i < colB.length; i++) { if (colB[i][0] === '') { fila = i + 2; break; } }
  sh.getRange(fila, 1, 1, 2).setValues([[new Date(), codigo]]);
  sh.getRange(fila, 1).setNumberFormat('dd/mm/yyyy HH:mm');
  sh.getRange(fila, 4, 1, 4).setValues([[entrada || '', salida || '', texto_(motivo), quien]]);
}

function buscarProducto_(codigo) {
  codigo = String(codigo || '').trim();
  const p = productos_().filter(function (x) { return x.codigo === codigo; })[0];
  if (!p) throw new Error('No encuentro ese producto en la hoja Stock.');
  return p;
}

function stockMover_(u, d) {
  const p = buscarProducto_(d.codigo);
  const cant = cantidad_(d.cantidad);
  const tipo = d.tipo;
  let motivo = String(d.motivo || '').trim();
  if (tipo === 'entrada') {
    anotarMovimiento_(p.codigo, cant, 0, motivo || 'Entrada', u.nombre);
  } else if (tipo === 'salida' || tipo === 'abrir') {
    if (cant > p.stock) throw new Error('Según la planilla hay ' + plural_(p.stock, p.unidad) + '. Si hay más, avisale al dueño para corregir.');
    if (tipo === 'abrir') motivo = 'Abrí bobina (pasa a en uso)' + (motivo ? ': ' + motivo : '');
    anotarMovimiento_(p.codigo, 0, cant, motivo || 'Salida', u.nombre);
  } else {
    throw new Error('Acción inválida.');
  }
  const quedan = tipo === 'entrada' ? p.stock + cant : p.stock - cant;
  return { mensaje: 'Listo: ' + p.producto + '. Quedan ' + plural_(quedan, p.unidad) + '.' };
}

/** d.filas: [{fila, cantidad}] de la hoja Pedidos. */
function stockRecibir_(u, d) {
  const sh = hojaG_(HOJA_PEDIDOS);
  const lista = Array.isArray(d.filas) ? d.filas : [];
  if (!lista.length) throw new Error('No elegiste nada.');
  // Primero se revisa todo; si algo está mal no se anota nada.
  const listos = lista.map(function (x) {
    const fila = Number(x.fila);
    if (!(fila >= 2 && fila <= sh.getLastRow())) throw new Error('No encuentro esa fila del pedido.');
    const f = sh.getRange(fila, 1, 1, 8).getValues()[0];
    const codigo = String(f[3]).trim();
    if (!codigo) throw new Error('No encuentro esa fila del pedido.');
    const pendiente = numero_(f[6]) - numero_(f[7]);
    const cant = cantidad_(x.cantidad);
    if (cant > pendiente) throw new Error(f[4] + ': faltaban ' + pendiente + ', no ' + cant + '.');
    buscarProducto_(codigo);
    return { fila: fila, f: f, codigo: codigo, cant: cant };
  });
  let total = 0;
  listos.forEach(function (x) {
    const fila = x.fila, f = x.f, codigo = x.codigo, cant = x.cant;
    sh.getRange(fila, 8).setValue(numero_(f[7]) + cant);
    sh.getRange(fila, 10).setValue(fechaSola_(new Date())).setNumberFormat('dd/mm/yyyy');
    anotarMovimiento_(codigo, cant, 0, 'Llegó pedido ' + (f[2] || f[1]), u.nombre);
    total += cant;
  });
  return { mensaje: 'Listo: entraron ' + total + ' al stock.' };
}

function stockProducto_(u, d) {
  const nombre = String(d.producto || '').trim();
  if (!nombre) throw new Error('Poné el nombre del producto.');
  const cat = String(d.categoria || '').trim();
  const sh = hojaG_(HOJA_STOCK);
  const todos = productos_();
  const minimo = d.minimo === '' || d.minimo == null ? '' : numero_(d.minimo);
  if (d.fila) { // editar
    const p = todos.filter(function (x) { return x.fila === Number(d.fila); })[0];
    if (!p) throw new Error('No encuentro ese producto.');
    sh.getRange(p.fila, 2, 1, 4).setValues([[texto_(nombre), cat, String(d.unidad || 'unidad'), texto_(d.ubicacion)]]);
    sh.getRange(p.fila, 10).setValue(minimo);
    return { mensaje: 'Guardado: ' + nombre + '.' };
  }
  let codigo = String(d.codigo || '').trim().toUpperCase();
  if (!codigo) {
    const pre = PREFIJOS_STOCK[cat] || 'PRD';
    let max = 0;
    todos.forEach(function (x) {
      const m = x.codigo.match(new RegExp('^' + pre + '-(\\d+)$'));
      if (m) max = Math.max(max, Number(m[1]));
    });
    codigo = pre + '-' + ('00' + (max + 1)).slice(-3);
  }
  if (!/^[A-Z0-9][A-Z0-9-]{1,30}$/.test(codigo)) throw new Error('El código solo puede tener letras, números y guiones.');
  if (todos.some(function (x) { return x.codigo === codigo; })) throw new Error('Ya hay un producto con el código ' + codigo + '.');
  const n = Math.max(sh.getLastRow() - 1, 1);
  const colA = sh.getRange(2, 1, n, 1).getValues();
  let fila = sh.getLastRow() + 1;
  for (let i = 0; i < colA.length; i++) { if (colA[i][0] === '') { fila = i + 2; break; } }
  sh.getRange(fila, 1, 1, 6).setValues([[codigo, texto_(nombre), cat, String(d.unidad || 'unidad'), texto_(d.ubicacion),
    numero_(d.inicial)]]);
  sh.getRange(fila, 10).setValue(minimo);
  return { mensaje: 'Producto agregado: ' + nombre + ' (' + codigo + ').' };
}

/** El dueño contó y hay otra cantidad: se anota la diferencia como "Ajuste por conteo". */
function stockAjuste_(u, d) {
  const p = buscarProducto_(d.codigo);
  const contado = numero_(d.contado);
  if (contado < 0 || String(d.contado).trim() === '') throw new Error('Poné cuántos contaste.');
  const dif = Math.round((contado - p.stock) * 100) / 100;
  if (!dif) return { mensaje: 'Coincide con la planilla, no hubo que corregir nada.' };
  anotarMovimiento_(p.codigo, dif > 0 ? dif : 0, dif < 0 ? -dif : 0, 'Ajuste por conteo', u.nombre);
  return { mensaje: 'Corregido: ' + p.producto + ' ahora tiene ' + plural_(contado, p.unidad) + '.' };
}
