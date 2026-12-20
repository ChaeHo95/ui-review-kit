import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function collectJsx(ts, file, text, report) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const at = (node) =>
    file + ':' + (tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1);
  // Bind only this file. Import resolution and project libraries are unnecessary here.
  const options = {
    allowJs: true,
    jsx: ts.JsxEmit.Preserve,
    noLib: true,
    noResolve: true,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) => (name === file ? tree : undefined);
  const checker = ts.createProgram([file], options, host).getTypeChecker();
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
  const uses = new Map();
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(tree);
      let root = node.tagName;
      while (ts.isPropertyAccessExpression(root)) root = root.expression;
      const symbol = checker.getSymbolAtLocation(root);
      const binding = symbol && bindings.get(symbol);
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

export function collectEvidence(root, base, ts) {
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
  const candidates = new Set([...files('ls-files', '-z', '--', '*.css'), ...changed]);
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
    if (file.endsWith('.css')) {
      const css = readFileSync(full, 'utf8').replace(
        /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,
        (m) => m.replace(/[^\n]/g, ' '),
      );
      let line = 1,
        offset = 0;
      for (const match of css.matchAll(
        /(?<![\w-])(--[\w-]+)\s*:|(?<![\w-])[vV][aA][rR]\(\s*(--[\w-]+)/g,
      )) {
        line += css.slice(offset, match.index).split('\n').length - 1;
        offset = match.index;
        const name = match[1] ?? match[2];
        if (!tokens.has(name))
          tokens.set(name, { name, definitions: [], uses: [], touched: false });
        const entry = tokens.get(name);
        entry.touched ||= touched;
        entry[match[1] ? 'definitions' : 'uses'].push(file + ':' + line);
      }
    } else if (/\.[jt]sx?$/.test(file)) {
      if (ts) collectJsx(ts, file, readFileSync(full, 'utf8'), report);
      else report.unverified.push(file + ' needs the project TypeScript parser');
    } else report.unverified.push(file + ' needs manual source inspection');
  }
  for (const { name, definitions, uses, touched } of tokens.values()) {
    if (touched) report.tokens.push({ name, definitions, uses });
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const root = realpathSync(
    execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim(),
  );
  const load = createRequire(path.join(root, 'package.json'));
  let ts;
  try {
    ts = load('typescript');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
  console.log(JSON.stringify(collectEvidence(root, process.argv[2] ?? 'HEAD', ts), null, 2));
}
