import { useState, useMemo, useEffect } from 'react';
import { isPlombir, PERIOD_LABELS } from './api.js';
import { inputCls, btnPrimary, btnGhost } from './components.jsx';

const ROLE_ORDER = ['elektromontyor', 'elektromexanik', 'pravaplombir', ''];

/**
 * Qog'ozdagi "иш режаси" jadvali: qatorlarda ishchilar, ustunlarda rele turlari.
 * Kataklarga son to'g'ridan-to'g'ri yoziladi; pastda har bir tur bo'yicha nazorat:
 * rejada / ta'mirga berilgan / pravaplombirga berilgan.
 */
export default function WorkPlanMatrix({ t, types, groupOf, mexaniklar, quotas, summary, editable, defaultDue, busy, onSave }) {
  const key = (w, type) => `${w}|${type}`;
  const initial = useMemo(() => Object.fromEntries(quotas.map((q) => [key(q.mexanik_id, q.relay_type), String(q.quantity)])), [quotas]);
  const [values, setValues] = useState(initial);
  const [due, setDue] = useState(defaultDue);
  const [hoverCol, setHoverCol] = useState(null); // sichqoncha turgan ustun (tur) — yoritiladi
  const [showAll, setShowAll] = useState(false);
  useEffect(() => { setValues(initial); }, [initial]);
  useEffect(() => { setDue(defaultDue); }, [defaultDue]);

  const workers = useMemo(() => ROLE_ORDER.flatMap((role) => mexaniklar.filter((m) => (m.lavozim || '') === role)), [mexaniklar]);
  const visibleWorkers = showAll ? workers : workers.filter((m) => m.lavozim || quotas.some((q) => q.mexanik_id === m.id));
  const num = (v) => parseInt(v, 10) || 0;

  const totals = useMemo(() => {
    const out = {};
    types.forEach((x) => { out[x.type] = { repair: 0, plombir: 0 }; });
    Object.entries(values).forEach(([k, v]) => {
      const [w, type] = k.split('|');
      if (!out[type]) return;
      const m = mexaniklar.find((mm) => mm.id === w);
      out[type][isPlombir(m?.lavozim) ? 'plombir' : 'repair'] += num(v);
    });
    return out;
  }, [values, types, mexaniklar]);

  const changes = useMemo(() => {
    const list = [];
    const keys = new Set([...Object.keys(values), ...Object.keys(initial)]);
    keys.forEach((k) => {
      if (num(values[k]) !== num(initial[k])) {
        const [w, type] = k.split('|');
        list.push({ worker: w, type, quantity: num(values[k]) });
      }
    });
    return list;
  }, [values, initial]);

  const doneOf = (w, type) => summary.workers.find((x) => x.id === w)?.byType[type]?.done || 0;
  const workerTotal = (w) => types.reduce((s, x) => s + num(values[key(w, x.type)]), 0);
  const workerDone = (w) => types.reduce((s, x) => s + doneOf(w, x.type), 0);
  const sumTypes = (f) => types.reduce((s, x) => s + (f(x) || 0), 0);
  const totalCell = 'sticky right-0 z-10 bg-slate-900 border-l-2 border-l-indigo-500/40 border-y border-white/5 px-2 text-center min-w-[3rem]';
  const cls = (have, need) => (have === need ? 'text-emerald-400' : have < need ? 'text-amber-400' : 'text-orange-400');

  let prevGroup = null;
  let prevRole = null;

  return (
    <div className="space-y-3">
      <div className="glass rounded-2xl p-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-white/50 max-w-2xl">{t('txk.matrix.hint')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-white/50">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> {t('txk.matrix.showAll')}
          </label>
          {editable && (
            <>
              <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={`${inputCls} w-40 py-2`} title={t('txk.dueDate')} />
              <button className={`${btnGhost} text-red-400`} disabled={busy || !Object.values(values).some((v) => num(v) > 0)}
                title={t('txk.matrix.clearAllHint')}
                onClick={() => setValues(Object.fromEntries(Object.keys(values).map((k) => [k, ''])))}>{t('txk.matrix.clearAll')}</button>
              <button className={btnGhost} disabled={!changes.length || busy} onClick={() => setValues(initial)}>{t('common.cancel')}</button>
              <button className={btnPrimary} disabled={!changes.length || busy} onClick={() => onSave(changes, due)}>
                {busy ? t('common.loading') : `${t('common.save')}${changes.length ? ` (${changes.length})` : ''}`}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="glass rounded-2xl overflow-auto max-h-[75dvh] sm:max-h-[70vh]">
        <table className="text-xs border-collapse" onMouseLeave={() => setHoverCol(null)}>
          <thead className="sticky top-0 z-20 bg-slate-900">
            <tr>
              <th className="sticky left-0 z-30 bg-slate-900 min-w-[6.5rem] sm:min-w-[11rem] border-b border-r border-white/10 px-2 py-1 text-left text-white/50 font-medium">{t('txk.col.worker')}</th>
              {types.map((x) => {
                const g = groupOf(x.type);
                const first = g !== prevGroup; prevGroup = g;
                return (
                  <th key={x.type} className={`border-b border-white/10 px-0.5 pb-1 align-bottom ${first ? 'border-l-2 border-l-indigo-500/40' : 'border-l border-l-white/5'} ${hoverCol === x.type ? 'bg-indigo-500/15' : ''}`}>
                    {first && <div className="text-[9px] font-bold text-indigo-400 mb-1 text-left pl-0.5">{PERIOD_LABELS[g]}</div>}
                    <div className="mx-auto h-20 sm:h-24 font-mono text-[10px] sm:text-[11px] font-semibold text-white/80 whitespace-nowrap" style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}>{x.type}</div>
                  </th>
                );
              })}
              <th className="sticky right-0 z-30 bg-slate-900 border-b border-l-2 border-l-indigo-500/40 border-white/10 px-2 pb-1 align-bottom text-[11px] font-bold text-indigo-400">{t('txk.matrix.total')}</th>
            </tr>
          </thead>
          <tbody>
            {visibleWorkers.map((m) => {
              const role = m.lavozim || '';
              const roleHeader = role !== prevRole; prevRole = role;
              return [
                roleHeader && (
                  <tr key={`h-${role}`}>
                    <td className="sticky left-0 z-10 bg-slate-900 px-2 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-indigo-400" colSpan={1}>
                      {role ? t(`txk.role.${role}`) : t('txk.role.unset')}
                    </td>
                    <td colSpan={types.length} />
                    <td className="sticky right-0 z-10 bg-slate-900 border-l-2 border-l-indigo-500/40" />
                  </tr>
                ),
                <tr key={m.id} className="group hover:bg-indigo-500/[0.07]">
                  <td className="sticky left-0 z-10 bg-slate-900 border-r border-white/10 px-1.5 sm:px-2 py-1 text-[11px] sm:text-xs text-white/80 font-semibold whitespace-nowrap group-hover:text-indigo-400"><span className="sm:hidden">{shortName(m.name)}</span><span className="hidden sm:inline">{m.name}</span>{m.on_leave && <span className="ml-1.5 text-[10px] text-sky-300" title={t('txk.onLeave')}>🌴</span>}</td>
                  {types.map((x) => {
                    const k = key(m.id, x.type);
                    const v = values[k] ?? '';
                    const done = doneOf(m.id, x.type);
                    const changed = num(v) !== num(initial[k]);
                    return (
                      <td key={x.type} onMouseEnter={() => setHoverCol(x.type)} className={`border border-white/5 p-0 text-center ${hoverCol === x.type ? 'bg-indigo-500/[0.07] group-hover:bg-indigo-500/25' : ''}`}>
                        {editable ? (
                          <input inputMode="numeric" value={v === '0' ? '' : v}
                            onChange={(e) => setValues((cur) => ({ ...cur, [k]: e.target.value.replace(/[^0-9]/g, '') }))}
                            className={`w-7 sm:w-9 bg-transparent py-1 sm:py-1.5 text-center text-xs sm:text-sm font-bold outline-none focus:bg-indigo-500/15 ${changed ? 'text-amber-500' : 'text-white'}`} />
                        ) : (
                          <span className="block w-7 sm:w-9 py-1 sm:py-1.5 text-xs sm:text-sm font-bold text-white">{num(v) || ''}</span>
                        )}
                        {done > 0 && <span className="block -mt-1 pb-0.5 text-[9px] text-emerald-400">✓{done}</span>}
                      </td>
                    );
                  })}
                  {(() => {
                    const tot = workerTotal(m.id);
                    const dn = workerDone(m.id);
                    return (
                      <td className={`${totalCell} py-1 group-hover:bg-indigo-500/25`}>
                        <span className="block text-xs sm:text-sm font-bold text-white">{tot || ''}</span>
                        {dn > 0 && <span className="block -mt-0.5 text-[9px] text-emerald-400">✓{dn}</span>}
                      </td>
                    );
                  })()}
                </tr>,
              ];
            })}
          </tbody>
          <tfoot className="sticky bottom-0 z-20 bg-slate-900 shadow-[0_-2px_6px_rgba(0,0,0,0.08)]">
            {(() => {
              const req = sumTypes((x) => x.required);
              const rep = sumTypes((x) => totals[x.type]?.repair);
              const plo = sumTypes((x) => totals[x.type]?.plombir);
              const dn = sumTypes((x) => x.done);
              return [
                ['txk.stats.required', (x) => <span className="text-white">{x.required}</span>, <span className="text-white">{req}</span>],
                ['txk.matrix.repairTotal', (x) => <span className={totals[x.type]?.repair ? cls(totals[x.type].repair, x.required) : 'text-white/25'}>{totals[x.type]?.repair || '–'}</span>,
                  <span className={rep ? cls(rep, req) : 'text-white/25'}>{rep || '–'}</span>],
                ['txk.matrix.plombirTotal', (x) => <span className={cls(totals[x.type]?.plombir || 0, x.required)}>{totals[x.type]?.plombir || 0}</span>,
                  <span className={cls(plo, req)}>{plo}</span>],
                ['txk.matrix.closedTotal', (x) => <span className="text-emerald-400">{x.done || ''}</span>, <span className="text-emerald-400">{dn || ''}</span>],
              ];
            })().map(([label, render, total], i) => (
              <tr key={label} className={i === 0 ? 'border-t-2 border-white/20' : ''}>
                <td className="sticky left-0 z-30 bg-slate-900 border-r border-white/10 px-1.5 sm:px-2 py-1 text-[10px] sm:text-[11px] leading-tight font-semibold text-white/60 whitespace-normal sm:whitespace-nowrap">{t(label)}</td>
                {types.map((x) => <td key={x.type} className={`border border-white/5 py-1 text-center text-xs font-bold ${hoverCol === x.type ? 'mx-colhi' : 'bg-slate-900'}`}>{render(x)}</td>)}
                <td className={`${totalCell} z-30 py-1 text-xs font-bold`}>{total}</td>
              </tr>
            ))}
          </tfoot>
        </table>
      </div>
    </div>
  );
}

/** Telefonda qisqa ism: "Avezova Marxabo" → "Avezova M." */
function shortName(name = '') {
  const [first, ...rest] = name.trim().split(/\s+/);
  return rest.length ? `${first} ${rest[0].charAt(0).toUpperCase()}.` : first;
}
