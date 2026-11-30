// Release builds: one self-contained index.html per edition, zipped for itch.io.
//   node tools/build-release.mjs            -> dist/full and dist/demo, plus zips
// full: every region, opens straight from disk (no server), for the paid download.
// demo: the hub and the first two regions only. Regions 3 to 10 are left out of the file entirely,
//       so the demo can't be unlocked by editing it. Uploaded to itch.io as a free browser game.
// Neither edition has the debug menu or the test hook. The development site (index.html + src/) is unchanged.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { stubRegions } from './stub-regions.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const DEMO_REGIONS = 2;

const dataUri = (file) => 'data:image/png;base64,' + readFileSync(join(root, file)).toString('base64');

async function edition(name, cfg, plugins) {
  const out = await build({
    entryPoints: [join(root, 'src/main.js')], bundle: true, format: 'iife', minify: true,
    target: ['es2020'], write: false, legalComments: 'none', plugins,
  });
  const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  let html = readFileSync(join(root, 'index.html'), 'utf8');
  const icon = dataUri('icon-180.png');
  html = html
    .replace(/<link rel="manifest"[^>]*>\n?/, '')
    .replace(/href="icon-180\.png"/g, `href="${icon}"`)
    .replace('<script type="module" src="src/main.js"></script>',
      `<script>window.IFT_BUILD = ${JSON.stringify({ edition: name, version: VERSION, ...cfg })};</script>\n<script>${js}</script>`);
  if (html.includes('src/main.js')) throw new Error('entry script tag not replaced');
  const dir = join(root, 'dist', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
  return { dir, bytes: Buffer.byteLength(html) };
}

rmSync(join(root, 'dist'), { recursive: true, force: true });
const full = await edition('full', { demo: 0 }, []);
const demo = await edition('demo', { demo: DEMO_REGIONS }, [stubRegions(DEMO_REGIONS)]);

copyFileSync(join(root, 'LICENSE'), join(full.dir, 'LICENSE.txt'));
writeFileSync(join(full.dir, 'README.txt'), [
  `In Full Tale ${VERSION}`,
  '',
  'To play, open index.html in Chrome, Edge, Firefox or Safari. No install or internet connection needed.',
  'Your progress saves in that browser. Keep using the same browser and the same copy of the folder,',
  'or the game will start fresh.',
  '',
  'Keyboard: arrows or WASD to move, Z or Space to jump, hold X to whirl the sling and release to loose,',
  'Up at a gateway to enter, Esc for the tally sheet, map and settings.',
  '',
  'Scripture is from the King James Version. See LICENSE.txt.',
  '',
].join('\r\n'));

const zip = (dir, file) => execFileSync('zip', ['-qrX', join(root, 'dist', file), '.'], { cwd: dir });
zip(full.dir, `in-full-tale-${VERSION}.zip`);
zip(demo.dir, `in-full-tale-demo-${VERSION}.zip`);
console.log(`full  ${(full.bytes / 1024).toFixed(0)} KB  dist/in-full-tale-${VERSION}.zip`);
console.log(`demo  ${(demo.bytes / 1024).toFixed(0)} KB  dist/in-full-tale-demo-${VERSION}.zip`);
