# Redirect Manager

A Manifest V3 extension for Chromium-based browsers to create and manage custom URL redirect rules.

## Features

- Customisable URL redirect rules
- Match hostnames, wildcard subdomains, or exact URLs
- Enable, disable, duplicate, delete, and reorder rules
- Import and export rule configurations
- Test URLs against configured rules
- Optionally log redirect activity

## Rule Behavior

- Rules are evaluated from top to bottom. The first enabled match is applied.
- Drag rule cards to change their evaluation priority.
- Add both `example.com` and `*.example.com` when the root domain and all subdomains must match.
- `*.example.com` matches subdomains such as `test.example.com`, but not the root domain `example.com`.
- Exact URL rules can optionally ignore query strings and URL fragments.
- If a destination or exact source does not include a protocol, https:// is assumed.
- Rules that would redirect to each other in a loop cannot be saved. As a fallback, redirects stop after 5 in 10 seconds in the same tab.
- With **Top-level navigation only** turned off, a matching frame embedded in any page redirects the whole tab.
- Redirects start when a navigation begins, but the browser may already have contacted the original site. Do not rely on this extension to block a site.
- Rules check the address a navigation starts with. A site reached through a server redirect, such as a short link, is not matched.

## Included Sample Rule

The extension includes a sample rule that redirects:
```
msn.com
*.msn.com
bing.com
*.bing.com
```
to:
```
about:newtab
```
The sample rule can be edited, disabled, or deleted from the extension settings.

## Installation

1. Download the ZIP file from releases.
2. Open `chrome://extensions` in a Chromium-based browser.
3. Enable **Developer mode**.
4. Drag the ZIP file onto the Extensions page.

If the browser does not accept direct installation:

1. Download & extract the ZIP from releases.
2. Open `chrome://extensions` in a Chromium-based browser.
3. Enable **Developer mode**.
4. Select **Load unpacked**.
5. Choose the extracted folder containing manifest.json.

## Package the Extension

Build the ZIP from a commit, so only extension files are included:

```
git archive --format=zip --output=redirect-manager-v1.1.1.zip HEAD
```

To build a CRX, extract that ZIP into an empty folder, then:

1. Open `chrome://extensions` in a Chromium-based browser.
2. Enable **Developer mode**.
3. Select **Pack extension**.
4. Choose the extracted folder as the extension root directory. Do not choose the Git project folder.
5. Leave the private-key field empty the first time. For updates, select your existing `.pem` file.

Chromium creates a `.crx` and, the first time, a `.pem` file next to the chosen folder.
Keep the `.pem` file private, back it up, and store it outside the project folder. Do not commit it to Git.
The same key is required to preserve the extension ID when packaging future updates.

## Tests

With Node.js installed, run:

```
node --test tests/*.test.js
```

## Permissions

- `storage` to save rules and optional redirect logs.
- `webNavigation` to detect matching navigations. The browser describes this as reading your browsing history.

The extension does not request access to page content.

## Data and Privacy

- Rules are evaluated in the browser. The extension sends nothing to its developer or any other server.
- Rules are saved in the browser's sync storage. If you sync extensions, your browser account copies them to your other devices.
- Sync storage limits all rules together to 8 KB, roughly 25 small rules. The extension shows an error if a save does not fit.
- Logging is off by default and set per rule. The last 100 entries stay on the device, without query strings or fragments. Private windows are never logged.
- Only import rule files you trust, because rules decide which sites open.
