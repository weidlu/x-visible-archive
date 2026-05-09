# X Visible Archive

Slow, resumable X/Twitter capture for accounts you can already view in a logged-in
Chrome session.

This project does not bypass X access controls. It uses your browser login through
`bb-browser` adapters, writes progress to disk, and is designed to stop or resume cleanly.

## What It Captures

The current workflow has two passes:

1. `twitter/tweets` timeline pass: gets the recent user timeline through the X GraphQL
   `UserTweets` adapter.
2. `twitter/search` backfill pass: searches `from:<user> since:<date> until:<date>` by
   month, and splits saturated months into daily ranges.

The output is the union of visible records from those two passes. X profile counts can
include replies, reposts, deleted/private/unavailable posts, and content that search does
not return, so treat the count as "visible records collected", not a guaranteed match for
the profile's post counter.

## Requirements

- macOS with Google Chrome
- Node.js 18+
- `bb-browser` installed globally:

```bash
npm install -g bb-browser
```

- `tmux` for background runs:

```bash
brew install tmux
```

## Setup

Install the Chrome-backed wrapper and the patched X search adapter:

```bash
mkdir -p ~/.local/bin
ln -sf "$PWD/bin/bb-chrome" ~/.local/bin/bb-chrome
npm run install-adapters
bb-chrome daemon stop || true
```

Open X in the dedicated automation Chrome profile and log in once:

```bash
bb-chrome open https://x.com --json
```

Verify the adapters can see your X session:

```bash
bb-chrome site twitter/user dotyyds1234 --json
bb-chrome site twitter/tweets dotyyds1234 5 --json
bb-chrome site twitter/search 'from:dotyyds1234 until:2023-12-12' 5 latest --json
```

## Capture One User

Run both timeline and search backfill in a detached `tmux` session:

```bash
./start_x_user_capture_tmux.sh dotyyds1234
```

Check progress later:

```bash
./scripts/status.sh dotyyds1234
```

Outputs are per user:

```text
x-capture-output/users/<username>-bb/
  tweets.jsonl
  tweets.csv
  state.json
  search_state.json
  logs/
```

`x-capture-output/` is ignored by git so captured data is not pushed accidentally.

## Separate Passes

Timeline only:

```bash
./start_x_adapter_capture_tmux.sh dotyyds1234
```

Search backfill only:

```bash
./start_x_search_backfill_tmux.sh dotyyds1234
```

Foreground runs are also available:

```bash
node run_x_adapter_timeline.mjs dotyyds1234
node run_x_search_backfill.mjs dotyyds1234 --start-date 2021-01-01
```

## Useful Environment Variables

```bash
X_CAPTURE_BROWSER_COMMAND=bb-chrome
OUTPUT_DIR=/path/to/custom/output

TIMELINE_MIN_DELAY_MS=15000
TIMELINE_MAX_DELAY_MS=30000
SEARCH_MIN_DELAY_MS=20000
SEARCH_MAX_DELAY_MS=40000
SEARCH_START_DATE=2021-01-01
SEARCH_END_DATE=2026-05-11
```

`bb-chrome` defaults to an isolated Chrome profile at `~/.bb-browser-chrome/profile`.
To reuse your normal Chrome profile, fully quit Chrome first and run:

```bash
BB_CHROME_PROFILE_MODE=default bb-chrome status --json
```

Only use default-profile mode on a machine you control, because it exposes your active
Chrome profile to local CDP clients on `127.0.0.1`.

## Notes

- Do not run multiple captures for the same account in parallel.
- Keep delays conservative. Slow is intentional.
- The patched `adapters/twitter/search.js` is included because X's current search
  endpoint requires the current `SearchTimeline` query id and transaction id generation.
- If X changes its frontend internals, rerun `npm run install-adapters` after updating
  the adapter.
