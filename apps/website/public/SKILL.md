---
name: underwritten
description: Use when a user wants to open a Markdown draft in Underwritten.
---

# Open Markdown in Underwritten

Generate the link locally. Encode the raw Markdown as UTF-8, gzip those bytes, then append their unpadded base64url encoding to `https://underwritten.app/#import=v1.`. Do not wrap the document in JSON or add a code fence.

Python 3 standard library:

```python
import base64, gzip

markdown = "# Café\n\n- [ ] Review the draft\n"
data = gzip.compress(markdown.encode("utf-8"), mtime=0)
payload = base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")
print("https://underwritten.app/#import=v1." + payload)
```

Replace `markdown` with the user's draft. Return the complete URL as a clickable **Open in Underwritten** link. Never upload the draft to remote storage or use a URL shortener.

The browser omits the fragment from the HTTP request, but the link contains the entire document. Anyone with the link can read it. Chat logs and browser history may retain it. Do not put secrets in a link.

Underwritten opens a new unsaved tab in Raw mode. The recipient can review the source before enabling formatted rendering. The maximum uncompressed document size is 256 KiB of UTF-8. Browsers and messaging apps may impose much shorter URL limits. If the link is too long or might be truncated, attach the original UTF-8 `.md` file instead. Never truncate the draft or the URL.
