// Qo'lda tuziladigan reja: qog'ozdagi "ПЛАН" kabi — ustunlarda muddat guruhlari,
// ichida stansiyalar va ularning rele turlari/sonlari.
import { useState, useMemo, useEffect } from 'react';
import { Modal } from '../components';
import { STATION_GROUPS, STATION_GROUP_LABELS } from './api.js';
import { resolveType } from './relayTypes.js';
import RelayNameInput from './RelayNameInput.jsx';
import { inputCls, btnPrimary, btnGhost } from './components.jsx';

export default function StationPlanView({ t, items, stations, relayTypes, typeIndex, groupOfType, getStationName, editable, busy, onSet, onPrint }) {
  const [addFor, setAddFor] = useState(null); // grp
  const byGroup = useMemo(() => {
    const out = Object.fromEntries(STATION_GROUPS.map((g) => [g, new Map()]));
    for (const it of items) {
      const g = out[it.grp] ? it.grp : 'god';
      const m = out[g];
      if (!m.has(it.station_id)) m.set(it.station_id, []);
      m.get(it.station_id).push(it);
    }
    for (const g of STATION_GROUPS) {
      out[g] = [...out[g].entries()]
        .map(([sid, rows]) => [sid, rows.sort((a, b) => b.quantity - a.quantity || a.relay_type.localeCompare(b.relay_type))])
        .sort((a, b) => String(getStationName(a[0])).localeCompare(String(getStationName(b[0]))));
    }
    return out;
  }, [items, getStationName]);
  const total = items.reduce((s, x) => s + x.quantity, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-white/60">{t('sp.hint')} · <b className="text-white">{t('sp.total', total)}</b></p>
        <div className="flex gap-2">
          {editable && <button disabled={busy} className={btnPrimary} onClick={() => setAddFor('god')}>＋ {t('sp.add')}</button>}
          {items.length > 0 && <button onClick={onPrint} className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold text-red-400 hover:bg-white/10">📄 {t('sp.print')}</button>}
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        {STATION_GROUPS.map((g) => {
          const sum = byGroup[g].reduce((s, [, rows]) => s + rows.reduce((a, r) => a + r.quantity, 0), 0);
          return (
            <section key={g} className="glass rounded-2xl p-3 space-y-3 min-w-0">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <h3 className="text-sm font-black text-indigo-300">{STATION_GROUP_LABELS[g]}</h3>
                <span className="text-xs text-white/50">{sum || ''}</span>
              </div>
              {byGroup[g].length === 0 && <p className="text-xs text-white/30">—</p>}
              {byGroup[g].map(([sid, rows]) => (
                <div key={sid} className="space-y-1">
                  <p className="text-xs font-bold text-white/80">{getStationName(sid)}</p>
                  {rows.map((r) => (
                    <Row key={r.relay_type} t={t} row={r} editable={editable} busy={busy}
                      onChange={(q) => onSet(sid, r.relay_type, q, r.grp)} />
                  ))}
                </div>
              ))}
              {editable && (
                <button disabled={busy} onClick={() => setAddFor(g)} className="w-full rounded-lg border border-dashed border-white/15 py-1.5 text-xs text-white/50 hover:border-indigo-400/50 hover:text-indigo-300">
                  ＋ {t('sp.add')}
                </button>
              )}
            </section>
          );
        })}
      </div>

      {addFor && (
        <AddModal t={t} grp={addFor} stations={stations} relayTypes={relayTypes} typeIndex={typeIndex} groupOfType={groupOfType} busy={busy}
          existing={items}
          onClose={() => setAddFor(null)}
          onSave={async (sid, type, qty, grp) => { const ok = await onSet(sid, type, qty, grp); if (ok !== false) setAddFor(null); }} />
      )}
    </div>
  );
}

function Row({ t, row, editable, busy, onChange }) {
  const [v, setV] = useState(String(row.quantity));
  useEffect(() => { setV(String(row.quantity)); }, [row.quantity]);
  const commit = () => {
    const n = Math.max(0, parseInt(v, 10) || 0);
    if (n === row.quantity) { setV(String(row.quantity)); return; }
    if (n === 0 && !window.confirm(t('sp.removeConfirm', row.relay_type))) { setV(String(row.quantity)); return; }
    onChange(n);
  };
  return (
    <div className="flex items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-white/5">
      <span className="flex-1 min-w-0 truncate font-mono text-xs text-white">{row.relay_type}</span>
      {editable ? (
        <>
          <input type="number" min="0" inputMode="numeric" value={v} disabled={busy}
            onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            className="w-12 rounded-md border border-white/10 bg-white/5 px-1 py-0.5 text-center text-xs font-bold text-white outline-none focus:border-indigo-400/60" />
          <button disabled={busy} title={t('common.delete')} onClick={() => { if (window.confirm(t('sp.removeConfirm', row.relay_type))) onChange(0); }}
            className="text-xs text-white/30 hover:text-red-400">✕</button>
        </>
      ) : <span className="text-xs font-bold text-white">{row.quantity}</span>}
    </div>
  );
}

function AddModal({ t, grp: grp0, stations, relayTypes, typeIndex, groupOfType, busy, existing, onClose, onSave }) {
  const [sid, setSid] = useState(() => { try { return localStorage.getItem('rc_sp_last_station') || ''; } catch { return ''; } });
  const [raw, setRaw] = useState('');
  const [qty, setQty] = useState('');
  const [grp, setGrp] = useState(grp0);
  const [grpTouched, setGrpTouched] = useState(grp0 !== 'god');
  const type = resolveType(raw, typeIndex).type;
  useEffect(() => { if (!grpTouched && type) setGrp(groupOfType(type)); }, [type]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => stations.filter((s) => s.id !== 'admin').sort((a, b) => a.name.localeCompare(b.name)), [stations]);
  const already = existing.find((x) => x.station_id === sid && x.relay_type === type);
  const n = parseInt(qty, 10) || 0;
  const valid = sid && type && n > 0;
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-md">
      <form className="glass rounded-2xl p-6 space-y-4" onSubmit={(e) => {
        e.preventDefault(); if (!valid) return;
        try { localStorage.setItem('rc_sp_last_station', sid); } catch {}
        onSave(sid, type, n + (already?.quantity || 0), grp);
      }}>
        <h3 className="text-lg font-bold text-white">＋ {t('sp.add')}</h3>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('common.station')} *</label>
          <select value={sid} onChange={(e) => setSid(e.target.value)} className={inputCls}>
            <option value="">{t('sp.pickStation')}</option>
            {list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('txk.col.type')} *</label>
          <RelayNameInput t={t} value={raw} onChange={setRaw} types={relayTypes} typeIndex={typeIndex} className={inputCls} autoFocus />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60">{t('txk.col.quantity')} *</label>
            <input type="number" min="1" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} className={inputCls} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60">{t('sp.column')}</label>
            <select value={grp} onChange={(e) => { setGrp(e.target.value); setGrpTouched(true); }} className={inputCls}>
              {STATION_GROUPS.map((g) => <option key={g} value={g}>{STATION_GROUP_LABELS[g]}</option>)}
            </select>
          </div>
        </div>
        {already && <p className="text-xs text-amber-400">{t('sp.alreadyHas', already.quantity, already.quantity + n)}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" className={btnGhost} onClick={onClose}>{t('common.cancel')}</button>
          <button className={btnPrimary} disabled={!valid || busy}>{busy ? t('common.loading') : t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}
