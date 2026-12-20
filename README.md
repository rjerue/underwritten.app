# Underwritten

Underwritten is a browser-first Markdown editor. Store drafts in your browser or work with files in a local folder.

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
