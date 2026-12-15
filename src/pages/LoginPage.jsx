import { LanguageToggle, ThemeToggle } from '../components';

/** Harakatlanuvchi rele sxemasi (kirish sahifasi bezagi) — yengil SVG, telefonni sekinlashtirmaydi. */
function RelayCircuit() {
  return (
    <svg className="login-circuit w-full max-w-[520px]" viewBox="0 0 520 150" aria-hidden="true">
      <path d="M20 75 H150" /><path d="M230 75 H330" /><path d="M410 75 H500" /><path d="M190 40 V20 H370 V40" />
      <rect x="150" y="45" width="80" height="60" rx="12" /><text x="166" y="80">ТШ-65</text>
      <rect x="330" y="45" width="80" height="60" rx="12" /><text x="342" y="80">ДСШ-12</text>
      <circle className="dot" cx="20" cy="75" r="6" /><circle className="dot" cx="500" cy="75" r="6" style={{ animationDelay: '.7s' }} />
    </svg>
  );
}

const fieldCls = 'w-full h-12 rounded-xl border border-white/10 bg-white/5 px-4 text-[15px] text-white outline-none transition focus:border-amber-500/50 focus:bg-white/10';

export default function LoginPage({
  lang, cycleLang, theme, toggleTheme, t,
  relays, stations, mexaniklar,
  loginStation, setLoginStation,
  loginUsername, setLoginUsername,
  loginPassword, setLoginPassword,
  showLoginPassword, setShowLoginPassword,
  loginError, handleLogin,
  loginLoading,
}) {
  const stationCount = Math.max(0, stations.filter((s) => s.id !== 'admin').length);
  return (
    <div className="bg-slate-950 text-slate-100 min-h-screen min-h-[100dvh] font-sans">
      <div className="fixed top-4 right-4 z-10 flex gap-2">
        <LanguageToggle lang={lang} onCycle={cycleLang} />
        <ThemeToggle theme={theme} onToggle={toggleTheme} t={t} />
      </div>

      <div className="flex min-h-screen min-h-[100dvh] items-center justify-center p-3 sm:p-6">
        <div className="login-shell w-full max-w-6xl grid lg:grid-cols-[1.15fr,1fr] overflow-hidden rounded-[28px] animate-fade-in">
          {/* Chap: gradientli tanishtiruv */}
          <section className="login-hero brand-grad relative overflow-hidden px-6 py-8 sm:p-10 lg:p-12 text-white flex flex-col justify-between gap-8">
            <div className="relative z-10">
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-2xl border border-white/40 bg-white/15 text-lg font-black">R</span>
                <span className="text-sm font-black tracking-[0.18em]">RELE CONTROL</span>
              </div>
              <h1 className="mt-7 text-[30px] sm:text-[40px] lg:text-[46px] font-black leading-[1.05] tracking-tight">
                {t('login.heroLine1')} {t('login.heroLine2')} {t('login.heroLine3')}
              </h1>
              <p className="mt-3 max-w-md text-[15px] sm:text-base text-white/85">{t('login.heroDesc')}</p>
              <div className="mt-6 hidden sm:block"><RelayCircuit /></div>
            </div>
            <div className="relative z-10 flex flex-wrap gap-3">
              <div className="rounded-2xl border border-white/25 bg-white/15 px-4 py-3">
                <p className="text-2xl font-black">{relays.length.toLocaleString('ru-RU')}</p>
                <p className="text-xs text-white/80">{t('login.statTotalRelay')}</p>
              </div>
              <div className="rounded-2xl border border-white/25 bg-white/15 px-4 py-3">
                <p className="text-2xl font-black">{stationCount}</p>
                <p className="text-xs text-white/80">{t('login.statStations')}</p>
              </div>
              <div className="rounded-2xl border border-white/25 bg-white/15 px-4 py-3">
                <p className="text-2xl font-black">{mexaniklar.length}</p>
                <p className="text-xs text-white/80">{t('nav.mexaniklar')}</p>
              </div>
            </div>
          </section>

          {/* O'ng: kirish formasi */}
          <section className="login-form glass flex flex-col justify-center px-6 py-8 sm:p-10 lg:p-12">
            <h2 className="text-2xl sm:text-[28px] font-black text-white tracking-tight">{t('login.title')} 👋</h2>
            <p className="mt-1 mb-7 text-sm text-white/50">{t('login.subtitle')}</p>
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-white/60">{t('common.station')}</label>
                <select value={loginStation} onChange={(e) => setLoginStation(e.target.value)} className={fieldCls}>
                  <optgroup label={t('nav.stations')}>
                    {stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </optgroup>
                  {mexaniklar.filter((m) => m.username).length > 0 && (
                    <optgroup label={t('nav.mexaniklar')}>
                      {mexaniklar.filter((m) => m.username).map((m) => (
                        <option key={m.id} value={`mexanik:${m.id}`}>{m.name}</option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label={t('txk.o.title')}>
                    <option value="observer">{t('txk.o.login')}</option>
                  </optgroup>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-white/60">{t('login.username')}</label>
                <input type="text" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={loginUsername} onChange={(e) => setLoginUsername(e.target.value)} className={fieldCls} />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-white/60">{t('login.password')}</label>
                <div className="relative">
                  <input type={showLoginPassword ? 'text' : 'password'} autoComplete="current-password" value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)} className={`${fieldCls} pr-12`} />
                  <button type="button" onClick={() => setShowLoginPassword((v) => !v)} aria-label="parol"
                    className="absolute right-1 top-1/2 -translate-y-1/2 grid h-10 w-10 place-items-center rounded-lg text-white/40 hover:text-white/80">
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      {showLoginPassword
                        ? <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                        : <><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></>}
                    </svg>
                  </button>
                </div>
              </div>
              {loginError && <div className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">{loginError}</div>}
              <button type="submit" disabled={loginLoading}
                className="login-cta brand-grad mt-2 h-[52px] w-full rounded-2xl text-base font-extrabold text-white transition active:scale-[0.99] disabled:opacity-60">
                {loginLoading ? t('common.loading') : `${t('login.submit')} →`}
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
