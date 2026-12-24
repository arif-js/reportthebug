/** Markdown summary of a report and a ready issue draft (never posted from here). */
import { describeRequest, firstLine, isFailedRequest, shortUrl, type Bundle } from 'reportthebug-capture-core';
import { findSuspects, summarize } from './analyze.js';
import { parseStack } from './stack.js';

export interface MarkdownOptions {
  /** File name of the report HTML, so readers know what to open. */
  reportFileName?: string;
  /** A link where the report file can be downloaded, when there is one. */
  reportUrl?: string;
  /** Most steps listed. Default 15 (the last ones). */
  maxSteps?: number;
}

/** Escapes text for a Markdown table cell or inline text. */
export function mdEscape(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/[<>]/g, (c) => (c === '<' ? '&lt;' : '&gt;')).replace(/\r?\n/g, ' ');
}

function code(text: string): string {
  const safe = text.replace(/`/g, 'ˋ');
  return `\`${safe}\``;
}

function fence(text: string): string {
  const longest = Math.max(2, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length));
  const ticks = '`'.repeat(longest + 1);
  return `${ticks}text\n${text}\n${ticks}`;
}

export function toMarkdown(bundle: Bundle, opts: MarkdownOptions = {}): string {
  const s = summarize(bundle);
  const suspects = findSuspects(bundle).slice(0, 3);
  const lines: string[] = [];
  lines.push(`## ${mdEscape(s.title)}`, '');
  if (s.description) lines.push(mdEscape(s.description), '');
  lines.push('| | |', '| --- | --- |');
  lines.push(`| Page | ${mdEscape(s.page)} |`);
  lines.push(`| Browser | ${mdEscape(s.browser)} |`);
  lines.push(`| OS | ${mdEscape(s.os || 'Unknown')} |`);
  lines.push(`| Viewport | ${s.viewport} (screen ${s.screen}) |`);
  lines.push(`| Recorded | ${s.createdAt} |`);
  lines.push(`| Found | ${s.errorCount} error${s.errorCount === 1 ? '' : 's'}, ${s.failedRequestCount} failed request${s.failedRequestCount === 1 ? '' : 's'} |`);
  lines.push('');

  if (suspects.length) {
    lines.push('### Likely cause', '');
    suspects.forEach((x) => lines.push(`${x.rank}. **${mdEscape(x.title)}**: ${mdEscape(x.reason)}`));
    lines.push('');
  }

  const max = opts.maxSteps ?? 15;
  if (s.steps.length) {
    lines.push('### Steps to reproduce', '');
    const shown = s.steps.slice(-max);
    if (s.steps.length > shown.length) lines.push(`_${s.steps.length - shown.length} earlier steps left out._`, '');
    shown.forEach((step, i) => lines.push(`${i + 1}. ${mdEscape(step)}`));
    lines.push('');
  }

  const errors = bundle.console.filter((c) => c.level === 'error').slice(0, 5);
  if (errors.length) {
    lines.push('### Errors', '');
    for (const e of errors) {
      const frames = parseStack(e.stack).slice(0, 3);
      const where = frames.length ? frames.map((f) => `    at ${f.fn ? `${f.fn} ` : ''}${f.file}:${f.line}:${f.column}`).join('\n') : e.file ? `    at ${e.file}:${e.line ?? 0}:${e.column ?? 0}` : '';
      lines.push(fence(`${firstLine(e.message, 300)}${e.count > 1 ? ` (×${e.count})` : ''}${where ? `\n${where}` : ''}`), '');
    }
  }

  const failed = bundle.network.filter(isFailedRequest).slice(0, 10);
  if (failed.length) {
    lines.push('### Failed requests', '');
    lines.push('| Request | Result | Time |', '| --- | --- | --- |');
    for (const n of failed) {
      lines.push(`| ${code(`${n.method} ${shortUrl(n.url)}`)} | ${mdEscape(n.error ?? String(n.status))} | ${n.durationMs !== undefined ? `${Math.round(n.durationMs)} ms` : ''} |`);
    }
    lines.push('');
  }

  const notes: string[] = [];
  if (s.maskedValues > 0) notes.push(`${s.maskedValues} sensitive values were masked before saving.`);
  for (const n of s.notCaptured) notes.push(n);
  if (notes.length) {
    lines.push('### Notes', '');
    notes.forEach((n) => lines.push(`- ${mdEscape(n)}`));
    lines.push('');
  }

  if (opts.reportUrl) lines.push(`Full report with replay, console and network: [${mdEscape(opts.reportFileName ?? 'report')}](${opts.reportUrl})`);
  else if (opts.reportFileName) lines.push(`Full report with replay, console and network: ${code(opts.reportFileName)} (open it in any browser, it works offline).`);
  lines.push('', '_Made with reportthebug. The report never left the reporter’s computer until they chose to send it._');
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname || '/';
  } catch {
    return shortUrl(url);
  }
}

export interface IssueDraft {
  title: string;
  body: string;
  labels: string[];
}

/** A ready issue: title from the strongest clue, body in Markdown. Nothing is posted. */
export function draftIssue(bundle: Bundle, opts: MarkdownOptions = {}): IssueDraft {
  const s = summarize(bundle);
  const top = findSuspects(bundle)[0];
  const page = pathOf(s.page);
  let title = bundle.meta.title ?? (top ? `${top.title} on ${page}` : `Bug on ${page}`);
  if (title.length > 120) title = `${title.slice(0, 119)}…`;
  const labels = ['bug'];
  if (s.likelyArea === 'backend') labels.push('backend');
  if (s.likelyArea === 'frontend') labels.push('frontend');
  if (s.likelyArea === 'layout') labels.push('layout');
  return { title, body: toMarkdown(bundle, opts), labels };
}

export { describeRequest };
