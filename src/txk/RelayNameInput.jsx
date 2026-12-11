import { useState, useMemo, useRef } from 'react';
import { suggestTypes, resolveType, periodLabel } from './relayTypes.js';

/**
 * Rele nomi maydoni: yozila boshlaganda ma'lumotnomadagi mos turlar chiqadi.
 * Ro'yxatdan tanlansa — to'g'ri nom yoziladi. Ma'lumotnomada yo'q nom bo'lsa — ogohlantirish ko'rinadi.
 */
export default function RelayNameInput({ t, value, onChange, types, typeIndex, counts, className, autoFocus }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const blurTimer = useRef(null);
  const list = useMemo(() => (open ? suggestTypes(value, types || [], counts) : []), [open, value, types, counts]);
  const resolved = useMemo(() => (value ? resolveType(value, typeIndex) : null), [value, typeIndex]);

  const pick = (type) => { onChange(type); setOpen(false); };
  const onKeyDown = (e) => {
    if (!list.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, list.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); pick(list[active].type); }
    else if (e.key === 'Escape') setOpen(false);
  };

  return (
    <div className="relative">
      <input value={value} autoFocus={autoFocus} autoComplete="off"
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onBlur={() => { blurTimer.current = setTimeout(() => setOpen(false), 150); }}
        onKeyDown={onKeyDown}
        className={className} />
      {open && list.length > 0 && (
        <div className="absolute z-40 mt-1 w-full overflow-hidden rounded-xl border border-white/10 bg-slate-900 shadow-2xl"
          onMouseDown={() => clearTimeout(blurTimer.current)}>
          {list.map((s, i) => (
            <button type="button" key={s.type} onMouseDown={(e) => { e.preventDefault(); pick(s.type); }}
              className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${i === active ? 'bg-amber-500/15 text-white' : 'text-white/80 hover:bg-white/5'}`}>
              <span className="font-mono font-semibold">{s.type}</span>
              <span className="flex items-center gap-2 text-[11px] text-white/40">
                {periodLabel(t, s) !== '—' ? <span>{periodLabel(t, s)}</span> : null}
                <span>{t('types.relayCount', s.count)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {value && resolved && (
        resolved.known
          ? (resolved.type !== value && <p className="mt-1 text-[11px] text-emerald-400">✓ {t('types.willSaveAs')} <span className="font-mono font-bold">{resolved.type}</span></p>)
          : <p className="mt-1 text-[11px] text-amber-400">⚠ {t('types.notInDirectory', resolved.type)}</p>
      )}
    </div>
  );
}
