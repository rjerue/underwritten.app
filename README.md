# Underwritten

Underwritten is a browser-first Markdown editor. Store drafts in your browser or work with files in a local folder.

## Workspace tools

In Origin Storage and Native Folder, use the search button or Ctrl/Cmd+Shift+P for commands, Ctrl/Cmd+P for Quick Open, and Ctrl/Cmd+Shift+F to search across files. Choose **Document outline** to jump to a heading. Search includes open edits and skips binary files. It stops at 100 results, 3,000 entries, 2 MiB per file or 32 MiB overall.

**Local history** keeps automatic versions and manual checkpoints for saved paths in this browser, not inside the workspace. Compare, restore as a draft, or clear the file’s versions. History is limited to 25 entries per path and 150 overall, with a shared size cap. Renaming a file changes its history key. Clearing browser storage removes history, including versions of native files.

Turn on **Review external edits** in Local history to compare incoming changes with the open draft. Live editor proposals wait for approval. Changes made directly to files (including WebMCP writes) already exist in storage: review protects the editor, not the underlying file. Save a separate copy to keep both versions.

## Co-write with a group

Open **Co-write**, enter an optional display name, and select **Create share link**. Use **Copy link** to invite people privately. Guests open the same link, enter a name, and select **Join**. Names are unverified. Select the connected count to see the participants.

Anyone with the link can edit the shared document while the room is open. The host’s autosave applies to everyone’s changes. Guests work in separate unsaved tabs. Make a checkpoint first: remote changes can reset local undo history. Keep the host tab open. The link expires when the host disconnects.

The host connects directly to each guest and forwards edits and cursor positions. Cloudflare STUN helps discover network addresses. A hibernating Durable Object exchanges connection information, not document contents, and does not persist the room. There is no TURN fallback; some networks block direct connections. The number of active writers depends on the host’s browser, device and bandwidth.

For offline collaboration, expand **Manual connection** on each device. Exchange an invite and answer privately for each guest. Leave STUN off to avoid discovery servers. Select **Live visual editing** for direct editing, or use the temporary scratchpad and apply, copy or download the draft before leaving.

## Working with agents

In **Settings → File Storage**, select **Native Folder** and choose your notes folder. Open that same folder in your agent harness and let it edit the Markdown files directly. Save any pending edits before handing a file over: the harness sees the files on disk, not unsaved text in your tab. No CLI or bridge is needed.

For saved files in **Origin Storage**, open **Settings → Agent Bridge → Enable WebMCP** in a supported browser. A browser agent can call `underwritten_list` (optional directory `path`), `underwritten_read` (`path`), and `underwritten_write` (`path`, `content`). Omit `expectedContent` to create a new file; to replace a file, send its exact previously read text as `expectedContent`. Resolve unsaved edits first. Enabling this grants access to all saved browser files, not native folders or unsaved text. Access ends when you turn it off, reload, or change storage mode. No CLI or local server is required.

For access to the live editor from a terminal, install the optional [Underwritten CLI](apps/cli/README.md). Turn on **Settings → Agent Bridge → Enable CLI bridge**, leave the tab open, then run:

```bash
underwritten workspace status
underwritten document get
```

The CLI starts the local bridge automatically. Leave the bridge off if your agent only needs files on disk.

## Apps

- `apps/website`: the Underwritten web app and PWA
- `apps/cli`: the `underwritten` CLI for agent and terminal use

## Packages

- `packages/underwritten-bridge`: shared localhost bridge runtime
- `packages/underwritten-bridge-contract`: shared bridge protocol types and helpers

## Releasing

Releases are currently handled manually by updating the version numbers in `package.json` files and pushing to `main`. CI will automatically detect new versions and publish them to npm via OIDC.

To publish manually from your local machine (requires npm login):

```bash
vp run publish-packages
```

## Development

Install dependencies:

```bash
vp install
```

Run the website:

```bash
vp run website#dev
```

## Validation

Run formatting, linting, and type checks:

```bash
vp check
```

Run unit tests:

```bash
vp test
```

Run end-to-end tests:

```bash
vp run test:e2e
```

Install Playwright browsers when needed:

```bash
vp run website#test:e2e:install
```

Build the monorepo:

```bash
vp run build -r
```

## License

MIT
