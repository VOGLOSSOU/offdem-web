# Offdem – Website Blocker Extension

Offdem is a browser extension that helps you stay focused by blocking distracting websites for a set duration. Once a site is blocked, it stays blocked until the timer runs out, with no way to unblock it early.

## Features

- Block any website for a duration in minutes, hours or days
- **Recurring schedules**: block a site on chosen days between two times (e.g. YouTube on weekdays from 09:00 to 17:00), including overnight ranges such as 22:00 → 07:00
- **Adult content lock**: block 128 known adult sites, any site with adult keywords in its address, and force SafeSearch on Google, Bing and DuckDuckGo, for 1 week up to 1 year. Once locked, it can't be undone or shortened
- **Statistics**: focus time today and over the last 7 days (with a chart), distractions blocked, and your most blocked sites
- Blocks the domain and all its subdomains (blocking `youtube.com` also blocks `www.youtube.com` and `m.youtube.com`)
- Tabs that are already open on a site are redirected as soon as you block it
- Also catches in-page navigation on single-page apps such as YouTube or X
- Re-blocking a site can only extend the block, never shorten it, and a schedule cannot be deleted while it is blocking
- The popup shows when each site unblocks ("today at 14:30", "tomorrow at 09:00", "on Wed 2 Dec at 15:12") and how much time is left
- The block page shows a motivation message and a live countdown, then takes you back to the site automatically once the block ends
- Blocks persist across browser restarts

## Design

Offdem uses a **Deep Focus** visual identity: deep night-blue surfaces with a warm amber accent, and a power-symbol logo (switching distractions *off*).

| Role | Dark | Light |
|---|---|---|
| Background | `#100E24` | `#FAF7F0` |
| Surface | `#1C1936` | `#FFFFFF` |
| Accent | `#FFB547` | `#F5A524` |
| Text | `#EDEBFF` | `#1B1835` |

- The popup follows your system's light or dark mode automatically.
- The block page is always dark: a full-screen pause with a countdown ring that empties as the block runs out.
- No external fonts or assets are loaded, so everything works offline.

## Installation (Chrome / Edge)

1. Download or clone this repository.
2. Open `chrome://extensions/` (or `edge://extensions/`).
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the extension folder.
5. The Offdem icon appears in your toolbar.

### Private (Incognito) windows

Chrome never lets an extension turn itself on in private windows, so this takes one manual step:

1. Open the Offdem popup. If private windows aren't covered yet, a banner says so.
2. Click **Enable** (or open `chrome://extensions/`, then Offdem's **Details**).
3. Turn on **Allow in Incognito**.

Blocks, schedules and statistics are shared between regular and private windows.

## How to use

The popup has three tabs.

### Block

1. Enter the domain to block, for example `facebook.com`. You can also paste a full URL: `https://`, `www.` and any path are removed automatically.
2. Set the duration and pick **Minutes**, **Hours** or **Days**.
3. Click **Block Website**.

Visiting a blocked site now opens the Offdem block page instead. The **Currently Blocked** list shows every site blocked right now, whether by a timer or by a schedule (marked *Scheduled*).

### Adult content

The **Adult content** card in the Block tab locks a whole category at once:

- 128 well-known adult sites and their mirrors (subdomains included)
- Any site whose domain name contains an adult keyword (`porn`, `xxx`, `hentai`…). Only the domain is checked, never the page path, and ambiguous words like "sex" alone are left out to avoid blocking normal sites (e.g. essex.ac.uk)
- SafeSearch forced on Google (`safe=active`), Bing (`adlt=strict`) and DuckDuckGo (`kp=1`)

Pick a duration (1 week to 1 year), optionally write a note to yourself, and click the button twice to confirm. The note replaces the usual quote on the block page, which also shows your progress ("Day 12 of 365"). The lock can only be extended, never removed. These blocks don't count toward focus time, and they aren't listed in "Most blocked sites".

The domain list lives in `categories.js`. For system-wide coverage (other browsers, apps), pair it with a family-filtering DNS such as Cloudflare for Families (`1.1.1.3`).

### Schedules

1. Enter the domain.
2. Pick the days, or use the **Weekdays**, **Weekends** and **Every day** shortcuts.
3. Set the start and end times. If the end is earlier than the start, the block runs overnight.
4. Click **Add Schedule**.

Each schedule shows whether it is active right now and when its next block starts. You can delete a schedule only while it is not blocking.

### Stats

- **Focus time** counts the time during which at least one site is blocked while your browser is open.
- **Distractions blocked** counts each time you tried to open a blocked site. Reloading the block page, and tabs redirected automatically when a block starts, are not counted.
- A 7-day chart and your top 5 most blocked sites are shown below. Daily history is kept for 90 days.

## How it works

- **`background.js`** (service worker) stores timed blocks and schedules in `chrome.storage.local`, works out which domains are blocked right now, and turns each one into a `declarativeNetRequest` rule that redirects the site to the block page. It also watches tab URLs, because network rules miss tabs that are already open, single-page app navigation and pages served from a site's cache. All updates go through a single queue so they never conflict, and an alarm fires at the exact moment a block starts or ends. It also records focus time and blocked attempts.
- The extension uses `"incognito": "split"`, because Chrome refuses to show extension pages, such as the block page, in private tabs otherwise. Chrome then runs a second copy of the service worker for private windows. Only the regular copy manages the blocking rules and focus time; the private copy redirects private tabs.
- **`popup.html` / `popup.js`** hold the form and the list of active blocks. The popup sends new blocks to the background script, which saves them and installs the rule.
- **`block.html` / `block.js`** are the page shown in place of a blocked site.
- **`categories.js`** defines blockable categories (domain list, keywords, SafeSearch, block-page messages). Each keyword gets its own rule, because Chrome rejects one big combined regex, and every regex is checked with `isRegexSupported` before installation so one bad rule can never disable the others.
- **`schedule.js`** contains the schedule logic (active windows, overnight ranges, next start), shared by the service worker and the popup.
- **`time-format.js`** contains the date, countdown and duration formatting shared by the popup and the block page.

## File structure

```
manifest.json     Extension configuration (Manifest V3)
background.js     Service worker: storage, blocking rules, tab enforcement, alarms, statistics
schedule.js       Recurring schedule logic (shared)
categories.js     Blockable categories: adult domain list, keywords, SafeSearch
popup.html        Popup UI (Block, Schedules and Stats tabs)
popup.js          Popup logic
block.html        Page shown instead of a blocked site
block.js          Block page logic (message, countdown, auto-return, attempt counting)
time-format.js    Shared date/time formatting helpers
icons/            Extension icons
```

## Permissions

| Permission | Why |
|---|---|
| `storage` | Save blocks, schedules and statistics locally |
| `declarativeNetRequest` | Redirect blocked sites to the block page |
| `alarms` | Start and lift blocks at the right time |
| `tabs` | Redirect open tabs that are on a blocked site |
| `<all_urls>` (host) | Required to redirect any website you choose to block |

## Notes

- A block cannot be removed or shortened before it expires, and an active schedule cannot be deleted.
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
