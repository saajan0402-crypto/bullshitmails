# BullShitMails

余計なものを削ぎ落としたWindows用メールクライアント。

- 3アカウント以上をタブで切り替え（Gmail / ドメインメール）
- IMAP IDLE で届いた瞬間に受信。「受信を確認」でいつでも強制チェック
- ワンタイムパスワードを自動で検出・コピー・通知
- メールから数クリックで自動振り分けルール（サーバー側のフォルダも移動）
- パスワードは Windows の暗号化機能（DPAPI）で保存

## 開発

```
npm install
npm run dev          # 画面をビルドして起動
npm test             # ローカルIMAP(127.0.0.1:1143)が必要
```

## リリース

`v0.1.0` のようなタグを push すると、GitHub Actions が Windows インストーラーを作って Releases に置きます。
