# Pull requests

An app page inside Herdr that lists every pull request you have open on GitHub. Stacked PRs show as a tree. Each row says where review and CI stand. From a row you can start an agent on the branch or jump to the space already working on it. It opens from an Apps section at the bottom of the sidebar and takes over the whole work area.

![Pull requests](preview.png)

## What you see

**In the sidebar**, a new 80px section below the agents list.

- A header reading "Apps": 11.5px, medium weight, the theme's `dim` color, in a 41px strip.
- One 30px row: a 15px pull request icon in an 18px slot, then "Pull requests".
- A red count pill on the right when PRs need attention: 17px tall, at least 19px wide, `ansi1` text on `ansi1` at 18% alpha.
- The row takes the `selected` background while the app is open. No space or agent looks selected then.
- When the sidebar is narrower than 160px the section becomes a 32 by 26px icon cell with a 6px red dot.

**The app page**, in place of the tab bar and panes.

- A 42px title bar on the `chrome` color with a bottom border: the icon, "Pull requests" in 13px semibold and a 26px close button on the right.
- Below it, 8px of padding around one card: radius 10, a 1px border, the theme's `background`.

**Inside the card, top to bottom.**

- A 52px toolbar. On the left a segmented filter on the `raised` color: All, Ready, Draft, Merged, Hidden. Each segment is 26px tall. All but Merged show a count. The last four carry a 14px icon: green (`ansi2`) for Ready, purple (`ansi5`) for Merged and `muted` for Draft and Hidden. On the right a 280 by 30px search field and a 28px refresh button.
- A 36px header row: TITLE, STATUS and UPDATED in 10.5px semibold `dim`, with a sort toggle on the far right.
- The list, one 60px row per PR.

**A row, left to right.**

- A 16px checkbox, only for PRs in the bot's org (see How it behaves).
- The title in 13.5px medium. Under it, in 12px `muted`: `owner/repo#number · @author · opened 4h ago`. Then the size of the diff in the code font, like `+136/-50`: additions in `ansi2`, the slash in `dim`, deletions in `ansi1`. It stays whole when the text before it is cut short.
- The first PR of a stack has a "STACK OF n" badge: 18px tall, 10.5px semibold, `ansi5` text on `ansi5` at 22% alpha. Each PR built on another sits 22px further right.
- Drafts carry a "DRAFT" badge on the `raised` color.
- A 30 by 24px review pill: green check for approved, red alert for changes requested, amber eye for waiting, `dim` eye when no review is required.
- A 24px checks pill: "Ready" in green, "206/259 running" in blue (`ansi4`) with a spinner, "2 failing" in red, "Conflicts" in red or "No checks" in `dim`. On wide windows it ends with a 56 by 5px progress bar.
- A PR in the merge queue says so in that pill instead of "Ready", in cyan (`ansi6`): "Submitted to queue", "In merge queue", "Testing in queue" with a spinner or "Merging soon". Conflicts and failing checks still win.
- An amber pill with a count when review threads are unresolved.
- When it last changed: "30m ago".
- Six actions in a 324px column: Fix and Queue with labels, then four icon buttons: hide, a terminal icon, copy and open. Hide is the first icon, away from the far right where open sits.

Every pill uses the same recipe: its color for text, 35% alpha for the border and 12% alpha for the fill.

At the bottom, one quiet line when old PRs are folded away: "9 pull requests with no activity in 60 days are not shown" with a Show button.

## How it behaves

**Opening and leaving.**

- Clicking the Apps row opens the page. Clicking it again closes it.
- Esc closes it. So does the close button in the title bar.
- Switching space or tab closes it by itself, whether by click, key or toast.
- Hiding the sidebar leaves the app filling the window. The title then moves right to clear the macOS window buttons.
- Dragging the title bar moves the window.

**Agents.** The terminal icon on a row follows the space whose branch is that PR's branch.

- working: a spinner in the `working` color
- blocked: the icon in the `blocked` color
- done: the icon in the `done` color
- idle or a space with no agent: the icon in `accent`
- no space on that branch: the icon in `muted`

**Row actions.**

- Fix is lit when CI fails, changes were requested, the PR conflicts or threads are unresolved. It starts the first installed agent on the PR's branch and sends it `/cgreen <PR url>`. The agent always gets a new space with one tab named "Fix #number", also when a space is already open on that branch. That is a Claude Code skill that fixes failing checks, bot review threads and conflicts, pushes and repeats until CI is green. It never replies and never merges. The agent commits and pushes without asking, so the tooltip says so.
- A PR has one fix thread at a time. While a tab named "Fix #number" is open in a space on that PR's branch or in its repo folder, the button shows that agent: "Fixing" with a spinner while it works, "Blocked" when it needs you and "Waiting" when it is idle while the PR still has something to fix or checks running. A click goes to that tab and starts nothing. Closing the tab or its space frees the button.
- From the click until the agent reports that it is working, or 15 seconds at most, the button reads "Fixing" and takes no clicks.
- Queue submits the PR to the merge queue by commenting `/trunk merge` on it. A repo has a queue when it is in `QUEUE_REPOS` (`PostHog/posthog` as shipped) or when Trunk has commented on one of your open PRs there. Queue is dim on drafts and on repos without a queue.
- Queue asks first. It turns solid and reads "Queue?" for 5 seconds. A second click posts.
- While the PR is in the queue the button reads "Unqueue" with an x. It asks the same way ("Unqueue?") and then comments `/trunk cancel`, which takes the PR out of the queue.
- The terminal icon goes to the space on that branch or opens one.
- Fix and the terminal icon reuse the worktree that has the branch checked out. If there is none they create one and say so in a toast.
- Copy puts the PR link on the clipboard and shows a check for 1.4 seconds.
- Open hands the PR to the browser.

**Finding things.**

- The filter is exclusive and remembered. Ready means not a draft. Draft means a draft.
- The eye-off button on a row hides that PR for good. It leaves All, Ready and Draft, their counts and the sidebar count. Hidden lists the hidden PRs that are still open. There the same button is an eye in `accent` and brings the PR back. Merged ignores hiding.
- Cmd+1 to Cmd+5 pick the filter in toolbar order while the page has the keyboard, also while typing in search.
- The sort toggle cycles Newest, Oldest and Updated. Stacks move as one.
- Merged lists your 25 most recently merged PRs, newest merge first. Its rows have no checkbox, no status pills and no sort toggle. The time column is headed MERGED and says when each one merged. The only row actions are Copy and Open.
- Search matches title, `repo#number`, `@author` and branch. It also searches the old PRs that are folded away. On Hidden it searches the hidden PRs.
- Esc in the search field leaves the field first.

**Selecting and bulk comments.** Only PRs in one org can be selected: `PostHog` as shipped. If none of your PRs are in that org, the checkboxes and the bulk bar never appear.

- Click a row to select it. Shift-click selects the range. A stack badge selects its stack. The header checkbox selects all.
- With a selection the header row turns into a bar: "3 selected", then Stamp, Review, Deep review, Security review, Ready for review and Copy, each with a 12px icon, then Clear.
- Ready for review takes the selected drafts out of draft. It is dim when no draft is selected. It asks with "Mark 3 PRs ready?", reads "Marking 2/3" while it works and keeps the selection so a review can follow.
- Security review adds the `security-review` label instead of commenting. It asks with "Label 3 PRs?" and reads "Labelling 2/3" while it works.
- Copy puts one line per selected PR on the clipboard, in list order: `- <link> <title>`. It needs one click and reads "Copied" for 1.4 seconds.
- A comment button asks first. It turns solid and reads "Post on 3 PRs?" for 5 seconds. A second click posts.
- While posting it reads "Posting 2/3". Success shows a toast and clears the selection.
- A failed comment or label shows an error toast. Only the failed PRs stay selected.

**Refreshing.** Every minute while any CI is running or a PR is in the merge queue, every three minutes otherwise and every five while the app is closed. The refresh button fetches now and spins while it does.

## Built from

**Layout.** The work column moves into a stack next to the app. The sidebar gains a block.

```json
{
  "id": "views", "type": "stack", "active": "work",
  "children": [
    { "id": "work", "type": "column", "children": [] },
    { "id": "app-pull-requests", "type": "column", "resizable": false, "children": [
      { "id": "app-pull-requests-bar", "type": "block", "size": { "px": 42 }, "window_drag": true,
        "content": { "mod": "apps", "props": { "bar": "pull-requests" } } },
      { "id": "app-pull-requests-body", "type": "block", "padding": 8,
        "content": { "mod": "pull-requests", "props": { "app": true } } } ] }
  ]
}
```

```json
{ "id": "apps", "type": "block", "size": { "px": 80 }, "content": { "mod": "apps" } }
```

**`mods/apps`.** Without props it draws the sidebar section. With `{ "bar": "<mod>" }` it draws that app's title bar. Every copy keeps the layout in step with one shared value on each render:

- `shared("apps.open")` is `{ mod, place }` or null, where `place` is `<active space id>:<active tab id>` at the moment the app opened.
- If `place` no longer matches, it sets the value to null and runs `layout.select { stack: "views", child: "work" }`.
- If the stack shows the wrong child, it runs `layout.select` to fix it.
- Closing on purpose also runs `pane.focus` so the keyboard returns to the terminal.
- Commands through `nextCommand()`: `apps.pull-requests` toggles, `apps.close` closes.

**`mods/pull-requests`.** `{ "app": true }` draws the card and takes the keyboard when opened. Without props it also works as a tab: `tab.new { mod: "pull-requests" }`.

- `main.js`: the view, selection and actions
- `github.js`: fetching open and merged PRs, the attention test and the stack order
- `checkout.js`: finding the local repo, the worktree and the space for a branch
- Commands: `pull-requests.refresh`, `.filter`, `.sort` and `.select`
- It writes `shared("pull-requests.attention")` as `{ count, at }` after each fetch and each time a PR is hidden or brought back. The count is the open PRs with failing CI, changes requested or conflicts, leaving out hidden and old ones. `at` is the time of the fetch. The sidebar ignores a count older than 20 minutes.
- It writes `shared("pull-requests.fixing")` as a map of PR id to click time while a fix is starting, and removes the entry once the fix tab exists or the start fails. Every copy reads it, so a second copy or a reload still sees the claim. An entry older than 15 minutes is ignored.
- Filter, sort, the show-old choice and the ids of hidden PRs persist in `localStorage`.

**From `herdr`:** `exec`, `spaces`, `panes`, `focused`, `layout`, `window`, `theme`, `settings`, `props`, `shared`, `setShared`, `run`, `notify`, `knownAgents`, `checking`, `nextCommand`, `home`, `appHome`, `readTextFile`.

**Commands run:** `layout.select`, `pane.focus`, `space.select`, `space.new { folder, tab, argv, task }`.

**Programs run.**

- `gh api graphql` with the search `is:pr is:open author:@me archived:false`, 60 results. One query reads title, branches, draft, fork, additions, deletions, review decision, up to 50 review threads and the check rollup counts by state. A second reads only `mergeable`.
- One `gh api graphql` call with the search `is:pr is:merged author:@me archived:false sort:updated-desc`, 50 results, for the Merged list. It runs with every refresh. If it fails the last list stays.
- Two more `gh api graphql` calls for the merge queue. The first lists who wrote each PR's first 100 comments. The second reads the body of the one comment per PR written by `trunk-io`.
- `gh pr comment <url> --body <text>` for bulk comments, three at a time. As shipped the texts are `@PostHog stamp`, `@PostHog review` and `@PostHog review --deep`. Queue and Unqueue post their comments the same way.
- `gh api --method POST repos/<owner>/<repo>/issues/<number>/labels -f labels[]=<label>` for Security review, three at a time.
- `gh pr ready <url>` for Ready for review, three at a time.
- `gh pr checks <url> --json bucket,workflow,event,link` for each PR whose rollup holds a failed or cancelled check, three at a time. The answer is reused until that PR's commit or counts change.
- `git rev-parse`, `git remote get-url origin`, `git worktree list --porcelain`, `git show-ref`, `git fetch origin` and `git worktree add`.

**Finding a checkout.** The repo is matched by its `origin` URL among the folders of open spaces and their sibling folders. New worktrees go to `<worktrees.directory>/<repo>/<branch>` from `settings.json`, by default `~/.herdr/worktrees`.

**Stacks.** A PR's parent is the open PR in the same repo whose head branch is its base branch.

**Art.** 24px stroke icons from Lucide, drawn with `svg()` so they take the text color.

## Watch out

- Keep `mergeable` out of the main query. Together with the check rollups GitHub answers 502. Fetch it beside the list and carry on without it if it fails.
- The check rollup counts superseded runs too. One cancelled duplicate makes a green PR read as failing. Recount those PRs with `gh pr checks`, which keeps only the latest run of each check. Then drop a cancelled check when its workflow has a newer run on the same commit: a cancelled matrix job keeps its template name, so no newer check matches it. The run id is in the check's link.
- Trunk reports the merge queue only by rewriting its one comment on the PR. That comment can sit anywhere in the thread, so find it by author. It carries its submit checkbox ("PR Submit Checkbox") whenever the PR is out of the queue. Test for the checkbox, not the status sentence: Trunk has more than twenty of those.
- Trunk takes a few seconds to answer a Queue or Unqueue click. Show the PR as submitted, or as out of the queue, for 30 seconds even when a fetch says otherwise.
- Arm Queue and Unqueue under different ids. A PR that enters the queue while "Queue?" is showing must not turn the second click into a cancel.
- The fix lock is the tab itself, found by name, not a saved flag. A flag goes stale when the tab is closed. Do not lock on the agent's working status either: the skill ends its turn while it waits on CI, so an idle agent can be mid-fix.
- A space made with `run("space.new")` is not in `spaces()` until the call has returned. Wait for the tab before you drop the starting claim.
- `window_drag` belongs on the title bar block only. On the body, a double click on a row maximizes the window.
- Every control inside a row must call `cx.stop_propagation()` in its click. Without it the click also toggles the row.
- A PR from a fork is never a parent. Fork branches are often called `main` and would adopt every PR based on `main`.
- Two PRs can point at each other. Walk each stack with a seen set or they vanish.
- Clicking the space you are already in changes nothing in Herdr, so the app cannot notice it. Your spaces and agents mods need one line before they select: `if (shared("apps.open")) setShared("apps.open", null);`. They should also skip their selected look while that value is set.
- Take the keyboard when the app opens. Otherwise typing still reaches the terminal hidden behind it.
- `<mod>.<command>` only reaches copies on screen. With the sidebar hidden and the app closed, `apps.pull-requests` reaches nothing.
- `flex_shrink()` needs a number.
- Herdr runs the keys in `keys.json` before `on_key_down` hears them, and Cmd+1 to Cmd+9 select terminal tabs there. Bind the filter keys with `cx.bind_keys` under a `key_context` set on the page and handle them with `on_action`.
- Skip the fetch while `checking()` is true.
- Search can't order by merge time. Read the 50 most recently updated merged PRs, sort them by `mergedAt` and keep 25.
- A merged PR has no checks, review or queue state. Never run the open-PR filters, Fix, Queue, hide or the bulk actions on one.
- Keep a hidden id until the person brings the PR back. A PR missing from one fetch is no reason to forget it.
- `localStorage` belongs to one mod with one set of props, so the app page and a plain tab each keep their own hidden list.
- Limits: 60 open PRs, 25 merged PRs, 50 review threads and 100 comments per PR, this computer only.

## Done when

- `herdr-app check` passes for `mods/apps` and `mods/pull-requests`.
- `herdr-app do apps.pull-requests` shows the page and `herdr-app do apps.close` brings the terminals back.
- With the page open, `herdr-app do space.select --id <another space>` shows that space and leaves `apps.open` null.
- The All count equals your open PRs that changed in the last 60 days.
- A PR whose base is another open PR's branch sits 22px to the right of it, under a badge with the right count.
- With the sidebar hidden the title starts clear of the window buttons.
- With no PR in the bot's org there is no checkbox anywhere.
- A PR in the merge queue names its queue state in the checks pill and reads "Unqueue" on its button.
- With a tab named "Fix #number" open on a PR's branch, that row reads "Waiting", "Fixing" or "Blocked" instead of "Fix". Closing the tab brings "Fix" back.
- Hiding a PR moves it to Hidden and lowers the counts. It is still hidden after Herdr restarts. The eye button on Hidden puts it back.
- Merged shows 25 rows, newest merge first, with no checkboxes.
- Queue, Unqueue and the bulk buttons need two clicks. Copy needs one. A comment that fails leaves that PR selected.
