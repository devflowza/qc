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

/** A dimension line with its letter; a letter alone marks a thickness inside the outline. */
type Dimension = { label: string; at: [x: number, y: number]; line?: [x1: number, y1: number, x2: number, y2: number] };

const DIMENSIONS: Record<string, Dimension[]> = {
  beam: [
    { label: 'h', at: [156, 84], line: [148, 20, 148, 140] },
    { label: 'b', at: [80, 9], line: [30, 12, 130, 12] },
    { label: 't', at: [14, 31], line: [22, 20, 22, 34] },
    { label: 's', at: [97, 84] },
  ],
  channel: [
    { label: 'h', at: [22, 84], line: [30, 20, 30, 140] },
    { label: 'b', at: [80, 9], line: [40, 12, 120, 12] },
    { label: 't', at: [138, 31], line: [128, 20, 128, 34] },
    { label: 's', at: [65, 84] },
  ],
  angle: [
    { label: 'a', at: [26, 84], line: [34, 20, 34, 140] },
    { label: 'b', at: [82, 160], line: [44, 150, 120, 150] },
    { label: 't', at: [67, 64] },
  ],
  round: [{ label: 'd', at: [80, 74], line: [24, 80, 136, 80] }],
  flat: [
    { label: 'b', at: [80, 50], line: [22, 54, 138, 54] },
    { label: 't', at: [154, 83], line: [146, 62, 146, 96] },
  ],
};

function DimensionLine({ line }: { line: NonNullable<Dimension['line']> }) {
  const [x1, y1, x2, y2] = line;
  const vertical = x1 === x2;
  const tick = (x: number, y: number) =>
    vertical ? <line x1={x - 4} y1={y} x2={x + 4} y2={y} /> : <line x1={x} y1={y - 4} x2={x} y2={y + 4} />;
  return (
    <g stroke="currentColor" strokeWidth="1" opacity="0.7">
      <line x1={x1} y1={y1} x2={x2} y2={y2} />
      {tick(x1, y1)}
      {tick(x2, y2)}
    </g>
  );
}

/** The diagram letter of each catalogue dimension. */
const LETTERS: Record<string, string> = {
  'Section depth': 'h',
  'Flange width': 'b',
  'Web thickness': 's',
  'Flange thickness': 't',
  'Leg a': 'a',
  'Leg b': 'b',
  Thickness: 't',
  Diameter: 'd',
  Width: 'b',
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
  const mass = shape && shape.tableCode !== null && shape.tableCode >= 0 ? shape.dims[4] : null;
  const dimensions = DIMENSIONS[kind === 'rail' || kind === 'other' ? 'beam' : kind] ?? DIMENSIONS.beam;
  return (
    <aside style={{ alignSelf: 'start' }}>
      <h3 style={{ marginBottom: 4 }}>{section}</h3>
      <p className="muted" style={{ margin: '0 0 8px' }}>
        {grade || 'Grade not selected'}
      </p>
      <svg className="diagram" viewBox="0 0 166 166" role="img" aria-label={`Outline of ${section} with its dimension letters`}>
        <g fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
          {outline(kind)}
        </g>
        {dimensions.map((d) => (
          <g key={d.label}>
            {d.line ? <DimensionLine line={d.line} /> : null}
            <text x={d.at[0]} y={d.at[1]} textAnchor="middle">
              {d.label}
            </text>
          </g>
        ))}
      </svg>
      {nominal.length ? (
        <table className="compact">
          <tbody>
            {nominal.map((c) => (
              <tr key={c.name}>
                <td>
                  {c.name}
                  {LETTERS[c.name] && !c.name.startsWith('Leg') ? <span className="muted mono"> {LETTERS[c.name]}</span> : null}
                </td>
                <td className="num">
                  {c.nominal} {c.unit}
                </td>
              </tr>
            ))}
            {mass ? (
              <tr>
                <td>Mass per metre</td>
                <td className="num">{mass} kg/m</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      ) : (
        <p className="muted">No catalogue dimensions: limits come from the QC limit set for this section.</p>
      )}
    </aside>
  );
}
