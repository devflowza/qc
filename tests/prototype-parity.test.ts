/**
 * Parity with the QC team's prototype (R5).
 *
 * tests/fixtures/prototype-engine.json.gz holds the answers the prototype's own
 * functions give for every catalogue section (see scripts/make-parity-fixture.mjs).
 * This system's tolerance engine must give the same answers.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { catalogueSections, catalogueShape, PLANT_CATALOGUE } from '@/domain/catalogue';
import {
  COMMON_GRADES,
  DECISIONS,
  INITIAL_CHECKS,
  REASON_OPTIONS,
  SAMPLING_MODES,
  STAGES,
  STANDARD_DEFECTS,
  STATISTICS_METRICS,
} from '@/domain/constants';
import {
  effectiveCheck,
  FLANGE_THICKNESS_POSITIONS,
  FLANGE_WIDTH_POSITIONS,
  judge,
  massDeviation,
  nominalChecks,
  standardProfile,
  visibleChecks,
  type Check,
} from '@/domain/limits';
import { CSV_HEADERS, inspectionTimeMatches, PROFILE_COLUMNS } from '@/domain/reports';

type FixtureCheck = Record<string, unknown>;
type StageFixture = {
  profile: (Record<string, unknown> & { checks: FixtureCheck[] }) | null;
  visible: FixtureCheck[];
  effective: Record<string, FixtureCheck[]>;
  judged: Array<Array<[string, string]>>;
};
type Fixture = {
  sections: string[];
  plantSections: string[];
  constants: Record<string, unknown>;
  massDeviation: Array<[string, number | string, string]>;
  timeWindow: Array<[string, string, string, boolean]>;
  profiles: Record<string, { nominal: FixtureCheck[]; hot: StageFixture; final: StageFixture }>;
};

const fixture: Fixture = JSON.parse(
  gunzipSync(readFileSync(new URL('./fixtures/prototype-engine.json.gz', import.meta.url))).toString('utf8'),
);

/** The prototype writes a missing limit as '' or leaves the key out; this system uses null. */
function normalise(check: FixtureCheck | Check): Record<string, unknown> {
  const blank = (v: unknown) => (v === '' || v === undefined ? null : v);
  const c = check as Record<string, unknown>;
  const out: Record<string, unknown> = {
    name: c.name,
    unit: c.unit,
    nominal: blank(c.nominal),
    min: blank(c.min),
    max: blank(c.max),
    informational: Boolean(c.informational),
    optional: Boolean(c.optional),
    length: Boolean(c.length),
    profileBase: blank(c.profileBase),
  };
  // A rate key that is present but null means "the standard gives no band".
  if (Object.hasOwn(c, 'rate')) out.rate = c.rate ?? null;
  return out;
}

describe('prototype parity: vocabularies', () => {
  const c = fixture.constants;
  it('uses the same dispositions, stages, reasons and sampling modes', () => {
    expect([...DECISIONS]).toEqual(c.decisions);
    expect(STAGES).toEqual(c.stages);
    expect(REASON_OPTIONS).toEqual(c.reasonOptions);
    expect([...SAMPLING_MODES]).toEqual(c.samplingModes);
    expect(INITIAL_CHECKS).toEqual(c.initialChecks);
  });
  it('starts with the same defects and grades', () => {
    expect(STANDARD_DEFECTS.map(({ id, name, unit }) => ({ id, name, unit }))).toEqual(c.standardDefects);
    expect(COMMON_GRADES.map((g) => g.name)).toEqual(c.commonGrades);
  });
  it('offers the same statistics and report columns', () => {
    expect(STATISTICS_METRICS.map(([key, label]) => [key, label])).toEqual(c.statisticsMetrics);
    expect(PROFILE_COLUMNS).toEqual(c.profileColumns);
    expect(FLANGE_WIDTH_POSITIONS).toEqual(c.flangeWidthPositions);
    expect(FLANGE_THICKNESS_POSITIONS).toEqual(c.flangeThicknessPositions);
  });
  it('exports the same 51 CSV columns first, in the same order', () => {
    const headers = c.csvHeaders as string[];
    expect(headers).toHaveLength(51);
    expect(CSV_HEADERS.slice(0, headers.length)).toEqual(headers);
  });
});

describe('prototype parity: catalogue', () => {
  it('holds the same designations in the same order', () => {
    expect(catalogueSections().map((s) => s.designation)).toEqual(fixture.sections);
    expect(Object.keys(PLANT_CATALOGUE)).toEqual(fixture.plantSections);
    expect(fixture.sections).toHaveLength(880);
  });
  it('names the same nominal dimensions for every section', () => {
    for (const section of fixture.sections) {
      expect(nominalChecks(catalogueShape(section)).map(normalise), section).toEqual(
        fixture.profiles[section].nominal.map(normalise),
      );
    }
  });
});

describe.each(['hot', 'final'] as const)('prototype parity: %s limits for all 880 sections', (stage) => {
  it('computes the same standard limit set', () => {
    for (const section of fixture.sections) {
      const expected = fixture.profiles[section][stage].profile;
      const actual = standardProfile(catalogueShape(section), stage);
      if (!expected) {
        expect(actual, section).toBeNull();
        continue;
      }
      expect(actual, section).not.toBeNull();
      expect(
        {
          id: actual!.id,
          section: actual!.section,
          stage: actual!.stage,
          standard: actual!.standard,
          revision: actual!.revision,
          clause: actual!.clause,
          verified: actual!.verified,
          astm: Boolean(actual!.astm),
          channel: Boolean(actual!.channel),
        },
        section,
      ).toEqual({
        id: expected.id,
        section: expected.section,
        stage: expected.stage,
        standard: expected.standard,
        revision: expected.revision,
        clause: expected.clause,
        verified: expected.verified,
        astm: Boolean(expected.astm),
        channel: Boolean(expected.channel),
      });
      expect(actual!.checks.map(normalise), section).toEqual(expected.checks.map(normalise));
    }
  });

  it('shows the inspector the same characteristics', () => {
    for (const section of fixture.sections) {
      const shape = catalogueShape(section);
      const visible = visibleChecks(stage, standardProfile(shape, stage), shape);
      expect(visible.map(normalise), section).toEqual(fixture.profiles[section][stage].visible.map(normalise));
    }
  });

  it('resolves ordered-length and straightness limits the same way', () => {
    const values = { 'Cut length': '12040' };
    for (const section of fixture.sections) {
      const shape = catalogueShape(section);
      const visible = visibleChecks(stage, standardProfile(shape, stage), shape);
      for (const mode of ['', 'symmetric', 'plus', 'custom']) {
        const effective = visible.map((c) => effectiveCheck(c, values, '12000', mode));
        expect(effective.map(normalise), `${section} ${mode}`).toEqual(
          fixture.profiles[section][stage].effective[mode || 'none'].map(normalise),
        );
      }
    }
  });

  it('judges readings on, inside and outside every limit the same way', () => {
    const values = { 'Cut length': '12040' };
    let probes = 0;
    for (const section of fixture.sections) {
      const shape = catalogueShape(section);
      const visible = visibleChecks(stage, standardProfile(shape, stage), shape);
      const expected = fixture.profiles[section][stage].judged;
      visible.forEach((check, i) => {
        const effective = effectiveCheck(check, values, '12000', 'symmetric');
        for (const [value, status] of expected[i]) {
          probes += 1;
          expect(judge(value, effective), `${section} ${check.name} = ${value}`).toBe(status);
        }
      });
    }
    expect(probes).toBeGreaterThan(10_000);
  });
});

describe('prototype parity: helpers', () => {
  it('reports mass deviation the same way', () => {
    for (const [actual, nominal, expected] of fixture.massDeviation) {
      expect(massDeviation(actual, nominal), `${actual} vs ${nominal}`).toBe(expected);
    }
  });
  it('applies the daily time window the same way, including night shift wrap-around', () => {
    for (const [time, from, to, expected] of fixture.timeWindow) {
      expect(inspectionTimeMatches({ inspectionTime: time }, from, to), `${time} in ${from}-${to}`).toBe(expected);
    }
  });
});
