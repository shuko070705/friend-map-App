# ともマップ Phase 2 の適用手順

アプリとDBはセットで切り替えます。旧画面のまま実行すると、申請を「追加済み」と表示したり、保存済みの投稿を失敗と表示したりします。適用中は利用を止めてください。旧コードは一度失効します。運営者がコードやキーをチャットに貼る必要はありません。

## 1. 事前確認とバックアップ

1. 本番で使う前に、別の検証プロジェクトでリハーサルします。今のアプリの版とDBの復元ポイント、時刻を控えます。Supabase Dashboard の Database → Backups で復元可能なバックアップを確認します。使えない場合は管理者がスキーマ・データ・権限・関数・ポリシーを含むバックアップを作成し、Auth との対応も含め別環境で復元を確認してください。
2. `photos` と `profile-photos` の画像本体は非公開の保存先に別途バックアップします。DBのバックアップに画像本体は含まれません。[Supabaseのバックアップ説明](https://supabase.com/docs/guides/platform/backups)
3. 既存プロジェクトは従来のプロフィール写真・共有先のSQLまで適用済みであることを確認します。新規の空の検証環境に限り、`schema.sql` → `step4.sql` → `friends.sql` → `accounts_step1.sql` → `profile_photos_and_sharing.sql` の順です。既存環境で最初から実行し直さないでください。`repair_friends.sql` は旧環境の修復用、`seed.sql` はサンプル用です。
4. SQL Editor で次の読み取り専用の確認をします。最初の行の4項目がすべて true、2番目の行の件数は移行後と比較します。対象外のサービスと public スキーマを共用する場合は、新しいテーブルや関数への自動付与が変わる点も確認します。

```sql
select to_regclass('public.post_audiences') is not null as audience_ready,
  to_regprocedure('public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[])') is not null as save_ready,
  to_regprocedure('storage.allow_any_operation(text[])') is not null as storage_ready,
  to_regnamespace('tomo_private') is null as first_run;

select (select count(*) from public.posts) as posts,
  (select count(*) from public.post_audiences) as audiences,
  (select count(*) from public.friendships) as friend_rows,
  (select count(*) from public.groups) as groups,
  (select count(*) from public.group_members) as members,
  (select count(*) from storage.objects where bucket_id in ('photos','profile-photos')) as images;

select count(*) as groups_without_active_creator from public.groups g
where not exists(select 1 from public.group_members m where m.group_id=g.id and m.user_id=g.created_by);
```

- `storage_ready` が false の場合は適用を止め、Supabase 側の [Storage の操作判定関数](https://supabase.com/docs/guides/storage/schema/helper-functions)の提供状況を確認します。関数をまねて作ったり、判定を削除したりしないでください。
- 作成者が退出済みのグループには自動で管理者を割り当てません。管理者不在の場合は、運営者が本人と在籍を確認した上で移行後に管理者を指定します。下の例の2つの値を実際のIDに置き換え、該当する場合のみ実行します。

```sql
update public.groups g set admin_id=m.user_id, invite_expires_at=null
from public.group_members m
where g.id=m.group_id and g.admin_id is null
  and g.id='<グループID>'::uuid and m.user_id='<確認済みの在籍者ID>'::uuid;
```

## 2. 適用

1. Supabase の対象プロジェクトを確認し、利用を止めます。APIの公開スキーマ一覧に `tomo_private` を含めません。メール認証を使い、匿名サインインを使わない場合は無効にします。
2. SQL Editor で未適用分を **`supabase/phase2_privacy.sql` → `supabase/phase2_photo_access.sql`** の順に実行します。各ファイルは全体を一度だけ適用します。Staging の両ファイルは適用済みです。写真用のサーバー設定と旧URLの移行は[写真配信の手順](PHOTO_ACCESS.md)を確認してください。失敗したら後述の復旧手順に進みます。
3. 件数を事前と照合し、次の確認がすべて true になることを確認します。既存の投稿・写真・共有先・同行者・友達関係・グループ所属は削除しません。共有設定の無い投稿は本人専用のままです。

```sql
select not has_column_privilege('authenticated','public.profiles','friend_code','select') as code_private,
  not has_column_privilege('authenticated','public.groups','invite_code','select') as invite_private,
  not has_any_column_privilege('authenticated','public.posts','update') as no_direct_edit,
  not has_function_privilege('anon','public.network_settings()','execute') as anonymous_denied,
  (select count(*)=2 from storage.buckets where id in ('photos','profile-photos') and not public
    and allowed_mime_types=array['image/jpeg'] and file_size_limit=case id when 'photos' then 5242880 else 524288 end) as private_buckets,
  exists(select from pg_policies where schemaname='storage' and tablename='objects'
    and policyname='phase2_photo_server_only' and permissive='RESTRICTIVE') as photo_gate,
  not has_function_privilege('anon','public.can_read_photo(text,text)','execute') as anonymous_blocked;
```

4. 更新版のアプリを起動し、利用者には旧タブを閉じて開き直してもらいます。旧SQLの再実行は禁止です。旧修復SQLと旧保存SQLは戻り値を変更できない仕組みを利用して全体実行を拒否します。さらに閲覧ポリシーは許可条件の上限を設け、古い許可条件を追加されても広がらない設計です。DB所有者による個別の権限変更・定義の削除は防げません。[PostgreSQLの関数置換](https://www.postgresql.org/docs/current/sql-createfunction.html)・[権限の合成](https://www.postgresql.org/docs/current/sql-createpolicy.html)

## 3. 運用上の変更

- 「マイページ → 友達・設定」で操作します。申請前に必要に応じて表示名を設定し、申請の相手には名前と確認番号が表示されます。確認番号はユーザーIDの末尾6文字で、本人認証には使えません。承認前に別の連絡手段で確認してください。新規登録者の初期名は「ともだち」です。既存の名前は変わりません。
- 友達コードは移行時に16文字に更新します。再発行すると届いている未承認の友達申請が無効になります。招待は管理者が発行し、7日間有効です。既存の招待は全て無効です。管理者の引き継ぎ・更新・失効で古い招待と未承認の参加申請は無効になります。
- 友達とグループの申請は合計で1アカウント5秒に1回、最初の試行から15分間に10回までです。誤入力も数えます。拒否・取消後の同じ組み合わせは24時間待ちます。複数アカウントをまたぐIP制限は含まれません。
- 投稿と同行者、投稿写真には同じ投稿の表示条件を適用します。共有先一覧は投稿者だけが見られます。同行者に指定されても閲覧権は増えません。「行きたい」は自分と、その店を閲覧できる直接の友達だけに表示します。プロフィール写真は本人・友達・現在の同一グループの人に表示します。
- 承認すると、その共有先への過去の投稿も見られます。退出・除名時はその人の投稿の共有先から当該グループのみ外します。再参加後に自分の過去の投稿を再共有する場合は編集します。ほかの友達・グループ経由の正当な閲覧は継続します。管理者は他のメンバーがいれば先に引き継ぎます。最後の1人が退出するとグループは残りますがアプリから再参加はできません。
- ひとこと80文字、タグ6件、グループ50件、同行者100人、店名150文字、予算は10・20・30・50ドルです。画像はJPEGで投稿用最大5 MiB、プロフィール用512 KiBです。変換できない画像は送信しません。既存写真で所有者が不明な場合は運営者が確認し、必要なら本人が再選択します。所有者の一括書き換えは行いません。

## 4. 検証

プロジェクト直下で以下を実行すると、メモリ内PostgreSQLでSQLを検証できます。テストは本物のSupabaseに接続せず、AuthとStorageの仕組みの一部を模擬します。

```sh
npm run test:phase2
```

**検証用Supabaseと実機での確認**

5人のテストアカウントでの[Staging自動検証と再実行手順](../tests/staging/README.md)を先に実施します。非公開バケットの形式・サイズと、共有を取り消した直後に以前のURLで画像を再取得できないことも確認してください。

- Aを投稿者、Bを直接の友達、CとDを別グループのメンバー、Eを無関係の人として、同じ店に写真と同行者付きの投稿を作ります。次の表の範囲だけが読めることを確認します。

| 閲覧者 | 自分だけ | 友達のみ | グループCのみ | グループDのみ | 友達＋C＋D |
| --- | --- | --- | --- | --- | --- |
| A | ○ | ○ | ○ | ○ | ○ |
| B | × | ○ | × | × | ○ |
| C | × | × | ○ | × | ○ |
| D | × | × | × | ○ | ○ |
| 未承認・無関係・未ログイン | × | × | × | × | × |

- 別端末で友達の申請・拒否・取消・承認・解除を試します。グループも参加承認前後、期限切れ、コード更新、一般メンバーの管理操作不可、退出、除名を確認します。変更後は「更新」または画面復帰後に再確認します。2つの経路がある場合は両方を外すまでアクセスが残ることを確認します。
- 実際のStorageで両方の写真のアップロード・表示・差し替え・不要画像のみ削除を確認します。同じ写真が退出後に新たに取得できず、署名URLを発行できないことを確認します。[Storageの操作名と必要な権限](https://supabase.com/docs/guides/storage/security/permissions)
- すでにダウンロードされた画像や以前の署名URLは回収できません。古いURLの有効期限、公開だった画像のキャッシュ、長時間開いたままの画面に注意してください。API経由の同時操作、複数アカウントからの試行、実プロジェクトにのみ存在する関数・ポリシーも別途確認してください。

## 5. ロールバック（適用前へ戻す方法）

- **実行中のエラー**　全体が1つのトランザクションです。途中で失敗したら成功扱いせず、同じセッションにトランザクションが残っている場合のみ `rollback;` を実行します。件数、スキーマ、実行前の権限が変わっていないか確認します。
- **適用成功後**　サービスを停止し、移行後の変更も先にバックアップします。適用直前の復元ポイントを別環境で復元確認し、DB・Auth・Storageの整合性を確認してから復旧します。旧アプリも対応する版に戻します。適用後のデータが失われないよう差分を照合してから再開します。復旧すると旧コードと旧権限が復活し得るため、安全性の確認までは外部公開しません。個別の旧SQLを流して戻さないでください。
