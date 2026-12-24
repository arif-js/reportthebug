import { describe, expect, it } from 'vitest';
import { draftIssue, toMarkdown } from '../src/index.js';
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
});
