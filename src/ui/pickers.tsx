'use client';

import { useId, useMemo, useState } from 'react';
import type { Lookups } from '@/core/inspections';
import { catalogueShape, type SectionShape } from '@/domain/catalogue';
import { shapeOfSection } from '@/domain/limit-sets';
import { Field } from './kit';

/** Geometry of a section named in the pick-lists. */
export function shapeFor(lookups: Lookups | null, designation: string): SectionShape | null {
  if (!designation) return null;
  const row = lookups?.sections.find((s) => s.designation === designation);
  if (!row) return catalogueShape(designation);
  return shapeOfSection({ designation, catalogue: row.catalogue, tableCode: null, dims: [] });
}

/**
 * Section pick-list. With some 880 designations, the product family narrows the
 * list first so a section is two short picks on a tablet.
 */
export function SectionPicker(props: {
  lookups: Lookups | null;
  value: string;
  onChange: (designation: string) => void;
  label?: string;
  disabled?: boolean;
  required?: boolean;
  error?: string;
}) {
  const { lookups, value, onChange, disabled } = props;
  const sections = useMemo(() => lookups?.sections ?? [], [lookups]);
  const families = useMemo(() => [...new Set(sections.map((s) => s.family))], [sections]);
  const current = sections.find((s) => s.designation === value);
  const [picked, setPicked] = useState('');
  const family = current?.family ?? picked;
  const shown = family ? sections.filter((s) => s.family === family) : sections;
  return (
    <>
      <Field label="Product family">
        {(field) => (
          <select
            {...field}
            value={family}
            disabled={disabled}
            onChange={(event) => {
              setPicked(event.target.value);
              if (current && current.family !== event.target.value) onChange('');
            }}
          >
            <option value="">All families</option>
            {families.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        )}
      </Field>
      <Field label={props.label ?? 'Section designation'} error={props.error}>
        {(field) => (
          <select
            {...field}
            name="section"
            value={value}
            disabled={disabled}
            required={props.required}
            onChange={(event) => onChange(event.target.value)}
          >
            <option value="">Select section</option>
            {value && !current ? <option value={value}>{value}</option> : null}
            {shown.map((s) => (
              <option key={s.designation} value={s.designation}>
                {s.designation}
              </option>
            ))}
          </select>
        )}
      </Field>
    </>
  );
}

const OTHER_GRADE = '__other';

/**
 * Grade pick-list with the prototype's "Other" choice: a grade typed here is
 * registered in the grade master when the plan or entry is saved.
 */
export function GradePicker(props: {
  grades: string[];
  value: string;
  onChange: (grade: string) => void;
  required?: boolean;
  disabled?: boolean;
  /** Inside a table row: no visible label. */
  bare?: boolean;
}) {
  const { grades, value, onChange, required, disabled, bare } = props;
  const id = useId();
  const [other, setOther] = useState(false);
  const isOther = other || (Boolean(value) && !grades.includes(value));
  const controls = (
    <>
      <select
        id={id}
        name="grade"
        aria-label={bare ? 'Grade' : undefined}
        value={isOther ? OTHER_GRADE : value}
        required={required}
        disabled={disabled}
        onChange={(event) => {
          const picked = event.target.value;
          setOther(picked === OTHER_GRADE);
          onChange(picked === OTHER_GRADE ? '' : picked);
        }}
      >
        <option value="">Select grade</option>
        {grades.map((g) => (
          <option key={g}>{g}</option>
        ))}
        <option value={OTHER_GRADE}>Other grade…</option>
      </select>
      {isOther ? (
        <input
          name="customGrade"
          aria-label="Enter other grade"
          placeholder="Enter grade designation"
          value={value}
          required
          disabled={disabled}
          maxLength={60}
          style={{ marginTop: 6 }}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : null}
    </>
  );
  if (bare) return controls;
  return (
    <div>
      <label htmlFor={id}>Grade</label>
      {controls}
    </div>
  );
}

/** Every section as grouped options, for a single pick-list in a table row or a filter. */
export function SectionOptions({ lookups }: { lookups: Lookups | null }) {
  const groups = useMemo(() => {
    const byFamily = new Map<string, string[]>();
    for (const section of lookups?.sections ?? []) {
      if (!byFamily.has(section.family)) byFamily.set(section.family, []);
      byFamily.get(section.family)!.push(section.designation);
    }
    return [...byFamily];
  }, [lookups]);
  return (
    <>
      {groups.map(([family, names]) => (
        <optgroup key={family} label={family}>
          {names.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
