# Formal Verification Assessment & Roadmap

> **Scope of this document.** 本書は `wc-bindable-protocol` に対する形式検証（Formal Verification）およびモデルベーステスト（Model-Based Testing）の導入価値・対象スコープ・推奨手順をまとめた非規範的（non-normative）な技術設計ノートである。プロトコルの規範的契約は引き続き [SPEC.md](SPEC.md) および [SPEC-extensions.md](SPEC-extensions.md) を正とする。
>
> 記載した事実は、v0.11.0 以降の適合乖離解消、wire baseline の導入、および Step 1（[#74](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/74)）の実施を含む時点で確認したものである。

---

## 0. 1.0 での扱い

本書のロードマップ（§ 4）のうち、前半の 3 ステップを **1.0 のゲート** とし、後半の 2 ステップは 1.0 後に回す。

| ステップ | 内容 | 1.0 での扱い | Issue |
|---|---|---|---|
| Step 1 | Producer 側の状態機械とエラー優先順位の明文化 | ゲート（必須）— 実施済み | [#74](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/74) |
| Step 2 | `fast-check` によるモデルベーステスト | ゲート（必須）— 実施済み | [#75](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/75) |
| Step 3 | Layer 3（Remote）のモデル検査 | ゲート（スコープ固定）— 実施済み | [#76](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/76) |
| Step 4 | Extension 4（Composition）の検証と T3 の事前設計検証 | 1.0 後（T3 の安定度は [#59](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/59) で決める） | — |
| Step 5 | 適合ベクタの体系的補完と多言語ハーネス化 | 1.0 後 | — |

**1.0 の前に行う理由は時期である。** この種の検証で見つかるのは状態遷移や順序の欠陥であり、直すと観測可能な挙動が変わる。1.0 で仕様を凍結した後では、破壊的変更なしに直せない。

**ゲートにするのは 3 つに限る理由。** 形式検証は終わりのない作業になりやすい。ゲートには有限の終了条件が要るため、対象を Remote のライフサイクルに、スコープを § 5 の規模に固定した。Composition の T3 は参照実装が未実装で、検証結果を実装と突き合わせる手段がまだない。

---

## 1. 結論：形式検証する価値はあるか？

**結論：大いにある。** ただし、リポジトリ内の全パッケージを一様に検証するのではなく、**非同期並行状態遷移とグラフ合成が絡むコア層（Layer 3 Remote / Extension 4 Composition）に絞って段階的に適用する**ことで、極めて高い投資対効果（ROI）が得られる。

### 1.1 「自然言語による厳密仕様＋手書き適合ベクタ」の限界点

本プロジェクトは [SPEC.md](SPEC.md)、[SPEC-extensions.md](SPEC-extensions.md)、[COMPOSITE.md](COMPOSITE.md)、[CONFORMANCE.md](CONFORMANCE.md) にわたり RFC 2119 準拠で緻密に仕様化されている。それでも、手作業の仕様レビューと単体ベクタだけでは防ぎきれない**状態空間の組み合わせ問題**が繰り返し顕在化してきた。

- **Liveness（終了性）の穴**: かつて `syncTimeoutMs` が未規定だった際、未応答の Producer に対して `timeoutMs: 0` の呼び出しが永久に決着しない問題が後から発見された（[CONFORMANCE.md](CONFORMANCE.md) vector 44）。これはモデル検査の時相論理（Temporal Property）であれば最小モデルで即座に反例が検出される典型例である。
- **手書きベクタで後から見つかった乖離**: v0.11.0 の時点で、参照実装は 11 個のベクタ（6, 21, 23, 24, 25, 29, 32, C11, C29, C35, C43）を満たしていなかった。全ベクタに対応するテストを 1 件ずつ書いて初めて判明し、[#70](https://github.com/wc-bindable-protocol/wc-bindable-protocol/pull/70)・[#71](https://github.com/wc-bindable-protocol/wc-bindable-protocol/pull/71)・[#72](https://github.com/wc-bindable-protocol/wc-bindable-protocol/pull/72) で解消した。現在、既知の乖離の表は空である。Remote 側の 7 件はいずれも状態と順序の組み合わせに属し、本書が対象とする領域と一致する。
- **ベクタのない不具合**: ベクタが存在しない箇所の不具合は、コードを読むか実行して確かめるまで見つからなかった。再 `sync` で値が変わらない `undefined` のプロパティが再通知されない件（解消済み）や、後述の 2 回目の `sync` 応答の件がこれに当たる。
- **片側のみだった状態機械定義**: Consumer 側（`RemoteCoreProxy`）の状態遷移表は [SPEC-extensions.md](SPEC-extensions.md) に整理されていた一方、Producer 側（`RemoteShellProxy`）のライフサイクル状態機械は未定義だった。vector 21・22 は「Active 状態の shell」と書くが、その定義がなかった。[#74](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/74) で [§ Producer-side shell lifecycle](SPEC-extensions.md#producer-side-shell-lifecycle)（Active / BuildingSyncSnapshot / Disposed）を定義した。
- **状態遷移表を書き、実行して初めて分かった不具合**（いずれも [#74](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/74) で解消）:
  - **`sync` 応答より先に届く `update`**: Producer は `sync` 要求を読む前に起きた変更も `update` として転送する。順序保証のあるチャネルでは、その `update` が `sync` 応答より先に届く。参照実装の Consumer はそれを適用していたため、`sync` 前なのに `name in proxy` が `true` になり、同じ初期値が `bind()` に 2 回配信されていた。**同梱の shell と適合する peer 同士で起きる。** Consumer の状態遷移表に「PreSync で `update` を受けたらどうするか」の行が無かったことが原因で、性質 3（§ 3）の反例そのものである。
  - **2 回目の `sync` 応答**: 仕様は「遅延・重複した `sync` 応答は破棄して警告し、再処理しない」と定めていたが、参照実装は再処理していた。ベクタが無く、複数の単体テストが再処理を前提にしていた。
  - **エラー優先順位**: vector 34 は「検証エラーは terminal 状態でも適用される」と書き、vector 40 は「優先順位は informational」と書き、既存テストは terminal を先に固定していた。実装も不揃いで、`set` / `setWithAck` は `name → disposed → terminal → value`、`invoke` だけは引数の検証が terminal より先だった。`name → disposed → terminal → value → AckOptions → aborted signal → capacity` の順で規範化した。
  - **`onClose` と `dispose()` の競合**: 実装は決定的に動いていたが、仕様に規定が無かった。「先に起きた方が決める」と規定した。
- **曖昧さ（解消済み）**: 中間 Shell を挟むダイヤモンド合成において、1 回の source `dispatchEvent` が外側の Shell で 1 サイクルか 2 サイクルか。検証というより判断の問題で、[#58](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/58) で「経路ごとに 1 サイクル」と決めた（[SPEC-extensions.md § 6](SPEC-extensions.md#6-event-rewriting)、[CONFORMANCE.md](CONFORMANCE.md) C48 (b)）。参照実装はもともとそう動いていた。

### 1.2 多言語・サードパーティ実装を見据えた仕様の無矛盾性保証

[SPEC.md § Conformance Levels](SPEC.md#conformance-levels) は、JavaScript 以外の言語（Python、Go 等）による `{1P, 3-producer}` サイドカー実装やサードパーティ製 Proxy 実装を明確に想定している。単一実装の内部ライブラリであればテストスイートのみでも維持できるが、**複数実装が準拠すべきプロトコル標準**である以上、仕様そのものにデッドロック・未定義遷移・不変条件違反がないことを機械的に検証する価値は高い。

---

## 2. レイヤー別の費用対効果（ROI）評価

| 対象レイヤー / パッケージ | 形式検証の価値 | 評価理由と適した検証手法 |
|---|---|---|
| **Layer 3: Remote プロトコル**<br>[SPEC-extensions.md](SPEC-extensions.md) (Ext 1 & 2)<br>[`packages/remote/`](packages/remote/) | **極めて高い（最優先）** | Pre-sync キュー、wire baseline によるハンドシェイクの判定、`timeoutMs` / `AbortSignal` / `dispose()` / `reconnect()`、`TransientFailure` / `TerminalFailure`、`sync` スナップショット構築中の `update` バッファリングが絡む非同期並行状態機械。**モデル検査（TLA+ / Quint）＋ステートフル PBT** の効果が最も高い。 |
| **Extension 4: Composition**<br>[COMPOSITE.md](COMPOSITE.md)<br>[`packages/composite/`](packages/composite/) | **高い** | 3 フェーズ fan-out（`extract → commit → dispatch`）、再入（reentrant）イベント発火、エイリアス／ダイヤモンド構成の一貫性検証に有効。特に**未実装の T3（Extension 1 ルーティング・同一ターン `dispose` レース）**を実装前にモデル検査できるメリットが大きい。ただし T3 を 1.0 で安定とするかは未決であり（[#59](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/59)）、experimental とするなら 1.0 後で足りる。 |
| **Layer 1: Core `bind()`**<br>[SPEC.md](SPEC.md)<br>[`packages/core/`](packages/core/) | **中程度** | `syncOn: ["define", "connect"]` の合成、待機中の再入 `unbind()`、install 時例外のリソース解放は小規模な状態機械として検証価値がある。一方、`MutationObserver` や custom element upgrade 自体はブラウザ実装依存のため Playwright 統合テストと分担する。 |
| **JS ランタイム境界・`JsonValue`**<br>（Hostile Proxy, WebIDL 変換, `__proto__` 等） | **形式検証より PBT 向き** | 抽象モデルでは捨象されやすい JS 固有のコーナーケース（vector 6, 7, 12 等）は、モデル検査よりも **Property-Based Testing（`fast-check`）** で実装に直接ファジングをかける方が効果的。 |
| **17 個のフレームワークアダプタ群**<br>(`@wc-bindable/react`, `vue`, `svelte`, …) | **低い（対象外）** | `bind()` を各フレームワークのリアクティビティに接続する薄いグルー層であり、フレームワーク自身のライフサイクルを形式化するコストに見合わない。既存の Vitest / Playwright スイートで十分。 |

---

## 3. 定式化・検証すべきコア性質（Safety & Liveness）

形式モデルおよびモデルベーステストで検査すべき中心的な性質は以下の 5 つに集約される。1.0 のゲートが対象とするのは性質 1・2・3・5 であり、性質 4（Composition）は 1.0 後に回す。

1. **Pending Call Liveness & Single Settlement（終了性と単一決着）**
   - すべての `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` 呼び出しは、Producer の無応答・切断・不正応答・遅延応答・`AbortSignal`・`dispose()` のいかなるインターリーブにおいても、有限時間内に**必ずちょうど 1 回だけ** Resolve または Reject される（永久 Pending にならず、二重決着もしない）。
2. **Pre-sync Ordering & Baseline Gate（順序保存とハンドシェイクの判定）**
   - `PreSync` 状態での `set` / `setWithAck` / `invoke` は呼び出し順（FIFO）を保って処理される。`sync` 応答を wire baseline（[SPEC-extensions.md § Wire baseline](SPEC-extensions.md#wire-baseline)）と照合し終えるまで、`sync` 以外のフレームは送信されない。baseline を欠く応答は拒否され、キューのエントリは呼び出し順にすべて reject され、どれも送信されない。また、先行する `setWithAck` の失敗が後続エントリを暗黙キャンセルしない（非トランザクション FIFO 契約）。
   - 旧版の本書はここを「`capabilities.setAck !== true` の Producer に `id` 付き `set` を送らない」（SetAck-Gate）としていた。`setAck` の分岐は wire baseline の導入で無くなったため、上記に置き換えた。
3. **Cache & `has`-trap Coherence（キャッシュと `in` 演算子の整合性）**
   - 初回 `sync` 到着前、`getterFailures` 発生時、`TransientFailure` / `TerminalFailure` / `Reconnecting` 遷移時、および再 `sync` 応答処理後を通じて、`name in target`・`target[name]`・`onUpdate` 配信履歴が仕様の不変条件（vector 5, 29, 31, C11）と矛盾しない。
4. **Three-Phase Snapshot & Reentrancy Isolation（合成の 3 フェーズ一貫性）**
   - Composition の同一イベント発生（occurrence）において、(a) いかなる `getter` も未コミットの部分更新キャッシュを観測せず、(b) いかなるリスナーも兄弟プロパティのコミット済み最新値を観測し、(c) リスナー内からの再入（reentrant）イベントが外側のコミット済み状態を巻き戻さない（C5, C45, C48）。
5. **Zero-Leak & Idempotent Teardown（リソース解放の完全性と冪等性）**
   - どの状態（`AwaitingDefinition`, `AwaitingConnection`, `InitialSyncing`, `Observing`, `PreSync`, `Active`）で install 時例外や再入 `unbind()` / `dispose()` が発生しても、`Disposed` 到達後は登録リスナー・`MutationObserver`・`definitionWaiters`・タイマーが残存せず、以降のクリーンアップ呼び出しが無害な no-op となる（vector 8, 14, 27, 33, 38）。

---

## 4. 推奨実施手順（5 ステップ・ロードマップ）

Coq や Lean などの高コストな定理証明器をいきなり導入するのではなく、**「状態機械を明文化する → ステートフル Property-Based Testing で TypeScript 実装との乖離（Refinement gap）を埋める → 軽量なモデル検査で仕様の穴を潰す」**段階的アプローチを推奨する。

> **順序について。** 旧版の本書はモデル検査を先、モデルベーステストを後としていた。順序を入れ替えたのは、モデルベーステストが npm の開発依存 1 つで始められ、実装の不具合を先に拾えるためである。モデル検査の網羅探索には JVM が要り（§ 5）、CI のジョブを用意する必要がある。両者は Step 1 の同じ状態遷移表から書くので、どちらを先にしても二度手間にはならない。

### Step 1: 状態機械とエラー優先順位の棚卸し・明文化（1.0 ゲート、[#74](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/74)、実施済み）
- Consumer 側状態遷移表と対になる **Producer 側（`RemoteShellProxy`）の状態遷移表**（Active / BuildingSyncSnapshot / Disposed、および pending `id` 追跡テーブルの扱い）を定義した（[§ Producer-side shell lifecycle](SPEC-extensions.md#producer-side-shell-lifecycle)、vector 49）。
- 複数エラー条件が重なった際の検査順序を規範化した（[§ Order of call-site checks](SPEC-extensions.md#order-of-call-site-checks)、vector 46）。
- Consumer が「窓の外」で受け取ったメッセージの扱い（2 回目の `sync` 応答、`sync` 応答より先の `update`）と、`onClose` と `dispose()` の順序を確定した（[§ Remote proxy lifecycle](SPEC-extensions.md#remote-proxy-lifecycle)、vector 47・48）。
- **このステップで得た教訓**: 状態遷移表の空欄を埋める作業だけで、適合する peer 同士で起きる不具合（`sync` 応答より先の `update`）が 1 件見つかった。表に「この状態でこのメッセージを受けたら」の行が無い箇所は、実装が何かをしていて、それが正しいとは限らない。Step 2 のオラクルと Step 3 のモデルは、この「全状態 × 全メッセージ」の表を機械的に埋めさせる手段である。

### Step 2: `fast-check` による Model-Based Testing（1.0 ゲート、[#75](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/75)、実施済み）
形式検証における最大のリスクは「抽象モデルは正しいが、TypeScript の実装コードがモデルと乖離している」ことである。v0.11.0 以降に解消した 11 件の乖離は、いずれもこのギャップに該当していた。

- **実施内容**:
  - Vitest テストスイートに **`fast-check`**（現行 4.11.0）のステートフル・モデルベーステストを導入する。実施にあたっては `fc.commands` を使わず、操作をデータ（プレーンなレコード）の配列として生成し、モデルと実物の双方に解釈させる形にした。反例がそのまま読めるデータとして出力され、モデルとハーネスが同じレコードを読む。
  - Step 1 の状態遷移表を純粋な TypeScript のリファレンスオラクルとして実装する。実装のコードではなく仕様の表から書く。ランダムな操作列（`set`, `setWithAck`, `invoke`, `abort`, 時刻進行, 不正メッセージ受信, `disconnect`, `reconnect`, `dispose`）を**オラクル**と**実物の `RemoteCoreProxy` / `RemoteShellProxy`** の双方に適用して、各ステップのキャッシュ状態・`in` 判定・決着結果・`error.code` を突合する。
  - 併せて `toJsonValue` や `getWcBindableDeclaration` に対し、疎配列・循環参照・Symbol キー・例外を投げる Proxy trap 等をランダム生成するプロパティベーステストを追加する。
- **メリット**: CI（`npm test`）で毎回多様なインターリーブを自動検証でき、失敗時は最小再現手順に自動縮小（Shrinking）される。
- **検出力の確認**: v0.11.0 以降に解消した Remote の不具合 8 件（vector 6, 21, 23, 24, 25, 29, 32 と、再 `sync` の再通知漏れ）を 1 件ずつ元に戻し、スイートが落ちることを確かめる。生成器が到達できないものは理由とともに列挙する。実在した不具合が物差しになる。

- **実施結果**（[packages/remote/tests/model/](packages/remote/tests/model/)、`modelBased.consumer.test.ts` / `modelBased.shell.test.ts`、および 2 つのプロパティベーステスト）:
  - 実装の欠陥が 7 件見つかった。(1) `sync` 応答前にキューされた呼び出しの `timeoutMs` が、送信時に数え直されていた（vector 50）。(2) キューを経た呼び出しと直接送った呼び出しの reject 順が、`await` する側から見て逆転していた（vector 51）。(3) shell が `name in core` が `false` のプロパティを `undefinedProperties` に載せていた（既知の未解決項目。vector 52）。(4) shell が `name` が文字列でない `set` / `cmd` を「未宣言」として応答していた。(5) shell がオブジェクトでないメッセージで例外を投げていた。(6) 引数リストの検証関数が、取り消し済み Proxy で例外を投げていた。(7) キュー再送中に行われた呼び出しが、まだキューにある項目を追い越していた（これは修正の過程でコードを読んで見つけた）。
  - **オラクル側の誤りも 2 件あった。** own な `value` キーが `undefined` を持つ `update` / `return` を、最初のモデルは「不正な封筒」と読んだが、CONFORMANCE.md の vector 25 は「キーがあれば `undefined` という値として扱う」と定めていた。仕様の 2 箇所が別の読みを許していたので、該当節に一文を足した。**モデルと実装が食い違ったとき、どちらが誤りかは仕様と適合ベクタを読み直すまで分からない。**
  - **生成器の調整が検出力を決めた。** `fast-check` の配列は既定で平均 5 要素ほどにしかならず、最初の 16 000 系列は、手で書けば 4 操作で再現する (1) の欠陥を一度も引き当てなかった。`size: "max"` で系列を伸ばし、時刻の刻みを粗くして期限と重なりやすくし、応答の宛先を「返信待ちの呼び出し」に寄せた後は、既定の 500 系列で安定して検出する。**「緑である」ことは、欠陥を戻して落ちることを確かめるまで何も保証しない。**
  - **検出力の確認**（`node scripts/check-model-power.mjs`）: 26 個の変異（上記の表の 8 件に対して 9 個、Step 1 で見つけた 3 件、今回の 6 件、その他の規則 8 件）を 1 つずつソースに戻すと、すべてのシードでスイートが落ちる。最初の実行では 2 個が弱かった（再同期の再通知漏れは 3 シード中 2、`dispose()` 後のタイマー残りは未検出）。全系列に購読者を 1 つ付け、タイマーと abort リスナの数を毎ステップ上限と照合するようにして解消した。生成器が到達できない欠陥は、表の 8 件の中にはなかった。
  - **モデルが扱わないもの**: ログ出力（ほぼすべて SHOULD）、TransientFailure（proxy からは遅い transport と区別できない）、`bind()` のコールバックの中からの `bind()` とその解除。
  - **再入**（[#92](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/92)）: 当初は扱わず、後から consumer 側に加えた。`bind()` のコールバックや `transport.send()` の中から、呼び出し・`abort`・`dispose()`・`reconnect()`・close・受信を行う操作を生成する。実装の欠陥が 1 件見つかった。`sync` 応答の処理中に保留した `update` を適用している間に届いた `update` が、残りの保留分を追い越し、古い値が最後に書かれていた。検出力の確認には 5 個の変異を加えた。

### Step 3: Layer 3（Remote）双方向プロトコルのモデル検査（1.0 ゲート、スコープ固定、[#76](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/76)、実施済み）
- **推奨ツール**: **[Quint](https://github.com/informalsystems/quint)**（TypeScript 風の構文で記述でき、内部で TLA+ のモデルチェッカを駆動可能）または **TLA+ (TLC)**。
- **実施内容**:
  - `Consumer (RemoteCoreProxy)` + `Channel (FIFO / 切断 / フレーム破棄 / 不正フレーム注入)` + `Producer (RemoteShellProxy)` を 1 つの並行システムとしてモデル化する。
  - 小さな有限スコープ（入力 1 個、コマンド 1 個、in-flight `id` 最大 3 個、再接続 1 回）で全状態探索を実行し、§ 3 の性質 1・2・3 を検証する。
  - 状態名と遷移名は仕様の表と一致させ、Step 2 のオラクルとも揃える。
- **期待成果**: 競合条件（`onClose` vs `dispose`、タイムアウト直後の遅延 `return`/`throw`、2 回目の `sync` 応答など）における未定義動作の洗い出しと仕様確定。反例が出た場合は、仕様を直すか、意図した挙動として理由とともに記録する。
- **Liveness の扱い**: 性質 1 は Liveness を含む。選んだツールがこのスコープで検査できるかを最初に確認する。できない場合は、期限を明示した Safety（「最後の期限が発火した後、Pending の呼び出しは無い」）として書き直す。

- **実施結果**（[formal/](formal/README.md)）:
  - **ツール**: Quint 0.35.0 の `verify --backend tlc`。TLC は状態を明示的に全探索するので「スコープ内のすべてのインターリーブ」と言い切れ、公平性を仮定した Liveness もそのまま検査できた。そのため性質 1 は「期限を明示した Safety」に書き直さず、時相論理のまま検査している（Safety 側の言い換え `openCallsAreCovered` も併せて検査する）。
  - **結果**: スコープ内で性質 1・2・3 が成立した。既定の実行は 4 スコープで、手元で約 4 分、GitHub の実行環境で 7〜9 分。CI では `formal/` が変わった PR と `main` でだけ走る（結果が `formal/` の中身だけで決まるため）。全部を一度に探索する最大スコープは 1 億 1,742 万状態で、手元で約 6 分かかる。
  - **見つかったもの**: 仕様の不整合が 1 件と、状態遷移表の欠落が 3 件。(1) transport の契約は「`send()` と `onMessage` は 1:1」と言い、Extension 1 は「隠された障害の間はメッセージが失われうる」と言っていた。モデルで consumer 向きの `update` を 1 つ失わせると、proxy は Active のまま古い値を持ち続け、プロトコルの中にそれを直す手段がない。契約に不変条件 8（consumer 向きは失わない。保証できない transport は close を報告する）を足し、vector 53 を追加した。(2) `sync` 応答が拒否されたときの遷移（SyncProcessing → TerminalFailure）が表になかった。(3) SyncProcessing・Reconnecting・TransientFailure の間に行われた呼び出しの行き先が表になかった。(4) Constructed と Reconnecting から Disposed への遷移が表になかった。実装の不具合は見つかっていない（実装は検査対象ではない）。
  - **モデルの検出力**: 規則を 1 つ外した変種を 7 つ用意し、対応する性質が破れることを毎回確かめる（`sync` の期限なし＝ vector 44 の不具合、`sync` 前の `update` を適用＝ #74 の不具合、再 `sync` で消えたプロパティを残す＝ vector 29 の不具合、など）。あわせて 22 個の到達性の証人で、不変条件が「興味のある状態に届かないから成立しているだけ」でないことを確かめる。Step 2 の検出力チェックと同じ考え方である。
  - **この作業で得た教訓**: (a) 観測用の変数が状態数を決める。送信ログや配信回数のような履歴をそのまま状態に持たせると、同じスコープが 7,960 万状態になった。「規則が破られたか」だけを記録するモニタに置き換えると 475 万状態に減り、指定スコープ（呼び出し 3 件）が数秒で終わるようになった。(b) モデルの規模は見積もりの 4 倍（コメント込みで約 970 行）になった。3 者の状態に加えて、モニタと「規則を外すスイッチ」が要るためである。(c) 「proxy が静止したとき Core と同じ値を持つ」という収束性は 3 者が揃って初めて言える性質で、片側ずつ検査する Step 2 では扱えない。consumer の「`sync` 前の `update` は捨てる」と producer の「スナップショット構築中の `update` は溜める」の両方があって成り立ち、どちらを外しても破れる。
  - **1.0 後の拡張**: 1.0 まではこのまま CI で回す。拡張するのは、再入（`bind()` のコールバックや `send()` の中からの呼び出し）が問題になったとき、または Extension 4 の T3 に参照実装ができたとき（[#59](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/59)）。Core の `bind()` と遅延 `syncOn` は対象にしない（当事者が 1 つでチャネルがなく、状態はテストで列挙済み）。

### Step 4: Extension 4（Composition）のグラフ制約検証と T3 の事前設計検証（1.0 後）
- **推奨ツール**: グラフ構造・名前衝突規則には **Alloy 6**、T3 の非同期ライフサイクルには **Step 3 の Quint / TLA+ モデルの拡張**。
- **実施内容**:
  1. エイリアスや中間 Shell を挟むダイヤモンド構成（DAG）での 3 フェーズ fan-out と `requires` ヒント書き換え（C54）、および予約名・クロスサーフェス衝突規則（T1/T2/T3）を検査する。
  2. `@wc-bindable/composite` に **T3（Extension 1 サーフェス）を実装する前**に、T3 Shell と下位 Source（Plain local / Extension-1-capable）間の `AbortSignal`・`timeoutMs` 委譲および同一ターン `dispose()` レース（C30, C41, C42）をモデル検査で検証する。
- **1.0 後とする理由**: T3 は参照実装が未実装で、T3 のベクタはどの実装にも検証されていない。T3 を 1.0 で安定と宣言するなら、このステップを 1.0 の前に前倒しする必要がある。その判断は [#59](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/59) に属する。

### Step 5: `CONFORMANCE.md` ベクタの体系的補完と多言語ハーネス化（1.0 後）
- モデル検査の各遷移ブランチを網羅するトレース（Quint の場合は JSON トレースとして直接出力可能）から、[CONFORMANCE.md](CONFORMANCE.md) で未カバーの遷移パスを特定し、新しい適合ベクタとして昇格させる（追加時は `scripts/check-conformance.mjs` の規約に従いテストと対で追加する）。
- 生成した JSON トレースを言語非依存のテストベクタとして整備することで、将来の非 JS 実装（Python / Go 等の `{1P, 3-producer}` など）に対する自動適合テスト基盤として再利用する。

---

## 5. 1.0 ゲートのスコープ（旧 PoC 推奨スコープ）

最初から全機能をモデル化するのではなく、以下の最小スコープを 1.0 のゲートとする。

1. **対象**: `@wc-bindable/remote` の `Constructed → PreSync → SyncProcessing → Active → TerminalFailure → Reconnecting → Disposed` 遷移と、1 個の `input` / 1 個の `command` に対する pending エントリ管理。
2. **成果物**:
   - `packages/remote/tests/` 配下での `fast-check` によるステートフル Model-Based Testing と、TypeScript のリファレンスオラクル（Step 2）
   - Quint（または TLA+）による約 150〜250 行の双方向プロトコルモデルと、No-Hung-Promise / Ordering / Baseline-Gate の検査スクリプト（Step 3。実際のモデルはコメント込みで約 970 行になった）
3. **合格基準**:
   - モデルベーステストは `main` で通り、v0.11.0 以降に解消した Remote の不具合を 1 件ずつ元に戻すと落ちる。
   - モデル検査は、スコープ内で § 3 の性質 1・2・3 が成り立つか、反例がすべて解消または記録されている。
4. **ツールの前提**:
   - `fast-check` は npm の開発依存として追加するだけで足りる。
   - Quint は npm パッケージ（現行 0.35.0、Node 18 以上）で、シミュレータは JVM なしで動く。一方、Quint が駆動するチェッカや TLC による全状態探索は JVM 上で動く。Step 3 の最初に確認した結果: JDK 21 を入れた開発機と CI の専用ジョブの両方で、TLC による全状態探索が動く。
5. **拡張の判断**: 上記が終わった段階で、Extension 4（T3 含む）および Core の遅延 `syncOn` モデルへ拡張するかを決める（Step 4・Step 5）。→ 決めた内容は Step 3 の実施結果と [formal/README.md](formal/README.md) に記録した。
