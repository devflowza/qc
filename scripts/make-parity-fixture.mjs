#!/usr/bin/env node
/**
 * Builds tests/fixtures/prototype-engine.json.gz from the QC team's prototype.
 *
 *   node scripts/make-parity-fixture.mjs <prototype.html> [out.json.gz]
 *
 * The prototype's own script is loaded into an isolated VM (no DOM, no
 * network, no file access) and its tolerance functions are run for every
 * catalogue section. tests/prototype-parity.test.ts then requires this
 * system's engine to give the same answers. Re-run this whenever the QC team
 * issues a new prototype revision to see exactly what changed.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';

const [, , source, out = 'tests/fixtures/prototype-engine.json.gz'] = process.argv;
if (!source) {
  console.error('usage: node scripts/make-parity-fixture.mjs <prototype.html> [out.json.gz]');
  process.exit(1);
}
const html = readFileSync(source, 'utf8');
const script = html.match(/<script>\s*('use strict';[\s\S]*?)<\/script>/)?.[1];
if (!script) throw new Error('prototype <script> not found');

// Drop the three start-up statements that need a real page.
const cut = script.lastIndexOf("document.querySelector('nav').innerHTML=");
if (cut < 0) throw new Error('start-up statements not found');
const body = script.slice(0, cut);

const store = new Map();
const context = vm.createContext({
  document: { querySelector: () => null },
  localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
  Intl,
  console,
});
vm.runInContext(body, context, { timeout: 10_000 });

// summaryData lives inside reports(); lift its source out so it can be run on its own.
function innerFunction(name) {
  const start = body.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${name} not found`);
  let depth = 0;
  for (let i = body.indexOf('{', start); i < body.length; i++) {
    if (body[i] === '{') depth++;
    else if (body[i] === '}' && --depth === 0) return body.slice(start, i + 1);
  }
  throw new Error(`${name} not closed`);
}
vm.runInContext(innerFunction('summaryData'), context);

const api = vm.runInContext(
  `({plantCatalog,enCatalog,standardProfile,nominalChecks,profileChecks,effectiveCheck,result,massDeviation,
     preferredProfile,initialChecks,decisions,stages,reasonOptions,samplingModes,standardDefects,commonGrades,
     statisticsMetrics,profileColumns,flangeWidthPositions,flangeThicknessPositions,inspectionTimeMatches,
     hasProfileIssue,campaignAlerts,alertIssue,statisticGroups,measurementStatistics,measurementRows,
     dispositionSummary,defectText,summaryData,
     csvHeaders:'Record ID,Rolling plan,Profile report no.,Inspection time,Stage,Date,Shift,Inspection location,Inspector,Heat,Bloom,Bundle,Section,Grade,Bundle cut pieces,Parent rolled bar,Piece or sample ID,Instruments,Standard,Revision,Clause,Verified by,Characteristic,Unit,Nominal,Minimum,Maximum,Actual,Mass deviation %,Result,Surface,Decision,Reason,Inspector remarks,Ordered cut length,Length tolerance basis,Measurement basis,Production feedback,Communicated to,Time communicated,Disposition bundles,Disposition pieces,Planned line,Sampling basis,Pieces physically inspected,Defect,Defect value,Defect unit,Profile alert IDs,Cross-check outcome,Profile issue'.split(',')})`,
  context,
);

const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
const sections = [...new Set([...Object.keys(api.plantCatalog), ...Object.keys(api.enCatalog)])];

// The prototype's visibleChecks(), which lives inside inspection().
function visibleChecks(stage, active, section) {
  const nominals = stage === 'final' ? [] : api.nominalChecks(section);
  const checks = active?.checks || (nominals.length ? nominals : api.initialChecks[stage].map((name) => ({ name, unit: 'mm' })));
  return stage === 'final' ? checks : api.profileChecks(checks, section);
}

const profiles = {};
for (const section of sections) {
  const entry = { nominal: plain(api.nominalChecks(section)) };
  for (const stage of ['hot', 'final']) {
    const profile = api.standardProfile(section, stage);
    const visible = visibleChecks(stage, profile, section);
    // Resolve order- and length-dependent limits the way the entry form does.
    const values = { 'Cut length': '12040' };
    const effective = {};
    for (const mode of ['', 'symmetric', 'plus', 'custom']) {
      effective[mode || 'none'] = visible.map((c) => api.effectiveCheck(c, values, '12000', mode));
    }
    // Judge readings on, just inside and just outside every limit.
    const judged = visible.map((c) => {
      const e = api.effectiveCheck(c, values, '12000', 'symmetric');
      const probes = ['', 'abc'];
      for (const limit of [e.min, e.max, e.nominal]) {
        if (limit !== '' && limit != null && Number.isFinite(Number(limit))) {
          probes.push(String(Number(limit)), String(Number(limit) - 0.01), String(Number(limit) + 0.01));
        }
      }
      return probes.map((value) => [value, api.result(value, e)]);
    });
    entry[stage] = plain({ profile, visible, effective, judged });
  }
  profiles[section] = entry;
}

const fixture = {
  source: 'MSM_QC_Inspection_System_R5.html',
  sections,
  plantSections: Object.keys(api.plantCatalog),
  constants: plain({
    initialChecks: api.initialChecks,
    decisions: api.decisions,
    stages: api.stages,
    reasonOptions: api.reasonOptions,
    samplingModes: api.samplingModes,
    standardDefects: api.standardDefects,
    commonGrades: api.commonGrades,
    statisticsMetrics: api.statisticsMetrics,
    profileColumns: api.profileColumns,
    flangeWidthPositions: api.flangeWidthPositions,
    flangeThicknessPositions: api.flangeThicknessPositions,
    csvHeaders: api.csvHeaders,
  }),
  massDeviation: [
    ['23.01', 23],
    ['22', 23],
    ['', 23],
    ['23', 0],
    ['23', ''],
    ['abc', 23],
    ['24.7', 24.7],
    ['5.123456', 4.9],
  ].map(([actual, nominal]) => [actual, nominal, api.massDeviation(actual, nominal)]),
  timeWindow: [
    ['06:13', '', ''],
    ['06:13', '06:00', '14:00'],
    ['05:59', '06:00', '14:00'],
    ['23:30', '22:00', '06:00'],
    ['12:00', '22:00', '06:00'],
    ['02:00', '22:00', '06:00'],
    ['', '06:00', ''],
    ['14:00', '', '14:00'],
    ['14:01', '', '14:00'],
    ['06:00', '06:00', ''],
  ].map(([time, from, to]) => [time, from, to, api.inspectionTimeMatches({ inspectionTime: time }, from, to)]),
  profiles,
};

const packed = gzipSync(JSON.stringify(fixture), { level: 9 });
writeFileSync(out, packed);
console.log(`${out}: ${sections.length} sections, ${(packed.length / 1024).toFixed(0)} KB`);
