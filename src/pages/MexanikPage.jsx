import { useState } from 'react';
import { LanguageToggle, ThemeToggle, MexanikStatsPanel } from '../components';
import WorkerTasks from '../txk/WorkerTasks.jsx';

const TABS = [
  { id: 'tasks', labelKey: 'txk.w.tabTasks', icon: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4' },
  { id: 'stats', labelKey: 'txk.w.tabStats', icon: 'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z' },
  { id: 'menu', labelKey: 'worker.menu', icon: 'M4 6h16M4 12h16M4 18h16' },
];

/** Ishchi (mexanik) ilovasi: telefon uchun — katta tugmalar, pastda suzuvchi menyu, "Chiqish" doim ko'rinadi. */
export default function MexanikPage({
  auth, onSessionExpired,
  lang, cycleLang, theme, toggleTheme, t,
  viewMexanikData, viewMexanikRelays,
  viewMexanikThisMonthRelays, thisMonthKey,
  viewMexanikMonthCounts, viewMexanikMonth, setViewMexanikMonth,
  viewMexanikMonthRelays, getStationName,
  exportMexanikMonthPDF, handleLogout,
}) {
  // Kirganda doim "Topshiriqlar" ochiladi (Menyu eslab qolinmaydi — aks holda reja ko'rinmay qoladi)
  const [tab, setTab] = useState('tasks');
  const chooseTab = (k) => { setTab(k); window.scrollTo(0, 0); };
  const name = viewMexanikData?.name || auth?.name || '';
  const role = viewMexanikData?.lavozim ? t(`txk.role.${viewMexanikData.lavozim}`) : '';
  const sex = viewMexanikData?.sex ? t(`sex.${viewMexanikData.sex}`) : '';

  return (
    <div className="worker-app bg-slate-950 text-slate-100 min-h-screen min-h-[100dvh] font-sans">
      <main className="mx-auto max-w-2xl px-3 sm:px-4 pt-3 sm:pt-5 space-y-4" style={{ paddingBottom: 'calc(110px + env(safe-area-inset-bottom, 0px))' }}>
        {tab === 'tasks' && auth && (
          <WorkerTasks t={t} lang={lang} auth={auth} onSessionExpired={onSessionExpired} workerName={name} roleLabel={role} sexLabel={sex} />
        )}

        {tab === 'stats' && (
          <>
            <div className="flex items-center justify-between gap-3 pt-1">
              <div>
                <h2 className="text-2xl font-black text-white">{t('txk.w.tabStats')}</h2>
                <p className="text-sm text-white/50">{t('mexanikView.subtitle')}</p>
              </div>
              {viewMexanikRelays.length > 0 && (
                <button onClick={exportMexanikMonthPDF}
                  className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-red-400">{t('common.pdfExport')}</button>
              )}
            </div>
            <MexanikStatsPanel t={t} lang={lang} relays={viewMexanikRelays} thisMonthRelays={viewMexanikThisMonthRelays}
              thisMonthKey={thisMonthKey} monthCounts={viewMexanikMonthCounts} selectedMonth={viewMexanikMonth}
              onSelectMonth={setViewMexanikMonth} monthRelays={viewMexanikMonthRelays} getStationName={getStationName} />
          </>
        )}

        {tab === 'menu' && (
          <div className="space-y-3 pt-1">
            <div className="glass flex items-center gap-4 rounded-3xl p-4">
              <span className="brand-grad grid h-14 w-14 flex-shrink-0 place-items-center rounded-2xl text-xl font-black text-white">{name.charAt(0).toUpperCase()}</span>
              <div className="min-w-0">
                <p className="truncate text-lg font-black text-white">{name}</p>
                <p className="text-sm text-white/50">{[role, sex].filter(Boolean).join(' · ')}</p>
              </div>
            </div>
            <div className="glass divide-y divide-white/5 rounded-3xl">
              <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                <span className="text-[15px] font-semibold text-white">{t('worker.language')}</span>
                <LanguageToggle lang={lang} onCycle={cycleLang} />
              </div>
              <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                <span className="text-[15px] font-semibold text-white">{t('worker.theme')}</span>
                <ThemeToggle theme={theme} onToggle={toggleTheme} t={t} />
              </div>
            </div>
            <button onClick={handleLogout}
              className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl border border-red-500/30 bg-red-500/10 text-base font-extrabold text-red-400 active:scale-[0.99]">
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
              {t('sidebar.logout')}
            </button>
            <p className="pt-2 text-center text-xs text-white/30">RELE CONTROL</p>
          </div>
        )}
      </main>

      {/* Pastda suzuvchi menyu */}
      <nav className="worker-tabbar fixed inset-x-3 z-40 mx-auto grid max-w-md grid-cols-3 rounded-[22px]"
        style={{ bottom: 'calc(12px + env(safe-area-inset-bottom, 0px))' }}>
        {TABS.map((x) => (
          <button key={x.id} onClick={() => chooseTab(x.id)}
            className={`flex flex-col items-center justify-center gap-1 py-2.5 text-[12px] font-bold ${tab === x.id ? 'text-amber-400' : 'text-white/50'}`}
            style={{ minHeight: 62 }}>
            <span className={`grid h-9 w-14 place-items-center rounded-2xl ${tab === x.id ? 'bg-amber-500/15' : ''}`}>
              <svg className="h-[22px] w-[22px]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={tab === x.id ? 2.3 : 1.9}>
                <path strokeLinecap="round" strokeLinejoin="round" d={x.icon} />
              </svg>
            </span>
            {t(x.labelKey)}
          </button>
        ))}
      </nav>
    </div>
  );
}
