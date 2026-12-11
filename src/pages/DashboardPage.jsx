import { useMemo } from 'react';
import { StatCard } from '../components';

export default function DashboardPage({ t, stats, stationRelays, visibleStations, globalNameCounts, relays, getRelayStatusFromDate, setActiveNav, setFilterStatus, setSearchQuery, setViewStation }) {
  // O(n) — bir marta hisoblash, har bir stansiya uchun alohida filter emas
  const stationStats = useMemo(() => {
    const map = {};
    for (const r of relays) {
      if (!map[r.stationId]) map[r.stationId] = { count: 0, expired: 0 };
      map[r.stationId].count++;
      if (getRelayStatusFromDate(r.nextCheck) === 'red') map[r.stationId].expired++;
    }
    return map;
  }, [relays, getRelayStatusFromDate]);

  return (
    <div className="space-y-4 animate-fade-in">
      <DashboardHeader t={t} />

      {stats.expired > 0 && (
        <div className="flex items-center gap-3 rounded-2xl bg-red-500/10 border border-red-500/20 px-3 py-2.5 sm:px-4 animate-fade-in">
          <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl bg-red-500/20 text-base">⚠️</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-red-400">{t('dashboard.alertExpiredCount', stats.expired)}</p>
            <p className="text-xs text-white/50 truncate hidden sm:block">
              {stationRelays.filter((r) => r.status === 'red').slice(0, 3).map((r) => r.name).join(', ')}
              {stats.expired > 3 ? t('dashboard.alertMore', stats.expired - 3) : ''} {t('dashboard.alertAction')}
            </p>
          </div>
          <button onClick={() => { setActiveNav('relays'); setFilterStatus('red'); }}
            className="flex-shrink-0 rounded-lg bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-red-300 transition hover:bg-red-500/30">
            {t('dashboard.viewBtn')}
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <StatCard label={t('stat.total')} value={stats.total} gradient="glass" icon="⚡" delay={0}
          onClick={() => { setActiveNav('relays'); setFilterStatus('all'); }} />
        <StatCard label={t('stat.expired')} value={stats.expired} gradient="glass" icon="🔴" delay={100}
          onClick={() => { setActiveNav('relays'); setFilterStatus('red'); }} />
        <StatCard label={t('stat.warning')} value={stats.warning} gradient="glass" icon="🟡" delay={200}
          onClick={() => { setActiveNav('relays'); setFilterStatus('yellow'); }} />
        <StatCard label={t('stat.active')} value={stats.active} gradient="glass" icon="🟢" delay={300}
          onClick={() => { setActiveNav('relays'); setFilterStatus('green'); }} />
      </div>

      <div className="glass rounded-2xl p-3 sm:p-5">
        <h3 className="text-xs font-bold text-white/60 uppercase tracking-wider mb-2">{t('dashboard.byStation')}</h3>
        <div className="space-y-1">
          {visibleStations.map((s) => {
            const ss = stationStats[s.id] || { count: 0, expired: 0 };
            return (
              <button key={s.id} type="button" onClick={() => setViewStation(s.id)}
                style={{ touchAction: 'manipulation' }}
                className="flex w-full items-center gap-3 rounded-xl bg-white/5 px-3 py-2 text-left transition-colors duration-150 hover:bg-white/10 active:bg-white/15">
                <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-400 text-xs font-bold">
                  {s.name.charAt(0)}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-white truncate">{s.name}</p>
                </div>
                <div className="text-right flex-shrink-0">
                  <span className="text-sm font-bold text-white">{ss.count}</span>
                  {ss.expired > 0 && !/kip|zamena/i.test(s.name) && <span className="ml-1.5 text-xs text-red-400">({ss.expired}⚠)</span>}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {globalNameCounts.length > 0 && (
        <div className="glass rounded-2xl p-3 sm:p-5">
          <h3 className="text-xs font-bold text-white/60 uppercase tracking-wider mb-2">{t('stationView.byName')}</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5">
            {globalNameCounts.map((item) => (
              <button key={item.name} type="button"
                onClick={() => { setActiveNav('relays'); setFilterStatus('all'); setSearchQuery(item.name); }}
                className="flex items-center justify-between gap-1.5 rounded-xl bg-white/5 px-2.5 py-1.5 text-left transition hover:bg-white/10">
                <span className="text-xs text-white/70 truncate">{item.name}</span>
                <span className="flex-shrink-0 rounded bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.5 text-xs font-bold text-amber-400">{item.count}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const UZ_MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const RU_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** Oddiy sarlavha: sana va kun vaqtiga qarab salom (statistika takrorlanmaydi). */
function DashboardHeader({ t }) {
  const d = new Date();
  const h = d.getHours();
  const greet = h < 5 ? t('dash.hello.night') : h < 12 ? t('dash.hello.morning') : h < 18 ? t('dash.hello.day') : t('dash.hello.evening');
  let lang = 'uz';
  try { lang = localStorage.getItem('rc_lang') || 'uz'; } catch {}
  const date = lang === 'ru' ? `${d.getDate()} ${RU_MONTHS[d.getMonth()]} ${d.getFullYear()}` : `${d.getDate()}-${UZ_MONTHS[d.getMonth()]}, ${d.getFullYear()}`;
  return (
    <div>
      <p className="text-sm font-medium text-white/50">{date}</p>
      <h2 className="mt-0.5 text-2xl sm:text-[28px] font-black text-white">{greet}</h2>
    </div>
  );
}
