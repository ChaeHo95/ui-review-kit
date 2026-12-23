import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Bind only this file. Import resolution and project libraries are unnecessary here.
const bindOptions = (ts) => ({
  allowJs: true,
  jsx: ts.JsxEmit.Preserve,
  noLib: true,
  noResolve: true,
  types: [],
});

function bindFile(ts, file, text) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const options = bindOptions(ts);
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) => (name === file ? tree : undefined);
  return { tree, checker: ts.createProgram([file], options, host).getTypeChecker() };
}

// TypeScript 7 serves its compiler API from a native process behind separate entry points.
// This adapter exposes the few calls the helper makes under their TypeScript 5 names.
async function nativeParser(load, root, name) {
  const [{ API, JsxEmit }, ast] = await Promise.all(
    ['/sync', '/ast'].map((entry) => import(pathToFileURL(load.resolve(name + entry)).href)),
  );
  const api = new API({ cwd: root });
  // The client starts its process on the first request. Fail here if the platform binary is absent.
  try {
    api.createSourceFile(path.join(root, 'probe.ts'), '').dispose();
  } catch (error) {
    api.close();
    throw error;
  }
  let snapshot;
  return {
    ...ast,
    forEachChild: (node, visit) => node.forEachChild(visit),
    createSourceFile: (file, text) => api.createSourceFile(path.join(root, file), text).sourceFile,
    bindNative(file) {
      const full = path.join(root, file);
      snapshot?.dispose();
      snapshot = api.createSnapshot({
        createPrograms: [{ rootFiles: [full], compilerOptions: bindOptions({ JsxEmit }) }],
      });
      const [program] = snapshot.operation.createdPrograms;
      return {
        tree: program.getSourceFile(full),
        checker: snapshot.getProject(program.id).checker,
      };
    },
    close: () => api.close(),
  };
}

export async function loadParser(load, root, name = 'typescript') {
  let ts;
  try {
    ts = load(name);
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    return undefined;
  }
  if (canParse(ts)) return ts;
  try {
    return await nativeParser(load, root, name);
  } catch {
    return ts;
  }
}

function collectJsx(ts, file, text, report, ids) {
  const { tree, checker } = ts.bindNative?.(file) ?? bindFile(ts, file, text);
  const at = (node) =>
    file + ':' + (tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1);
  const bindings = new Map();
  for (const stmt of tree.statements) {
    if (!ts.isImportDeclaration(stmt) || !stmt.importClause || stmt.importClause.isTypeOnly)
      continue;
    const source = stmt.moduleSpecifier.text;
    if (!/^[\w@./-]+$/.test(source) || source.startsWith('//')) continue;
    const add = (name, imported) =>
      bindings.set(checker.getSymbolAtLocation(name), { imported, source, at: at(name) });
    const { name, namedBindings } = stmt.importClause;
    if (name) add(name, 'default');
    if (!namedBindings) continue;
    if (ts.isNamespaceImport(namedBindings)) add(namedBindings.name, '*');
    else
      for (const item of namedBindings.elements)
        if (!item.isTypeOnly) add(item.name, item.propertyName?.text ?? item.name.text);
  }
  for (const stmt of tree.statements) {
    if (!ts.isVariableStatement(stmt) || !(stmt.declarationList.flags & ts.NodeFlags.Const))
      continue;
    for (const { name, initializer } of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(name) || !initializer) continue;
      const member = ts.isPropertyAccessExpression(initializer);
      const root = member ? initializer.expression : initializer;
      if (!ts.isIdentifier(root)) continue;
      const original = checker.getSymbolAtLocation(root);
      const binding = original && bindings.get(original);
      const alias = checker.getSymbolAtLocation(name);
      if (!alias || !binding) continue;
      if (!member) bindings.set(alias, binding);
      else if (binding.imported === '*')
        bindings.set(alias, { ...binding, imported: initializer.name.text });
    }
  }
  const uses = new Map();
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(tree);
      let root = node.tagName;
      while (ts.isPropertyAccessExpression(root)) root = root.expression;
      const symbol = checker.getSymbolAtLocation(root);
      const intrinsic = node.tagName === root && /^[a-z]/.test(name);
      const binding = !intrinsic && symbol ? bindings.get(symbol) : undefined;
      if (ids) {
        const directMember =
          ts.isPropertyAccessExpression(node.tagName) &&
          node.tagName.expression === root &&
          binding?.imported === '*';
        const component =
          node.tagName === root
            ? binding
            : directMember
              ? { ...binding, imported: node.tagName.name.text }
              : undefined;
        // The last id or spread determines whether a static id is reliable.
        const attrs = node.attributes.properties;
        for (let i = attrs.length - 1; i >= 0; i--) {
          const attr = attrs[i];
          if (ts.isJsxSpreadAttribute(attr)) break;
          if (attr.name.getText(tree) !== 'id') continue;
          const init = attr.initializer;
          let value = init && ts.isJsxExpression(init) ? init.expression : init;
          while (
            value &&
            (ts.isParenthesizedExpression(value) ||
              ts.isAsExpression(value) ||
              ts.isNonNullExpression(value) ||
              ts.isSatisfiesExpression?.(value))
          ) {
            value = value.expression;
          }
          if (
            value &&
            (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) &&
            ids.has(value.text)
          ) {
            report.elements.push({
              ...component,
              id: value.text,
              at: at(node),
              kind: component ? 'import' : intrinsic ? 'native' : undefined,
            });
          }
          break;
        }
      }
      if (binding) {
        if (!uses.has(name)) uses.set(name, { name, ...binding, uses: [] });
        uses.get(name).uses.push(at(node));
      } else if (/^[A-Z]/.test(name))
        report.unverified.push(at(node) + ' ' + name + ' has no direct static import');
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
      report.unverified.push(at(node) + ' dynamic import');
    ts.forEachChild(node, visit);
  }
  visit(tree);
  report.components.push(...uses.values());
}

function traceReexports(root, ts, report, paths) {
  const cache = new Map();
  // Lists what a module exports: named re-exports, `export *` statements and local declarations.
  function exportsOf(file) {
    if (cache.has(file)) return cache.get(file);
    const found = { names: new Map(), stars: [], local: new Set() };
    cache.set(file, found);
    const full = path.join(root, file);
    const stat = lstatSync(full, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > 1024 * 1024 || realpathSync(full) !== full) {
      report.unverified.push(file + ' skipped: missing, linked or over 1 MiB');
      return found;
    }
    const tree = ts.createSourceFile(
      file,
      readFileSync(full, 'utf8'),
      ts.ScriptTarget?.Latest,
      true,
    );
    const lineOf = (node) =>
      file + ':' + (tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1);
    for (const stmt of tree.statements) {
      if (!ts.isExportDeclaration(stmt)) {
        if (!stmt.modifiers?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword)) continue;
        if (ts.isVariableStatement(stmt)) {
          for (const item of stmt.declarationList.declarations)
            if (ts.isIdentifier(item.name)) found.local.add(item.name.text);
        } else if (stmt.name && ts.isIdentifier(stmt.name)) found.local.add(stmt.name.text);
        continue;
      }
      if (stmt.isTypeOnly) continue;
      const source = stmt.moduleSpecifier?.text;
      const usable = source && /^[\w@./-]+$/.test(source) && !source.startsWith('//');
      if (!stmt.exportClause) {
        if (usable) found.stars.push({ at: lineOf(stmt), source, entries: new Map() });
        continue;
      }
      if (!ts.isNamedExports(stmt.exportClause)) continue;
      for (const item of stmt.exportClause.elements) {
        if (item.isTypeOnly) continue;
        if (!source) found.local.add(item.name.text);
        else if (usable)
          found.names.set(item.name.text, {
            at: lineOf(item),
            source,
            imported: item.propertyName?.text ?? item.name.text,
          });
      }
    }
    return found;
  }
  // The one tracked file that a relative specifier names, if exactly one candidate exists.
  function resolve(file, source) {
    const stem = path.posix.join(path.posix.dirname(file), source);
    const indexes = ['.ts', '.tsx', '.js', '.jsx'].map((ext) =>
      path.posix.join(stem, 'index' + ext),
    );
    // ".", ".." and a trailing slash name a directory, so a sibling file with that stem cannot match.
    const candidates = /(^|\/)\.{0,2}$/.test(source)
      ? indexes
      : [stem, ...['.ts', '.tsx', '.js', '.jsx'].map((ext) => stem + ext), ...indexes];
    // TypeScript projects import a source file by the name of its emitted JavaScript.
    const emitted = /^(.+)\.js(x?)$/.exec(stem);
    if (emitted) candidates.push(emitted[1] + '.tsx', ...(emitted[2] ? [] : [emitted[1] + '.ts']));
    const matches = candidates.filter((f) => paths.has(f));
    return matches.length === 1 ? matches[0] : undefined;
  }
  const relative = (source) => /^\.\.?(\/|$)/.test(source);
  // Whether a module exports a name itself, by a named re-export or through `export *`.
  function provides(file, name, visited = new Set()) {
    if (visited.has(file)) return false;
    visited.add(file);
    const found = exportsOf(file);
    if (found.local.has(name) || found.names.has(name)) return true;
    return found.stars.some((star) => {
      const target = relative(star.source) && resolve(file, star.source);
      return target && provides(target, name, visited);
    });
  }
  for (const component of report.components) {
    let { source, imported } = component;
    let file = component.at.slice(0, component.at.lastIndexOf(':'));
    if (imported === '*') {
      if (component.name.split('.').length !== 2) continue;
      imported = component.name.split('.')[1];
    } else if (component.name.includes('.')) continue;
    const seen = new Set();
    while (relative(source)) {
      file = resolve(file, source);
      if (!file) break;
      const found = exportsOf(file);
      let entry = found.names.get(imported);
      // `export *` does not pass on the default export.
      if (!entry && !found.local.has(imported) && imported !== 'default') {
        const name = imported;
        const stars = found.stars.filter((star) => {
          const target = relative(star.source) && resolve(file, star.source);
          return target && provides(target, name, new Set([file]));
        });
        if (stars.length > 1)
          report.unverified.push(
            file + ' ' + name + ' has ' + stars.length + ' export star candidates',
          );
        else if (stars.length === 1) {
          const [star] = stars;
          if (!star.entries.has(name))
            star.entries.set(name, { at: star.at, source: star.source, imported: name });
          entry = star.entries.get(name);
        }
      }
      if (!entry) break;
      if (seen.has(entry)) {
        report.unverified.push(entry.at + ' re-export cycle');
        break;
      }
      seen.add(entry);
      (component.reexports ??= []).push(entry);
      ({ source, imported } = entry);
    }
  }
}

const canParse = (ts) => typeof ts?.createSourceFile === 'function';
const PARSER_HINT = ' needs the compiler API of TypeScript 5, 6 or 7';

// Lists each token occurrence with its line and the line ranges that decide its meaning: its own
// statement, the prelude of every enclosing block and each `@import`, `@layer` order or `@namespace`
// statement in the file. `owner` is the definition a use belongs to. `rules` lists each
// declaration with one `selector property` key per selector, so an edit can be matched to the
// declarations it competes with in the cascade.
// Sass and Less also have line comments. A `//` after a colon is part of a URL.
function scanCss(text, lineComments) {
  const css = text.replace(
    lineComments
      ? /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?<!:)\/\/[^\n]*/g
      : /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,
    (m) => m.replace(/[^\n]/g, ' '),
  );
  const breaks = [];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) breaks.push(i);
  const lineAt = (index) => {
    let low = 0,
      high = breaks.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (breaks[mid] < index) low = mid + 1;
      else high = mid;
    }
    return low + 1;
  };
  const found = [];
  const rules = [];
  const blocks = [];
  const selectors = [];
  const sheet = [];
  let pending = [],
    start = css.search(/\S|$/),
    owner;
  const flush = (range, end) => {
    const ranges = [range, ...blocks];
    for (const item of pending) found.push({ ...item, ranges: [...ranges] });
    const statement = css.slice(start, end);
    const [, raw] = /^([\w\u0080-\uFFFF-]+)\s*:/.exec(statement) ?? [];
    // Custom property names are case-sensitive. Other property names are not.
    const property = raw?.startsWith('--') ? raw : raw?.toLowerCase();
    if (property && selectors.length)
      rules.push({
        keys: selectors.at(-1).map((selector) => selector + ' ' + property),
        names: pending.map((item) => item.name),
        ranges,
      });
    pending = [];
    owner = undefined;
    return statement;
  };
  for (const match of css.matchAll(
    /(?<=[{};])\s*(--[\w\u0080-\uFFFF-]+)\s*:|(?<![\w\u0080-\uFFFF-])[vV][aA][rR]\(\s*(--[\w\u0080-\uFFFF-]+)|[{};]/g,
  )) {
    const name = match[1] ?? match[2];
    if (name) {
      const index = match.index + (match[1] ? match[0].indexOf(name) : 0);
      if (match[1]) owner = name;
      pending.push({ name, defined: !!match[1], line: lineAt(index), owner });
      continue;
    }
    const range = [lineAt(start), lineAt(match.index)];
    if (match[0] === '{') {
      for (const item of pending) found.push({ ...item, ranges: [range, ...blocks] });
      pending = [];
      owner = undefined;
      blocks.push(range);
      selectors.push(
        css
          .slice(start, match.index)
          .split(/,(?![^(]*\))/)
          .map((selector) => selector.trim().replace(/\s+/g, ' ')),
      );
    } else {
      const statement = flush(range, match.index);
      if (match[0] === '}') {
        blocks.pop();
        selectors.pop();
      } else if (/^@(?:import|layer|namespace|use|forward)\b/i.test(statement)) sheet.push(range);
    }
    start = match.index + 1;
    while (/\s/.test(css[start] ?? '')) start++;
  }
  // A stylesheet can end inside an unfinished statement.
  flush([lineAt(start), breaks.length + 1], css.length);
  for (const item of found) item.ranges.push(...sheet);
  return { found, rules };
}

// Line ranges that `git diff -U0` reports for one side of a file.
function editedLines(diff, side) {
  const ranges = [];
  for (const [, from, count = '1'] of diff.matchAll(
    side === 'old'
      ? /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/gm
      : /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm,
  ))
    if (+count) ranges.push([+from, +from + +count - 1]);
  return ranges;
}

const STYLES = ['*.css', '*.scss', '*.less'];
const isStyle = (file) => /\.(css|scss|less)$/.test(file);

const touches = (ranges, edited) =>
  !edited || ranges.some(([a, b]) => edited.some(([c, d]) => a <= d && c <= b));

export function collectEvidence(root, base, ts, rules) {
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const files = (...args) =>
    git(...args)
      .split('\0')
      .filter(Boolean);
  const revision = git('rev-parse', '--verify', '--end-of-options', base + '^{commit}').trim();
  const changed = new Set([
    ...files('diff', '--name-only', '-z', revision, '--'),
    ...files('ls-files', '--others', '--exclude-standard', '-z'),
  ]);
  const report = { revision, files: [], tokens: [], components: [], unverified: [] };
  const tokens = new Map();
  const aliases = new Map();
  const relevant = new Set();
  const affected = new Set();
  // Edited line ranges of each modified stylesheet. A new file has no entry: all of it is new.
  const edited = new Map();
  // `selector property` keys of edited declarations, and every declaration that holds a token.
  // An edited declaration changes which value wins for the same selector and property elsewhere.
  const overridden = new Set();
  const declared = [];
  // Only current locations belong in the report. Old definitions seed the consumer search.
  const previous = files(
    'diff',
    '--raw',
    '--no-abbrev',
    '--no-renames',
    '--diff-filter=MDT',
    '-z',
    revision,
    '--',
    ...STYLES,
  );
  // One diff covers every modified stylesheet. A path that Git quotes, or a diff too large to
  // buffer, falls back to one diff per file.
  const patches = new Map();
  const patch = (...paths) =>
    git(
      '-c',
      'core.quotePath=false',
      'diff',
      '-U0',
      '--no-color',
      '--no-renames',
      revision,
      '--',
      ...paths,
    );
  try {
    for (const part of patch(...STYLES).split(/^diff --git /m)) {
      const name = /^\+\+\+ b\/(.*?)\t?$/m.exec(part);
      if (name) patches.set(name[1], part);
    }
  } catch (error) {
    if (error.code !== 'ENOBUFS') throw error;
  }
  for (let i = 0; i < previous.length; i += 2) {
    const [mode, , blob, , status] = previous[i].split(' ');
    const file = previous[i + 1];
    if (!mode.startsWith(':100') || /(^|\/)(node_modules|dist|build|vendor)\//.test(file)) continue;
    try {
      const old = execFileSync('git', ['cat-file', 'blob', blob], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
      });
      // A deleted file has no diff to read: every old definition counts as removed.
      let removed;
      if (status !== 'D') {
        const diff = patches.get(file) ?? patch(':(literal)' + file);
        removed = editedLines(diff, 'old');
        edited.set(file, editedLines(diff, 'new'));
      }
      // A removed line can hold a use, a selector or an at-rule. The token then has no edited
      // line in the current file, but where it applies has changed, so its name stays part of
      // the change. The report still lists current locations only.
      const scan = scanCss(old, !file.endsWith('.css'));
      for (const item of scan.found) {
        if (!touches(item.ranges, removed)) continue;
        relevant.add(item.name);
        if (item.defined) affected.add(item.name);
      }
      for (const rule of scan.rules)
        if (touches(rule.ranges, removed)) for (const key of rule.keys) overridden.add(key);
    } catch (error) {
      if (error.code !== 'ENOBUFS') throw error;
      report.unverified.push(file + ' skipped: base file over 1 MiB');
    }
  }
  const candidates = new Set([...files('ls-files', '-z', '--', ...STYLES), ...changed]);
  const ids = rules && new Set(rules.map((rule) => rule.id));
  if (ids) {
    report.elements = [];
    for (const file of files('ls-files', '-z', '--', '*.tsx', '*.jsx')) candidates.add(file);
  }
  for (const file of candidates) {
    if (
      !/\.(css|[jt]sx?|vue|svelte|scss|less)$/.test(file) ||
      /(^|\/)(node_modules|dist|build|vendor)\//.test(file)
    )
      continue;
    const touched = changed.has(file);
    if (touched) report.files.push(file);
    const full = path.join(root, file);
    const stat = lstatSync(full, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > 1024 * 1024 || realpathSync(full) !== full) {
      report.unverified.push(file + ' skipped: missing, linked or over 1 MiB');
      continue;
    }
    if (isStyle(file)) {
      const scan = scanCss(readFileSync(full, 'utf8'), !file.endsWith('.css'));
      for (const rule of scan.rules) {
        if (touched && touches(rule.ranges, edited.get(file)))
          for (const key of rule.keys) overridden.add(key);
        if (rule.names.length) declared.push(rule);
      }
      for (const item of scan.found) {
        const { name } = item;
        if (!tokens.has(name)) tokens.set(name, { name, definitions: [], uses: [] });
        // Only the tokens on edited lines, or in a block whose selector changed, are part of
        // this change. The other tokens in the file stay available as alias targets.
        if (touched && touches(item.ranges, edited.get(file))) {
          relevant.add(name);
          if (item.defined) affected.add(name);
        }
        tokens.get(name)[item.defined ? 'definitions' : 'uses'].push(file + ':' + item.line);
        if (!item.defined && item.owner) {
          if (!aliases.has(item.owner)) aliases.set(item.owner, new Set());
          aliases.get(item.owner).add(name);
        }
      }
    } else if (/\.[jt]sx?$/.test(file)) {
      if (canParse(ts)) collectJsx(ts, file, readFileSync(full, 'utf8'), report, ids);
      else
        report.unverified.push(file + (ts ? PARSER_HINT : ' needs the project TypeScript parser'));
    } else report.unverified.push(file + ' needs manual source inspection');
  }
  if (!ids && report.components.length) {
    const paths = files(
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '-z',
      '--',
      '*.ts',
      '*.tsx',
      '*.js',
      '*.jsx',
    );
    traceReexports(
      root,
      ts,
      report,
      new Set(paths.filter((file) => !/(^|\/)(node_modules|dist|build|vendor)\//.test(file))),
    );
  }
  for (const rule of declared) {
    if (!rule.keys.some((key) => overridden.has(key))) continue;
    for (const name of rule.names) {
      relevant.add(name);
      if (rule.keys[0].endsWith(' ' + name)) affected.add(name);
    }
  }
  // Follow consumers only from definitions in edited files. A shared fallback
  // does not make every other token that uses it part of this change.
  if (affected.size) {
    const consumers = new Map();
    for (const [owner, references] of aliases) {
      for (const name of references) {
        if (!consumers.has(name)) consumers.set(name, []);
        consumers.get(name).push(owner);
      }
    }
    for (const name of affected) {
      relevant.add(name);
      for (const owner of consumers.get(name) ?? []) affected.add(owner);
    }
  }
  // Set iteration visits new references once, even when aliases form a cycle.
  for (const name of relevant) {
    for (const referenced of aliases.get(name) ?? []) relevant.add(referenced);
  }
  for (const entry of tokens.values()) if (relevant.has(entry.name)) report.tokens.push(entry);
  return report;
}

async function evaluatePolicy(page, report, rules) {
  const byId = new Map();
  for (const item of report.elements) {
    if (!byId.has(item.id)) byId.set(item.id, []);
    byId.get(item.id).push(item);
  }
  const ids = [...new Set(rules.map((rule) => rule.id))];
  try {
    await page.waitForFunction(
      (targets) =>
        targets.every((id) => {
          const el = globalThis.document.getElementById(id);
          return (
            el?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
            el.getClientRects().length > 0
          );
        }),
      ids,
      { timeout: 3000, polling: 100 },
    );
  } catch (error) {
    // Keep results for targets that did appear within the shared deadline.
    if (error.name !== 'TimeoutError') throw error;
  }
  const colors = await page.evaluate(
    (inputs) =>
      inputs.map(({ id, property, token }) => {
        const nodes = globalThis.document.querySelectorAll('#' + id);
        const el = nodes[0];
        if (
          nodes.length !== 1 ||
          !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        )
          return 'unverified';
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height) return 'unverified';
        const win = el.ownerDocument.defaultView;
        const computed = win.getComputedStyle(el);
        const actual = computed.getPropertyValue(property);
        const value = computed.getPropertyValue(token).trim();
        if (!value || !win.CSS.supports('color', value)) return 'fail';
        const probe = el.ownerDocument.createElement('span');
        probe.style.setProperty('color-scheme', computed.colorScheme, 'important');
        // On color, currentColor refers to the inherited color. Other properties use the element's color.
        const reference =
          property === 'color'
            ? el.parentElement
              ? win.getComputedStyle(el.parentElement).color
              : 'initial'
            : computed.color;
        probe.style.setProperty('color', reference, 'important');
        probe.style.setProperty('background-color', value, 'important');
        el.appendChild(probe);
        try {
          return win.getComputedStyle(probe).backgroundColor === actual ? 'pass' : 'fail';
        } finally {
          probe.remove();
        }
      }),
    rules.map(({ id, property, token }) => ({ id, property, token })),
  );
  const results = [];
  for (const [index, rule] of rules.entries()) {
    const matches = byId.get(rule.id) ?? [];
    const item = matches.length === 1 ? matches[0] : undefined;
    const component = !item?.kind
      ? 'unverified'
      : item.source === rule.source && item.imported === rule.imported
        ? 'pass'
        : 'fail';
    const color = colors[index];
    const status =
      color === 'unverified' || component === 'unverified'
        ? 'unverified'
        : component === 'pass' && color === 'pass'
          ? 'pass'
          : 'fail';
    results.push({
      id: rule.id,
      locations: matches.map((m) => m.at),
      property: rule.property,
      token: rule.token,
      component,
      color,
      status,
    });
  }
  return results;
}

async function runPolicy(root, base, ts, load, file) {
  const runtime = createRequire(load.resolve('ui-review-kit/package.json'));
  const { z } = runtime('zod');
  const name = z
    .string()
    .regex(/^[\w@./-]+$/)
    .max(200);
  const policy = z
    .strictObject({
      url: z.url({ protocol: /^https?$/ }).refine((value) => {
        const url = new URL(value);
        return !url.username && !url.password;
      }),
      rules: z
        .array(
          z.strictObject({
            id: z.string().regex(/^[a-zA-Z_][\w-]*$/),
            source: name,
            imported: name,
            token: z.string().regex(/^--[\w\u0080-\uFFFF-]+$/),
            property: z.enum(['color', 'background-color']),
          }),
        )
        .min(1)
        .max(100),
    })
    .parse(JSON.parse(readFileSync(file, 'utf8')));
  const report = collectEvidence(root, base, ts, policy.rules);
  if (!canParse(ts)) console.error('The component check' + PARSER_HINT + '.');
  const browser = await runtime('playwright').chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const response = await page.goto(policy.url);
    const expected = new URL(policy.url);
    const hashPath = (url) =>
      /^#!?\//.test(url.hash)
        ? url.hash.slice(1).split(/[?#]/, 1)[0].replace(/\/$/, '')
        : undefined;
    const onTarget = () => {
      const actual = new URL(page.url());
      return (
        actual.origin === expected.origin &&
        actual.pathname === expected.pathname &&
        hashPath(actual) === hashPath(expected)
      );
    };
    if (!response?.ok() || !onTarget()) throw Error('Unexpected destination');
    const checks = await evaluatePolicy(page, report, policy.rules);
    if (!onTarget()) throw Error('Unexpected destination');
    console.log(JSON.stringify({ revision: report.revision, checks }));
    process.exitCode = checks.some((c) => c.status === 'unverified')
      ? 2
      : checks.some((c) => c.status === 'fail')
        ? 1
        : 0;
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const root = realpathSync(
    execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim(),
  );
  const load = createRequire(path.join(root, 'package.json'));
  const ts = await loadParser(load, root);
  const [base = 'HEAD', option, file, ...extra] = process.argv.slice(2);
  try {
    if (option === undefined) console.log(JSON.stringify(collectEvidence(root, base, ts), null, 2));
    else if (option === '--policy' && file && !extra.length) {
      try {
        await runPolicy(root, base, ts, load, file);
      } catch {
        console.error(
          'Design check failed. Check the policy, local CLI installation, Chromium, revision and target page.',
        );
        process.exitCode = 2;
      }
    } else {
      console.error('Usage: design-evidence.mjs REVISION [--policy FILE]');
      process.exitCode = 2;
    }
  } finally {
    ts?.close?.();
  }
}
