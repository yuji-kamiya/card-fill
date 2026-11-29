# card-fill

Card Fill is a Chrome / Edge extension. It fills your saved payment card into checkout forms that browser autofill can't handle, such as card numbers split over four boxes or custom month/year menus. Claude identifies which field is which. The card itself is filled on your device and is never sent anywhere.

## Use
1. Install it. Settings opens, where you add an [Anthropic API key](https://console.anthropic.com/settings/keys).
2. On a checkout page, click Card Fill in the toolbar, or press Alt+Shift+F.
3. A small form appears at the top right of the page. Pick a saved card from the browser's suggestions in the card number field.
4. Click Fill.

## Develop
Requires Node.js 22 or later.

```
npm install
npm run build      # dist/  → load unpacked from chrome://extensions or edge://extensions
npm test           # unit tests, then the browser tests against dist-test/
npm run package    # release/card-fill-<version>.zip for store upload
npm run icons      # re-render PNG icons from src/icons/icon.svg
```

The version lives in `package.json` only; the build writes it into the manifest.

## How it works
1. **The form** (`src/overlay.js`). The toolbar button injects a small card form into the page itself. Browsers don't offer saved cards on extension pages or in iframes of them (confirmed on Edge 158), so the form isn't one of those. It resets the page's CSS with `all: revert` and asks common session-replay tools not to record it.
2. **Describing the page** (`collectFields` in `src/page-functions.js`). Each visible field in each frame we may enter is described: labels, table-row heading, attributes, nearby text, select options. Hidden, see-through, tiny and off-screen fields are skipped. The collected elements are kept in the extension's isolated world under a random per-run token, and nothing is written into the page's DOM. A page therefore can't redirect a fill by planting, moving or copying markers onto a decoy field.
3. **Asking Claude** (`src/planner.js`). The descriptions and hostnames go to Claude, which returns a structured `field_id → role` map. The card number is split across the boxes locally.
4. **Filling** (`fillFields`). Values are set with native setters and input/change events, so React/Vue forms notice. Nothing is filled on non-https frames, into a field that has been removed or hidden since, where a value would have to be cut short, or where there is no value (for example an untyped CVC).

## Privacy
- Card Fill never sends the card number, expiry, security code or name anywhere. Only field descriptions and hostnames go to Anthropic.
- The form is part of the shop's page, so that page can see what you type into it, just as it sees its own card fields. That is why a remembered card is never put into the form.
- "Remember" keeps the number, expiry and name in memory (`storage.session`) until the browser closes. The security code is never kept. A remembered number stays in the extension: the form shows only its last four digits.
- The API key is stored in `storage.local` and only sent to `api.anthropic.com`.

Full policy: [store/privacy-policy.html](store/privacy-policy.html).

## Permissions
- `activeTab`, `scripting`, `storage`.
- Host access is optional (`https://*/*`). It is requested only when "Allow filling on external payment sites" is turned on in Settings, for card fields inside a payment provider's iframe. Without it, those frames are skipped.

## Tests
`npm test` runs everything; `npm run test:unit` runs only the fast tests.

- `test/unit/`
  - card-number splitting, value formatting, parsing Claude's answer
  - API-error mapping, with a fake Anthropic client
  - locale keys
- `test/browser/page-functions.test.mjs`: field description and filling on a real DOM
  - hidden-field cases
  - decoy and forged tags
  - option and year formats
  - values too long to fit
  - http refusal
- `test/browser/extension.test.mjs`: the built extension end to end, with Claude replaced by a local mock API (`test/browser/mock-api.mjs`, wired in only by the test build)
  - the overlay
  - a full fill
  - "Remember" without the CVC
  - what is and isn't sent to Claude
  - frame permissions
  - message origin checks

## Store submission
`store/` holds:
- the listing copy (ja/en)
- permission justifications and data-usage answers
- the privacy policy
- screenshots and promo tiles

`scripts/render-store-assets.mjs` regenerates the images.

## License
MIT
