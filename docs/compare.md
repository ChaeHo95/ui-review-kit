[ui-review-kit](../README.md) / [Guides](README.md) / Check and compare

# Compare two versions

`base` is the old version of your app and `head` is the new one. A comparison opens the same pages on both and reports what is new in head. Both versions have to run, because the tool keeps no approved screenshots from earlier runs.

| What you have                             | What to use                                                            |
| ----------------------------------------- | ---------------------------------------------------------------------- |
| Changes in a Git checkout                 | [`--base-ref` with `--serve-cmd`](#compare-your-working-tree-with-git) |
| Two servers or deployed previews          | [`--base` with `--head`](#compare-two-running-servers)                 |
| One running app                           | [`inspect`](getting-started.md#check-one-page)                         |
| A page that looks different for each role | [`scenario`](scenarios.md)                                             |

## Compare your working tree with Git

```bash
pnpm exec urk --base-ref main \
  --serve-cmd "pnpm dev --host 127.0.0.1 --port {port} --strictPort" \
  --routes /,/pricing
```

The flags after `pnpm dev` fit Vite. [Get started](getting-started.md#compare-your-changes-with-main) has the command for Next.js. Git must be able to resolve `main` locally. A branch, a tag and a commit all work.

The CLI checks out the reference commit in a temporary worktree. It runs the same command there and in your current directory, so the head server sees uncommitted changes. Each server gets its own `PORT` and `{port}` value. The CLI stops the servers and removes the worktree after comparison.

### Packages of the base version

By default the base worktree uses the packages that are installed in your project. It gets `node_modules` folders of its own with a link to each package, so the base server keeps its cache to itself and your project does not change. A package of your workspace leads to its version at the base ref. If Next.js is installed, the worktree gets a copy, because Turbopack does not follow links out of the checkout. The copy takes a few seconds. On Windows it is not made, so pass `--base-setup-cmd` for Next.js there.

Pass `--base-setup-cmd "pnpm install --frozen-lockfile"` when the base ref needs other dependency versions. If packages of your workspace need a build, add it to the command, for example `&& pnpm --filter @acme/ui build`. Otherwise base uses the current build and the other files that Git ignores in these packages, and every check lists a warning when such a package changed. The package in which you run the comparison always makes its own build, for example with `--serve-cmd "pnpm build && pnpm preview --port {port}"`. The setup command runs in the base package before either server starts. Only run setup and server commands you trust.

### Start of the servers

Stop a development server that already runs in the project. Next.js 16 and Vite 8.4 refuse to start a second one there. With Vite you can add `--bypass-lock` to the server command instead.

The readiness check accepts HTTP 200 through 499. A 404 can therefore count as ready. Set `--ready-path /health` to choose another path. The default `--ready-timeout` is 30000 ms. Setup has a separate limit of four times that timeout or 120 seconds, whichever is longer.

If a server does not start, see [Troubleshooting](troubleshooting.md#a-server-does-not-start).

## Compare two running servers

Both can be local servers or deployed previews.

```bash
pnpm exec urk \
  --base http://127.0.0.1:4173 \
  --head http://127.0.0.1:4174 \
  --routes /,/pricing
```

A check is one page at one screen size. The CLI prints the totals, then one line of counts and a sentence for each check. This excerpt comes from the demo app, where the changed build restyles the home page and breaks the pricing page:

```text
ui-review-kit summary: FAIL
Policy: regressions | Exit code: 1
Checks: 4 | Visual changes: 4 | Console errors: 6 | Layout issues: 3 | Network regressions: 2

Route checks:
  / [desktop] diff=45.72% layout=0 console=0 netReg=0
    1 region changed: 592,479 px at x=204, y=20, 1032x645. Main color change: #ffffff to #0f172a (138,751 px). 592,479 pixels differ (45.72%).
  /pricing [mobile] diff=79.57% layout=2 console=3 netReg=1
    2 regions changed. Largest: 201,969 px at x=0, y=244, 375x568. Head is 89px shorter and 157px wider than base. Main color change: #ffffff to #f1f5f9 (128,352 px). 381,395 pixels differ (79.57%).
```

`diff` is the share of changed pixels. `layout`, `console` and `netReg` count the new layout issues, console errors and failed requests.

## Use a URL with a path

Without `--routes`, a command checks the page that the URL names. `inspect http://127.0.0.1:3000/pricing` checks `/pricing`, and so does a comparison when both URLs name that page. The `routes` of a config file are then not checked, and a note on stderr says so.

With `--routes`, the path of the URL comes before each route. This command compares `/pr-1/pricing` with `/pr-2/pricing` on one host:

```bash
pnpm exec urk \
  --base https://preview.example.com/pr-1/ \
  --head https://preview.example.com/pr-2/ \
  --routes /,/pricing --no-open
```

Two different paths are the folders of two previews, so the `routes` of a config file are opened below them as well. A URL can also name the file of a start page: the routes of `/pr-1/index.html` are in `/pr-1/`.

A route that already starts with the path is opened as it is. If your routes start at the root of the host, leave the path out of the URL.

## Choose the pages

`--routes /,/pricing` names the pages. Without it, a comparison of two URLs checks the page that they name, and a comparison with Git checks `/`.

`--crawl` also follows the links on these pages, up to 10 pages in total or the number in `--max-routes`. It stays on the same site and leaves out links such as `/logout`. [Requests and routes](checks.md#requests-and-routes) describes the rules.

Some pages load content only after a scroll. Add `--scroll-page` for them.

## Choose the screen sizes and the theme

A run uses two sizes by default, `desktop` with 1440x900 and `mobile` with 375x812. `--viewports mobile,1280x800,tablet:768x1024` checks these three. Give each viewport size a unique name. If two sizes share a name, the first size wins and the CLI writes a warning to stderr.

Pages render their light theme. `--color-scheme dark` asks for the dark one. To review both themes, run once for each with a separate `--out` directory.

## Cover content that changes on every load

A clock, an advertisement or an animated image differs in every run. `--mask ".clock,.ad"` covers these elements with a gray box in both screenshots, and the comparison ignores them. Layout checks still see them.

To find such content, compare one version with itself. Every difference in that run comes from the page itself.

## Choose what fails a run

| Option                               | The run exits with 1 for                              |
| ------------------------------------ | ----------------------------------------------------- |
| `--fail-on regressions`, the default | New layout issues, console errors and failed requests |
| `--fail-on visual`                   | The same, and changed pixels                          |
| `--fail-on none`                     | Nothing. Every finished run exits with 0              |

Changed pixels alone pass by default, because only you can tell an intended change from a mistake. Use `visual` for a refactoring that must not change the look of a page. [Count a visual change](checks.md#count-a-visual-change) gives the size from which a change counts.

[Previous: Get started](getting-started.md) | [All guides](README.md) | [Next: Read a report](reports.md)
