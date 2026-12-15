# 株主優待 開ける封筒リスト

保有株と優待の条件を照らして、毎月「開けるべき封筒」を Gmail で知らせる。全体は `README.md`、設計は `docs/design.md`。
はじめて入れるときは `docs/install.md` のとおりに、1手順ずつ本人と進める。

## データのルール（本人が頼んでも守る）
- 持ち株・口座・金額の実データは `data/real/` にだけ置く（証券会社の CSV と持ち株ファイルは使うまで `~/Downloads`、使ったらゴミ箱へ）。公開の場所やほかの人に渡すものに入れない。
- 口座番号・ログイン情報は扱わない。証券会社へのログインと CSV のダウンロードは本人が行う。
- CSV が誰の分かは、本人に確かめる。見当だけで決めない（1人で使っていて、道具が「要らない」と答えたときを除く）。CSV の中身（金額・銘柄）を会話に書き出さない。
- `data/real/` は消さない・上書きしない。新しい版への更新でも残す（手順は `docs/install.md` の「新しい版を受け取ったら」）。名前に日付を付けず、最新版だけを置く。
- プログラムに、宛先のメールアドレス・名義を直に書かない。
- テスト送信は架空データ（`data/sample/`）で行う。実データの確認送信は、本人がその都度 OK した自分あての1通だけ。

## 読む先
| 知りたいこと | 読む先 |
|---|---|
| 入れ方 | `docs/install.md` |
| 仕組みの流れ・表の列 | `docs/design.md` |
| 定期タスクの指示文のひな形 | `docs/scheduled-task.md` |
| 優待の条件の調べ方・AI に読ませないサイト | `docs/research-rules.md` |
| 証券会社の CSV の読み込み・誰の分かの見当・保有開始の計算 | `tools/broker-csv.js` |
| 判定とメール文 | `tools/judge.js` |
| 毎月の記録と一覧づくり | `tools/monthly.js` |
| 条件表の見張り（毎月どの会社を見るか・控え） | `tools/watch.js` |

## 起動の命令
| すること | 命令（リポの一番上で） |
|---|---|
| 条件表を作る（`data/real/conditions/*.json` を直したあと。見本で試すなら `YUTAI_DATA=data/sample/setup` を前に付ける） | `python3 tools/build-conditions.py` |
| ダウンロードの証券会社の CSV を見分け、誰の分かの見当と次の命令を出す（何も変えない） | `node tools/broker-csv.js find` |
| 保有一覧の CSV を持ち株ファイルに変える。初回は取引履歴の CSV も渡し、保有開始の初期分を作る。使った CSV はゴミ箱へ | `node tools/broker-csv.js import --as "ファイル名=呼び名"` |
| 直前の import を取り消し、CSV をダウンロードへ戻す（一覧を作る前だけ） | `node tools/broker-csv.js undo` |
| CSV の読み込みを架空データで試す（`tools/broker-csv.js`・`tools/monthly.js` を直したら必ず） | `node tools/test-broker-csv.js` |
| 判定を架空データで試す（`tools/judge.js` を直したら必ず） | `node tools/test-judge.js` |
| 送るメール（合計・内訳・PDF つき。prepare も同じものを作る）だけを `data/real/preview/` に作って見る（送らない・記録しない。架空データは `--sample`。金額の手直しは `data/real/amounts.json`、形は `data/sample/amounts.json`） | `node tools/summary.js --for 2026-12` |
| 金額の読み取りと合計を架空データで試す（`tools/summary.js`・`tools/amounts.js` を直したら必ず。Google Chrome は使わない） | `node tools/test-summary.js` |
| 対象月を出し、送り済みか（送信済み＝5）・持ち株ファイルがあるか（あり＝0、なし＝3、証券会社の新しい CSV がある＝4）。`--for 2026-12` で対象月を決める。`--pretend-missing` はテスト用 | `node tools/monthly.js check` |
| 最新の持ち株ファイルを記録し、対象月の一覧を作る（定期タスクが使う。`--no-file` は前の記録で） | `node tools/monthly.js prepare --for 2026-12` |
| 送ったあと、控えを残し持ち株ファイルをゴミ箱へ | `node tools/monthly.js done` |
| 今月見る会社を出す（条件表の見張り。その月に封筒が届く会社・翌月が権利月の「あり」・「なし」「未確認」から20社・条件表に無い持ち株） | `node tools/watch.js list --for 2027-01` |
| 見張りの結果を1社1行で控えに残す（結果は 変化なし・直した・未確認にした・読めず・足した） | `node tools/watch.js log --for 2027-01 銘柄コード 結果 "メモ"` |
| 見張りを架空データで試す（`tools/watch.js` を直したら必ず） | `node tools/test-watch.js` |
| 架空データで一覧を作る（テスト送信用） | `node tools/monthly.js prepare --sample` |
| ほかの月の見本を作る（記録・控えに残さない） | `node tools/monthly.js prepare --month 2027-06` |

## 守る作法
- 優待の条件は各社の公式資料を正本にする。決まりは `docs/research-rules.md`。確かめられないことは「未確認」と書き、出どころURLを残す。
- 「もらえない」と判定するのは、条件を確かめたときだけ。迷う銘柄は「要確認」に入れる（見逃しを防ぐのが目的）。
- 条件表には読み違いがありうる。本人に一覧を見せるときは「目安。大事な優待は公式ページで確かめる」と添える。買う銘柄を勧めない。
- 本人はプログラムに詳しくない前提で話す。用語は使う前に一言で補う。

## Codex で使うとき（まだ誰も試していない）
- 手順と決まりは Claude と同じ（このファイルと `docs/install.md`）。`docs/install.md` の Claude のアプリの画面は、Codex のアプリの近い画面に読み替える。読み替えが分からない所は、推測で進めず本人に伝える。
- 試していないので、導入の前に本人へ「Codex では毎月のメールが動くか未確認」と伝える。
- 判定と一覧づくり（`tools/` の命令）は、Mac で Node.js と Python が動けば同じに動く見込み。ただし `~/Downloads` を読む・`monthly.js done` がゴミ箱（`~/.Trash`）へ移す・`summary.js` が Google Chrome を起動して PDF を作る、の3つはこのフォルダの外に触れるので、Codex の許可の設定によっては止まりうる。止まったら、どの命令が何で止まったかを本人に伝え、許可を変えるかは本人が決める。
- 毎月の自動の送信（`docs/install.md` の6）は Claude のアプリの定期タスクと Gmail のコネクタが前提。`docs/scheduled-task.md` の指示文は Claude の道具の名前（AskUserQuestion・WebFetch・Gmail の send_message など）と、Claude のアプリが添付の中身を入れる書き方（attachments の「sha256:…」）を使っている。Codex に定期実行や Gmail の部品があれば（名前と使い方は未確認）、同じことをするときは、指示文を Codex の道具に合わせて書き直し、本人の Gmail あてに1通送って届くかを本人と確かめてから毎月に使う。添付（PDF・アイコン）が送れなければ、添付なしで送り、そのことを本人に伝える。
- 自動の送信が使えないときは、毎月本人が「今月の一覧を作って」と頼む形にする：`node tools/monthly.js check` で対象月を出し、「CSVあり」なら `node tools/broker-csv.js find` と import で読み込み、`node tools/monthly.js prepare --for <対象月>` で持ち株ファイルを記録に足して `data/real/preview/` にメールの中身と PDF を作り、本人に開いてもらう。本人が見終えたら `node tools/monthly.js done`（その月を済みとして控えに残し、持ち株ファイルをゴミ箱へ）。prepare を飛ばすと持ち株の記録が増えず、保有期間の判定が育たない。
