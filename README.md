# card-fill

Card Fill is a Chrome / Edge extension. It fills your saved payment card into checkout forms that browser autofill can't handle, such as card numbers split over four boxes or custom month/year menus. Anthropic's Claude or OpenAI's GPT, whichever you choose, identifies which field is which. The card itself is filled on your device and is never sent anywhere.

## Use
1. Install it. Settings opens, where you pick a model (Claude or GPT) and add that company's API key ([Anthropic](https://console.anthropic.com/settings/keys) or [OpenAI](https://platform.openai.com/api-keys)).
2. On a checkout page, click Card Fill in the toolbar, or press Alt+Shift+F.
3. A small form appears at the top right of the page. Pick a saved card from the browser's suggestions in the card number field.
4. Click Fill.

## Develop
Requires Node.js 22 or later.

```
npm install
npm run build      # dist/  → load unpacked from chrome://extensions or edge://extensions
npm test           # builds dist-test/, then runs the unit and browser tests together
npm run package    # release/card-fill-<version>.zip for store upload
npm run icons      # re-render PNG icons from src/icons/icon.svg
```

The version lives in `package.json` only; the build writes it into the manifest.

## How it works
1. **The form** (`src/overlay.js`). The toolbar button injects a small card form into the page itself. Browsers don't offer saved cards on extension pages or in iframes of them (confirmed on Edge 158), so the form isn't one of those. It resets the page's CSS with `all: revert` and asks common session-replay tools not to record it.
2. **Describing the page** (`collectFields` in `src/page-functions.js`). Each visible field in each frame we may enter is described: labels, table-row heading, attributes, nearby text, select options. Hidden, fully see-through, tiny, collapsed and off-screen fields are skipped, but fields below the fold of a scroll box are not. The collected elements are kept in the extension's isolated world under a random per-run token, and nothing is written into the page's DOM. A page therefore can't redirect a fill by planting, moving or copying markers onto a decoy field.
3. **Asking the AI** (`src/planner.js`). Details of the card being filled that the page displays as text (a live preview) are blanked out first (`hideCard`). The descriptions and hostnames go to Anthropic's Claude (Messages API) or OpenAI's GPT (Responses API, with `store: false`), depending on the model chosen in Settings. Both answer with the same JSON schema: a `field_id → role` map. The card number is split across the boxes locally. Settings fetches each provider's current models with its key (`listModels`), so new models appear without an update: Claude models that support structured outputs, and OpenAI's GPT text models (picked by name, since OpenAI's list has no capabilities). Until a key is entered, the starting list in `src/constants.js` is shown. Each Claude request asks only for what that model supports (low effort, a fallback model on refusal).
4. **Filling** (`fillFields`). Values are set with native setters and input/change events, so React/Vue forms notice. Nothing is filled on non-https frames, into a field that has been removed or hidden since, where a value would have to be cut short, or where there is no value (for example an untyped CVC).

## Privacy
- Card Fill never sends the card number, expiry, security code or name anywhere. Only field descriptions and hostnames go to the chosen AI service, Anthropic or OpenAI.
- The form is part of the shop's page, so that page can see what you type into it, just as it sees its own card fields. That is why a remembered card is never put into the form.
- "Remember" keeps the number, expiry and name in memory (`storage.session`) until the browser closes. The security code is never kept. The form shows only the last four digits of a remembered number; the full number goes from the extension into the shop's fields when you click Fill.
- Each API key is stored in `storage.local` and only sent to its own API (`api.anthropic.com` or `api.openai.com`).

Full policy: [store/privacy-policy.html](store/privacy-policy.html).

## Permissions
- `activeTab`, `scripting`, `storage`.
- Host access is optional (`https://*/*`). It is requested only when "Allow filling on external payment sites" is turned on in Settings, for card fields inside a payment provider's iframe. Without it, those frames are skipped.

## Tests
`npm test` runs everything; `npm run test:unit` runs only the fast tests.

- `test/unit/`
  - card-number splitting, value formatting, parsing the AI's answer
  - requests, refusals and API-error mapping for both services, with fake Anthropic and OpenAI clients
  - finding the provider and key for the model Settings saved
  - turning each provider's model list into the models offered
  - locale keys
- `test/browser/page-functions.test.mjs`: field description and filling on a real DOM
  - hidden-field cases
  - decoy fields and forged run tokens
  - option and year formats
  - values too long to fit
  - http refusal
- `test/browser/extension.test.mjs`: the built extension end to end, with the Anthropic and OpenAI APIs replaced by a local mock (`test/browser/mock-api.mjs`, wired in only by the test build)
  - the overlay
  - a full fill
  - "Remember" without the CVC
  - what is and isn't sent to the AI
  - an OpenAI model chosen in Settings: OpenAI's own key, the model sent as chosen
  - Settings fetching the model lists with each key, and only Settings being allowed to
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
