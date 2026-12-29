import { CircleHelp } from "lucide-react";

type MarkdownCheatSheetItem = {
  label: string;
  syntax: string;
  tooltip?: string;
};

const markdownCheatSheet: MarkdownCheatSheetItem[] = [
  { label: "Headings", syntax: "## Heading" },
  { label: "Bold", syntax: "**bold**" },
  { label: "Italic", syntax: "*italic*" },
  { label: "Strikethrough", syntax: "~~strike~~" },
  { label: "Underline", syntax: "<u>underline</u>" },
  { label: "Inline code", syntax: "`const value = 1`" },
  { label: "Links", syntax: "[Docs](https://example.com)" },
  { label: "Images", syntax: "![Diagram](https://example.com/image.png)" },
  { label: "Blockquotes", syntax: "> Callout" },
  { label: "Bulleted lists", syntax: "- Item" },
  { label: "Numbered lists", syntax: "1. First" },
  {
    label: "Fenced code blocks",
    syntax: "```ts",
    tooltip: "Write mode opens fenced code blocks in a dedicated editor and preview UI.",
  },
  {
    label: "Tables",
    syntax: "| Name | Role |",
    tooltip: "Write mode renders markdown tables with an editable table UI.",
  },
] as const;

export function AboutPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-5" data-testid="about-page">
      <header className="space-y-5 border-b pb-7 pt-6">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Local-first markdown editing
        </h1>
        <p className="text-base leading-7 text-muted-foreground">
          I built Underwritten because I wanted to write Markdown in a browser and still work with
          ordinary files on my computer. Use Write for editing, Read for a clean preview, or Raw to
          work directly with the Markdown. You can also install Underwritten as an app.
        </p>
      </header>
      <section className="space-y-3 py-2 text-sm leading-6 text-muted-foreground">
        <h2 className="text-lg font-semibold text-foreground">Where your writing lives</h2>
        <p>
          Choose <strong>Origin Storage</strong> to keep files in this browser, or{" "}
          <strong>Native Folder</strong> to work in a folder you choose on supported browsers.
          Underwritten does not have its own backend with independent access to your notes.
        </p>
        <p>
          Open <strong>Local history</strong> to compare saved versions, make a checkpoint or
          restore a draft. History stays in this browser, even for native files. Clearing site data
          removes history and browser files. Export a copy before switching browsers or devices.
        </p>
      </section>
      <section className="rounded-xl border bg-muted/20 p-5 text-sm">
        <h2 className="mb-3 text-lg font-semibold">Workspace shortcuts</h2>
        <dl className="space-y-2">
          {[
            ["Command palette", "Ctrl / ⌘ + Shift + P"],
            ["Quick Open", "Ctrl / ⌘ + P"],
            ["Search workspace", "Ctrl / ⌘ + Shift + F"],
            ["Find in document", "Ctrl / ⌘ + F"],
          ].map(([action, keys]) => (
            <div key={action} className="flex flex-wrap items-baseline justify-between gap-1">
              <dt>{action}</dt>
              <dd>
                <kbd className="font-mono text-xs text-muted-foreground">{keys}</kbd>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 leading-6 text-muted-foreground">
          Use the magnifying glass to open the command palette. Choose Document outline to jump to a
          heading, or Quick Open to switch files without leaving the keyboard.
        </p>
      </section>
      <section className="space-y-3 py-2 text-sm leading-6 text-muted-foreground">
        <h2 className="text-lg font-semibold text-foreground">Co-write with a group</h2>
        <p>
          Open <strong>Co-write</strong>, enter a display name and choose{" "}
          <strong>Create share link</strong>. Anyone with the link can join and edit the current
          document. Share it privately. The host’s autosave setting applies to everyone’s changes.
          Guests work in a separate tab.
        </p>
        <p>
          The host must stay connected. Cloudflare helps browsers exchange connection details,
          including network addresses. Text and cursor positions travel directly between browsers
          through the host, not through the signaling service. Some networks block direct
          connections.
        </p>
        <p>
          For offline collaboration on the same network, expand Manual connection and exchange
          codes. Use the scratchpad to review changes before applying them.
        </p>
      </section>
      <section
        className="rounded-xl border border-border/80 bg-muted/30 px-6 py-6 shadow-sm sm:px-8"
        data-testid="markdown-guide"
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <h3 className="text-lg font-semibold text-foreground">Supported Markdown</h3>
            <p className="text-sm leading-6 text-muted-foreground">
              Try these examples in Write or Raw mode, then switch to Read to preview them.
            </p>
          </div>

          <div className="divide-y divide-border/60">
            {markdownCheatSheet.map((item) => (
              <div
                key={item.label}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4"
              >
                <div className="group relative min-w-0 text-sm font-medium text-foreground sm:w-44 sm:flex-none">
                  <span>{item.label}</span>
                  {item.tooltip ? (
                    <>
                      <span
                        aria-label={`${item.label} help`}
                        className="ml-2 inline-flex rounded-full text-muted-foreground/80 outline-none transition-colors group-hover:text-foreground group-focus-within:text-foreground"
                        tabIndex={0}
                      >
                        <CircleHelp className="h-3.5 w-3.5" />
                      </span>
                      <div
                        className="pointer-events-none absolute left-0 top-2 z-10 max-w-64 -translate-y-full rounded-md border border-border bg-popover px-2.5 py-2 text-[11px] font-normal tracking-normal text-popover-foreground opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                        role="tooltip"
                      >
                        {item.tooltip}
                      </div>
                    </>
                  ) : null}
                </div>
                <code className="block min-w-0 overflow-x-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-xs text-foreground sm:flex-1">
                  {item.syntax}
                </code>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-border/80 bg-background/80 px-6 py-6 shadow-sm sm:px-8">
        <div className="space-y-4">
          <h3 className="text-lg font-semibold text-foreground">Working with agents</h3>
          <p className="text-sm leading-6 text-muted-foreground">
            Give your chat agent the link to{" "}
            <a
              className="underline underline-offset-4 hover:text-foreground"
              href="/SKILL.md"
              target="_blank"
              rel="noreferrer"
            >
              SKILL.md
            </a>{" "}
            and ask it to open a draft in Underwritten. The link it generates opens a new, unsaved
            tab. Anyone with that link can read the draft.
          </p>
          <p className="text-sm leading-6 text-muted-foreground">
            In Settings → File Storage, select Native Folder and choose your notes folder. Open the
            same folder in your agent harness so it can read and edit the Markdown files directly.
            Save your changes before handing a file over.
          </p>
          <p className="text-sm leading-6 text-muted-foreground">
            For saved browser files, enable WebMCP in Settings → WebMCP on supported browsers. It
            gives agents access to saved files in Origin Storage, not native folders or unsaved
            edits. Access ends on reload.
          </p>
          <p className="text-sm leading-6 text-muted-foreground">
            Turn on Review external edits in Local history to compare changes to the open file
            before replacing your draft. Rejecting a change does not undo a write already made on
            disk.
          </p>
        </div>
      </section>
      <footer className="space-y-2 border-t pt-5 text-sm text-muted-foreground">
        <p>
          Underwritten is open source.{" "}
          <a
            className="underline underline-offset-4 hover:text-foreground"
            href="https://github.com/rjerue/underwritten.app"
            rel="noreferrer"
            target="_blank"
          >
            github.com/rjerue/underwritten.app
          </a>
        </p>
        <a
          className="inline-block underline underline-offset-4 hover:text-foreground"
          href="https://github.com/rjerue/underwritten.app/issues"
          rel="noreferrer"
          target="_blank"
        >
          Problems? File an issue on GitHub.
        </a>
      </footer>
    </article>
  );
}
