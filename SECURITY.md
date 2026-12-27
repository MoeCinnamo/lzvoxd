# Security Policy

## Supported Versions

Only the latest commit on the default branch and the most recent tagged release receive security updates.

| Version | Supported |
| ------- | --------- |
| `0.1.x` | Yes |
| `< 0.1` | No |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately via one of the following channels:
- **GitHub Security Advisories**: Open a private advisory in this repository's *Security* tab.
- **Maintainer contact**: Reach out privately to the repository maintainer with details.

When reporting, please include:
1. A clear description of the vulnerability and its potential impact.
2. Steps to reproduce (or a minimal proof of concept).
3. Affected version/commit, OS, architecture, and Node.js version.
4. Any suggested remediation, if known.

We aim to acknowledge reports within **72 hours** and provide a fix or mitigation plan as quickly as possible.

## Security Considerations for Deployment

- **Secrets in `config.json`**: Never commit `config.json` (it is listed in `.gitignore`). Protect `llm.apiKey` and `authToken` with restrictive filesystem permissions (e.g., `chmod 600 config.json`).
- **WebSocket authentication**: Configure a strong `authToken` whenever `lzvoxd` is reachable beyond `127.0.0.1`.
- **Local AI worker binding**: Keep `aiWorkerHost` bound to `127.0.0.1` so the unauthenticated local `/asr` and `/tts` endpoints are never exposed to the public network.
- **Transport security (TLS)**: Terminate TLS (`https://` / `wss://`) via a reverse proxy or gateway when exposing `lzvoxd` over untrusted networks.
- **Input & subprocess safety**: Keep Node.js (`> 22`, recommended `26`), `ffmpeg`, and Python AI worker dependencies updated; avoid passing untrusted binary paths via `config.json`.
- **Static binary integrity**: Verify release archive checksums before deploying prebuilt single-executable artifacts.
