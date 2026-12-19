# Link previews and maintenance

- [x] Reproduce the input path. All 213 baseline tests pass. Before the change a bare URL reached the rewrite and calendar models.
- [x] Read up to three distinct public HTTP(S) pages from Telegram text and captions. Extract a title and an excerpt with htmlparser2, with a bounded request and a fresh destination check on each redirect.
- [x] Preserve the original message and hidden link destinations. Limit model input to the user's own prose. A missing preview must never prevent delivery.
- [x] Refresh existing packages, tooling and documentation. Verify mocks, the production build and live public page reads without sending mail.

## Verification

The full suite has 257 passing tests, covering failure diagnostics and redaction. The container smoke test used real public
HTML and an in-memory SQLite database. Telegram, chat completions and delivery
were simulated. The five cases covered two public sites, previews disabled, a
loopback destination, and a note whose simulated rewrite invented a URL.

Recheck the reader after building with `npm run build` without bot credentials.

```sh
node --input-type=module -e '
  import { previewLink } from "./dist/services/link-preview.js"
  const page = await previewLink(new URL("https://example.com/"))
  console.log(page?.title)
  if (!page?.title) process.exitCode = 1
'
```
