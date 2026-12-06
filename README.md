# erofs-utils Automated Patch Pre-Review Dashboard

Public read-only dashboard for experimental automated AI pre-review of [`erofs-utils`](https://github.com/erofs/erofs-utils) patches from [`linux-erofs`](https://lore.kernel.org/linux-erofs/) and commits on the `experimental` branch.

- **Live Dashboard**: https://erofslabs.github.io/erofs-utils-review/

## Disclaimer

> This dashboard publishes **experimental automated AI pre-review results**.
> Findings are **advisory only**, may contain false positives or miss subtle defects, and always require maintainer verification.
> Results published here do **not** represent official CI gates or merge decisions.

## For Maintainers: Requesting a Review

1. Open the [live dashboard](https://erofslabs.github.io/erofs-utils-review/) and select an `experimental` commit, an unmerged patch series, or an individual patch inside an expanded patchset.
2. Pick the review mode (`Peer Review` or `Single-Model`) and model selection, then click **Request Review on GitHub**.
3. Submit the prefilled issue (labeled `review-request`). Requests submitted by allowlisted maintainers are picked up automatically, reviewed, published back to this dashboard, and closed with a summary link.

## Repository Layout

- `main`: Documentation and issue-based review request tracking.
- `gh-pages`: Generated static dashboard files served via GitHub Pages.
