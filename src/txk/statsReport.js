// ── Statistika hisobotlari: kunlik/oylik PDF va Excel ───────────────────────────
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import { registerPdfFont } from '../relayHelpers.js';
import { SEXES } from './stats.js';

const PW = 210; const PH = 297; const M = 12;

async function newDoc() {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  await registerPdfFont(doc);
  doc.setLineWidth(0.2);
  return doc;
}

const fit = (doc, text, w) => { let s = String(text ?? ''); while (s.length > 1 && doc.getTextWidth(s) > w) s = s.slice(0, -1); return s; };

/** Oddiy jadval: cols = [{ label, w, align }], rows = [[...]]. Sahifa tugasa — yangi sahifa. */
function table(doc, y, cols, rows, { head = true, size = 9 } = {}) {
  const rowH = size * 0.55;
  const drawHead = () => {
    let x = M;
    doc.setFont('Roboto', 'bold'); doc.setFontSize(size); doc.setFillColor(238, 240, 246);
    doc.rect(M, y, cols.reduce((s, c) => s + c.w, 0), rowH, 'F');
    cols.forEach((c) => { doc.text(fit(doc, c.label, c.w - 2), c.align === 'right' ? x + c.w - 1 : x + 1, y + rowH - 1.5, { align: c.align === 'right' ? 'right' : 'left' }); x += c.w; });
    y += rowH; doc.setFont('Roboto', 'normal');
  };
  if (head) drawHead();
  doc.setFontSize(size);
  for (const r of rows) {
    if (y + rowH > PH - M) { doc.addPage(); y = M; if (head) drawHead(); }
    let x = M;
    cols.forEach((c, i) => { doc.text(fit(doc, r[i], c.w - 2), c.align === 'right' ? x + c.w - 1 : x + 1, y + rowH - 1.5, { align: c.align === 'right' ? 'right' : 'left' }); x += c.w; });
    doc.setDrawColor(225); doc.line(M, y + rowH, M + cols.reduce((s, c) => s + c.w, 0), y + rowH);
    y += rowH;
  }
  return y + 3;
}

function title(doc, y, text, size = 12) {
  if (y > PH - M - 20) { doc.addPage(); y = M; }
  doc.setFont('Roboto', 'bold'); doc.setFontSize(size); doc.text(text, M, y + 4); doc.setFont('Roboto', 'normal');
  return y + 8;
}

function header(doc, t, main, sub) {
  doc.setFont('Roboto', 'bold'); doc.setFontSize(15); doc.text(main, PW / 2, M + 4, { align: 'center' });
  doc.setFont('Roboto', 'normal'); doc.setFontSize(10); doc.text(sub, PW / 2, M + 10, { align: 'center' });
  doc.setFontSize(8); doc.setTextColor(120); doc.text(`${t('st.report.made')}: ${new Date().toLocaleString('ru-RU')}`, PW - M, M + 15, { align: 'right' }); doc.setTextColor(0);
  return M + 20;
}

const role = (t, r) => t(`txk.role.${r || 'pravaplombir'}`);

function summaryBlock(doc, y, ctx) {
  const { t, s, bySex } = ctx;
  y = title(doc, y, t('st.pdf.summary'));
  const rows = [[t('st.allSexes'), s.required, s.done, `${s.percent}%`, s.waiting.length, s.overdueTotal]];
  if (ctx.sexLabel === t('st.allSexes')) SEXES.forEach((x) => { const b = bySex[x]; if (b) rows.push([t(`sex.${x}`), b.required, b.done, `${b.percent}%`, b.waiting.length, b.overdueTotal]); });
  return table(doc, y, [
    { label: '', w: 50 }, { label: t('st.kpi.required'), w: 26, align: 'right' }, { label: t('st.kpi.done'), w: 26, align: 'right' },
    { label: '%', w: 20, align: 'right' }, { label: t('st.kpi.waiting'), w: 32, align: 'right' }, { label: t('st.kpi.overdue'), w: 32, align: 'right' },
  ], rows);
}

function waitingBlock(doc, y, { t, s }) {
  y = title(doc, y, `${t('st.wait.title')} (${s.waiting.length})`);
  if (!s.waiting.length) { doc.setFontSize(9); doc.text(t('st.wait.none'), M, y + 3); return y + 8; }
  return table(doc, y, [
    { label: t('txk.col.type'), w: 34 }, { label: '№', w: 30 }, { label: t('st.wait.from'), w: 46 }, { label: t('st.wait.to'), w: 46 }, { label: t('st.wait.days'), w: 30, align: 'right' },
  ], s.waiting.map((w) => [w.relay_type, w.relay_num || '—', w.repairer, w.plombir, w.days]));
}

function rankBlock(doc, y, { t, s }) {
  y = title(doc, y, t('st.rank.title'));
  return table(doc, y, [
    { label: '#', w: 8 }, { label: t('txk.col.worker'), w: 58 }, { label: t('st.rank.role'), w: 40 },
    { label: t('txk.stats.given'), w: 26, align: 'right' }, { label: t('txk.stats.done'), w: 26, align: 'right' }, { label: '%', w: 28, align: 'right' },
  ], s.workers.map((w, i) => [i + 1, `${w.name}${w.onLeave ? ` (${t('txk.onLeave')})` : ''}`, role(t, w.role), w.assigned || '—', w.done || '—', w.percent == null ? '—' : `${w.percent}%`]));
}

export async function exportDailyPDF(ctx) {
  const { t, s, act, dayISO, sexLabel } = ctx;
  const doc = await newDoc();
  let y = header(doc, t, t('st.pdf.dayTitle'), `${dayISO} · ${sexLabel}`);
  doc.setFontSize(11);
  doc.text(`${t('st.day.closed')}: ${act?.closed ?? 0}    ${t('st.day.repaired')}: ${act?.repaired ?? 0}    ${t('st.kpi.done')} (${ctx.monthName}): ${s.done} / ${s.required} (${s.percent}%)`, M, y + 3);
  y += 9;
  y = title(doc, y, t('st.pdf.byWorker'));
  y = act?.rows.length
    ? table(doc, y, [{ label: t('txk.col.worker'), w: 70 }, { label: t('st.rank.role'), w: 46 }, { label: t('st.day.repairedS'), w: 35, align: 'right' }, { label: t('st.day.closedS'), w: 35, align: 'right' }],
      act.rows.map((r) => [r.name, role(t, r.role), r.repaired || '', r.closed || '']))
    : (doc.setFontSize(9), doc.text(t('st.day.none'), M, y + 3), y + 8);
  if (act?.types.length) {
    y = title(doc, y, t('st.pdf.byType'));
    y = table(doc, y, [{ label: t('txk.col.type'), w: 70 }, { label: t('st.day.closedS'), w: 35, align: 'right' }], act.types);
  }
  if (act?.idle.length) {
    y = title(doc, y, t('st.day.idle', act.idle.length));
    doc.setFontSize(9); doc.splitTextToSize(act.idle.map((w) => w.name).join(', '), PW - 2 * M).forEach((line) => { doc.text(line, M, y + 3); y += 5; });
    y += 3;
  }
  y = waitingBlock(doc, y, ctx);
  doc.save(`hisobot-kunlik-${dayISO}.pdf`);
}

export async function exportMonthPDF(ctx) {
  const { t, s, sexLabel, monthName } = ctx;
  const doc = await newDoc();
  let y = header(doc, t, t('st.pdf.monthTitle'), `${monthName} · ${sexLabel}`);
  y = summaryBlock(doc, y, ctx);
  doc.setFontSize(9);
  doc.text(`${t('st.chart.should', s.shouldPercent)}. ${t('st.chart.actual', s.percent)}. ${t('st.chart.forecast')} ${s.forecastPercent}%.`, M, y + 1); y += 7;
  y = rankBlock(doc, y, ctx);
  y = title(doc, y, t('st.pdf.daily'));
  const days = []; for (let d = 1; d <= s.nDays; d++) if (s.closedByDay[d] || s.repairedByDay[d]) days.push([`${String(d).padStart(2, '0')}.${String(s.month).padStart(2, '0')}`, s.repairedByDay[d] || '', s.closedByDay[d] || '']);
  y = days.length ? table(doc, y, [{ label: t('st.pdf.date'), w: 40 }, { label: t('st.day.repairedS'), w: 35, align: 'right' }, { label: t('st.day.closedS'), w: 35, align: 'right' }], days) : y;
  y = waitingBlock(doc, y, ctx);
  y = title(doc, y, t('st.next.title'));
  y = table(doc, y, [{ label: t('st.pdf.month'), w: 50 }, ...SEXES.map((x) => ({ label: t(`sex.${x}`), w: 35, align: 'right' })), { label: t('txk.stats.total'), w: 35, align: 'right' }],
    s.forecastMonths.map((m) => [m.month, ...SEXES.map((x) => m.bySex[x]), m.total]));
  y = title(doc, y, `${t('st.over.title')} (${s.overdueTotal})`);
  if (s.overdue.length) table(doc, y, [{ label: t('common.station'), w: 80 }, { label: t('txk.stats.total'), w: 30, align: 'right' }, { label: t('st.over.oldest'), w: 40, align: 'right' }],
    s.overdue.map((o) => [o.station, o.count, o.oldest]));
  doc.save(`hisobot-oylik-${s.year}-${String(s.month).padStart(2, '0')}.pdf`);
}

export function exportExcel(ctx) {
  const { t, s, bySex, monthName, sexLabel } = ctx;
  const wb = XLSX.utils.book_new();
  const add = (name, rows) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ '': '—' }]), name.slice(0, 31));
  add(t('st.xlsx.summary'), [
    { [t('st.pdf.month')]: monthName, [t('sex.label')]: sexLabel, [t('st.kpi.required')]: s.required, [t('st.kpi.done')]: s.done, '%': s.percent, [t('st.kpi.waiting')]: s.waiting.length, [t('st.kpi.overdue')]: s.overdueTotal },
    ...SEXES.map((x) => bySex[x]).filter(Boolean).map((b, i) => ({ [t('st.pdf.month')]: monthName, [t('sex.label')]: t(`sex.${SEXES[i]}`), [t('st.kpi.required')]: b.required, [t('st.kpi.done')]: b.done, '%': b.percent, [t('st.kpi.waiting')]: b.waiting.length, [t('st.kpi.overdue')]: b.overdueTotal })),
  ]);
  add(t('st.xlsx.workers'), s.workers.map((w, i) => ({ '#': i + 1, [t('txk.col.worker')]: w.name, [t('st.rank.role')]: role(t, w.role), [t('sex.label')]: t(`sex.${w.sex}`), [t('txk.onLeave')]: w.onLeave ? '✓' : '', [t('txk.stats.given')]: w.assigned, [t('txk.stats.done')]: w.done, '%': w.percent ?? '' })));
  const daily = []; for (let d = 1; d <= s.nDays; d++) daily.push({ [t('st.pdf.date')]: `${s.year}-${String(s.month).padStart(2, '0')}-${String(d).padStart(2, '0')}`, [t('st.day.repairedS')]: s.repairedByDay[d], [t('st.day.closedS')]: s.closedByDay[d], [t('st.xlsx.cumulative')]: s.series[d - 1].actual ?? '', [t('st.xlsx.ideal')]: Math.round(s.series[d - 1].ideal) });
  add(t('st.xlsx.daily'), daily);
  add(t('st.xlsx.waiting'), s.waiting.map((w) => ({ [t('txk.col.type')]: w.relay_type, '№': w.relay_num, [t('st.wait.from')]: w.repairer, [t('st.wait.to')]: w.plombir, [t('st.wait.days')]: w.days })));
  add(t('st.xlsx.next'), s.forecastMonths.flatMap((m) => m.types.map(([type, n]) => ({ [t('st.pdf.month')]: m.month, [t('txk.col.type')]: type, [t('txk.stats.total')]: n }))));
  add(t('st.xlsx.overdue'), s.overdue.map((o) => ({ [t('common.station')]: o.station, [t('txk.stats.total')]: o.count, [t('st.over.oldest')]: o.oldest, ...Object.fromEntries(SEXES.map((x) => [t(`sex.${x}`), o.bySex[x] || 0])) })));
  XLSX.writeFile(wb, `statistika-${s.year}-${String(s.month).padStart(2, '0')}.xlsx`);
}
