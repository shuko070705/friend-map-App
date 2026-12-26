# ともマップ Phase 3 本番移行手順

初回は友達約5人の限定テストです。[Staging検証記録](../tests/staging/RESULTS.md)では回帰テストの失敗0件、Brevo経由の実メール確認5件成功です。バックアップ取得と本番変更の承認は別です。本番のSQL適用状況やドメインは未確認です。Staging（`qodjjvawphfpwayjvfdl`）にSQLを再適用する必要はありません。

## 1. 対象と復旧地点を確認する

- [ ] 本番のSupabaseプロジェクトID、Vercelプロジェクト、本番のHTTPSドメイン、現在のデプロイと切り替え先のコミットを照合します。Stagingのユーザー、シード、認証情報を本番にコピーしません。チャットで共有されたテスト用パスワードは再利用せず、Stagingの該当アカウントは無効化または個別変更後に全端末をログアウトします。[発行済みトークン](https://supabase.com/docs/guides/auth/signout)は期限まで使える場合があります。
- [ ] 旧写真URLの発行履歴と有効期間を調べ、既存のテスト用URLがあれば手順4で安全に照合できるようにします。URL本体を作業記録に保存しません。
- [ ] メンテナンス時間を確保し、旧アプリと開きっぱなしの画面からの書き込みを止め、新規登録も一時停止します。停止できなければ移行を延期します。
- [ ] [PHASE2.md の事前確認](PHASE2.md)で件数と管理者不在グループを記録します。投稿・共有先・友達関係・グループ・所属・画像の件数に加え、プロフィール・同行者・行きたいの件数も控えます。バックアップ取得済みでも、その後に更新があれば停止時点のものを確保します。
- [ ] DBのスキーマ・データ・権限・関数・ポリシー・Authユーザーとの対応、Authトリガー、Storage設定を復元できるようにします。[DBバックアップ](https://supabase.com/docs/guides/platform/backups)に画像本体は含まれません。`photos` と `profile-photos` はファイル本体・パス・所有者の対応を別途非公開の場所に保存します。SQLだけのバックアップやスキーマだけの復元では不十分です。
- [ ] 別の隔離環境で復元し、件数・ユーザーID・写真の所有者と参照を照合します。送信先URL、SMTP、各キーの保管先と戻す設定も確認します。秘密の値は作業記録に書きません。復元できなければ本番作業を止めます。

### 復旧検証の記録と残存リスク

- 2026年12月26日、本番プロジェクト（`pqaj…lkdu`）を所有者の指定とCLIのリンク先で照合しました。管理APIの物理バックアップ一覧は0件、指定時点への復旧は無効でした。
- 同日16時02分（日本時間）、本番から読み取り専用で取得した `db.dump` と写真を、Macの `~/friend-map-backup/before-phase3-20261226-160243-suvwgy2u/` に保存しました。**利用停止の確認前の記録です。** SQL適用前に書き込み・新規登録の停止を確認し、取得時点以降に更新があった場合や判断できない場合は、停止後に再取得して照合します。
- DBは `pg_dump -Fc` でアプリ・Auth・Storageの対象スキーマを保存し、`pg_restore` で一覧と全体の読み取りに成功しました。アプリ9テーブルの内容は12月24日分と一致しました。Authユーザー・認証方法・プロフィール各3件、スポット14件、投稿10件、共有先10件、同行者1件、友達関係4行、行きたい8件、グループ6件、所属3件です。`groups_without_active_creator` の5件はすべて空グループで、残り1件は作成者が在籍しています。
- 非公開の `photos` 2枚と `profile-photos` 1枚（計506,624バイト）は、最新のStorage記録と前回のパス・所有者・バージョン・更新日時・メタデータが一致しました。前回保存した実ファイルを `images/<バケット名>/<元のパス>` に複製し、参照・サイズと複製前後の内容を照合しました。今回は本番から画像を再ダウンロードしての比較はしていません。`checksums.json` のSHA-256とDB・写真の全4ファイルが一致しました。
- 12月24日分は、隔離したローカルDBでアプリ9テーブル、ポリシー22件、Storageポリシー6件、登録トリガー1件の復元を確認しました。AuthのIDとプロフィール3件、投稿10件と共有先10件、写真3枚の参照・所有者・保存先・サイズが一致しました。前回分は新しいバックアップで上書きしません。
- **AuthとStorageの完全復旧は未確認です。** ローカルでは管理対象のテーブルと機能の一部を模擬しました。Stagingの実メール・写真テストは別環境のテストユーザーで実施しており、本番の本人認証や画像を復元した実績には含めません。アーカイブの読み取りとチェックサム照合は、バックアップの破損を調べる検査です。

## 2. 環境変数とBrevoを準備する

Vercelの対象プロジェクトで、Production環境のみに本番用の値を設定します。ビルド前に確認し、Preview・Developmentは分離します。

| 変数 | 設定するもの | 公開範囲 |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | 本番プロジェクトの標準URL `https://<本番プロジェクトID>.supabase.co` | ブラウザー |
| `NEXT_PUBLIC_SUPABASE_KEY` | 同じ本番プロジェクトの公開用キー | ブラウザー |
| `SUPABASE_PHOTO_SECRET_KEY` | 同じプロジェクトの写真配信用Secret key（`sb_secret_` 形式） | サーバー限定 |
| `GEOAPIFY_API_KEY` | 本番検索用キー。Stagingと同じ利用枠を共有する場合は合計に注意 | サーバー限定 |
| `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY` | 任意。未使用なら設定せず、使用時は本番ドメインと対象APIを制限 | ブラウザー |

[Supabase Auth](https://supabase.com/docs/guides/auth/auth-smtp) で次を設定します。SMTP認証情報の入力先は本番SupabaseのCustom SMTP設定だけです。

1. Email認証とメール確認を有効にし、匿名ログインを無効にします。[URL Configuration](https://supabase.com/docs/guides/auth/redirect-urls) の Site URL と許可する Redirect URLs に、本番の正規HTTPSオリジンを設定します。アプリの登録・再設定は `window.location.origin` に戻ります。本番のリンクにlocalhost、Staging、ワイルドカードを残しません。
2. Brevoで送信者と[送信ドメインの認証](https://help.brevo.com/hc/en-us/articles/17286219877778-FAQs-About-domain-authentication-Brevo-code-DKIM-DMARC)を確認します。送信元メールは認証済みのものを使い、送信者名は「ともマップ」を推奨します。
3. Custom SMTPを有効にします。[BrevoのSMTP設定](https://help.brevo.com/hc/en-us/articles/7924908994450-Send-transactional-emails-using-Brevo-SMTP)でホスト `smtp-relay.brevo.com`、[推奨ポート587](https://help.brevo.com/hc/en-us/articles/10905415650322-Which-SMTP-port-should-I-use-Port-587-465-or-2525)、ユーザー名にBrevoのSMTPログイン、パスワードに本番専用のSMTPキーを指定します。BrevoのAPIキーやアカウントのパスワードは使いません。
4. 確認・再設定メールのテンプレートに有効な確認リンクがあること、追跡によるリンク書き換えがないこと、Supabase側の送信上限とBrevo側の残枠を確認します。メール本文、確認リンク、送信先をログやチャットに貼りません。

## 3. SQLを未適用分だけ実行する

本番SupabaseのSQL Editorで担当者が手動実行します。前提はプロフィール写真・共有先まで導入済みの既存DBです。まず次の読み取り専用SQLで、適用履歴と現在の状態を照合します。各列は手掛かりです。履歴と一致しない、同じ段階の一部だけ存在する、前提が足りない場合は停止し、再投入で解決しようとしないでください。

```sql
select
  to_regclass('public.post_audiences') is not null as audience_table,
  to_regnamespace('tomo_private') is not null as private_schema,
  to_regprocedure('tomo_private.visible_post(uuid)') is not null as privacy_check,
  exists (select from pg_policies where schemaname='storage' and tablename='objects'
    and policyname='phase2_photo_server_only' and permissive='RESTRICTIVE') as photo_gate,
  to_regprocedure('public.can_read_photo(text,text)') is not null as photo_rpc,
  to_regprocedure('public.authorize_place_search(boolean)') is not null as search_rpc,
  to_regclass('tomo_private.search_usage') is not null as search_usage,
  to_regclass('tomo_private.photo_usage') is not null as photo_usage,
  to_regprocedure('tomo_private.can_read_photo(text,text)') is not null as inner_photo_check,
  exists (select from pg_policies where schemaname='storage' and tablename='objects'
    and policyname='phase3_photo_upload_quota' and permissive='RESTRICTIVE') as upload_limit;

select (select count(*) from public.profiles) as profiles,
       (select count(*) from public.post_companions) as companions,
       (select count(*) from public.wants) as wants;
```

Phase 2が未適用の場合だけ、[PHASE2.md](PHASE2.md) の事前確認で `first_run` を含む4項目がすべて true になることを確認します。適用済みの場合は `first_run=false` が正常です。APIの公開スキーマに `tomo_private` を含めません。

| 順番 | SQLファイル | 確認点 |
| --- | --- | --- |
| 1 | [phase2_privacy.sql](phase2_privacy.sql) | 閲覧・編集権限、申請制、グループ管理。旧友達コード・旧招待は失効するため事前に周知 |
| 2 | [phase2_photo_access.sql](phase2_photo_access.sql) | 2バケットを非公開・JPEG限定にし、写真の直接取得・新しい署名発行を制限 |
| 3 | [search_quota.sql](search_quota.sql) | 認証と全利用者共通の検索枠を有効化 |
| 4 | [phase3_photo_quota.sql](phase3_photo_quota.sql) | 写真の既存権限判定を移動し、閲覧とアップロードの上限を追加 |

各ファイルを先頭から末尾まで1本ずつ実行します。前のファイルの成功を確認してから次へ進みます。旧スキーマ・修復SQL・シード・`supabase/tests/` は実行しません。管理者不在グループは[Phase 2の手順](PHASE2.md)に従って個別に確認します。

適用後は件数を再照合し、[PHASE2.md の適用後確認](PHASE2.md)と次の確認がすべて true であることを確認します。写真の上限は投稿5 MiB、プロフィール512 KiBです。失敗や件数の不一致があれば公開しません。

```sql
select
  to_regprocedure('public.authorize_place_search(boolean)') is not null as search_ready,
  to_regprocedure('tomo_private.can_read_photo(text,text)') is not null as original_photo_check,
  exists(select from pg_proc where oid=to_regprocedure('public.can_read_photo(text,text)')
         and provolatile='v' and not prosecdef) as photo_wrapper,
  exists(select from pg_policies where schemaname='storage' and tablename='objects'
         and policyname='phase3_photo_upload_quota' and permissive='RESTRICTIVE') as upload_limit,
  not has_table_privilege('authenticated','tomo_private.photo_usage','select') as usage_private,
  not has_function_privilege('anon','public.can_read_photo(text,text)','execute') as photo_closed,
  not has_function_privilege('anon','public.authorize_place_search(boolean)','execute') as search_closed;
```

## 4. 旧写真URLの失効を確認する

1. 移行前に発行済みのテスト画像URLがあれば、投稿・プロフィールの両方で安全に照合できるようにします。移行前のクライアントと署名発行経路を止め、最後に発行できた時刻と最長有効期間を確認します。アプリ停止だけではStorageの直接発行を止められないため、手順3の権限変更後に発行拒否を確認します。
2. 既存URLは最長有効期間の経過を待ちます。急ぐ場合や期限が不明の場合は、他バケットの署名付きダウンロード・アップロードへの影響を確認し、別途承認を得て[StorageのURL署名鍵](https://supabase.com/docs/guides/storage/security/signing-keys)をローテーションして旧鍵を失効します。Authの鍵変更だけでは失効しません。
3. 配信キャッシュ（CDN）が残ることがあります。利用可能なら対象パスまたはバケットをパージし、使えない場合は署名期限と配信キャッシュの両方の失効を待ちます。[署名の期限とキャッシュの期限](https://supabase.com/docs/guides/storage/cdn/smart-cdn)は別です。
4. 既存URLがある場合、ブラウザーの保存データがない未ログイン環境で**同じ旧URLを変更せず**確認します。画像を取得できず、権限のある利用者だけが新しいアプリ経由で元画像を閲覧できることが合格条件です。URLを記録せず、バケット・確認時刻・成否のみ残します。サンプルがない場合は発行歴なしの根拠、または旧署名とキャッシュ双方の失効根拠を確認します。判断できない場合は公開を保留します。保存済み画像やスクリーンショットは回収できません。

## 5. 切り替えと限定公開

- [ ] 本番移行とデプロイの承認後、参加者への案内を止めたまま、対応するコミットを本番設定でビルド・反映します。旧タブは閉じて開き直します。Staging専用の自動テストを本番には向けません。
- [ ] 登録を受け付ける場合はこの段階で受付を一時的に開き、本番の確認用アカウントで登録メール・確認リンク・ログアウト・再設定・再ログインを確認します。リンクが本番に戻ること、実際の運用で使う端末で開けることを確認します。確認後は参加者を案内するまで受付を閉じます。
- [ ] テスト用投稿で本人限定・友達・グループの表示、権限を外した後の拒否、写真付きピン、検索を確認します。未認証で写真が返らず、許可された写真は `POST /api/photo` 経由で表示されることを確認します。エラーやログに機密情報がなければ少人数から案内します。
- [ ] URLを知らせる相手を絞るだけでは登録者を限定できません。新規登録を開ける時間を絞り、予定人数の登録後に停止します。登録者を厳密に限定する場合は、事前に招待したアカウントに限り、新規登録を無効にした状態で開始します。

## 6. 問題があった場合の復旧

- SQL実行中に失敗したら次へ進まず、同じセッションに未完了のトランザクションがある場合だけ `rollback;` を実行します。4本は別々に確定され、成功済みのファイルは戻りません。
- メール設定や環境変数の誤りだけなら、公開を止めたまま当該設定を修正します。公開用変数の変更後は再ビルドします。DBと互換性のない旧アプリだけに戻さないでください。
- 権限漏れ、データ欠損、復旧不能な不整合があれば、アクセス・書き込み・登録を停止し、切り替え後の差分も退避します。移行直前のDB・Auth・Storage実ファイルと設定を隔離環境へ復元し、対応するアプリ版、所有者、件数、権限を照合します。差分を保全してから、承認を得て切り戻します。
- 復旧時は先に `checksums.json` とDB・写真のSHA-256を照合します。隔離先への外部メール送信を止め、移行前と互換性のあるPostgreSQL・拡張機能・ロールを用意します。今回のアーカイブはPostgreSQL 19のツールで作成しました。`pg_restore --list db.dump` で内容を確認し、[Supabaseの復旧手順](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)に沿って管理スキーマとアプリの対象を分けます。バックアップ全体で既存の管理スキーマを上書きしません。ロール定義は今回のダンプに含まれないため、前回の `phase2/roles.sql` と復旧先の構成を照合します。
- Authはユーザーと認証方法の対応、プロフィール・投稿者のID、登録トリガーの重複や欠落を確認します。復旧先のURL・SMTP・キーを個別に設定し、許可された確認用アカウントでログイン、再設定、再ログインを確認します。既存セッションの継続を前提にしません。
- Storageは非公開バケットとポリシーを確認し、Storage API経由で元のパスに画像を戻します。管理者による再アップロードだけで所有者が元に戻るとは限りません。元の所有者と参照を照合し、閲覧可能なユーザーの取得成功、無関係なユーザー・未認証・権限解除後の取得拒否を確認します。照合不能なら公開を止めたままにします。
- 古いSQLの上書きや旧署名鍵の再有効化で戻しません。旧権限が復活し得るため、写真・投稿の拒否確認まで再公開しません。

## 運用時の上限

検索は全体で毎秒4回・24時間2,500回、1人24時間250回です。認証済みのキャッシュ利用は外部送信枠を消費しません。写真は両バケット合算で1人あたり閲覧許可300回／10分、アップロード15件／1時間です。閲覧判定で拒否された場合は加算せず、許可後の転送失敗は加算します。上限時の画像APIは429を返し、マップはジャンルアイコンを表示します。総転送量の上限ではないので、試験中は使用量を確認します。
