#!/usr/bin/env node
/**
 * Reproducible local build script for prebundling Vanilla Google Liquid Glass
 * assets into single offline-ready CSS and IIFE JS files for the Entropy Swarm MCP App.
 *
 * Bundles verbatim unmodified resources from KiarashAhmadi/kas-design
 * (`skills/google-liquid-glass/resources/`) with zero runtime dependencies and zero
 * external network requests.
 *
 * Usage:
 *   node plugins/entropy-swarm/mcp/vendor/google-liquid-glass/build.mjs \
 *     --source /path/to/kas-design/skills/google-liquid-glass/resources
 *
 * Or set GLG_RESOURCES_DIR to that directory.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseArgs(argv) {
  let source = process.env.GLG_RESOURCES_DIR || '';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--source' && argv[i + 1]) {
      source = argv[i + 1];
      i += 1;
    } else if (argv[i].startsWith('--source=')) {
      source = argv[i].slice('--source='.length);
    }
  }
  if (!source.trim()) {
    throw new Error(
      'Missing source directory. Pass --source /path/to/kas-design/skills/google-liquid-glass/resources ' +
        'or set GLG_RESOURCES_DIR.'
    );
  }
  return { source: path.resolve(source) };
}

function getSourceCommit(sourceDir) {
  try {
    return execFileSync('git', ['-C', sourceDir, 'rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'unknown';
  }
}

function runEsbuild(args) {
  try {
    execFileSync('esbuild', args, { stdio: 'inherit' });
    return;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  execFileSync('npx', ['--yes', 'esbuild', ...args], { stdio: 'inherit' });
}

function main() {
  const { source } = parseArgs(process.argv.slice(2));
  const coreEntry = path.join(source, 'core', 'index.js');
  const componentsEntry = path.join(source, 'components', 'index.js');
  const cssEntry = path.join(source, 'components', 'components.css');

  for (const required of [
    coreEntry,
    componentsEntry,
    cssEntry,
    path.join(source, 'tokens.css'),
    path.join(source, 'components', 'actions.css'),
    path.join(source, 'components', 'inputs.css'),
    path.join(source, 'components', 'overlays.css'),
  ]) {
    if (!fs.existsSync(required)) {
      throw new Error(`Missing required Google Liquid Glass source file: ${required}`);
    }
  }

  const commit = getSourceCommit(source);
  const banner = `/* Google Liquid Glass (KiarashAhmadi/kas-design @ ${commit}) — bundled verbatim from skills/google-liquid-glass/resources/ */`;

  const outJs = path.join(__dirname, 'google-liquid-glass.bundle.js');
  const outCss = path.join(__dirname, 'google-liquid-glass.bundle.css');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glg-bundle-'));
  const entryPath = path.join(tmpDir, 'entry.js');

  try {
    const entryCode = [
      `export * from ${JSON.stringify(coreEntry)};`,
      `export * from ${JSON.stringify(componentsEntry)};`,
      '',
    ].join('\n');
    fs.writeFileSync(entryPath, entryCode, 'utf8');

    runEsbuild([
      entryPath,
      '--bundle',
      '--format=iife',
      '--global-name=GoogleLiquidGlass',
      '--platform=browser',
      '--target=es2022',
      '--minify',
      `--banner:js=${banner}`,
      `--outfile=${outJs}`,
    ]);

    runEsbuild([
      cssEntry,
      '--bundle',
      '--minify',
      `--banner:css=${banner}`,
      `--outfile=${outCss}`,
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const jsText = fs.readFileSync(outJs, 'utf8');
  const cssText = fs.readFileSync(outCss, 'utf8');

  if (/<\/script/i.test(jsText)) {
    throw new Error('Built JS bundle contains literal </script sequence; unsafe for inline HTML.');
  }
  if (/<\/style/i.test(cssText)) {
    throw new Error('Built CSS bundle contains literal </style sequence; unsafe for inline HTML.');
  }

  const urls = [...(jsText.match(/https?:\/\/[^\s"'`)>\\]+/g) || []), ...(cssText.match(/https?:\/\/[^\s"'`)>\\]+/g) || [])]
    .filter((u) => u !== 'http://www.w3.org/2000/svg');
  if (urls.length > 0) {
    throw new Error(`Unexpected external URLs found in offline bundle: ${[...new Set(urls)].join(', ')}`);
  }

  console.log(
    `Built Google Liquid Glass bundles from ${source} (@ ${commit}):\n` +
      `  CSS: ${outCss} (${(Buffer.byteLength(cssText) / 1024).toFixed(1)} KiB)\n` +
      `  JS:  ${outJs} (${(Buffer.byteLength(jsText) / 1024).toFixed(1)} KiB)`
  );
}

main();
