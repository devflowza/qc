/**
 * Builds the demonstration: one HTML file that holds every screen of the
 * application, its styles and fonts, and the API running on sample data in the
 * browser tab.
 *
 *   npm run demo:build        writes demo/dist/index.html
 *
 * Options, as environment variables:
 *   DEMO_ORG   organisation name shown in the header instead of the configured one
 *   DEMO_OUT   folder to write index.html to (default demo/dist)
 *
 * The screens are the ones of the installed system (src/ui). Only two modules
 * are exchanged: the API client and the navigation (src/platform), for the
 * versions in demo/platform.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build, type Plugin } from 'esbuild';

const root = path.resolve(__dirname, '..');
const out = path.resolve(root, process.env.DEMO_OUT || path.join('demo', 'dist'));

const SWAPPED: Record<string, string> = {
  '@/platform/api': path.join(root, 'demo/platform/api.ts'),
  '@/platform/nav': path.join(root, 'demo/platform/nav.tsx'),
};

/** The organisation name the sources carry as their default. */
const CONFIGURED_ORG = 'Al Jazeera Steel Products';
const DEMO_ORG = (process.env.DEMO_ORG ?? '').trim();

const demoBindings: Plugin = {
  name: 'demo-bindings',
  setup(b) {
    b.onResolve({ filter: /^@\/platform\/(api|nav)$/ }, (args) => ({ path: SWAPPED[args.path] }));
    // Every current browser reads WOFF2: the older WOFF copies are left out.
    b.onLoad({ filter: /\.woff$/ }, () => ({ contents: '', loader: 'dataurl' }));
    // DEMO_ORG: the two places that name the organisation are built with the other name.
    if (DEMO_ORG) {
      b.onLoad({ filter: /src[\\/](core[\\/]defaults\.ts|ui[\\/]screens[\\/]login\.tsx)$/ }, async (args) => ({
        contents: (await readFile(args.path, 'utf8')).split(CONFIGURED_ORG).join(DEMO_ORG.replace(/['\\]/g, '')),
        loader: args.path.endsWith('x') ? 'tsx' : 'ts',
      }));
    }
  },
};

const TITLE = 'MSM QC Inspection System — interactive demonstration';
const SEARCH =
  'Interactive demonstration of a quality control inspection system for a steel sections rolling mill. ' +
  'Sign in as one of five user levels, record hot-saw profile samples and final piece inspections against tolerance limits, ' +
  'follow profile alerts, rolling plans, reports, traceability and the audit log. ' +
  'A working web application on sample data, with a plum header, forms, tables and a dashboard.';

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

async function main(): Promise<void> {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['demo/main.tsx'],
    outdir: out,
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2020', 'safari15'],
    jsx: 'automatic',
    minify: true,
    legalComments: 'none',
    charset: 'utf8',
    define: { 'process.env.NODE_ENV': '"production"', __DEMO_ORG__: JSON.stringify(DEMO_ORG) },
    loader: { '.woff2': 'dataurl' },
    plugins: [demoBindings],
    logLevel: 'warning',
    logOverride: { 'unsupported-css-nesting': 'silent' },
  });

  const script = result.outputFiles.find((file) => file.path.endsWith('.js'))?.text;
  const styles = result.outputFiles.find((file) => file.path.endsWith('.css'))?.text;
  if (!script || !styles) throw new Error('The bundle is incomplete: expected one script and one stylesheet.');

  const html = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(TITLE)}</title>`,
    `<meta name="claude:search" content="${escapeHtml(SEARCH)}">`,
    '<meta name="robots" content="noindex">',
    '<meta name="theme-color" content="#32213d">',
    `<style>${styles.replace(/<\/style/gi, '<\\/style')}</style>`,
    '</head>',
    '<body>',
    '<div id="root"></div>',
    '<noscript>This demonstration needs JavaScript.</noscript>',
    `<script>${script.replace(/<\/script/gi, '<\\/script')}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');

  await mkdir(out, { recursive: true });
  const target = path.join(out, 'index.html');
  await writeFile(target, html);
  const kb = (text: string) => `${Math.round(Buffer.byteLength(text) / 1024)} KB`;
  console.log(`${path.relative(root, target)}: ${kb(html)} (script ${kb(script)}, styles and fonts ${kb(styles)})`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
