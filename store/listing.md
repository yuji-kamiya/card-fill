# Store listing — Card Fill 1.1.0

Paste these into the Chrome Web Store Developer Dashboard and Microsoft Partner Center (Edge Add-ons).

- Category: Productivity (Chrome) / Productivity (Edge)
- Language: Japanese (primary), English
- Icon: `src/icons/icon128.png`
- Screenshots (1280×800): `store/assets/screenshot-ja-{1,2,3}.png`, `store/assets/screenshot-en-{1,2,3}.png`
- Small promo tile (440×280): `store/assets/promo-small-ja.png`, `store/assets/promo-small-en.png`
- Upload package: `release/card-fill-1.1.0.zip` (`npm run package`)

---

## 日本語

**名前**
Card Fill

**概要** 132文字以内
4分割の番号欄や月・年のプルダウンなど、自動入力が効かない決済フォームに、保存済みのカードをまとめて入力します。

**説明**
ブラウザの自動入力がうまく働かない決済フォームに、カード情報を入力する拡張機能です。

カード番号が4つの欄に分かれている、有効期限が「/20」付きのプルダウンになっている、といった独自のフォームでも、AnthropicのClaudeかOpenAIのGPTが欄の意味を判定し、正しい場所に正しい形式で入力します。

使い方

1. 決済ページでツールバーのCard Fillを押す。Alt+Shift+Fでも開けます
2. カード番号欄で、ブラウザに保存済みのカードを選ぶ
3. 「入力」を押す

特長

- ページの右上に小さなフォームが出るだけ。タブの切り替えは不要です
- 4分割の番号欄、プルダウン、2桁・4桁の年など、フォームの形式に合わせて入力します
- 日本語と英語、ダークモードに対応しています

プライバシー

- カード番号・有効期限・セキュリティコード・名義は、外部のAIサービスを含め、一切送信しません。入力は端末の中だけで行います
- 外部のAIサービスであるAnthropicやOpenAIに送るのは、ラベルや属性など入力欄の説明と、ホスト名だけです
- カード情報は保存しません。「記憶する」を選んだ場合のみ、ブラウザを閉じるまでメモリに保持します。セキュリティコードを記憶することはありません
- httpsのページでのみ動作します。非表示の入力欄や画面の外に置かれた入力欄は、入力の対象から外します

ご利用には、ご自身のAnthropicまたはOpenAIのAPIキーが必要です。APIの利用料金は、ご自身のアカウントに請求されます。使うモデルは設定で選べます。

---

## English

**Name**
Card Fill

**Summary (≤132 characters)**
Fills your saved card into checkout forms that browser autofill can't handle, such as split number boxes and month/year menus.

**Description**
Card Fill puts your card into checkout forms where browser autofill falls short.

When a site splits the card number across four boxes, or uses its own month and year menus, Anthropic's Claude or OpenAI's GPT works out what each field is for, and Card Fill enters the right value in the right format.

How to use

1. On the checkout page, click Card Fill in the toolbar (or press Alt+Shift+F)
2. Pick a saved card from your browser's suggestions in the card number field
3. Click Fill

Highlights

- A small form appears on top of the page. No tab switching
- Handles split number boxes, dropdowns, and 2- or 4-digit years
- English and Japanese. Dark mode

Privacy

- Your card number, expiry, security code and name are never sent anywhere, including to the AI service. Filling happens on your device
- Only a description of the form (field labels and attributes) and hostnames are sent to the AI service (Anthropic or OpenAI)
- Card details are not stored. With "Remember" on, they stay in memory until the browser closes (never the security code)
- Works only on https pages, and skips hidden and off-screen fields

Requires your own Anthropic or OpenAI API key. API usage is billed to your own account. Choose the model in Settings.
