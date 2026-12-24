# ともマップ（ステップ1）

```bash
npm install
npm run dev   # http://localhost:3000 （スマホ幅で開くと確認しやすい）
```

- ダミーデータ: `lib/dummyData.ts`（`CAMPUS_CENTER` を自分の大学の座標に変更）
- 地図タイルは開発用に OpenStreetMap 公式タイルを使用。友達に配る段階では MapTiler / Stadia 等の無料枠付きタイルに切り替えてください（公式タイルは大量利用が規約で制限されています）。

## お店の検索

店名検索は半径5km、店名を空にした周辺検索は350mから始めます。候補が0件のときだけ、それぞれ20km、1.5kmまで範囲を広げます。距離の基準は検索ボタンを押したときの地図の中心です。

[Nominatim 公開サーバーの利用ルール](https://operations.osmfoundation.org/policies/nominatim/)では、全利用者を合わせて毎秒1回が上限です。入力中は問い合わせず、同じ画面での店名検索は1.1秒以上あけています。複数人で同時に試す前に、全員分を制御できる中継サーバーか、利用規模に合ったサービスを用意してください。

## Google での追加検索（任意）

1. [Places UI Kit のセットアップ](https://developers.google.com/maps/documentation/javascript/places-ui-kit/get-started)から、試作用の Maps Demo Key を取得できます。本番では請求先を設定し、Maps JavaScript API と Places UI Kit を有効にします。利用量に応じて費用が発生します。
2. 本番用には、[ウェブサイトと API の両方を制限](https://developers.google.com/maps/api-security-best-practices)したブラウザ用のキーを作ります。許可するサイトは自分の公開先と必要な開発環境（例 `http://localhost:3000/*`）だけにします。
3. 手元の `.env.local` に `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY=取得したブラウザ用キー` を1行追加し、開発サーバーを再起動します。この値はブラウザから見えます。秘密鍵は使わず、ファイルは Git に追加しないでください。公開先では同じ変数を設定して再ビルドします。
4. 通常の検索後に「Googleで探す」を押すと、検索語と検索エリアを Google に送って候補を表示します。店舗を選ぶと Google マップが開きます。Google の店名や座標は投稿用データベースに保存しません。[Google の地図サービス利用条件（第15・16項）](https://cloud.google.com/maps-platform/terms/maps-service-terms)
