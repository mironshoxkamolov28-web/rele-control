import { useState, useEffect, useCallback } from 'react';
import { fetchObservers, saveObserver, deleteObserver, errorCode } from './api.js';
import { inputCls, btnPrimary, btnGhost } from './components.jsx';

/** Admin: kuzatuvchi (faqat ko'rish) loginlarini boshqarish. */
export default function ObserversCard({ t }) {
  const [list, setList] = useState([]);
  const [form, setForm] = useState(null); // { id?, name, username, password, active }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const msg = (e) => { const k = `txk.err.${e?.txk || errorCode(e)}`; const m = t(k); return m === k ? String(e?.message || e) : m; };

  const load = useCallback(async () => {
    try { setList(await fetchObservers()); setError(''); } catch (e) { setError(msg(e)); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await saveObserver(form); setForm(null); await load(); } catch (err) { setError(msg(err)); } finally { setBusy(false); }
  };
  const toggleActive = async (o) => {
    try { await saveObserver({ ...o, active: !o.active, password: null }); await load(); } catch (err) { setError(msg(err)); }
  };
  const remove = async (o) => {
    try { await deleteObserver(o.id); await load(); } catch (err) { setError(msg(err)); }
  };

  return (
    <div className="glass rounded-2xl p-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white mb-1">{t('txk.o.manageTitle')}</h3>
          <p className="text-xs text-white/40">{t('txk.o.manageDesc')}</p>
        </div>
        {!form && <button className={btnGhost} onClick={() => setForm({ name: '', username: '', password: '', active: true })}>+ {t('txk.o.add')}</button>}
      </div>

      {error && <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-2.5 text-sm text-red-400">{error}</div>}

      {form && (
        <form onSubmit={submit} className="grid gap-2 sm:grid-cols-3 rounded-xl bg-white/5 p-3">
          <input required placeholder={t('txk.o.name')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} />
          <input required autoComplete="off" name="rc-new-login" placeholder={t('login.username')} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className={inputCls} />
          <input type="password" autoComplete="new-password" required={!form.id} minLength={8} placeholder={form.id ? t('txk.o.passwordKeep') : t('txk.o.password')}
            value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={inputCls} />
          <div className="sm:col-span-3 flex justify-end gap-2">
            <button type="button" className={btnGhost} onClick={() => setForm(null)}>{t('common.cancel')}</button>
            <button type="submit" disabled={busy} className={btnPrimary}>{t('common.save')}</button>
          </div>
        </form>
      )}

      {list.length === 0 ? <p className="text-sm text-white/30">{t('txk.o.empty')}</p> : (
        <div className="divide-y divide-white/5">
          {list.map((o) => (
            <div key={o.id} className="flex flex-wrap items-center gap-2 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-white">{o.name}</p>
                <p className="text-[11px] text-white/40 font-mono">{o.username} · <span className={o.active ? 'text-emerald-400' : 'text-red-400'}>{o.active ? t('txk.o.active') : t('txk.o.blocked')}</span></p>
              </div>
              <button className="text-xs text-white/50 hover:text-white px-2 py-1" onClick={() => setForm({ ...o, password: '' })}>{t('common.edit')}</button>
              <button className="text-xs text-white/50 hover:text-amber-400 px-2 py-1" onClick={() => toggleActive(o)}>{o.active ? t('txk.o.block') : t('txk.o.unblock')}</button>
              <button className="text-xs text-white/40 hover:text-red-400 px-2 py-1" onClick={() => remove(o)}>{t('common.delete')}</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
