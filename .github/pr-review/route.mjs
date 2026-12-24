import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const bot = 'coderabbitai[bot]';
const limited =
  /rate limited by coderabbit\.ai|review (?:rate limited|limit reached)|reached a temporary pr review limit/i;
const sameRun = 10_000;
const marker = /^<!-- pr-agent-fallback sha=([a-f0-9]{40}) -->/;

export function decide({
  pr,
  comments,
  checks,
  reviews,
  statuses,
  repo,
  expected,
  own,
}) {
  const sha = pr.head.sha;
  if (pr.state !== 'open' || pr.draft)
    return { state: pr.draft ? 'draft' : 'closed' };
  if (pr.head.repo?.full_name !== repo) return { state: 'fork' };
  if (expected && sha !== expected) return { state: 'head-moved' };
  const review = reviews.find(
    (r) =>
      r.user?.login === bot &&
      r.commit_id === sha &&
      ['APPROVED', 'COMMENTED', 'CHANGES_REQUESTED'].includes(r.state) &&
      !limited.test(r.body ?? ''),
  );
  if (review) return { state: 'coderabbit', url: review.html_url };
  const claims = comments.filter(
    (c) =>
      c.user?.login === 'github-actions[bot]' &&
      marker.test(c.body) &&
      (own == null || c.id !== own),
  );
  const done = claims.find(
    (c) =>
      c.body.match(marker)[1] === sha && /^### Fallback review/m.test(c.body),
  );
  if (done) return { state: 'reviewed', url: done.html_url };
  if (claims.length) {
    const c = claims.at(-1);
    const state = /^### Fallback review/m.test(c.body)
      ? 'older-review'
      : /PR-Agent is reviewing/i.test(c.body)
        ? 'claimed'
        : 'failed';
    return { state, reviewedSha: c.body.match(marker)[1], url: c.html_url };
  }
  const check = checks
    .filter((c) => c.app?.slug === 'coderabbitai' && c.name === 'CodeRabbit')
    .sort((a, b) => b.id - a.id)[0];
  if (
    statuses.some(
      (s) => /coderabbit/i.test(s.context) && s.state === 'pending',
    ) ||
    (check && check.status !== 'completed')
  )
    return { state: 'pending' };
  if (check) {
    // A label skip can precede a throttle on the same head. Only the bot's
    // explicit on-demand notice for this SHA can supersede that skip. The bot
    // writes that notice about a second before it completes the check, so a
    // notice up to 10 s older counts; an older run's notice does not.
    if (
      ['skipped', 'neutral'].includes(check.conclusion) &&
      check.output?.title ===
        'Review skipped: excluded by label configuration' &&
      comments.some(
        (c) =>
          c.user?.login === bot &&
          c.body?.includes(
            '<!-- This is an auto-generated comment: rate limited by coderabbit.ai -->',
          ) &&
          !/auto-generated reply by CodeRabbit/i.test(c.body) &&
          c.body.includes('"headCommitId":"' + sha + '"') &&
          Date.parse(c.updated_at) >= Date.parse(check.completed_at) - sameRun,
      )
    )
      return { state: 'eligible' };
    if (
      check.conclusion === 'neutral' &&
      limited.test(check.output?.title ?? '')
    )
      return { state: 'eligible' };
    return {
      state:
        check.conclusion === 'success' ? 'finished-without-review' : 'skipped',
      title: check.output?.title,
    };
  }
  // A comment can survive a push. Without a head-specific check, only a
  // fresh notice after this commit can authorize fallback.
  const notice = comments.some(
    (c) =>
      c.user?.login === bot &&
      limited.test(c.body) &&
      (!c.body.includes('"headCommitId"') ||
        c.body.includes('"headCommitId":"' + sha + '"')) &&
      !/auto-generated reply by CodeRabbit/i.test(c.body) &&
      Date.parse(c.updated_at) >= Date.parse(pr.committedAt),
  );
  return { state: notice ? 'eligible' : 'no-limit' };
}

export function gh(...args) {
  const env = { ...process.env, GH_PROMPT_DISABLED: '1' };
  delete env.OPENROUTER__KEY;
  return execFileSync('gh', ['api', ...args], {
    encoding: 'utf8',
    env,
    timeout: 45000,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// Retry transient reads only. A lost response to a write could mean it succeeded.
export async function read(path, ...args) {
  for (let i = 0; ; i++) {
    try {
      return gh(path, ...args);
    } catch (e) {
      if (
        i >= 2 ||
        !/HTTP 5\d\d|timeout|ECONNRESET|no server is currently available/i.test(
          String(e.stderr) + e.code,
        )
      )
        throw e;
      await delay(1500 * (i + 1));
    }
  }
}
export const get = async (path) => JSON.parse(await read(path));
export const list = async (path) =>
  JSON.parse(
    await read(path + '?per_page=100', '--paginate', '--slurp'),
  ).flat();

export async function inspect(repo, number, expected, own) {
  if (!/^[1-9]\d*$/.test(number)) throw Error('Expected a positive PR number');
  const base = 'repos/' + repo;
  const pr = await get(base + '/pulls/' + number);
  const sha = pr.head.sha;
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('Invalid head');
  const input = {
    repo,
    pr,
    expected,
    own,
    comments: [],
    reviews: [],
    checks: [],
    statuses: [],
  };
  const initial = decide(input);
  if (initial.state !== 'no-limit') return { sha, ...initial };
  input.comments = await list(base + '/issues/' + number + '/comments');
  input.reviews = await list(base + '/pulls/' + number + '/reviews');
  const ref = base + '/commits/' + sha;
  input.checks = (
    await get(ref + '/check-runs?check_name=CodeRabbit&per_page=100')
  ).check_runs;
  input.statuses = (await get(ref + '/status?per_page=100')).statuses;
  if (!input.checks.length)
    pr.committedAt = (await get(ref)).commit.committer.date;
  return { sha, base: pr.base.sha, ...decide(input) };
}
