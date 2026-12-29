// Render the public catalog from a snapshot using textContent.

const state = {
  tab: "experimental", // "experimental" | "unmerged"
  index: null,
  experimental: null,
  capabilities: {
    can_trigger: false,
    models: [],
    default_primary_model: "",
    default_peer_model: "",
    default_review_mode: "peer",
    active_series_id: null,
    active_job: null,
    queued_series_ids: [],
  },
  reviewConfig: {
    mode: "peer", // "peer" | "single"
    primaryModel: "",
    peerModel: "",
  },
  unmergedFilter: "ALL", // "ALL" | "ISSUES_FOUND" | "BUILD_OR_APPLY" | "CLEAN" | "ARCHIVED"
  expFilter: "ALL", // "ALL" | "AHEAD_DEV" | "UNREVIEWED" | "ISSUES_FOUND" | "PENDING" | "CLEAN"
  search: "",
  selectedSeriesId: null,
  selectedSubPatchKey: null,
  expandedSeriesIds: new Set(),
  selectedCommitSha: null,
  triggeringSha: null,
  triggerFeedback: null, // { key, type: "ok" | "err", text }
  rereviewOpenKey: null,
  detailRequestSeq: 0,
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "href") {
      // Only allow http/https URLs
      if (typeof v === "string" && /^https?:\/\//i.test(v)) {
        node.setAttribute("href", v);
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener noreferrer");
      }
    } else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2), v);
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child == null) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function formatUtcOffset(date) {
  const totalMin = -date.getTimezoneOffset();
  if (totalMin === 0) return "UTC";
  const sign = totalMin > 0 ? "+" : "-";
  const absMin = Math.abs(totalMin);
  const hh = Math.floor(absMin / 60);
  const mm = absMin % 60;
  return mm === 0 ? `UTC${sign}${hh}` : `UTC${sign}${hh}:${String(mm).padStart(2, "0")}`;
}

function formatLocalDateTime(raw) {
  if (!raw) return "-";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${ymd} ${hm} (${formatUtcOffset(d)})`;
}

function formatLocalDate(raw) {
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw).slice(0, 10);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function verdictStyle(verdict) {
  switch (verdict) {
    case "ISSUES_FOUND":
    case "BUILD_FAILED":
    case "APPLY_FAILED":
    case "FAILED":
      return "badge-red";
    case "PENDING":
    case "RUNNING":
      return "badge-orange";
    case "CLEAN":
      return "badge-green";
    default:
      return "badge-neutral";
  }
}

function commitDotClass(status) {
  switch (status) {
    case "CLEAN":
      return "dot-green";
    case "ISSUES_FOUND":
    case "BUILD_FAILED":
    case "APPLY_FAILED":
    case "FAILED":
      return "dot-red";
    case "PENDING":
    case "RUNNING":
      return "dot-orange";
    default:
      return "dot-unreviewed";
  }
}

function refPillClass(refName) {
  if (refName === "experimental") return "ref-pill ref-exp";
  if (refName.startsWith("tag:")) return "ref-pill ref-tag";
  return "ref-pill ref-branch";
}

function severityStyle(sev) {
  const s = String(sev || "").toLowerCase();
  if (s === "high") return "badge-red";
  if (s === "medium") return "badge-orange";
  return "badge-neutral";
}

function renderTabBar() {
  const bar = document.getElementById("tab-bar");
  bar.replaceChildren();

  const expCounts = state.experimental?.counts || {};
  const unmergedCounts = state.index?.unmerged_counts || {};
  const expIssues = (expCounts.ISSUES_FOUND || 0) + (expCounts.FAILED || 0);
  const unmergedTotal = unmergedCounts.total || 0;
  const unmergedIssues = (unmergedCounts.ISSUES_FOUND || 0) + (unmergedCounts.BUILD_FAILED || 0) + (unmergedCounts.APPLY_FAILED || 0);

  const tabs = [
    {
      id: "experimental",
      label: "experimental Tree",
      count: expIssues > 0 ? `${expIssues} issues` : String(expCounts.UNREVIEWED || 0) + " unreviewed",
      alert: expIssues > 0,
    },
    {
      id: "unmerged",
      label: "Unmerged Patches",
      count: String(unmergedTotal),
      alert: unmergedIssues > 0,
    },
  ];

  for (const t of tabs) {
    bar.appendChild(
      el(
        "button",
        {
          type: "button",
          role: "tab",
          "aria-selected": state.tab === t.id ? "true" : "false",
          class: `tab-btn${state.tab === t.id ? " active" : ""}`,
          onclick: () => switchTab(t.id),
        },
        [
          el("span", { text: t.label }),
          el("span", { class: `tab-count${t.alert ? " alert" : ""}`, text: t.count }),
        ]
      )
    );
  }
}

function switchTab(tabId) {
  if (state.tab === tabId) return;
  state.tab = tabId;
  state.search = "";
  const searchInput = document.getElementById("search-input");
  searchInput.value = "";
  searchInput.placeholder =
    tabId === "experimental"
      ? "Filter by commit SHA, subject, author..."
      : "Filter by subject, author, branch...";
  renderAll();
  autoSelectCurrentTab();
}

function renderSummary() {
  const container = document.getElementById("summary-cards");
  container.replaceChildren();

  let cards;
  if (state.tab === "experimental") {
    const useAhead = state.expFilter === "AHEAD_DEV";
    const c = (useAhead ? state.experimental?.ahead_of_dev_counts : state.experimental?.counts) || {};
    cards = [
      [useAhead ? "Commits (Since dev)" : "Recent Commits", c.total || 0],
      ["Unreviewed", c.UNREVIEWED || 0],
      ["Issues Found", (c.ISSUES_FOUND || 0) + (c.FAILED || 0)],
      ["Clean", c.CLEAN || 0],
    ];
  } else {
    const c = state.index?.unmerged_counts || state.index?.counts || {};
    cards = [
      ["Unmerged Series", c.total || 0],
      ["Issues Found", c.ISSUES_FOUND || 0],
      ["Build/Apply Fail", (c.BUILD_FAILED || 0) + (c.APPLY_FAILED || 0)],
      ["Clean", c.CLEAN || 0],
    ];
  }

  for (const [label, value] of cards) {
    container.appendChild(
      el("div", { class: "stat-card" }, [
        el("div", { class: "stat-label", text: label }),
        el("div", { class: "stat-value", text: String(value) }),
      ])
    );
  }
}

function renderFilterChips() {
  const container = document.getElementById("filter-chips");
  container.replaceChildren();

  if (state.tab === "experimental") {
    const c = state.experimental?.counts || {};
    const filters = [["ALL", `All (${c.total || 0})`]];
    if ((c.ahead_of_dev || 0) > 0) {
      filters.push(["AHEAD_DEV", `Since dev (${c.ahead_of_dev})`]);
    }
    filters.push(
      ["UNREVIEWED", `Unreviewed (${c.UNREVIEWED || 0})`],
      ["ISSUES_FOUND", `Issues Found (${(c.ISSUES_FOUND || 0) + (c.FAILED || 0)})`],
      ["PENDING", `Pending (${c.PENDING || 0})`],
      ["CLEAN", `Clean (${c.CLEAN || 0})`]
    );
    for (const [key, label] of filters) {
      container.appendChild(
        el("button", {
          type: "button",
          class: `chip${state.expFilter === key ? " active" : ""}`,
          text: label,
          onclick: () => {
            state.expFilter = key;
            renderSummary();
            renderFilterChips();
            renderList();
          },
        })
      );
    }
    return;
  }

  const archivedCount = state.index?.counts?.ARCHIVED || 0;
  const filters = [
    ["ALL", "All"],
    ["ISSUES_FOUND", "Issues Found"],
    ["BUILD_OR_APPLY", "Build / Apply Fail"],
    ["CLEAN", "Clean"],
    ["ARCHIVED", `Archived (${archivedCount})`],
  ];
  for (const [key, label] of filters) {
    container.appendChild(
      el("button", {
        type: "button",
        class: `chip${state.unmergedFilter === key ? " active" : ""}`,
        text: label,
        onclick: () => {
          state.unmergedFilter = key;
          renderFilterChips();
          renderList();
        },
      })
    );
  }
}

function matchesUnmergedFilter(item) {
  const isArchived = Boolean(item.archived);
  const isMerged = (item.merged_commits || []).length > 0;
  if (state.unmergedFilter === "ARCHIVED") {
    if (!isArchived) return false;
  } else {
    // Unmerged Patches tab shows active patches that have NOT landed in experimental yet
    if (isArchived || isMerged) return false;
    if (state.unmergedFilter === "BUILD_OR_APPLY") {
      if (item.verdict !== "BUILD_FAILED" && item.verdict !== "APPLY_FAILED") return false;
    } else if (state.unmergedFilter !== "ALL" && item.verdict !== state.unmergedFilter) {
      return false;
    }
  }
  if (state.search) {
    const q = state.search.toLowerCase();
    const mergedStr = (item.merged_commits || []).join(" ");
    const subStr = (item.sub_patches || []).map((s) => s.subject || "").join(" ");
    const hay = `${item.subject} ${item.author} ${item.base_branch} ${mergedStr} ${subStr} ${item.summary_zh}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function matchesExpFilter(commit) {
  if (state.expFilter === "AHEAD_DEV") {
    if (!commit.ahead_of_dev) return false;
  } else if (state.expFilter === "ISSUES_FOUND") {
    if (
      commit.review_status !== "ISSUES_FOUND" &&
      commit.review_status !== "BUILD_FAILED" &&
      commit.review_status !== "APPLY_FAILED" &&
      commit.review_status !== "FAILED"
    ) {
      return false;
    }
  } else if (state.expFilter !== "ALL" && commit.review_status !== state.expFilter) {
    return false;
  }
  if (state.search) {
    const q = state.search.toLowerCase();
    const refsStr = (commit.refs || []).join(" ");
    const hay = `${commit.sha} ${commit.subject} ${commit.author} ${refsStr} ${commit.review_status}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function renderList() {
  if (state.tab === "experimental") {
    renderCommitTree();
  } else {
    renderSeriesList();
  }
}

function renderCommitTree() {
  const container = document.getElementById("series-list");
  container.replaceChildren();
  const commits = (state.experimental?.commits || []).filter(matchesExpFilter);
  if (commits.length === 0) {
    container.appendChild(
      el("div", { class: "detail-panel empty-state", text: "No matching commits on experimental." })
    );
    return;
  }

  const tree = el("div", { class: "commit-tree" });
  for (const c of commits) {
    const shaNodes = [el("span", { class: "commit-sha", text: c.short_sha })];
    for (const r of c.refs || []) {
      shaNodes.push(el("span", { class: refPillClass(r), text: r }));
    }

    const statusBadges = [
      el("span", { class: `badge ${verdictStyle(c.review_status)}`, text: c.review_status }),
    ];
    if (c.verified_poc_count > 0) {
      statusBadges.push(el("span", { class: "badge badge-purple", text: `PoC x${c.verified_poc_count}` }));
    }
    if (c.issue_count > 0) {
      statusBadges.push(
        el("span", { class: "badge badge-red", text: `${c.issue_count} issue${c.issue_count > 1 ? "s" : ""}` })
      );
    }

    const rowClass =
      "commit-row" +
      (c.ahead_of_dev ? " ahead-of-dev" : "") +
      (state.selectedCommitSha === c.short_sha ? " selected" : "");

    tree.appendChild(
      el(
        "article",
        {
          class: rowClass,
          onclick: () => selectCommit(c),
        },
        [
          el("div", { class: "commit-rail", "aria-hidden": "true" }, [
            el("span", { class: "rail-line-top" }),
            el("span", { class: `rail-dot ${commitDotClass(c.review_status)}` }),
            el("span", { class: "rail-line-bottom" }),
          ]),
          el("div", { class: "commit-content" }, [
            el("div", { class: "commit-top" }, [
              el("div", { class: "commit-sha-group" }, shaNodes),
              el("div", { class: "card-badges" }, statusBadges),
            ]),
            el("div", { class: "commit-subject", text: c.subject }),
            el("div", { class: "commit-meta" }, [
              el("span", { text: c.author }),
              el("span", { class: "mono", title: formatLocalDateTime(c.date), text: formatLocalDate(c.date) }),
              c.archived ? el("span", { text: "archived" }) : null,
            ]),
          ]),
        ]
      )
    );
  }
  container.appendChild(tree);
}

function stripPatchBracket(subject) {
  return String(subject || "").replace(/^\s*\[[^\]]+\]\s*/, "").trim() || subject || "";
}

function getRelatedVersions(item) {
  return Array.isArray(item?.related_versions) && item.related_versions.length > 1
    ? item.related_versions
    : [];
}

function buildVersionBadges(item, { includeSummary = false } = {}) {
  if (!item) return [];
  const rel = getRelatedVersions(item);
  const ver = Number(item.version) || 1;
  const out = [];
  if (ver > 1 || rel.length > 1) {
    out.push(el("span", { class: "badge badge-version", text: `v${ver}` }));
  }
  if (includeSummary && rel.length > 1) {
    const maxVer = Math.max(...rel.map((v) => Number(v.version) || 1));
    if (maxVer > ver) {
      out.push(el("span", { class: "badge badge-orange", text: `Newer: v${maxVer}` }));
    } else {
      out.push(el("span", { class: "badge badge-neutral", text: `${rel.length} versions` }));
    }
  }
  return out;
}

function navigateToSeriesById(targetId) {
  const target = (state.index?.series || []).find((x) => x.id === targetId);
  if (!target) return;

  if (!target.archived && (target.merged_commits || []).length > 0) {
    const matchCommit = (state.experimental?.commits || []).find((c) =>
      target.merged_commits.includes(c.short_sha)
    );
    if (matchCommit) {
      state.tab = "experimental";
      state.expFilter = "ALL";
      state.search = "";
      const searchInput = document.getElementById("search-input");
      if (searchInput) {
        searchInput.value = "";
        searchInput.placeholder = "Filter by commit SHA, subject, author...";
      }
      renderAll();
      selectCommit(matchCommit);
      return;
    }
  }

  state.tab = "unmerged";
  if (target.archived) {
    state.unmergedFilter = "ARCHIVED";
  } else if (state.unmergedFilter === "ARCHIVED" || !matchesUnmergedFilter(target)) {
    state.unmergedFilter = "ALL";
  }
  if (state.search && !matchesUnmergedFilter(target)) {
    state.search = "";
    const searchInput = document.getElementById("search-input");
    if (searchInput) searchInput.value = "";
  }
  const searchInput = document.getElementById("search-input");
  if (searchInput) searchInput.placeholder = "Filter by subject, author, branch...";
  state.selectedSubPatchKey = null;
  renderAll();
  selectSeries(target);
}

function buildRelatedVersionsBar(item) {
  const rel = getRelatedVersions(item);
  if (rel.length <= 1) return null;

  const listNodes = [];
  rel.forEach((peer, idx) => {
    if (idx > 0) {
      listNodes.push(el("span", { class: "version-sep", "aria-hidden": "true", text: "→" }));
    }
    const isCurrent = peer.id === item.id;
    const verLabel = `v${Number(peer.version) || 1}`;
    const verdict = peer.verdict || peer.status || "PENDING";
    const metaTags = [];
    if (peer.merged) metaTags.push("merged");
    if (peer.archived) metaTags.push("archived");
    const datePart = peer.date_utc ? formatLocalDate(peer.date_utc) : "";
    const tooltip = [verLabel, verdict, metaTags.join(", "), datePart].filter(Boolean).join(" · ");

    const btn = el(
      "button",
      {
        type: "button",
        class: `version-pill${isCurrent ? " active" : ""}`,
        title: tooltip,
        ...(isCurrent ? { "aria-current": "true" } : {}),
        onclick: () => {
          if (!isCurrent) navigateToSeriesById(peer.id);
        },
      },
      [
        el("span", { class: "version-pill-tag", text: verLabel }),
        el("span", { class: `version-pill-dot ${commitDotClass(verdict)}`, "aria-hidden": "true" }),
        el("span", { class: "version-pill-status", text: verdict }),
        peer.merged ? el("span", { class: "version-pill-note", text: "merged" }) : null,
        peer.archived ? el("span", { class: "version-pill-note", text: "archived" }) : null,
      ]
    );
    listNodes.push(btn);
  });

  return el("div", { class: "version-bar", role: "navigation", "aria-label": "Related patchset versions" }, [
    el("span", { class: "version-bar-label", text: "Versions" }),
    el("div", { class: "version-bar-list" }, listNodes),
  ]);
}

function canTriggerReviews() {
  return Boolean(state.capabilities?.can_trigger);
}

function canRequestExternally() {
  return Boolean(state.externalRequest && !canTriggerReviews());
}

function canConfigureReviews() {
  return canTriggerReviews() || canRequestExternally();
}

function isBoilerplateStatusSummary(summary) {
  return !summary || /^Status:\s*[A-Z_]+$/i.test(String(summary).trim());
}

function toggleSeriesExpanded(seriesId) {
  if (state.expandedSeriesIds.has(seriesId)) {
    state.expandedSeriesIds.delete(seriesId);
  } else {
    state.expandedSeriesIds.add(seriesId);
  }
  renderSeriesList();
  const detailBtn = document.querySelector(`[data-toggle-series="${CSS.escape(seriesId)}"]`);
  if (detailBtn) {
    detailBtn.textContent = state.expandedSeriesIds.has(seriesId)
      ? "Collapse Patch Tree"
      : "Expand Patch Tree";
  }
}

function subPatchBadgeLabel(sp) {
  const v = sp?.verdict || "UNREVIEWED";
  if (sp?.review_scope === "series") {
    if (v === "CLEAN") return "CLEAN (series)";
    if (v === "ISSUES_FOUND") return "ISSUES (series)";
    if (v === "BUILD_FAILED") return "BUILD FAIL (series)";
    if (v === "APPLY_FAILED") return "APPLY FAIL (series)";
    return `${v} (series)`;
  }
  return v;
}

function renderSeriesList() {
  const container = document.getElementById("series-list");
  container.replaceChildren();
  const items = (state.index?.series || []).filter(matchesUnmergedFilter);
  if (items.length === 0) {
    container.appendChild(
      el("div", {
        class: "detail-panel empty-state",
        text:
          state.unmergedFilter === "ARCHIVED"
            ? "No archived patch series."
            : "No unmerged patch series waiting here.",
      })
    );
    return;
  }

  for (const item of items) {
    const subs = item.sub_patches || [];
    const isPatchset = subs.length > 1;
    const isExpanded = isPatchset && state.expandedSeriesIds.has(item.id);
    const cardSelected = state.selectedSeriesId === item.id && !state.selectedSubPatchKey;
    const hasSelectedSub = state.selectedSeriesId === item.id && Boolean(state.selectedSubPatchKey);

    const badges = [
      el("span", { class: `badge ${verdictStyle(item.verdict)}`, text: item.verdict }),
      ...buildVersionBadges(item, { includeSummary: true }),
    ];
    if (isPatchset) {
      badges.push(el("span", { class: "badge badge-blue", text: `PATCHSET · ${subs.length}` }));
    }
    if (item.archived) {
      badges.push(el("span", { class: "badge badge-neutral", text: "Archived" }));
    }
    if ((item.merged_commits || []).length > 0) {
      badges.push(el("span", { class: "badge badge-blue", text: "Merged" }));
    }
    if (item.verified_poc_count > 0) {
      badges.push(el("span", { class: "badge badge-purple", text: `PoC x${item.verified_poc_count}` }));
    }
    const issueCount = (item.accepted_count || 0) + (item.disputed_count || 0);
    if (issueCount > 0) {
      badges.push(el("span", { class: "badge badge-red", text: `${issueCount} issue${issueCount > 1 ? "s" : ""}` }));
    }

    const card = el(
      "article",
      {
        class: `series-card${cardSelected ? " selected" : ""}`,
        onclick: () => {
          state.selectedSubPatchKey = null;
          selectSeries(item);
        },
      },
      [
        el("div", { class: "card-top" }, [
          el("div", { class: "card-badges" }, badges),
          el("span", { class: "mono", title: formatLocalDateTime(item.date_utc), text: formatLocalDate(item.date_utc) }),
        ]),
        el("h3", { class: "card-title", text: item.subject }),
        el("div", { class: "card-meta" }, [
          el("span", { text: item.author }),
          !isPatchset ? el("span", { text: `${item.patch_count || 1} patch` }) : null,
          item.base_branch ? el("span", { text: `base: ${item.base_branch}` }) : null,
          item.duration_sec ? el("span", { text: `${item.duration_sec}s` }) : null,
        ]),
        !isBoilerplateStatusSummary(item.summary_zh)
          ? el("p", { class: "card-summary", text: item.summary_zh })
          : null,
      ]
    );

    const groupChildren = [card];

    if (isPatchset) {
      const reviewedCount = item.sub_reviewed_count || 0;
      const subIssuesCount = item.sub_issues_count || 0;
      const seriesReviewed = Boolean(item.has_detail);
      const seriesHasIssue =
        seriesReviewed &&
        ["ISSUES_FOUND", "BUILD_FAILED", "APPLY_FAILED", "FAILED"].includes(item.verdict);
      const progressText =
        reviewedCount > 0
          ? `${reviewedCount}/${subs.length} reviewed`
          : seriesReviewed
            ? "Reviewed (series)"
            : `0/${subs.length} reviewed`;
      const progressClass =
        "expand-progress" +
        (subIssuesCount > 0 || (reviewedCount === 0 && seriesHasIssue)
          ? " has-issues"
          : reviewedCount > 0 || seriesReviewed
            ? " has-progress"
            : "");

      groupChildren.push(
        el(
          "button",
          {
            type: "button",
            class: `series-expand-bar${isExpanded ? " expanded" : ""}`,
            "aria-expanded": isExpanded ? "true" : "false",
            onclick: (ev) => {
              ev.stopPropagation();
              toggleSeriesExpanded(item.id);
            },
          },
          [
            el("span", { class: "expand-bar-left" }, [
              el("span", { class: "expand-chevron-box", "aria-hidden": "true" }, [
                el("span", { class: "expand-chevron" }),
              ]),
              el("span", {
                class: "expand-bar-title",
                text: isExpanded ? `Collapse ${subs.length} patches` : `Expand ${subs.length} patches`,
              }),
              !isExpanded
                ? el("span", {
                    class: "expand-bar-hint",
                    text: canConfigureReviews() ? "· review individually" : "· inspect per patch",
                  })
                : null,
            ]),
            el("span", {
              class: progressClass,
              text: progressText,
            }),
          ]
        )
      );
    }

    if (isExpanded) {
      const subRows = subs.map((sp) => {
        const padW = String(sp.total).length;
        const idxLabel = `${String(sp.index).padStart(padW, "0")}/${sp.total}`;
        const spSelected = state.selectedSubPatchKey === sp.key;
        const spBadges = [
          el("span", { class: `badge badge-sm ${verdictStyle(sp.verdict)}`, text: subPatchBadgeLabel(sp) }),
        ];
        if ((sp.issue_count || 0) > 0) {
          spBadges.push(
            el("span", {
              class: "badge badge-sm badge-red",
              text: `${sp.issue_count} issue${sp.issue_count > 1 ? "s" : ""}`,
            })
          );
        }
        return el(
          "div",
          {
            class: `subpatch-row${spSelected ? " selected" : ""}`,
            onclick: (ev) => {
              ev.stopPropagation();
              selectSubPatch(item, sp);
            },
          },
          [
            el("div", { class: "subpatch-rail", "aria-hidden": "true" }, [
              el("span", { class: "rail-line-top" }),
              el("span", { class: `rail-dot ${commitDotClass(sp.verdict)}` }),
              el("span", { class: "rail-line-bottom" }),
            ]),
            el("div", { class: "subpatch-body" }, [
              el("div", { class: "subpatch-top" }, [
                el("span", { class: "subpatch-idx", text: idxLabel }),
                el("div", { class: "card-badges" }, spBadges),
              ]),
              el("div", { class: "subpatch-title", text: stripPatchBracket(sp.subject) }),
            ]),
          ]
        );
      });
      groupChildren.push(el("div", { class: "subpatch-tree" }, subRows));
    }

    const groupClass =
      "series-group" +
      (isPatchset ? " is-patchset" : "") +
      (isExpanded ? " expanded" : "") +
      (cardSelected ? " selected" : "") +
      (hasSelectedSub ? " has-selected-sub" : "");

    container.appendChild(el("div", { class: groupClass }, groupChildren));
  }
}

function ensureReviewConfigDefaults() {
  const cap = state.capabilities || {};
  const models = (cap.models && cap.models.length ? cap.models : null) || state.index?.models?.catalog || [];
  const validIds = new Set(models.map((m) => m.id));
  const defP = cap.default_primary_model || state.index?.models?.default_primary_id || (models[0]?.id || "");
  const defQ = cap.default_peer_model || state.index?.models?.default_peer_id || (models[1]?.id || defP);
  if (!state.reviewConfig.primaryModel || !validIds.has(state.reviewConfig.primaryModel)) {
    state.reviewConfig.primaryModel = defP;
  }
  if (!state.reviewConfig.peerModel || !validIds.has(state.reviewConfig.peerModel)) {
    state.reviewConfig.peerModel = defQ;
  }
}

function modelDisplayName(modelId) {
  const models =
    (state.capabilities?.models && state.capabilities.models.length ? state.capabilities.models : null) ||
    state.index?.models?.catalog ||
    [];
  const hit = models.find((m) => m.id === modelId);
  return hit ? hit.display_name : modelId || "-";
}

async function refreshDashboardData() {
  const [idxResp, expResp] = await Promise.all([
    fetch("data/index.json", { cache: "no-store" }),
    fetch("data/experimental.json", { cache: "no-store" }),
  ]);
  if (!idxResp.ok) throw new Error(`index.json HTTP ${idxResp.status}`);
  state.index = await idxResp.json();
  state.experimental = expResp.ok ? await expResp.json() : { counts: {}, ahead_of_dev_counts: {}, commits: [] };
  const emptyCaps = { can_trigger: false, models: [], active_series_id: null, queued_series_ids: [] };
  if (state.index?.static_only && !state.index?.service_api) {
    state.capabilities = emptyCaps;
  } else {
    const capResp = await fetch("api/capabilities", { cache: "no-store" }).catch(() => null);
    if (capResp && capResp.ok) {
      try {
        state.capabilities = await capResp.json();
      } catch (_) {
        state.capabilities = emptyCaps;
      }
    } else {
      state.capabilities = emptyCaps;
    }
  }
  if (state.index.service_api) {
    if (!state.service) {
      const { mountService } = await import("./service.js");
      state.service = mountService(state, el, formatLocalDateTime, refreshService);
    }
    state.service.render();
  } else if (typeof configureExternalRequests === "function") {
    configureExternalRequests();
  }
  ensureReviewConfigDefaults();
  document.getElementById("updated-pill").textContent = state.index.service_api
    ? (state.index.last_sync_at_utc ? `Last scan · ${formatLocalDateTime(state.index.last_sync_at_utc)}` : "No scans yet")
    : `Updated: ${formatLocalDateTime(state.index.generated_at_utc)}`;
}

function buildReviewConfigPanel({
  targetKey,
  seriesId,
  jobKey,
  buttonLabel,
  requestSpec,
  onTrigger,
  onConfigChange,
}) {
  const cap = state.capabilities || {};
  if (state.service && requestSpec?.force) return null;
  const localEnabled = canTriggerReviews();
  const externalEnabled = Boolean(canRequestExternally() && requestSpec);
  if (!localEnabled && !externalEnabled) return null;

  ensureReviewConfigDefaults();
  const models = (cap.models && cap.models.length ? cap.models : null) || state.index?.models?.catalog || [];
  const effectiveJobKey = jobKey || seriesId;
  const isTriggering = localEnabled && state.triggeringSha === targetKey;
  const isActive = Boolean(
    localEnabled &&
      effectiveJobKey &&
      (cap.active_job_key === effectiveJobKey || (!jobKey && cap.active_series_id === effectiveJobKey))
  );
  const isQueued = Boolean(
    localEnabled &&
      effectiveJobKey &&
      ((cap.queued_job_keys || []).includes(effectiveJobKey) ||
        (!jobKey && (cap.queued_series_ids || []).includes(effectiveJobKey)))
  );
  const live = state.service?.jobFor(requestSpec);
  const busy = isTriggering || isActive || isQueued || Boolean(live);

  let effectiveLabel = buttonLabel;
  if (isTriggering) effectiveLabel = "Submitting...";
  else if (isActive || live?.state === "RUNNING") effectiveLabel = "Review Running...";
  else if (isQueued || live) effectiveLabel = "Queued for Review";

  const modeToggle = el("div", { class: "mode-toggle", role: "group", "aria-label": "Review mode" }, [
    el("button", {
      type: "button",
      class: `mode-btn${state.reviewConfig.mode === "peer" ? " active" : ""}`,
      text: "Peer Review",
      onclick: () => {
        if (state.reviewConfig.mode === "peer") return;
        state.reviewConfig.mode = "peer";
        onConfigChange();
      },
    }),
    el("button", {
      type: "button",
      class: `mode-btn${state.reviewConfig.mode === "single" ? " active" : ""}`,
      text: "Single-Model",
      onclick: () => {
        if (state.reviewConfig.mode === "single") return;
        state.reviewConfig.mode = "single";
        onConfigChange();
      },
    }),
  ]);

  let externalLink = null;
  const syncExternalLink = () => {
    if (externalLink && requestSpec) {
      externalLink.setAttribute("href", state.externalRequest(requestSpec));
    }
  };

  const makeSelect = (selectedId, disabled, onchange) => {
    const sel = el(
      "select",
      { class: "model-select", onchange },
      models.map((m) => {
        const opt = el("option", { value: m.id, text: m.display_name });
        if (m.id === selectedId) opt.selected = true;
        return opt;
      })
    );
    if (disabled) sel.disabled = true;
    return sel;
  };

  const primarySelect = makeSelect(state.reviewConfig.primaryModel, busy, (ev) => {
    state.reviewConfig.primaryModel = ev.target.value;
    syncExternalLink();
  });

  const peerGroup =
    state.reviewConfig.mode === "peer"
      ? el("div", { class: "field-group" }, [
          el("span", { class: "field-label", text: "Peer Model" }),
          makeSelect(state.reviewConfig.peerModel, busy, (ev) => {
            state.reviewConfig.peerModel = ev.target.value;
            syncExternalLink();
          }),
        ])
      : null;

  let actionControl;
  let helperNode = null;
  if (localEnabled) {
    actionControl = el("button", {
      type: "button",
      class: "btn-primary",
      text: effectiveLabel,
      onclick: () => onTrigger(),
    });
    if (busy) actionControl.disabled = true;
    const fb =
      state.triggerFeedback && state.triggerFeedback.key === targetKey ? state.triggerFeedback : null;
    if (fb) {
      helperNode = el("span", { class: `action-feedback ${fb.type}`, text: fb.text });
    }
  } else {
    externalLink = el("a", {
      class: "btn-primary",
      href: state.externalRequest(requestSpec),
      text: requestSpec.buttonLabel || "Request Review ↗",
    });
    actionControl = externalLink;
    helperNode = el("span", {
      class: "action-feedback",
      text: "Opens a prefilled review request for maintainers.",
    });
  }

  return el("div", { class: "trigger-panel" }, [
    el("div", { class: "trigger-grid" }, [
      el("div", { class: "field-group" }, [
        el("span", { class: "field-label", text: "Review Mode" }),
        modeToggle,
      ]),
      el("div", { class: "field-group" }, [
        el("span", { class: "field-label", text: "Primary Model" }),
        primarySelect,
      ]),
      peerGroup,
    ]),
    el("div", { class: "action-row" }, [actionControl, helperNode]),
  ]);
}

function formatQueuedFeedback(data) {
  const mode = data.review_mode || state.reviewConfig.mode;
  const pName = modelDisplayName(data.primary_model || state.reviewConfig.primaryModel);
  const qName = modelDisplayName(data.peer_model || state.reviewConfig.peerModel);
  const combo = mode === "single" ? `Single ${pName}` : `${pName} ↔ ${qName}`;
  const msgMap = {
    queued: `Queued for review (${combo}); running in background.`,
    already_queued: `Already queued for review (${combo}).`,
    already_running: "Review is currently running.",
    already_reviewed: "This item has already been reviewed.",
  };
  return msgMap[data.status] || `Triggered (${data.status || "ok"})`;
}

async function refreshService(reload = true) {
  const selected = state.selectedSubPatchKey;
  if (reload) await refreshDashboardData();
  renderAll();
  if (state.tab === "unmerged" && selected) {
    const parent = state.index.series.find(item => item.id === state.selectedSeriesId);
    const sub = parent?.sub_patches?.find(item => item.key === selected);
    if (sub) return selectSubPatch(parent, sub);
  }
  autoSelectCurrentTab();
}

async function submitReview(target, force) {
  const review = {
    review_mode: state.reviewConfig.mode,
    primary_model: state.reviewConfig.primaryModel,
    peer_model: state.reviewConfig.mode === "peer" ? state.reviewConfig.peerModel : "",
  };
  if (state.service) return state.service.submit({ ...target, ...review });
  const { target_type, commit_sha, ...series } = target;
  const commit = target_type === "commit";
  const resp = await fetch(commit ? "api/review-commit" : "api/review-series", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...(commit ? { sha: commit_sha } : series), ...review, force }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}

async function triggerCommitReview(commit, force = false) {
  if (state.triggeringSha) return;
  const key = commit.short_sha;
  state.triggeringSha = key;
  state.triggerFeedback = null;
  selectCommit(commit);

  try {
    const data = await submitReview({ target_type: "commit", commit_sha: commit.sha }, force);
    await refreshDashboardData();
    renderAll();

    state.triggerFeedback = { key, type: "ok", text: formatQueuedFeedback(data) };
    const updated =
      (state.experimental?.commits || []).find((c) => c.short_sha === commit.short_sha) || commit;
    state.triggeringSha = null;
    selectCommit(updated);
  } catch (err) {
    state.triggeringSha = null;
    state.triggerFeedback = { key, type: "err", text: `Failed to trigger review: ${err.message}` };
    selectCommit(commit);
  }
}

function buildCommitTriggerPanel(commit, isRereview = false) {
  const jobKey =
    commit.series_id && commit.patch_index
      ? `${commit.series_id}__p${String(commit.patch_index).padStart(2, "0")}`
      : commit.series_id;
  return buildReviewConfigPanel({
    targetKey: commit.short_sha,
    seriesId: commit.series_id,
    jobKey,
    buttonLabel: isRereview
      ? "Re-run with Selected Config"
      : commit.review_status === "PENDING"
        ? "Run Review Now"
        : "Run AI Review",
    requestSpec: {
      targetType: "commit",
      commitSha: commit.sha,
      subject: commit.subject,
      force: isRereview,
      buttonLabel: isRereview ? "Request Re-review ↗" : "Request Review ↗",
    },
    onTrigger: () => triggerCommitReview(commit, isRereview),
    onConfigChange: () => {
      if (isRereview) state.rereviewOpenKey = commit.short_sha;
      selectCommit(commit);
    },
  });
}

async function selectCommit(commit) {
  const reqSeq = ++state.detailRequestSeq;
  state.selectedCommitSha = commit.short_sha;
  renderCommitTree();
  window.location.hash = `commit/${encodeURIComponent(commit.short_sha)}`;

  const panel = document.getElementById("detail-panel");
  panel.classList.remove("empty-state");

  if (commit.has_detail && (commit.detail_file || commit.series_id)) {
    panel.replaceChildren(el("p", { text: "Loading review details..." }));
    try {
      const detailPath = commit.detail_file
        ? `data/series/${encodeURIComponent(commit.detail_file)}`
        : `data/series/${encodeURIComponent(commit.series_id)}.json`;
      const resp = await fetch(detailPath, { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const detail = await resp.json();
      if (reqSeq !== state.detailRequestSeq) return;
      const indexItem = (state.index?.series || []).find((x) => x.id === commit.series_id) || {};
      renderDetail(detail, indexItem, commit);
      return;
    } catch (err) {
      if (reqSeq !== state.detailRequestSeq) return;
      panel.replaceChildren(el("p", { text: `Failed to load review detail: ${err.message}` }));
      return;
    }
  }

  const badges = [
    el("span", { class: `badge ${verdictStyle(commit.review_status)}`, text: commit.review_status }),
  ];
  if (commit.ahead_of_dev) {
    badges.push(el("span", { class: "badge badge-blue", text: "Ahead of dev" }));
  }
  for (const r of commit.refs || []) {
    badges.push(el("span", { class: refPillClass(r), text: r }));
  }

  const nodes = [
    el("div", { class: "detail-header" }, [
      el("div", { class: "card-badges" }, badges),
      el("h2", { text: commit.subject }),
      el("div", { class: "detail-meta" }, [
        el("span", { class: "mono", text: `Commit: ${commit.sha}` }),
        (commit.parents || []).length > 0
          ? el("span", { class: "mono", text: `Parent: ${commit.parents.join(", ")}` })
          : null,
        el("span", { text: `Author: ${commit.author}` }),
        el("span", { text: `Date: ${formatLocalDateTime(commit.date)}` }),
        commit.lore_url ? el("a", { href: commit.lore_url, text: "Open Link / Lore ↗" }) : null,
      ]),
    ]),
  ];

  if (commit.review_status === "PENDING") {
    const pendingNodes = [
      el("h3", { text: "Review Status" }),
      el("p", {
        text:
          commit.summary_zh ||
          "This commit is queued (PENDING) and will update once review completes; CLEAN merged reviews are archived automatically.",
      }),
      buildCommitTriggerPanel(commit, false),
    ];
    nodes.push(el("div", { class: "section-block" }, pendingNodes));
  } else {
    const triggerNodes = [
      el("h3", { text: "Review Status: Unreviewed" }),
      el("p", {
        text: canTriggerReviews()
          ? "This commit has not been reviewed yet. Choose a model configuration below to start a review."
          : canRequestExternally()
            ? "This commit has not been reviewed yet. Maintainers can request a review below."
            : "This commit has not been reviewed yet.",
      }),
      buildCommitTriggerPanel(commit, false),
    ];
    nodes.push(el("div", { class: "section-block" }, triggerNodes));
  }

  if (commit.body) {
    nodes.push(
      el("div", { class: "section-block" }, [
        el("h3", { text: "Commit Message" }),
        el("pre", { class: "codebox", text: commit.body }),
      ])
    );
  }

  panel.replaceChildren(...nodes);
}

async function triggerSeriesReview(item, force = false) {
  if (state.triggeringSha) return;
  const key = item.id;
  state.triggeringSha = key;
  state.triggerFeedback = null;
  selectSeries(item);

  try {
    const data = await submitReview({ target_type: "series", series_id: item.id }, force);
    await refreshDashboardData();
    renderAll();

    state.triggerFeedback = { key, type: "ok", text: formatQueuedFeedback(data) };
    const updated = (state.index?.series || []).find((x) => x.id === item.id) || item;
    state.triggeringSha = null;
    selectSeries(updated);
  } catch (err) {
    state.triggeringSha = null;
    state.triggerFeedback = { key, type: "err", text: `Failed to trigger review: ${err.message}` };
    selectSeries(item);
  }
}

function buildSeriesTriggerRow(item, isRereview = false) {
  if (!isRereview && (item.archived || (item.status !== "PENDING" && item.status !== "FAILED"))) {
    return null;
  }
  const subCount = (item.sub_patches || []).length;
  const wholeLabel =
    subCount > 1
      ? isRereview
        ? `Re-run Whole Patchset (${subCount} patches)`
        : `Review Whole Patchset (${subCount} patches)`
      : isRereview
        ? "Re-run with Selected Config"
        : item.status === "FAILED"
          ? "Retry Review"
          : "Run AI Review";
  const ghLabel =
    subCount > 1
      ? isRereview
        ? `Request Whole Patchset Re-review ↗`
        : `Request Whole Patchset Review ↗`
      : isRereview
        ? "Request Re-review ↗"
        : "Request Review ↗";
  return buildReviewConfigPanel({
    targetKey: item.id,
    seriesId: item.id,
    jobKey: item.id,
    buttonLabel: wholeLabel,
    requestSpec: {
      targetType: "series",
      seriesId: item.id,
      subject: item.subject,
      force: isRereview,
      buttonLabel: ghLabel,
    },
    onTrigger: () => triggerSeriesReview(item, isRereview),
    onConfigChange: () => {
      if (isRereview) state.rereviewOpenKey = item.id;
      selectSeries(item);
    },
  });
}

async function triggerSubPatchReview(parentItem, subPatch, force = false) {
  if (state.triggeringSha) return;
  const key = subPatch.key;
  state.triggeringSha = key;
  state.triggerFeedback = null;
  selectSubPatch(parentItem, subPatch);

  try {
    const data = await submitReview({ target_type: "subpatch", series_id: parentItem.id, patch_index: subPatch.index }, force);
    await refreshDashboardData();
    renderAll();

    state.triggerFeedback = { key, type: "ok", text: formatQueuedFeedback(data) };
    const updatedParent = (state.index?.series || []).find((x) => x.id === parentItem.id) || parentItem;
    const updatedSub =
      (updatedParent.sub_patches || []).find((sp) => sp.index === subPatch.index) || subPatch;
    state.triggeringSha = null;
    selectSubPatch(updatedParent, updatedSub);
  } catch (err) {
    state.triggeringSha = null;
    state.triggerFeedback = { key, type: "err", text: `Failed to trigger review: ${err.message}` };
    selectSubPatch(parentItem, subPatch);
  }
}

function buildSubPatchTriggerPanel(parentItem, subPatch, isRereview = false) {
  const padW = String(subPatch.total).length;
  const idxLabel = `${String(subPatch.index).padStart(padW, "0")}/${subPatch.total}`;
  return buildReviewConfigPanel({
    targetKey: subPatch.key,
    seriesId: parentItem.id,
    jobKey: subPatch.key,
    buttonLabel: isRereview ? `Re-run Patch ${idxLabel}` : `Review Patch ${idxLabel}`,
    requestSpec: {
      targetType: "subpatch",
      seriesId: parentItem.id,
      patchIndex: subPatch.index,
      idxLabel,
      subject: subPatch.subject,
      force: isRereview,
      buttonLabel: isRereview
        ? `Request Patch ${idxLabel} Re-review ↗`
        : `Request Patch ${idxLabel} Review ↗`,
    },
    onTrigger: () => triggerSubPatchReview(parentItem, subPatch, isRereview),
    onConfigChange: () => {
      if (isRereview) state.rereviewOpenKey = subPatch.key;
      selectSubPatch(parentItem, subPatch);
    },
  });
}

async function selectSubPatch(parentItem, subPatch) {
  const reqSeq = ++state.detailRequestSeq;
  state.selectedSeriesId = parentItem.id;
  state.selectedSubPatchKey = subPatch.key;
  state.expandedSeriesIds.add(parentItem.id);
  renderSeriesList();
  window.location.hash = `${encodeURIComponent(parentItem.id)}/p${subPatch.index}`;

  const panel = document.getElementById("detail-panel");
  panel.classList.remove("empty-state");

  if (subPatch.has_detail && subPatch.detail_file) {
    panel.replaceChildren(el("p", { text: "Loading sub-patch review details..." }));
    try {
      const resp = await fetch(`data/series/${encodeURIComponent(subPatch.detail_file)}`, { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const detail = await resp.json();
      if (reqSeq !== state.detailRequestSeq) return;
      renderDetail(detail, parentItem, null, subPatch);
      return;
    } catch (err) {
      if (reqSeq !== state.detailRequestSeq) return;
      panel.replaceChildren(el("p", { text: `Failed to load sub-patch detail: ${err.message}` }));
      return;
    }
  }

  const padW = String(subPatch.total).length;
  const idxLabel = `${String(subPatch.index).padStart(padW, "0")}/${subPatch.total}`;
  const nodes = [
    el("div", { class: "detail-header" }, [
      el("button", {
        type: "button",
        class: "breadcrumb-btn",
        text: `← Back to Patchset (${subPatch.total} patches)`,
        onclick: () => {
          state.selectedSubPatchKey = null;
          selectSeries(parentItem);
        },
      }),
      el("div", { class: "card-badges" }, [
        el("span", { class: "badge badge-blue", text: `Patch ${idxLabel}` }),
        el("span", { class: `badge ${verdictStyle(subPatch.verdict)}`, text: subPatchBadgeLabel(subPatch) }),
      ]),
      el("h2", { text: subPatch.subject }),
      el("div", { class: "detail-meta" }, [
        el("span", { text: `Author: ${subPatch.author || parentItem.author || "-"}` }),
        el("span", { text: `Date: ${formatLocalDateTime(subPatch.date || parentItem.date_utc)}` }),
        subPatch.lore_url ? el("a", { href: subPatch.lore_url, text: "Open on lore.kernel.org ↗" }) : null,
      ]),
    ]),
    el("div", { class: "section-block" }, [
      el("h3", { text: `Single-Patch Review (Patch ${idxLabel})` }),
      el("p", {
        text:
          subPatch.summary_zh ||
          (subPatch.review_scope === "series"
            ? `Covered by the whole-patchset review (${subPatch.verdict}). Return to the patchset view above to inspect the combined report, or trigger a dedicated single-patch review below.`
            : canConfigureReviews()
              ? subPatch.index > 1
                ? `Single-patch review for patch ${subPatch.index}: applies prerequisite patches 1..${subPatch.index - 1} as the base and reviews only this patch's changes.`
                : "Single-patch review for patch 1: based on origin/experimental, reviewing only this patch's changes."
              : "No individual review result is available for this patch yet."),
      }),
      buildSubPatchTriggerPanel(parentItem, subPatch, false),
    ]),
  ];

  if (subPatch.commit_message) {
    nodes.push(
      el("div", { class: "section-block" }, [
        el("h3", { text: "Patch Commit Message & Diffstat" }),
        el("pre", { class: "codebox", text: subPatch.commit_message }),
      ])
    );
  }

  panel.replaceChildren(...nodes);
}

function buildSubPatchOverviewSection(item) {
  const subs = item?.sub_patches || [];
  if (subs.length <= 1) return null;
  const isExpanded = state.expandedSeriesIds.has(item.id);
  const padW = String(subs.length).length;

  const toggleBtn = el("button", {
    type: "button",
    class: "btn-secondary",
    "data-toggle-series": item.id,
    text: isExpanded ? "Collapse Patch Tree" : "Expand Patch Tree",
    onclick: () => toggleSeriesExpanded(item.id),
  });

  const rows = subs.map((sp) => {
    const idxLabel = `${String(sp.index).padStart(padW, "0")}/${sp.total}`;
    const spBadges = [
      el("span", { class: `badge badge-sm ${verdictStyle(sp.verdict)}`, text: subPatchBadgeLabel(sp) }),
    ];
    if ((sp.issue_count || 0) > 0) {
      spBadges.push(
        el("span", {
          class: "badge badge-sm badge-red",
          text: `${sp.issue_count} issue${sp.issue_count > 1 ? "s" : ""}`,
        })
      );
    }
    return el(
      "button",
      {
        type: "button",
        class: "detail-subpatch-item",
        onclick: () => selectSubPatch(item, sp),
      },
      [
        el("span", { class: "subpatch-idx", text: idxLabel }),
        el("span", { class: "detail-subpatch-subject", text: stripPatchBracket(sp.subject) }),
        el("span", { class: "card-badges" }, spBadges),
        el("span", {
          class: "detail-subpatch-action",
          text: sp.has_detail
            ? "View Result →"
            : sp.review_scope === "series"
              ? canConfigureReviews()
                ? "Deep-dive Patch →"
                : "View Patch →"
              : canConfigureReviews()
                ? "Review Patch →"
                : "View Patch →",
        }),
      ]
    );
  });

  return el("div", { class: "section-block" }, [
    el("div", { class: "detail-subpatch-head" }, [
      el("h3", { text: `Included Patches (${subs.length})` }),
      toggleBtn,
    ]),
    el("div", { class: "detail-subpatch-list" }, rows),
  ]);
}

async function selectSeries(item) {
  const reqSeq = ++state.detailRequestSeq;
  state.selectedSeriesId = item.id;
  state.selectedSubPatchKey = null;
  renderSeriesList();
  window.location.hash = encodeURIComponent(item.id);

  const panel = document.getElementById("detail-panel");
  panel.classList.remove("empty-state");
  panel.replaceChildren(el("p", { text: "Loading review details..." }));

  if (item.has_detail === false || (item.has_detail == null && item.status !== "DONE" && item.status !== "ARCHIVED")) {
    const subs = item.sub_patches || [];
    const headerBadges = [
      el("span", { class: `badge ${verdictStyle(item.verdict)}`, text: item.verdict }),
      ...buildVersionBadges(item),
    ];
    if (subs.length > 1) {
      headerBadges.push(el("span", { class: "badge badge-blue", text: `PATCHSET · ${subs.length}` }));
    }
    if (item.archived) {
      headerBadges.push(el("span", { class: "badge badge-neutral", text: "Archived" }));
    }
    if ((item.merged_commits || []).length > 0) {
      headerBadges.push(el("span", { class: "badge badge-blue", text: "Merged" }));
    }
    const subHint =
      subs.length > 1
        ? el("p", {
            class: "subtitle",
            text: canConfigureReviews()
              ? `This patchset contains ${subs.length} patches: review the whole series above, or select an individual patch below (or from the expanded tree on the left).`
              : `This patchset contains ${subs.length} patches. Select any patch below or expand the tree on the left to inspect its details and review status.`,
          })
        : !canConfigureReviews() && isBoilerplateStatusSummary(item.summary_zh)
          ? el("p", { class: "subtitle", text: "Pending review — no review results available yet." })
          : null;
    const detailNodes = [
      el("div", { class: "detail-header" }, [
        el("div", { class: "card-badges" }, headerBadges),
        el("h2", { text: item.subject }),
        el("div", { class: "detail-meta" }, [
          el("span", { text: `Author: ${item.author || "-"}` }),
          el("span", { text: `Date: ${formatLocalDateTime(item.date_utc)}` }),
          el("span", { text: `Patches: ${item.patch_count || 1}` }),
          (item.merged_commits || []).length > 0
            ? el("span", { class: "mono", text: `Merged: ${item.merged_commits.join(", ")}` })
            : null,
          item.lore_url ? el("a", { href: item.lore_url, text: "Open on lore.kernel.org ↗" }) : null,
        ]),
        buildRelatedVersionsBar(item),
        !isBoilerplateStatusSummary(item.summary_zh) ? el("p", { text: item.summary_zh }) : null,
        buildSeriesTriggerRow(item),
        subHint,
      ]),
    ];
    if (item.cover_letter) {
      detailNodes.push(
        el("div", { class: "section-block" }, [
          el("h3", { text: "Cover Letter & Diffstat" }),
          el("pre", { class: "codebox", text: item.cover_letter }),
        ])
      );
    } else if (item.commit_message) {
      detailNodes.push(
        el("div", { class: "section-block" }, [
          el("h3", { text: "Patch Commit Message & Diffstat" }),
          el("pre", { class: "codebox", text: item.commit_message }),
        ])
      );
    } else if (subs.length > 1 && subs[0]?.commit_message) {
      detailNodes.push(
        el("div", { class: "section-block" }, [
          el("h3", { text: `Patch 1/${subs.length} Commit Message & Diffstat` }),
          el("pre", { class: "codebox", text: subs[0].commit_message }),
        ])
      );
    }
    const subOverview = buildSubPatchOverviewSection(item);
    if (subOverview) detailNodes.push(subOverview);
    panel.replaceChildren(...detailNodes);
    return;
  }

  try {
    const resp = await fetch(`data/series/${encodeURIComponent(item.id)}.json`, { cache: "no-store" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const detail = await resp.json();
    if (reqSeq !== state.detailRequestSeq) return;
    renderDetail(detail, item, null, null);
  } catch (err) {
    if (reqSeq !== state.detailRequestSeq) return;
    panel.replaceChildren(el("p", { text: `Failed to load series detail: ${err.message}` }));
  }
}

function formatByteSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function copyTextToClipboard(text, btn) {
  const done = () => {
    const prev = btn.textContent;
    btn.textContent = "Copied";
    setTimeout(() => {
      btn.textContent = prev;
    }, 1500);
  };
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    navigator.clipboard.writeText(text).then(done).catch(() => {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        done();
      } catch (_err) {
        // ignore clipboard failure
      }
      document.body.removeChild(ta);
    });
  } else {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      done();
    } catch (_err) {
      // ignore clipboard failure
    }
    document.body.removeChild(ta);
  }
}

function downloadTextFile(filename, text) {
  const safeName = String(filename || "poc.txt").replace(/[^\w.\-]+/g, "_") || "poc.txt";
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderPocFileBlock(file) {
  const name = String(file.name || file.path || "poc.txt");
  const content = String(file.content || "");
  const lines = content ? content.split("\n").length : 0;
  const bytes = new Blob([content]).size;

  const copyBtn = el("button", {
    type: "button",
    class: "poc-action-btn",
    text: "Copy",
    onclick: (e) => {
      e.preventDefault();
      e.stopPropagation();
      copyTextToClipboard(content, copyBtn);
    },
  });
  const dlBtn = el("button", {
    type: "button",
    class: "poc-action-btn",
    text: "Download",
    onclick: (e) => {
      e.preventDefault();
      e.stopPropagation();
      downloadTextFile(name, content);
    },
  });

  return el("details", { class: "poc-file" }, [
    el("summary", { class: "poc-file-summary" }, [
      el("span", { class: "poc-file-label mono", text: `PoC source: ${name}` }),
      el("span", { class: "poc-file-meta", text: `(${lines} lines, ${formatByteSize(bytes)})` }),
      el("span", { class: "poc-file-actions" }, [copyBtn, dlBtn]),
    ]),
    el("pre", { class: "codebox poc-codebox", text: content }),
  ]);
}

function renderFindingCard(f) {
  const children = [
    el("div", { class: "finding-head" }, [
      el("span", { class: `badge ${severityStyle(f.severity)}`, text: `${f.id} · ${f.severity}` }),
      el("span", {
        class: `badge ${f.evidence_tier === "VERIFIED_POC" ? "badge-purple" : "badge-neutral"}`,
        text: f.evidence_tier || "STATIC",
      }),
      f.regression_status && f.regression_status !== "NOT_APPLICABLE"
        ? el("span", { class: "badge badge-orange", text: f.regression_status })
        : null,
      el("span", { class: "mono", text: f.location || "" }),
    ]),
    el("div", { class: "finding-title", text: f.title || "" }),
  ];

  if (f.claim) children.push(el("p", { text: f.claim }));
  if (f.evidence) {
    children.push(el("div", {}, [el("strong", { text: "Evidence: " }), el("span", { text: f.evidence })]));
  }
  if (f.consequence) {
    children.push(el("div", {}, [el("strong", { text: "Impact: " }), el("span", { text: f.consequence })]));
  }

  const repro = f.repro || {};
  const reproFiles = Array.isArray(repro.files)
    ? repro.files.filter((rf) => rf && typeof rf === "object" && rf.content)
    : [];
  if (repro.command || repro.base_result || repro.patched_result || reproFiles.length) {
    const reproNodes = [];
    if (repro.command) {
      reproNodes.push(el("div", { class: "mono", text: "Reproducer command:" }));
      reproNodes.push(el("pre", { class: "codebox", text: repro.command }));
    }
    if (reproFiles.length) {
      reproNodes.push(el("div", { class: "poc-files-list" }, reproFiles.map(renderPocFileBlock)));
    }
    if (repro.base_result) {
      reproNodes.push(el("div", { class: "mono", text: "Base result:" }));
      reproNodes.push(el("pre", { class: "codebox", text: repro.base_result }));
    }
    if (repro.patched_result) {
      reproNodes.push(el("div", { class: "mono", text: "Patched result:" }));
      reproNodes.push(el("pre", { class: "codebox", text: repro.patched_result }));
    }
    children.push(
      el("details", { open: "open" }, [
        el("summary", { text: "Reproducer & A/B Verification Output" }),
        ...reproNodes,
      ])
    );
  }

  children.push(
    el("div", { class: "card-meta finding-attribution" }, [
      el("span", { text: `Proposed by: ${f.proposed_by || "-"}` }),
      el("span", { text: `Audited by: ${f.audited_by || "-"}` }),
    ])
  );

  return el("div", { class: "finding-card" }, children);
}

function renderDetail(detail, indexItem, commitContext, subPatchContext = null) {
  const panel = document.getElementById("detail-panel");
  const s = detail.series || {};
  const ab = detail.apply_and_build || {};
  const findings = detail.findings || {};
  const accepted = findings.accepted || [];
  const disputed = findings.disputed || [];
  const meta = detail.peer_review_meta || {};

  const nodes = [];

  // Header
  const mergedCommits = detail.merged_commits || indexItem.merged_commits || (commitContext ? [commitContext.short_sha] : []);
  const isArchived = Boolean(detail.archived ?? indexItem.archived);
  const archiveReason = detail.archive_reason || indexItem.archive_reason || "";
  const archivedAt = detail.archived_at || indexItem.archived_at || "";
  const headerBadges = [
    el("span", { class: `badge ${verdictStyle(detail.verdict)}`, text: detail.verdict }),
    ...(!subPatchContext ? buildVersionBadges(indexItem) : []),
  ];
  if (subPatchContext) {
    const padW = String(subPatchContext.total).length;
    headerBadges.unshift(
      el("span", {
        class: "badge badge-blue",
        text: `Patch ${String(subPatchContext.index).padStart(padW, "0")}/${subPatchContext.total}`,
      })
    );
  }
  if (isArchived) {
    headerBadges.push(el("span", { class: "badge badge-neutral", text: "Archived" }));
  }
  if (mergedCommits.length > 0) {
    headerBadges.push(el("span", { class: "badge badge-blue", text: "Merged in experimental" }));
  }
  if (commitContext) {
    for (const r of commitContext.refs || []) {
      headerBadges.push(el("span", { class: refPillClass(r), text: r }));
    }
  }

  nodes.push(
    el("div", { class: "detail-header" }, [
      subPatchContext
        ? el("button", {
            type: "button",
            class: "breadcrumb-btn",
            text: `← Back to Patchset (${subPatchContext.total} patches)`,
            onclick: () => {
              state.selectedSubPatchKey = null;
              selectSeries(indexItem);
            },
          })
        : null,
      el("div", { class: "card-badges" }, headerBadges),
      el("h2", { text: s.subject || indexItem.subject || commitContext?.subject || "" }),
      el("div", { class: "detail-meta" }, [
        el("span", { text: `Author: ${s.author || commitContext?.author || "-"}` }),
        el("span", { text: `Date: ${formatLocalDateTime(s.date_utc || commitContext?.date)}` }),
        el("span", { text: `Patches: ${s.patch_count || 1}` }),
        el("span", { text: `Base: ${ab.base_branch || "-"} @ ${ab.base_commit || "-"}` }),
        mergedCommits.length > 0
          ? el("span", { class: "mono", text: `Merged: ${mergedCommits.join(", ")}` })
          : null,
        isArchived
          ? el("span", { text: `Archived: ${archiveReason || "archived"}${archivedAt ? ` (${formatLocalDateTime(archivedAt)})` : ""}` })
          : null,
        s.lore_url ? el("a", { href: s.lore_url, text: "Open on lore.kernel.org ↗" }) : null,
      ]),
      !subPatchContext ? buildRelatedVersionsBar(indexItem) : null,
      detail.summary_zh ? el("p", { text: detail.summary_zh }) : null,
      (() => {
        const msgText =
          subPatchContext?.commit_message ||
          commitContext?.body ||
          indexItem?.cover_letter ||
          indexItem?.commit_message ||
          "";
        if (!msgText) return null;
        const msgTitle = subPatchContext
          ? "Patch Commit Message & Diffstat"
          : commitContext
            ? "Commit Message"
            : indexItem?.cover_letter
              ? "Cover Letter & Diffstat"
              : "Patch Commit Message & Diffstat";
        return el("details", {}, [
          el("summary", { text: msgTitle }),
          el("pre", { class: "codebox", text: msgText }),
        ]);
      })(),
    ])
  );

  // Build & Apply matrix
  const buildNodes = [
    el("div", { class: "build-card" }, [
      el("div", { class: "mono", text: "git am" }),
      el("div", { class: "build-status-row" }, [
        el("span", {
          class: `badge ${ab.git_am_status === "clean" ? "badge-green" : ab.git_am_status === "failed" ? "badge-red" : "badge-orange"}`,
          text: ab.git_am_status || "unknown",
        }),
      ]),
      ab.git_am_error ? el("pre", { class: "codebox", text: ab.git_am_error }) : null,
    ]),
  ];
  for (const b of ab.builds || []) {
    buildNodes.push(
      el("div", { class: "build-card" }, [
        el("div", { class: "mono", text: b.name }),
        el("div", { class: "build-status-row" }, [
          el("span", {
            class: `badge ${b.status === "pass" ? "badge-green" : b.status === "fail" ? "badge-red" : "badge-neutral"}`,
            text: `${b.status} (${b.warnings || 0} warn)`,
          }),
        ]),
        b.log_excerpt
          ? el("details", b.status === "fail" || (b.warnings || 0) > 0 ? { open: "open" } : {}, [
              el("summary", { text: "Build log excerpt" }),
              el("pre", { class: "codebox", text: b.log_excerpt }),
            ])
          : null,
      ])
    );
  }
  nodes.push(
    el("div", { class: "section-block" }, [
      el("h3", { text: "Apply & Build Matrix" }),
      el("div", { class: "build-grid" }, buildNodes),
    ])
  );

  // Findings (mutually agreed + split-opinion items shown together)
  const totalFindings = accepted.length + disputed.length;
  const findingsSection = [el("h3", { text: `Review Findings (${totalFindings})` })];
  if (totalFindings === 0) {
    findingsSection.push(
      el("p", { class: "subtitle", text: "No issues found. Draft findings rejected during peer audit were filtered out." })
    );
  } else {
    for (const f of accepted) {
      findingsSection.push(renderFindingCard(f));
    }
    for (const d of disputed) {
      findingsSection.push(
        el("div", { class: "finding-card" }, [
          el("div", { class: "finding-head" }, [
            el("span", { class: `badge ${severityStyle(d.severity)}`, text: `${d.id} · ${d.severity}` }),
            el("span", { class: "badge badge-orange", text: "Both Opinions" }),
            el("span", { class: "mono", text: d.location || "" }),
          ]),
          el("div", { class: "finding-title", text: d.title || "" }),
          el("p", { text: `${meta.primary_model || "Primary"}: ${d.primary_position || ""}` }),
          el("p", { text: `${meta.peer_model || "Peer"}: ${d.peer_position || ""}` }),
        ])
      );
    }
  }
  nodes.push(el("div", { class: "section-block" }, findingsSection));

  // Peer review & resource usage metadata
  const isSingleMode = meta.review_mode === "single";
  const usageLines = [];
  for (const [role, u] of Object.entries(detail.usage || {})) {
    if (isSingleMode && role === "peer" && !(u.requests || 0)) continue;
    usageLines.push(
      `${role} (${u.display_name || "model"}): ${u.requests || 0} req, ` +
      `${u.input_tokens || 0} in / ${u.output_tokens || 0} out tokens`
    );
  }
  const rereviewPanel = subPatchContext
    ? buildSubPatchTriggerPanel(indexItem, subPatchContext, true)
    : commitContext
      ? buildCommitTriggerPanel(commitContext, true)
      : indexItem && indexItem.id
        ? buildSeriesTriggerRow(indexItem, true)
        : null;
  const rereviewKey = subPatchContext
    ? subPatchContext.key
    : commitContext
      ? commitContext.short_sha
      : indexItem?.id;
  const keepRereviewOpen = Boolean(
    state.rereviewOpenKey === rereviewKey ||
      state.triggeringSha === rereviewKey ||
      (state.triggerFeedback && state.triggerFeedback.key === rereviewKey)
  );

  nodes.push(
    el("div", { class: "section-block" }, [
      el("h3", { text: isSingleMode ? "Review Audit Trail" : "Peer Review Audit Trail" }),
      el("div", { class: "detail-meta" }, [
        el("span", {
          text: isSingleMode
            ? `Mode: Single (${meta.primary_model || "-"})`
            : `Models: ${meta.primary_model || "-"} ↔ ${meta.peer_model || "-"}`,
        }),
        !isSingleMode ? el("span", { text: `Rounds: ${meta.rounds || 1}` }) : null,
        !isSingleMode ? el("span", { text: `Rejected drafts: ${findings.rejected_count || 0}` }) : null,
        el("span", { text: `Duration: ${meta.duration_sec || 0}s` }),
        meta.fallback_used ? el("span", { class: "badge badge-orange", text: "Fallback used" }) : null,
      ]),
      usageLines.length ? el("pre", { class: "codebox", text: usageLines.join("\n") }) : null,
      meta.round_log
        ? el("details", {}, [
            el("summary", { text: "Peer review round log" }),
            el("pre", { class: "codebox", text: meta.round_log }),
          ])
        : null,
      rereviewPanel
        ? el(
            "details",
            keepRereviewOpen ? { class: "rereview-box", open: "open" } : { class: "rereview-box" },
            [
              el("summary", {
                text: canTriggerReviews()
                  ? "Re-run Review with Different Models"
                  : "Request Re-review on GitHub",
              }),
              rereviewPanel,
            ]
          )
        : null,
    ])
  );

  if (!subPatchContext && !commitContext && (indexItem?.sub_patches || []).length > 1) {
    nodes.push(buildSubPatchOverviewSection(indexItem));
  }

  panel.replaceChildren(...nodes);
}

function renderAll() {
  renderTabBar();
  renderSummary();
  renderFilterChips();
  renderList();
}

function autoSelectCurrentTab() {
  const panel = document.getElementById("detail-panel");
  if (state.tab === "experimental") {
    const commits = (state.experimental?.commits || []).filter(matchesExpFilter);
    const existing = commits.find((c) => c.short_sha === state.selectedCommitSha);
    const target = existing || commits[0];
    if (target) {
      selectCommit(target);
    } else {
      panel.classList.add("empty-state");
      panel.replaceChildren(el("p", { text: "Select a commit from the experimental tree to inspect its review status." }));
    }
  } else {
    const items = (state.index?.series || []).filter(matchesUnmergedFilter);
    const existing = items.find((x) => x.id === state.selectedSeriesId);
    const target = existing || items[0];
    if (target) {
      selectSeries(target);
    } else {
      panel.classList.add("empty-state");
      panel.replaceChildren(el("p", { text: "No unmerged patch series selected." }));
    }
  }
}

async function init() {
  const searchInput = document.getElementById("search-input");
  searchInput.placeholder = "Filter by commit SHA, subject, author...";
  searchInput.addEventListener("input", (ev) => {
    state.search = ev.target.value.trim();
    renderList();
  });

  try {
    await refreshDashboardData();

    const rawHash = decodeURIComponent((window.location.hash || "").replace(/^#/, ""));
    if (rawHash.startsWith("commit/")) {
      const sha = rawHash.slice("commit/".length);
      const matchCommit = (state.experimental.commits || []).find((c) => c.short_sha === sha || c.sha === sha);
      state.tab = "experimental";
      renderAll();
      if (matchCommit) {
        selectCommit(matchCommit);
      } else {
        autoSelectCurrentTab();
      }
      return;
    }

    const series = state.index.series || [];
    const subMatch = rawHash.match(/^(.+)\/p(\d+)$/);
    if (subMatch) {
      const parent = series.find((x) => x.id === subMatch[1]);
      const pidx = parseInt(subMatch[2], 10);
      const sub = parent && (parent.sub_patches || []).find((sp) => sp.index === pidx);
      if (parent && sub) {
        state.tab = "unmerged";
        if (parent.archived) state.unmergedFilter = "ARCHIVED";
        state.expandedSeriesIds.add(parent.id);
        searchInput.placeholder = "Filter by subject, author, branch...";
        renderAll();
        selectSubPatch(parent, sub);
        return;
      }
    }

    const hashSeries = rawHash ? series.find((x) => x.id === rawHash) : null;
    if (hashSeries) {
      if (!hashSeries.archived && (hashSeries.merged_commits || []).length > 0) {
        const matchCommit = (state.experimental.commits || []).find((c) =>
          hashSeries.merged_commits.includes(c.short_sha)
        );
        if (matchCommit) {
          state.tab = "experimental";
          renderAll();
          selectCommit(matchCommit);
          return;
        }
      }
      state.tab = "unmerged";
      if (hashSeries.archived) state.unmergedFilter = "ARCHIVED";
      searchInput.placeholder = "Filter by subject, author, branch...";
      renderAll();
      selectSeries(hashSeries);
      return;
    }

    // Default view: experimental commit tree
    state.tab = "experimental";
    renderAll();
    autoSelectCurrentTab();
  } catch (err) {
    document.getElementById("series-list").replaceChildren(
      el("div", { class: "detail-panel empty-state", text: `Failed to load dashboard data: ${err.message}` })
    );
  }
}

init();

// Legacy static adapter. Omitted from service snapshots.
function configureExternalRequests() {
  const repo = state.index?.github_request_repo || "";
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) state.externalRequest = legacyRequestUrl;
}

function legacyRequestUrl(spec) {
  const repo = state.index?.github_request_repo || "";
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return "";
  const label = state.index?.github_request_label || "review-request";
  const mode = state.reviewConfig.mode === "single" ? "single" : "peer";
  const primaryId = state.reviewConfig.primaryModel || "";
  const peerId = mode === "peer" ? state.reviewConfig.peerModel || "" : "";
  const pName = modelDisplayName(primaryId);
  const qName = peerId ? modelDisplayName(peerId) : "";

  let titlePrefix = "[review-request]";
  let refSummary = "";
  const metaLines = [`target_type: ${spec.targetType}`];
  if (spec.targetType === "commit") {
    const shortSha = String(spec.commitSha || "").slice(0, 12);
    titlePrefix = `[review-request] Commit ${shortSha}:`;
    refSummary = `Commit \`${spec.commitSha}\``;
    metaLines.push(`commit_sha: ${spec.commitSha}`);
  } else if (spec.targetType === "subpatch") {
    titlePrefix = `[review-request] Patch ${spec.idxLabel}:`;
    refSummary = `Series \`${spec.seriesId}\` (Patch \`${spec.idxLabel}\`)`;
    metaLines.push(`series_id: ${spec.seriesId}`);
    metaLines.push(`patch_index: ${spec.patchIndex}`);
  } else {
    refSummary = `Series \`${spec.seriesId}\``;
    metaLines.push(`series_id: ${spec.seriesId}`);
  }
  metaLines.push(`review_mode: ${mode}`);
  metaLines.push(`primary_model: ${primaryId}`);
  if (mode === "peer" && peerId) {
    metaLines.push(`peer_model: ${peerId}`);
  }
  metaLines.push(`force: ${spec.force ? "true" : "false"}`);

  const cleanSubj = String(spec.subject || "").replace(/\s+/g, " ").trim();
  const title = `${titlePrefix} ${cleanSubj}`.slice(0, 120);
  const modeSummary = mode === "single" ? `single (${pName})` : `peer (${pName} <-> ${qName})`;
  const body = [
    "Automated review request submitted from the erofs-utils review dashboard.",
    "",
    `- **Target**: ${refSummary}`,
    `- **Subject**: ${cleanSubj || "-"}`,
    `- **Review mode**: \`${modeSummary}\``,
    `- **Force re-review**: \`${spec.force ? "true" : "false"}\``,
    "",
    "<!-- erofs-review-request",
    ...metaLines,
    "-->",
    "",
    "_Maintainers only: requests from allowlisted maintainers are picked up automatically by the reviewer._",
  ].join("\n");

  const params = new URLSearchParams();
  if (label) params.set("labels", label);
  params.set("title", title);
  params.set("body", body);
  return `https://github.com/${repo}/issues/new?${params.toString()}`;
}
