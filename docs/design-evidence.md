[ui-review-kit](../README.md) / [Guides](README.md) / Automate

# Check design tokens and components

A screenshot cannot prove that a button is the shared button or that its color comes from the theme. For that, a reviewer or an agent needs the source. The source helper lists the design tokens and components on the changed lines, and the browser checks show what the page renders.

The helper comes with the [guide for agents](agents.md#install-the-agent-guide). An agent can work from a prompt like this one:

> Review the pricing page on mobile and desktop. Trace the plan cards' colors and spacing to theme tokens. Check whether the upgrade button uses the shared button component. For each finding, show the rule, file and line, screenshot and report path. List any states you could not check. After a fix, repeat the comparison and flag any visible differences.

## Run the source helper

Give the agent access to the matching source checkout and the running app. The [agent guide](https://github.com/chaeho95/ui-review-kit/blob/v0.12.2/SKILL.md#check-design-tokens-and-shared-components) explains how to trace styles and imports, then verify their effect in the browser. The CLI and MCP tools capture runtime evidence. The agent checks project conventions in the source.

In a trusted Git checkout, the agent can run the source helper to collect CSS custom property definitions and references, plus static JSX imports and uses with file and line numbers. It compares the working tree with HEAD by default. Pass the review base for committed changes. For example, after you install the workspace skill, run this command from your project root.

```bash
node .agents/skills/ui-review-kit/scripts/design-evidence.mjs "$(git merge-base origin/main HEAD)"
```

The helper follows CSS aliases and nested `var()` fallbacks across tracked stylesheets. It lists the tokens that the edited lines define or use. An edited or removed selector or at-rule counts for every declaration in its block, and a new file counts in full. A token that an edit removed from a declaration stays in the report with its remaining locations. For each edited definition, the helper also lists the aliases that depend on it and where those aliases appear. An edited `@import`, `@layer` order or `@namespace` statement counts for every token in that file. The helper works by line: when one line holds several declarations, an edit to any of them counts for all tokens on that line. An edited declaration also counts for each token declaration with the same selector and property in any tracked stylesheet, because the edit can change which value wins. The helper compares selector text and property names only. It does not weigh specificity, shorthand properties or source order, so trace other overrides in the diff yourself. The results include candidates from every theme. Check the active value in the browser before you report a mismatch. Escaped CSS identifiers and generated styles need manual review.

When you rename or remove a CSS token, check its remaining uses and aliases. The helper reads the old definition names from the comparison commit and lists locations in the current checkout. It searches `.css`, `.scss` and `.less` files for CSS custom properties. The helper does not follow Sass or Less variables, mixins or the indented `.sass` syntax. It does not list uses in CSS-in-JS or inline styles, so search the project for the old name as well. An empty `definitions` list can also mean that a dependency or a generated stylesheet supplies the value.

The helper prints JSON to stdout and reads the project's installed TypeScript parser for JSX. It works with TypeScript 5, 6 and 7. With TypeScript 7, the helper starts the native compiler that the package installs for the current platform, which needs Node.js 20.16 or later. If it cannot start, the helper still reports CSS tokens and lists each JS and TS file under `unverified`. It also lists skipped files and dynamic imports there. Use these limits to decide what you can report.

| Evidence                   | What to verify                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| CSS custom property        | Check the active theme, cascade, and computed value on the rendered element.                                                        |
| Static JSX import          | Trace any re-export or wrapper and confirm that the control appears on the tested route.                                            |
| Missing or uncertain match | Inspect dynamic imports, generated styles, and framework templates manually. Mark the result as unverified until you have evidence. |

## Source evidence helper scope and boundaries

The helper is a small static reader that points you to source lines. Its scope is frozen: it gains no new parsers or syntax. Verify everything outside this scope in the browser with the CLI or MCP tools, or search the project yourself.

| Supported                                                                                         | Out of scope                                                                                  |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| CSS custom property (`--*`) definitions and uses in `.css`, `.scss` and `.less` files             | Sass and Less variables, mixins and functions, and the indented `.sass` syntax                |
| Tokens on edited or removed lines, with the same selector and property matched across stylesheets | Specificity, shorthand properties and source order in the cascade                             |
| Static JSX imports and uses, read with the project's TypeScript 5, 6 or 7                         | Vue, Svelte and other template formats                                                        |
| Relative named re-exports and an `export *` statement with one providing module                   | `tsconfig` path aliases, package aliases, bundler plugins and `export * as` namespace exports |
| Top-level `const` aliases and direct namespace exports such as `UI.Button`                        | Mutable aliases, wrappers, dynamic imports and CSS-in-JS or inline styles                     |

## Review procedure

Write a review table from `tokens` and `components` without asking the user to locate the files. Include one row per relevant token or control with its declaration or import, use sites, rendered evidence, verdict and recommended action. Group repeated uses. Keep the raw inventory local.

Check the full JSX name. A reference to `Button.Icon` cannot establish use of `Button` as the rendered control. Treat a JSX ID as uncertain if a later spread or dynamic ID can replace it. A final literal ID can identify a source candidate. Verify that the component forwards it to the expected element. For an edited token definition, follow the reported aliases to their uses in other stylesheets. For `currentColor`, compare the inherited text color with the element's own color. Confirm which branch the browser used before you recommend a change.

1. Read the project's design guidelines and the changed files. Locate the theme definitions, token aliases, shared component exports and relevant examples. Use the project's own conventions to decide which values and controls require reuse.
2. Trace each changed color, spacing value, radius and text style from the rendered element to the winning CSS rule and its token definition. Follow aliases through theme overrides, utility classes and CSS variables. Check fallbacks and inline styles. Record a literal as a violation only if a project rule applies and a matching semantic token exists.
3. Follow imports through re-exports and wrappers to the shared implementation. Compare the local control with the supported variants, accessible name, focus behavior and states. Document a justified exception if the shared component cannot meet the requirement.
4. Run the affected route at desktop and mobile widths. Use the same data and state in both builds. Read capture warnings and open the relevant image with `get_visual_diff`. Use browser inspection for computed values and interactive states when available. Record which themes, states and widths you checked.
5. Report each finding with the rule, source file and line, expected token or component, observed implementation, route, viewport and evidence path. Mark missing source, uncertain build identity and untested states as unverified.

After a fix, check the source again and repeat the same comparison in a fresh directory. Confirm that a reuse-only change preserves appearance and behavior. Give the reviewer both report paths and any unresolved exceptions.

## Check a design policy

Install the CLI and TypeScript 5, 6 or 7 in the target Git project and copy the matching guide. Save this file as `policy.json`.

```json
{
  "url": "http://127.0.0.1:3000/settings",
  "rules": [
    {
      "id": "save",
      "source": "./ui",
      "imported": "Button",
      "property": "color",
      "token": "--accent"
    }
  ]
}
```

```bash
node .agents/skills/ui-review-kit/scripts/design-evidence.mjs HEAD --policy policy.json
```

Each rule joins a literal JSX ID to one visible DOM element. Use a unique ID across the checkout. An ID can use a quoted string, a template literal without substitutions, parentheses or TypeScript assertions such as `as const`, `satisfies` and a trailing `!`. A type annotation cannot turn a dynamic value into a fixed ID. The helper checks the module and exported name, then compares the computed `color` or `background-color` with the custom property on that element. The color check uses the target element's color scheme for `light-dark()`. For `currentColor`, the helper compares text against the inherited color and backgrounds against the element's text color. A matching color alone cannot prove that the CSS used `var()`. Confirm the declaration in source. The helper recognizes named imports, direct namespace exports such as `UI.Button` and top-level `const` aliases such as `const Save = Button` or `const Save = UI.Button`. It follows direct assignments in declaration order. Token names can include non-ASCII letters such as `--강조색`. A nested component such as `Button.Icon`, a dynamic ID, a duplicate match or an unresolved binding requires manual review.

The helper waits up to three seconds for all targets together. A missing, transparent or duplicate target stays `unverified`. A redirect to another origin, path or hash route (`#/` or `#!/`) stops the check. Verify the role in the live app if the sign-in screen uses the same address.

In source reports, `components[].reexports` lists each explicit named re-export with its file, line, module and original name. The helper follows relative imports with one matching JS or TS file or directory index. A `.js` or `.jsx` specifier also matches the TypeScript source with the same stem. A specifier of `.` or `..`, or one that ends with a slash, matches a directory index only. The list also has an `export *` statement when exactly one of the starred modules provides the name. If two or more provide it, the helper stops and names the file under `unverified`. Check package aliases, `tsconfig` path aliases and ambiguous paths manually. A cycle appears under `unverified`.

Policy rules compare the import path as written. If a barrel file re-exports a shared component, use the public import path in the policy and inspect the re-export. A local wrapper requires manual confirmation.

Read `checks[].locations` for source lines and `component` and `color` for separate verdicts. The command exits with 0 for agreement, 1 for a mismatch, or 2 for an incomplete check or execution error. An incomplete check takes precedence.

[Previous: MCP server](mcp.md) | [All guides](README.md) | [Next: Commands and options](cli.md)
