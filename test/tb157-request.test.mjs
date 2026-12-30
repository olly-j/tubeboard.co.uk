import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const sha = data => createHash('sha256').update(data).digest('hex');
const text = readFileSync(new URL('../docs/release/tb157-request.yml', import.meta.url), 'utf8');
// Refuse to execute edited shell blocks without a separate review of the exact file.
assert.equal(sha(text), 'af5b26d963a2b0ffb2bb7584eb07098ac4c37629924d9c848ed495be83f836e8');
const scripts = [...text.matchAll(/^        run: \|\n((?:          [^\n]*\n)+)/gm)]
  .map(m => m[1].replace(/^          /gm, ''));
assert.equal(scripts.length, 2);
const [bind, review] = scripts;
const env = {
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: 'olly-j/tubeboard.co.uk',
  GITHUB_REPOSITORY_ID: '1268224894', GITHUB_REPOSITORY_OWNER_ID: '75491126',
  GITHUB_REF: 'refs/heads/main', PROTECTED_REF: 'true',
  WORKFLOW_REF: 'olly-j/tubeboard.co.uk/.github/workflows/tb157-request.yml@refs/heads/main',
  WORKFLOW_SHA: '1'.repeat(40), GITHUB_SHA: '1'.repeat(40),
  GITHUB_RUN_ID: '1234', GITHUB_RUN_ATTEMPT: '1',
  DISPATCHER_ID: '42', DISPATCH_ACTOR_ID: '42', REQUESTED_BY: 'dispatcher-test',
  STARTED_BY: 'dispatcher-test', COMMITMENT: sha('public test input')
};
function run(script, input) {
  const dir = mkdtempSync(join(tmpdir(), 'tb157-'));
  const file = join(dir, 'summary');
  try {
    const result = spawnSync('/bin/bash', ['--noprofile', '--norc', '-e', '-c', script], {
      env: { PATH: '/usr/bin:/bin', ...input, GITHUB_OUTPUT: file, GITHUB_STEP_SUMMARY: file },
      encoding: 'utf8', timeout: 3000
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
    return { status: result.status, summary: existsSync(file) ? readFileSync(file, 'utf8') : '' };
  } finally {
    rmSync(dir, { recursive: true });
  }
}
test('request is outside Actions, needs owner review and has no production adapter', () => {
  assert.equal(existsSync(new URL('../.github/workflows/tb157-request.yml', import.meta.url)), false);
  assert.match(text, /permissions: \{\}\n/);
  assert.match(text, /cancel-in-progress: false/);
  assert.match(text, /needs: bind[\s\S]+environment: tb157-attended-website/);
  assert.doesNotMatch(text, /secrets\.|: write|uses:|curl|flyctl|self-hosted|pull_request|schedule:/i);
});
test('the actual workflow shell binds a single run, its source and sealed intent', () => {
  const release = '4141b1fee705cf243d9a2aaa80cd0bfc43b182fb';
  const layer = '5c1a7b10f226070a09248c63c78d1afb491598a5b81e52128b12e608c5165ce9';
  const id = sha(['tb157-v1', env.GITHUB_REPOSITORY_ID, env.GITHUB_REPOSITORY_OWNER_ID,
    env.WORKFLOW_REF, env.WORKFLOW_SHA, '1234', '1', '42', release, layer, env.COMMITMENT, ''].join('\n'));
  const result = run(bind, env);
  assert.equal(result.status, 0);
  assert.equal(result.summary, 'request=' + id + '\nTB-157 request ' + id +
    '\nRelease ' + release + '\nLayer ' + layer + '\nIntent ' + env.COMMITMENT + '\n');
  for (const edit of [{ GITHUB_RUN_ID: '1235' }, { COMMITMENT: sha('other') },
    { DISPATCHER_ID: '43', DISPATCH_ACTOR_ID: '43' },
    { GITHUB_SHA: '2'.repeat(40), WORKFLOW_SHA: '2'.repeat(40) }]) {
    const other = run(bind, { ...env, ...edit });
    assert.equal(other.status, 0);
    assert.ok(!other.summary.includes(id));
  }
  assert.equal(run(review, { REQUEST: id }).status, 0);
  assert.notEqual(run(review, { REQUEST: '0'.repeat(64) }).status, 0);
  assert.notEqual(run(review, { REQUEST: id + '\nextra=1' }).status, 0);
});
const rejects = [
  { GITHUB_EVENT_NAME:'push' }, { GITHUB_REPOSITORY:'fork/tubeboard.co.uk' },
  { GITHUB_REPOSITORY_ID:'1' }, { GITHUB_REPOSITORY_OWNER_ID:'1' },
  { GITHUB_REF:'refs/tags/main' }, { PROTECTED_REF:'false' },
  { WORKFLOW_REF: env.WORKFLOW_REF + '-other' }, { WORKFLOW_SHA:'f'.repeat(40) },
  { GITHUB_SHA:'z'.repeat(40), WORKFLOW_SHA:'z'.repeat(40) },
  { GITHUB_RUN_ID:'0' }, { GITHUB_RUN_ATTEMPT:'2' }, { DISPATCHER_ID:'' },
  { DISPATCH_ACTOR_ID:'41' }, { STARTED_BY:'other' },
  { REQUESTED_BY:'olly-j', STARTED_BY:'olly-j' },
  { DISPATCHER_ID:'75491126', DISPATCH_ACTOR_ID:'75491126' },
  { COMMITMENT:'0'.repeat(64) }, { COMMITMENT:env.COMMITMENT + '\nextra=1' },
  { COMMITMENT:'$(echo unsafe)' }
];
for (const [i, edit] of rejects.entries()) {
  test('refuse untrusted input ' + (i + 1) + ' (' + Object.keys(edit).join(', ') + ')', () => {
    const result = run(bind, { ...env, ...edit });
    assert.notEqual(result.status, 0);
    assert.equal(result.summary, '');
  });
}
