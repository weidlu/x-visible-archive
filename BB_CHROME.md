# bb-chrome

`bb-chrome` is a Chrome-backed wrapper for `bb-browser`. This repository includes a
portable wrapper at `bin/bb-chrome`.

It mirrors the old `bb-comet` shape, but uses:

- Chrome CDP port: `9223`
- bb-browser daemon port: `19826`
- bb-browser state: `~/.bb-browser-chrome`
- Chrome user data dir, default mode: `~/.bb-browser-chrome/profile`

Install it into your PATH:

```bash
mkdir -p ~/.local/bin
ln -sf "$PWD/bin/bb-chrome" ~/.local/bin/bb-chrome
```

The entrypoint is:

```bash
bb-chrome
```

Useful checks:

```bash
bb-chrome status --json
bb-chrome tab list --json
bb-chrome site info twitter/thread --json
```

Open X in the dedicated Chrome profile:

```bash
bb-chrome open https://x.com --json
```

After logging in to X in that Chrome window, adapters such as these should work:

```bash
bb-chrome site twitter/user dotyyds1234 --json
bb-chrome site twitter/tweets dotyyds1234 20 --json
bb-chrome site twitter/thread https://x.com/dotyyds1234/status/<tweet_id> 2 --json
```

## Using Your Normal Chrome Profile

The default mode intentionally uses an isolated Chrome profile. This avoids disturbing
your daily Chrome windows, but it means X has to be logged in once in that profile.

To reuse your normal Chrome login, Chrome must be started with the DevTools endpoint
enabled. If Chrome is already running without that flag, quit Chrome completely first,
then run:

```bash
BB_CHROME_PROFILE_MODE=default bb-chrome status --json
```

After that, normal `bb-chrome` commands can attach to the same Chrome process as long as
the DevTools endpoint on port `9223` is still alive:

```bash
BB_CHROME_PROFILE_MODE=default bb-chrome site twitter/tweets TingHu888 100 --json
```

If you use multiple Chrome profiles, pass the profile directory explicitly when launching:

```bash
BB_CHROME_PROFILE_MODE=default BB_CHROME_PROFILE_DIRECTORY="Default" bb-chrome status --json
```

This exposes the active Chrome profile to local CDP clients on `127.0.0.1:9223`, so only
use it on a machine you control.

Environment overrides:

```bash
BB_CHROME_REMOTE_DEBUG_PORT=9224 bb-chrome status --json
BB_CHROME_USER_DATA_DIR="$HOME/Library/Application Support/Google/Chrome" bb-chrome status --json
BB_CHROME_PROFILE_MODE=default bb-chrome status --json
```
