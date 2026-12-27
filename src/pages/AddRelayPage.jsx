import { MechanicSelect } from '../components';

import RelayNameInput from '../txk/RelayNameInput.jsx';
import { resolveType } from '../txk/relayTypes.js';

export default function AddRelayPage({ relayTypes, relayTypeIndex, relayTypeCounts, t, newRelay, setNewRelay, stations, mexaniklar, handleAddRelay, addingRelay, confirmDiscard, setIsDirty, setActiveNav }) {
  return (
    <div className="glass rounded-2xl p-6 animate-slide-up max-w-3xl" onChange={() => setIsDirty(true)}>
      <h2 className="text-lg font-bold text-white">{t('addRelay.title')}</h2>
      <p className="text-sm text-white/40 mb-5">{t('addRelay.subtitle')}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('common.station')}</label>
          <select value={newRelay.stationId} onChange={(e) => setNewRelay({ ...newRelay, stationId: e.target.value })}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition focus:border-amber-500/50">
            {stations.filter((s) => s.id !== 'admin').map((s) => <option key={s.id} value={s.id} className="bg-neutral-900 text-white">{s.name}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('field.relayName')}</label>
          <RelayNameInput t={t} value={newRelay.name} onChange={(v) => setNewRelay({ ...newRelay, name: v })}
            types={relayTypes} typeIndex={relayTypeIndex} counts={relayTypeCounts}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition focus:border-amber-500/50" />
        </div>
{(relayTypeIndex?.byType.get(resolveType(newRelay.name, relayTypeIndex).type)?.period_mode === 'location' || newRelay.joylashuv) && (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60">{t('types.joylashuv')} *</label>
            <select value={newRelay.joylashuv || ''} onChange={(e) => setNewRelay({ ...newRelay, joylashuv: e.target.value })}
              className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition focus:border-amber-500/50">
              <option value="" className="bg-neutral-900">{t('common.notSelected')}</option>
              <option value="stansiya" className="bg-neutral-900">{t('types.loc.stansiya')}</option>
              <option value="peregon" className="bg-neutral-900">{t('types.loc.peregon')}</option>
            </select>
          </div>
        )}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('field.factoryNum')}</label>
          <input value={newRelay.num} onChange={(e) => setNewRelay({ ...newRelay, num: e.target.value })}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition focus:border-amber-500/50" />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('field.stativNum')}</label>
          <input value={newRelay.stativ} onChange={(e) => setNewRelay({ ...newRelay, stativ: e.target.value })}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition focus:border-amber-500/50" />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('field.lastCheck')}</label>
          <input type="date" value={newRelay.lastCheck} onChange={(e) => setNewRelay({ ...newRelay, lastCheck: e.target.value })}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition focus:border-amber-500/50" />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('field.nextCheck')}</label>
          <input type="date" value={newRelay.nextCheck} onChange={(e) => setNewRelay({ ...newRelay, nextCheck: e.target.value })}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition focus:border-amber-500/50" />
        </div>
      </div>
      <div className="mt-4 space-y-1.5">
        <label className="text-xs font-medium text-white/60">{t('field.checkedBy')}</label>
        <MechanicSelect mexaniklar={mexaniklar} value={newRelay.note} onChange={(v) => { setNewRelay({ ...newRelay, note: v }); setIsDirty(true); }} t={t} />
      </div>
      <div className="mt-5 flex gap-3">
        <button onClick={handleAddRelay} disabled={addingRelay}
          className="rounded-xl login-cta brand-grad px-6 py-3 text-sm font-bold text-white transition-all hover:shadow-lg hover:shadow-indigo-500/30 active:scale-[0.98] disabled:opacity-60 disabled:cursor-wait">
          {addingRelay ? t('addRelay.saving') : t('addRelay.submit')}
        </button>
        <button onClick={() => { if (!confirmDiscard()) return; setIsDirty(false); setActiveNav('relays'); }}
          className="rounded-xl bg-white/10 px-6 py-3 text-sm font-medium text-white/50 transition hover:bg-white/20 hover:text-white">
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}
