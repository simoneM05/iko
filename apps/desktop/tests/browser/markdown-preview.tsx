// Open /tests/browser/markdown-preview.html with the Vite dev server running.
// Renders the real files-feature MarkdownPreview (Streamdown) against a
// document covering every structure the old unstyled preview mangled:
// GFM tables, heading levels, lists, blockquote, code fence, math, mermaid.
// No app, no backend, no saved state.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import "../../src/lib/i18n";
import { MarkdownPreview } from "../../src/features/files/MarkdownPreview";

const DOC = `# ChatMoss service shutdown & minimal refund portal rebuild plan (review draft)

Version: v1.0 (2026-09-28) Status: pending review

## 0.2 Confirmed decisions

| Decision | Outcome |
| --- | --- |
| Official account | Keep (QR login depends on it; the ¥300/year annual review stays paid) |
| Automatic refund API | Not doing it. Refunds stay manual in the WeChat merchant platform |
| Portal features | Show the UID after login (with nickname to confirm identity); no order listing |

## 0.3 Hard time constraints (important)

| Item | Deadline | Consequence |
| --- | --- | --- |
| Redis instance crs-q2d1yf16 has auto-renewal on | 2026-10-15 13:34 | Unless turned off manually it renews for a year → turn it off today |
| MySQL cdb-1qjqwe6f (new_bit, production DB) | expires 2026-10-15 23:57 | Data is released on expiry. All migration checks must finish before then |

### Level-three heading: backward schedule

1. Days 1-2 backup
2. Days 3-6 build the new service
3. Days 7-9 deploy and integrate

- Data fully backed up, restorable, queryable
- Keep a minimal "refund portal"
  - After WeChat QR login users can see their own UID

> [!NOTE]
> The query tool does not connect to the database; it calls 5 live endpoints over HTTP.

#### Level-four heading: key facts

**Bold**, *italic*, ~~strikethrough~~, \`inline_code\`, [external link](https://github.com/vercel/streamdown) and [relative link](./plan.md).

## Friends

Thanks to the LINUX DO users for their support and feedback.

[AtomGit](https://atomgit.com/simoneM05/thock): hosts this project in China, helping users in mainland China access it and download releases faster.

---

\`\`\`rust
fn main() {
    let deadline = "2026-10-15 23:57";
    println!("Migration must finish before: {deadline}");
}
\`\`\`

Inline math $$E = mc^2$$, block math:

$$
x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}
$$

\`\`\`mermaid
graph LR
    A[Backup] --> B[Build new service]
    B --> C[Deploy and integrate]
    C --> D[Cutover check]
    D --> E[Destroy old resources]
\`\`\`

- [x] Confirm the Redis auto-renewal state
- [ ] Export the production DB snapshot
`;

function Fixture() {
  const [searchOpen, setSearchOpen] = useState(false);
  return (
    <div className="flex h-dvh flex-col bg-background-primary-default">
      <button
        type="button"
        className="m-2 h-8 shrink-0 self-start rounded-lg border border-border-button-default px-3 text-caption-1-medium"
        onClick={() => setSearchOpen((open) => !open)}
      >
        toggle search
      </button>
      <MarkdownPreview
        path="/fixture/shutdown-plan.md"
        draft={DOC}
        searchOpen={searchOpen}
        onSearchOpenChange={setSearchOpen}
        bindSearchShortcut
      />
    </div>
  );
}

createRoot(document.getElementById("fixture")!).render(<Fixture />);
