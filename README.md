# Offdem – Website Blocker Extension

Offdem is a browser extension that helps you stay focused by blocking distracting websites for a set duration. Once a site is blocked, it stays blocked until the timer runs out, with no way to unblock it early.

## Features

- Block any website for a duration in minutes or hours, including blocks that last several days
- Blocks the domain and all its subdomains (blocking `youtube.com` also blocks `www.youtube.com` and `m.youtube.com`)
- Tabs that are already open on a site are redirected as soon as you block it
- Also catches in-page navigation on single-page apps such as YouTube or X
- Re-blocking a site can only extend the block, never shorten it
- The popup shows when each site unblocks ("today at 14:30", "tomorrow at 09:00", "on Wed 2 Dec at 15:12") and how much time is left
- The block page shows a motivation message and a live countdown, then takes you back to the site automatically once the block ends
- Blocks persist across browser restarts

## Installation (Chrome / Edge)

1. Download or clone this repository.
2. Open `chrome://extensions/` (or `edge://extensions/`).
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the extension folder.
5. The Offdem icon appears in your toolbar.

To have blocks apply in private windows too, open the extension's **Details** and enable **Allow in Incognito**.

## How to use

1. Click the Offdem icon in your toolbar.
2. Enter the domain to block, for example `facebook.com`. You can also paste a full URL: `https://`, `www.` and any path are removed automatically.
3. Set the duration and pick **Minutes** or **Hours**. For several days, enter the number of hours, such as `72` hours for 3 days.
4. Click **Block Website**.

Visiting a blocked site now opens the Offdem block page instead.

## How it works

- **`background.js`** (service worker) stores blocked sites in `chrome.storage.local` and turns each one into a `declarativeNetRequest` rule that redirects the site to the block page. It also watches tab URLs, because network rules miss tabs that are already open, single-page app navigation and pages served from a site's cache. All updates go through a single queue so they never conflict, and an alarm removes each block at its exact expiry time.
- **`popup.html` / `popup.js`** hold the form and the list of active blocks. The popup sends new blocks to the background script, which saves them and installs the rule.
- **`block.html` / `block.js`** are the page shown in place of a blocked site.
- **`time-format.js`** contains the date and countdown formatting shared by the popup and the block page.

## File structure

```
manifest.json     Extension configuration (Manifest V3)
background.js     Service worker: storage, blocking rules, tab enforcement, expiry alarms
popup.html        Popup UI
popup.js          Popup logic
block.html        Page shown instead of a blocked site
block.js          Block page logic (message, countdown, auto-return)
time-format.js    Shared date/time formatting helpers
icons/            Extension icons
```

## Permissions

| Permission | Why |
|---|---|
| `storage` | Save the list of blocked sites locally |
| `declarativeNetRequest` | Redirect blocked sites to the block page |
| `alarms` | Lift blocks when they expire |
| `tabs` | Redirect open tabs that are on a blocked site |
| `<all_urls>` (host) | Required to redirect any website you choose to block |

## Notes

- A block cannot be removed or shortened before it expires.
- All data stays in your browser. Offdem sends nothing over the network.
- Works on Chrome and Edge. Firefox is not supported as-is, because it does not support Manifest V3 `service_worker` backgrounds.
- Disabling or removing the extension lifts all blocks, which no extension can prevent.

## Development

1. Edit the files.
2. Click the reload button (↻) on the Offdem card in `chrome://extensions/`.
3. Test your changes. Background errors appear in the console opened from the **service worker** link on the extension card.

The extension uses plain HTML, CSS and JavaScript, with no build step and no external dependencies.

## License

This project is open source and available for anyone to use and modify.
