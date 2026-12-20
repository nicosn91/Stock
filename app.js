(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var MINUTOS_INACTIVO = 3; // sin tocar nada, vuelve al PIN
  var MOTIVOS = {
    entrada: ['Compra', 'Producción propia', 'Devolución', 'Otro'],
    salida: ['Venta en el local', 'Venta online', 'Uso en el local', 'Roto o vencido', 'Otro'],
    abrir: []
  };

  var pin = null, datos = null, filtro = 'Todo', pestana = 'stock';
  var actual = null, tipoMov = null, motivoElegido = '', editando = null, timerInactivo = null, ocupadoAhora = false;

  function leer(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function guardar(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  // Misma página (nicosn91.github.io) que la asistencia: si esta PC ya la tiene conectada, se usa esa conexión.
  function url() { return leer('stockUrl') || leer('asistenciaUrl'); }
  function clave() { return leer('stockUrl') ? leer('stockClave') : leer('asistenciaClave'); }

  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }
  function num(n) { return String(Math.round(n * 100) / 100).replace('.', ','); }
  function unidad(n, u) {
    u = String(u || '');
    if (n === 1 || !u || /kg$/i.test(u)) return u;
    return /[aeiou]$/i.test(u) ? u + 's' : u + 'es';
  }

  // ---------- servidor ----------
  function api(accion, extra) {
    var u = url();
    if (!u) return Promise.reject(new Error('Falta conectar la app con la planilla (botón Conexión).'));
    return fetch(u, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ accion: accion, clave: clave(), pin: pin }, extra))
    }).then(function (r) { return r.json(); }, function () {
      throw new Error('Sin conexión. Revisá internet y probá de nuevo.');
    }).then(function (d) {
      if (!d.ok) {
        var m = String(d.error || 'Error').replace(/^Error: /, '');
        if (/no está habilitada/.test(m)) m = 'Este dispositivo no tiene la clave del local. Tocá «Conexión» abajo y pegala (te la pasa el dueño).';
        throw new Error(m);
      }
      return d.data;
    });
  }

  function mensaje(t, tipo) { $('msg').textContent = t || ''; $('msg').className = 'msg ' + (tipo || ''); }
  function vMensaje(t, tipo) { $('vMsg').textContent = t || ''; $('vMsg').className = 'msg ' + (tipo || ''); }

  function ver(id) {
    ['vistaPin', 'vistaApp', 'vistaConexion'].forEach(function (v) { $(v).classList.toggle('oculto', v !== id); });
    $('quien').classList.toggle('oculto', id !== 'vistaApp');
  }

  // ---------- inactividad ----------
  function tocar() {
    clearTimeout(timerInactivo);
    if (pin) timerInactivo = setTimeout(function () { salir(); mensaje('Se cerró por inactividad.'); }, MINUTOS_INACTIVO * 60000);
  }
  ['click', 'keydown', 'input', 'touchstart'].forEach(function (ev) { document.addEventListener(ev, tocar, true); });

  // ---------- PIN ----------
  function pintarPuntos() {
    var n = $('pin').value.length, p = $('puntos');
    p.textContent = '';
    for (var i = 0; i < n; i++) p.appendChild(el('span'));
  }
  function tecla(k) {
    if (ocupadoAhora) return;
    var p = $('pin');
    if (k === 'borrar') p.value = p.value.slice(0, -1);
    else if (k === 'ok') return entrar();
    else if (p.value.length < 10) p.value += k;
    mensaje(''); pintarPuntos();
  }
  $('teclado').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (b) tecla(b.getAttribute('data-k'));
  });
  document.addEventListener('keydown', function (e) {
    if ($('vistaPin').classList.contains('oculto')) return;
    if (/^[0-9]$/.test(e.key)) tecla(e.key);
    else if (e.key === 'Backspace') tecla('borrar');
    else if (e.key === 'Enter') tecla('ok');
  });

  function entrar() {
    var p = $('pin').value.trim();
    if (!p) return mensaje('Escribí tu PIN.', 'err');
    ocupadoAhora = true; mensaje('Verificando…');
    pin = p;
    api('stockDatos').then(function (d) {
      ocupadoAhora = false; limpiarPin(); mensaje('');
      cargar(d); ver('vistaApp'); irA('stock'); tocar();
    }).catch(function (e) {
      pin = null; ocupadoAhora = false; limpiarPin(); mensaje(e.message, 'err');
    });
  }
  function limpiarPin() { $('pin').value = ''; pintarPuntos(); }

  function salir() {
    clearTimeout(timerInactivo);
    pin = null; datos = null; cerrarVentana();
    ver('vistaPin'); limpiarPin(); mensaje('');
  }
  $('btnSalir').addEventListener('click', salir);

  // ---------- datos ----------
  function cargar(d) {
    datos = d;
    $('quienNombre').textContent = d.nombre + (d.dueno ? ' · dueño' : '');
    document.querySelectorAll('.soloDueno').forEach(function (x) { x.classList.toggle('oculto', !d.dueno); });
    var pend = d.pedidos.filter(function (x) { return x.pendiente > 0; })
      .reduce(function (s, x) { return s + x.pendiente; }, 0);
    $('cuentaPedidos').textContent = num(pend);
    $('cuentaPedidos').classList.toggle('oculto', !pend);
    pintarChips(); pintarLista(); pintarPedidos(); pintarMovs();
  }
  function recargar(msj) {
    return api('stockDatos').then(function (d) {
      cargar(d); if (actual) abrirProducto(actual.codigo, true);
      if (msj) mensaje(msj, 'ok');
    }).catch(function (e) { mensaje(e.message, 'err'); });
  }
  $('btnRecargar').addEventListener('click', function () { mensaje('Actualizando…'); recargar('Actualizado.'); });

  // ---------- pestañas ----------
  function irA(p) {
    pestana = p;
    document.querySelectorAll('#pestanas button').forEach(function (b) { b.classList.toggle('activa', b.getAttribute('data-p') === p); });
    $('pStock').classList.toggle('oculto', p !== 'stock');
    $('pPedidos').classList.toggle('oculto', p !== 'pedidos');
    $('pMovs').classList.toggle('oculto', p !== 'movs');
    $('pNuevo').classList.toggle('oculto', p !== 'nuevo');
    if (p === 'nuevo' && !editando) formProducto(null);
    if (p !== 'nuevo') editando = null;
    mensaje('');
  }
  $('pestanas').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (b) irA(b.getAttribute('data-p'));
  });

  // ---------- Stock ----------
  function pintarChips() {
    var cats = ['Todo', 'Para reponer'];
    datos.productos.forEach(function (p) { if (p.categoria && cats.indexOf(p.categoria) < 0) cats.push(p.categoria); });
    if (cats.indexOf(filtro) < 0) filtro = 'Todo';
    var c = $('chips'); c.textContent = '';
    cats.forEach(function (t) {
      var b = el('button', 'chip' + (t === filtro ? ' activa' : '') + (t === 'Para reponer' ? ' rojo' : ''), t);
      b.addEventListener('click', function () { filtro = t; pintarChips(); pintarLista(); });
      c.appendChild(b);
    });
  }
  function normal(s) { return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function pintarLista() {
    var q = normal($('buscar').value.trim());
    var lista = datos.productos.filter(function (p) {
      if (filtro === 'Para reponer' && p.estado !== 'Reponer') return false;
      if (filtro !== 'Todo' && filtro !== 'Para reponer' && p.categoria !== filtro) return false;
      return !q || normal(p.producto + ' ' + p.codigo + ' ' + p.ubicacion).indexOf(q) >= 0;
    });
    var reponer = datos.productos.filter(function (p) { return p.estado === 'Reponer'; }).length;
    $('resumen').textContent = lista.length + (lista.length === 1 ? ' producto' : ' productos') +
      (reponer ? ' · ' + reponer + ' para reponer' : '');
    var ul = $('lista'); ul.textContent = '';
    if (!lista.length) ul.appendChild(el('li', 'vacio', 'No hay productos con ese filtro.'));
    lista.forEach(function (p) {
      var li = el('li', 'item' + (p.estado === 'Reponer' ? ' bajo' : ''));
      li.tabIndex = 0;
      var izq = el('div', 'izq');
      izq.appendChild(el('div', 'prod', p.producto));
      izq.appendChild(el('div', 'cod', p.codigo + (p.ubicacion ? ' · ' + p.ubicacion : '')));
      var etiquetas = el('div', 'etiquetas');
      if (p.estado === 'Reponer') etiquetas.appendChild(el('span', 'tag rojo', 'Reponer'));
      if (p.enCamino > 0) etiquetas.appendChild(el('span', 'tag turquesa', '+' + num(p.enCamino) + ' en camino'));
      izq.appendChild(etiquetas);
      var der = el('div', 'der');
      der.appendChild(el('div', 'cant', num(p.stock)));
      der.appendChild(el('div', 'uni', unidad(p.stock, p.unidad)));
      li.appendChild(izq); li.appendChild(der);
      li.addEventListener('click', function () { abrirProducto(p.codigo); });
      li.addEventListener('keydown', function (e) { if (e.key === 'Enter') abrirProducto(p.codigo); });
      ul.appendChild(li);
    });
  }
  $('buscar').addEventListener('input', pintarLista);

  // ---------- ventana de producto ----------
  function abrirProducto(codigo, mantener) {
    var p = datos.productos.filter(function (x) { return x.codigo === codigo; })[0];
    if (!p) return cerrarVentana();
    actual = p;
    $('vTitulo').textContent = p.producto;
    $('vSub').textContent = p.codigo + ' · ' + p.categoria + (p.ubicacion ? ' · ' + p.ubicacion : '') +
      (p.minimo !== '' ? ' · avisa con ' + num(p.minimo) : '');
    $('vNumero').textContent = num(p.stock);
    $('vUnidad').textContent = unidad(p.stock, p.unidad) + (p.categoria === 'Filamento' ? (p.stock === 1 ? ' cerrada' : ' cerradas') : '');
    $('vNumero').className = p.estado === 'Reponer' ? 'rojo' : '';
    $('vCamino').textContent = p.enCamino > 0 ? '+' + num(p.enCamino) + ' en camino (pedido)' : '';
    $('vCamino').classList.toggle('oculto', !(p.enCamino > 0));
    document.querySelectorAll('.soloFil').forEach(function (x) { x.classList.toggle('oculto', p.categoria !== 'Filamento'); });
    if (!mantener) { mostrarAcciones(); vMensaje(''); $('vContado').value = ''; }
    $('fondo').classList.remove('oculto');
  }
  function cerrarVentana() { actual = null; $('fondo').classList.add('oculto'); }
  $('vCerrar').addEventListener('click', cerrarVentana);
  $('fondo').addEventListener('click', function (e) { if (e.target === $('fondo')) cerrarVentana(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && actual) cerrarVentana(); });

  function mostrarAcciones() {
    $('vAcciones').classList.remove('oculto'); $('vForm').classList.add('oculto');
    if (datos.dueno) $('vDueno').classList.remove('oculto');
  }
  $('vAcciones').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    tipoMov = b.getAttribute('data-t');
    $('vAcciones').classList.add('oculto'); $('vDueno').classList.add('oculto');
    $('vForm').classList.remove('oculto');
    $('vCant').value = 1;
    var conf = $('vConfirmar');
    conf.textContent = tipoMov === 'entrada' ? 'Confirmar entrada' : tipoMov === 'abrir' ? 'Confirmar: abrí bobina' : 'Confirmar salida';
    conf.className = 'grande ' + (tipoMov === 'entrada' ? 'verde' : tipoMov === 'abrir' ? 'violeta' : 'naranja');
    motivoElegido = MOTIVOS[tipoMov][0] || '';
    pintarMotivos();
    vMensaje('');
  });
  function pintarMotivos() {
    var m = $('vMotivos'); m.textContent = '';
    MOTIVOS[tipoMov].forEach(function (t) {
      var b = el('button', 'chip' + (t === motivoElegido ? ' activa' : ''), t);
      b.addEventListener('click', function () { motivoElegido = t; pintarMotivos(); });
      m.appendChild(b);
    });
    $('vMotivoOtro').classList.toggle('oculto', motivoElegido !== 'Otro');
    if (motivoElegido === 'Otro') $('vMotivoOtro').focus();
  }
  function paso(d) {
    var v = Number(String($('vCant').value).replace(',', '.')) || 0;
    $('vCant').value = Math.max(1, Math.round(v + d));
  }
  $('menos').addEventListener('click', function () { paso(-1); });
  $('mas').addEventListener('click', function () { paso(1); });
  $('vVolver').addEventListener('click', function () { mostrarAcciones(); vMensaje(''); });

  $('vConfirmar').addEventListener('click', function () {
    var motivo = motivoElegido === 'Otro' ? $('vMotivoOtro').value.trim() : motivoElegido;
    if (motivoElegido === 'Otro' && !motivo) return vMensaje('Contá brevemente qué pasó.', 'err');
    var b = $('vConfirmar'); b.disabled = true; vMensaje('Guardando…');
    api('stockMover', { codigo: actual.codigo, tipo: tipoMov, cantidad: $('vCant').value, motivo: motivo })
      .then(function (r) {
        b.disabled = false; $('vMotivoOtro').value = '';
        return recargar().then(function () { mostrarAcciones(); vMensaje('✓ ' + r.mensaje, 'ok'); });
      }).catch(function (e) { b.disabled = false; vMensaje(e.message, 'err'); });
  });

  $('vAjustar').addEventListener('click', function () {
    var c = $('vContado').value.trim();
    if (c === '') return vMensaje('Poné cuántos contaste.', 'err');
    var b = $('vAjustar'); b.disabled = true; vMensaje('Guardando…');
    api('stockAjuste', { codigo: actual.codigo, contado: c }).then(function (r) {
      b.disabled = false; $('vContado').value = '';
      return recargar().then(function () { vMensaje('✓ ' + r.mensaje, 'ok'); });
    }).catch(function (e) { b.disabled = false; vMensaje(e.message, 'err'); });
  });
  $('vEditar').addEventListener('click', function () {
    var p = actual; cerrarVentana(); editando = p; irA('nuevo'); formProducto(p);
  });

  // ---------- En camino ----------
  function pintarPedidos() {
    var cont = $('pPedidos'); cont.textContent = '';
    var grupos = {}, orden = [];
    datos.pedidos.forEach(function (x) {
      if (!grupos[x.pedido]) { grupos[x.pedido] = []; orden.push(x.pedido); }
      grupos[x.pedido].push(x);
    });
    var hay = false;
    orden.forEach(function (nombre) {
      var filas = grupos[nombre];
      var total = filas.reduce(function (s, x) { return s + x.cantidad; }, 0);
      var rec = filas.reduce(function (s, x) { return s + x.recibido; }, 0);
      if (rec >= total) return; // ya llegó completo
      hay = true;
      var t = el('div', 'tarjeta pedido');
      var cab = el('div', 'cabPedido');
      var tit = el('div');
      tit.appendChild(el('h1', '', nombre));
      tit.appendChild(el('div', 'gris', filas[0].proveedor + ' · pedido el ' + filas[0].fecha + ' · llegaron ' + num(rec) + ' de ' + num(total)));
      cab.appendChild(tit);
      var todo = el('button', 'chico verde', 'Llegó todo lo que falta');
      cab.appendChild(todo);
      t.appendChild(cab);
      var barra = el('div', 'progreso'); var lleno = el('div'); lleno.style.width = Math.round(rec / total * 100) + '%';
      barra.appendChild(lleno); t.appendChild(barra);
      var confirmar = el('div', 'confirmar oculto');
      confirmar.appendChild(el('span', '', '¿Llegaron las ' + num(total - rec) + ' unidades que faltan? Se suman al stock.'));
      var si = el('button', 'chico verde', 'Sí, llegó todo'); var no = el('button', 'link', 'No');
      confirmar.appendChild(si); confirmar.appendChild(no); t.appendChild(confirmar);
      todo.addEventListener('click', function () { confirmar.classList.remove('oculto'); todo.classList.add('oculto'); });
      no.addEventListener('click', function () { confirmar.classList.add('oculto'); todo.classList.remove('oculto'); });
      si.addEventListener('click', function () {
        si.disabled = true;
        recibir(filas.filter(function (x) { return x.pendiente > 0; })
          .map(function (x) { return { fila: x.fila, cantidad: x.pendiente }; }), function () { si.disabled = false; });
      });

      var ul = el('ul', 'lineas');
      filas.forEach(function (x) {
        var li = el('li', 'linea' + (x.pendiente <= 0 ? ' listo' : ''));
        var izq = el('div', 'izq');
        izq.appendChild(el('div', 'prod', x.producto));
        izq.appendChild(el('div', 'cod', x.para));
        li.appendChild(izq);
        var der = el('div', 'derLinea');
        der.appendChild(el('span', 'llegaron', num(x.recibido) + ' / ' + num(x.cantidad)));
        if (x.pendiente > 0) {
          var inp = el('input'); inp.type = 'number'; inp.min = '1'; inp.max = String(x.pendiente); inp.step = 'any';
          inp.value = x.pendiente; inp.className = 'cantChica'; inp.setAttribute('aria-label', 'Cuántas llegaron');
          var b = el('button', 'chico verde', 'Llegó');
          b.addEventListener('click', function () {
            b.disabled = true;
            recibir([{ fila: x.fila, cantidad: inp.value }], function () { b.disabled = false; });
          });
          der.appendChild(inp); der.appendChild(b);
        } else {
          der.appendChild(el('span', 'ok', '✓'));
        }
        li.appendChild(der);
        ul.appendChild(li);
      });
      t.appendChild(ul);
      cont.appendChild(t);
    });
    if (!hay) cont.appendChild(el('div', 'tarjeta vacio', 'No hay mercadería en camino.'));
  }
  function recibir(filas, alFallar) {
    mensaje('Guardando…');
    api('stockRecibir', { filas: filas }).then(function (r) {
      return recargar().then(function () { mensaje('✓ ' + r.mensaje, 'ok'); });
    }).catch(function (e) { mensaje(e.message, 'err'); if (alFallar) alFallar(); });
  }

  // ---------- Movimientos ----------
  function pintarMovs() {
    var ul = $('movs'); ul.textContent = '';
    if (!datos.movimientos.length) ul.appendChild(el('li', 'vacio', 'Todavía no hay movimientos.'));
    datos.movimientos.forEach(function (m) {
      var li = el('li', 'mov');
      var signo = m.entrada ? el('span', 'signo mas', '+' + num(m.entrada)) : el('span', 'signo menos', '−' + num(m.salida));
      li.appendChild(signo);
      var c = el('div', 'izq');
      c.appendChild(el('div', 'prod', m.producto || m.codigo));
      c.appendChild(el('div', 'cod', m.fecha + ' · ' + m.quien + (m.motivo ? ' · ' + m.motivo : '')));
      li.appendChild(c);
      ul.appendChild(li);
    });
  }

  // ---------- Producto nuevo / editar ----------
  function opciones(sel, lista, valor) {
    sel.textContent = '';
    if (valor && lista.indexOf(valor) < 0) lista = lista.concat([valor]);
    lista.forEach(function (t) { var o = el('option', '', t); o.value = t; sel.appendChild(o); });
    if (valor) sel.value = valor;
  }
  function formProducto(p) {
    editando = p;
    $('formTitulo').textContent = p ? 'Editar producto' : 'Producto nuevo';
    $('fNombre').value = p ? p.producto : '';
    opciones($('fCategoria'), datos.categorias, p ? p.categoria : '');
    opciones($('fUnidad'), datos.unidades, p ? p.unidad : 'unidad');
    $('fUbicacion').value = p ? p.ubicacion : '';
    $('fMinimo').value = p && p.minimo !== '' ? p.minimo : '';
    $('fInicial').value = 0; $('fCodigo').value = '';
    document.querySelectorAll('.soloAlta').forEach(function (x) { x.classList.toggle('oculto', !!p); });
  }
  $('btnCancelarProducto').addEventListener('click', function () { editando = null; irA('stock'); });
  $('btnGuardarProducto').addEventListener('click', function () {
    var b = $('btnGuardarProducto'); b.disabled = true; mensaje('Guardando…');
    var d = { producto: $('fNombre').value, categoria: $('fCategoria').value, unidad: $('fUnidad').value,
      ubicacion: $('fUbicacion').value, minimo: $('fMinimo').value };
    if (editando) d.fila = editando.fila; else { d.inicial = $('fInicial').value; d.codigo = $('fCodigo').value; }
    api('stockProducto', { datos: d }).then(function (r) {
      b.disabled = false; editando = null;
      return recargar().then(function () { irA('stock'); mensaje('✓ ' + r.mensaje, 'ok'); });
    }).catch(function (e) { b.disabled = false; mensaje(e.message, 'err'); });
  });

  // ---------- conexión ----------
  function abrirConexion() {
    salir();
    $('url').value = url(); $('clave').value = clave();
    ver('vistaConexion');
  }
  $('btnConexion').addEventListener('click', abrirConexion);
  $('btnCancelarUrl').addEventListener('click', function () { mensaje(''); ver('vistaPin'); });
  $('btnGuardarUrl').addEventListener('click', function () {
    var u = $('url').value.trim();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(u)) {
      return mensaje('La dirección tiene que empezar con https://script.google.com/macros/s/ y terminar en /exec', 'err');
    }
    guardar('stockUrl', u); guardar('stockClave', $('clave').value.trim());
    ver('vistaPin'); mensaje('Conectada.', 'ok');
  });

  // ---------- inicio ----------
  if (!url()) abrirConexion(); else ver('vistaPin');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
