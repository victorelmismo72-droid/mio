// VENTAS DIARIAS - EXCEL POR SEMANAS (Fase 2, punto 4 - 04/12/2026). Puerto
// directo de las funciones "vd..." del HTML real: las semanas salen solas de
// los pedidos ya grabados (nunca se guarda nada aparte, igual que Kilos por
// partida) y el Excel de cada semana trae una pestaña por día con fórmulas
// de verdad (no valores fijos) - Víctor puede corregir un precio o un kilo
// a mano en el Excel ya descargado y que recalcule solo. Reemplaza, para
// este informe concreto, al antiguo "📊 LISTADO EXCEL" de una sola hoja
// (ver 03_FRONTEND_MARINAFISK.md).
//
// Nota de fidelidad: igual que en el HTML real (antes y después de este
// cambio), esta hoja NO aplica el descuento (%) de la línea - "total" aquí
// es peso×precio en bruto, no el total ya descontado que se guarda en
// PedidoLinea.total. Se reproduce tal cual, sin "corregirlo", porque es un
// comportamiento consistente del HTML real, no un fallo de esta migración.
const ExcelJS = require('exceljs');
const { prisma } = require('./db');
const { calcularIvaPedido } = require('./ivaVentas');

// Nombres de día en galego, igual que VD_DIAS del HTML real (y DIAS_GALEGO
// de Existencias) - Víctor trabaja en A Coruña.
const VD_DIAS = ['Domingo', 'Luns', 'Martes', 'Mércores', 'Xoves', 'Venres', 'Sábado'];

function vdDate(iso) {
  const p = iso.split('-');
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
}
function vdIso(d) { return d.toISOString().slice(0, 10); }
function vdSuma(iso, n) { const d = vdDate(iso); d.setUTCDate(d.getUTCDate() + n); return vdIso(d); }
// Lunes de la semana de esa fecha (lunes=0 ... domingo=6), igual que vdLunes().
function vdLunes(iso) { const d = vdDate(iso); return vdSuma(iso, -((d.getUTCDay() + 6) % 7)); }
function vdDM(iso) { return `${iso.slice(8, 10)}-${iso.slice(5, 7)}`; }
function vdDMA(iso) { return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`; }
function vdNombreDia(iso) { return VD_DIAS[vdDate(iso).getUTCDay()]; }

const INCLUDE_PEDIDO_COMPLETO = {
  cliente: true,
  lineas: { include: { articulo: true, partidas: { orderBy: { orden: 'asc' } } } },
};

async function pedidosConLineas(where) {
  return prisma.pedido.findMany({ where, include: INCLUDE_PEDIDO_COMPLETO, orderBy: { numero: 'asc' } });
}

// Texto de la columna PARTIDA - igual que textoPartidas(l) de pedidos.js: una
// sola partida -> solo el número; varias -> "num (kg) + num (kg)". Los kilos
// de cada fila ya están bien calculados en la base de datos (ver el
// comentario de datosLineaParaCrear en routes/pedidos.js), no hace falta
// reajustar nada aquí.
function textoPartidasLinea(l) {
  const partidas = l.partidas && l.partidas.length
    ? l.partidas
    : (l.partidaNumero != null ? [{ numeroPartida: l.partidaNumero, kilos: l.peso }] : []);
  if (!partidas.length) return '';
  if (partidas.length === 1) return String(partidas[0].numeroPartida);
  return partidas.map((p) => `${p.numeroPartida} (${Number(p.kilos).toFixed(2)}kg)`).join(' + ');
}

// Resumen por semana (lunes a domingo) de TODOS los pedidos grabados -
// equivalente a renderVentasDiarias() del HTML real.
async function calcularVentasPorSemana() {
  const pedidos = await pedidosConLineas({});
  const semanas = new Map();
  for (const p of pedidos) {
    const lineasValidas = p.lineas.filter((l) => l.articuloId);
    if (!lineasValidas.length) continue;
    const fechaIso = p.fecha.toISOString().slice(0, 10);
    const lunes = vdLunes(fechaIso);
    let s = semanas.get(lunes);
    if (!s) { s = { lunes, dias: new Set(), albaranes: 0, kg: 0, base: 0, total: 0 }; semanas.set(lunes, s); }
    const info = calcularIvaPedido(1, p.tipoIvaAplicado);
    const pct = info.ivaPct + info.rePct;
    let base = 0;
    for (const l of lineasValidas) {
      const peso = Number(l.peso) || 0;
      const precio = Number(l.precio) || 0;
      s.kg += peso;
      base += peso * precio;
    }
    s.dias.add(fechaIso);
    s.albaranes += 1;
    s.base += base;
    s.total += base * (1 + pct / 100);
  }
  return [...semanas.values()]
    .sort((a, b) => b.lunes.localeCompare(a.lunes))
    .map((s) => ({
      lunes: s.lunes,
      domingo: vdSuma(s.lunes, 6),
      dias: s.dias.size,
      albaranes: s.albaranes,
      kg: s.kg,
      base: s.base,
      total: s.total,
    }));
}

const FORMATO_EUR = '#,##0.00 "€"';
const ANCHOS_COLUMNAS = [9, 12, 9, 27, 9, 39, 9, 9, 9, 11, 12, 11, 11, 11, 9];
const CABECERA = ['pedido', 'FECHA', 'cod', 'CLIENTE', 'cod', 'DESCRIPCION', 'caixas', 'peso', 'prezo', 'total', 'BASE IMP', 'IVA', 'TOTAL', 'PARTIDA', 'PIEZAS'];

// Hoja de UN día - mismo formato de siempre: una fila por línea de cada
// pedido (agrupadas por número de pedido, código/nombre de cliente solo en
// la primera línea del grupo; BASE IMP/IVA/TOTAL solo en la última), con
// fórmulas de Excel de verdad (más un "result" calculado, para que también
// se vea bien en visores que no recalculen fórmulas al abrir el archivo).
function construirHojaDia(libro, fechaIso, pedidosDelDia) {
  const nombreDia = vdNombreDia(fechaIso);
  const nombreHoja = `${nombreDia} ${vdDM(fechaIso)}`.slice(0, 31);
  const hoja = libro.addWorksheet(nombreHoja);
  hoja.columns = ANCHOS_COLUMNAS.map((width) => ({ width }));

  hoja.mergeCells('A1:O1');
  const celdaTitulo = hoja.getCell('A1');
  celdaTitulo.value = `VENTAS - ${nombreDia.toUpperCase()} ${vdDMA(fechaIso)}`;
  celdaTitulo.font = { bold: true, size: 12 };
  celdaTitulo.alignment = { horizontal: 'center', vertical: 'middle' };
  hoja.getRow(1).height = 20;

  const filaCabecera = hoja.addRow(CABECERA);
  filaCabecera.font = { bold: true };
  filaCabecera.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6E6E6' } };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
  });

  let fila = 3;
  const inicio = fila;
  let totalKg = 0, totalVenta = 0, totalBase = 0, totalIva = 0, totalConIva = 0;

  const pedidosOrdenados = pedidosDelDia.slice().sort((a, b) => a.numero - b.numero);
  for (const pedido of pedidosOrdenados) {
    const lineasValidas = pedido.lineas.filter((l) => l.articuloId);
    if (!lineasValidas.length) continue;
    const info = calcularIvaPedido(1, pedido.tipoIvaAplicado);
    const pct = info.ivaPct + info.rePct;
    const filaInicioGrupo = fila;
    let baseGrupo = 0;

    lineasValidas.forEach((l, i) => {
      const peso = Number(l.peso) || 0;
      const precio = Number(l.precio) || 0;
      const tot = peso * precio;
      baseGrupo += tot;
      totalKg += peso;
      totalVenta += tot;
      const r = hoja.addRow([
        pedido.numero,
        pedido.fecha,
        i === 0 ? pedido.cliente.codigo : '',
        i === 0 ? pedido.clienteNombreSnapshot : '',
        l.articulo.codigo,
        l.descripcionEditada || l.articulo.descripcion,
        Number(l.cantidad) || 0,
        peso,
        precio,
        { formula: `I${fila}*H${fila}`, result: tot },
        '', '', '',
        textoPartidasLinea(l),
        l.piezas || 0,
      ]);
      r.getCell(2).numFmt = 'dd/mm/yyyy';
      r.getCell(8).numFmt = '0.00';
      r.getCell(9).numFmt = FORMATO_EUR;
      r.getCell(10).numFmt = FORMATO_EUR;
      fila++;
    });

    const filaFinGrupo = fila - 1;
    const filaGrupo = hoja.getRow(filaFinGrupo);
    const ivaGrupo = baseGrupo * pct / 100;
    filaGrupo.getCell(11).value = { formula: `SUM(J${filaInicioGrupo}:J${filaFinGrupo})`, result: baseGrupo };
    filaGrupo.getCell(12).value = { formula: `K${filaFinGrupo}*${pct / 100}`, result: ivaGrupo };
    filaGrupo.getCell(13).value = { formula: `K${filaFinGrupo}+L${filaFinGrupo}`, result: baseGrupo + ivaGrupo };
    [11, 12, 13].forEach((c) => { filaGrupo.getCell(c).numFmt = FORMATO_EUR; });
    totalBase += baseGrupo;
    totalIva += ivaGrupo;
    totalConIva += baseGrupo + ivaGrupo;
  }

  if (fila > inicio) {
    const u = fila - 1;
    const filaTotales = hoja.addRow([
      '', '', '', '', '', 'TOTALES', '',
      { formula: `SUM(H${inicio}:H${u})`, result: totalKg },
      '',
      { formula: `SUM(J${inicio}:J${u})`, result: totalVenta },
      { formula: `SUM(K${inicio}:K${u})`, result: totalBase },
      { formula: `SUM(L${inicio}:L${u})`, result: totalIva },
      { formula: `SUM(M${inicio}:M${u})`, result: totalConIva },
      '', '',
    ]);
    filaTotales.font = { bold: true };
    filaTotales.getCell(6).alignment = { horizontal: 'right' };
    filaTotales.getCell(8).numFmt = '0.00';
    [10, 11, 12, 13].forEach((c) => { filaTotales.getCell(c).numFmt = FORMATO_EUR; });
  }
  return hoja;
}

// Pedidos -> libro con una pestaña por día. Si se pide "completarSemana"
// (semana completa, botón de la pantalla Ventas Diarias) salen todos los
// días desde el primero con ventas hasta el sábado (y el domingo solo si
// tiene ventas); si no (listado filtrado), solo los días con ventas -
// equivalente a vdConstruirLibro(peds, lunes) del HTML real.
function construirLibroDesdePedidos(pedidos, { completarSemana, lunes } = {}) {
  const porDia = new Map();
  for (const p of pedidos) {
    if (!p.fecha) continue;
    const fechaIso = p.fecha.toISOString().slice(0, 10);
    if (!porDia.has(fechaIso)) porDia.set(fechaIso, []);
    porDia.get(fechaIso).push(p);
  }
  let dias = [...porDia.keys()].sort();
  if (!dias.length) return null;
  if (completarSemana && lunes) {
    const inicio = dias[0];
    const sabado = vdSuma(lunes, 5);
    const domingo = vdSuma(lunes, 6);
    const fin = porDia.has(domingo) ? domingo : sabado;
    const todos = [];
    let d = inicio;
    while (d <= fin) { todos.push(d); d = vdSuma(d, 1); }
    dias = todos;
  }
  const libro = new ExcelJS.Workbook();
  for (const f of dias) construirHojaDia(libro, f, porDia.get(f) || []);
  return libro;
}

// Genera el libro de una semana concreta (botón "📥 Descargar Excel" de la
// pantalla Ventas Diarias) a partir del lunes de esa semana - devuelve
// también el nombre de archivo sugerido, igual que descargarSemanaVentas().
async function generarLibroSemana(lunes) {
  const domingo = vdSuma(lunes, 6);
  const pedidos = await pedidosConLineas({ fecha: { gte: new Date(`${lunes}T00:00:00Z`), lte: new Date(`${domingo}T00:00:00Z`) } });
  const libro = construirLibroDesdePedidos(pedidos, { completarSemana: true, lunes });
  if (!libro) return null;
  const fechas = pedidos.map((p) => p.fecha.toISOString().slice(0, 10)).sort();
  const primero = fechas[0];
  const nombreArchivo = `Ventas ${vdDM(primero)} a ${vdDM(domingo)}-${domingo.slice(0, 4)}.xlsx`;
  return { libro, nombreArchivo };
}

module.exports = {
  VD_DIAS,
  vdLunes,
  vdSuma,
  vdDM,
  calcularVentasPorSemana,
  generarLibroSemana,
};
