import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from './route.mjs';

const repo = 'owner/project';
const sha = 'a'.repeat(40);
const old = 'b'.repeat(40);
const user = { login: 'coderabbitai[bot]' };
const pr = {
  head: { sha, repo: { full_name: repo } },
  state: 'open',
  committedAt: '2026-12-14T10:00:00Z',
};
const check = {
  id: 1,
  app: { slug: 'coderabbitai' },
  name: 'CodeRabbit',
  status: 'completed',
  conclusion: 'neutral',
  output: { title: 'Review rate limited' },
};
const notice = {
  user,
  body: 'Review limit reached',
  updated_at: '2026-12-14T10:00:01Z',
};
const review = { user, state: 'COMMENTED', commit_id: sha };
const claim = {
  user: { login: 'github-actions[bot]' },
  id: 10,
  body: '<!-- pr-agent-fallback sha=' + sha + ' -->\n',
};
const done = {
  ...claim,
  body: claim.body + '### Fallback review: CodeRabbit was rate-limited',
};
const state = (overrides) =>
  decide({
    repo,
    pr,
    comments: [],
    checks: [check],
    reviews: [],
    statuses: [],
    ...overrides,
  }).state;

test('only an explicit throttle from the app qualifies', () => {
  assert.equal(state({}), 'eligible');
  assert.equal(
    state({ checks: [{ ...check, output: { title: 'Review paused' } }] }),
    'skipped',
  );
  assert.equal(
    state({ checks: [{ ...check, app: { slug: 'other' } }] }),
    'no-limit',
  );
  assert.equal(state({ checks: [], comments: [notice] }), 'eligible');
  for (const c of [
    { ...notice, user: { login: 'someone' } },
    { ...notice, updated_at: '2026-12-14T09:59:59Z' },
    { ...notice, body: notice.body + ' auto-generated reply by CodeRabbit' },
  ]) {
    assert.equal(state({ checks: [], comments: [c] }), 'no-limit');
  }
});
test('newer check wins over a stale notice and pending status prevents a double review', () => {
  for (const [conclusion, result] of [
    ['success', 'finished-without-review'],
    ['skipped', 'skipped'],
    [null, 'pending'],
  ]) {
    assert.equal(
      state({
        comments: [notice],
        checks: [
          check,
          {
            ...check,
            id: 2,
            conclusion,
            status: conclusion ? 'completed' : 'in_progress',
          },
        ],
      }),
      result,
    );
  }
  assert.equal(
    state({ statuses: [{ context: 'CodeRabbit', state: 'pending' }] }),
    'pending',
  );
});
test('only submitted reviews of this commit count', () => {
  assert.equal(state({ reviews: [review] }), 'coderabbit');
  for (const r of [
    { ...review, commit_id: old },
    { ...review, body: notice.body },
    { ...review, state: 'DISMISSED' },
  ]) {
    assert.equal(state({ reviews: [r] }), 'eligible');
  }
});
test('one attempt per PR, only the completed current comment counts as reviewed', () => {
  assert.equal(state({ comments: [claim] }), 'failed');
  assert.equal(
    state({
      comments: [{ ...claim, body: claim.body + 'PR-Agent is reviewing it' }],
    }),
    'claimed',
  );
  assert.equal(state({ comments: [done] }), 'reviewed');
  assert.equal(
    state({ comments: [{ ...done, body: done.body.replace(sha, old) }] }),
    'older-review',
  );
  assert.equal(state({ comments: [{ ...done, user }] }), 'eligible');
  assert.equal(state({ comments: [claim], own: claim.id }), 'eligible');
});
test('a dispatch cannot override a changed head, fork, draft or closed PR', () => {
  assert.equal(state({ expected: old }), 'head-moved');
  assert.equal(state({ pr: { ...pr, head: { sha, repo: null } } }), 'fork');
  assert.equal(state({ pr: { ...pr, draft: true } }), 'draft');
  assert.equal(state({ pr: { ...pr, state: 'closed' } }), 'closed');
});

test('only a current head throttle from the bot can follow a label skip', () => {
  const skip = {
    ...check,
    conclusion: 'skipped',
    completed_at: pr.committedAt,
    output: { title: 'Review skipped: excluded by label configuration' },
  };
  const current = {
    ...notice,
    body:
      '<!-- This is an auto-generated comment: rate limited by coderabbit.ai -->\n' +
      '<!-- {"headCommitId":"' +
      sha +
      '"} --> **Run on-demand review**',
  };
  const afterSkip = (comment, extra = {}) =>
    state({ checks: [skip], comments: [comment], ...extra });
  assert.equal(afterSkip(current), 'eligible');
  // Seen on #3756, #3768, #3769: the notice lands a second before the check completes.
  assert.equal(
    afterSkip({ ...current, updated_at: '2026-12-14T09:59:59Z' }),
    'eligible',
  );
  assert.equal(afterSkip(current, { comments: [current, claim] }), 'failed');
  assert.equal(afterSkip(current, { reviews: [review] }), 'coderabbit');
  assert.equal(
    afterSkip(current, { checks: [{ ...skip, conclusion: 'success' }] }),
    'finished-without-review',
  );
  for (const c of [
    notice,
    { ...current, updated_at: '2026-12-14T09:59:49Z' },
    { ...current, updated_at: '2026-12-14T09:59:30Z' },
    { ...current, user: { login: 'someone' } },
    { ...current, body: current.body.replace(sha, old) },
    { ...current, body: current.body + ' auto-generated reply by CodeRabbit' },
  ])
    assert.equal(afterSkip(c), 'skipped');
});

test('a newly edited notice for another commit cannot authorize a review', () => {
  const onHead = (id) => ({
    ...notice,
    body: notice.body + ' <!-- {"headCommitId":"' + id + '"} -->',
  });
  assert.equal(state({ checks: [], comments: [onHead(old)] }), 'no-limit');
  assert.equal(state({ checks: [], comments: [onHead(sha)] }), 'eligible');
});
