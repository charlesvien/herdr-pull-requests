<p align="center">
  <img src="logo.svg" width="76" alt="">
</p>

<h1 align="center">Pull requests for Herdr</h1>

<p align="center">
  Every pull request you have open, with its stack, CI and reviews.<br>
  An app that lives inside <a href="https://herdr.dev">Herdr</a>, right next to your agents.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/herdr-app-7ee787?style=flat-square&labelColor=16181d" alt="Herdr app">
  <img src="https://img.shields.io/badge/needs-gh_CLI-58a6ff?style=flat-square&labelColor=16181d" alt="Needs the gh CLI">
  <img src="https://img.shields.io/badge/built_with-gpui--kit-d2a8ff?style=flat-square&labelColor=16181d" alt="Built with gpui-kit">
</p>

<p align="center">
  <img src="../preview.png" width="920" alt="The Pull requests app listing stacked pull requests with review and CI status">
</p>

## What it does

- **Stacks as trees.** PRs that build on each other nest under a "STACK OF n" badge.
- **Status at a glance.** Review state, CI progress, merge queue, conflicts, unresolved threads and lines added and removed on every row.
- **Tabs.** All, Ready, Draft, Merged and Hidden. Ready is every PR that is not a draft.
- **Hide.** Hide a PR from its row for good. The Hidden tab lists them so you can bring one back.
- **Merged.** A tab with your 25 most recently merged PRs.
- **Fix.** Starts an agent in a new space on the PR's branch that runs the `cgreen` skill: it pushes fixes until CI is green. It reuses the worktree for that branch or makes one. Each PR gets one fix thread: while it is open the button shows what the agent is doing and takes you to it.
- **Queue.** Submits a PR to the merge queue from its row after a confirm click. The row then says where it is in the queue and the button turns into Unqueue.
- **Jump to the branch.** The terminal button opens the space on that branch and shows when an agent is working there.
- **Bulk bot comments.** On PRs in the PostHog org, select many and post a review bot command on all of them after a confirm click. Security review adds the `security-review` label instead. Other repos never show the checkboxes.
- **Sidebar count.** The Apps entry shows how many PRs have failing CI, requested changes or conflicts.

<p align="center">
  <img src="select.png" width="920" alt="Four selected pull requests with the Stamp, Review and Deep review buttons">
</p>

## Install

You need Herdr and a logged-in `gh` (`gh auth login`).

**1. Copy both mods into your Herdr home.**

```sh
cp -R mods/pull-requests mods/apps ~/.config/herdr-app/mods/
```

**2. Put your work column in a stack, with the app beside it.**

This goes in your own layout. Still on the shipped one? Clone it first with `herdr-app do layout.clone '{"name":"main","as":"my-main"}'`.

```json
{
  "id": "views",
  "type": "stack",
  "active": "work",
  "children": [
    { "id": "work", "type": "column", "children": [] },
    {
      "id": "app-pull-requests",
      "type": "column",
      "resizable": false,
      "children": [
        {
          "id": "app-pull-requests-bar",
          "type": "block",
          "size": { "px": 42 },
          "window_drag": true,
          "content": { "mod": "apps", "props": { "bar": "pull-requests" } }
        },
        {
          "id": "app-pull-requests-body",
          "type": "block",
          "padding": 8,
          "content": { "mod": "pull-requests", "props": { "app": true } }
        }
      ]
    }
  ]
}
```

`work` is the column you already have. The ids `views` and `work` are the ones the Apps mod looks for.

**3. Add the Apps section to the bottom of your sidebar column.**

```json
{ "id": "apps", "type": "block", "size": { "px": 80 }, "content": { "mod": "apps" } }
```

## Using it

- Open it from **Apps** in the sidebar. Leave with Esc, the × in the title bar or by switching space.
- Hide the sidebar and the app fills the whole window.
- PRs in the PostHog org can be selected. Click a row, shift-click for a range, click a stack badge for its stack or use the header box for all of them.
- Stamp, Review and Deep review ask once ("Post on 3 PRs?") before they comment.
- Security review adds the `security-review` label to the selected PRs. It asks once too.
- Ready for review takes the selected drafts out of draft. It asks once and keeps the selection, so you can request a review next.
- Copy puts the selected PRs on your clipboard as a list, one `- <link> <title>` per line.
- Fix reads Fixing, Blocked or Waiting while its agent's tab is open. Click it to go there. Close that tab or its space to start a new fix.
- Queue on a row submits that PR to the merge queue. It asks once ("Queue?") and then comments `/trunk merge`.
- While a PR is in the queue the button reads Unqueue. It asks once ("Unqueue?") and then comments `/trunk cancel`.
- A PR in the merge queue reads "In merge queue", "Testing in queue" or "Merging soon" instead of "Ready".

Switching space or tab closes the app by itself. To also leave when you click the space you are already in, add this line to your spaces and agents mods, right before they select:

```js
if (shared("apps.open")) setShared("apps.open", null);
```

## Shortcuts

Cmd+1 to Cmd+5 pick a tab while the app has the keyboard. Nothing else is bound by default. These commands work in `keys.json`:

| Command | What it does |
| --- | --- |
| `apps.pull-requests` | Open or close the app |
| `apps.close` | Back to your terminals |
| `pull-requests.refresh` | Fetch now |
| `pull-requests.filter` | Next filter |
| `pull-requests.sort` | Next sort order |
| `pull-requests.select` | Select or clear everything shown |

## Make it yours

The settings sit at the top of `mods/pull-requests/main.js`.

- `BULK_ACTIONS`: what the bulk buttons do. Each one posts its `comment`, adds its `addLabel` label or marks drafts ready with `ready`.
- `QUEUE_COMMENTS`: the comments that submit a PR to the merge queue (`add`) and take it out (`remove`).
- `QUEUE_REPOS`: repos that always get the Queue button. A repo where Trunk has commented on one of your open PRs gets it too.
- `BOT_OWNER`: the org whose PRs get checkboxes and bulk comments.
- `FIX_TASK`: the first message the Fix agent gets. As shipped it is `/cgreen <PR url>`, a skill that commits and pushes. Put your own skill or instructions here.
- `STALE_DAYS`: PRs quieter than this fold away at the bottom of the list.

## How it works

One `gh api graphql` search for your open PRs, nothing else leaves your machine.

It refreshes every minute while CI is running, every three minutes otherwise and every five in the background.
