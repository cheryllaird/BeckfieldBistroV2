// Run by .github/workflows/conflict-nudge.yml through actions/github-script (ADR 0020).
//
// When main moves, comment on each open agent PR (claude/* branch in this repository) that
// now has merge conflicts, once per head commit. The comment is a PR event, so the session
// watching that PR wakes up and resolves the conflict (steward skill).
//
// CommonJS because github-script loads it with require(). It only reads PRs and writes
// comments, and never puts PR text into a command. Tested in conflict-nudge.test.mjs with a
// mocked `github`/`context`/`core`; `sleep` is injectable so tests don't wait.

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = async function conflictNudge({ github, context, core, sleep = defaultSleep }) {
  const { owner, repo } = context.repo;
  const mainSha = context.sha;

  const pulls = await github.paginate(github.rest.pulls.list, {
    owner, repo, state: 'open', base: 'main', per_page: 100,
  });
  const agentPulls = pulls.filter(
    (pr) => pr.head.ref.startsWith('claude/') && pr.head.repo?.full_name === `${owner}/${repo}`,
  );
  core.info(`${agentPulls.length} open agent PR(s) to check against ${mainSha.slice(0, 7)}`);

  // GitHub computes mergeability in the background after main moves: mergeable is
  // null until it has an answer, so poll for a while.
  async function mergeability(number) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const { data } = await github.rest.pulls.get({ owner, repo, pull_number: number });
      if (data.mergeable !== null) return data;
      await sleep(6000);
    }
    return null;
  }

  for (const pr of agentPulls) {
    const data = await mergeability(pr.number);
    if (!data) {
      core.warning(`#${pr.number}: mergeability still unknown; the nightly sweep will check it`);
      continue;
    }
    if (data.mergeable !== false) {
      core.info(`#${pr.number}: merges cleanly`);
      continue;
    }

    // One nudge per head commit: if the watcher hasn't pushed since the last nudge,
    // another one would only add noise.
    const marker = `<!-- conflict-nudge head=${data.head.sha} -->`;
    const comments = await github.paginate(github.rest.issues.listComments, {
      owner, repo, issue_number: pr.number, per_page: 100,
    });
    if (comments.some((c) => c.body?.includes(marker))) {
      core.info(`#${pr.number}: already nudged for ${data.head.sha.slice(0, 7)}`);
      continue;
    }

    await github.rest.issues.createComment({
      owner, repo, issue_number: pr.number,
      body: [
        marker,
        `\`main\` moved to ${mainSha.slice(0, 7)} and this branch now has merge conflicts with it.`,
        '',
        'Agent watching this PR: merge `origin/main` into the branch and resolve, following the `steward` skill. ' +
          'If nobody is watching, the nightly `pr-sweep` run will pick it up.',
        '',
        '_Posted automatically by the conflict-nudge workflow._',
      ].join('\n'),
    });
    core.info(`#${pr.number}: conflicted, nudged`);
  }
};
