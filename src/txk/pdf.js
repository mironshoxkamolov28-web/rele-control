// Qog'ozdagi rasmiy shakllar: "ПЛАН на <oy> <yil> г." va "КИП СМБ цехининг иш режаси".
import { jsPDF } from 'jspdf';
import { registerPdfFont } from '../relayHelpers.js';
import { PERIOD_GROUPS, PERIOD_LABELS } from './api.js';

const RU_MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const UZ_CYR_MONTHS = ['Январ', 'Феврал', 'Март', 'Апрел', 'Май', 'Июн', 'Июл', 'Август', 'Сентябр', 'Октябр', 'Ноябр', 'Декабр'];

const PAGE_W = 297;
const PAGE_H = 210;
const M = 10; // chekka

async function newDoc() {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  await registerPdfFont(doc);
  doc.setLineWidth(0.2);
  return doc;
}

function fit(doc, text, width) {
  let s = String(text ?? '');
  while (s.length > 1 && doc.getTextWidth(s) > width) s = s.slice(0, -1);
  return s;
}

/** Vertikal (90°) sarlavhali ustunlar bilan jadval sarlavhasi. */
function verticalHeader(doc, x, y, w, h, label) {
  doc.rect(x, y, w, h);
  doc.text(fit(doc, label, h - 2), x + w / 2 + 1.2, y + h - 1.5, { angle: 90 });
}

/**
 * ПЛАН: turlar davriylik guruhlari bo'yicha, har bir tur qatorida stansiyalar bo'yicha sonlar.
 * opts: { year, month, types: [{type, required, stations}], groupOf(type), stationName(id), approver: {title, name} }
 */
export async function printPlanPDF({ year, month, types, groupOf, stationName, approver, workshop }) {
  const doc = await newDoc();
  const stationIds = [...new Set(types.flatMap((x) => Object.keys(x.stations || {})))]
    .sort((a, b) => String(stationName(a)).localeCompare(String(stationName(b))));

  doc.setFontSize(10);
  doc.text(`УТВЕРЖДАЮ ${approver.title || ''}: ____________ ${approver.name || ''}`, PAGE_W - M, M + 4, { align: 'right' });
  doc.setFont('Roboto', 'bold'); doc.setFontSize(14);
  doc.text(`П Л А Н   на ${RU_MONTHS[month - 1]} ${year} г.${workshop ? `  (цех ${workshop})` : ''}`, PAGE_W / 2, M + 13, { align: 'center' });
  doc.setFont('Roboto', 'normal');

  const groupW = 16; const typeW = 38; const totalW = 12;
  const stW = Math.max(5, Math.min(14, (PAGE_W - 2 * M - groupW - typeW - totalW) / Math.max(1, stationIds.length)));
  const headH = 32; const rowH = 5.5;
  let y = M + 18;

  const header = () => {
    doc.setFont('Roboto', 'bold'); doc.setFontSize(8);
    doc.rect(M, y, groupW, headH); doc.text('Период', M + 1.5, y + headH - 2);
    doc.rect(M + groupW, y, typeW, headH); doc.text('Тип реле', M + groupW + 1.5, y + headH - 2);
    verticalHeader(doc, M + groupW + typeW, y, totalW, headH, 'Всего');
    doc.setFont('Roboto', 'normal'); doc.setFontSize(7);
    stationIds.forEach((sid, i) => verticalHeader(doc, M + groupW + typeW + totalW + i * stW, y, stW, headH, stationName(sid)));
    y += headH;
  };
  header();

  PERIOD_GROUPS.forEach((g) => {
    const rows = types.filter((x) => x.required > 0 && groupOf(x.type) === g).sort((a, b) => a.type.localeCompare(b.type));
    if (!rows.length) return;
    rows.forEach((x, idx) => {
      if (y + rowH > PAGE_H - M) { doc.addPage(); y = M; header(); }
      doc.setFontSize(8);
      doc.rect(M, y, groupW, rowH);
      if (idx === 0) { doc.setFont('Roboto', 'bold'); doc.text(PERIOD_LABELS[g], M + 1.5, y + 4); doc.setFont('Roboto', 'normal'); }
      doc.rect(M + groupW, y, typeW, rowH); doc.text(fit(doc, x.type, typeW - 2), M + groupW + 1.5, y + 4);
      doc.rect(M + groupW + typeW, y, totalW, rowH);
      doc.setFont('Roboto', 'bold'); doc.text(String(x.required), M + groupW + typeW + totalW / 2, y + 4, { align: 'center' }); doc.setFont('Roboto', 'normal');
      stationIds.forEach((sid, i) => {
        const cx = M + groupW + typeW + totalW + i * stW;
        doc.rect(cx, y, stW, rowH);
        const n = x.stations?.[sid];
        if (n) doc.text(String(n), cx + stW / 2, y + 4, { align: 'center' });
      });
      y += rowH;
    });
  });

  // Jami
  if (y + rowH > PAGE_H - M) { doc.addPage(); y = M; header(); }
  doc.setFont('Roboto', 'bold'); doc.setFontSize(8);
  doc.rect(M, y, groupW + typeW, rowH); doc.text('ИТОГО', M + 1.5, y + 4);
  doc.rect(M + groupW + typeW, y, totalW, rowH);
  doc.text(String(types.reduce((s, x) => s + x.required, 0)), M + groupW + typeW + totalW / 2, y + 4, { align: 'center' });
  stationIds.forEach((sid, i) => {
    const cx = M + groupW + typeW + totalW + i * stW;
    doc.rect(cx, y, stW, rowH);
    const n = types.reduce((s, x) => s + (x.required > 0 ? (x.stations?.[sid] || 0) : 0), 0);
    if (n) doc.text(String(n), cx + stW / 2, y + 4, { align: 'center' });
  });

  doc.save(`ПЛАН-${year}-${String(month).padStart(2, '0')}.pdf`);
}

/**
 * Иш режаси: qatorlarda ishchilar, ustunlarda rele turlari, kataklarda berilgan son.
 * opts: { year, month, typesOrdered: [type], workers: [{id, name}], quantityOf(workerId, type), approver, shns }
 */
export async function printWorkPlanPDF({ year, month, typesOrdered, workers, quantityOf, approver, shns, workshop = 'КИП СМБ' }) {
  const doc = await newDoc();
  doc.setFontSize(10);
  doc.text(`${approver.title || 'ШЧГ'}: ${approver.name || ''}`, PAGE_W - M, M + 4, { align: 'right' });
  doc.setFont('Roboto', 'bold'); doc.setFontSize(13);
  doc.text(`${workshop} цехининг ${year}-йил ${UZ_CYR_MONTHS[month - 1]} ойи учун иш режаси`, PAGE_W / 2, M + 13, { align: 'center' });
  doc.setFont('Roboto', 'normal');

  const numW = 8; const nameW = 44; const headH = 30; const rowH = 7;
  const colW = Math.max(4.5, Math.min(14, (PAGE_W - 2 * M - numW - nameW) / Math.max(1, typesOrdered.length)));
  let y = M + 18;

  const header = () => {
    doc.setFont('Roboto', 'bold'); doc.setFontSize(9);
    doc.rect(M, y, numW, headH); doc.text('№', M + numW / 2, y + headH / 2, { align: 'center' });
    doc.rect(M + numW, y, nameW, headH); doc.text('Ф.И.Ш', M + numW + nameW / 2, y + headH / 2, { align: 'center' });
    doc.setFont('Roboto', 'normal'); doc.setFontSize(7);
    typesOrdered.forEach((type, i) => verticalHeader(doc, M + numW + nameW + i * colW, y, colW, headH, type));
    y += headH;
  };
  header();

  workers.forEach((w, idx) => {
    if (y + rowH > PAGE_H - M - 10) { doc.addPage(); y = M; header(); }
    doc.setFontSize(9);
    doc.rect(M, y, numW, rowH); doc.text(`${idx + 1}.`, M + 1.5, y + 4.8);
    doc.rect(M + numW, y, nameW, rowH); doc.text(fit(doc, w.name, nameW - 2), M + numW + 1.5, y + 4.8);
    doc.setFontSize(8);
    typesOrdered.forEach((type, i) => {
      const cx = M + numW + nameW + i * colW;
      doc.rect(cx, y, colW, rowH);
      const n = quantityOf(w.id, type);
      if (n) doc.text(String(n), cx + colW / 2, y + 4.8, { align: 'center' });
    });
    y += rowH;
  });

  y += 8;
  doc.setFontSize(10);
  doc.text(`ШНС: ____________ ${shns || ''}`, M + numW, Math.min(y, PAGE_H - M));
  doc.save(`Иш-режаси-${year}-${String(month).padStart(2, '0')}.pdf`);
}
