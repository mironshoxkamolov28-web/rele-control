/** Statistika kartochkasi: toza fon, katta raqam, rang faqat belgida — ko'zni charchatmaydi. */
export function StatCard({ label, value, gradient, icon, delay, onClick }) {
  const isClickable = !!onClick;
  const Tag = isClickable ? 'button' : 'div';
  return (
    <Tag onClick={onClick}
      className={`relative rounded-2xl ${gradient} p-4 sm:p-5 transition-colors duration-150 hover:bg-white/5 animate-slide-up w-full text-left ${isClickable ? 'cursor-pointer active:scale-[0.99]' : ''}`}
      style={{ animationDelay: `${delay}ms` }}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-semibold text-white/60 truncate">{label}</p>
        <span className="text-base flex-shrink-0">{icon}</span>
      </div>
      <p className="mt-2 text-[28px] sm:text-[34px] font-black leading-none tracking-tight text-white tabular-nums">{Number(value).toLocaleString('ru-RU')}</p>
      {isClickable && <p className="mt-2 text-xs font-semibold text-amber-400 hidden sm:block">Ko'rish →</p>}
    </Tag>
  );
}
