import { useState, useMemo } from 'react';
import { Modal } from '../components';

export const STATUS_STYLE = {
  unassigned:     'bg-white/5 text-white/50 border-white/10',
  new:            'bg-sky-500/10 text-sky-400 border-sky-500/30',
  in_progress:    'bg-amber-500/10 text-amber-400 border-amber-500/30',
  pending_review: 'bg-violet-500/10 text-violet-400 border-violet-500/30',
  returned:       'bg-orange-500/10 text-orange-400 border-orange-500/30',
  accepted:       'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
  failed:         'bg-rose-500/10 text-rose-300 border-rose-500/30',
  removed:        'bg-white/5 text-white/30 border-white/10 line-through',
  overdue:        'bg-red-500/15 text-red-400 border-red-500/40',
};

export function StatusBadge({ t, status }) {
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${STATUS_STYLE[status] || STATUS_STYLE.unassigned}`}>
      {t(`txk.status.${status}`)}
    </span>
  );
}

export const inputCls = 'w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white outline-none transition focus:border-indigo-500/60 focus:bg-white/10';
export const btnPrimary = 'login-cta brand-grad rounded-xl px-4 py-2.5 text-sm font-bold text-white transition hover:shadow-lg hover:shadow-indigo-500/30 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed';
export const btnGhost = 'rounded-xl bg-white/10 px-4 py-2.5 text-sm font-medium text-white/70 transition hover:bg-white/20 disabled:opacity-50';

/** Matn so'raydigan oyna (window.prompt Electron'da ishlamaydi). */
export function TextPromptModal({ t, open, title, label, placeholder, required = true, confirmLabel, danger, onConfirm, onClose }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  const submit = async (e) => {
    e.preventDefault();
    if (required && !value.trim()) return;
    setBusy(true);
    try { await onConfirm(value.trim()); setValue(''); } finally { setBusy(false); }
  };
  return (
    <Modal isOpen={open} onClose={() => { setValue(''); onClose(); }} maxWidth="max-w-md">
      <form onSubmit={submit} className="glass rounded-2xl p-6 space-y-4">
        <h3 className="text-lg font-bold text-white">{title}</h3>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{label}{required ? ' *' : ''}</label>
          <textarea autoFocus rows={3} value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} className={inputCls} />
          {required && !value.trim() && <p className="text-[11px] text-white/30">{t('txk.reasonRequired')}</p>}
        </div>
        <div className="flex justify-end gap-3">
          <button type="button" className={btnGhost} onClick={() => { setValue(''); onClose(); }}>{t('common.cancel')}</button>
          <button type="submit" disabled={busy || (required && !value.trim())}
            className={danger ? 'rounded-xl bg-red-500 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-red-400 disabled:opacity-50' : btnPrimary}>
            {confirmLabel || t('common.save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Bajarilish statistikasi (summarizePlan natijasi asosida):
 * umumiy foiz, ishchilar, rele turlari va ob'ektlar kesimida.
 */
export function TxkStats({ t, summary, getStationName, getWorkerName }) {
  const stationRows = useMemo(() => {
    const acc = {};
    summary.types.forEach((x) => Object.entries(x.stations || {}).forEach(([sid, n]) => { acc[sid] = (acc[sid] || 0) + n; }));
    return Object.entries(acc).map(([id, n]) => ({ id, name: getStationName(id) || id, cells: [n] })).sort((a, b) => b.cells[0] - a.cells[0]);
  }, [summary, getStationName]);

  const cards = [
    ['txk.stats.required', summary.required, 'text-white'],
    ['txk.col.toRepair', summary.assignedRepair, 'text-sky-400'],
    ['txk.col.toPlombir', summary.assignedPlombir, 'text-sky-400'],
    ['txk.stats.done', summary.done, 'text-emerald-400'],
    ['txk.w.atPlombir', summary.pending, 'text-violet-400'],
    ['txk.result.faulty', summary.faulty, 'text-rose-300'],
    ['txk.carried', summary.overdue, 'text-red-400'],
  ];
  return (
    <div className="space-y-4">
      <div className="glass rounded-2xl p-5">
        <div className="flex items-end justify-between gap-4 mb-3">
          <div>
            <p className="text-xs text-white/40">{t('txk.stats.percent')}</p>
            <p className="text-4xl font-black text-white">{summary.percent}%</p>
          </div>
          <p className="text-sm text-white/40">{summary.done} / {summary.required}</p>
        </div>
        <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
          <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all" style={{ width: `${summary.percent}%` }} />
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {cards.map(([k, v, cls]) => (
            <div key={k} className="rounded-xl bg-white/5 px-3 py-2">
              <p className={`text-xl font-black ${v ? cls : 'text-white/30'}`}>{v}</p>
              <p className="text-[10px] text-white/40 leading-tight">{t(k)}</p>
            </div>
          ))}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <BreakdownTable title={t('txk.stats.byWorker')}
          headers={[t('txk.stats.assigned'), t('txk.stats.done'), t('txk.w.atPlombir'), t('txk.w.receivedShort'), t('txk.stats.overdue')]}
          rows={summary.workers.map((w) => ({ id: w.id, name: getWorkerName(w.id), cells: [w.assigned, w.done, w.pending, w.received, w.overdue], warn: 4 }))
            .sort((a, b) => b.cells[0] - a.cells[0])} />
        <BreakdownTable title={t('txk.stats.byType')}
          headers={[t('txk.stats.required'), t('txk.col.toRepair'), t('txk.col.toPlombir'), t('txk.stats.done')]}
          rows={summary.types.map((x) => ({ id: x.type, name: x.type, cells: [x.required, x.assignedRepair, x.assignedPlombir, x.done], mono: true }))} />
      </div>
      <BreakdownTable title={t('txk.stats.byStation')} headers={[t('txk.stats.required')]} rows={stationRows} />
    </div>
  );
}

function BreakdownTable({ title, headers, rows }) {
  return (
    <div className="glass rounded-2xl p-5">
      <h3 className="text-sm font-bold text-white/80 mb-3">{title}</h3>
      {rows.length === 0 ? <p className="text-sm text-white/30">—</p> : (
        <div className="overflow-x-auto max-h-80">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-white/40">
                <th className="py-1.5 pr-2 font-medium" />
                {headers.map((h) => <th key={h} className="py-1.5 px-2 font-medium text-right whitespace-nowrap">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-white/5">
                  <td className={`py-1.5 pr-2 text-white/80 truncate max-w-[14rem] ${r.mono ? 'font-mono text-xs' : ''}`}>{r.name}</td>
                  {r.cells.map((v, i) => (
                    <td key={i} className={`py-1.5 px-2 text-right ${i === r.warn && v ? 'text-red-400 font-bold' : i === 0 ? 'text-white/80' : 'text-white/60'}`}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Har bir ishchiga qaysi turdan nechta rele berilgani (kartalar). */
export function WorkerBreakdown({ t, summary, getWorkerName, getRole, onPrint }) {
  const workers = [...summary.workers].sort((a, b) => String(getWorkerName(a.id)).localeCompare(String(getWorkerName(b.id))));
  if (!workers.length) return <div className="glass rounded-2xl p-10 text-center text-white/40">{t('txk.noAssignments')}</div>;
  return (
    <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
      {workers.map((w) => {
        const rows = Object.entries(w.byType).filter(([, bt]) => bt.quantity || bt.done || bt.pending)
          .sort((a, b) => b[1].quantity - a[1].quantity || a[0].localeCompare(b[0]));
        const pct = w.assigned ? Math.min(100, Math.round((w.done / w.assigned) * 100)) : 0;
        return (
          <div key={w.id} className="glass min-w-0 rounded-2xl p-3 sm:p-5 space-y-2.5 sm:space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm sm:text-base font-bold text-white break-words">👤 {getWorkerName(w.id)}
                  {getRole && <span className="ml-2 inline-block whitespace-nowrap rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-400">{t(`txk.role.${getRole(w.id) || 'pravaplombir'}`)}</span>}
                </p>
                <p className="text-[11px] sm:text-xs text-white/40 leading-relaxed">
                  {t('txk.w.typesCount', rows.length)} · {t('txk.stats.assigned').toLowerCase()}: <b className="text-white">{w.assigned}</b> · {t('txk.stats.done').toLowerCase()}: <b className="text-emerald-400">{w.done}</b>
                  {w.pending > 0 && <> · <span className="text-violet-400">{t('txk.w.atPlombir').toLowerCase()}: {w.pending}</span></>}
                  {w.received > 0 && <> · <span className="text-sky-400">{t('txk.w.receivedShort').toLowerCase()}: {w.received}</span></>}
                </p>
              </div>
              {onPrint && (
                <button onClick={() => onPrint(w)} className="flex-shrink-0 rounded-lg bg-red-500/10 border border-red-500/20 px-2.5 py-1 text-xs font-semibold text-red-400 hover:bg-red-500/20">PDF</button>
              )}
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
              <div className="h-full rounded-full bg-emerald-400" style={{ width: `${pct}%` }} />
            </div>
            <div className="overflow-x-auto max-h-80">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="text-left text-[10px] sm:text-[11px] uppercase tracking-wider text-white/40">
                    <th className="py-1.5 pr-2 font-medium">{t('txk.col.type')}</th>
                    <th className="py-1.5 px-1.5 sm:px-2 font-medium text-right">{t('txk.col.quantity')}</th>
                    <th className="py-1.5 px-2 font-medium text-right">{t('txk.stats.done')}</th>
                    <th className="py-1.5 pl-2 font-medium text-right">{t('txk.col.due')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([type, bt]) => (
                    <tr key={type} className="border-t border-white/5">
                      <td className="py-1.5 pr-2 font-mono text-[11px] sm:text-xs font-semibold text-white/85 break-all">{type}</td>
                      <td className="py-1.5 px-2 text-right font-bold text-white">{bt.quantity}</td>
                      <td className="py-1.5 px-2 text-right text-emerald-400">
                        {bt.done}{bt.pending ? <span className="text-violet-400 text-xs"> +{bt.pending}</span> : null}
                      </td>
                      <td className="py-1.5 pl-2 text-right text-[11px] sm:text-xs text-white/50 whitespace-nowrap">{bt.quota?.due_date ? <><span className="sm:hidden">{bt.quota.due_date.slice(8, 10)}.{bt.quota.due_date.slice(5, 7)}</span><span className="hidden sm:inline">{bt.quota.due_date}</span></> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}
