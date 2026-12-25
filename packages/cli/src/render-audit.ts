import path from 'node:path';
import { readFileSync } from 'node:fs';
import { escapeHtml as escape } from './escape-html.js';
import type { AuditReport } from './audit.js';

function rules(items: AuditReport['checks'][number]['accessibility']['violations']) {
  return items
    .map(
      (rule) => `<details><summary>${escape(rule.help)} (${rule.affected})</summary>
 <p>${escape([rule.id, rule.impact ?? 'Unrated', ...rule.criteria].join(' / '))}</p>
 <ul>${rule.targets.map((target) => '<li><code>' + escape(target) + '</code></li>').join('')}</ul>
 <a href="${escape(rule.helpUrl)}" target="_blank" rel="noopener noreferrer">Read the ${escape(rule.id)} guide online</a></details>`,
    )
    .join('');
}

export function counted(count: number, name: string) {
  return `${count} ${name}${count === 1 ? '' : 's'}`;
}

/** The text of the command without --json: one line per viewport and the path of the report. */
export function renderAuditSummary({ checks, reportHtmlPath }: AuditReport) {
  const lines = checks.map(({ viewport, accessibility, design, warning }) =>
    [
      viewport.name,
      [
        counted(accessibility.violations.length, 'violation'),
        counted(accessibility.incomplete.length, 'incomplete rule'),
        counted(design.length, 'design observation'),
      ].join(', '),
      ...(warning ? [warning] : []),
    ].join(' | '),
  );
  return [...lines, reportHtmlPath].join('\n');
}

export function renderAudit(report: AuditReport, stage: string) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page review | UI Review Kit</title><style>
:root{color-scheme:light dark;--ink:#173238;--accent:#00665b;--line:#cadbd8;--card:white;background:#f3f7f6}
@media(prefers-color-scheme:dark){:root{--ink:#eef6f5;--accent:#78e6cb;--card:#182a31;--line:#476067;background:#102027}}
body{font:1rem/1.55 system-ui;color:var(--ink);margin:2rem auto;padding:0 4%;max-width:1140px;overflow-wrap:anywhere}
h1,h2,h3,p{margin:0 0 .7rem}h3,small{color:var(--accent)}small{font-weight:700;letter-spacing:.08em}
section,aside{background:var(--card);border:1px solid var(--line);padding:clamp(1rem,3vw,2rem);border-radius:16px;margin:1.5rem 0}
section{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:2rem}
a{color:var(--accent);text-underline-offset:.2em}
.capture{overflow:auto;max-height:72vh;border:1px solid var(--line);border-radius:8px}
img{display:block;max-width:100%;height:auto}details,label,article{display:block;border-top:1px solid var(--line);padding:.8rem 0}
label,summary{cursor:pointer}input{accent-color:var(--accent)}code{font-size:.9rem}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
@media(max-width:720px){section{display:block}.capture{max-height:60vh;margin-bottom:1rem}}
</style><main><small>UI REVIEW KIT</small><h1>Page review</h1>
<p>Automated checks cover the captured state. They cannot establish accessibility conformance or judge visual quality.</p>
${report.checks
  .map(
    ({ viewport: v, screenshotPath, design, accessibility: a, warning }) => `<section><div>
<h2>${escape(v.name)} / ${v.width} x ${v.height}</h2>
${warning ? '<p><strong>' + escape(warning) + '</strong></p>' : ''}
<div class="capture" role="region" aria-label="${escape(v.name)} screenshot" tabindex="0"><img alt="Page capture for ${escape(v.name)}" src="data:image/png;base64,${readFileSync(path.join(stage, path.basename(screenshotPath))).toString('base64')}"></div>
</div><div><h3>Accessibility</h3><p>${escape(a.engine.name + ' ' + a.engine.version)} / ${a.passed} rules passed / ${a.inapplicable} inapplicable</p>
<h4>Violations (${a.violations.length})</h4>${rules(a.violations)}
<h4>Needs review (${a.incomplete.length})</h4>${rules(a.incomplete)}
<h3>Design observations (${design.length})</h3>
${design.map((d) => `<article><strong>${escape(d.evidence)}</strong><p>${escape(d.review)}</p><code>${escape(d.selector)}</code></article>`).join('')}</div></section>`,
  )
  .join('')}
<aside><h2>Manual review</h2><p>Check each item in the live app. Record your findings separately. This checklist does not save changes.</p>
${report.manualChecks.map((check) => `<label><input type="checkbox"> ${escape(check)}</label>`).join('')}</aside></main></html>`;
}
