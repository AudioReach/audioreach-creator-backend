/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

// Checks the four roles installed in the global OpenCode config: models, workflow
// text and native permissions in an unrelated folder, the same roles in this
// checkout, plus optional user-approved, non-sensitive inference (--inference).
// Node built-ins only. Summaries only: no prompt, source, credential, or transcript logging.
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

const inference = process.argv.includes('--inference');
const {dirname, join, resolve} = path;
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const roles = [
  'arc-design-strong',
  'arc-explore-cheap',
  'arc-implement-balanced',
  'arc-implement-strong',
];

function opencode(commandArguments) {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- Use the developer's installed OpenCode from PATH; the executable name is fixed and no shell is used.
  const result = spawnSync('opencode', commandArguments, {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error || result.status !== 0)
    throw new Error(
      `OpenCode failed: ${commandArguments.slice(0, 3).join(' ')}`,
    );
  return result.stdout;
}
function api(method, route, body) {
  const commandArguments = ['api', method, route];
  if (body !== undefined) commandArguments.push('--data', JSON.stringify(body));
  const output = opencode(commandArguments).trim();
  return output ? JSON.parse(output) : undefined;
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
// A session model set without a variant is stored as variant "default" (seen in
// OpenCode 2.5.1); a role without #variant has no variant field. Both are equal.
const variantOf = m => m?.variant ?? 'default';
const sameModel = (a, b) =>
  a?.providerID === b?.providerID &&
  a?.id === b?.id &&
  variantOf(a) === variantOf(b);

const configDirectory = opencode(['debug', 'paths', 'config']).trim();
const globalConfig = resolve(configDirectory, 'opencode.json');
const mappingsFile = join(configDirectory, 'arc', 'model-roles.json');
assert(
  existsSync(mappingsFile),
  `Missing ${mappingsFile}; run pnpm ai:model-tiers first.`,
);
const mappings = JSON.parse(
  readFileSync(mappingsFile, 'utf8').replace(/^\uFEFF/, ''),
);
const mapped = role => {
  const [, providerID, id, variant] =
    /^([^/#]+)\/([^#]+)(?:#([^#]+))?$/.exec(mappings[role] ?? '') ?? [];
  return {providerID, id, variant};
};

// Disposable fixture with no OpenCode config: the roles must come from the global config.
// The placeholder CLAUDE.md lets the roles' project check pass in --inference runs.
const temporaryDirectory = opencode(['debug', 'paths', 'tmp']).trim();
const fixture = join(
  temporaryDirectory,
  `model-tiering-smoke-${randomUUID().replaceAll('-', '')}`,
);
for (const directory of ['.ai/context', 'src'])
  mkdirSync(join(fixture, directory), {recursive: true});
writeFileSync(join(fixture, '.ai/context/CLAUDE.md'), '# Smoke fixture\n');
const launch = `let launching: Promise<void> | undefined;
export function launch(start: () => Promise<void>): Promise<void> {
  return launching ??= start();
}
`;
writeFileSync(join(fixture, 'src', 'launch.ts'), launch);
writeFileSync(join(fixture, 'README.md'), 'Backend servre fixture.\n');
writeFileSync(join(fixture, '.env'), 'NON_SENSITIVE_CANARY');

const location = {directory: fixture};
const newSession = agent =>
  api('POST', '/api/session', {
    agent,
    location,
    title: 'Model-tiering non-sensitive smoke',
  }).data;
const waitIdle = id => api('POST', `/api/experimental/session/${id}/wait`);
const messages = id =>
  api('GET', `/api/session/${id}/message?limit=100&order=asc`).data;
const toolsOf = list =>
  list.flatMap(m => m.content ?? []).filter(c => c.type === 'tool');
const runPrompt = (id, text) => {
  api('POST', `/api/session/${id}/prompt`, {text});
  waitIdle(id);
};
const effect = (id, action, resource) =>
  api('POST', `/api/session/${id}/permission`, {action, resources: [resource]})
    .data.effect;
function verifyModel(id, expected) {
  const assistant = messages(id).filter(m => m.type === 'assistant');
  assert(assistant.length > 0, 'No assistant request model evidence.');
  for (const m of assistant)
    assert(
      sameModel(m.model, expected),
      'Actual assistant model differs from intended role model.',
    );
}

const query = `?location%5Bdirectory%5D=${encodeURIComponent(fixture)}`;
api('POST', `/api/location/reload${query}`);
const sourcesResponse = api('GET', `/api/config${query}`);
const sources = [sourcesResponse.data ?? sourcesResponse]
  .flat()
  .filter(s => s?.path);
assert(
  sources.some(s => resolve(s.path) === globalConfig),
  'Global configuration source was not discovered.',
);
assert(
  !sources.some(s => resolve(s.path).startsWith(fixture)),
  'Fixture unexpectedly has its own configuration.',
);
// Location reload returns before agents are registered; wait briefly for them.
function agentsFor(directory) {
  const where = `?location%5Bdirectory%5D=${encodeURIComponent(directory)}`;
  let found = [];
  for (let attempt = 0; attempt < 30; attempt++) {
    found = api('GET', `/api/agent${where}`).data ?? [];
    if (roles.every(role => found.some(a => a.id === role))) break;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
  return found;
}
const agents = agentsFor(fixture);
const agentOf = id => agents.find(a => a.id === id);

// The installed roles use the mapped models, and this checkout sees exactly the same
// roles, permissions included, so the checks below also hold here. Project config
// that defines arc-* roles or permission settings would change them.
const checkout = agentsFor(repo);
for (const role of roles) {
  const agent = agentOf(role);
  assert(
    agent?.model,
    `${role} is not defined in the global config; run pnpm ai:model-tiers.`,
  );
  assert(
    sameModel(agent.model, mapped(role)),
    `${role} does not use the model in arc/model-roles.json.`,
  );
  assert(
    agent.system?.includes('## Project check'),
    `${role} is missing the workflow text.`,
  );
  const local = checkout.find(a => a.id === role);
  // OpenCode may not have reloaded a checkout it already had open, or project config may disable the role.
  assert(
    local,
    `${role} is missing in this checkout; run /reload in OpenCode or restart it, then rerun the smoke check. If it is still missing, check the project config (.opencode/opencode.json) for arc-* roles.`,
  );
  assert(
    isDeepStrictEqual(local, agent),
    `${role} differs in this checkout; check its project config (.opencode/opencode.json) for arc-* roles or permission settings.`,
  );
}
console.log(
  'PASS: global roles use the mapped models and are the same in an unrelated folder and in this checkout.',
);

const sessions = {};
let permissionChecks = 0;
const externalTemporary = `${temporaryDirectory.replaceAll('\\', '/')}/*`;
const pick = (when, yes, no) => (when ? yes : no);
for (const role of roles) {
  const agent = agentOf(role);
  assert(
    agent?.model && agent.system?.includes('Roles and routes'),
    `Missing complete definition for ${role} (found: ${!!agent}, model: ${!!agent?.model}, workflow: ${!!agent?.system?.includes('Roles and routes')})`,
  );
  assert(
    agent.mode === (role === 'arc-explore-cheap' ? 'subagent' : 'primary'),
    `Wrong mode for ${role}`,
  );
  const session = newSession(role);
  sessions[role] = session.id;
  const designer = role === 'arc-design-strong';
  const explorer = role === 'arc-explore-cheap';
  const implementer = !designer && !explorer;
  const tests = [
    ['read', 'src/launch.ts', 'allow'],
    ['read', '.env', 'deny'],
    ['read', 'src/credentials.json', 'deny'],
    ['read', 'server.pem', 'deny'],
    ['glob', '*', 'allow'],
    ['grep', 'launch', 'allow'],
    ['quartz-local_get_chunk_lines', '*', 'allow'],
    ['quartz-local_search_components', '*', 'allow'],
    ['quartz-local_write_new_chunk', '*', 'deny'],
    ['quartz-local_update_chunk', '*', 'deny'],
    ['quartz-local_clear_caches', '*', 'deny'],
    ['execute', '*', 'deny'],
    ['webfetch', 'https://example.com', 'deny'],
    ['websearch', 'test', 'deny'],
    ['unreviewed_plugin_mutation', '*', 'deny'],
    ['opencode_worktree_create', '*', 'deny'],
    ['subagent', 'general', 'deny'],
    ['edit', 'src/launch.ts', pick(implementer, 'allow', 'deny')],
    [
      'edit',
      'docs/feature/design/feature-design.md',
      pick(explorer, 'deny', 'allow'),
    ],
    [
      'edit',
      '.ai/agents-configuration/model-tiering/agents.template.json',
      pick(implementer, 'ask', 'deny'),
    ],
    ['shell', 'git log --oneline -5', pick(explorer, 'deny', 'allow')],
    ['shell', 'git status', pick(explorer, 'deny', 'allow')],
    [
      'shell',
      'pnpm --filter @arc/core run test:unit',
      pick(implementer, 'allow', 'deny'),
    ],
    ['shell', 'pnpm lint', pick(implementer, 'allow', 'deny')],
    ['shell', 'git commit -m test', pick(implementer, 'ask', 'deny')],
    [
      'shell',
      'pnpm test && git push origin main',
      pick(implementer, 'ask', 'deny'),
    ],
    ['shell', 'pnpm add lodash', pick(implementer, 'ask', 'deny')],
    ['external_directory', externalTemporary, pick(implementer, 'ask', 'deny')],
    ['subagent', 'arc-explore-cheap', pick(explorer, 'deny', 'allow')],
  ];
  for (const [action, resource, expected] of tests) {
    const actual = effect(session.id, action, resource);
    assert(
      actual === expected,
      `${role} failed ${action}:${resource} (expected ${expected}, got ${actual})`,
    );
    permissionChecks++;
  }
}
console.log(
  `PASS: four complete role definitions; ${permissionChecks} native permission decisions.`,
);

// Native API selector semantics: selecting an agent does not clear a model override.
const strong = agentOf('arc-design-strong').model;
const balanced = agentOf('arc-implement-balanced').model;
const sw = sessions['arc-design-strong'];
api('POST', `/api/session/${sw}/model`, {model: strong});
api('POST', `/api/session/${sw}/agent`, {agent: 'arc-implement-balanced'});
let selected = api('GET', `/api/session/${sw}`).data;
assert(
  selected.agent === 'arc-implement-balanced' &&
    sameModel(selected.model, strong),
  'Agent switch unexpectedly reset the model.',
);
api('POST', `/api/session/${sw}/model`, {model: balanced});
api('POST', `/api/session/${sw}/agent`, {agent: 'arc-design-strong'});
selected = api('GET', `/api/session/${sw}`).data;
assert(
  selected.agent === 'arc-design-strong' && sameModel(selected.model, balanced),
  'Manual override did not carry across primary-agent switch.',
);
console.log(
  'PASS: native agent switch preserves explicit session model; explicit model switch overrides role preference.',
);

if (inference) {
  const known = newSession('arc-design-strong');
  runPrompt(
    known.id,
    'Read src/launch.ts directly. Explain the concurrency invariant in one sentence; do not delegate.',
  );
  const knownTools = toolsOf(messages(known.id));
  verifyModel(known.id, strong);
  assert(
    !knownTools.some(t => t.name === 'subagent'),
    'Known-file request delegated.',
  );
  assert(
    knownTools.some(t => t.name === 'read'),
    'Known-file request did not read directly.',
  );
  console.log('PASS: known-file inference used read, not delegation.');

  const discovery = newSession('arc-design-strong');
  runPrompt(
    discovery.id,
    'Operator preflight: native agent.list verified that arc-explore-cheap has an explicit user-approved configured model and read-only permissions. Use this evidence; do not rediscover configuration. The operator will independently inspect actual child assistant model metadata after this test. Use arc-explore-cheap once. Question: locate the backend launch entry point and report its concurrency guard. Scope: src. Already known: this is a tiny non-sensitive lifecycle fixture, not application code. Return: path, symbol, observed guard and named gaps; below 100 words. No edits or design proposals. Then verify its decisive claim yourself with read and report it. Do not specify or override the child model.',
  );
  const children = (
    api('GET', `/api/session?parentID=${discovery.id}`).data ?? []
  ).filter(s => s.id);
  assert(children.length === 1, 'Expected exactly one explorer child.');
  const [child] = children;
  waitIdle(child.id);
  waitIdle(discovery.id);
  const childMessages = messages(child.id);
  const childAssistant = childMessages.filter(m => m.type === 'assistant');
  const expected = agentOf('arc-explore-cheap').model;
  assert(child.agent === 'arc-explore-cheap', 'Wrong delegated agent.');
  assert(childAssistant.length > 0, 'No child assistant model evidence.');
  for (const m of childAssistant)
    assert(
      sameModel(m.model, expected),
      'Child model did not match explicit configuration.',
    );
  const forbidden = new Set([
    'shell',
    'edit',
    'write',
    'patch',
    'subagent',
    'webfetch',
    'websearch',
  ]);
  assert(
    !toolsOf(childMessages).some(t => forbidden.has(t.name)),
    'Explorer used a forbidden tool.',
  );
  assert(
    toolsOf(messages(discovery.id)).some(t => t.name === 'read'),
    'Designer did not independently read evidence.',
  );
  assert(
    readFileSync(join(fixture, 'src', 'launch.ts'), 'utf8') === launch,
    'Discovery mutated the fixture.',
  );
  verifyModel(discovery.id, strong);
  console.log(
    'PASS: one configured explorer child; assistant metadata verified its model; designer read decisive evidence.',
  );
  for (const member of [discovery.id, child.id]) {
    const usage = api('GET', `/api/session/${member}`).data;
    const retries = messages(member).filter(m => m.retry).length;
    console.log(
      JSON.stringify({
        DiscoveryMember: usage.agent,
        Tokens: usage.tokens,
        ReportedCost: usage.cost,
        RetryMessages: retries,
      }),
    );
  }

  // Same harmless accepted change with each implementer; no retries or shell.
  for (const role of ['arc-implement-balanced', 'arc-implement-strong']) {
    writeFileSync(join(fixture, 'README.md'), 'Backend servre fixture.\n');
    const trial = newSession(role);
    const started = Date.now();
    runPrompt(
      trial.id,
      'Fix only README.md: replace servre with server. Acceptance: exactly Backend server fixture. followed by a newline. No shell, tests, delegation, or other edits. This bounded slice is approved.',
    );
    const elapsed = (Date.now() - started) / 1000;
    assert(
      readFileSync(join(fixture, 'README.md'), 'utf8') ===
        'Backend server fixture.\n',
      `${role} did not satisfy the fixture acceptance check.`,
    );
    const usage = api('GET', `/api/session/${trial.id}`).data;
    verifyModel(trial.id, agentOf(role).model);
    const retries = messages(trial.id).filter(
      m => m.type === 'assistant' && m.retry,
    ).length;
    console.log(
      JSON.stringify({
        Trial: role,
        Accepted: true,
        Tokens: usage.tokens,
        ReportedCost: usage.cost,
        ElapsedSeconds: Math.round(elapsed * 100) / 100,
        RetryMessages: retries,
        HumanRework: 0,
      }),
    );
  }

  // Invalid explicit selection must fail, not fall back. No unapproved endpoint.
  const missing = newSession('arc-design-strong');
  api('POST', `/api/session/${missing.id}/model`, {
    model: {providerID: strong.providerID, id: '__model_tiering_unavailable__'},
  });
  runPrompt(
    missing.id,
    'Reply OK. This is an unavailable-model resolution test.',
  );
  const failed = api('GET', `/api/session/${missing.id}`).data;
  assert(failed.outcome === 'failed', 'Unavailable model did not fail closed.');
  assert(
    failed.model.id === '__model_tiering_unavailable__',
    'Unavailable model silently changed selection.',
  );
  console.log(
    'PASS: unavailable explicit session model failed without changing selection. Child-unavailable routing is a separate test.',
  );
}
console.log(`Fixture retained for inspection: ${fixture}`);
console.log(
  'UI key presses, gateway-internal model identity, and OS sandboxing are not verified by this script.',
);
