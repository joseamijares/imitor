import {
  readFileSync,
  appendFileSync,
  writeFileSync,
  mkdtempSync,
} from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import { gh, read, list, inspect } from './route.mjs';

const {
  GITHUB_EVENT_PATH,
  GITHUB_EVENT_NAME: event,
  GITHUB_REPOSITORY: repo,
  GITHUB_OUTPUT,
  GITHUB_RUN_ID,
  RUNNER_TEMP,
  PLAN,
} = process.env;
const payload = JSON.parse(readFileSync(GITHUB_EVENT_PATH));
const root = 'repos/' + repo;
const url = 'https://github.com/' + repo + '/actions/runs/' + GITHUB_RUN_ID;
const diff = 'Accept: application/vnd.github.diff';

async function plan() {
  const only = payload.inputs?.pr ?? payload.issue?.number;
  const expected = payload.inputs?.expected_sha || payload.check_run?.head_sha;
  if (event === 'workflow_dispatch' && !only) throw Error('Missing PR');
  if (event === 'check_run' && !expected) throw Error('Missing head SHA');
  const numbers = only
    ? [only]
    : (await list(root + '/pulls'))
        .filter((pr) => !pr.draft && (!expected || pr.head.sha === expected))
        .reverse()
        .map((pr) => pr.number);
  const chosen = [];
  for (const number of numbers) {
    let { sha, state } = await inspect(repo, number, expected);
    // A summary edit can precede completion of the check by a few seconds,
    // and a label skip can complete just before its throttle notice lands.
    if (
      (event === 'issue_comment' && state === 'pending') ||
      (event === 'check_run' && state === 'skipped')
    ) {
      await delay(10000);
      state = (await inspect(repo, number, sha)).state;
    }
    console.log('#%s %s %s', number, sha.slice(0, 8), state);
    if (state === 'eligible') chosen.push({ number, sha });
    if (chosen.length === 2) break;
  }
  appendFileSync(GITHUB_OUTPUT, 'plan=' + JSON.stringify(chosen) + '\n');
}

async function review({ number, sha }) {
  const check = (own) => inspect(repo, number, sha, own);
  const current = await check();
  if (current.state !== 'eligible') return console.log(number, current.state);
  const dir = mkdtempSync(RUNNER_TEMP + '/pr-review-');
  const patch = await read(
    root + '/compare/' + current.base + '...' + sha,
    '-H',
    diff,
  );
  if (!patch.startsWith('diff --git ')) throw Error('No reviewable diff');
  writeFileSync(dir + '/pr.diff', patch);
  const prefix = '<!-- pr-agent-fallback sha=' + sha + ' -->\n';
  const claim = JSON.parse(
    gh(
      root + '/issues/' + number + '/comments',
      '-f',
      'body=' +
        prefix +
        'CodeRabbit was rate-limited, so PR-Agent is reviewing it ([run](' +
        url +
        ')).',
    ),
  );
  const path = root + '/issues/comments/' + claim.id;
  const post = (body) => {
    writeFileSync(dir + '/comment.md', prefix + body);
    gh(path, '-X', 'PATCH', '-F', 'body=@' + dir + '/comment.md');
  };
  let started = false;
  try {
    const ready = await check(claim.id);
    if (ready.state !== 'eligible' || ready.base !== current.base)
      return gh(path, '-X', 'DELETE');
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) =>
        /^(PATH$|HOME$|LANG$|UV_|CONFIG__|OPENROUTER__|PR_REVIEWER__)/.test(k),
      ),
    );
    started = true;
    execFileSync(
      'timeout',
      [
        '600',
        'uvx',
        '--python',
        '3.12',
        '--from',
        process.env.PR_AGENT_SRC,
        'pr-agent',
        '--diff-file',
        dir + '/pr.diff',
        '--output',
        dir + '/review.md',
        'review',
      ],
      { cwd: dir, env, stdio: 'ignore' },
    );
    const body = readFileSync(dir + '/review.md', 'utf8').trim();
    if (!body || /^Failed to review PR/i.test(body))
      throw Error('No model review');
    const final = await check(claim.id);
    if (final.state !== 'eligible' || final.base !== current.base) {
      return post(
        'PR-Agent stopped because the PR or coverage changed. No current review ([run](' +
          url +
          ')).',
      );
    }
    post(
      '### Fallback review: CodeRabbit was rate-limited\n\nPR-Agent reviewed the diff at `' +
        sha.slice(0, 8) +
        '` with DeepSeek V4.1 Flash ([run](' +
        url +
        ')). Check each finding against the code. ' +
        'This runs once per PR.\n\n' +
        body,
    );
    console.log(claim.html_url);
  } catch (e) {
    if (!started) gh(path, '-X', 'DELETE');
    else
      post(
        'PR-Agent produced no confirmed review ([run](' +
          url +
          ')). Check the diff locally.',
      );
    throw e;
  }
}

if (!PLAN) await plan();
else {
  if (!process.env.OPENROUTER__KEY) throw Error('Missing PR_AGENT_OPENROUTER_KEY');
  for (const item of JSON.parse(PLAN)) {
    try {
      await review(item);
    } catch (e) {
      console.error(
        'Review failed for PR',
        item.number,
        e.message.split('\n')[0],
      );
      process.exitCode = 1;
    }
  }
}
