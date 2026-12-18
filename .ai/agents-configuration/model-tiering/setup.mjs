#!/usr/bin/env node
// Install the four ARC model-tiering roles in the global OpenCode config, or remove them.
// Usage: node setup.mjs [--mappings <path>] [--config-dir <path>]
//        node setup.mjs --remove [--config-dir <path>]
//        node setup.mjs --list
// The config dir defaults to `opencode debug paths config`. Mappings default to
// <config dir>/arc/model-roles.json; --mappings copies the given file there.
// --list prints the enabled models and their variants, for choosing mappings.
// No installs, provider changes, or inference. Node built-ins only.
import {copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const roles = ['arc-design-strong', 'arc-explore-cheap', 'arc-implement-balanced', 'arc-implement-strong'];

function fail(message) {
  console.error(`${message} No configuration written.`);
  process.exit(1);
}
// The parser's message quotes text near the error, so it is left out for files
// that may hold credentials (the global config).
function readJson(path, what, quoteError = true) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    fail(`Cannot parse ${what} (${path})${quoteError ? `: ${error.message}` : ''}. JSONC is not supported.`);
  }
}
function opencode(args) {
  const result = spawnSync('opencode', args, {encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024});
  return result.error || result.status !== 0 ? undefined : result.stdout;
}

const args = process.argv.slice(2).filter((a) => a !== '--'); // pnpm may pass `--` through
const remove = args.includes('--remove');
const option = (name) => {
  const at = args.indexOf(name);
  if (at === -1) return undefined;
  if (!args[at + 1] || args[at + 1].startsWith('--')) fail(`${name} needs a path.`);
  return resolve(args[at + 1]);
};
const known = ['--remove', '--mappings', '--config-dir', '--list'];
const unknown = args.filter((a, i) => a.startsWith('--') ? !known.includes(a) : !['--mappings', '--config-dir'].includes(args[i - 1]));
if (unknown.length) fail(`Unknown argument ${unknown[0]}. See the usage at the top of setup.mjs.`);
if (args.includes('--list')) {
  // IDs and variants only: the full catalog also holds provider settings such as endpoints.
  if (args.length > 1) fail('--list takes no other arguments.');
  let enabled = fetchCatalog().filter((m) => m.enabled);
  if (!enabled.length) {
    // A freshly started OpenCode may still be loading providers; re-check once.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
    enabled = fetchCatalog().filter((m) => m.enabled);
  }
  if (!enabled.length) fail('No enabled models; is OpenCode logged in?');
  for (const m of enabled) {
    const variants = (m.variants ?? []).map((v) => v.id).join(',');
    console.log(variants ? `${m.providerID}/${m.id} ${variants}` : `${m.providerID}/${m.id}`);
  }
  process.exit(0);
}
const mappingsFlag = option('--mappings');
if (remove && mappingsFlag) fail('--remove does not take --mappings.');

const configDir = option('--config-dir') ?? opencode(['debug', 'paths', 'config'])?.trim();
if (!configDir) fail('Cannot find the global OpenCode config folder (opencode debug paths config failed).');
const configFile = join(configDir, 'opencode.json');
const arcDir = join(configDir, 'arc');
const workflowFile = join(arcDir, 'WORKFLOW.md');
const mappingsFile = join(arcDir, 'model-roles.json');
if (existsSync(join(configDir, 'opencode.jsonc'))) {
  fail(`${join(configDir, 'opencode.jsonc')} exists. This script only edits plain JSON (opencode.json).`);
}
const config = existsSync(configFile) ? readJson(configFile, 'global config', false) : {$schema: 'https://opencode.ai/config.json'};

function writeConfig() {
  if (existsSync(configFile)) {
    const backup = `${configFile}.bak-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`;
    copyFileSync(configFile, backup);
    console.log(`Backed up the global config to ${backup}`);
  }
  writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n');
}

if (remove) {
  const present = roles.filter((role) => config.agents?.[role]);
  if (present.length) {
    for (const role of present) delete config.agents[role];
    if (Object.keys(config.agents).length === 0) delete config.agents;
    writeConfig();
  }
  // Drop the references before the file they point to.
  rmSync(workflowFile, {force: true});
  if (existsSync(arcDir) && readdirSync(arcDir).length === 0) rmdirSync(arcDir);
  console.log(`Removed ${present.length} ARC role(s) from ${configFile}.`);
  if (existsSync(mappingsFile)) console.log(`Kept your model choices in ${mappingsFile}; delete it if you no longer need it.`);
  process.exit(0);
}

const mappingsPath = mappingsFlag ?? mappingsFile;
if (!existsSync(mappingsPath)) fail(`Missing ${mappingsPath}; see README.md "Set up or change models".`);
const models = readJson(mappingsPath, 'model mappings');
const template = readJson(join(here, 'agents.template.json'), 'template');

function fetchCatalog() {
  const listed = opencode(['api', 'model.list', '--param', `location[directory]=${repo}`]);
  if (!listed) fail('Cannot obtain the installed model catalog.');
  return JSON.parse(listed).data;
}
const parsed = roles.map((role) => {
  const ref = models[role];
  const match = typeof ref === 'string' && /^([^/#]+)\/([^#]+)(?:#([^#]+))?$/.exec(ref);
  if (!match) fail(`Missing or invalid explicit model for ${role}.`);
  return {role, ref, provider: match[1], id: match[2], variant: match[3]};
});
const find = (list, p) => list.find((m) => m.providerID === p.provider && m.id === p.id && m.enabled);
let catalog = fetchCatalog();
if (parsed.some((p) => !find(catalog, p))) {
  // A freshly started OpenCode may still be loading providers; re-check once.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
  catalog = fetchCatalog();
}
for (const {role, ref, variant, ...p} of parsed) {
  const entry = find(catalog, p);
  if (!entry) fail(`Unavailable model for ${role}.`);
  if (variant && !(entry.variants ?? []).some((v) => v.id === variant)) fail(`Unavailable variant for ${role}.`);
  template.agents[role].disabled = false;
  template.agents[role].model = ref;
}
// Availability is not approval. The operator must approve every mapping first.
// Preserve unrelated global settings. These four roles are owned here; make
// deliberate permission changes in the template, not the generated output.
config.agents ??= {};
for (const role of roles) config.agents[role] = template.agents[role];

// Write the workflow before the roles that reference it: OpenCode silently
// replaces a missing {file:} target with empty text.
mkdirSync(arcDir, {recursive: true});
copyFileSync(join(here, 'WORKFLOW.md'), workflowFile);
if (mappingsFlag) writeFileSync(mappingsFile, JSON.stringify(Object.fromEntries(parsed.map((p) => [p.role, p.ref])), null, 2) + '\n');
writeConfig();
console.log(`Installed the four ARC roles in ${configFile}, with the workflow in ${workflowFile}.`);
console.log('Run the smoke check before use.');
