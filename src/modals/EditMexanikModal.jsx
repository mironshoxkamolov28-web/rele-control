import { Modal } from '../components';

export default function EditMexanikModal({ t, editingMexanik, setEditingMexanik, handleUpdateMexanik, confirmDiscard, setIsDirty }) {
  return (
    <Modal isOpen={!!editingMexanik} onClose={() => { if (confirmDiscard()) { setIsDirty(false); setEditingMexanik(null); } }}>
      <div className="glass rounded-2xl p-6" onChange={() => setIsDirty(true)}>
        <h2 className="text-lg font-bold text-white mb-1">{t('editMexanik.title')}</h2>
        <div className="space-y-1.5 mt-4">
          <label className="text-xs font-medium text-white/60">{t('field.mechanicName')}</label>
          <input value={editingMexanik?.name || ''} onChange={(e) => setEditingMexanik({ ...editingMexanik, name: e.target.value })}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition focus:border-amber-500/50" />
        </div>
        <div className="space-y-1.5 mt-4">
          <label className="text-xs font-medium text-white/60">{t('txk.field.lavozim')}</label>
          <select value={editingMexanik?.lavozim || ''} onChange={(e) => setEditingMexanik({ ...editingMexanik, lavozim: e.target.value })}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition focus:border-cyan-500/50">
            <option value="" className="bg-neutral-900">{t('txk.role.none')}</option>
            {['elektromontyor', 'elektromexanik', 'pravaplombir'].map((r) => <option key={r} value={r} className="bg-neutral-900">{t(`txk.role.${r}`)}</option>)}
          </select>
        </div>
              <div className="space-y-1.5 mt-4">
          <label className="text-xs font-medium text-white/60">{t('sex.label')}</label>
          <select value={editingMexanik?.sex || ''} onChange={(e) => setEditingMexanik({ ...editingMexanik, sex: e.target.value })}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition focus:border-cyan-500/50">
            <option value="" className="bg-neutral-900">{t('common.notSelected')}</option>
            <option value="kip-smb" className="bg-neutral-900">{t('sex.kip-smb')}</option>
            <option value="grzamena" className="bg-neutral-900">{t('sex.grzamena')}</option>
          </select>
        </div>
  <label className="mt-4 flex items-center gap-2 rounded-xl bg-white/5 px-4 py-3 text-sm text-white/80">
          <input type="checkbox" checked={!!editingMexanik?.on_leave} onChange={(e) => setEditingMexanik({ ...editingMexanik, on_leave: e.target.checked })} />
          🌴 {t('txk.onLeave')}
          <span className="text-[11px] text-white/40">— {t('txk.onLeaveHint')}</span>
        </label>
        <div className="space-y-1.5 mt-4">
          <label className="text-xs font-medium text-white/60">{t('field.username')}</label>
          <input autoComplete="off" name="rc-new-login" value={editingMexanik?.username || ''} onChange={(e) => setEditingMexanik({ ...editingMexanik, username: e.target.value })}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition focus:border-amber-500/50" />
          <p className="text-[10px] text-white/30">{t('addMexanik.loginHint')}</p>
        </div>
        <div className="space-y-1.5 mt-4">
          <label className="text-xs font-medium text-white/60">{t('editStation.passwordLabel')}</label>
          <input type="password" autoComplete="new-password" value={editingMexanik?.password || ''} onChange={(e) => setEditingMexanik({ ...editingMexanik, password: e.target.value })}
            placeholder={t('editStation.passwordPlaceholder')}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition focus:border-amber-500/50" />
          <p className="text-[10px] text-white/30">{t('editStation.passwordHint')}</p>
        </div>
        <div className="mt-5 flex gap-3">
          <button onClick={handleUpdateMexanik}
            className="rounded-xl login-cta brand-grad px-5 py-2.5 text-sm font-bold text-white transition-all hover:shadow-lg hover:shadow-indigo-500/30 active:scale-[0.98]">
            {t('common.save')}
          </button>
          <button onClick={() => { if (!confirmDiscard()) return; setIsDirty(false); setEditingMexanik(null); }}
            className="rounded-xl bg-white/10 px-5 py-2.5 text-sm font-medium text-white/70 transition hover:bg-white/20 hover:text-white">
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
