// "VENTAS DIARIAS — EXCEL POR SEMANAS" (ver Fase 2 punto 4, 04/12/2026) —
// informe de solo lectura: las semanas salen solas de los pedidos ya
// grabados, el cálculo (días/albaranes/kg/base/total) lo hace el servidor
// (backend/src/ventasDiarias.js, calcularVentasPorSemana), aquí solo se
// pinta la respuesta y se dispara la descarga del Excel de cada semana.

function vdDM(iso) { return `${iso.slice(8, 10)}-${iso.slice(5, 7)}`; }

async function iniciar() {
  pintarBotonPuesto('btn-puesto');
  await cargar();
}

async function cargar() {
  try {
    const resp = await apiGet('/listados/ventas-diarias');
    render(resp.semanas);
  } catch (err) {
    mostrarAviso('vd-aviso', '⚠️ ' + err.message, 'error');
  }
}

function render(semanas) {
  const tbody = document.getElementById('vd-body');
  if (!semanas.length) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:20px;color:#888;">Todavía no hay albaranes.</td></tr>';
    return;
  }
  tbody.innerHTML = semanas.map((w) => `
    <tr>
      <td><strong>Semana ${vdDM(w.lunes)} a ${vdDM(w.domingo)}-${w.domingo.slice(0, 4)}</strong></td>
      <td style="text-align:center;">${w.dias}</td>
      <td style="text-align:center;">${w.albaranes}</td>
      <td class="num">${fmt(w.kg)} kg</td>
      <td class="num">${fmt(w.base)} €</td>
      <td class="num"><strong>${fmt(w.total)} €</strong></td>
      <td><button class="btn btn-exito btn-mini" onclick="descargarSemana('${w.lunes}')">📥 Descargar Excel</button></td>
    </tr>`).join('');
}

function descargarSemana(lunes) {
  window.location.href = `/listados/ventas-diarias/excel?lunes=${encodeURIComponent(lunes)}`;
}

iniciar();
