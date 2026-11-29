# TODO — Post-release doc improvements

リリースレビュー（2026-05-18, spec3 ブランチ）で抽出された推奨修正と任意改善のトラッキング。すべて互換破壊なしに追補可能。

## 推奨修正（patch リリース相当で対応推奨）

### 規範整合性

- [ ] **SPEC.md:207 lowercase `must` を MUST に格上げ**
  `Adapters MUST ignore unknown top-level fields. ... older adapters that do not recognize them must still bind successfully` — 後半 lowercase で規範力を失う。「ignore は規範、bind 成功は努力目標」と読まれかねない。

- [ ] **SPEC-extensions.md:128 "producer-side proxy" → "producer-side shell"**
  同文書の他箇所（L401, L516, L633, L772）と § Naming: factory vs class の定義は一貫して producer 側 = Shell、consumer 側 = Proxy。L128 のみ用語不整合。

- [x] **SPEC-extensions.md § Methods — fire-and-forget `set` の JsonValue 検証必須条件を 1 箇所に集約**
  `set` 行は「Extension 2 採用時のみ JsonValue 検証」と読める一方、§ Pre-sync call state machine は「call site で MUST」と書く。Extension 1 単独実装で検証必須性が分岐。「Ext 2 採用時 MUST / Ext 1 単独時 SHOULD」など条件分岐を明示。
  → 対応済み（#27–#30 の仕様改訂）: § Methods の表の直後に "Call-site `JsonValue` validation" 段落を新設。Ext 2 採用時は call site で MUST、wire のない Extension 1 surface は値をそのまま適用する（§ Applier profile A2）。

- [x] **SPEC-extensions.md § Design invariants invariant 3 に producer 側 `cmd.args[i]` 検証 MUST を明記**
  現状は `args` が配列であることまでしか書かず、各要素の検証必須性は `WC_BINDABLE_INVALID_JSON_VALUE` 行からの逆引きでしか確認できない。「producer は inbound `set.value` / `cmd.args[i]` の各要素を JsonValue で検証 MUST」を 1 行追加。
  → 対応済み（#27–#30 の仕様改訂）: invariant 3 に "Producer-side (client → server traffic)" を新設。Core に触れる前（`cmd` はメソッド参照の前）に `set.value` と `cmd.args` の各要素を検証する MUST と、値なし `set` の legacy acceptance を追加。

### CONFORMANCE.md ベクトル補強（normative MUST 対応）

- [ ] **vector: `WC_BINDABLE_PRE_SYNC_QUEUE_FULL`**
  § Pre-sync queue depth bound (MUST) — default 1024、既存退避禁止、`set()` 同期 throw / `setWithAck`/`invoke` already-rejected Promise。grep 0 件。`maxPreSyncQueue: 2` で 3 件目 reject + 既存 2 件温存のシナリオ推奨。

- [x] **vector: `syncTimeoutMs` 経過時の drain**
  producer 無応答 → デフォルト 30s で TerminalFailure、pending を caller order で `WC_BINDABLE_PROTOCOL_ERROR` reject。暗黙無限待機が naive smoke test を通過する典型パターン。
  → 対応済み（#37）: CONFORMANCE.md vector 44 を追加。参照実装にも `syncTimeoutMs` を実装（それまで未実装だった）。

- [ ] **vector: `setWithAck` / `invoke` 未宣言名拒否**
  vector 17 は `set()` 同期 throw のみ。**Promise reject** 経路での `WC_BINDABLE_UNDECLARED_INPUT` / `WC_BINDABLE_UNDECLARED_COMMAND` 未検証。

- [ ] **vector: Mixed-method call-order preservation**
  § Call-order preservation MUST。`setWithAck("a"); invoke("b"); setWithAck("c")` 等の三方向順序保存を直接アサート。vector 17 は default vs low-latency profile 比較が主目的のため独立ベクトル要。

- [ ] **SPEC-extensions.md § Conformance summary に vector 31 / 32 を追加**
  現列挙：5, 6, 7, 9, 10, 15, 20, 21, 22, 23, 24, 25, 26, 27, 29, 30, 34, 35, 36, 37。Ext2 専用の 31（`getterFailures`）と 32（malformed `update` drop+warn）が抜けている。

### ユーザー体験

- [ ] **README.md:194-206 React Quick start に `customElements.define` 前提を明記**
  `<my-input ref={ref} />` を JSX で使うには登録済みが前提だが、Vanilla 節と切り離して読むと「コピペで動かない」。1 行注記または最小登録コード再掲。

- [ ] **README.md:235-243 Examples 表に取りこぼし対応**
  Packages 表は 19 全列挙、Examples は 6 行のみ。`examples/` 配下に `lit-todo` 等 20+ ディレクトリ実在。「他アダプターは `examples/<framework>/` 参照」を注記または表拡張。

---

## 任意改善（次回ドキュメント更新サイクルで）

### 規範強化

- [x] `syncTimeoutMs` の最小値・無効値（0 / 負 / NaN）の挙動を `AckOptions.timeoutMs` 並みに規定
  → 対応済み（#37）: § Message types — client → server に追記。正の有限数以外は構築時に拒否（`0` で無効化はできない — この期限が `timeoutMs: 0` の呼び出しの唯一の上限になるため）。
- [ ] `update` で producer が undeclared name を送った場合の producer-side rule を MUST NOT に倒すか、SHOULD の理由を 1 行添える
- [ ] `return.value` の JsonValue 検証失敗時 → `throw` 変換と `id` 重複規約の関係を明示（「`id` echo は最初の応答なので duplicate-id 規約の対象外」を補足）
- [x] `onClose` 発火と `dispose()` 自己呼び出しの順序を明示（TerminalFailure 二重起動リスク回避） → 「先に起きた方が決める」と § Remote proxy lifecycle に規定し、vector 48 を追加（#74）。
- [ ] prototype-pollution 三語（`__proto__` / `constructor` / `prototype`）を「matched case-sensitively」と明示（`@wc-bindable/` プレフィックスとの非対称解消）

### CONFORMANCE.md 追補候補

- [x] vector: `WC_BINDABLE_INVALID_RETURN_VALUE`（producer が返値を `throw` に変換するパス）
  → 対応済み: vector 42（return-value validation）。
- [ ] vector: Pre-aborted `AbortSignal`（wire 送信なしで即 reject MUST）
- [ ] vector: Wire envelope unknown-fields rule の forward-compat MUST
- [x] vector: Application-throw `code` pass-through（`throw.error.code === "MYAPP_X"` がそのまま届く）
  → 対応済み: vector 30 (h)。
- [ ] vector: `reconnect()` on disposed proxy が同期 throw する分岐（vector 28 本文記述あり、Expected で未アサート）

### 編集・整合性

- [ ] README.md:144 "All 19 packages" を「現状 19 パッケージ」と弱めるか数字を落とす（ドリフト対策）
- [ ] README.md:7 の bind target 定義の二重括弧を整理し、SPEC.md § Role model にリンク委譲
- [ ] SPEC-extensions.md:1058 "§ sync response capabilities" リンクラベルとアンカー名の乖離解消
- [ ] Conformance Levels facet shorthand の `+` と `,` 使い分けを SPEC 側で 1 文明示
- [x] SPEC-extensions の 0.7.x divergence 参照に vector 6 の番号を併記（README と表記揃え）→ vector 6 の修正で、乖離の記述そのものを削除した。
- [ ] README.md:252-263 "Web Components as invisible service layers" の見出し階層を 1 段深くする（実行手順と概念解説の混在解消）

## 適合テスト作成（#53）で見つかった指摘

全ベクタに対応するテストを書いた際に見つかったもの。実装との差そのものは CONFORMANCE.md § Known divergences in the reference implementation と #47 で追跡する。ここにはベクタ文面の誤り・曖昧さと、ベクタのない実装上の気づきを置く。

### ベクタ文面の誤り（修正すべきもの）

- [x] **vector 24**: ペイロード例 `{ NaN: true }` は有効な `JsonValue`。`{ n: NaN }` に修正済み。
- [ ] **vector 22**: Conformance interpretation が「vector 21 を駆動する」と書いているが、vector 21 は重複 id の話。参照先が誤り（おそらく vector 41）。
- [ ] **vector 31**: 擬似コードが健全な transport の上で `reconnect()` を呼ぶ。vector 28 はそれを throw と定めている。先に transport を閉じる手順が要る。
- [ ] **vector 27**: `lateReSettle` の検査が `.catch()` の戻り値に連鎖しており、どの実装でも `true` になる。元の Promise の確定回数を数える形に直す。
- [ ] **vector 38**: サンプルのクラスは `#value` を使うが、ハーネスの注記はプロトタイプ差し替えを指定している。差し替えではコンストラクタが走らず `#value` が存在しないため、そのままでは動かない。
- [ ] **vector 33**: ハーネスが `window` の `error` と `unhandledrejection` を 1 つのリストに混ぜている。SPEC が区別を求めている 2 つの経路を区別できない。
- [ ] **vector 39**: composition のサブケースで使うクラス `T` が未定義。setter がイベントを出すかどうかで配信回数が変わるが、Expected に回数がない。

### ベクタと仕様・既存テストの食い違い（判断が要るもの）

- [x] **vector 24 と § Return envelope value field**: ベクタは `setWithAck` の `return` に不正な値があれば拒否と読めるが、仕様は「`setWithAck` の `return` の値は無視して解決」と定めている。→ ベクタの読みを採用。「無視して解決」は整形式の封筒についての規則で、`JsonValue` でない値は封筒そのものを malformed にする、と § Return envelope value field に明記した。
- [x] **vector 24 と旧 producer 互換**: `error: "boom"` を `NonErrorThrow` として復元する動作は、既存テストが旧 producer との互換として固定している。仕様の表はこの封筒を malformed としている（ゲート A6 / #51 の論点）。→ 仕様どおりにした。0.9 以前の producer が送る生の throw は互換の対象外とし、`WC_BINDABLE_PROTOCOL_ERROR` で拒否する。
- [x] **vector 34 と vector 40**: 「値の検証は terminal の判定より先」とする vector 34 の cross-profile invariant と、vector 40（その順序は informational）および既存テスト（terminal が先）が食い違う。 → 検査順序を規範化した（name → disposed → terminal → value → AckOptions → aborted signal → capacity、§ Order of call-site checks、vector 46）。`invoke` だけ引数の検証が terminal より先だった実装も揃えた（#74）。
- [ ] **vector 25 と vector 32 (c)**: `value: undefined` を受け入れる vector 25 と、`JsonValue` でない値は捨てる vector 32 (c) の境界（`undefined` は `JsonValue` ではない）。
- [ ] **vector 14**: 「登録順から失敗した 1 つを除いた順」とクリーンアップの順序まで固定しているが、SPEC § Teardown Contract は順序を定めていない。
- [ ] **vector 2 と SPEC § Discovery API**: ベクタは「型の合わない Schema 型フィールドは全て無効」と書くが、SPEC の列挙は配列でない `properties` しか挙げていない（`inputs` / `commands` が配列でない場合が漏れている）。
- [x] **vector 21 / 22**: 「shell が Active 状態」と書くが、仕様は shell のライフサイクルを定義していない。 → § Producer-side shell lifecycle を新設（Active / BuildingSyncSnapshot / Disposed）、vector 49 を追加（#74）。
- [ ] **vector 23**: いつまでに TerminalFailure になるべきかの記述がない（受信時点か、`syncTimeoutMs` までか）。
- [ ] **vector 26**: mock がモード A とモード B のどちらに入るかが両方に読める。「inspection」を実行可能なテストにする方法も書かれていない。
- [ ] **vector 36 / 37**: 「差のあるフィールドを特定する警告」の要求が緩い（参照実装は両方の fingerprint 全体を出力するだけ）。
- [ ] **AP1 (c)**: producer 側 shell には当てはめられない。shell は構築時に `constructor.wcBindable` を読むので、upgrade 前の要素に「適用する」こと自体ができない。
- [x] **AP2 と旧形式の受け入れ**: 適合する consumer は `undefined` を送らない（vector 40）。shell が `undefined` を受け取るのは値なし `set` の旧形式だけで、その受け入れは MAY。受け入れない shell は relay 行を検証できない。→ 旧形式の受け入れを廃止（#51）。値なし `set` は malformed。AP2 の relay 行は `undefined` を渡せる applier（composite の T2 shell）で検証する形にし、ベクタ本文にもその旨を書いた。
- [ ] **C8 と § 4**: 行は「拒否される」と書くが、§ 4 は「重複した名前を含んではならない」。参照実装は重複 source id を黙って後勝ちにし、`data-wc-expose` の重複を畳む（宣言に重複は残らない）。行を厳密に読むなら差になる。
- [ ] **C19 と C37**: 同じ前提（reconnect で listener を付け直す shell）なのに、C37 だけ conditional の印がある。
- [ ] **C38 / C47**: shell ではなく、claim やフラグを読む側（ツール）への要求。パッケージ内に検証対象がない。
- [ ] **C48 と § 6**: § 6 は occurrence を「1 つの EventTarget への 1 回の dispatchEvent」と定義しつつダイヤモンド構成にも触れている。中間 shell を挟むダイヤモンドで 1 サイクルが要求されるかが不明（参照実装は 2 サイクル）。

### ベクタのない実装上の気づき

- [ ] **composite § 5**: source の accessor が初回読み取りで throw すると握りつぶされ、`bind(shell)` は `undefined` を配信する。§ 5 は「teardown して伝播」と定めている。ベクタがない。
- [ ] **composite**: 既定の `all-prefixed` で commands を宣言する `RemoteCoreProxy` を source にすると、shell は `localFacade: true` を名乗るが command メンバーは `TypeError` を投げる。
- [ ] **composite**: 初回接続前に要素 shell へ bind した consumer は、接続時に初期値を受け取らない。
- [x] **remote（§ Undefined enumeration）**: shell は `name in core` が `false` のプロパティも `undefinedProperties` に入れる。→ #75 のモデルベーステストが最初の実行で検出した。仕様どおり 3 つのリストのどれにも入れないよう修正し、vector 52 を追加。
- [ ] **remote（transport）**: 同梱の `WebSocketServerTransport` は `isClientMessage` を通らないメッセージを shell に渡さずに捨てる。`id` を持つ不正な `set` / `cmd`（`name` が文字列でない・予約名、`cmd.args` が配列でない）に仕様は `throw`（`WC_BINDABLE_PROTOCOL_ERROR`、予約名は `WC_BINDABLE_RESERVED_NAME`）を求めるが、応答が出ず、consumer はタイムアウトまで待つ。適合する consumer はこれらを送らない。shell 単体は #75 で `throw` を返すようになったので、`value` のない `set` と同じく transport が shell まで通す形に直すのが筋。transport 層の防御を shell に一本化するかどうかの判断が要る。#75 でモデルとの不一致を調べていて気づいた（コードを読んで確認、未実行）。
- [ ] **remote（テスト）**: モデルベーステストは再入を生成しない（`bind()` のコールバックや `transport.send()` の中からの呼び出し・`dispose()`）。キュー再送中の再入呼び出しは例示テスト 1 件で押さえているだけ。
- [ ] **composite（§ 5）**: 要素 shell は `in` を own プロパティで答えるため、source が event を出さずにメンバーを後から持つようになった場合、次の更新まで `N in element` が `false` のまま（headless shell は即時）。C11 の修正で getter を「値が分かった時点で定義」に変えた際に残った差。ベクタはない。
- [ ] **composite**: 要素クラスの static `wcBindable` が書き換え可能（headless shell は不可）。
- [x] **remote**: 同じ transport 上の 2 回目の `sync` 応答が再処理される。→ 実行して確認した。仕様どおり破棄＋警告に修正し、vector 47 を追加（#74）。あわせて、`sync` 応答より先に届いた `update` を適用していた不具合（同梱 shell でも起きる。初期値が 2 回配信され、`sync` 前に `in` が `true` になる）も同じ vector で修正した。
- [ ] **remote**: `WebSocketServerTransport` は `dispose()` 後に `onMessage()` を再登録すると、`off` / `removeEventListener` のないソケットで listener が二重になる（契約外の使い方）。
- [ ] **remote（SHOULD）**: `dispose()` 後に届いた封筒を警告しない。（不正な `update` の警告がフィールドを名指ししない点は、vector 32 の修正で解消。）
- [ ] **実ブラウザ未検証**: vector 13 と 33 は happy-dom のテストしかない。deferred `"connect"` の throw が `window.onerror` に届く経路はどこでも未検証（#55）。
