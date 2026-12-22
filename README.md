# Underwritten

Underwritten is a browser-first Markdown editor. Store drafts in your browser or work with files in a local folder.

## Workspace tools

In Origin Storage and Native Folder, use the search button or Ctrl/Cmd+Shift+P for commands, Ctrl/Cmd+P for Quick Open, and Ctrl/Cmd+Shift+F to search across files. Choose **Document outline** to jump to a heading. Search includes open edits and skips binary files. It stops at 100 results, 3,000 entries, 2 MiB per file or 32 MiB overall.

**Local history** keeps automatic versions and manual checkpoints for saved paths in this browser, not inside the workspace. Compare, restore as a draft, or clear the file’s versions. History is limited to 25 entries per path and 150 overall, with a shared size cap. Renaming a file changes its history key. Clearing browser storage removes history, including versions of native files.

Turn on **Review external edits** in Local history to compare incoming changes with the open draft. Live editor proposals wait for approval. Changes made directly to files (including WebMCP writes) already exist in storage: review protects the editor, not the underlying file. Save a separate copy to keep both versions.

## Co-write with a group

Enter an optional display name before creating an invite or answer. Names are shared with the group for this session only, not verified identities. Select the live connected count to see the host and guests, including yourself. Only connected participants count, not pending invites.

One host connects to each guest via direct WebRTC links. There is no fixed participant cap. Larger groups depend on the host’s upload bandwidth, browser, and device. After the first connection, the host selects **Invite guest** and exchanges a fresh code pair for each additional person. New guests receive the latest shared text. The host’s browser forwards edits and cursor positions to everyone; it must stay connected. Guests can leave individually. The host leaving ends the session for everyone.

For direct editing, the host checks **Live visual editing** before creating the invite. Participants edit prose, tables, and code in Write mode with colored peer cursors. The host’s autosave setting applies to everyone’s edits. Each guest receives a separate unsaved tab. Switching documents ends sharing; only invite someone you trust to edit the host document. Remote changes can reset local undo history, so make a checkpoint first. Leave the checkbox off to work in a separate scratchpad instead.

Open **Co-write** on each device. The host selects **Create invite** and privately sends the code to the guest. The guest pastes it, selects **Create answer**, and returns that code. The host pastes the answer and selects **Connect**. Codes can include network information; exchange them only with someone you trust.

By default, WebRTC uses no discovery server, signaling service or relay. For different networks, each person can opt into **Use STUN** before creating their code. The default is Cloudflare (`stun:stun.cloudflare.com:3478`); you can substitute a trusted STUN hostname or IPv4 address and port. The server learns your network address, never the draft. Closing Co-write resets this option. No TURN fallback: if firewalls or NAT prevent a direct connection, try the same local network. Only the host’s current text and shared edits are sent, never workspace access. Large documents and pastes transfer in chunks. The browser may ask before receiving unusually large messages; available memory and browser performance still matter. The scratchpad is temporary. Disconnect, then **Apply to editor**, copy, or download the draft before leaving. Applying follows normal autosave rules. If the underlying document changed, copy or download instead.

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
