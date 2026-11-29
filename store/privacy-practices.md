# Privacy practices and permission justifications

Answers for the Chrome Web Store "Privacy practices" tab and the Edge Add-ons certification notes.

## Single purpose

Card Fill fills the user's own payment card details into checkout forms on the current page, when the user asks it to.

## Permission justifications

| Permission | Why it is needed |
|---|---|
| `activeTab` | When the user clicks the toolbar button (or presses the shortcut), the card form is shown on that tab and its checkout fields are read and filled. No access to any other tab, and none until the user acts. |
| `scripting` | Injects the card form into the current tab, reads the form's field labels to identify card fields, and fills them. |
| `storage` | Saves the user's Anthropic API key and model choice (`storage.local`). If the user ticks "Remember", keeps card details in memory only until the browser closes (`storage.session`). |
| Optional host permission `https://*/*` | Off by default. Requested only when the user turns on "Allow filling on external payment sites" (外部決済サイトへの入力を許可) in Settings, so that card fields inside a payment provider's iframe on another domain can be filled. Can be turned off at any time. |

## Remote code

No. All code is packaged in the extension. The Anthropic SDK is bundled into `background.js`; no script is loaded from the network.

## Data usage (Chrome "Data usage" checkboxes)

| Category | Collected? | Notes |
|---|---|---|
| Personally identifiable information | No | The cardholder name is filled locally and never transmitted. |
| Health information | No | |
| Financial and payment information | **Handled locally, not transmitted** | Card number, expiry, security code and name are typed or autofilled by the user, filled into the page on the device, and never sent to the developer, Anthropic, or anyone else. Only if the user opts in, the number, expiry and name are kept in memory until the browser closes; the security code never is, and a remembered number is never handed back to web pages. Tick this category if the dashboard treats on-device handling as use. |
| Authentication information | **Yes (stored locally)** | The user's own Anthropic API key, stored in `chrome.storage.local` and sent only to `api.anthropic.com` to authenticate the user's requests. |
| Personal communications | No | |
| Location | No | |
| Web history | **Yes (minimal)** | The hostnames of the current page and of any payment frames in it (for example `shop.example.com`, no path or query) are sent to Anthropic with the form description, only when the user clicks Fill. |
| User activity | No | |
| Website content | **Yes** | Descriptions of the visible form fields on the current page (labels, names, placeholders, nearby text, dropdown options) are sent to Anthropic, only when the user clicks Fill, to identify which fields are card fields. Values typed into the page are not sent. |

## Certifications (tick all three)

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

The only third party that receives data is Anthropic, as the service that performs the field identification, using the user's own API key.

## Privacy policy URL

Host `store/privacy-policy.html` publicly (for example GitHub Pages) and paste its URL.

## Notes for the Edge certification team

- Requires an Anthropic API key to exercise the main feature. Provide a test key in "Notes for certification" if asked.
- Test page: any https checkout page with card fields. The fictional demo page used for screenshots is `store/demo/checkout.html`.
