import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const words = readFileSync(join(root, 'scripts', 'banned-words.txt'), 'utf8')
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line.length > 0 && !line.startsWith('#'));

if (words.length === 0) {
  console.error('scripts/banned-words.txt is empty');
  process.exit(1);
}

const pattern = new RegExp(`\\b(?:${words.map(escapeRegExp).join('|')})\\b`, 'i');
const packagesDir = join(root, 'packages');
const files = [];

for (const name of readdirSync(packagesDir)) {
  const src = join(packagesDir, name, 'src');
  try {
    if (!statSync(src).isDirectory()) continue;
  } catch {
    continue;
  }
  collectSources(src, files);
}

const hits = [];
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    if (pattern.test(lines[index] ?? '')) {
      const rel = relative(root, file).split('\\').join('/');
      hits.push(`${rel}:${index + 1}`);
    }
  }
}

if (hits.length > 0) {
  for (const hit of hits) console.error(hit);
  process.exit(1);
}

function collectSources(dir, out) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      if (name === 'node_modules' || name === 'dist') continue;
      collectSources(path, out);
      continue;
    }
    if (/\.(?:ts|tsx|js|mjs|cjs)$/.test(name)) out.push(path);
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
