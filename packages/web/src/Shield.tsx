/** Four coats of arms, one per seat. Told apart by their division as well as their colour. */
export const FIELD = 'M3 3h26v14c0 9-6 15-13 18C9 32 3 26 3 17z';

export const ARMS = [
  { field: '#23418c', charge: '#f6ecd6', d: 'M3 3h9l17 19c-2 4-5 7-8 9L3 11z' },
  { field: '#c43a26', charge: '#f6ecd6', d: 'M16 10l14 13-3 6-11-10L5 29l-3-6z' },
  { field: '#e3b23c', charge: '#1b1a18', d: 'M9 3h5v34H9zM19 3h5v34h-5z' },
  { field: '#1b1a18', charge: '#f6ecd6', d: 'M16 3h14v14H16zM2 17h14v20H2z' },
] as const;

export function Shield({ seat, size = 28, className = '' }: { seat: number; size?: number; className?: string }) {
  const a = ARMS[((seat % 4) + 4) % 4]!;
  const clip = `arms-${seat % 4}`;
  return (
    <svg className={`shield ${className}`} width={size} height={size * 38 / 32} viewBox="0 0 32 38" aria-hidden="true">
      <clipPath id={clip}><path d={FIELD} /></clipPath>
      <path d={FIELD} fill={a.field} />
      <path d={a.d} fill={a.charge} clipPath={`url(#${clip})`} />
      <path d={FIELD} fill="none" stroke="#1b1a18" strokeWidth="2.4" strokeLinejoin="round" />
    </svg>
  );
}
