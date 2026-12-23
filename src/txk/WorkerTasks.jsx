import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import QRCode from 'qrcode';
import { QRCodeSVG } from 'qrcode.react';
import { Modal } from '../components';
import { formatMonth } from '../i18n.js';
import { qrUrl } from '../relayHelpers.js';
import { TYPE_ROLES, fmtDuration } from './relayTypes.js';
import {
  loadWorkerData, cachedWorkerData, queueRepair, queueClose, flushWorkerQueue, pendingCount,
  todayISO, monthKey, isPlombir, RESULTS,
} from './api.js';

const SHOW_MEASURED = false;
import { inputCls, btnPrimary, btnGhost } from './components.jsx';

const REFRESH_MS = 60 * 1000; // TZ: ishchi yangi topshiriqni 1 daqiqa ichida ko'radi

async function downloadQR(relayId, num, type) {
  // QR + ostida rele turi va zavod raqami (yopishtirishda qaysi relega tegishli ekani ko'rinsin)
  const qr = document.createElement('canvas');
  await QRCode.toCanvas(qr, qrUrl({ id: relayId }), { width: 400, margin: 2, errorCorrectionLevel: 'H' });
  const label = [type, num ? `№ ${num}` : ''].filter(Boolean).join('   ');
  const canvas = document.createElement('canvas');
  canvas.width = 400; canvas.height = label ? 460 : 400;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(qr, 0, 0);
  if (label) { ctx.fillStyle = '#000000'; ctx.font = 'bold 26px Arial, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(label, 200, 435); }
  const a = document.createElement('a');
  a.download = `QR-${num || relayId}.png`;
  a.href = canvas.toDataURL('image/png');
  a.click();
}

export default function WorkerTasks({ t, lang, auth, onSessionExpired, workerName, roleLabel, sexLabel }) {
  const [data, setData] = useState(() => cachedWorkerData(auth));
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  const [notice, setNotice] = useState(null);
  const [pending, setPending] = useState(() => pendingCount(auth.id));
  const [openQuota, setOpenQuota] = useState(null);
  const [search, setSearch] = useState('');
  const [repairTarget, setRepairTarget] = useState(null); // { relay, quota }
  const [closeTarget, setCloseTarget] = useState(null);   // { job } | { relay, quota }
  const [qrAfterClose, setQrAfterClose] = useState(null);  // yopilgandan keyin: { id, num, type, stativ }
  const syncing = useRef(false);
  const expiredRef = useRef(onSessionExpired); expiredRef.current = onSessionExpired;
  const tRef = useRef(t); tRef.current = t;

  const sync = useCallback(async () => {
    if (syncing.current) return;
    syncing.current = true;
    setLoading(true);
    try {
      const res = await flushWorkerQueue(auth);
      if (res.sessionExpired) { expiredRef.current(); return; }
      if (res.rejected.length) {
        const reasons = [...new Set(res.rejected.map((r) => tRef.current(`txk.err.${r.error}`)))].join('; ');
        setNotice({ type: 'warn', text: `${tRef.current('txk.w.rejected')} ${reasons}` });
      } else if (res.sent) setNotice({ type: 'ok', text: tRef.current('txk.w.synced', res.sent) });
      setData(await loadWorkerData(auth));
      setOffline(false);
    } catch (e) {
      if (e.txk === 'SESSION_EXPIRED') { expiredRef.current(); return; }
      setOffline(true);
      setData(cachedWorkerData(auth));
    } finally {
      setPending(pendingCount(auth.id));
      setLoading(false);
      syncing.current = false;
    }
  }, [auth.id, auth.txkToken]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    sync();
    const timer = setInterval(sync, REFRESH_MS);
    window.addEventListener('online', sync);
    return () => { clearInterval(timer); window.removeEventListener('online', sync); };
  }, [sync]);

  const afterQueue = () => {
    setData(cachedWorkerData(auth));
    setPending(pendingCount(auth.id));
    sync();
  };

  const plombir = isPlombir(data.lavozim);
  const cardOf = useMemo(() => new Map((data.types || []).map((x) => [x.type, x])), [data.types]);
  /** Kartasida pravaplombir yo'q tur — ta'mirlovchining o'zi tekshirib yopadi. */
  const selfClose = useCallback((type) => !plombir && !!cardOf.get(type) && !(cardOf.get(type).roles || []).includes('pravaplombir'), [plombir, cardOf]);
  const today = todayISO();

  // Kvota bo'yicha bajarilgani: ta'mirlovchi — o'zi topshirganlari; pravaplombir — o'zi yopgan o'z relelari
  const quotas = useMemo(() => data.quotas.map((q) => {
    const mine = data.jobs.filter((j) => j.plan_id === q.plan_id && j.relay_type === q.relay_type
      && (plombir ? (j.plombir_id === auth.id && j.status === 'closed')
        : (j.repairer_id === auth.id || (!j.repairer_id && j.plombir_id === auth.id && j.status === 'closed'))));
    const done = mine.length;
    const waiting = plombir ? 0 : mine.filter((j) => j.status === 'repaired').length;
    return { ...q, done, waiting, overdue: q.due_date && q.due_date < today && done < q.quantity };
  }), [data, plombir, auth.id, today]);

  const incoming = useMemo(() => data.jobs.filter((j) => j.plombir_id === auth.id && j.repairer_id && j.status === 'repaired')
    .sort((a, b) => (a.repaired_at || '').localeCompare(b.repaired_at || '')), [data.jobs, auth.id]);
  const history = useMemo(() => data.jobs.filter((j) => (plombir ? j.status === 'closed' && j.plombir_id === auth.id
    : j.repairer_id === auth.id || (!j.repairer_id && j.plombir_id === auth.id)))
    .slice(0, 40), [data.jobs, plombir, auth.id]);

  const takenIn = useCallback((relay, planId) => (relay.taken_plans || []).includes(planId)
    || data.jobs.some((j) => j.relay_id === relay.id && j.plan_id === planId), [data.jobs]);

  if (!auth.txkToken) {
    return <div className="glass rounded-2xl p-6 text-center text-amber-400 text-sm">{t('txk.w.relogin')}</div>;
  }

  const totals = quotas.reduce((s, q) => ({ quantity: s.quantity + q.quantity, done: s.done + q.done }), { quantity: 0, done: 0 });

  return (
    <div className="space-y-4">
      {/* Gradientli bosh blok: ism, lavozim, bajarilish halqasi */}
      <section className="worker-hero brand-grad relative overflow-hidden rounded-[28px] p-5 text-white">
        <div className="relative z-10 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-white/80">{[roleLabel || t(`txk.role.${data.lavozim || 'pravaplombir'}`), sexLabel].filter(Boolean).join(' · ')}</p>
            <h2 className="mt-0.5 truncate text-[22px] font-black leading-tight">{workerName}</h2>
          </div>
          <ProgressRing done={totals.done} total={totals.quantity} />
        </div>
        <div className="relative z-10 mt-4 flex flex-wrap gap-2">
          <span className="rounded-full border border-white/25 bg-white/15 px-3 py-1.5 text-[13px] font-bold">✓ {totals.done} {(plombir ? t('txk.w.closed') : t('txk.w.repaired')).toLowerCase()}</span>
          {plombir
            ? <span className="rounded-full border border-white/25 bg-white/15 px-3 py-1.5 text-[13px] font-bold">⏳ {incoming.length} {t('txk.w.incoming').toLowerCase()}</span>
            : <span className="rounded-full border border-white/25 bg-white/15 px-3 py-1.5 text-[13px] font-bold">⏳ {quotas.reduce((s2, q) => s2 + q.waiting, 0)} {t('txk.w.atPlombir').toLowerCase()}</span>}
          <button onClick={sync} disabled={loading}
            className="ml-auto flex items-center gap-1.5 rounded-full border border-white/25 bg-white/15 px-3 py-1.5 text-[13px] font-bold">
            <svg className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}><path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
            {t('txk.w.refresh')}
          </button>
        </div>
      </section>

      {offline && <Banner cls="bg-amber-500/10 border-amber-500/20 text-amber-400">{t('txk.w.offlineCache')}</Banner>}
      {pending > 0 && <Banner cls="bg-sky-500/10 border-sky-500/20 text-sky-400">{t('txk.w.pendingCount', pending)}</Banner>}
      {notice && (
        <Banner cls={notice.type === 'warn' ? 'bg-orange-500/10 border-orange-500/20 text-orange-400' : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'}
          onClose={() => setNotice(null)}>{notice.text}</Banner>
      )}

      {/* Pravaplombir: menga topshirilgan */}
      {plombir && (
        <section className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-violet-400">{t('txk.w.incoming')} · {incoming.length}</h3>
          {incoming.length === 0 ? (
            <div className="glass rounded-2xl p-6 text-center text-sm text-white/40">{t('txk.w.noIncoming')}</div>
          ) : (
            <div className="glass rounded-2xl divide-y divide-white/5">
              {incoming.map((j) => (
                <div key={j.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-white"><span className="font-mono font-bold">№ {j.relay_num}</span> <span className="text-white/50">· {j.relay_type}</span></p>
                    <p className="text-[11px] text-white/40">🔧 {j.repairer_name || j.repairer_id} · {j.repaired_at ? new Date(j.repaired_at).toLocaleString() : ''}</p>
                    {j.repair_comment && <p className="text-xs text-white/60">{j.repair_comment}</p>}
                  </div>
                  {j._pending
                    ? <span className="text-[11px] text-sky-400">⏳</span>
                    : <button onClick={() => setCloseTarget({ job: j })} className="rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-400 hover:bg-emerald-500/25">{t('txk.w.closeBtn')}</button>}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Mening rejam */}
      <section className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-white/50">{plombir ? t('txk.w.myOwnPlan') : t('txk.w.myPlan')}</h3>
        {quotas.length === 0 && <div className="glass rounded-2xl p-6 text-center text-sm text-white/40">{t('txk.noTasks')}</div>}
        {quotas.map((q) => {
          const open = openQuota === q.id;
          const pct = Math.min(100, Math.round((q.done / q.quantity) * 100));
          const kip = data.kip_relays.filter((r) => r.relay_type === q.relay_type);
          const s = search.trim().toLowerCase();
          const kipVisible = s ? kip.filter((r) => (r.num || '').toLowerCase().includes(s) || (r.stativ || '').toLowerCase().includes(s)) : kip;
          return (
            <div key={q.id} className={`glass rounded-2xl overflow-hidden ${q.overdue ? 'ring-1 ring-red-500/30' : ''}`}>
              <button className="w-full px-4 py-3 text-left space-y-2" onClick={() => { setOpenQuota(open ? null : q.id); setSearch(''); }}>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-base font-bold text-white truncate">{q.relay_type}</p>
                    <p className="text-[11px] text-white/40">
                      {formatMonth(monthKey(q.year, q.month), lang)}
                      {q.due_date && <> · {t('txk.col.due')}: <span className={q.overdue ? 'text-red-400 font-semibold' : ''}>{q.due_date}</span></>}
                    </p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-xl font-black text-white">{q.done}<span className="text-white/40 text-sm font-semibold"> / {q.quantity}</span></p>
                    {q.waiting > 0 && <p className="text-[11px] text-violet-400">{t('txk.w.atPlombirN', q.waiting)}</p>}
                  </div>
                </div>
                <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                  <div className={`h-full rounded-full ${pct >= 100 ? 'bg-emerald-400' : 'bg-amber-400'}`} style={{ width: `${pct}%` }} />
                </div>
              </button>
              {open && (
                <div className="border-t border-white/5 px-4 py-3 space-y-2">
                  <p className="text-xs text-white/50">{t(plombir ? 'txk.w.pickHintPlombir' : 'txk.w.pickHint', kip.length)}</p>
                  {kip.length > 6 && <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('txk.w.searchNum')} className={inputCls} />}
                  {kip.length === 0 && <p className="text-sm text-amber-400">{t('txk.w.noKip')}</p>}
                  <div className="max-h-96 overflow-y-auto space-y-1">
                    {kipVisible.map((r) => {
                      const taken = takenIn(r, q.plan_id);
                      return (
                        <div key={r.id} className={`flex items-center gap-3 rounded-xl px-3 py-2 ${taken ? 'opacity-40' : 'bg-white/5'}`}>
                          <div className="min-w-0 flex-1">
                            <p className="font-mono text-sm text-white">№ {r.num}</p>
                            <p className="text-[11px] text-white/40">{r.stativ ? `${t('table.stativ')}: ${r.stativ} · ` : ''}{t('field.lastCheck')}: {r.last_check || '—'}</p>
                          </div>
                          {taken ? <span className="text-[11px] text-white/50">✓ {t('txk.w.inWork')}</span>
                            : (plombir || selfClose(q.relay_type))
                              ? <button onClick={() => setCloseTarget({ relay: r, quota: q })} className="rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-400 hover:bg-emerald-500/25">{t('txk.w.closeBtn')}</button>
                              : <button onClick={() => setRepairTarget({ relay: r, quota: q })} className="rounded-lg bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-400 hover:bg-amber-500/25">{t('txk.w.repairBtn')}</button>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>

      {/* Tarix */}
      {history.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-white/50">{plombir ? t('txk.w.closedList') : t('txk.w.handedList')}</h3>
          <div className="glass rounded-2xl divide-y divide-white/5">
            {history.map((j) => (
              <div key={j.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-white truncate"><span className="font-mono">№ {j.relay_num}</span> <span className="text-white/40">· {j.relay_type}</span></p>
                  <p className="text-[11px] text-white/40">
                    {plombir
                      ? <>{j.repairer_name ? `🔧 ${j.repairer_name} · ` : ''}{j.closed_at ? new Date(j.closed_at).toLocaleString() : ''}</>
                      : <>→ {j.plombir_name || j.plombir_id} · {j.status === 'closed' ? <span className="text-emerald-400">{t('txk.w.closedBy')}</span> : <span className="text-violet-400">{t('txk.w.atPlombir')}</span>}</>}
                    {j._pending && <span className="ml-2 text-sky-400">⏳ {t('txk.w.pending')}</span>}
                  </p>
                </div>
                {j.result && <span className={`text-[11px] font-semibold ${j.result === 'faulty' ? 'text-red-400' : 'text-emerald-400'}`}>{t(`txk.result.${j.result}`)}</span>}
                {j.status === 'closed' && j.plombir_id === auth.id && (
                  <button onClick={() => downloadQR(j.relay_id, j.relay_num, j.relay_type)} className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-semibold text-white/70 hover:bg-white/20">QR</button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {repairTarget && (
        <RepairModal t={t} relay={repairTarget.relay} card={cardOf.get(repairTarget.relay.relay_type)} plombirs={data.plombirs} onClose={() => setRepairTarget(null)}
          onSubmit={({ plombirId, comment }) => {
            queueRepair(auth, { planId: repairTarget.quota.plan_id, relayId: repairTarget.relay.id, plombirId, comment });
            setRepairTarget(null); afterQueue();
          }} />
      )}
      {closeTarget && (
        <CloseModal t={t}
          relay={closeTarget.job
            ? { id: closeTarget.job.relay_id, num: closeTarget.job.relay_num, stativ: closeTarget.job.relay_stativ, relay_type: closeTarget.job.relay_type, joylashuv: closeTarget.job.relay_joylashuv }
            : closeTarget.relay}
          card={cardOf.get(closeTarget.job ? closeTarget.job.relay_type : closeTarget.relay.relay_type)}
          repairer={closeTarget.job?.repairer_name}
          onClose={() => setCloseTarget(null)}
          onSubmit={(p) => {
            queueClose(auth, closeTarget.job
              ? { jobId: closeTarget.job.id, ...p }
              : { planId: closeTarget.quota.plan_id, relayId: closeTarget.relay.id, ...p });
            const r = closeTarget.job
              ? { id: closeTarget.job.relay_id, num: closeTarget.job.relay_num, stativ: closeTarget.job.relay_stativ, type: closeTarget.job.relay_type }
              : { id: closeTarget.relay.id, num: closeTarget.relay.num, stativ: closeTarget.relay.stativ, type: closeTarget.relay.relay_type };
            // Yopilgan zahoti shu relening QR kodi (eski yopishqoq eskirgan bo'lsa — yangisini chop etish uchun)
            setQrAfterClose({ ...r, num: p.num || r.num, stativ: p.stativ || r.stativ });
            setCloseTarget(null); afterQueue();
          }} />
      )}
      {qrAfterClose && <QrAfterCloseModal t={t} relay={qrAfterClose} onClose={() => setQrAfterClose(null)} />}
    </div>
  );
}

function Counter({ label, value, cls }) {
  return (
    <div className="glass rounded-xl px-3 py-2">
      <p className={`text-2xl font-black ${value ? cls : 'text-white/30'}`}>{value}</p>
      <p className="text-[10px] text-white/40 truncate">{label}</p>
    </div>
  );
}

function Banner({ cls, children, onClose }) {
  return (
    <div className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-sm ${cls}`}>
      <span>{children}</span>
      {onClose && <button onClick={onClose} className="opacity-60 hover:opacity-100">✕</button>}
    </div>
  );
}

/** Kartadagi me'yoriy vaqt (faqat ma'lumot uchun). */
function NormsInfo({ t, card }) {
  const items = TYPE_ROLES.filter((r) => Number(card?.norms?.[r]) > 0);
  if (!items.length) return null;
  return (
    <p className="rounded-xl bg-white/5 px-3 py-2 text-xs text-white/70">
      ⏱ <span className="font-semibold text-white/60">{t('types.norms')}:</span>{' '}
      {items.map((r) => `${t(`txk.role.${r}`)} ${fmtDuration(t, card.norms[r], true)}`).join(' · ')}
    </p>
  );
}

function RepairModal({ t, relay, card, plombirs, onClose, onSubmit }) {
  const [plombirId, setPlombirId] = useState(() => { try { return localStorage.getItem('rc_txk_last_plombir') || ''; } catch { return ''; } });
  const [comment, setComment] = useState('');
  const valid = plombirs.some((p) => p.id === plombirId);
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-md">
      <form className="glass rounded-2xl p-6 space-y-4" onSubmit={(e) => {
        e.preventDefault(); if (!valid) return;
        try { localStorage.setItem('rc_txk_last_plombir', plombirId); } catch {}
        onSubmit({ plombirId, comment: comment.trim() });
      }}>
        <div>
          <h3 className="text-lg font-bold text-white">{t('txk.w.repairTitle')}</h3>
          <p className="text-sm text-white/50"><span className="font-mono text-white">№ {relay.num}</span> · {relay.relay_type}</p>
        </div>
        <NormsInfo t={t} card={card} />
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('txk.w.handTo')} *</label>
          {plombirs.length === 0 ? <p className="text-sm text-amber-400">{t('txk.w.noPlombirs')}</p> : (
            <select value={valid ? plombirId : ''} onChange={(e) => setPlombirId(e.target.value)} className={inputCls}>
              <option value="">{t('txk.selectWorker')}</option>
              {plombirs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('txk.w.repairComment')}</label>
          <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} className={inputCls} />
        </div>
        <div className="flex justify-end gap-3">
          <button type="button" className={btnGhost} onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" disabled={!valid} className={btnPrimary}>{t('txk.w.handOver')}</button>
        </div>
      </form>
    </Modal>
  );
}

function QrAfterCloseModal({ t, relay, onClose }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-sm">
      <div className="glass rounded-2xl p-6 text-center space-y-4">
        <div>
          <p className="text-sm font-semibold text-emerald-400">✓ {t('txk.w.qrClosed')}</p>
          <h3 className="mt-1 text-lg font-bold text-white">{t('txk.w.qrTitle')}</h3>
          <p className="font-mono text-sm text-white/70">{relay.type} · № {relay.num || '—'}{relay.stativ ? ` · ${relay.stativ}` : ''}</p>
        </div>
        <div className="mx-auto w-fit rounded-xl bg-white p-3">
          <QRCodeSVG value={qrUrl({ id: relay.id })} size={200} level="H" />
        </div>
        <p className="text-xs text-white/50">{t('txk.w.qrHint')}</p>
        <div className="grid grid-cols-2 gap-3">
          <button type="button" className={btnGhost} onClick={onClose}>{t('txk.w.qrSkip')}</button>
          <button type="button" className={btnPrimary} disabled={busy}
            onClick={async () => { setBusy(true); try { await downloadQR(relay.id, relay.num, relay.type); } finally { setBusy(false); } onClose(); }}>
            ⬇ {t('txk.w.qrDownload')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function CloseModal({ t, relay, card, repairer, onClose, onSubmit }) {
  const needLoc = card?.period_mode === 'location';
  const [joylashuv, setJoylashuv] = useState(relay.joylashuv || '');
  // Hozircha faqat "Yaroqli" (Nosoz/Sozlandi keyinroq qaytariladi — RESULTS da saqlangan)
  const [result, setResult] = useState('ok');
  const [measured, setMeasured] = useState('');
  const [comment, setComment] = useState('');
  const [num, setNum] = useState(relay.num || '');
  const [stativ, setStativ] = useState(relay.stativ || '');
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-md">
      <form className="glass rounded-2xl p-6 space-y-4" onSubmit={(e) => {
        e.preventDefault(); if (!result || !num.trim() || (needLoc && !joylashuv)) return;
        onSubmit({
          result, measured: measured.trim(), comment: comment.trim(),
          num: num.trim() !== (relay.num || '') ? num.trim() : null,
          stativ: stativ.trim() !== (relay.stativ || '') ? stativ.trim() : null,
          joylashuv: needLoc ? joylashuv : null,
        });
      }}>
        <div>
          <h3 className="text-lg font-bold text-white">{t('txk.w.closeTitle')}</h3>
          <p className="text-sm text-white/50">{relay.relay_type}{repairer ? ` · 🔧 ${repairer}` : ''}</p>
        </div>
        <NormsInfo t={t} card={card} />
        {card?.specs?.length > 0 && (
          <details className="rounded-xl bg-white/5 px-3 py-2" open>
            <summary className="cursor-pointer text-xs font-semibold text-white/60">{t('txk.w.specs')}</summary>
            <dl className="mt-2 grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-xs">
              {card.specs.map((sp, i) => (
                <div key={i} className="contents"><dt className="text-white/45">{sp.k}</dt><dd className="text-white/85">{sp.v}</dd></div>
              ))}
            </dl>
          </details>
        )}
        {needLoc && (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-amber-400">{t('txk.w.joylashuvRequired')} *</label>
            <div className="grid grid-cols-2 gap-2">
              {['stansiya', 'peregon'].map((x) => (
                <button type="button" key={x} onClick={() => setJoylashuv(x)}
                  className={`rounded-xl border px-2 py-2.5 text-sm font-semibold ${joylashuv === x ? 'border-amber-500/60 bg-amber-500/15 text-white' : 'border-white/10 bg-white/5 text-white/60'}`}>
                  {t(`types.loc.${x}`)}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60">{t('field.factoryNum')} *</label>
            <input value={num} onChange={(e) => setNum(e.target.value)} className={`${inputCls} font-mono`} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60">{t('table.stativ')}</label>
            <input value={stativ} onChange={(e) => setStativ(e.target.value)} className={inputCls} />
          </div>
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('txk.result')} *</label>
          <div className="grid grid-cols-1 gap-2">
            {RESULTS.filter((r) => r === 'ok').map((r) => (
              <button type="button" key={r} onClick={() => setResult(r)}
                className={`rounded-xl border px-2 py-3 text-sm font-semibold transition ${result === r
                  ? (r === 'faulty' ? 'border-red-500/60 bg-red-500/15 text-red-300' : 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300')
                  : 'border-white/10 bg-white/5 text-white/60 hover:bg-white/10'}`}>
                {t(`txk.result.${r}`)}
              </button>
            ))}
          </div>
        </div>
        {/* O'lchangan qiymatlar — hozircha yashirilgan, keyin jadval ko'rinishida qo'shiladi */}
        {SHOW_MEASURED && (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60">{t('txk.measured')}</label>
            <input value={measured} onChange={(e) => setMeasured(e.target.value)} className={inputCls} />
          </div>
        )}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('txk.comment')}</label>
          <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} className={inputCls} />
        </div>
        <p className="text-[11px] text-white/40">{t('txk.w.closeHint')}</p>
        <div className="flex justify-end gap-3">
          <button type="button" className={btnGhost} onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" disabled={!result || !num.trim() || (needLoc && !joylashuv)} className={btnPrimary}>{t('txk.w.closeBtn')}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Bajarilish halqasi (masalan 5/17). */
function ProgressRing({ done, total }) {
  const pct = total ? Math.min(100, (done / total) * 100) : 0;
  const r = 17; const c = 2 * Math.PI * r;
  return (
    <div className="relative h-[78px] w-[78px] flex-shrink-0">
      <svg width="78" height="78" viewBox="0 0 42 42" className="-rotate-90">
        <circle cx="21" cy="21" r={r} fill="none" stroke="rgba(255,255,255,.25)" strokeWidth="4" />
        <circle cx="21" cy="21" r={r} fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * c} ${c}`} style={{ transition: 'stroke-dasharray .6s ease' }} />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-[15px] font-black">{done}/{total}</span>
    </div>
  );
}
