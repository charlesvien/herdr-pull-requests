import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar } from "gpui-base";
import { spaces, panes, theme, settings, run, props, shared, setShared, notify, knownAgents, checking, nextCommand } from "herdr";
import { fetchPrs, fetchMerged, postComment, addLabel, markReady, onEach, arrange, attention, fixable } from "./github.js";
import { Checkouts, spaceFolder } from "./checkout.js";

const FILTERS = [
  { id: "all", label: "All", test: () => true, empty: "No open pull requests" },
  { id: "ready", label: "Ready", icon: "pull-request", tone: "ok", test: (pr) => !pr.draft, empty: "No pull requests out of draft" },
  { id: "draft", label: "Draft", icon: "pull-request-draft", tone: "quiet", test: (pr) => pr.draft, empty: "No draft pull requests" },
  { id: "merged", label: "Merged", icon: "git-merge", tone: "merged", empty: "No merged pull requests" },
  { id: "hidden", label: "Hidden", icon: "eye-off", tone: "quiet", test: () => true, empty: "No hidden pull requests" },
];
const SORTS = { newest: "Newest", oldest: "Oldest", updated: "Updated" };
const KEY_CONTEXT = "PullRequests";
const showAction = (filter) => `pull_requests_show_${filter.id}`;
const FIX_TASK = (url) => `/cgreen ${url}`;
const fixTab = (pr) => `Fix #${pr.number}`;
const FIX_STATES = {
  ready: ["Fix", "Start an agent that runs /cgreen on this PR. It commits and pushes fixes until CI is green"],
  none: ["Fix", "Nothing to fix"],
  starting: ["Fixing", "Starting the fix agent"],
  working: ["Fixing", "A fix agent is working on this PR. Click to go to it"],
  blocked: ["Blocked", "The fix agent needs you. Click to go to it"],
  waiting: ["Waiting", "The fix agent is idle between rounds. Click to go to it. Close its space to start a new fix"],
};
const FIXING_KEY = "pull-requests.fixing";
const FIX_CLAIM = 900000;
const BOT_OWNER = "PostHog";
const BULK_ACTIONS = [
  { id: "stamp", label: "Stamp", icon: "stamp", comment: "@PostHog stamp" },
  { id: "review", label: "Review", icon: "eye", comment: "@PostHog review" },
  { id: "deep", label: "Deep review", icon: "scan-eye", comment: "@PostHog review --deep" },
  { id: "security", label: "Security review", icon: "shield", addLabel: "security-review" },
  { id: "ready", label: "Ready for review", icon: "pull-request", ready: true },
];
const QUEUE_COMMENTS = { add: "/trunk merge", remove: "/trunk cancel" };
const QUEUE_REPOS = ["PostHog/posthog"];
const QUEUE_LABELS = {
  submitted: ["Submitted to queue", "Joins the merge queue once its required checks and approvals pass"],
  waiting: ["In merge queue", "Waiting for its turn to be tested"],
  testing: ["Testing in queue", "The merge queue is testing it"],
  merging: ["Merging soon", "Passed the merge queue tests"],
};
const QUEUE_GRACE = 30000;
const STALE_DAYS = 60;
const ATTENTION_KEY = "pull-requests.attention";
const OPEN_KEY = "apps.open";
const COPIED_LIST = "selection";
const BAR = 56;
const ACTIONS = 324;
const LINKS = 64;
const QUEUE = 96;

const icon = (name) => svg(`mods/pull-requests/${name}.svg`).flex_none();
const alpha = (color, hex) => (color?.length === 7 ? color + hex : color);
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const after = (list, current) => list[(list.indexOf(current) + 1) % list.length];
const isStale = (pr) => Date.now() - pr.updated > STALE_DAYS * 86400000;
const selectable = (pr) => !pr.merged && pr.repo.startsWith(`${BOT_OWNER}/`);
const selectableIds = (rows) => rows.filter((row) => selectable(row.pr)).map((row) => row.pr.id);

function bulkKind(action) {
  if (action.comment) {
    return {
      act: (pr) => postComment(pr, action.comment),
      tip: `Comments "${action.comment}" on each selected PR`,
      ask: (prs) => `Post on ${prs}?`,
      busy: "Posting",
      done: (prs) => `Posted "${action.comment}" on ${prs}`,
      failed: (count, prs) => `Couldn't comment on ${count} of ${prs}`,
    };
  }
  if (action.addLabel) {
    return {
      act: (pr) => addLabel(pr, action.addLabel),
      tip: `Adds the "${action.addLabel}" label to each selected PR`,
      ask: (prs) => `Label ${prs}?`,
      busy: "Labelling",
      done: (prs) => `Added "${action.addLabel}" to ${prs}`,
      failed: (count, prs) => `Couldn't label ${count} of ${prs}`,
    };
  }
  return {
    act: async (pr) => {
      await markReady(pr);
      pr.draft = false;
    },
    applies: (pr) => pr.draft,
    keepsSelection: true,
    tip: "Marks each selected draft as ready for review",
    ask: (prs) => `Mark ${prs} ready?`,
    busy: "Marking",
    done: (prs) => `Marked ${prs} ready for review`,
    failed: (count, prs) => `Couldn't mark ${count} of ${prs} ready`,
  };
}

function ago(time) {
  const seconds = Math.max(0, (Date.now() - time) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)}d ago`;
  if (seconds < 86400 * 365) return `${Math.floor(seconds / 86400 / 30)}mo ago`;
  return `${Math.floor(seconds / 86400 / 365)}y ago`;
}

function stored(key, fallback, allowed) {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function store(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

function storedIds(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) ?? "[]"));
  } catch {
    return new Set();
  }
}

export default class PullRequests extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.app = Boolean(props()?.app);
    this.focusedFor = null;
    this.filter = stored("filter", "all", FILTERS.map((filter) => filter.id));
    this.sort = stored("sort", "newest", Object.keys(SORTS));
    this.showStale = stored("stale", "hide", ["hide", "show"]) === "show";
    this.query = "";
    this.prs = null;
    this.merged = null;
    this.error = null;
    this.loading = false;
    this.tried = 0;
    this.busy = {};
    this.copied = null;
    this.queueClicks = new Map();
    this.queueRepos = new Set(QUEUE_REPOS);
    this.selected = new Set();
    this.hidden = storedIds("hidden");
    this.anchor = null;
    this.armed = null;
    this.posting = null;
    this.rows = [];
    this.width = 1200;
    this.checkouts = new Checkouts();
    this.input = InputState.new({ placeholder: "Search title, repo, #number or branch" });
    this.input.on("change", (_e, cx) => {
      this.query = this.input.value();
      cx.notify();
    });
    this.input.on("focus", (_e, cx) => {
      this.typing = true;
      cx.notify();
    });
    this.input.on("blur", (_e, cx) => {
      this.typing = false;
      cx.notify();
    });
    cx.timer.every(30000, (cx) => {
      if (this.due()) this.refresh(cx);
    });
    cx.spawn(async (cx) => {
      for (;;) {
        this.command(await nextCommand(), cx);
        cx.notify();
      }
    });
    // Herdr runs its own cmd-1 to cmd-9 before on_key_down sees them. A binding in this view's context comes first.
    cx.bind_keys(FILTERS.map((filter, index) => ({ keystroke: `cmd-${index + 1}`, action: showAction(filter), context: KEY_CONTEXT })));
    if (!checking()) this.refresh(cx);
  }

  visible() {
    if (this.app) return shared(OPEN_KEY)?.mod === "pull-requests";
    const tabs = panes().filter((pane) => pane.mod === "pull-requests").map((pane) => pane.tab);
    if (!tabs.length) return true;
    return tabs.includes(spaces().find((space) => space.active)?.tabs.find((tab) => tab.active)?.id);
  }

  due() {
    if (checking() || this.loading) return false;
    const age = Date.now() - this.tried;
    if (!this.visible()) return age >= 300000;
    return age >= ((this.prs ?? []).some((pr) => pr.checks.state === "running" || pr.queue) ? 60000 : 180000);
  }

  refresh(cx) {
    if (this.loading) return;
    this.loading = true;
    this.tried = Date.now();
    cx.spawn(async (cx) => {
      try {
        const [prs, merged] = await Promise.all([fetchPrs(), fetchMerged().catch(() => null)]);
        this.prs = prs;
        for (const pr of prs) if (pr.queueBot) this.queueRepos.add(pr.repo);
        this.merged = merged ?? this.merged;
        this.keepQueued();
        this.error = null;
        const open = new Set(this.prs.map((pr) => pr.id));
        this.selected = new Set([...this.selected].filter((id) => open.has(id)));
        this.fetched = Date.now();
        this.shareAttention();
      } catch (error) {
        this.error = String(error?.message ?? error);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  setFilter(filter, cx) {
    this.filter = filter;
    store("filter", filter);
    cx.notify();
  }

  setSort(sort, cx) {
    this.sort = sort;
    store("sort", sort);
    cx.notify();
  }

  setStale(show, cx) {
    this.showStale = show;
    store("stale", show ? "show" : "hide");
    cx.notify();
  }

  shareAttention() {
    setShared(ATTENTION_KEY, { count: this.prs.filter((pr) => !this.hidden.has(pr.id) && !isStale(pr) && attention(pr)).length, at: this.fetched });
  }

  setHidden(pr, hide, cx) {
    if (hide) this.hidden.add(pr.id);
    else this.hidden.delete(pr.id);
    store("hidden", JSON.stringify([...this.hidden]));
    this.selected.delete(pr.id);
    this.shareAttention();
    cx.notify();
  }

  command(name, cx) {
    if (name === "refresh") this.refresh(cx);
    else if (name === "filter") this.setFilter(after(FILTERS.map((filter) => filter.id), this.filter), cx);
    else if (name === "sort") this.setSort(after(Object.keys(SORTS), this.sort), cx);
    else if (name === "select") this.toggleAll(this.rows, cx);
  }

  select(ids, on, cx) {
    for (const id of ids) {
      if (on) this.selected.add(id);
      else this.selected.delete(id);
    }
    this.armed = null;
    cx.notify();
  }

  toggle(pr, rows, shift, cx) {
    const ids = selectableIds(rows);
    const from = ids.indexOf(this.anchor);
    const to = ids.indexOf(pr.id);
    const range = shift && from >= 0 ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : null;
    this.anchor = pr.id;
    this.select(range ?? [pr.id], Boolean(range) || !this.selected.has(pr.id), cx);
  }

  toggleAll(rows, cx) {
    const ids = selectableIds(rows);
    this.select(ids, !ids.every((id) => this.selected.has(id)), cx);
  }

  toggleStack(rows, index, cx) {
    let end = index + 1;
    while (end < rows.length && rows[end].depth > 0) end++;
    const ids = selectableIds(rows.slice(index, end));
    this.select(ids, !ids.every((id) => this.selected.has(id)), cx);
  }

  confirmed(id, cx) {
    if (this.armed?.id === id) {
      this.armed = null;
      return true;
    }
    const armed = { id };
    this.armed = armed;
    cx.notify();
    cx.timer.after(5000, (cx) => {
      if (this.armed !== armed) return;
      this.armed = null;
      cx.notify();
    });
    return false;
  }

  runBulk(action, kind, targets, cx) {
    if (this.posting || !targets.length || !this.confirmed(action.id, cx)) return;
    this.posting = { id: action.id, done: 0, total: targets.length };
    cx.notify();
    const prs = plural(targets.length, "PR");
    cx.spawn(async (cx) => {
      const failed = await onEach(targets, kind.act, (done) => {
        this.posting.done = done;
        cx.notify();
      });
      if (!kind.keepsSelection) this.selected = new Set(failed.map((entry) => entry.pr.id));
      this.posting = null;
      if (failed.length) notify({ title: kind.failed(failed.length, prs), body: failed[0].error, level: "error" });
      else notify({ title: kind.done(prs), level: "success" });
      cx.notify();
    });
  }

  // A fetch that began before the queue bot answered would undo the click.
  keepQueued() {
    for (const pr of this.prs ?? []) {
      const click = this.queueClicks.get(pr.id);
      if (!click || Date.now() - click.at >= QUEUE_GRACE) continue;
      if (!click.on) pr.queue = null;
      else if (!pr.queue) pr.queue = "submitted";
    }
  }

  queue(pr, on, cx) {
    if (this.busy[pr.id] || !this.confirmed(`${on ? "queue" : "unqueue"}-${pr.id}`, cx)) return;
    this.busy[pr.id] = "queue";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await postComment(pr, QUEUE_COMMENTS[on ? "add" : "remove"]);
        this.queueClicks.set(pr.id, { at: Date.now(), on });
        this.keepQueued();
        notify({ title: `${on ? "Queued" : "Unqueued"} ${pr.repo}#${pr.number}`, level: "success" });
      } catch (error) {
        notify({ title: `Couldn't ${on ? "queue" : "unqueue"} ${pr.repo}#${pr.number}`, body: String(error?.message ?? error), level: "error" });
      } finally {
        delete this.busy[pr.id];
        cx.notify();
      }
    });
  }

  checkbox(id, state, t, action) {
    return div().id(id).w(30).h(30).flex().flex_none().items_center().cursor_pointer()
      .when(Boolean(action), (el) => el.on_click(action))
      .child(h_flex().size(16).flex_none().items_center().justify_center().rounded(4).border_1()
        .border_color(state === "off" ? t.dim : t.accent)
        .when(state !== "off", (el) => el.bg(t.accent))
        .when(state === "on", (el) => el.child(icon("check").size(12).text_color(t.accent_foreground)))
        .when(state === "some", (el) => el.child(div().w(8).h(2).rounded(1).bg(t.accent_foreground))));
  }

  async agentArgv() {
    if (!this.argv) {
      const known = await knownAgents().catch(() => []);
      this.argv = known.find((agent) => agent.installed)?.run ?? ["claude"];
    }
    return this.argv;
  }

  fixThread(pr, paneList) {
    const name = fixTab(pr);
    const repo = `/${pr.repo.split("/")[1]}/`;
    for (const space of spaces()) {
      const tab = space.machine ? null : space.tabs.find((tab) => tab.name === name);
      if (tab && (space.branch === pr.head || `${spaceFolder(space, paneList) ?? ""}/`.includes(repo))) return { space, tab };
    }
    return null;
  }

  // Other copies of this view and a reload can't see busy, so a starting fix is claimed in shared state.
  fixClaimed(pr) {
    return Date.now() - (shared(FIXING_KEY)?.[pr.id] ?? 0) < FIX_CLAIM;
  }

  claimFix(pr, on) {
    const others = Object.entries(shared(FIXING_KEY) ?? {}).filter(([id, at]) => id !== pr.id && Date.now() - at < FIX_CLAIM);
    setShared(FIXING_KEY, Object.fromEntries(on ? [...others, [pr.id, Date.now()]] : others));
  }

  fix(pr, cx) {
    const thread = this.fixThread(pr, panes());
    if (thread) {
      run("space.select", { id: thread.space.id });
      run("tab.select", { id: thread.tab.id });
      return;
    }
    if (this.busy[pr.id] || this.fixClaimed(pr)) return;
    this.claimFix(pr, true);
    this.open(pr, cx, true);
  }

  open(pr, cx, fix) {
    if (this.busy[pr.id]) return;
    this.busy[pr.id] = fix ? "agent" : "space";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const { path, space, created } = await this.checkouts.prepare(pr);
        if (created) notify({ title: `Created a worktree for ${pr.head}`, body: path });
        if (!fix) {
          if (space) run("space.select", { id: space.id });
          else run("space.new", { folder: path });
          return;
        }
        run("space.new", { folder: path, argv: await this.agentArgv(), task: FIX_TASK(pr.url), tab: fixTab(pr) });
        const started = () => ["working", "blocked"].includes(this.fixThread(pr, panes())?.tab.status);
        for (let tries = 0; tries < 150 && !started(); tries++) await new Promise((resolve) => cx.timer.after(100, resolve));
      } catch (error) {
        notify({ title: `Couldn't open ${pr.repo}#${pr.number}`, body: String(error?.message ?? error), level: "error" });
      } finally {
        delete this.busy[pr.id];
        if (fix) this.claimFix(pr, false);
        cx.notify();
      }
    });
  }

  copy(key, text, cx) {
    cx.write_to_clipboard(text);
    this.copied = key;
    cx.notify();
    cx.timer.after(1400, (cx) => {
      if (this.copied !== key) return;
      this.copied = null;
      cx.notify();
    });
  }

  liveSpace(pr, paneList) {
    const name = pr.repo.split("/")[1];
    return spaces().find((space) => !space.machine && space.branch === pr.head && `${spaceFolder(space, paneList) ?? ""}/`.includes(`/${name}/`));
  }

  pill(color) {
    return h_flex().h(24).flex_none().items_center().rounded(6).border_1().border_color(alpha(color, "59")).bg(alpha(color, "1f")).text_color(color).text_size(12).font_medium();
  }

  reviewBadge(pr, t, c) {
    const [name, color, tip] = {
      approved: ["circle-check", c.ok, "Approved"],
      changes: ["circle-alert", c.bad, "Changes requested"],
      required: ["eye", c.warn, "Waiting for review"],
      none: ["eye", t.dim, "No review required"],
    }[pr.review];
    return this.pill(color).id(`review-${pr.id}`).w(30).justify_center().tooltip(tip).child(icon(name).size(14));
  }

  diffStat(pr, t, c) {
    return h_flex().flex_none().font_family(settings().font_family ?? "JetBrains Mono")
      .child(div().text_color(c.ok).child(`+${pr.additions}`))
      .child(div().text_color(t.dim).child("/"))
      .child(div().text_color(c.bad).child(`-${pr.deletions}`));
  }

  checksPill(pr, t, c, bar) {
    const checks = pr.checks;
    const queued = QUEUE_LABELS[pr.queue];
    const [name, color, label, tip] = pr.conflicts
      ? ["circle-alert", c.bad, "Conflicts"]
      : checks.state === "failing"
        ? ["circle-x", c.bad, checks.failed ? `${checks.failed} failing` : "Failing"]
        : queued
          ? [pr.queue === "testing" ? "spinner" : "git-merge", c.queue, ...queued]
          : checks.state === "running"
            ? ["spinner", c.run, `${checks.passed}/${checks.total} running`]
            : checks.state === "passing"
              ? ["circle-check", c.ok, "Ready"]
              : ["circle-dashed", t.dim, "No checks"];
    const share = (count) => Math.round((BAR * count) / checks.total);
    return this.pill(color).id(`checks-${pr.id}`).px(8).gap(7)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(name === "spinner" ? icon(name).size(13).spin(900) : icon(name).size(14))
      .child(label)
      .when(bar && checks.total > 0, (el) =>
        el.child(h_flex().w(BAR).h(5).flex_none().rounded(3).overflow_hidden().bg(alpha(color, "40"))
          .child(div().h_full().w(share(checks.passed)).bg(c.ok))
          .child(div().h_full().w(share(checks.failed)).bg(c.bad))));
  }

  actions(pr, t, paneList, width) {
    const button = (id, glyph, tip, color, action) =>
      div().id(`${id}-${pr.id}`).size(28).flex().flex_none().items_center().justify_center().rounded(6).cursor_pointer()
        .text_color(color).hover((s) => s.bg(t.selected).text_color(t.foreground)).tooltip(tip)
        .on_click((_e, cx) => {
          cx.stop_propagation();
          action(cx);
        })
        .child(glyph);
    const bar = h_flex().id(`actions-${pr.id}`).flex_none().w(width).justify_end().gap(2).items_center().cursor_default()
      .on_click((_e, cx) => cx.stop_propagation());
    const links = [
      button("copy", icon(this.copied === pr.id ? "check" : "copy").size(15), "Copy link", this.copied === pr.id ? t.accent : t.muted, (cx) => this.copy(pr.id, pr.url, cx)),
      button("github", icon("external").size(15), "Open on GitHub", t.muted, (cx) => cx.open_url(pr.url)),
    ];
    if (pr.merged) return bar.children(links);

    const live = this.liveSpace(pr, paneList);
    const hidden = this.hidden.has(pr.id);
    const enabled = fixable(pr);
    const busy = this.busy[pr.id];
    const spinner = () => icon("spinner").size(14).spin(900);
    const thread = this.fixThread(pr, paneList);
    const agent = thread?.tab.status;
    const fixState = agent === "working" || agent === "blocked"
      ? agent
      : busy === "agent" || (!thread && this.fixClaimed(pr))
        ? "starting"
        : thread
          ? enabled || pr.checks.state === "running" ? "waiting" : "none"
          : enabled ? "ready" : "none";
    const [fixLabel, fixTip] = FIX_STATES[fixState];
    const fixColor = { none: t.dim, working: t.working, blocked: t.blocked, waiting: agent === "done" ? t.done : t.accent }[fixState] ?? t.foreground;
    const fixClicks = fixState !== "none" && fixState !== "starting";
    const liveColor = live ? ({ working: t.working, blocked: t.blocked, done: t.done }[live.status] ?? t.accent) : t.muted;
    const terminalGlyph = busy === "space" || live?.status === "working" ? spinner() : icon("terminal").size(15);
    const hasQueue = this.queueRepos.has(pr.repo);
    const queued = Boolean(pr.queue);
    const asking = this.armed?.id === `${queued ? "unqueue" : "queue"}-${pr.id}`;
    const canQueue = hasQueue && (queued || !pr.draft);
    const [queueGlyph, queueLabel] = queued ? ["x", "Unqueue"] : ["git-merge", "Queue"];
    const queueTip = !hasQueue
      ? "This repo has no merge queue"
      : queued
        ? `Comments "${QUEUE_COMMENTS.remove}" to take this PR out of the merge queue`
        : pr.draft ? "Drafts can't be queued" : `Comments "${QUEUE_COMMENTS.add}" to submit this PR to the merge queue`;
    return bar
      .child(h_flex().id(`fix-${pr.id}`).h(28).px(8).gap(6).flex_none().items_center().rounded(6).font_medium()
        .text_color(fixColor)
        .when(fixClicks, (el) => el.cursor_pointer().hover((s) => s.bg(t.selected)))
        .tooltip(fixTip)
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (fixClicks) this.fix(pr, cx);
        })
        .child(fixState === "starting" || fixState === "working" ? spinner() : icon("bot").size(15))
        .child(fixLabel))
      .child(h_flex().id(`queue-${pr.id}`).h(28).w(QUEUE).mr(4).gap(6).flex_none().items_center().justify_center().rounded(6).font_medium()
        .text_color(asking ? t.solid_foreground : canQueue ? t.foreground : t.dim)
        .when(asking, (el) => el.bg(t.solid))
        .when(canQueue, (el) => el.cursor_pointer())
        .when(canQueue && !asking, (el) => el.hover((s) => s.bg(t.selected)))
        .tooltip(queueTip)
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (canQueue) this.queue(pr, !queued, cx);
        })
        .child(busy === "queue" ? spinner() : icon(queueGlyph).size(15))
        .child(asking ? `${queueLabel}?` : queueLabel))
      .child(button("hide", icon(hidden ? "eye" : "eye-off").size(15), hidden ? "Unhide" : "Hide this pull request", hidden ? t.accent : t.muted, (cx) => this.setHidden(pr, !hidden, cx)))
      .child(button("space", terminalGlyph, live ? `Go to ${live.name}` : "Open this branch in a space", liveColor, (cx) => this.open(pr, cx, false)))
      .children(links);
  }

  row({ pr, depth, stack }, index, rows, t, c, cols, paneList) {
    const canSelect = selectable(pr);
    const on = canSelect && this.selected.has(pr.id);
    return h_flex().id(`pr-${pr.id}`).h(60).flex_none().px(16).items_center().border_b(1).border_color(t.border)
      .when(on, (el) => el.bg(alpha(t.accent, "14")))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(canSelect, (el) => el.cursor_pointer().on_click((e, cx) => this.toggle(pr, rows, e.modifiers.shift, cx)))
      .when(cols.select, (el) => el.child(canSelect ? this.checkbox(`select-${pr.id}`, on ? "on" : "off", t) : div().w(30).flex_none()))
      .child(v_flex().flex_1().min_w(0).pl(depth * 22).pr(16).gap(4)
        .child(div().truncate().text_size(13.5).font_medium().child(pr.title))
        .child(h_flex().gap(8).items_center().text_size(12).text_color(t.muted)
          .when(stack > 0, (el) =>
            el.child(h_flex().id(`stack-${pr.id}`).h(18).flex_none().px(6).gap(5).items_center().rounded(4).bg(alpha(c.stack, "38")).text_color(c.stack).text_size(10.5).font_semibold()
              .when(canSelect, (badge) => badge.cursor_pointer().hover((s) => s.bg(alpha(c.stack, "59"))).tooltip("Select the whole stack")
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  this.toggleStack(rows, index, cx);
                }))
              .child(icon("layers").size(11)).child(`STACK OF ${stack}`)))
          .when(pr.draft, (el) => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(4).bg(t.raised).text_size(10.5).font_semibold().child("DRAFT")))
          .child(div().min_w(0).truncate().child(`${pr.repo}#${pr.number} · @${pr.author} · opened ${ago(pr.created)}`))
          .child(this.diffStat(pr, t, c))))
      .when(cols.status > 0, (row) =>
        row.child(h_flex().w(cols.status).flex_none().gap(6).items_center()
          .child(this.reviewBadge(pr, t, c))
          .child(this.checksPill(pr, t, c, cols.bar))
          .when(pr.threads > 0, (el) =>
            el.child(this.pill(c.warn).id(`threads-${pr.id}`).px(7).gap(5).tooltip(plural(pr.threads, "unresolved review thread"))
              .child(icon("message").size(13)).child(String(pr.threads))))))
      .when(cols.updated > 0, (el) => el.child(div().w(cols.updated).flex_none().text_color(t.muted).child(ago(pr.merged ?? pr.updated))))
      .child(this.actions(pr, t, paneList, cols.actions));
  }

  render(cx) {
    const t = theme();
    if (this.due()) this.refresh(cx);
    const opened = this.app ? (shared(OPEN_KEY)?.place ?? null) : null;
    if (opened !== this.focusedFor) {
      this.focusedFor = opened;
      if (opened) cx.timer.after(0, () => this.handle.focus());
    }

    const c = { ok: t.ansi2, run: t.ansi4, warn: t.ansi3, bad: t.ansi1, stack: t.ansi5, merged: t.ansi5, queue: t.ansi6, quiet: t.muted };
    const all = this.prs ?? [];
    const hidden = all.filter((pr) => this.hidden.has(pr.id));
    const shown = all.filter((pr) => !this.hidden.has(pr.id));
    const stale = shown.filter(isStale).length;
    const scoped = this.showStale ? shown : shown.filter((pr) => !isStale(pr));
    const needle = this.query.trim().toLowerCase();
    const filter = FILTERS.find((candidate) => candidate.id === this.filter) ?? FILTERS[0];
    const merged = filter.id === "merged";
    const hiding = filter.id === "hidden";
    const matches = (pr) => !needle || `${pr.title} ${pr.repo}#${pr.number} @${pr.author} ${pr.head}`.toLowerCase().includes(needle);
    const rows = merged
      ? (this.merged ?? []).filter(matches).map((pr) => ({ pr, depth: 0, stack: 0 }))
      : arrange(hiding ? hidden : needle ? shown : scoped, this.sort, (pr) => filter.test(pr) && matches(pr));
    this.rows = rows;
    const ids = selectableIds(rows);
    const chosen = rows.filter((row) => selectable(row.pr) && this.selected.has(row.pr.id)).map((row) => row.pr);
    const compact = this.width < 940;
    const wide = this.width >= 1130;
    const cols = merged
      ? { select: false, bar: false, status: 0, updated: 84, actions: LINKS }
      : { select: ids.length > 0, bar: wide, status: wide ? 310 : 246, updated: this.width >= 910 ? 84 : 0, actions: ACTIONS };
    const paneList = panes();
    const empty = needle ? `Nothing matches "${this.query.trim()}"` : (merged ? this.merged : this.prs) ? filter.empty : this.loading ? "Loading pull requests…" : "";

    const toolbar = h_flex().h(52).flex_none().px(12).gap(10).items_center().border_b(1).border_color(t.border)
      .child(h_flex().flex_none().p(3).gap(2).rounded(9).bg(t.raised).children(FILTERS.map((option) => {
        const on = option.id === filter.id;
        const count = option.test ? (option.id === "hidden" ? hidden : scoped).filter(option.test).length : (this.merged?.length ?? 0);
        const labelled = !compact || !option.icon;
        return h_flex().id(`filter-${option.id}`).h(26).px(10).gap(7).items_center().rounded(6).cursor_pointer().font_medium()
          .text_color(on ? t.foreground : t.muted)
          .when(on, (el) => el.bg(t.selected))
          .when(!on, (el) => el.hover((s) => s.text_color(t.foreground)))
          .when(!labelled, (el) => el.tooltip(option.label))
          .on_click((_e, cx) => this.setFilter(option.id, cx))
          .when(Boolean(option.icon), (el) => el.child(icon(option.icon).size(14).text_color(count > 0 ? c[option.tone] : t.dim)))
          .when(labelled, (el) => el.child(option.label))
          .when(Boolean(option.test), (el) => el.child(div().text_color(t.dim).child(String(count))));
      })))
      .child(div().flex_1())
      .child(h_flex().id("search").h(30).w(this.width >= 1100 ? 280 : 190).flex_shrink(1).min_w(120).px(9).gap(7).items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(icon("search").size(14).text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(12.5).text_color(t.foreground)))
      .child(div().id("refresh").size(28).flex().flex_none().items_center().justify_center().rounded(6).cursor_pointer().text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Refresh")
        .on_click((_e, cx) => {
          this.refresh(cx);
          cx.notify();
        })
        .child(this.loading ? icon("spinner").size(14).spin(900) : icon("refresh").size(15)));

    const labels = h_flex().flex_1().min_w(0).items_center().text_size(10.5).font_semibold().text_color(t.dim)
      .child(div().flex_1().child("TITLE"))
      .when(cols.status > 0, (el) => el.child(div().w(cols.status).flex_none().child("STATUS")))
      .when(cols.updated > 0, (el) => el.child(div().w(cols.updated).flex_none().child(merged ? "MERGED" : "UPDATED")))
      .child(h_flex().w(cols.actions).flex_none().justify_end()
        .when(!merged, (el) =>
          el.child(h_flex().id("sort").h(22).px(6).gap(5).items_center().rounded(5).cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Change the order")
            .on_click((_e, cx) => this.setSort(after(Object.keys(SORTS), this.sort), cx))
            .child(icon("sort").size(12))
            .child(SORTS[this.sort].toUpperCase()))));

    const copiedList = this.copied === COPIED_LIST;
    const bulk = h_flex().flex_1().min_w(0).gap(8).items_center().text_size(12)
      .child(div().flex_none().mr(4).font_medium().child(`${chosen.length} selected`))
      .children(BULK_ACTIONS.map((action) => {
        const armed = this.armed?.id === action.id;
        const running = this.posting?.id === action.id;
        const kind = bulkKind(action);
        const targets = kind.applies ? chosen.filter(kind.applies) : chosen;
        const enabled = !this.posting && targets.length > 0;
        return h_flex().id(`bulk-${action.id}`).h(24).px(9).gap(6).flex_none().items_center().rounded(6).border_1().font_medium()
          .border_color(armed ? t.solid : t.input)
          .text_color(armed ? t.solid_foreground : enabled || running ? t.foreground : t.dim)
          .when(armed, (el) => el.bg(t.solid))
          .when(enabled, (el) => el.cursor_pointer())
          .when(enabled && !armed, (el) => el.hover((s) => s.bg(t.hover)))
          .tooltip(targets.length ? kind.tip : "No drafts selected")
          .on_click((_e, cx) => this.runBulk(action, kind, targets, cx))
          .child(running ? icon("spinner").size(12).spin(900) : icon(action.icon).size(12))
          .child(running ? `${kind.busy} ${this.posting.done}/${this.posting.total}` : armed ? kind.ask(plural(targets.length, "PR")) : action.label);
      }))
      .child(h_flex().id("bulk-copy").h(24).px(9).gap(6).flex_none().items_center().rounded(6).border_1().border_color(t.input).font_medium().cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .tooltip("Copies a list of the selected PRs: link, then title")
        .on_click((_e, cx) => this.copy(COPIED_LIST, chosen.map((pr) => `- ${pr.url} ${pr.title}`).join("\n"), cx))
        .child(icon(copiedList ? "check" : "copy").size(12))
        .child(copiedList ? "Copied" : "Copy"))
      .child(div().flex_1())
      .child(div().id("clear-selection").px(7).h(22).flex().flex_none().items_center().rounded(5).cursor_pointer().text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.select([...this.selected], false, cx))
        .child("Clear"));

    const columns = h_flex().h(36).flex_none().px(16).items_center().border_b(1).border_color(t.border)
      .when(cols.select, (el) => el.child(this.checkbox("select-all", !chosen.length ? "off" : chosen.length === ids.length ? "on" : "some", t, (_e, cx) => this.toggleAll(rows, cx))))
      .child(chosen.length ? bulk : labels);

    const staleNote = h_flex().h(44).flex_none().px(16).gap(10).items_center().text_size(12).text_color(t.dim)
      .child(this.showStale ? `Showing ${plural(stale, "pull request")} with no activity in ${STALE_DAYS} days` : `${plural(stale, "pull request")} with no activity in ${STALE_DAYS} days ${stale === 1 ? "is" : "are"} not shown`)
      .child(div().id("stale").px(6).h(22).flex().items_center().rounded(5).cursor_pointer().text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.setStale(!this.showStale, cx))
        .child(this.showStale ? "Hide" : "Show"));

    const page = v_flex().id("pull-requests").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13).track_focus(this.handle).key_context(KEY_CONTEXT);
    return FILTERS.reduce((el, filter) => el.on_action(showAction(filter), (_e, cx) => this.setFilter(filter.id, cx)), page)
      .when(this.app, (el) => el.rounded(10).overflow_hidden().border_1().border_color(t.border))
      .on_size_change((size, cx) => {
        const width = size.width / (settings().zoom ?? 1);
        if (width === this.width) return;
        this.width = width;
        cx.notify();
      })
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        if (this.typing) this.handle.focus();
        else if (this.app) run("apps.close");
        else return;
        cx.stop_propagation();
      })
      .child(toolbar)
      .when(Boolean(this.error), (el) => el.child(div().flex_none().px(16).py(8).border_b(1).border_color(t.border).text_size(12).text_color(c.bad).child(this.error ?? "")))
      .child(columns)
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("pr-list").absolute().inset_0().overflow_y_scroll()
          .children(rows.map((row, index) => this.row(row, index, rows, t, c, cols, paneList)))
          .when(!rows.length && Boolean(empty), (el) => el.child(div().flex_none().px(16).py(18).text_color(t.dim).child(empty)))
          .when(stale > 0 && !needle && !merged && !hiding, (el) => el.child(staleNote)))
        .child(Scrollbar.vertical("pr-list").absolute().inset_0()));
  }
}
