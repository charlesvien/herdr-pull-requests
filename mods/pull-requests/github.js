import { exec } from "herdr";

const SEARCH = "is:pr is:open author:@me archived:false";

const FIELDS = `id number title url isDraft isCrossRepository createdAt updatedAt baseRefName headRefName additions deletions
repository { nameWithOwner } author { login } reviewDecision
reviewThreads(first: 50) { nodes { isResolved } }
commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts {
  totalCount checkRunCountsByState { state count } statusContextCountsByState { state count }
} } } } }`;
const LIST = `query($q: String!) { search(query: $q, type: ISSUE, first: 60) { nodes { ... on PullRequest { ${FIELDS} } } } }`;
// mergeable alone takes GitHub several seconds, so it loads beside the list instead of inside it.
const MERGEABLE = `query($q: String!) { search(query: $q, type: ISSUE, first: 60) { nodes { ... on PullRequest { id mergeable } } } }`;
const COMMENTS = `query($q: String!) { search(query: $q, type: ISSUE, first: 60) { nodes { ... on PullRequest { id comments(first: 100) { nodes { id author { login } } } } } } }`;
// Search can't order by merge time, so this reads more than it shows and sorts them here.
const MERGED_SEARCH = "is:pr is:merged author:@me archived:false sort:updated-desc";
const MERGED = `query($q: String!) { search(query: $q, type: ISSUE, first: 50) { nodes { ... on PullRequest {
  id number title url createdAt mergedAt headRefName additions deletions repository { nameWithOwner } author { login }
} } } }`;
const MERGED_SHOWN = 25;
const QUEUE_BOT = "trunk-io";
const QUEUE_STATES = { submitted: /It will be added to the merge queue/, testing: /Running tests/, merging: /will be merged soon/ };

const PASSED = new Set(["SUCCESS", "SKIPPED", "NEUTRAL", "COMPLETED"]);
const FAILED = new Set(["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"]);
const REVIEWS = { APPROVED: "approved", CHANGES_REQUESTED: "changes", REVIEW_REQUIRED: "required" };

async function gh(args) {
  let result;
  try {
    result = await exec("gh", args, { timeout: 30000 });
  } catch (error) {
    throw new Error(`Couldn't run gh: ${error?.message ?? error}`);
  }
  if (result.code !== 0) throw new Error((result.stderr || result.stdout).trim().split("\n")[0] || `gh ${args[0]} failed`);
  return result.stdout;
}

async function gql(query, q) {
  return JSON.parse(await gh(["api", "graphql", "-f", `query=${query}`, ...(q ? ["-f", `q=${q}`] : [])])).data;
}

export const postComment = (pr, body) => gh(["pr", "comment", pr.url, "--body", body]);
export const addLabel = (pr, label) => gh(["api", "--method", "POST", `repos/${pr.repo}/issues/${pr.number}/labels`, "-f", `labels[]=${label}`]);

export const markReady = (pr) => gh(["pr", "ready", pr.url]);

export async function onEach(prs, act, onProgress) {
  const queue = [...prs];
  const failed = [];
  let done = 0;
  const worker = async () => {
    for (let pr = queue.shift(); pr; pr = queue.shift()) {
      try {
        await act(pr);
      } catch (error) {
        failed.push({ pr, error: String(error?.message ?? error) });
      }
      onProgress?.(++done);
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  return failed;
}

function checksOf(rollup) {
  if (!rollup) return { state: "none", total: 0, passed: 0, failed: 0 };
  const contexts = rollup.contexts ?? {};
  let passed = 0;
  let failed = 0;
  for (const { state, count } of [...(contexts.checkRunCountsByState ?? []), ...(contexts.statusContextCountsByState ?? [])]) {
    if (PASSED.has(state)) passed += count;
    else if (FAILED.has(state)) failed += count;
  }
  const state = rollup.state === "SUCCESS" ? "passing" : rollup.state === "FAILURE" || rollup.state === "ERROR" ? "failing" : "running";
  return { state, total: contexts.totalCount ?? passed + failed, passed, failed };
}

const recounted = new Map();
const runOf = (check) => Number(check.link?.match(/\/actions\/runs\/(\d+)/)?.[1] ?? 0);
const workflowOf = (check) => `${check.workflow}/${check.event}`;

// The rollup keeps runs that a newer run of the same workflow replaced. gh pr checks drops those it can match by name and the newest-run filter drops the cancelled rest.
async function latestChecks(pr) {
  const key = [pr.sha, pr.checks.state, pr.checks.total, pr.checks.passed, pr.checks.failed].join(":");
  const known = recounted.get(pr.id);
  if (known?.key === key) return known.checks;
  const all = JSON.parse(await gh(["pr", "checks", pr.url, "--json", "bucket,workflow,event,link"]));
  const newest = new Map();
  for (const check of all) newest.set(workflowOf(check), Math.max(newest.get(workflowOf(check)) ?? 0, runOf(check)));
  const buckets = all.filter((check) => check.bucket !== "cancel" || runOf(check) === newest.get(workflowOf(check))).map((check) => check.bucket);
  const passed = buckets.filter((bucket) => bucket === "pass" || bucket === "skipping").length;
  const failed = buckets.filter((bucket) => bucket === "fail" || bucket === "cancel").length;
  const checks = { state: failed ? "failing" : passed < buckets.length ? "running" : "passing", total: buckets.length, passed, failed };
  recounted.set(pr.id, { key, checks });
  return checks;
}

// The queue bot reports only by rewriting its one comment, which offers the submit checkbox whenever the PR is out of the queue.
function queueState(body) {
  if (/PR Submit Checkbox|merged successfully/i.test(body)) return null;
  return Object.keys(QUEUE_STATES).find((state) => QUEUE_STATES[state].test(body)) ?? "waiting";
}

async function queueStates() {
  const prOf = new Map();
  for (const node of (await gql(COMMENTS, SEARCH)).search.nodes) {
    const comment = node.comments?.nodes.find((comment) => comment.author?.login === QUEUE_BOT);
    if (comment) prOf.set(comment.id, node.id);
  }
  if (!prOf.size) return new Map();
  const comments = (await gql(`query { nodes(ids: ${JSON.stringify([...prOf.keys()])}) { ... on IssueComment { id body } } }`)).nodes;
  return new Map(comments.filter(Boolean).map((comment) => [prOf.get(comment.id), queueState(comment.body)]));
}

function toPr(node, conflicts, queue) {
  const commit = node.commits?.nodes?.[0]?.commit;
  return {
    id: node.id,
    number: node.number,
    title: node.title,
    url: node.url,
    repo: node.repository.nameWithOwner,
    author: node.author?.login ?? "ghost",
    draft: node.isDraft,
    fork: node.isCrossRepository,
    created: Date.parse(node.createdAt),
    updated: Date.parse(node.updatedAt),
    base: node.baseRefName,
    head: node.headRefName,
    additions: node.additions,
    deletions: node.deletions,
    review: REVIEWS[node.reviewDecision] ?? "none",
    threads: (node.reviewThreads?.nodes ?? []).filter((thread) => !thread.isResolved).length,
    sha: commit?.oid,
    checks: checksOf(commit?.statusCheckRollup),
    conflicts,
    queue,
  };
}

export async function fetchPrs() {
  const [list, merge, queues] = await Promise.all([gql(LIST, SEARCH), gql(MERGEABLE, SEARCH).catch(() => null), queueStates().catch(() => null)]);
  const conflicting = new Set((merge?.search.nodes ?? []).filter((node) => node.mergeable === "CONFLICTING").map((node) => node.id));
  const prs = list.search.nodes.filter((node) => node.id).map((node) => toPr(node, conflicting.has(node.id), queues?.get(node.id) ?? null));
  await onEach(
    prs.filter((pr) => pr.checks.failed > 0),
    async (pr) => {
      pr.checks = await latestChecks(pr);
    },
  );
  return prs;
}

export async function fetchMerged() {
  const nodes = (await gql(MERGED, MERGED_SEARCH)).search.nodes.filter((node) => node.id);
  return nodes
    .map((node) => ({
      id: node.id,
      number: node.number,
      title: node.title,
      url: node.url,
      repo: node.repository.nameWithOwner,
      author: node.author?.login ?? "ghost",
      created: Date.parse(node.createdAt),
      merged: Date.parse(node.mergedAt),
      head: node.headRefName,
      additions: node.additions,
      deletions: node.deletions,
    }))
    .sort((a, b) => b.merged - a.merged)
    .slice(0, MERGED_SHOWN);
}

export const attention = (pr) => pr.checks.state === "failing" || pr.review === "changes" || pr.conflicts;
export const needsReview = (pr) => pr.review === "required" && !pr.draft;
export const ready = (pr) => pr.review === "approved" && !pr.draft && !pr.conflicts && !pr.queue && (pr.checks.state === "passing" || pr.checks.state === "none");
export const fixable = (pr) => attention(pr) || pr.threads > 0;

export function arrange(prs, sort, match) {
  const byHead = new Map(prs.filter((pr) => !pr.fork).map((pr) => [`${pr.repo}:${pr.head}`, pr]));
  const children = new Map();
  const roots = [];
  for (const pr of prs) {
    const parent = byHead.get(`${pr.repo}:${pr.base}`);
    if (parent && parent !== pr) children.set(parent.id, [...(children.get(parent.id) ?? []), pr]);
    else roots.push(pr);
  }

  const seen = new Set();
  const stackFrom = (root) => {
    const stack = [];
    const walk = (pr, depth) => {
      if (seen.has(pr.id)) return;
      seen.add(pr.id);
      stack.push({ pr, depth });
      for (const child of (children.get(pr.id) ?? []).sort((a, b) => a.created - b.created)) walk(child, depth + 1);
    };
    walk(root, 0);
    return stack;
  };
  const stacks = roots.map(stackFrom);
  for (const pr of prs) if (!seen.has(pr.id)) stacks.push(stackFrom(pr));

  const rank = {
    newest: (stack) => -stack[0].pr.created,
    oldest: (stack) => stack[0].pr.created,
    updated: (stack) => -Math.max(...stack.map((entry) => entry.pr.updated)),
  }[sort];
  stacks.sort((a, b) => rank(a) - rank(b));

  const rows = [];
  for (const stack of stacks) {
    const shown = [];
    for (const { pr, depth } of stack) {
      shown[depth] = match(pr);
      if (!shown[depth]) continue;
      rows.push({ pr, depth: shown.slice(0, depth).filter(Boolean).length, stack: depth === 0 && stack.length > 1 ? stack.length : 0 });
    }
  }
  return rows;
}
