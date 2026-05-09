# Legacy Notes

The old Chrome visible-page capture helper still lives in `x_slow_capture.mjs`, but the
recommended workflow is now documented in `README.md`:

```bash
./start_x_user_capture_tmux.sh <username>
./scripts/status.sh <username>
```

Use the visible-page collector only as a fallback when the `bb-browser` adapters cannot
reach a page that is visible in Chrome.
