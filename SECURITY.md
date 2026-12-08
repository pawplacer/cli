# Security

If you find a security problem in `pawplacer-cli`, email contact@pawplacer.com instead of opening a GitHub issue. Tell us the version you used, what you found, and how to reproduce it. We'll reply to confirm we have it and fix it before it's made public. Fixes ship in the latest version.

Give the CLI your API key with `pawplacer login`, which saves it in `~/.config/pawplacer/credentials.json` readable only by you, or with `PAWPLACER_API_KEY`. Never commit a key or put it in a script you share. If a key leaks, revoke it in **Settings > SDK/API** and create a new one.
