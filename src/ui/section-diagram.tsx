'use client';

import { shapeKind, type SectionShape } from '@/domain/catalogue';
import { nominalChecks } from '@/domain/limits';

/** Outline of the section family, to remind the inspector where each dimension is taken. */
function outline(kind: ReturnType<typeof shapeKind>) {
  switch (kind) {
    case 'channel':
      return <path d="M40 20h80v14H56v92h64v14H40z" />;
    case 'angle':
      return <path d="M44 20h14v106h62v14H44z" />;
    case 'round':
      return <circle cx="80" cy="80" r="56" />;
    case 'flat':
      return <rect x="22" y="62" width="116" height="34" />;
    default:
      return <path d="M30 20h100v14H88v92h42v14H30v-14h42V34H30z" />;
  }
}

const LABELS: Record<string, Array<[text: string, x: number, y: number]>> = {
  beam: [
    ['h', 142, 84],
    ['b', 76, 14],
    ['s', 92, 84],
    ['t', 134, 30],
  ],
  channel: [
    ['h', 22, 84],
    ['b', 76, 14],
    ['s', 60, 84],
    ['t', 126, 30],
  ],
  angle: [
    ['a', 26, 76],
    ['b', 80, 156],
    ['t', 64, 60],
  ],
  round: [['d', 76, 84]],
  flat: [
    ['b', 76, 56],
    ['t', 144, 84],
  ],
};

export function SectionDiagram({ shape, section, grade }: { shape: SectionShape | null; section: string; grade: string }) {
  if (!section) {
    return (
      <aside className="note" style={{ alignSelf: 'start' }}>
        <strong>Section</strong>
        <p className="muted" style={{ margin: '6px 0 0' }}>
          Select the campaign line or a section to load its nominal dimensions and limits.
        </p>
      </aside>
    );
  }
  const kind = shape ? shapeKind(shape.designation, shape.tableCode) : 'other';
  const nominal = nominalChecks(shape).filter((c) => c.nominal !== null && c.nominal !== undefined);
  const labels = LABELS[kind === 'rail' || kind === 'other' ? 'beam' : kind] ?? LABELS.beam;
  return (
    <aside style={{ alignSelf: 'start' }}>
      <h3 style={{ marginBottom: 4 }}>{section}</h3>
      <p className="muted" style={{ margin: '0 0 8px' }}>
        {grade || 'Grade not selected'}
      </p>
      <svg className="diagram" viewBox="0 0 160 164" role="img" aria-label={`Outline of ${section}`}>
        <g fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
          {outline(kind)}
        </g>
        {labels.map(([text, x, y]) => (
          <text key={text} x={x} y={y}>
            {text}
          </text>
        ))}
      </svg>
      {nominal.length ? (
        <table className="compact">
          <tbody>
            {nominal.map((c) => (
              <tr key={c.name}>
                <td>{c.name}</td>
                <td className="num">
                  {c.nominal} {c.unit}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No catalogue dimensions: limits come from the QC limit set for this section.</p>
      )}
    </aside>
  );
}
