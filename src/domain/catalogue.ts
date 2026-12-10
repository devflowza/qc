/**
 * Section catalogue.
 *
 * Two source tables come straight from the QC team's prototype (R5):
 *   - the AJSP MSM plant catalogue (what the mill rolls), and
 *   - the remaining EN 10365:2017 sections.
 * Each entry is [table, ...nominal dimensions]. For beams and channels the
 * dimensions are h, b, s (web), t (flange) and mass per metre.
 *
 * Table codes: 1..15 = EN 10365 table number, 0 = non-EN beam or channel
 * (JIS, ASTM W), -1 = angle, -2 = round, -3 = flat, -4 = rail.
 */
import plantJson from './catalogue/plant-catalogue.json';
import enJson from './catalogue/en-catalogue.json';

export type CatalogueRow = number[];

export const PLANT_CATALOGUE = plantJson as unknown as Record<string, CatalogueRow>;
export const EN_CATALOGUE = enJson as unknown as Record<string, CatalogueRow>;

export type CatalogueSource = 'msm' | 'en10365' | 'custom';

export const CATALOGUE_LABELS: Record<CatalogueSource, string> = {
  msm: 'AJSP MSM catalogue',
  en10365: 'Other EN 10365 sections',
  custom: 'QC-added sections',
};

/** The shape data the tolerance engine needs for one section. */
export type SectionShape = {
  designation: string;
  /** Null for a QC-added section without catalogue geometry. */
  tableCode: number | null;
  /** Nominal dimensions in catalogue order (after the table code). */
  dims: number[];
  catalogue: CatalogueSource;
};

export type ShapeKind = 'beam' | 'channel' | 'angle' | 'round' | 'flat' | 'rail' | 'other';

/** Every catalogue section: plant catalogue first, then EN sections the plant list does not hold. */
export function catalogueSections(): SectionShape[] {
  const plant = Object.entries(PLANT_CATALOGUE).map(([designation, [tableCode, ...dims]]) => ({
    designation,
    tableCode,
    dims,
    catalogue: 'msm' as const,
  }));
  const en = Object.entries(EN_CATALOGUE)
    .filter(([designation]) => !Object.hasOwn(PLANT_CATALOGUE, designation))
    .map(([designation, [tableCode, ...dims]]) => ({
      designation,
      tableCode,
      dims,
      catalogue: 'en10365' as const,
    }));
  return [...plant, ...en];
}

/** Looks a designation up the way the prototype does: plant catalogue first, then EN. */
export function catalogueShape(designation: string): SectionShape | null {
  const plant = Object.hasOwn(PLANT_CATALOGUE, designation) ? PLANT_CATALOGUE[designation] : undefined;
  const row = plant ?? (Object.hasOwn(EN_CATALOGUE, designation) ? EN_CATALOGUE[designation] : undefined);
  if (!row) return null;
  const [tableCode, ...dims] = row;
  return { designation, tableCode, dims, catalogue: plant ? 'msm' : 'en10365' };
}

const FAMILY_BY_TABLE: Record<number, string> = {
  1: 'IPE – European I beams',
  2: 'HE – European wide flange beams',
  3: 'HL – extra wide flange beams',
  4: 'HD – wide flange columns',
  5: 'HP – wide flange bearing piles',
  6: 'UBP – universal bearing piles',
  7: 'UB – universal beams',
  8: 'UC – universal columns',
  9: 'IPN – European standard beams',
  10: 'J – joists',
  11: 'UPE – parallel flange channels',
  12: 'PFC – parallel flange channels',
  13: 'UPN – European standard channels',
  14: 'U – taper flange channels',
  15: 'CH – tapered flange channels',
  [-1]: 'Angles',
  [-2]: 'Round bars',
  [-3]: 'Flats',
  [-4]: 'Rails',
};

/** Product family used for grouping and for a new section's default label. */
export function familyOf(designation: string, tableCode: number | null): string {
  if (tableCode === 0) {
    if (/^W\d+x/.test(designation)) return 'W – ASTM wide flange shapes';
    if (designation.startsWith('JIS H')) return 'JIS H – wide flange shapes';
    if (designation.startsWith('JIS C')) return 'JIS C – channels';
    return 'Other sections';
  }
  if (tableCode === -1) return designation.startsWith('UA') ? 'Unequal angles' : 'Equal angles';
  if (tableCode === null) return 'QC-added sections';
  return FAMILY_BY_TABLE[tableCode] ?? 'Other sections';
}

/** Cross-section type, used for measurement guidance and the section diagram. */
export function shapeKind(designation: string, tableCode: number | null): ShapeKind {
  if (tableCode === null) return 'other';
  if (tableCode >= 11 || designation.startsWith('JIS C')) return 'channel';
  if (tableCode >= 1 || /^W\d+x|^JIS H/.test(designation)) return 'beam';
  if (tableCode === -1) return 'angle';
  if (tableCode === -2) return 'round';
  if (tableCode === -3) return 'flat';
  if (tableCode === -4) return 'rail';
  return 'other';
}

/** Where the nominal dimensions come from, as printed in the limit note. */
export function catalogueReference(shape: SectionShape): string {
  if (shape.catalogue === 'msm') return 'MSM Catalogue';
  if (shape.catalogue === 'en10365') return `EN 10365:2017 Table ${shape.tableCode}`;
  return 'QC section master';
}
