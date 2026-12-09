/**
 * Decorative tile mosaic. Three staggered columns scroll forever with a pure
 * CSS keyframe, each column's five tiles rendered twice so the -50% loop is
 * seamless. No JavaScript runs during the animation.
 */

type Cell = 'red' | 'yellow' | 'blue' | 'cream' | 'dark' | 'i-sculpt' | 'i-man' | 'i-visit' | 'i-sil';

const COLUMNS: { cells: Cell[]; dir: 'up' | 'down' }[] = [
  { cells: ['red', 'i-sculpt', 'i-man', 'blue', 'i-visit'], dir: 'down' },
  { cells: ['yellow', 'i-visit', 'dark', 'i-sil', 'red'], dir: 'up' },
  { cells: ['blue', 'cream', 'i-sil', 'yellow', 'i-sculpt'], dir: 'down' },
];

const PHOTO = new Set<Cell>(['i-sculpt', 'i-man', 'i-visit', 'i-sil']);

export function Mosaic({ className = '' }: { className?: string }) {
  return (
    <div className={`mosaic ${className}`} aria-hidden="true">
      {COLUMNS.map((column, index) => (
        <div key={index} className={`mcol ${column.dir === 'up' ? 'up' : ''}`}>
          {[...column.cells, ...column.cells].map((cell, position) => (
            <div key={position} className={`cell ${cell} ${PHOTO.has(cell) ? 'ph' : ''}`} />
          ))}
        </div>
      ))}
    </div>
  );
}
