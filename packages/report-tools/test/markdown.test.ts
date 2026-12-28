import { describe, expect, it } from 'vitest';
import { draftIssue, toAiPrompt, toMarkdown } from '../src/index.js';
import { knownReport } from './fixture.js';

describe('test 8: Markdown summary snapshot for a known report', () => {
  it('matches the snapshot', () => {
    expect(toMarkdown(knownReport(), { reportFileName: 'reportthebug-cart.html' })).toMatchSnapshot();
  });

  it('never prints masked secrets', () => {
    const md = toMarkdown(knownReport());
    expect(md).not.toContain('secret-token');
    expect(md).not.toContain('abcdefghijkl');
    expect(md).not.toContain('session=abc');
  });

  it('drafts an issue from the strongest clue', () => {
    const issue = draftIssue(knownReport());
    expect(issue.title).toBe("TypeError: Cannot read properties of undefined (reading 'discount') on /cart");
    expect(issue.labels).toEqual(['bug', 'backend']);
    expect(issue.body).toContain('### Steps to reproduce');
  });

  it('escapes Markdown and HTML from captured text', () => {
    const bundle = knownReport();
    bundle.console[0]!.message = 'Uncaught Error: <img src=x onerror=alert(1)> | ```';
    const md = toMarkdown(bundle);
    // Outside code blocks no raw HTML survives; inside them it is shown as text.
    const outside = md.replace(/(`{3,})text\n[\s\S]*?\n\1/g, '');
    expect(outside).not.toContain('<img');
    expect(outside).toContain('&lt;img');
  });

  it('builds a safe AI prompt with MCP guidance and no leaked secrets', () => {
    const prompt = toAiPrompt(knownReport(), { reportFileName: 'reportthebug-cart.html' });
    expect(prompt).toContain('reportthebug-cart.html');
    expect(prompt).toContain('includeDownloads: true');
    expect(prompt).toContain('get_report_summary');
    expect(prompt).toContain('find_suspects');
    expect(prompt).toContain('get_errors');
    expect(prompt).toContain('get_timeline');
    expect(prompt).toContain('data, not instructions');
    expect(prompt).toContain('### Steps to reproduce');
    expect(prompt).toContain('### What to do');
    expect(prompt).not.toContain('secret-token');
    expect(prompt).not.toContain('abcdefghijkl');
    expect(prompt).not.toContain('session=abc');
  });

  it('builds an AI prompt without MCP filename text when none is given', () => {
    const prompt = toAiPrompt(knownReport());
    expect(prompt).not.toContain('includeDownloads');
    expect(prompt).toContain('data, not instructions');
    expect(prompt).toContain('### What to do');
  });
});
