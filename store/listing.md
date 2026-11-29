# Store listing — Card Fill 1.0.0

Paste these into the Chrome Web Store Developer Dashboard and Microsoft Partner Center (Edge Add-ons).

- Category: Productivity (Chrome) / Productivity (Edge)
- Language: Japanese (primary), English
- Icon: `src/icons/icon128.png`
- Screenshots (1280×800): `store/assets/screenshot-ja-{1,2,3}.png`, `store/assets/screenshot-en-{1,2,3}.png`
- Small promo tile (440×280): `store/assets/promo-small-ja.png`, `store/assets/promo-small-en.png`
- Upload package: `release/card-fill-1.0.0.zip` (`npm run package`)

---

## 日本語

**名前**
Card Fill

**概要(132 文字以内)**
自動入力が効かない決済フォーム(4分割の番号欄、月・年のプルダウンなど)に、保存済みカードをまとめて入力します。

**説明**
ブラウザの自動入力がうまく働かない決済フォームに、カード情報を入力する拡張機能です。

カード番号が4つの欄に分かれている、有効期限が「/20」付きのプルダウンになっている、といった独自のフォームでも、Claude(Anthropic の AI)が欄の意味を判定し、正しい場所に正しい形式で入力します。

使い方
1. 決済ページでツールバーの Card Fill を押す(Alt+Shift+F でも開けます)
2. カード番号欄から、ブラウザに保存済みのカードを選ぶ
3. 「入力」を押す

特長
・ページの右上に小さなフォームが出るだけ。タブの切り替えは不要
・4分割の番号欄、プルダウン、2桁/4桁の年など、フォームの形式に合わせて入力
・日本語と英語に対応。ダークモード対応

プライバシー
・カード番号、有効期限、セキュリティコード、名義は、Anthropic を含むどこにも送信しません。入力は端末の中だけで行います
・Anthropic に送るのは、入力欄のラベルや属性などのフォームの説明と、ホスト名だけです
・カード情報は保存しません。「記憶する」を選んだ場合のみ、ブラウザを閉じるまでメモリに保持します(セキュリティコードは記憶しません)
・https のページでのみ動作します。画面に見えない入力欄には入力しません

ご利用には、ご自身の Anthropic API キーが必要です(API の利用料金はご自身の Anthropic アカウントに請求されます)。

---

## English

**Name**
Card Fill

**Summary (≤132 characters)**
Fills your saved card into checkout forms that browser autofill can't handle, such as split number boxes and month/year menus.

**Description**
Card Fill puts your card into checkout forms where browser autofill falls short.

When a site splits the card number across four boxes, or uses its own month and year menus, Claude (Anthropic's AI) works out what each field is for, and Card Fill enters the right value in the right format.

How to use
1. On the checkout page, click Card Fill in the toolbar (or press Alt+Shift+F)
2. Pick a saved card from your browser's suggestions in the card number field
3. Click Fill

Highlights
- A small form appears on top of the page. No tab switching
- Handles split number boxes, dropdowns, and 2- or 4-digit years
- English and Japanese. Dark mode

Privacy
- Your card number, expiry, security code and name are never sent anywhere, including to Anthropic. Filling happens on your device
- Only a description of the form (field labels and attributes) and hostnames are sent to Anthropic
- Card details are not stored. With "Remember" on, they stay in memory until the browser closes (never the security code)
- Works only on https pages, and never fills fields you can't see

Requires your own Anthropic API key. API usage is billed to your Anthropic account.
