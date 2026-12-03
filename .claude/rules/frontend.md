---
paths:
  - "plugin/wp-evo-manager/assets/src/**"
  - "plugin/wp-evo-manager/assets/css/**"
---

# 画面（React・CSS）

- 文字列は `const { __, _n, _x, sprintf } = window.wp.i18n;` で、テキストドメイン `'wp-evo-manager'` を毎回書く。文の一部だけを訳して組み立てない（`sprintf` と `%s`、文中のタグは `createInterpolateElement`）。
- `/* translators: ... */` は呼び出しの直前に書く（JSX の `{/* */}` の形は抽出に拾われない）。
- REST は `lib/api.js` の `api()`・`qs()` を通す。ブラウザに保存する値は `lib/storage.js` の `storageGet`・`storageSet` を使い、キーをその一覧に足す。
- 画面の移動は `app.navigate()`、URL は `lib/app-context.js` の `href()`。
- 部品を新しく作る前に `components/ui.jsx`（`Icon`・`StatusBadge`・`EmptyState` など）を探す。
- CSS: 管理画面のスタイル（`app.css`・`screens.css`）は `#wpem-root` の下に書く（`quick.css` は公開ページのパネル用で別）。`screens.css` は `app.css` の後に読み込むので、同じ詳細度ならこちらが勝つ。勝たせ方は詳細度で決め、その理由をコメントに書く。`!important` は、WordPress のコアのスタイルにほかの方法で勝てないときだけ使い、理由を書く。
- 変えたら `npm run lint:js`（ESLint。規則は `eslint.config.mjs`）。フックの依存の配列をわざと合わせないとき（購読を 1 度だけにして、最新の値は ref で見るなど）は、足して直さず、その行に理由を書いて検査を外す（`// eslint-disable-next-line react-hooks/exhaustive-deps -- <理由>`）。理由のない抑制は書かない。
- 変えたら `npm run build` し、`assets/build/app.js` も一緒にコミットする（CI の lint が一致を確かめる）。
- 画面・ブラウザに保存する値・ホームのカードを足すときに触る場所と、状態の持ち方（`useApp`・`useHashQuery`・`useDirtyForm`・`useList`・`useLoad`・`contentChanged`）は docs/architecture.md。
