# Privacy policy for the reportthebug extension

Last updated: December 25, 2026

reportthebug is a Chrome extension that turns a bug on a web page into one report file. The report is made and kept on your computer. The maintainer has no server, gets no copy of your reports and collects no usage data.

## What the extension records

It records a page only when you allow it, in one of two ways:

- **You turn on site access** for one site or for all sites. The extension then records pages on those sites while they are open, so a report can cover the last few minutes.
- **You press Report** on a page without site access. The report then covers only that moment.

A recording can contain:

- the page address, title and content, so the page can be replayed
- your clicks, scrolling, typing and moves between pages
- console messages and errors
- network requests: address, headers, status, timing, and text bodies up to a size limit
- a screenshot of the visible part of the tab, taken when you press Report
- a video of the tab without sound, only if you press **Record tab video**
- device details: browser, system, screen and window size, language and time zone

## What is hidden

These are masked before a report is made:

- password fields and card fields
- other typed values, unless you turn this off in settings or for a site
- Authorization, Cookie and similar headers
- values that look like tokens, keys or passwords in addresses, request bodies and console messages

Automatic masking can miss things. Other text on the page, screenshots and videos can still show private information. Before you save or send a report, the review page lists things that may be private, and you can blur parts of the screenshot. The **Mask all page text** setting hides page text in the replay.

## Where it is kept, and for how long

Everything is kept in the extension's own storage in your browser. It is not synced to your Google account.

| What | How long |
|---|---|
| The recent recording of a tab | About the last 3 minutes (you can choose 1 to 10). Older parts are removed as new ones are recorded. The rest is removed when you close the tab. |
| Unsent reports and their videos | One day. They are removed soon after that while you use Chrome, or the next time you start it. |
| A video you stopped without making a report | Until you close the tab or start another video, and never longer than an unsent report. |
| Settings, including a GitHub token or Linear key you add | Until you delete them or remove the extension. |

Files you save go to your downloads folder and stay there until you delete them. Removing the extension deletes everything it stored in the browser.

## When data leaves your computer

Only when you set up a service and use it:

- **GitHub**, or the GitHub Enterprise address you enter. The extension uses your token to check the repository, and sends the issue when you press the button. If you choose the secret gist option, the whole report is uploaded to a gist. Anyone with the gist link can open it.
- **Linear.** The extension uses your key to check the connection and list your teams, and sends the issue and the report file when you press the button.

Your token or key is sent only to the service it belongs to. What you send is then covered by that service's own privacy policy. **Offline mode** in settings turns all of this off.

The extension has no analytics, ads or tracking. Your data is never sold, never used for advertising or credit decisions, and never used for anything other than making and sending your bug reports. The use of information received from Chrome APIs follows the Chrome Web Store User Data Policy, including the Limited Use requirements.

## Your choices

- Turn site access off at any time in Chrome's extension settings.
- Remove your GitHub token or Linear key in the extension's settings.
- Remove the extension to delete everything it stored.

## Changes and contact

Changes to this policy are published on this page, and its history is public in this repository. Questions: [dev@arifcodes.com](mailto:dev@arifcodes.com).
