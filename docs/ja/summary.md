# 記事の要約

記事を LLM（Amazon Bedrock のモデル、Anthropic の API の Claude、OpenAI の API のモデルのどれか）で、翻訳の言語（[translation.md](translation.md)。初めは日本語）に要約します。

## 使い方

「要約」のアイコンを押します（アイコンは、LLM のモデルを選んでいるあいだだけ出ます。下の「LLM のモデル」）。タイトルの下に要約の枠が開き、もう一度押すと閉じます。アイコンは次の 2 か所にあります。

| 画面 | 場所 |
|---|---|
| 記事のプレビュー | タイトルの下 |
| 元記事の全文のモーダル（プレビューの「拡大」、ホームと検索のタイル） | 上部の右 |

同じ記事のプレビューとモーダルは、同じ要約を使います。

| 項目 | 仕様 |
|---|---|
| 作るタイミング | アイコンを押したときだけ。記事を開いただけでは作らない（押した分だけ課金されるため） |
| 対象 | すべての記事。何語の記事でも、翻訳の言語で要約する |
| 保存 | 一度作った要約は記事に保存し、次からは Bedrock を呼ばずにそのまま出す。1 つの記事の要約を作り直す操作はない。保存済みの要約は、設定の「保存済みの要約を削除」でまとめて削除できる（[translation.md](translation.md) の「保存済みの訳と要約の削除」）。翻訳の言語を変えたあとは、前の言語の要約は使わず、新しい言語で作り直す |
| 別の記事に移ったとき | 要約の枠は閉じる。保存済みの記事でも、アイコンを押すまでは出さない |
| 要約の形 | 全体のまとめ 1〜2 文と、要点 3〜5 個の箇条書き（各行「•」で始まる）。装飾のない文章として表示する |
| 指示文 | 英語で書く（`summarize.js`）。出力の言語を英語の名前（「Japanese」など）で指定するので、要約そのものは翻訳の言語で書かれる |

## 要約のもとになる本文

| 順 | 内容 |
|---|---|
| 1 | 保存済みの全文があれば、それを使う |
| 2 | なければ、元ページから全文を取得して保存し、それを使う（フィードの本文は抜粋だけのことが多いため） |
| 3 | 全文を取れなければ、フィードの本文を使う |

- HTML のタグを取り除いた文章を送ります。
- 文章が 200 文字（`MIN_INPUT_CHARS`）に満たない記事は、Bedrock を呼ばずに断ります。
- 60,000 文字（`MAX_INPUT_CHARS`）を超える分は送りません（入力のトークン数で課金されるため）。
- 要約のために取得した全文は保存しますが、プレビューの表示や翻訳の対象は変えません。

## LLM のモデル

要約に使うモデルは、「設定」の「全般」タブ（`/settings`）の「LLM のモデル」で選びます。記事のチャット（[chat.md](chat.md)）、「AI に質問」（[ask.md](ask.md)）、翻訳エンジンが LLM のときの翻訳（[translation.md](translation.md)）、おすすめフィード（[recommendations.md](recommendations.md)）、ホームの AI のおすすめ（[home-search.md](home-search.md)）にも、同じモデルを使います。以前は「要約のモデル」という名前でした（選んであった値は引き継ぎます）。

| 項目 | 仕様 |
|---|---|
| 選べるモデル | 下の表（`settings.js` の `LLM_MODELS`。Bedrock、Anthropic、OpenAI のそれぞれから取った一覧を合わせたもの）。画面では、「提供元」の欄（先頭が「使わない」、続いて提供元を名前順）で提供元を選ぶと、「モデル」の欄にそのモデルが並ぶ。API キーが未設定の提供元は「Anthropic（API キーが必要）」「OpenAI（API キーが必要）」と出し、選べない |
| 開発元 | Amazon Bedrock のモデルは、モデルの欄の中で開発元ごとにまとめて出す（Anthropic、Amazon、OpenAI など）。開発元は ID の 2 つめの部分から読む（`global.openai.…` → OpenAI。`settings.js` の `VENDOR_NAMES`） |
| 提供元の欄の初めの値 | いま選んでいるモデルの提供元。選んでいなければ「使わない」。提供元を切り替えただけでは保存せず、モデルを選んだときに保存する。「使わない」を選んだときは、すぐに保存する |
| 初めの値 | 「使わない」（`none`）。モデルを選ぶまで、何も呼ばず、費用もかからない。これが初めの値になった時点でフィードがあった環境は、以前の初めの値の Amazon Bedrock の Claude Sonnet 5.6 を引き継ぐ（起動時に 1 度だけ設定に書く。`db.js`） |
| 「使わない」のあいだ | 「要約」のアイコンを出さず、保存済みの要約も開けない。「テスト」も出さない。チャットのアイコン（[chat.md](chat.md)）、ホームのタブ（[home-search.md](home-search.md)）、サイドバーの「AI に質問」（[ask.md](ask.md)）と「おすすめフィード」（[recommendations.md](recommendations.md)）も出さない。モデルの欄は隠す。翻訳エンジンに LLM は選べない（[translation.md](translation.md)） |
| API キーのない提供元のモデル | 提供元の名前に「API キーが未設定」と付けて出すが、選べない |
| 保存先 | サーバーの `settings` テーブル。ブラウザごとではなく、アプリ全体で 1 つ |
| 変えたとき | 次に作る要約と訳から新しいモデルを使う。それまでに作った要約と訳はそのまま使い、作り直さない |
| 保存したモデルを選べなくなったとき | 「使わない」として扱う（一覧から消えた、API キーを外したあとなど）。欄の下に、そのモデル（ID）が使えなくなったことと、別のモデルを選ぶよう求める文を、エラーの色で出す。保存した値は残し、また選べるようになれば使う |
| 「使わない」に変えたとき | 翻訳エンジンが LLM なら、エンジンも「使わない」として保存する。あとでモデルを選んでも LLM での翻訳は戻らず、エンジンを選び直す |

| 提供元 | モデル | 選べる条件 | 概算額の単価 |
|---|---|---|---|
| Amazon Bedrock（`bedrock`） | AWS から取った推論プロファイルの一覧（下の「Bedrock のモデルの一覧」） | いつでも（EC2 のインスタンスロールで呼ぶ。アクセスキーを設定したときは、それで呼ぶ）。ただし、動くのは `bedrock:InvokeModel` を許可したモデルだけ | Claude は、Anthropic の単価の表の値が既定で、AWS の料金表から取れればその値。Claude 以外は単価を持たず、概算額を出さない |
| Anthropic（`anthropic`） | Anthropic の Models API から取った一覧（下の「Anthropic のモデルの一覧」） | 環境変数 `ANTHROPIC_API_KEY` に API キーを設定したとき | `settings.js` の単価の表（`ANTHROPIC_PRICES`） |
| OpenAI（`openai`） | OpenAI の Models API から取った一覧（下の「OpenAI のモデルの一覧」） | 環境変数 `OPENAI_API_KEY` に API キーを設定したとき | なし。概算額は出さない（「—」） |

### Bedrock のモデルの一覧

Bedrock のモデルの一覧は、推論プロファイルの一覧（`ListInferenceProfiles`）から取ります（`llm-client.js` の `refreshBedrockModels`）。

| 項目 | 決まり |
|---|---|
| 取るタイミング | 保存してある LLM のモデルが Bedrock のモデルのあいだは、起動時、その後 24 時間ごと、Bedrock のモデルを初めて選んだとき（保存は一覧を待つ）。ほかに、設定の「提供元」の欄で「Amazon Bedrock」を選んだとき（`POST /api/settings/models`）。モデルを選ぶ前に一覧を出すため。Bedrock を使わない環境は、AWS を呼ばない。取ったあとで、そのモデルの単価を料金表で探す |
| 必要な許可 | インスタンスロール（アクセスキーを使うときは IAM ユーザー）の `bedrock:ListInferenceProfiles` |
| 出すモデル | AWS が用意した推論プロファイルのうち、状態が `ACTIVE` で、文章を生成するモデルのもの。Claude 以外（Amazon Nova、OpenAI など）も出す |
| 外すモデル | 文章を生成しないもの（埋め込み、並べ替え、動画の理解など）。一覧の API は種類を返さないので、ID で外す（`NOT_TEXT_GENERATION`: `embed`、`rerank`、`twelvelabs.`、`stability.`） |
| 同じモデルのプロファイル | 範囲の違うプロファイル（`global.`、`jp.`、`apac.`）が複数あるモデルは、この順で先にある 1 つだけを出す（`PROFILE_SCOPES`）。並べると同じ名前が増えるため |
| 呼び方 | Claude 4.7 以降は Messages API の形（`messages`）、それより前の Claude と Claude 以外は Converse API（`converse`）。ID から決める（`settings.js` の `bedrockApi`。下の「LLM の呼び出し」） |
| 名前 | Claude は ID から作る（`global.anthropic.claude-sonnet-5-6` → Claude Sonnet 5.6）。料金表でも、この名前でモデルを探す。ほかは AWS が付けた名前から、先頭の範囲（Global、JP など）を除く |
| 並び | 保存する一覧は、Claude が先（新しいバージョンから。同じバージョンの中では Fable、Mythos、Opus、Sonnet、Haiku の順）で、そのあとにほかのモデルを名前順。設定の画面では、開発元を名前順に並べ、開発元ごとのモデルも名前順に並べる |
| 保存 | 取れた一覧は `settings` テーブル（`bedrock_models`）に残し、再起動のあとも使う |
| 取れなかったとき | 前に取れた一覧のまま。一度も取れていなければ、固定の 1 つ（Claude Sonnet 5.6）だけを出す。設定の画面には、下の「一覧を取れなかったとき」の表示を出す |

- 一覧に出ることと、呼べることは別です。`bedrock:InvokeModel` の対象に入れていないモデルを選ぶと、要約と翻訳は権限のエラー（403）になります。使うモデルは、推論プロファイルとその先のモデルの両方を許可の対象に加えてください（[operations.md](operations.md)）。
- Bedrock は、モデルが `effort` の指定に対応しているかを返しません。Claude 4.7 以降だけを Messages API の形で呼ぶ、という決まりで代えています（いまの SDK がその形で送る API の版を、それより前の Claude は受け付けません）。
- Claude 以外のモデルは、要約と訳の質がモデルによって違います。特に、訳で HTML のタグを保てるかは、小さいモデルほど崩れやすくなります。プロンプトは Claude と同じものを送ります。
- Claude 以外のモデルは単価を持っていないので、概算額を出しません（[analytics.md](analytics.md)）。

### 一覧を取れなかったとき

最後に一覧を取りに行ったときの失敗を覚えておき（保存はせず、起動のたびに取り直す）、設定の「LLM のモデル」に出します。

この表示は、「提供元」の欄でその提供元を選んでいるあいだだけ出します。

| 失敗 | `models_error` | 提供元の見出し | 選択欄の下の表示（エラーの色） |
|---|---|---|---|
| 権限がない（状態コード 401・403、`AccessDeniedException`） | `denied` | 「Amazon Bedrock（一覧を取得する権限がありません）」 | Bedrock は、`bedrock:ListInferenceProfiles` を許可するよう伝える。Anthropic と OpenAI は、API キーを確かめるよう伝える |
| そのほか（通信の失敗、使えるモデルが 1 つもない） | `failed` | 「…（一覧を取得できませんでした）」 | 一覧を取得できなかったことを伝える |

どちらの場合も、モデルは前に取れた一覧（なければ固定の 1 つ）から選べます。一覧を取る権限がなくても、モデルを呼ぶ権限があれば要約と翻訳は動くためです。

### Anthropic のモデルの一覧

Anthropic のモデルの一覧は、コードに固定せず、Anthropic の Models API（`GET /v1/models`）から取ります（`llm-client.js` の `refreshAnthropicModels`）。

| 項目 | 決まり |
|---|---|
| 取るタイミング | 起動時と、その後 24 時間ごと。API キーを設定していなければ取りに行かない |
| 並び | 保存する一覧は、API が返した順（新しいモデルが先）。設定の画面では名前順。名前は API の `display_name` |
| 出さないモデル | `effort` の指定に対応していないモデル（要約と翻訳は `effort` を指定して頼むので、400 になるため）。対応しているかどうかが分からないモデルは出す |
| 保存 | 取れた一覧は `settings` テーブル（`anthropic_models`）に残し、再起動のあとも使う |
| 取れなかったとき | 前に取れた一覧のまま。一度も取れていなければ、固定の一覧（Claude Sonnet 5.6、Opus 5.6、Haiku 5.5。`FALLBACK_MODELS`） |
| 選んであったモデルが一覧から消えたとき | 「使わない」として扱う |
| 単価 | API は単価を返さないので、`ANTHROPIC_PRICES` の表から出す。表にないモデルは同じ系統（`claude-opus-` など）の単価、系統も分からなければ一覧の先頭のモデルの単価で代える |

- 新しいモデルは、次に一覧を取り直したとき（遅くとも 1 日後か、再起動のあと）に選べるようになります。単価の表にないうちは、概算額が実際とずれることがあります。料金が変わったときと合わせて、表を直してください。

- Anthropic のモデルは、記事の内容を AWS の外（Anthropic の API）に送ります。

### OpenAI のモデルの一覧

OpenAI のモデルの一覧は、OpenAI の Models API（`GET /v1/models`）から取ります（`llm-client.js` の `refreshOpenAiModels`）。OpenAI は 2026-12-26 に提供元として足しました。

| 項目 | 決まり |
|---|---|
| 取るタイミング | 起動時と、その後 24 時間ごと。API キーを設定していなければ取りに行かない |
| 出すモデル | API はモデルの種類を返さないので、文章を作るモデルを ID で選ぶ。`gpt-`、`chatgpt-`、`o` と数字で始まるもののうち、音声、リアルタイム、読み上げ、画像、埋め込み、モデレーション、検索、instruct、codex、computer use、deep research のモデルと、日付つきのスナップショット（ID の末尾が `-YYYY-MM-DD`）を除く |
| 並び | 保存する一覧は、新しい順（`created`）。設定の画面では名前順。API は表示名を返さないので、名前はモデルの ID |
| 保存 | 取れた一覧は `settings` テーブル（`openai_models`）に残し、再起動のあとも使う |
| 取れなかったとき | 前に取れた一覧のまま。一度も取れていなければ、固定の一覧（`gpt-6.2-sol`、`gpt-6.3-astra`、`gpt-6-luna`。`FALLBACK_MODELS`） |
| 選んであったモデルが一覧から消えたとき | 「使わない」として扱う |
| 単価 | なし。OpenAI には料金を返す API がなく、単価の表も持たないので、使用量はトークン数で記録し、概算額は「—」として合計に含めない |

- OpenAI のモデルは、記事の内容を AWS の外（OpenAI の API）に送ります。
- どちらの一覧も API から取るので、モデルを足す作業はありません（単価の表だけ、必要なら直します）。
- 概算額の単価は、モデルごとに持ちます（Bedrock の Claude は、AWS の料金表から取れればその値。Anthropic のモデルは料金表にないので、`settings.js` の単価の表の値。Bedrock の Claude 以外と OpenAI のモデルは単価なし）。要約の概算額は、要約したときのモデルの単価で出します（[analytics.md](analytics.md)）。

### テスト

「LLM のモデル」の欄の横の「テスト」を押すと、いま選んでいるモデルを実際に 1 回呼び、使えるかを確かめます（`connection-test.js` の `testLlm`）。

| 項目 | 決まり |
|---|---|
| 送る内容 | 「OK」とだけ答えさせる短い指示。出力は最大 1,000 トークン、待ち時間は 30 秒まで |
| 成功したとき | 欄の下に、提供元とモデルの名前、かかった秒数、答えの先頭（120 文字まで）を出す |
| 失敗したとき | 欄の下に、エラーの色で理由を出す。理由は、提供元の名前と状態コードに、返ってきたエラーの文（200 文字まで）を添えたもの。権限のエラーでは、足りない対象がここに出る |
| 費用と記録 | 実際に呼ぶので、数十トークン分の費用がかかる。要約ではないので、使用量には記録しない |
| 結果を消すとき | 設定（言語、モデル、エンジン）を変えたとき |

## LLM の呼び出し

クライアントは `llm-client.js` にあり、要約と LLM での翻訳は `complete()` だけを呼びます。チャットは `stream()` を呼びます。呼び出し先の選び方は同じで、回答を届いた分から順に渡します（[chat.md](chat.md)）。`complete()` が、選んだモデルの提供元と呼び方に合わせて呼び出し先を選びます。送る指示と記事は、どの呼び方でも同じです。

| 項目 | 仕様 |
|---|---|
| モデル | 画面の設定で選んだモデル（上の「LLM のモデル」） |
| 呼び出し先（Anthropic） | Anthropic の API（`api.anthropic.com` の Messages API）。認証は `ANTHROPIC_API_KEY` の API キー |
| 呼び出し先（OpenAI） | OpenAI の API（`api.openai.com` の Chat Completions）。認証は `OPENAI_API_KEY` の API キー。指示は `developer` のメッセージで送り、長さの上限は `max_completion_tokens`、`reasoning_effort` は `low`。`reasoning_effort` を受け付けないモデル（400）には、それを外してもう一度だけ頼む。使用量の記録には、応答にある日付つきのスナップショットではなく、設定で選んだ ID を残す |
| 呼び出し先（Bedrock の Claude 以外と、4.7 より前の Claude） | Bedrock の Converse API（`bedrock-runtime` の Converse）。モデルを問わず同じ形で呼べる。許可は同じ `bedrock:InvokeModel`。`effort` は送らない。頼んだ出力の長さを受け付けないモデルは、長さを指定せずにやり直す（モデルの既定の長さになる） |
| 呼び出し先（Bedrock の Claude 4.7 以降） | Bedrock の `bedrock-runtime`（InvokeModel）。推論プロファイルの ID で呼ぶ。リージョンは `BEDROCK_REGION`、未設定なら `AWS_REGION`。東京では Messages API 側（`bedrock-mantle`）に Sonnet 5.6 がないため、こちらを使う |
| 認証（Bedrock） | EC2 のインスタンスロール。キーの設定は不要。インスタンスロールがない場所では、IAM ユーザーのアクセスキー（`AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY`。[operations.md](operations.md) の「EC2 の外から Amazon Bedrock を呼ぶ」） |
| 設定 | `effort` は `low`（要約は深く考える必要がないので、速さと費用を優先。Converse API では送らない）。出力は最大 4,000 トークン |
| 待ち時間 | 120 秒まで。通信の失敗は 1 回だけやり直す |
| 記事の扱い | 記事は `<article>` タグで囲んで資料として渡し、中に指示のような文があっても従わないよう伝える。記事そのものに書かれた `<article>` や `<title>` のタグは、チャットと同じように置き換える（[chat.md](chat.md)） |
| 同時実行 | 同じ記事の要約が同時に走らないよう、進行中のものを待つ。別の言語で進行中のものは待たない |

### 要約が途中で切れたとき

答えが出力の上限で止まった場合（`stop` が `max_tokens`。Claude と Converse では `max_tokens`、OpenAI では `length`）は、LLM での翻訳と同じく、要約は保存せず、画面にエラーを出します。保存した要約はその後も使い回すので、切れた要約をそのまま残さないためです。使ったトークン数は、失敗として履歴に記録します。アイコンをもう一度押すとモデルに頼み直し、あらためて費用がかかります。2026-12-27 より前は、切れた要約をそのまま保存していました。

### 断られたとき

モデルが要約を断った場合（`stop_reason` が `refusal`）は、要約は保存せず、画面にエラーを出します。別のモデルでのやり直しはしません。失敗として履歴に記録します。

### エラー

| 状況 | 画面の表示 |
|---|---|
| LLM のモデルを選んでいない（API を直接呼んだとき） | LLM のモデルが選ばれていません。設定で選んでください（400。全文は取らず、LLM は呼ばず、記録もしない） |
| 本文が短い | 本文が短いため、要約できません |
| Bedrock で、インスタンスロール（またはアクセスキーの IAM ユーザー）に権限がない（403） | 要約できませんでした (Amazon Bedrock を使う権限がありません) |
| そのほかの LLM のエラー | 要約できませんでした (提供元の名前 状態コード)。例: `Anthropic 401` は API キーが正しくないとき |
| 断られた | 要約できませんでした (モデルがこの記事の要約を行いませんでした) |
| 出力の上限で切れた | 要約できませんでした (要約が途中で切れました) |

## 使用量の記録

要約を頼むたびに、対象の記事、頼んだモデルの ID、入力と出力のトークン数を `summary_calls` に記録します（応答に入っているモデル名は形が違うことがあり、単価を ID で引けなくなるため、頼んだ ID を残します）。失敗したときも記録します。要約は、種別 `summary` として記録します。同じテーブルに、おすすめフィードの検索も、種別 `recommend` として入ります（[recommendations.md](recommendations.md)）。ホームの AI のおすすめは、種別 `recommend_articles` です（[home-search.md](home-search.md)）。記事のチャットの質問は、種別 `chat` です（[chat.md](chat.md)）。「AI に質問」は、種別 `ask` と `ask_search` です（[ask.md](ask.md)）。
集計はアナリティクスの「AI 機能」タブで見られます（[analytics.md](analytics.md)）。

## API

| メソッドとパス | 内容 |
|---|---|
| `POST /api/articles/:id/summarize` | 要約を作って保存し、記事を返す。保存済みならそのまま返す。LLM のモデルを選んでおらず、保存済みでもなければ 400 |
| `DELETE /api/cache/summaries` | 保存済みの要約をすべて削除し、要約のあった記事の数（`deleted`）を返す（[translation.md](translation.md)） |
| `GET /api/summary/usage` | AI 機能の使用量（[analytics.md](analytics.md)） |
| `GET /api/settings` | LLM のモデル（`llm_model`。選んでいなければ `none`）、保存してあるが使えなくなったモデル（`llm_model_unavailable`。なければ null）、モデルの一覧（`llm_models`。各モデルに提供元の `provider` と、選べるかどうかの `available` が付く）、提供元の一覧（`llm_providers`。各提供元に、モデルの一覧を最後に取れた時刻の `models_fetched_at`（まだなら null）と、最後に取りに行ったときの失敗の `models_error` が付く）。翻訳の言語と一緒に返す |
| `PUT /api/settings` | LLM のモデルを変える（`llm_model`。「使わない」は `none`）。一覧にないモデルと、API キーのない提供元のモデルは 400 |
| `POST /api/settings/models` | `provider` の提供元のモデルの一覧を取り直し、設定を返す。受け付けるのは `bedrock` だけで、ほかは 400 |
| `POST /api/settings/test` | 設定の「テスト」。`target` が `llm` なら LLM のモデル、`translate` なら翻訳エンジン（[translation.md](translation.md)）を実際に 1 回呼ぶ。結果は `{ ok, name, sample, ms }`、失敗は `{ ok: false, name, message, ms }` で、どちらも 200。ほかの `target` は 400 |

`GET /api/articles/:id` の記事には、保存済みの要約（`summary`。なければ null）が付きます。
