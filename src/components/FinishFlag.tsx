import clsx from 'clsx';

/** Checkered finish-line flag on a pole, used for the Go-live phase. */
export function FinishFlag({ className, title, style }: { className?: string; title?: string; style?: React.CSSProperties }) {
  const cells = [];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 4; col++) {
      cells.push(
        <rect key={`${row}-${col}`} x={3 + col * 3} y={1 + row * 3} width={3} height={3} fill={(row + col) % 2 ? '#ffffff' : '#111827'} />
      );
    }
  }
  return (
    <svg viewBox="0 0 16 20" style={style} className={clsx('drop-shadow-sm', className)} aria-hidden={!title} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      <line x1={2.5} y1={1} x2={2.5} y2={19} stroke="#374151" strokeWidth={1.5} strokeLinecap="round" />
      {cells}
      <rect x={3} y={1} width={12} height={9} fill="none" stroke="#111827" strokeWidth={0.6} />
    </svg>
  );
}

