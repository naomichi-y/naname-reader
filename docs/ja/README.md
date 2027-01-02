# Naname Reader 仕様

Naname Reader は、RSS/Atom フィードの記事をまとめて読むための個人向けリーダーです。
このディレクトリには、機能ごとの仕様をまとめています。コードを変えたら、該当する文書も合わせて更新してください。
同じ内容の英語版が [../en/](../en/README.md) にあります。文書を直すときは、必ず両方を直します。

## 文書の一覧

| 文書 | 内容 |
|---|---|
| [home-search.md](home-search.md) | ホーム（タイル表示、AI のおすすめ）と、記事の検索 |
| [feeds.md](feeds.md) | フィードとカテゴリの登録・管理、記事の取り込み |
| [articles.md](articles.md) | 記事の一覧と閲覧、既読、ブックマーク、全文表示 |
| [display-language.md](display-language.md) | 表示言語（画面の文言の言語） |
| [theme.md](theme.md) | テーマ（画面の配色） |
| [translation.md](translation.md) | 翻訳の言語の設定と、記事の翻訳 |
| [summary.md](summary.md) | 記事の要約（LLM）と、LLM のモデルの設定 |
| [chat.md](chat.md) | 開いている記事についてのチャット（LLM）。記事ごとに保存する |
| [ask.md](ask.md) | 保存されているすべての記事への質問（LLM）。使った記事へのリンクを付けて答える |
| [recommendations.md](recommendations.md) | おすすめフィード（最近開いた記事をもとに、LLM がフィードを提案する） |
| [analytics.md](analytics.md) | アナリティクス（フィード・翻訳・AI 機能） |
| [operations.md](operations.md) | ログイン、環境変数、デプロイ、セキュリティ上の決まり |

## 構成

```
ブラウザ ── app (Node.js, 127.0.0.1:3100) ── SQLite (/data/naname-reader.db)
                                       ├─ 各サイトのフィード・元記事
                                       ├─ LLM（Amazon Bedrock のモデル、Anthropic の API の Claude、OpenAI の API のモデルのどれか。要約と、LLM での翻訳）
                                       └─ 翻訳エンジン（Google Cloud Translation、DeepL。選んだときだけ）
```

- `compose.yaml` で動かすのは `app` だけです。`127.0.0.1` で HTTP を待ち受けます。ドメインを付けて HTTPS で公開する部分は、このリポジトリの外です。
- `app` は Hono 製のサーバーで、API（`/api/...`）と、ビルド済みの画面（React + Vite の SPA）の両方を配信します。
- データは SQLite 1 ファイルで、Docker のボリューム `app_data` に置きます。

### ソースの場所

| パス | 役割 |
|---|---|
| `app/server/index.js` | 起動、画面の配信、定期実行の開始 |
| `app/server/api-feeds.js` | API: フィード、カテゴリ、OPML |
| `app/server/api-articles.js` | API: 記事、ホーム、検索、ブックマーク、最近読んだ記事 |
| `app/server/api-ai.js` | API: 要約、チャット、「AI に質問」、翻訳、おすすめ、利用量、保存済みの訳・要約・チャットの削除 |
| `app/server/api-settings.js` | API: 設定、モデルの一覧、接続テスト |
| `app/server/db.js` | テーブルの定義と、列を足すときの移行処理 |
| `app/server/feeds.js` | フィードの発見・取得・記事の保存 |
| `app/server/fulltext.js` | 本文を取るために、元記事のページを取得する |
| `app/server/parse.js`、`parse-worker.js`、`parse-tasks.js` | フィード、ページ、OPML のファイルを、時間とメモリの上限を付けてワーカースレッドで解析する（[operations.md](operations.md)） |
| `app/server/split-html.js` | 翻訳のための本文の分割（ワーカーで動く） |
| `app/server/limits.js` | URL、タイトル、著者、カテゴリ名の長さの上限 |
| `app/server/thumbnails.js` / `favicons.js` | サムネイルとフィードのアイコンの補完 |
| `app/server/html-tags.js` | 取ってきたページから、1 種類のタグを 1 回の走査で探す（上の 2 つと、サイトのフィードを探す処理が使う） |
| `app/server/cleanup.js` | 古い記事と使用量の記録の整理 |
| `app/server/opml.js` | OPML の読み取りと書き出し |
| `app/server/translate.js` | 翻訳エンジンの選択、使用量の記録と集計 |
| `app/server/translate-llm.js`、`translate-google.js`、`translate-deepl.js` | 翻訳エンジンごとの呼び出し |
| `app/server/llm-client.js` | LLM（Amazon Bedrock、Anthropic の API、OpenAI の API）のクライアント。要約、LLM での翻訳、チャット（回答をストリームで受け取る）で共有。Bedrock は、モデルに合わせて Messages API の形か Converse API で呼ぶ。モデルの一覧も、ここで Bedrock と Anthropic の API から取る |
| `app/server/connection-test.js` | 設定の「テスト」（LLM のモデルと翻訳エンジンを、実際に 1 回呼んで確かめる） |
| `app/server/settings.js` | 画面で変えられる設定（表示言語、翻訳の言語、翻訳エンジン、LLM のモデル、ホームの期間、ホームから外したカテゴリ、おすすめフィードに使う記事の数、記事を残す期間） |
| `app/server/i18n.js`、`app/server/locales/` | サーバーが返す文。メッセージ ID ごとに、言語ごとの表（`en.js`、`ja.js`）で持つ |
| `app/server/pricing.js` | 概算額の単価（AWS の料金表から取る。Google Cloud Translation と DeepL は固定の値） |
| `app/server/summarize.js` | LLM での要約と使用量の記録 |
| `app/server/chat.js` | 記事のチャット。LLM へのストリーミングでの質問、会話の保存、使用量の記録 |
| `app/server/ask.js` | 「AI に質問」。検索語、検索、LLM への質問、会話の保存 |
| `app/server/recommend.js` | おすすめフィード。LLM への依頼、提案されたフィードの確認、結果の保存 |
| `app/server/recommend-articles.js` | ホームの AI のおすすめ。送る未読の記事の選択、LLM への依頼、結果の保存 |
| `app/server/llm-usage.js` | LLM の呼び出しの記録 |
| `app/server/auth.js` | ログイン（ID とパスワード、パスキー） |
| `app/server/auth-page.js` | サーバーが作るページ（ログインなど）の見た目 |
| `app/server/reset-account.js` | アカウントを消すコマンド（パスワードを忘れたとき） |
| `app/server/net.js` | 外部 URL を安全に取得する共通処理 |
| `app/server/sanitize.js` | 取り込んだ HTML の無害化 |
| `app/web/src/App.jsx` | アプリの全体: 表示中の場所、データの読み込みと更新 |
| `app/web/src/sidebar.jsx`、`app/web/src/feed-sorting.js` | サイドバーと、フィードとカテゴリの並べ替え |
| `app/web/src/article-list.jsx`、`app/web/src/article-preview.jsx`、`app/web/src/reader-dialog.jsx` | 記事の一覧、プレビュー、全文のダイアログ |
| `app/web/src/panes.jsx`、`app/web/src/article-actions.jsx` | 原文と翻訳のペインと、記事のボタン（要約、ブックマークなど）。プレビューとダイアログで共有する |
| `app/web/src/chat.jsx` | 記事についてのチャット |
| `app/web/src/ask.jsx` | AI に質問 |
| `app/web/src/home.jsx` | ホーム、AI のおすすめ、検索結果 |
| `app/web/src/recommendations.jsx` | おすすめフィード |
| `app/web/src/analytics.jsx` | アナリティクス |
| `app/web/src/settings.jsx`、`app/web/src/general-settings.jsx`、`app/web/src/account.jsx` | 設定: タブとフィード、全般、アカウント |
| `app/web/src/feed-dialogs.jsx` | フィードの追加と編集のダイアログ |
| `app/web/src/ui.jsx`、`app/web/src/icons.jsx` | 画面で共有する部品とアイコン |
| `app/web/src/store.js`、`app/web/src/language.js`、`app/web/src/format.js` | 画面で共有する状態、翻訳の言語の設定、値の書式 |
| `app/web/src/routes.js` | 表示中の場所と URL の対応（組み立てと解釈） |
| `app/web/src/api.js` | 画面から API を呼ぶ関数 |
| `app/web/src/i18n.js`、`app/web/src/locales/` | 画面の文言。メッセージ ID ごとに、言語ごとの表（`en.js`、`ja.js`）で持つ |
| `app/web/src/styles.css` | スタイル |
| `app/test/` | テスト（下の「テスト」を参照） |
| `app/e2e/` | E2E テスト（Playwright。下の「E2E テスト」を参照） |

## 画面と URL

画面は 1 ページのアプリで、表示中の場所を URL のパスで表します。再読み込みや「戻る」で同じ場所に戻れます。

| URL | 画面 |
|---|---|
| `/` | ホーム |
| `/recommended` | ホームの AI のおすすめ |
| `/search/<検索語>` | 検索結果。検索語が「.」「..」のように点だけのときは `/search?q=<検索語>`（パスに入れると、ブラウザが上の階層として解釈して消すため） |
| `/feeds` | すべての記事 |
| `/feeds/<フィード ID>` | フィードの記事 |
| `/categories/<カテゴリ ID>`、`/categories/none` | カテゴリの記事（`none` は未分類） |
| `/bookmarks` | ブックマーク |
| `/history` | 最近読んだ記事 |
| `/ask` | AI に質問 |
| `/recommendations` | おすすめフィード |
| `/analytics`、`/analytics/translate`、`/analytics/summary` | アナリティクス（フィード・翻訳・AI 機能） |
| `/settings`、`/settings/feeds`、`/settings/account` | 設定（全般・フィード・アカウント。タブはこの順で、最初に開くのは全般） |

- 記事の一覧では、開いている記事があると末尾に `/articles/<記事 ID>` が付きます（例: `/feeds/articles/12`）。
- ホーム、AI のおすすめ、検索結果、「AI に質問」では、タイル（または出典の記事）の全文モーダルを開いているあいだ、同じものが付きます（`/articles/12`、`/recommended/articles/12`、`/ask/articles/12`、`/search/<検索語>/articles/12`。点だけの検索語では `/search?q=<検索語>&article=12`）。この URL を開くと、タイルの並びの上にその記事のモーダルが開きます（[home-search.md](home-search.md) の「タイル」）。
- `/articles/<記事 ID>` は、以前は「すべての記事」の記事の URL でした。今はホームの上に記事を開きます。
- X の機能はなくしました。以前の `/x…` は「すべての記事」、`/settings/x` は設定の「全般」、`/analytics/feeds` はアナリティクスの「フィード」として開きます。

## サイドバー

上から順に、ロゴ（押すとホーム）、検索の入力欄、ホーム、すべての記事、ブックマーク、最近読んだ記事、「AI に質問」とおすすめフィード（どちらも LLM のモデルを選んでいるあいだだけ。[recommendations.md](recommendations.md)）、カテゴリとフィードが並びます。
フッターには「すべて更新」、「＋ フィードを追加」（どの画面からでもフィードの追加ダイアログを開き、カテゴリを開いているときはそのカテゴリを選んだ状態にします。登録が終わると、そのフィードを開きます。[feeds.md](feeds.md)）、アカウントのメニュー（アナリティクス、設定、キーボードショートカット、ログアウト）があります。アカウントのメニューのボタンには、プロフィールアイコンを表示し、登録していなければ ID の頭文字を表示します（[operations.md](operations.md)）。

- フィードとカテゴリは、ドラッグで並べ替えられます。フィードを別のカテゴリの上に落とすと、そのカテゴリへ移ります。
- キーボードでは、行にフォーカスを置いて Alt + ↑ / ↓ を押すと、同じまとまりの中（フィードは同じカテゴリの中、カテゴリはカテゴリどうし）を 1 つ動かせます。別のカテゴリへの移動は、フィードの編集で行います。
- カテゴリは、カテゴリ名をつかんで、別のカテゴリのまとまり（カテゴリ名と中のフィード）のどこかに落とします。下から持ってきたときはそのカテゴリの前、上から持ってきたときは後ろに入ります（隣のカテゴリに重ねると入れ替わります）。落とす先のまとまりに色が付き、入る側に線が出ます。「未分類」は常に末尾で、その上に落とすと未分類の直前に入ります。
- ドラッグ中にサイドバーの上下の端へ近づけると、一覧が自動でスクロールします。
- 並べ替えていないものは、並べ替えたものの後ろに名前順で並びます。
- フィードのあるカテゴリには、名前の前に、そのカテゴリを折りたたむ（中のフィードを隠す）・開くボタンがあります。カテゴリの行は未読数とともに残り、フィードを落とす先にもなります。どのカテゴリを折りたたんでいるかはブラウザに保存するので、ブラウザごとに別で、最初はすべて開いています。折りたたんだカテゴリの中のフィードを開いているときは、そのカテゴリの行を開いている場所として示します。フィードがなくなったカテゴリ（削除した、最後のフィードが出ていった）の状態は忘れるので、あとで入ったフィードが隠れることはありません。そのとき開いていなかったブラウザは、次にフィードを読み込んだときに忘れます。
- フィードやカテゴリの行にポインタを載せると、その名前の全体（長い名前は行の中では途中で切れます）と、次の行に並べ替えの案内が出ます。「未分類」は並べ替えられないので、名前だけが出ます。
- 画面幅が 1100px 以下ではサイドバーは引き出し式になり、☰ ボタンで開きます。720px 以下では、記事の一覧とプレビューを切り替えて表示します。

## 読み込み中の表示

| まだ届いていないもの | 表示 |
|---|---|
| 画面の内容 | 「読み込み中…」。0.3 秒たっても届かないときだけ出します（記事の一覧は空白のままです。読み込みに失敗したときも同じです）。それより早く終わる読み込みでは、一瞬ちらつくだけなので出しません |
| フィード | フィードによって変わる文言は出しません。フィードや記事がないという案内は出さず、フィードとカテゴリの見出しは名前がわかるまで空白にします（その名前で確認する「すべて既読」も、それまで押せません） |
| 設定 | LLM のモデルによって変わるもの（サイドバーの「AI に質問」と「おすすめフィード」、ホームのタブ）は、場所だけを空けておきます。下にあるものが動かないようにするためです。モデルを選んでいなければ、その場所は詰めます |

## 通知

画面の中に出す場所がない操作の結果（フィードを追加した、OPML ファイルを取り込んだ、リクエストが失敗した）は、画面の下の中央に通知として出します（狭い画面でチャットのパネルを開いているあいだは、パネルが下を占めるため上に出します）。出るのは一度に 1 つで、新しいものが出ると置き換わります。モーダルのダイアログ（全文モーダル、フィードの追加や編集）を開いているあいだは、通知をそのダイアログの中に出します。そのあいだは画面のほかの部分を押せないためです。ダイアログを閉じると、残っている通知は画面のほうへ戻ります。

| 種類 | 消え方 |
|---|---|
| 結果（エラー以外） | 5 秒たつと消えます。押しても消えます |
| エラー | 押すまで消えません（× ボタンが付きます）。長い理由を最後まで読めるようにするためです。内容が当てはまらなくなったときにも消えます。別の画面や一覧を開いたとき、「未読のみ」を切り替えたとき、同じ操作（サーバーへの同じリクエスト。その記事のブックマーク、「さらに読み込む」、設定の保存など）があとで成功したときです。記事を開いたときに既読にする処理の失敗は、別の画面を開いたあとには出しません。アラートとして読み上げられます |

## テスト

仕様をテストとして `app/test/` に置いています。走らせ方はリポジトリ直下の `README.md` にあります。

| ファイル | 確かめていること | 対応する文書 |
|---|---|---|
| `routes.test.js` | 画面と URL の対応 | この文書の「画面と URL」 |
| `api.test.js` | API 全体（一覧、絞り込み、ホーム、検索、カテゴリ、並び順、OPML、表示言語、翻訳の言語、翻訳エンジン、LLM のモデル、保存済みの訳・要約・チャットの削除、記事のチャット（保存済みの会話、断る質問）、記事が既読になった方法、最近読んだ記事、おすすめフィードなど） | 各文書の「API」 |
| `feeds.test.js` | フィードの発見、記事の取り込み、タイトル、変わっていないフィード（`304`）、失敗したときの動きと待ち時間 | [feeds.md](feeds.md) |
| `thumbnails-favicons.test.js` | サムネイルとアイコンの探し方 | [feeds.md](feeds.md) |
| `db.test.js` | 新しい環境は LLM のモデルも翻訳エンジンも選ばれていない状態で始まり、すでにフィードのある環境は以前の初めの値を引き継ぐこと。プロフィールアイコンより前に作ったアカウントが残ること。既読にした方法を記録する前に既読だった記事を、「1 件ずつ」と「すべて既読にする」に分けること。質問に ID が付く前に保存した「AI に質問」の会話が残ること | [operations.md](operations.md)、[summary.md](summary.md)、[translation.md](translation.md)、[articles.md](articles.md)、[ask.md](ask.md) |
| `cleanup.test.js` | 古い記事と使用量の記録を消す条件、フィードの容量と消した記事の記録の上限、消した記事を取り込み直さないこと | [operations.md](operations.md) |
| `opml.test.js` | OPML の読み取りと書き出し（並び順、エスケープ、書き出したファイルを読み戻せること） | [feeds.md](feeds.md) |
| `translate.test.js` | 翻訳エンジンの選び方とエンジンごとの送り方、訳す先の言語、元の言語の自動判定、分割して送る決まり、途中までの訳の受け渡し、使用量の記録と概算額 | [translation.md](translation.md) |
| `summarize.test.js` | LLM のモデルと提供元の選び方、Bedrock、Anthropic、OpenAI のモデルの一覧の取得、Bedrock（Messages API の形、Converse API）と Anthropic の API、OpenAI の API に送る内容、断られたときの扱い、使用量の記録 | [summary.md](summary.md) |
| `chat.test.js` | 記事のチャット。Bedrock（Messages API の形、Converse API）、Anthropic の API、OpenAI の API にストリームで送る内容、質問と一緒に送る会話、会話の保存、保存しない回答（途中で切れた、断られた、空）、使用量の記録、記事と一緒の削除 | [chat.md](chat.md) |
| `ask.test.js` | 「AI に質問」。2 回の呼び出し、検索（順番、短い語、日本語、期間）、抜粋、一緒に送る会話、保存する出典、LLM を呼ばない条件、失敗、使用量の記録 | [ask.md](ask.md) |
| `recommend.test.js` | おすすめフィード。送る記事とフィード、提案されたフィードの確認、非表示のフィード、LLM を呼ばない条件、失敗、使用量の記録 | [recommendations.md](recommendations.md) |
| `recommend-articles.test.js` | ホームの AI のおすすめ。送る記事、回答の読み取り、サマリー、保存した記事のうち出すもの、LLM を呼ばない条件、失敗、使用量の記録 | [home-search.md](home-search.md) |
| `connection-test.test.js` | 設定の「テスト」が返す結果と失敗の理由、使用量への記録 | [summary.md](summary.md)、[translation.md](translation.md) |
| `pricing.test.js` | 料金表から単価を取る決まり、取れないときの既定値 | [analytics.md](analytics.md) |
| `i18n.test.js` | 言語の表にない ID、使われていない ID、表どうしの食い違い、表示言語の設定 | [display-language.md](display-language.md) |
| `auth-password.test.js` | ログイン（未ログインの扱い、セットアップのコード、登録、Cookie の検証、戻り先、総当たりへの対策、ID とパスワードの変更、プロフィールアイコン、アカウントの消去、設定不足） | [operations.md](operations.md) |
| `no-login.test.js` | ログインなしで開く設定（`NO_LOGIN_HOSTS`）。対象のホスト、プロキシ経由のリクエスト、ほかのサイトからのリクエスト、アカウントにはログインが必要なままであること | [operations.md](operations.md) |
| `passkey.test.js` | パスキー（登録と検証、ログイン、応答の使い回しの拒否、本人確認の必須、上限、名前の変更、削除）。端末の代わりに、テストの中で鍵を作って署名する | [operations.md](operations.md) |
| `parse.test.js` | 時間がかかりすぎる文書を、サーバーを止めずにあきらめること、そのあとの文書を読めること、記事が長くなりすぎるフィードを断ること | [operations.md](operations.md) |
| `net.test.js` | 外部 URL の取得（内部ネットワークの拒否、リダイレクト、上限） | [operations.md](operations.md) |
| `sanitize.test.js` | 取り込んだ HTML の無害化 | [operations.md](operations.md) |

- Node.js 標準のテストランナーで動きます。追加のパッケージは使いません。
- 一時ディレクトリにデータベースを作ります。稼働中のデータには触れません。
- 外部への通信（各サイト、Amazon Bedrock、Anthropic、OpenAI、Google、DeepL）はすべて差し替えてあり、ネットワークには出ません。
- API のテストは、サーバーを実際に起動して確かめます。起動直後の自動取得を待つので、全体で 10 秒ほどかかります。
- サーバー側の処理と、URL の対応だけを対象にしています。画面の操作は、次の E2E テストで確かめます。
- テスト名は、仕様の文をそのまま書いています。仕様を変えたら、対応するテストも直してください。

### E2E テスト

画面を実際のブラウザ（Chromium）で操作して確かめるテストを `app/e2e/` に置いています。Playwright で動き、走らせ方はリポジトリ直下の `README.md` にあります。

| ファイル | 確かめていること | 対応する文書 |
|---|---|---|
| `sidebar-sort.spec.js` | サイドバーの並べ替え（カテゴリ、フィード、カテゴリへの移動、ドラッグ中の自動スクロール、キーボードでの並べ替え）、カテゴリの折りたたみ | この文書の「サイドバー」 |
| `reading.spec.js` | ホーム、カテゴリ・フィードの一覧、記事を開く、全文モーダルのフィード名・著者・公開日時の行、既読、ブックマーク、「最近読んだ記事」、検索、URL、タイルの全文モーダルの URL（開く、再読み込み、もうない記事）と、開いているときのブラウザの「戻る」、一覧の末尾での `j`、通知、サイドバーでの名前の全体、キーボードショートカットの一覧、サイドバーの「＋ フィードを追加」（登録したフィードを開くこと、途中で閉じたダイアログ、登録中の「戻る」） | [articles.md](articles.md)、[home-search.md](home-search.md)、[feeds.md](feeds.md) |
| `settings.spec.js` | 設定ページでのカテゴリとフィードの追加・変更・削除、OPML のエクスポートのダウンロード。プロフィールアイコンの登録と削除、保存済みの訳と要約の削除 | [feeds.md](feeds.md)、[operations.md](operations.md)、[translation.md](translation.md) |
| `split.spec.js` | 上下 2 ペインの分け方の変更、「訳も表示」を別の記事に引き継がないこと、訳のペインの閉じるボタン、途中までの訳に出す案内 | [translation.md](translation.md) |
| `translation-only.spec.js` | 「訳だけを表示」。原文を隠すこと、次の記事と読み込み直しのあとも選んだままであること、読んでいる位置、全文のダイアログ、翻訳中と失敗したとき、本文のない記事、キーボードのフォーカス、翻訳の言語として印を付ける範囲、狭い画面 | [translation.md](translation.md) |
| `translate-progress.spec.js` | 訳をできた分から表示すること（プレビューと全文のダイアログ）。タイトルとそこまでの段落、その間の 2 つのペインのスクロール、途中での失敗と接続の切断、「訳だけを表示」のときの読んでいる位置 | [translation.md](translation.md) |
| `llm-choice.spec.js` | 何も選んでいないあいだは要約と翻訳のアイコンを出さないこと、設定でモデルとエンジンを選ぶと出ること。使えなくなったモデルの表示、全般タブの選択肢の並び | [summary.md](summary.md)、[translation.md](translation.md) |
| `chat.spec.js` | 記事のチャット。プレビューと全文のダイアログのアイコンとパネル、保存済みの会話、次の記事でも開いたままであること、ドラッグでのパネルの移動、質問の送信と回答または失敗の表示、LLM のモデルを選んでいないあいだはアイコンを出さないこと、設定での保存済みのチャットの削除、狭い画面。回答の作成中にパネルを閉じて開き直したとき、接続が切れたとき、フォーカスとショートカット、上へのスクロール、日本語入力の確定の Enter | [chat.md](chat.md) |
| `ask.spec.js` | 「AI に質問」。保存済みの会話、出典の記事の題名、出典の記事を開く（URL、再読み込み、「戻る」）、質問の送信と回答または失敗の表示、回答の作成中にほかの画面を開いたとき、消去、LLM のモデルを選んでいないとき、狭い画面 | [ask.md](ask.md) |
| `recommendations.spec.js` | おすすめフィードの画面。保存してある結果、「追加」、非表示と解除、押せない検索ボタン、LLM のモデルを選んでいないときの画面、狭い画面 | [recommendations.md](recommendations.md) |
| `home-recommended.spec.js` | ホームの AI のおすすめ。タブと URL、保存してある結果とそのサマリー、選ぶ操作、押せないボタン、LLM のモデルを選んでいないとき、狭い画面 | [home-search.md](home-search.md) |
| `loading.spec.js` | フィード、設定、一覧、記事が届く前の表示。あとで違うとわかる文言を一瞬も出さないこと、短い読み込みで「読み込み中…」を出さないこと | この文書の「読み込み中の表示」 |
| `display-language.spec.js` | 表示言語を変えると画面の文言が切り替わること | [display-language.md](display-language.md) |
| `theme.spec.js` | 色見本からテーマを選ぶとその場で配色が切り替わり、読み込み直しても残ること | [theme.md](theme.md) |
| `narrow.spec.js` | 狭い画面での引き出し式のサイドバー、一覧とプレビューの切り替え、前後の記事を開くボタン、アナリティクスの表、390px でどの画面も横にスクロールしないこと（すべての画面を開きます。画面を足したら、その一覧に加えます） | この文書の「サイドバー」、[articles.md](articles.md)、[analytics.md](analytics.md) |
| `auth-password.spec.js` | セットアップ、ログイン、ログアウト、ID とパスワードの変更（アカウントのない状態でサーバーを起動し、ログに出たコードで登録する）。パスキーの登録、ログイン、名前の変更、削除（ブラウザに仮想の認証器を付け、`localhost` で開く） | [operations.md](operations.md) |
| `no-login.spec.js` | ログインなしで開くこと。セットアップとログインの画面、「ログアウト」、「アカウント」タブを出さないこと、一覧にないホストではログインを求めること | [operations.md](operations.md) |
| `server.spec.js` | 選んだポートが起動までのあいだに使われたとき、テスト用のサーバーが別のポートで起動すること | — |
| `fixtures.js` | 共通の準備（データ、ログイン済みのページ） | — |
| `server.js` | 空いているポートでテスト用のサーバーを起動する | — |

| 項目 | 決まり |
|---|---|
| サーバーとデータ | テストごとにサーバーを起動し、一時ディレクトリのデータベースに同じデータを入れる。テスト同士は影響しない |
| ログイン | テスト用のアカウントをデータベースに入れ、署名付きの Cookie を直接入れる |
| 外部への通信 | フィードの URL は内部アドレスにして、取得が必ず拒否されるようにする |
| LLM のモデルと翻訳エンジン | データの中で、Amazon Bedrock の Claude Sonnet 5.6 と LLM を選んでおく（`chooseLlm`）。アイコンを出すため |
| 翻訳・要約・チャット・おすすめフィード・AI のおすすめ | 呼ばない。画面が API（`…/translate`、`…/summarize`、`POST …/chat`、`POST /api/ask`、`POST /api/recommendations`、`POST /api/home/recommended`）を呼ぼうとしたら、そのテストを失敗にする（課金を避けるため）。`chat.spec.js` は `POST …/chat` にブラウザの中で応答するので、質問はサーバーに届かない。`ask.spec.js` も `POST /api/ask` に、`translate-progress.spec.js` も `…/translate` に同じようにする |
| 画面の幅 | 1280px（サイドバーが常に出る幅）。狭い画面のテストだけ 390px |

- 画面の操作や文言を変えたら、対応する E2E テストも直してください。
- プルリクエストでは、GitHub Actions（`.github/workflows/test.yml`）が単体テストと E2E テストの両方を走らせます。
- ワークフロー（これと、イメージを公開する `publish.yml`。[operations.md](operations.md)）が使うアクションは、ロックファイル `.github/workflows/actions.lock` でコミットに固定しています。手で編集しません。`uses:` の行を追加、削除、またはバージョンアップしたときは、リポジトリのルートで `gh actions-lock` を実行し（最初に一度 `gh extension install github/gh-actions-lock` で入れます）、ワークフローとロックファイルを一緒にコミットします。`gh actions-lock --verify` で、ロックファイルが最新かどうかを確かめられます。プルリクエストごとに、`Verify actions.lock` ジョブが同じ確認をします。単体テストと E2E テストは、この確認が通ってから始まります。アクションに新しいバージョンが出ると、Dependabot（`.github/dependabot.yml`）が週に 1 回プルリクエストを作り、その中でロックファイルも更新します。
- 入れるデータの「Engineering」は、フィードを 40 件にして 1 画面に収まらない長さにしています（`ENGINEERING_FEEDS`）。落とす先が画面の外にある並べ替えを確かめるためです。

- テストごとにサーバーを起動し、一時ディレクトリのデータベースに決まったデータを入れます。稼働中のアプリとデータには触れません。
- ログインは、署名付きの Cookie を直接入れて済ませます。ただし `auth-password.spec.js` だけは、セットアップとログインの画面を実際に操作します（ブラウザが付けるヘッダーに左右される処理を確かめるため）。
- 翻訳と要約の API は呼びません。画面が呼ぼうとした場合は、そのテストを失敗にします。
- 失敗したテストの記録（trace）は、コンテナの中に出て、終わると消えます。手元に残すときは、走らせるコマンドに `-v "$PWD/e2e-results":/out -e E2E_OUTPUT_DIR=/out` を足します（`e2e-results/` に出ます）。
- Playwright のイメージのバージョンは、`app/package.json` の `@playwright/test` と同じにします。上げるときは、`app/package.json`、`.github/workflows/test.yml`、`README.md` のコマンドの 3 か所を変えます。
- CI（GitHub Actions）は外部のサービスに接続しないので、シークレットの設定は要りません。E2E テストが失敗したときは、記録が `e2e-results` という成果物として 7 日間残ります。

### 画面キャプチャ

`README.md` には、`docs/images/` の 3 本のアニメーションを載せています。動いているアプリの画面を、テーマを Midnight にして、手で撮ったものです。表示言語は英語、翻訳の言語は日本語です。差し替えるときは、同じファイル名で保存します。

| ファイル | 画面 |
|---|---|
| `screenshot-chat.gif` | アニメーション。プレビューで開いた記事のチャットを開き、質問を送り、回答が書かれていく様子を出す |
| `screenshot-summary.gif` | アニメーション。ホームから記事を全文ダイアログで開き、要約を作る |
| `screenshot-translation.gif` | アニメーション。フィードを選び、記事を全文ダイアログで開き、原文の下に日本語訳を出す |

## 用語

| 用語 | 意味 |
|---|---|
| フィード | 記事の配信元（RSS/Atom） |
| 記事 | フィードから取り込んだ 1 本 |
| カテゴリ | フィードをまとめる分類。どこにも入れていないフィードは「未分類」 |
