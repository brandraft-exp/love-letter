import { cardByRank, type Rank } from '@love-letter/engine';
import './card.css';

export type CardSize = 'sm' | 'md' | 'lg';

/** Default widths. Everything inside a card scales from --card-w, which a layout may override in CSS. */
const SIZES: Record<CardSize, string> = { sm: '60px', md: '120px', lg: '190px' };

const srcset = (id: string) => `/cards/${id}-240.webp 240w, /cards/${id}-480.webp 480w, /cards/${id}-960.webp 960w`;

export function Card({ rank, size = 'md', selected, disabled, dim, onClick, title, className = '' }: {
  rank: Rank; size?: CardSize; selected?: boolean; disabled?: boolean; dim?: boolean;
  onClick?: () => void; title?: string; className?: string;
}) {
  const c = cardByRank(rank);
  const cls = ['card', `card-${size}`, selected ? 'is-selected' : '', disabled ? 'is-disabled' : '',
    dim ? 'is-dim' : '', onClick ? 'is-clickable' : '', className].filter(Boolean).join(' ');
  const inner = (
    <>
      <span className="card-window">
        <img src={`/cards/${c.id}-480.webp`} srcSet={srcset(c.id)} sizes={SIZES[size]} alt="" draggable={false} data-card={c.id} />
      </span>
      <span className="card-rank">{c.rank}</span>
      {size !== 'sm' && <span className="card-name">{c.name}</span>}
    </>
  );
  const label = `${c.name}, rank ${c.rank}`;
  return onClick
    ? <button type="button" className={cls} onClick={onClick} disabled={disabled} aria-pressed={!!selected} aria-label={label} title={title ?? c.effect}>{inner}</button>
    : <div className={cls} role="img" aria-label={label} title={title ?? c.effect}>{inner}</div>;
}

export function CardBack({ size = 'sm', className = '' }: { size?: CardSize; className?: string }) {
  return (
    <div className={`card card-back card-${size} ${className}`} aria-hidden="true">
      <svg className="card-back-mark" viewBox="0 0 100 100">
        <path d="M14 26h72v50H14z" fill="#f1e7d2" />
        <path d="M14 26l36 30 36-30M14 76l26-28M86 76L60 48" fill="none" stroke="#172c63" strokeWidth="4" strokeLinejoin="round" />
        <path d="M50 70c-9-6-14-11-14-17 0-8 10-10 14-3 4-7 14-5 14 3 0 6-5 11-14 17z" fill="#c43a26" />
      </svg>
    </div>
  );
}

/** A played card, small enough to line up in a row: its rank on a slip of parchment. */
export function Slip({ rank, className = '' }: { rank: Rank; className?: string }) {
  return <span className={`slip ${className}`} title={cardByRank(rank).name} aria-label={cardByRank(rank).name} role="img">{rank}</span>;
}
