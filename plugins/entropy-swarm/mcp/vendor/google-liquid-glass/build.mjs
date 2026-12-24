#!/usr/bin/env node
/**
 * Bundles the vendored, unmodified Google Liquid Glass engine (`./resources`) into the two
 * offline-ready files that `server.py` inlines into `model-selector.html`.
 *
 *   node build.mjs                                   Rebuild dist/ from the vendored engine
 *   node build.mjs --source <skill-dir>/resources    Update the vendored engine first, then rebuild
 *
 * Never edit `resources/`: the skill's quality audit compares it with the upstream copy.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RESOURCES = path.join(HERE, 'resources');
const COMMIT_FILE = path.join(HERE, 'UPSTREAM_COMMIT');
const DIST = path.join(HERE, 'dist');

function parseSource(argv) {
  if (argv.length === 0) return null;
  if (argv.length === 2 && argv[0] === '--source') return path.resolve(argv[1]);
  throw new Error('Usage: node build.mjs [--source /path/to/google-liquid-glass/resources]');
}

function updateVendoredEngine(source) {
  if (!fs.existsSync(path.join(source, 'core', 'webgl-engine.js'))) {
    throw new Error(`Not a Google Liquid Glass resources folder: ${source}`);
  }
  const git = (...args) => execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim();
  if (git('status', '--porcelain', '--', '.')) {
    throw new Error(`${source} has uncommitted changes; the pinned commit would be wrong.`);
  }
  const commit = git('rev-parse', '--short', 'HEAD');
  fs.rmSync(RESOURCES, { recursive: true, force: true });
  fs.cpSync(source, RESOURCES, { recursive: true });
  fs.writeFileSync(COMMIT_FILE, `${commit}\n`);
}

function esbuild(args) {
  try {
    execFileSync('esbuild', args, { stdio: 'inherit' });
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    execFileSync('npx', ['--yes', 'esbuild', ...args], { stdio: 'inherit' });
  }
}

function assertInlineSafe(file, closingTag) {
  const text = fs.readFileSync(file, 'utf8');
  if (closingTag.test(text)) throw new Error(`${file} contains ${closingTag}; unsafe to inline in HTML.`);
  // XML namespaces are identifiers, not requests
  const urls = (text.match(/https?:\/\/[^\s"'`)>\\]+/g) || []).filter((u) => !u.startsWith('http://www.w3.org/'));
  if (urls.length) throw new Error(`${file} references external URLs: ${[...new Set(urls)].join(', ')}`);
  console.log(`  ${path.relative(HERE, file)} (${(Buffer.byteLength(text) / 1024).toFixed(1)} KiB)`);
}

const source = parseSource(process.argv.slice(2));
if (source) updateVendoredEngine(source);

const commit = fs.readFileSync(COMMIT_FILE, 'utf8').trim();
const banner = `/* Google Liquid Glass (KiarashAhmadi/kas-design @ ${commit}), bundled from ./resources by build.mjs */`;
const outJs = path.join(DIST, 'google-liquid-glass.bundle.js');
const outCss = path.join(DIST, 'google-liquid-glass.bundle.css');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glg-bundle-'));

try {
  const from = (file) => JSON.stringify(path.join(RESOURCES, file));
  const entryJs = path.join(tmpDir, 'entry.js');
  const entryCss = path.join(tmpDir, 'entry.css');
  fs.writeFileSync(
    entryJs,
    `export { mountGlass, getGlassInstance } from ${from('components/index.js')};\n` +
      `export { getEngineStats, getOpticalTier, prefersReducedMotion } from ${from('core/index.js')};\n`
  );
  // The selector uses buttons and tabs only, so input and overlay styles are left out.
  fs.writeFileSync(entryCss, `@import ${from('tokens.css')};\n@import ${from('components/actions.css')};\n`);

  esbuild([
    entryJs, '--bundle', '--minify', '--format=iife', '--global-name=GoogleLiquidGlass',
    '--platform=browser', '--target=es2022', '--log-level=warning', `--banner:js=${banner}`, `--outfile=${outJs}`,
  ]);
  esbuild([entryCss, '--bundle', '--minify', '--log-level=warning', `--banner:css=${banner}`, `--outfile=${outCss}`]);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`Google Liquid Glass @ ${commit}`);
assertInlineSafe(outJs, /<\/script/i);
assertInlineSafe(outCss, /<\/style/i);
