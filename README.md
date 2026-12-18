# 時報 Lite

ニコニコ動画の視聴ページで、かつて存在した「定時の時報」と、プレーヤー上部の「マーキーエリア」を、**自分のブラウザ上だけで簡易的に再現する** Firefox 拡張機能です。

> ⚠️ **非公式のプロジェクトです。** ニコニコ動画および株式会社ドワンゴとは関係がありません。サーバー側には何も影響せず、自分のブラウザの表示だけを変えます。

## 機能

| 機能 | 内容 |
|---|---|
| 定時の時報 | 毎日 **0:00** と **2:00** に、再生中の動画を一時停止（＋暗転）して、プレーヤー直上に時報動画（544×56）を再生します。終わると再生を自動で再開します。一時停止中・停止中でも時報は出ますが、その場合は終了後も一時停止・停止のままにします。 |
| イベント時報 | 指定した日時に別の時報動画を再生します。時報はクリックで指定URLへ移動でき、直後にはメッセージを一度だけ表示します。複数のイベントを予約できます。 |
| ニュース／お知らせ | 時報以外の時間は、プレーヤー直上に「ニュース」「お知らせ」の見出しを表示します（静止表示・切替時のみスクロール、◀ ▶ ✕ ボタンつき）。 |
| 時報のON/OFF | アカウントページ（`https://account.nicovideo.jp/my/account`）に設定パネルが追加され、**0時・2時・イベント**を個別にON/OFFできます。 |
| ZenzaWatch対応（試験的） | ユーザースクリプト [ZenzaWatch](https://github.com/kphrx/ZenzaWatch) のプレーヤー上でも時報を表示できます。**既定はOFF**で、アカウント設定の「ZenzaWatch上でも時報を表示（試験的）」をONにすると有効になります。 |

## 動作環境

- **Firefox** 115 以上（動作確認済み: Firefox Developer Edition、Firefox 153.9.0 ESR［Windows 11］）
- **Chromium 系ブラウザ**（Chrome・Edge・Brave・Vivaldi など。Chromium 110 以上、Manifest V3）（動作確認済み: Google Chrome 159［Windows 11］で、時報の再生）
- **モバイル版ブラウザは非推奨**です。導入すると、非推奨である旨の警告画面を表示します（Android 17 の Firefox Nightly 164.0a1 と Vivaldi 8.3 で、警告画面の表示を確認済みです。時報などの機能の動作確認は、モバイルでは行っていません）
- 視聴ページ（`https://www.nicovideo.jp/watch/…`）で動作します

Firefox 版と Chromium 版は**同じバージョン番号**で扱い、配布物も**両方**用意します（`jihou-lite-firefox-<ver>.xpi` と `jihou-lite-chromium-<ver>.zip`）。

## インストール

### 試す（一時的な読み込み）

1. `about:debugging#/runtime/this-firefox` を開く
2. 「一時的なアドオンを読み込む…」で、このリポジトリの `manifest.json` を選ぶ

Firefox を閉じると消えます。コードや設定を変えたあとは「再読み込み」で反映できます。

### 常用する（`.xpi`）

署名のないアドオンを入れるには、Firefox Developer Edition などで `about:config` の `xpinstall.signatures.required` を `false` にする必要があります。

1. `jihou-lite-firefox-<ver>.xpi` を用意する（下記の「ビルド」で作れます）
2. `about:addons` → 歯車 → 「ファイルからアドオンをインストール…」で選ぶ
3. 入れ替えたあとは、Firefox を一度再起動する

### Chromium 系ブラウザ（Chrome・Edge・Brave など）

Chromium 版は Manifest V3 の**別パッケージ**です（バージョン番号は Firefox 版と同じです）。

1. `jihou-lite-chromium-<ver>.zip` を、任意のフォルダに**展開**する（`manifest.json` が直下に来ること）
2. `chrome://extensions`（Edge は `edge://extensions`）を開く
3. 右上の「デベロッパー モード」をオンにする
4. 「パッケージ化されていない拡張機能を読み込む」で、展開したフォルダを選ぶ

- ストアを使わず、フォルダを読み込む方式です。展開したフォルダは、削除・移動しないでください。
- ブラウザによっては、起動のたびに「デベロッパー モードの拡張機能を無効にしますか？」と表示されます。
- 設定や動画を変えたときは、フォルダ内のファイルを書き換えて、拡張機能の一覧で「更新」（再読み込み）してください。
- リポジトリ直下の `manifest.json` は Firefox 用です。Chromium では、直接読み込まず、`dist/chromium/`（ビルドで作成）か、zip を展開したフォルダを使ってください。
- Google Chrome 159（Windows 11）で、時報の再生を確認済みです。

### モバイル版ブラウザ（非推奨）

Android などのモバイル版ブラウザへの導入は、**非推奨**です。導入すると、非推奨である旨を示す警告画面を一度だけ表示します（アカウントページの設定パネルにも、同じ注意を表示します）。

- タブが裏に回る・画面が消灯するなどで、時報が鳴らない、遅れることがあります。
- パソコン向けの画面を前提にした作りのため、表示が崩れたり、動かなかったりすることがあります。
- 警告画面の表示は確認済みですが、時報などの機能の動作確認は行っておらず、動作の保証や対応は行いません。

### ビルド（Firefox 版・Chromium 版のパッケージを作る）

Python 3 があれば、次の1コマンドで両方を作れます（標準ライブラリのみ）。

```
python3 build.py
```

`dist/` に、`jihou-lite-firefox-<ver>.xpi`、`jihou-lite-chromium-<ver>.zip`、それぞれの展開済みフォルダ（`dist/firefox/`、`dist/chromium/`）ができます。`manifest.json`（Firefox）と `manifest.chromium.json`（Chromium）のバージョンが違うと、ビルドを中止します。

```
python3 build.py --only firefox     # Firefox 版だけ作る（--only chromium で Chromium 版だけ）
python3 build.py --strict           # 警告があればビルドを中止する
python3 build.py --clean            # dist/ を削除する
```

ビルドの前に、次を検査します。

- **エラー（ビルド中止）**: マニフェストが参照するファイル（`icons/` のアイコンなど）が足りない／`icons/`・`media/` フォルダが無い／バージョンが一致しない
- **警告**: `schedule.js` に書いた時報動画が `media/` に無い／`icons/` が空／同梱するテキストに使わない方針の語が含まれている

`icons/` と `media/` は、利用者が用意するフォルダです（リポジトリには含みません）。アイコンの名前は、マニフェストの `icons` に合わせて `icon-48.png`・`icon-64.png`・`icon-96.png` にしてください。

## 使い方

### 時報動画を用意する

`media/jihou0.mp4`（0時）と `media/jihou2.mp4`（2時）には、動作確認用の**仮の動画**が入っています。自分で用意した動画（544×56 推奨、H.264 の mp4 など）で同じ名前で差し替えてください。

> 📌 **動画の権利にご注意ください。** かつての時報動画など、権利者のいる動画を、このリポジトリにコミット・公開しないでください。`media/events/` は、`.gitignore` で既定では除外しています。

### 時報の時刻・イベントを設定する

[`schedule.js`](schedule.js) を編集します。

```js
// 定時の時報（毎日）
globalThis.JIHOU_SCHEDULE = [
  { id: "0000", hour: 0, minute: 0, file: "media/jihou0.mp4" },
  { id: "0200", hour: 2, minute: 0, file: "media/jihou2.mp4" },
];

// イベント時報（複数予約できます。定時と同じ分に重なったらイベントが優先）
globalThis.JIHOU_EVENTS = [
  {
    id: "example-event",
    at: "2026-12-25 19:00",          // 開始日時（パソコンのタイムゾーン）
    file: "media/events/example.mp4", // 時報動画
    url: "https://example.com/",      // 時報をクリックしたときのURL
    message: "【お知らせ】メッセージ",  // 時報の直後に、一度だけ表示する文（省略可）
  },
];
```

### 時報のON/OFF

アカウント設定ページの「ブラウザのプッシュ通知設定」の上に、「時報の表示設定」パネルが追加されます。スイッチは保存されるとすぐに視聴ページへ反映されます（再読み込み不要）。

### 動作テスト

視聴ページの開発者ツール（F12）のコンソールで実行します。

```js
document.dispatchEvent(new Event("jihou:0"))      // 0時の時報
document.dispatchEvent(new Event("jihou:2"))      // 2時の時報
document.dispatchEvent(new Event("jihou:event"))  // schedule.js の1番目のイベント
```

詳しい使い方・設定項目・トラブルシューティングは、[docs/MANUAL.md](docs/MANUAL.md) を参照してください。

## ファイル構成

```
.
├─ manifest.json            Firefox 版の定義（Manifest V2）
├─ manifest.chromium.json   Chromium 版の定義（Manifest V3）
├─ background.js   フィード取得、モバイル警告の表示（Firefox・Chromium 共通）
├─ warning.html    モバイル版での導入時に表示する警告画面（warning.js は閉じるボタン）
├─ build.py        両ブラウザ用パッケージのビルドスクリプト
├─ content.js      視聴ページでの表示・動作の本体
├─ account.js      アカウントページの設定パネル（時報のON/OFF）
├─ schedule.js     時報スケジュール・イベントの設定
├─ icons/          拡張機能のアイコン
├─ media/          時報動画（仮の動画が入っています）
└─ docs/MANUAL.md  マニュアル
```

## 権限とプライバシー

- 通信先は、ニュースとお知らせのフィード（`news.nicovideo.jp` / `blog.nicovideo.jp`）の**読み取りのみ**です。Firefox 版と Chromium 版で、要求する権限は同じです。
- ログイン情報、視聴履歴、コメント、アカウント情報などは、読み取ったり送信したりしません。
- 設定（時報のON/OFF、スキップした項目）は、ブラウザ内（`storage.local`）にだけ保存されます。

## 既知の制約

- 簡易的な再現であり、かつての表示とは細部が異なります。
- サイトの画面構成が更新されると、位置合わせなどが崩れる可能性があります。
- ニュースの切替秒数など、一部の値は推測で決めています。

## 制作について

このプロジェクトのコードとドキュメントは、Anthropic の AI アシスタント **Claude AI**（Claude）を用いて制作されました。動作確認と仕様の決定は、作者が行っています。

## ライセンス

現時点では定めていません。
