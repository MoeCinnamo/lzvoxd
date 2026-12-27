# AGENTS.md

> **STATUS: FROZEN — DO NOT MODIFY.**
> This document defines the binding engineering rules for `lzvoxd`. It is frozen once finalized and must not be edited without explicit project-owner authorization to unfreeze it. Directory layouts, module maps, and other non-normative descriptions belong in `docs/` and `README*.md`, never in this file.

## 1. Workflow & Pre-Flight Rules

### 1.1 Karpathy Guidelines
Before writing or modifying any code, read `.skills/karpathy-guidelines/SKILL.md` if present. If unavailable, apply its four fallback principles:
1. **Think before coding**: state assumptions and success criteria explicitly; ask when uncertain.
2. **Simplicity first**: write the minimum code required; reject speculative abstractions.
3. **Surgical changes**: every changed line must trace directly to the user request; never refactor unrelated code.
4. **Goal-driven execution**: define verifiable checks and iterate until they pass.

### 1.2 Preview & Confirmation
Before modifying or creating code files, present a concise text summary covering affected files, modules/functions, and intent, and wait for explicit user confirmation.

### 1.3 Version Control & Isolation
- Work on a dedicated branch using standard intent prefixes: `feat/<name>` for new features, `fix/<name>` for bug fixes (and `docs/`, `refactor/`, `test/`, `chore/` as appropriate); never commit directly to `main`/`master`.
- Never use tool or agent prefixes such as `codex/`, `claude/`, or similar in branch names.
- Commit in small, logical steps with messages stating **what changed + verification evidence**.

### 1.4 Minimal Change & Self-Investigation
- Prefer reading callers, specs, or `git blame` before asking clarifying questions.
- When encountering unexplained magic constants, verify intent before changing or extracting them.
- For deep requirements alignment, read `.skills/grill-me/SKILL.md` when available.

### 1.5 Architecture Decision Records
- Record architectural and policy decisions in `DECISIONS.md` at the repository root using reverse chronological order (newest first).
- Format each entry as an atomic `DEC` record:
  - Heading: `## <Descriptive Title>`
  - Metadata line: `*DEC NN — YYYY-MM-DD* <a id="decNN"></a>` (two-digit sequential numbering; three digits only if hundreds are expected)
  - Optional links when superseding or refining: `**Supersedes:** [DEC XX](#decXX)` / `**Refined by:** [DEC YY](#decYY)`
  - Sections: `### Context`, `### Options Considered`, `### Decision`, and optional `### Implications` and `### Follow-up and Evolution (YYYY-MM-DD)`.
- Do not maintain a manual Table of Contents; keep shipped decisions frozen and append dated follow-up notes instead of rewriting history.
- Do not create `DEC` entries for day-to-day tweaks or experiments (those belong in commits or pull requests).
- Append immediately after completing a qualifying decision.

## 2. Architecture & Design Principles

### 2.1 Low Coupling, High Cohesion
- Each package owns a single cohesive responsibility and exposes only its minimal public interface.
- Keep internal implementation isolated inside non-exported boundaries; cross-package imports must go through public entry points only.
- Pass dependencies explicitly through parameters or context objects; avoid hidden global mutable state.
- Reject deep inheritance hierarchies; prefer composition and small pure functions.

### 2.2 Explicit Over Implicit
- Use Node.js ESM (`"type": "module"`) with explicit file extensions on relative imports.
- Check and handle every fallible operation (I/O, network, process spawn, JSON parsing, stream errors). Never swallow errors silently.
- Ensure every error path cleans up acquired resources (sockets, timers, child processes, streams).

### 2.3 Parallelism Where Independent
- Execute independent I/O operations concurrently (e.g., `Promise.all` / async streams).
- Serialize only operations with true ordering or state-transition dependencies.

### 2.4 Alpine Linux & musl libc Compatibility
- **Target environment**: Alpine Linux with **musl libc** must be treated as the primary compatibility baseline with zero-warning compatibility.
- Prefer pure JavaScript modules and standard Node.js built-ins over native C/C++ addons.
- Avoid glibc-only binaries, symbols, or assumptions. If an external binary or native tool is required, verify musl compatibility or provide a portable fallback.
- On Windows, build and test scripts run through **MSYS2**; on Linux/macOS and other Unix-like systems, scripts run directly in a POSIX shell.

## 3. Naming & Symbol Isolation

### 3.1 Package & Function Naming (`pkg_Func`)
- Package names must be **lowercase** (single word preferred).
- Every function and method follows the **`<pkg>_<Name>`** naming pattern (e.g., `app_Run`, `config_Load`).
- Visibility mirrors Go conventions:
  - **Exported** functions/methods start with an **uppercase** letter after the underscore: `app_Run`, `config_Load`, `session_Create`.
  - **Internal** (unexported) functions/methods start with a **lowercase** letter after the underscore: `config_parseEnv`, `packet_readHeader`.
- Constants and configuration keys must carry an explicit module prefix when exported to prevent collisions across packages.

### 3.2 Namespace Safety
- Do not shadow Node.js globals or built-in module names.
- Never export bare generic names (`init`, `run`, `parse`, `handle`) from internal packages.

## 4. Logging & User Feedback Separation

- **Developer/operations logs** (`stdout`/`stderr`) must be written in **English** to prevent encoding issues and simplify search.
- Mandatory log prefixes (always followed by a single space):
  - `"[INFO] "` for informational logs
  - `"[WARN] "` for warnings
  - `"[ERROR] "` for errors
- **User-facing text** (CLI prompts, interactive UI, localization strings) must be separated from operational logs and written in the user's language.

## 5. Build, Test & Verification

- Build entrypoint: `scripts/build.sh` (POSIX shell; run via MSYS2 on Windows).
- Test entrypoint: `scripts/test.sh` (POSIX shell; run via MSYS2 on Windows).
- Verify zero syntax errors, passing tests, and zero warnings on musl-compatible targets before declaring work complete.
- Provide a concise verification checklist (tests passed, build status, diff scope) after changes.
- Stop and ask before making unrelated changes to silence pre-existing warnings.

## 6. Code Comments & Documentation

- Write clear, concise comments explaining intent, parameters, return values, and error behavior—never restate obvious code.
- Public exported functions must carry doc comments describing purpose, parameters, and return semantics.
- Document musl-specific workarounds explicitly with `[musl-compat]`.
- Keep all directory layouts, architecture diagrams, setup instructions, and protocol notes in `docs/` and `README*.md`, never in `AGENTS.md`.
