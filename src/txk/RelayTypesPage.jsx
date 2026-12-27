import { useState, useMemo, useRef, useEffect } from 'react';
import { Modal } from '../components';
import { TYPE_ROLES, TOIFALAR, PERIOD_OPTIONS, saveRelayType, bulkUpdateTypes, parseSpecsText, canonRaw, periodLabel, periodOptionOf, periodPatch, isTypeFilled, mergeTypes, similarTypes, normsTotal, fmtDuration, cleanNorms } from './relayTypes.js';
import { inputCls, btnPrimary, btnGhost } from './components.jsx';

const PAGE = 60;
const ROLE_SHORT = { elektromontyor: 'Montyor', elektromexanik: 'Mexanik', pravaplombir: 'Plombir' };
const nameKey = (s) => String(s || '').toLowerCase().replace(/[ʻʼ'`’]/g, '').replace(/\s+/g, ' ').trim();

function thisMonthRange() {
  const d = new Date();
  const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  d.setMonth(d.getMonth() + 1, 1);
  return [s, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`];
}

/** Admin: rele turlari ma'lumotnomasi — ro'yxat, ko'p tanlash, tur kartasi. */
export default function RelayTypesPage({ t, types, reloadTypes, relays, mexaniklar, pushToast, onTypesMerged }) {
  const [search, setSearch] = useState('');
  const [onlyEmpty, setOnlyEmpty] = useState(false);
  const [onlyThisMonth, setOnlyThisMonth] = useState(false);
  const [onlySimilar, setOnlySimilar] = useState(false);
  const [openMerge, setOpenMerge] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState(() => new Set());
  const [openType, setOpenType] = useState(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [tab, setTab] = useState('cards');

  const counts = useMemo(() => {
    const c = {};
    relays.forEach((r) => { c[r.name] = (c[r.name] || 0) + 1; });
    return c;
  }, [relays]);

  const dueThisMonth = useMemo(() => {
    const [a, b] = thisMonthRange();
    const s = new Set();
    relays.forEach((r) => { if (r.nextCheck >= a && r.nextCheck < b && !/(kip|zamena)/i.test(r.stationId)) s.add(r.name); });
    return s;
  }, [relays]);

  // Tarixdan maslahat: "Kim tekshirgan" maydonidagi ismlar → ularning hozirgi lavozimi
  const history = useMemo(() => {
    const roleOf = Object.fromEntries(mexaniklar.map((m) => [nameKey(m.name), m.lavozim]));
    const out = {};
    relays.forEach((r) => {
      const names = String(r.note || '').split(/[,;]/).map(nameKey).filter(Boolean);
      if (!names.length) return;
      const combo = names.map((n) => ROLE_SHORT[roleOf[n]] || '?').join(' + ');
      const h = (out[r.name] = out[r.name] || { total: 0, combos: {} });
      h.total++; h.combos[combo] = (h.combos[combo] || 0) + 1;
    });
    return out;
  }, [relays, mexaniklar]);

  const isFilled = isTypeFilled;
  const similarCount = useMemo(() => {
    const out = {};
    for (const x of types) { const n = similarTypes(x.type, types).length; if (n) out[x.type] = n; }
    return out;
  }, [types]);

  const list = useMemo(() => {
    const q = canonRaw(search).replace(/[-./]/g, '');
    return types
      .filter((x) => !q || x.type.replace(/[-./]/g, '').includes(q) || (x.aliases || []).some((a) => canonRaw(a).replace(/[-./]/g, '').includes(q)))
      .filter((x) => !onlyEmpty || !isFilled(x))
      .filter((x) => !onlyThisMonth || dueThisMonth.has(x.type))
      .filter((x) => !onlySimilar || similarCount[x.type])
      .map((x) => ({ ...x, count: counts[x.type] || 0 }))
      .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
  }, [types, search, onlyEmpty, onlyThisMonth, onlySimilar, similarCount, dueThisMonth, counts]);

  const filledCount = types.filter(isFilled).length;
  const toggle = (type) => setSelected((cur) => { const n = new Set(cur); n.has(type) ? n.delete(type) : n.add(type); return n; });
  const allVisibleSelected = list.length > 0 && list.slice(0, limit).every((x) => selected.has(x.type));

  return (
    <div className="space-y-5 animate-fade-in">
      <div>
        <h2 className="text-2xl font-black text-white">{t('nav.relayTypes')}</h2>
        <p className="text-sm text-white/40 mt-1">{t('types.subtitle', types.length, filledCount)}</p>
      </div>

      <div className="flex gap-1 rounded-xl bg-white/5 p-1 w-fit">
        {[['cards', t('types.tabCards')], ['norms', t('types.tabNorms')]].map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab === k ? 'bg-amber-500 text-black' : 'text-white/60 hover:text-white'}`}>{label}</button>
        ))}
      </div>

      {tab === 'norms' ? <NormsTable t={t} types={types} counts={counts} reloadTypes={reloadTypes} pushToast={pushToast} /> : (<>

      <div className="glass rounded-2xl p-3 flex flex-col gap-2 lg:flex-row lg:items-center">
        <input value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} placeholder={t('types.search')} className={`${inputCls} lg:max-w-sm`} />
        <label className="flex items-center gap-2 text-sm text-white/60 px-2">
          <input type="checkbox" checked={onlyEmpty} onChange={(e) => setOnlyEmpty(e.target.checked)} /> {t('types.onlyEmpty')}
        </label>
        <label className="flex items-center gap-2 text-sm text-white/60 px-2">
          <input type="checkbox" checked={onlyThisMonth} onChange={(e) => setOnlyThisMonth(e.target.checked)} /> {t('types.onlyThisMonth', dueThisMonth.size)}
        </label>
        <label className="flex items-center gap-2 text-sm text-white/60 px-2">
          <input type="checkbox" checked={onlySimilar} onChange={(e) => setOnlySimilar(e.target.checked)} /> {t('types.onlySimilar', Object.keys(similarCount).length)}
        </label>
        <div className="flex-1" />
        {selected.size > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-sm text-white/60">{t('txk.selected', selected.size)}</span>
            <button className={btnGhost} onClick={() => setSelected(new Set())}>{t('common.clear')}</button>
            <button className={btnPrimary} onClick={() => setBulkOpen(true)}>{t('types.bulkEdit')}</button>
          </div>
        )}
      </div>

      <div className="glass rounded-2xl overflow-hidden">
        <div className="hidden md:grid grid-cols-[2rem,1fr,5rem,7rem,8rem,12rem,8rem] gap-3 px-4 py-2 text-[11px] uppercase tracking-wider text-white/40 border-b border-white/5">
          <input type="checkbox" checked={allVisibleSelected}
            onChange={() => setSelected((cur) => { const n = new Set(cur); list.slice(0, limit).forEach((x) => (allVisibleSelected ? n.delete(x.type) : n.add(x.type))); return n; })} />
          <span>{t('txk.col.type')}</span>
          <span className="text-right">{t('types.relays')}</span>
          <span>{t('types.toifa')}</span>
          <span>{t('types.period')}</span>
          <span>{t('types.whoChecks')}</span>
          <span>{t('types.status')}</span>
        </div>
        {list.length === 0 && <div className="p-10 text-center text-white/40">{t('common.noSearchResults')}</div>}
        {list.slice(0, limit).map((x) => (
          <div key={x.type} className="grid grid-cols-[2rem,1fr,auto] md:grid-cols-[2rem,1fr,5rem,7rem,8rem,12rem,8rem] items-center gap-3 px-4 py-2.5 border-b border-white/5 hover:bg-white/5">
            <input type="checkbox" checked={selected.has(x.type)} onChange={() => toggle(x.type)} />
            <button className="text-left min-w-0" onClick={() => { setOpenMerge(false); setOpenType(x.type); }}>
              <p className="font-mono text-sm font-semibold text-white truncate">{x.type}
                {similarCount[x.type] > 0 && (
                  <span role="button" onClick={(e) => { e.stopPropagation(); setOpenMerge(true); setOpenType(x.type); }}
                    className="ml-2 rounded-md bg-sky-500/10 px-1.5 py-0.5 font-sans text-[11px] font-bold text-sky-400">🔗 {t('types.similarBadge', similarCount[x.type])}</span>
                )}
              </p>
              {x.aliases?.length > 0 && <p className="text-[10px] text-white/35 truncate">= {x.aliases.join(', ')}</p>}
              <p className="md:hidden text-[11px] text-white/40">{x.count} · {x.toifa ? t(`types.toifa.${x.toifa}`) : '—'} · {periodLabel(t, x)} · {x.roles?.map((r) => ROLE_SHORT[r]).join(' → ') || '—'}{normsTotal(x.norms) > 0 ? ` · ⏱ ${fmtDuration(t, normsTotal(x.norms), true)}` : ''}</p>
            </button>
            <span className="hidden md:block text-right text-sm text-white/70">{x.count}</span>
            <span className="hidden md:block text-xs text-white/70">{x.toifa ? t(`types.toifa.${x.toifa}`) : '—'}</span>
            <span className={`hidden md:block text-sm ${x.period_auto ? 'text-white/40 italic' : 'text-white/80'}`}>
              {periodLabel(t, x)}{x.period_auto && periodOptionOf(x) ? ' ?' : ''}
            </span>
            <span className="hidden md:block text-xs text-white/70">{x.roles?.length ? x.roles.map((r) => ROLE_SHORT[r]).join(' → ') : '—'}
              {normsTotal(x.norms) > 0 && <span className="block text-[11px] text-white/45">⏱ {fmtDuration(t, normsTotal(x.norms), true)}</span>}
            </span>
            <span className="text-xs">
              {isFilled(x)
                ? <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-400">✓ {t('types.filled')}</span>
                : <span className="rounded-md bg-amber-500/10 px-2 py-0.5 font-semibold text-amber-400">⚠ {t('types.notFilled')}</span>}
            </span>
          </div>
        ))}
        {list.length > limit && (
          <button onClick={() => setLimit((l) => l + PAGE)} className="w-full py-3 text-sm text-amber-400 hover:bg-white/5">
            + {Math.min(PAGE, list.length - limit)} ({list.length - limit})
          </button>
        )}
      </div>

      {openType && (
        <TypeCard key={`${openType}-${openMerge}`} t={t} item={types.find((x) => x.type === openType)} count={counts[openType] || 0} focusMerge={openMerge}
          history={history[openType]} types={types} counts={counts}
          onMerge={async (from, to) => {
            const r = await mergeTypes(from, to);
            onTypesMerged?.(from, to);
            await reloadTypes();
            pushToast(t('types.merged', from, to, r?.relays ?? 0), 'success');
            setOpenType(to);
            setOpenMerge(true);
          }}
          onClose={() => setOpenType(null)}
          onSaved={async () => { await reloadTypes(); pushToast(t('txk.saved'), 'success'); }}
          onError={(e) => pushToast(e.message || String(e), 'error')} />
      )}
      {bulkOpen && (
        <BulkModal t={t} names={[...selected]} onClose={() => setBulkOpen(false)}
          onApply={async (patch) => {
            try {
              await bulkUpdateTypes([...selected], patch);
              await reloadTypes();
              pushToast(t('types.bulkDone', selected.size), 'success');
              setSelected(new Set()); setBulkOpen(false);
            } catch (e) { pushToast(e.message || String(e), 'error'); }
          }} />
      )}
      </>)}
    </div>
  );
}

/** "Ta'mirlash vaqti" bo'limi: barcha turlar bo'yicha me'yoriy vaqt jadvali (faqat ma'lumot uchun). */
function NormsTable({ t, types, counts, reloadTypes, pushToast }) {
  const [search, setSearch] = useState('');
  const [onlyEmpty, setOnlyEmpty] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const withRoles = types.filter((x) => x.roles?.length);
  const filledN = withRoles.filter((x) => normsTotal(x.norms) > 0).length;
  const list = useMemo(() => {
    const q = canonRaw(search).replace(/[-./]/g, '');
    return types
      .filter((x) => !q || x.type.replace(/[-./]/g, '').includes(q) || (x.aliases || []).some((a) => canonRaw(a).replace(/[-./]/g, '').includes(q)))
      .filter((x) => !onlyEmpty || (x.roles?.length && !(normsTotal(x.norms) > 0)))
      .map((x) => ({ ...x, count: counts[x.type] || 0 }))
      .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
  }, [types, search, onlyEmpty, counts]);
  return (
    <div className="space-y-4">
      <div className="glass rounded-2xl p-3 flex flex-col gap-2 lg:flex-row lg:items-center">
        <input value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} placeholder={t('types.search')} className={`${inputCls} lg:max-w-sm`} />
        <label className="flex items-center gap-2 text-sm text-white/60 px-2">
          <input type="checkbox" checked={onlyEmpty} onChange={(e) => setOnlyEmpty(e.target.checked)} /> {t('types.normsOnlyEmpty')}
        </label>
        <div className="flex-1" />
        <p className="px-2 text-sm text-white/50">{t('types.normsStat', filledN, withRoles.length - filledN)}</p>
      </div>
      <div className="glass rounded-2xl overflow-x-auto">
        <div className="grid w-max min-w-full grid-cols-[8.5rem,3rem,repeat(3,7.5rem)] sm:grid-cols-[minmax(10rem,1fr),5rem,repeat(3,11rem)] gap-2 sm:gap-3 px-2 sm:px-4 py-2 text-[11px] uppercase tracking-wider text-white/40 border-b border-white/5">
          <span className="sticky left-0 z-10 bg-slate-900 -ml-2 pl-2 sm:static sm:ml-0 sm:pl-0 sm:bg-transparent">{t('txk.col.type')}</span>
          <span className="text-right">{t('types.relays')}</span>
          {TYPE_ROLES.map((r) => <span key={r}>{ROLE_SHORT[r]}</span>)}
        </div>
        {list.length === 0 && <div className="p-10 text-center text-white/40">{t('common.noSearchResults')}</div>}
        {list.slice(0, limit).map((x) => <NormsRow key={x.type} t={t} item={x} reloadTypes={reloadTypes} pushToast={pushToast} />)}
        {list.length > limit && (
          <button onClick={() => setLimit((l) => l + PAGE)} className="w-full py-3 text-sm text-amber-400 hover:bg-white/5">
            + {Math.min(PAGE, list.length - limit)} ({list.length - limit})
          </button>
        )}
      </div>
      <p className="text-[11px] text-white/40">ℹ {t('types.normsHint')}</p>
    </div>
  );
}

function NormsRow({ t, item, reloadTypes, pushToast }) {
  const roles = item.roles || [];
  const [vals, setVals] = useState(() => ({ ...(item.norms || {}) }));
  const [state, setState] = useState('');
  useEffect(() => { setVals({ ...(item.norms || {}) }); }, [item.norms]);
  const setPart = (r, h, m) => setVals((v) => ({ ...v, [r]: Math.max(0, parseInt(h, 10) || 0) * 60 + Math.min(59, Math.max(0, parseInt(m, 10) || 0)) }));
  const save = async () => {
    const next = cleanNorms(vals, roles);
    const prev = cleanNorms(item.norms || {}, roles);
    if (JSON.stringify(next) === JSON.stringify(prev)) return;
    setState('saving');
    try {
      await bulkUpdateTypes([item.type], { norms: next });
      setState('saved'); reloadTypes();
      setTimeout(() => setState(''), 1500);
    } catch (e) { setState(''); pushToast(e.message || String(e), 'error'); }
  };
  const numCls = 'w-9 sm:w-11 rounded-md border border-white/10 bg-white/5 px-1 py-1 text-center text-sm text-white outline-none focus:border-amber-500/50';
  return (
    <div className="grid w-max min-w-full grid-cols-[8.5rem,3rem,repeat(3,7.5rem)] sm:grid-cols-[minmax(10rem,1fr),5rem,repeat(3,11rem)] items-center gap-2 sm:gap-3 px-2 sm:px-4 py-2 border-b border-white/5 hover:bg-white/5">
      <p className="sticky left-0 z-10 -ml-2 self-stretch flex items-center bg-slate-900 pl-2 font-mono text-xs sm:text-sm font-semibold text-white break-all sm:static sm:ml-0 sm:pl-0 sm:bg-transparent sm:truncate">{item.type}
        {state === 'saving' && <span className="ml-2 font-sans text-[11px] text-white/40">…</span>}
        {state === 'saved' && <span className="ml-2 font-sans text-[11px] text-emerald-400">✓</span>}
      </p>
      <span className="text-right text-sm text-white/70">{item.count}</span>
      {TYPE_ROLES.map((r) => {
        if (!roles.includes(r)) return <span key={r} className="text-sm text-white/25">—</span>;
        const v = Number(vals[r]) || 0; const h = Math.floor(v / 60); const m = v % 60;
        return (
          <div key={r} className="flex items-center gap-0.5 sm:gap-1 text-[11px] sm:text-xs text-white/45" onBlur={save}>
            <input type="number" min="0" inputMode="numeric" value={v ? h : ''} placeholder="0" onChange={(e) => setPart(r, e.target.value, m)} className={numCls} />
            {t('types.hShort')}
            <input type="number" min="0" max="59" inputMode="numeric" value={v ? m : ''} placeholder="0" onChange={(e) => setPart(r, h, e.target.value)} className={numCls} />
            {t('types.mShort')}
          </div>
        );
      })}
    </div>
  );
}

function RolesPicker({ t, value, onChange }) {
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      {TYPE_ROLES.map((r) => (
        <label key={r} className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm cursor-pointer ${value.includes(r) ? 'border-amber-500/50 bg-amber-500/10 text-white' : 'border-white/10 bg-white/5 text-white/60'}`}>
          <input type="checkbox" checked={value.includes(r)} onChange={() => onChange(value.includes(r) ? value.filter((x) => x !== r) : [...value, r])} />
          {t(`txk.role.${r}`)}
        </label>
      ))}
    </div>
  );
}

/** Belgilangan lavozimlar uchun me'yoriy vaqt: soat + daqiqa (bazada daqiqada saqlanadi). */
function NormsEditor({ t, roles, norms, onChange }) {
  const active = TYPE_ROLES.filter((r) => roles.includes(r));
  if (!active.length) return null;
  const setPart = (r, h, m) => {
    const hh = Math.max(0, parseInt(h, 10) || 0); const mm = Math.max(0, parseInt(m, 10) || 0);
    onChange({ ...norms, [r]: hh * 60 + mm });
  };
  const total = active.reduce((a, r) => a + (Number(norms[r]) || 0), 0);
  const numCls = 'w-14 rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 text-center text-sm text-white outline-none focus:border-amber-500/50';
  return (
    <div className="space-y-2 rounded-xl bg-white/5 p-3">
      <p className="text-xs font-semibold text-white/60">⏱ {t('types.norms')}</p>
      {active.map((r) => {
        const v = Number(norms[r]) || 0; const h = Math.floor(v / 60); const m = v % 60;
        return (
          <div key={r} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-36 text-white/80">{t(`txk.role.${r}`)}</span>
            <input type="number" min="0" inputMode="numeric" value={v ? h : ''} placeholder="0" onChange={(e) => setPart(r, e.target.value, m)} className={numCls} />
            <span className="text-xs text-white/50">{t('types.hours')}</span>
            <input type="number" min="0" max="59" inputMode="numeric" value={v ? m : ''} placeholder="0" onChange={(e) => setPart(r, h, Math.min(59, parseInt(e.target.value, 10) || 0))} className={numCls} />
            <span className="text-xs text-white/50">{t('types.minutes')}</span>
          </div>
        );
      })}
      {active.length > 1 && <p className="text-xs text-white/60">{t('types.normsTotal')}: <b className="text-white">{fmtDuration(t, total)}</b></p>}
    </div>
  );
}

function TypeCard({ t, item, count, history, types, counts, onMerge, onClose, onSaved, onError, focusMerge }) {
  const [form, setForm] = useState(() => ({
    ...item, aliases: [...(item.aliases || [])], roles: [...(item.roles || [])],
    specs: (item.specs || []).map((s) => ({ ...s })), period_years: item.period_years ?? '', period_mode: item.period_mode || 'fixed',
    norms: { ...(item.norms || {}) },
  }));
  const [aliasInput, setAliasInput] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setSpec = (i, patch) => set({ specs: form.specs.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const topHistory = history ? Object.entries(history.combos).sort((a, b) => b[1] - a[1]).slice(0, 3) : [];

  const save = async () => {
    setBusy(true);
    try {
      const periodChanged = periodOptionOf(form) !== periodOptionOf(item);
      await saveRelayType({ ...form, period_auto: form.period_auto && !periodChanged ? !form._periodConfirmed : false });
      await onSaved();
      onClose();
    } catch (e) { onError(e); } finally { setBusy(false); }
  };

  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-2xl">
      <div className="glass rounded-2xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-mono text-2xl font-black text-white">{form.type}</h3>
            <p className="text-sm text-white/40">{t('types.relayCount', count)}</p>
          </div>
          <select value={copyFrom} onChange={(e) => {
            const src = types.find((x) => x.type === e.target.value);
            setCopyFrom('');
            if (src) set({ roles: [...(src.roles || [])], norms: { ...(src.norms || {}) }, specs: (src.specs || []).map((s) => ({ ...s })), period_years: src.period_years ?? '', period_mode: src.period_mode || 'fixed', toifa: src.toifa || null, period_auto: false });
          }} className={`${inputCls} w-48 py-2 text-xs`} title={t('types.copyFromHint')}>
            <option value="">{t('types.copyFrom')}</option>
            {types.filter((x) => x.type !== form.type && (x.roles?.length || x.specs?.length)).map((x) => <option key={x.type} value={x.type}>{x.type}</option>)}
          </select>
        </div>

        {/* Boshqa yozilishlari */}
        <section className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-white/50">{t('types.aliases')}</p>
          <div className="flex flex-wrap gap-1.5">
            {form.aliases.map((a) => (
              <span key={a} className="flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 font-mono text-xs text-white/80">
                {a}<button onClick={() => set({ aliases: form.aliases.filter((x) => x !== a) })} className="text-white/40 hover:text-red-400">✕</button>
              </span>
            ))}
            <form onSubmit={(e) => { e.preventDefault(); const v = aliasInput.trim(); if (v && !form.aliases.includes(v)) set({ aliases: [...form.aliases, v] }); setAliasInput(''); }} className="flex gap-1">
              <input value={aliasInput} onChange={(e) => setAliasInput(e.target.value)} placeholder={t('types.aliasPlaceholder')} className="w-40 rounded-lg border border-white/10 bg-white/5 px-2 py-1 font-mono text-xs text-white outline-none" />
              <button className="rounded-lg bg-white/10 px-2 text-xs text-white/70 hover:bg-white/20">+</button>
            </form>
          </div>
        </section>

        {/* Toifa */}
        <section className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-white/50">{t('types.toifa')}</p>
          <ToifaPicker t={t} value={form.toifa} onChange={(toifa) => set({ toifa })} />
        </section>

        {/* Muddat */}
        <section className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-white/50">{t('types.period')}</p>
          <PeriodPicker t={t} value={periodOptionOf(form)} onChange={(opt) => set({ ...periodPatch(opt), period_auto: false })} />
          <div className="flex items-center gap-3">
            {form.period_auto && periodOptionOf(form) && (
              <label className="flex items-center gap-2 rounded-lg bg-amber-500/10 px-2 py-1 text-xs text-amber-400">
                <input type="checkbox" checked={!!form._periodConfirmed} onChange={(e) => set({ _periodConfirmed: e.target.checked })} />
                {t('types.periodAutoConfirm')}
              </label>
            )}
          </div>
        </section>

        {/* Xarakteristikalar */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-white/50">{t('types.specs')}</p>
            <div className="flex gap-2">
              <button className="text-xs text-sky-400 hover:underline" onClick={() => setPasteOpen((v) => !v)}>{t('types.pasteSpecs')}</button>
              <button className="text-xs text-amber-400 hover:underline" onClick={() => set({ specs: [...form.specs, { k: '', v: '' }] })}>+ {t('types.addRow')}</button>
            </div>
          </div>
          {pasteOpen && (
            <div className="space-y-2 rounded-xl bg-white/5 p-3">
              <textarea rows={5} value={pasteText} onChange={(e) => setPasteText(e.target.value)} placeholder={t('types.pastePlaceholder')} className={`${inputCls} font-mono text-xs`} />
              <div className="flex justify-end">
                <button className={btnGhost} onClick={() => { set({ specs: [...form.specs.filter((s) => s.k || s.v), ...parseSpecsText(pasteText)] }); setPasteText(''); setPasteOpen(false); }}>{t('types.pasteAdd')}</button>
              </div>
            </div>
          )}
          {form.specs.length === 0 && !pasteOpen && <p className="text-sm text-white/30">{t('types.noSpecs')}</p>}
          <div className="space-y-1.5">
            {form.specs.map((s, i) => (
              <div key={i} className="grid grid-cols-[1fr,1.4fr,auto] gap-2">
                <input value={s.k} onChange={(e) => setSpec(i, { k: e.target.value })} placeholder={t('types.specName')} className={`${inputCls} py-2 text-xs`} />
                <input value={s.v} onChange={(e) => setSpec(i, { v: e.target.value })} placeholder={t('types.specValue')} className={`${inputCls} py-2 text-xs`} />
                <button onClick={() => set({ specs: form.specs.filter((_, j) => j !== i) })} className="px-2 text-white/30 hover:text-red-400">✕</button>
              </div>
            ))}
          </div>
        </section>

        {/* Kim tekshiradi */}
        <section className="space-y-2 rounded-2xl border border-amber-500/20 bg-amber-500/[0.04] p-4">
          <p className="text-sm font-bold text-amber-400">{t('types.whoChecks')}</p>
          <RolesPicker t={t} value={form.roles} onChange={(roles) => set({ roles })} />
          <NormsEditor t={t} roles={form.roles} norms={form.norms} onChange={(norms) => set({ norms })} />
          <p className="text-[11px] text-white/40">{t('types.rolesHint')}</p>
          {form.roles.length > 0 && !form.roles.includes('pravaplombir') && (
            <p className="text-[11px] font-semibold text-sky-300">ℹ {t('types.selfCloseNote')}</p>
          )}
          {topHistory.length > 0 && (
            <p className="text-[11px] text-white/50">
              💡 {t('types.historyHint', history.total)}: {topHistory.map(([c, n]) => `${c} ${Math.round((n / history.total) * 100)}%`).join(' · ')}
            </p>
          )}
        </section>

        <MergeSection t={t} type={form.type} count={count} types={types} counts={counts} onMerge={onMerge} onError={onError} focus={focusMerge} />

        <div className="flex justify-end gap-3">
          <button className={btnGhost} onClick={onClose}>{t('common.cancel')}</button>
          <button className={btnPrimary} disabled={busy} onClick={save}>{busy ? t('common.loading') : t('common.save')}</button>
        </div>
      </div>
    </Modal>
  );
}

function BulkModal({ t, names, onClose, onApply }) {
  const [applyRoles, setApplyRoles] = useState(true);
  const [roles, setRoles] = useState([]);
  const [applyPeriod, setApplyPeriod] = useState(false);
  const [period, setPeriod] = useState('');
  const [applyToifa, setApplyToifa] = useState(false);
  const [toifa, setToifa] = useState(null);
  const [busy, setBusy] = useState(false);
  const patch = {
    ...(applyRoles ? { roles: TYPE_ROLES.filter((r) => roles.includes(r)) } : {}),
    ...(applyPeriod && period ? { ...periodPatch(period), period_auto: false } : {}),
    ...(applyToifa && toifa ? { toifa } : {}),
  };
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-lg">
      <div className="glass rounded-2xl p-6 space-y-4">
        <h3 className="text-lg font-bold text-white">{t('types.bulkEdit')}</h3>
        <p className="text-xs text-white/50 font-mono break-words">{names.slice(0, 20).join(', ')}{names.length > 20 ? ` … (+${names.length - 20})` : ''}</p>
        <label className="flex items-center gap-2 text-sm text-white/80"><input type="checkbox" checked={applyRoles} onChange={(e) => setApplyRoles(e.target.checked)} /> {t('types.whoChecks')}</label>
        {applyRoles && <RolesPicker t={t} value={roles} onChange={setRoles} />}
        <label className="flex items-center gap-2 text-sm text-white/80"><input type="checkbox" checked={applyPeriod} onChange={(e) => setApplyPeriod(e.target.checked)} /> {t('types.period')}</label>
        {applyPeriod && <PeriodPicker t={t} value={period} onChange={setPeriod} />}
        <label className="flex items-center gap-2 text-sm text-white/80"><input type="checkbox" checked={applyToifa} onChange={(e) => setApplyToifa(e.target.checked)} /> {t('types.toifa')}</label>
        {applyToifa && <ToifaPicker t={t} value={toifa} onChange={setToifa} />}
        <div className="flex justify-end gap-3">
          <button className={btnGhost} onClick={onClose}>{t('common.cancel')}</button>
          <button className={btnPrimary} disabled={busy || Object.keys(patch).length === 0}
            onClick={async () => { setBusy(true); try { await onApply(patch); } finally { setBusy(false); } }}>
            {t('types.applyTo', names.length)}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ToifaPicker({ t, value, onChange }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {TOIFALAR.map((x) => (
        <label key={x} className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm cursor-pointer ${value === x ? 'border-sky-500/50 bg-sky-500/10 text-white' : 'border-white/10 bg-white/5 text-white/60'}`}>
          <input type="radio" checked={value === x} onChange={() => onChange(x)} />
          <span>{t(`types.toifa.${x}`)} <span className="text-[11px] text-white/40">→ {t(`types.sex.${x}`)}</span></span>
        </label>
      ))}
    </div>
  );
}

function PeriodPicker({ t, value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {PERIOD_OPTIONS.map((o) => (
        <button type="button" key={o} onClick={() => onChange(o)}
          className={`rounded-lg border px-3 py-1.5 text-sm ${value === o ? 'border-amber-500/60 bg-amber-500/15 text-white font-semibold' : 'border-white/10 bg-white/5 text-white/60 hover:bg-white/10'}`}>
          {o === 'location' ? t('types.periodLocation') : o === 'burnout' ? t('types.periodBurnout') : t('types.periodShort', Number(o))}
        </button>
      ))}
    </div>
  );
}

/** Kartaning pastida: shu turni boshqa turga birlashtirish (maslahatlar + qo'lda tanlash). */
function MergeSection({ t, type, count, types, counts, onMerge, onError, focus }) {
  const ref = useRef(null);
  useEffect(() => { if (focus && ref.current) setTimeout(() => ref.current.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); }, [focus]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const suggestions = useMemo(() => similarTypes(type, types, counts), [type, types, counts]);
  const found = useMemo(() => {
    const q = canonRaw(query).replace(/[-./]/g, '');
    if (q.length < 2) return [];
    return types.filter((x) => x.type !== type && x.type.replace(/[-./]/g, '').includes(q))
      .map((x) => ({ ...x, count: counts[x.type] || 0 })).sort((a, b) => b.count - a.count).slice(0, 6);
  }, [query, types, type, counts]);
  // from → to: "from" turidagi relelar "to" ga o'tadi, "from" esa "to" ning boshqa yozilishi bo'lib qoladi
  const run = async (from, to, n) => {
    if (!window.confirm(t('types.mergeConfirm', from, to, n))) return;
    setBusy(true);
    try { await onMerge(from, to); } catch (e) { onError(e); } finally { setBusy(false); }
  };
  const Row = ({ x }) => (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-white/5 px-3 py-2">
      <span className="min-w-0"><span className="font-mono font-bold text-white">{x.type}</span> <span className="text-xs text-white/50">· {t('types.relayCount', x.count)}</span>
        {x.kind === 'typo' && <span className="ml-2 rounded bg-orange-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-orange-400">{t('types.typoBadge')}</span>}</span>
      <span className="flex flex-shrink-0 flex-wrap justify-end gap-1.5">
        <button disabled={busy} onClick={() => run(x.type, type, x.count)} title={t('types.pullHereHint', x.type, type)}
          className="rounded-lg bg-emerald-500/10 px-2.5 py-1.5 text-xs font-bold text-emerald-400 disabled:opacity-50">← {t('types.pullHere')}</button>
        <button disabled={busy} onClick={() => run(type, x.type, count)} title={t('types.pushThereHint', type, x.type)}
          className="rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-xs font-bold text-amber-400 disabled:opacity-50">{t('types.pushThere')} →</button>
      </span>
    </div>
  );
  return (
    <section ref={ref} className={`space-y-2 rounded-2xl border p-4 ${focus ? 'border-sky-500/40 bg-sky-500/10' : 'border-white/10'}`}>
      <p className="text-sm font-bold text-white">🔗 {t('types.mergeTitle')}</p>
      <p className="text-[12px] text-white/50">{t('types.mergeHint', type)}</p>
      {suggestions.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[12px] font-semibold text-sky-300">💡 {t('types.mergeSuggest')}</p>
          {suggestions.some((x) => x.kind === 'typo') && <p className="text-[11px] text-orange-400">⚠ {t('types.typoWarn')}</p>}
          {suggestions.map((x) => <Row key={x.type} x={x} />)}
        </div>
      )}
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('types.mergeSearch')} className={`${inputCls} py-2 text-sm`} />
      {found.length > 0 && <div className="space-y-1.5">{found.map((x) => <Row key={x.type} x={x} />)}</div>}
    </section>
  );
}
