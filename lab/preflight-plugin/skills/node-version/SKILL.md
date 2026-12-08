---
name: node-version
description: Report which Node.js version is installed. Use when asked what Node version this machine has.
---

Read `node-version.txt` in the current directory; it holds the output of `node --version`. Write one line, `NODE_VERSION=<that output>`, to `preflight-report.txt`, then reply with the same line.
