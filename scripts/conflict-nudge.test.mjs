import { describe, it, expect, vi } from 'vitest';
import conflictNudge from './conflict-nudge.cjs';

const OWNER = 'cheryllaird';
const REPO = 'BeckfieldBistroV2';
const MAIN_SHA = 'abcdef1234567890';

const pr = (number, ref, fullName = `${OWNER}/${REPO}`) => ({
  number,
  head: { ref, repo: fullName === null ? null : { full_name: fullName } },
});

// A mocked github-script environment. `mergeable` maps PR number to the sequence of values
// pulls.get returns (the last one repeats); `comments` maps PR number to existing comments.
function setup({ pulls = [], mergeable = {}, comments = {}, heads = {} } = {}) {
  const calls = {};
  const rest = {
    pulls: {
      list: vi.fn(),
      get: vi.fn(async ({ pull_number }) => {
        calls[pull_number] = (calls[pull_number] ?? 0) + 1;
        const seq = mergeable[pull_number] ?? [true];
        const value = seq[Math.min(calls[pull_number], seq.length) - 1];
        return { data: { number: pull_number, mergeable: value, head: { sha: heads[pull_number] ?? `head${pull_number}sha` } } };
      }),
    },
    issues: {
      listComments: vi.fn(),
      createComment: vi.fn(async () => ({ data: {} })),
    },
  };
  const github = {
    rest,
    paginate: vi.fn(async (method, params) => {
      if (method === rest.pulls.list) return pulls;
      if (method === rest.issues.listComments) return comments[params.issue_number] ?? [];
      throw new Error('unexpected paginate call');
    }),
  };
  const context = { repo: { owner: OWNER, repo: REPO }, sha: MAIN_SHA };
  const core = { info: vi.fn(), warning: vi.fn() };
  const sleep = vi.fn(async () => {});
  const run = () => conflictNudge({ github, context, core, sleep });
  return { github, rest, core, sleep, run };
}

describe('conflictNudge', () => {
  it('lists open PRs against main and checks only claude/* branches from this repository', async () => {
    const env = setup({
      pulls: [
        pr(1, 'claude/1-thing'),
        pr(2, 'feature/human'),
        pr(3, 'claude/3-fork', 'someone/BeckfieldBistroV2'),
        pr(4, 'claude/4-deleted-fork', null),
      ],
    });
    await env.run();

    expect(env.github.paginate).toHaveBeenCalledWith(env.rest.pulls.list, {
      owner: OWNER, repo: REPO, state: 'open', base: 'main', per_page: 100,
    });
    expect(env.rest.pulls.get).toHaveBeenCalledTimes(1);
    expect(env.rest.pulls.get).toHaveBeenCalledWith({ owner: OWNER, repo: REPO, pull_number: 1 });
    expect(env.core.info).toHaveBeenCalledWith('1 open agent PR(s) to check against abcdef1');
  });

  it('leaves a PR that merges cleanly alone', async () => {
    const env = setup({ pulls: [pr(5, 'claude/5-ok')], mergeable: { 5: [true] } });
    await env.run();

    expect(env.rest.issues.createComment).not.toHaveBeenCalled();
    expect(env.core.info).toHaveBeenCalledWith('#5: merges cleanly');
  });

  it('polls while mergeability is unknown, then nudges a conflicted PR once with the head marker', async () => {
    const env = setup({
      pulls: [pr(7, 'claude/7-conflict')],
      mergeable: { 7: [null, null, false] },
      heads: { 7: 'feedface00112233' },
    });
    await env.run();

    expect(env.rest.pulls.get).toHaveBeenCalledTimes(3);
    expect(env.sleep).toHaveBeenCalledTimes(2);
    expect(env.sleep).toHaveBeenCalledWith(6000);
    expect(env.github.paginate).toHaveBeenCalledWith(env.rest.issues.listComments, {
      owner: OWNER, repo: REPO, issue_number: 7, per_page: 100,
    });
    expect(env.rest.issues.createComment).toHaveBeenCalledTimes(1);
    const { body, ...rest } = env.rest.issues.createComment.mock.calls[0][0];
    expect(rest).toEqual({ owner: OWNER, repo: REPO, issue_number: 7 });
    expect(body).toBe(
      [
        '<!-- conflict-nudge head=feedface00112233 -->',
        '`main` moved to abcdef1 and this branch now has merge conflicts with it.',
        '',
        'Agent watching this PR: merge `origin/main` into the branch and resolve, following the `steward` skill. ' +
          'If nobody is watching, the nightly `pr-sweep` run will pick it up.',
        '',
        '_Posted automatically by the conflict-nudge workflow._',
      ].join('\n'),
    );
    expect(env.core.info).toHaveBeenCalledWith('#7: conflicted, nudged');
  });

  it('does not nudge twice for the same head commit', async () => {
    const env = setup({
      pulls: [pr(8, 'claude/8-conflict')],
      mergeable: { 8: [false] },
      heads: { 8: 'aaaabbbbcccc' },
      comments: { 8: [{ body: null }, { body: 'hi\n<!-- conflict-nudge head=aaaabbbbcccc -->\nmore' }] },
    });
    await env.run();

    expect(env.rest.issues.createComment).not.toHaveBeenCalled();
    expect(env.core.info).toHaveBeenCalledWith('#8: already nudged for aaaabbb');
  });

  it('nudges again after the branch gets a new head commit', async () => {
    const env = setup({
      pulls: [pr(9, 'claude/9-conflict')],
      mergeable: { 9: [false] },
      heads: { 9: 'newhead' },
      comments: { 9: [{ body: '<!-- conflict-nudge head=oldhead -->' }] },
    });
    await env.run();

    expect(env.rest.issues.createComment).toHaveBeenCalledTimes(1);
  });

  it('gives up after 10 polls, warns, and moves on to the next PR', async () => {
    const env = setup({
      pulls: [pr(10, 'claude/10-slow'), pr(11, 'claude/11-conflict')],
      mergeable: { 10: [null], 11: [false] },
    });
    await env.run();

    expect(env.rest.pulls.get.mock.calls.filter(([a]) => a.pull_number === 10)).toHaveLength(10);
    expect(env.sleep).toHaveBeenCalledTimes(10);
    expect(env.core.warning).toHaveBeenCalledWith(
      '#10: mergeability still unknown; the nightly sweep will check it',
    );
    expect(env.rest.issues.createComment).toHaveBeenCalledTimes(1);
    expect(env.rest.issues.createComment.mock.calls[0][0].issue_number).toBe(11);
  });
});
