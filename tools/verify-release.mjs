import { access, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { releaseConfigFromEnvironment } from './earth-surface/release-config.mjs';

const root = path.resolve(import.meta.dirname, '..');
const conflictPattern = /^(<<<<<<<|=======|>>>>>>>)(?: .*)?$/m;
const sourceRoots = ['src', 'public'];
const sourceFiles = ['package.json', 'webpack.config.js', 'tsconfig.json'];
const sourceOnly = process.argv.includes('--source-only');
// ビルド生成物。fresh clone では存在しない。
const generatedArtifact = 'docs/index.html';

// ファイルの有無だけを調べる。生成物の不在は呼び出し側が扱う。
async function exists(relativePath) {
  try {
    await access(path.join(root, relativePath));
    return true;
  } catch {
    return false;
  }
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${name} requires a value`);
  return value;
}

function argumentValues(name) {
  const values = [];
  for (let index = 0; index < process.argv.length; index += 1) {
    if (process.argv[index] !== name) continue;
    const value = process.argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${name} requires a value`);
    values.push(value);
    index += 1;
  }
  return values;
}

async function collectFiles(relativePath) {
  const absolutePath = path.join(root, relativePath);
  const entries = await readdir(absolutePath, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const child = path.join(relativePath, entry.name);
    if (entry.isDirectory()) files.push(...await collectFiles(child));
    else if (entry.isFile()) files.push(child);
  }
  return files;
}

const checkedFiles = [...sourceFiles];
for (const sourceRoot of sourceRoots) checkedFiles.push(...await collectFiles(sourceRoot));
const generatedArtifactExists = await exists(generatedArtifact);
if (generatedArtifactExists) checkedFiles.push(generatedArtifact);

const conflicted = [];
for (const file of checkedFiles) {
  const contents = await readFile(path.join(root, file), 'utf8');
  if (conflictPattern.test(contents)) conflicted.push(file);
}
if (conflicted.length > 0) {
  throw new Error(`Unresolved conflict marker(s): ${conflicted.join(', ')}`);
}

const earthSurfaceBaseUrl = argumentValue('--earth-surface-base-url');
if (earthSurfaceBaseUrl !== undefined) {
  const releaseArguments = ['--base-url', earthSurfaceBaseUrl];
  const earthSurfaceDatasetId = argumentValue('--earth-surface-dataset-id');
  if (earthSurfaceDatasetId !== undefined) releaseArguments.push('--dataset-id', earthSurfaceDatasetId);
  for (const origin of argumentValues('--earth-surface-allowed-origin')) {
    releaseArguments.push('--allowed-origin', origin);
  }
  const checked = releaseConfigFromEnvironment(releaseArguments);
  console.log(`Earth surface release configuration passed: ${checked.datasetId} (${checked.origin}).`);
}

if (sourceOnly) {
  const skipped = generatedArtifactExists
    ? ''
    : ` Generated artifact ${generatedArtifact} is missing; skipped from the conflict scan.`;
  console.log(`Source verification passed: ${checkedFiles.length} files have no conflict markers.${skipped}`);
  process.exit(0);
}

if (!generatedArtifactExists) {
  throw new Error(
    `Generated artifact ${generatedArtifact} is missing; run \`npm run build\` first and then verify the release.`,
  );
}

const html = await readFile(path.join(root, generatedArtifact), 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)].map((match) => match[1]);
const entryScripts = scripts.filter((src) => /(?:^|\/)main\.[a-f0-9]+\.js(?:[?#].*)?$/i.test(src));
if (scripts.length !== 1 || entryScripts.length !== 1) {
  throw new Error(
    `Expected one generated script and one main entry in docs/index.html; found scripts=${scripts.length}, main=${entryScripts.length}`,
  );
}

console.log(`Release verification passed: ${checkedFiles.length} files have no conflict markers; one entry script (${entryScripts[0]}).`);
