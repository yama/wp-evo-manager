// ESLint の設定（npm run lint:js。CI の lint ジョブでも流す）。
// 画面の JS（plugin/wp-evo-manager/assets/src）と、リポジトリの中のほかの JS（公開ページ用の assets/js、テスト、スクリプト）を確かめる。
//
// 考え方は phpcs.xml.dist と同じ: バグや危険につながる規則を入れ、見た目の規則（インデント・引用符・セミコロン・行の長さなど）は入れない
// （入れた時点で全体を書き換える PR にしないため）。入れなかった規則と理由は、下のそれぞれの場所のコメント。
//
// 意図して規則に合わせない行は、その行に理由つきで書く: // eslint-disable-next-line <規則> -- <理由>
// 理由のない抑制は書かない。効いていない抑制は、下の reportUnusedDisableDirectives がエラーにする。
import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

// 画面の JS と公開ページ用の JS（どちらもブラウザで動き、配布する）
const SHIPPED = ['plugin/wp-evo-manager/assets/src/**/*.{js,jsx}', 'plugin/wp-evo-manager/assets/js/**/*.js'];
// node で動くもの（テスト・スクリプト・設定）
const NODE = ['tests/**/*.mjs', 'scripts/**/*.mjs', 'dev/**/*.mjs', '*.mjs'];
// Playwright のテスト。page.evaluate() に渡す関数はブラウザの中で動くので、ブラウザのグローバルも使う
const PLAYWRIGHT = ['tests/e2e/**/*.mjs', 'tests/compat/**/*.mjs'];

export default [
  // 生成物と、外から入れたものは見ない（assets/build/app.js は assets/src から作る。ソースとの一致は CI の別のステップが確かめる）
  { ignores: ['plugin/wp-evo-manager/assets/build/**', 'node_modules/**', 'vendor/**', 'dist/**', 'playwright-report*/**', 'test-results*/**'] },

  { linterOptions: { reportUnusedDisableDirectives: 'error' } },

  // eslint:recommended（未定義の変数・使わない変数と import・到達しないコード・重複したキー など）
  js.configs.recommended,
  {
    rules: {
      // catch (e) { /* noop */ } のように、例外を握りつぶす理由をコメントに書いて e を使わない書き方が 33 件ある。
      // 使わない e はバグではなく、catch {} への書き換えは見た目だけの差分になるので、catch の引数は見ない（ESLint 8 までの既定と同じ）
      'no-unused-vars': ['error', { caughtErrors: 'none' }],
      // 型の変換が入る == を使わない。null と undefined をまとめて見る「== null」だけは許す
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      // map・filter などのコールバックの return 忘れ、自分自身との比較、'${x}' の書き間違い、1 回しか回らないループ、Promise の executor の return
      'array-callback-return': 'error',
      'no-self-compare': 'error',
      'no-template-curly-in-string': 'error',
      'no-unreachable-loop': 'error',
    },
  },

  // 配布する JS: 消し忘れのデバッグ出力と、ブラウザの標準のダイアログ（画面には ConfirmDialog がある）は、理由を書いた行だけ
  {
    files: SHIPPED,
    rules: {
      'no-console': 'error',
      'no-alert': 'error',
    },
  },

  // 画面の JS（React を wp.element で使い、JSX を esbuild でビルドする。scripts/build.mjs）
  {
    files: ['plugin/wp-evo-manager/assets/src/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      // wp は WordPress が読み込むグローバル。wpemBoot などの当プラグインの値は window.wpemBoot の形で読むので、宣言は要らない
      globals: { ...globals.browser, wp: 'readonly' },
    },
    plugins: { react, 'react-hooks': reactHooks },
    // WordPress 7.0 に同梱の React。JSX は wp.element.createElement になる（React の import は要らない）
    settings: { react: { version: '18.3', pragma: 'createElement' } },
    rules: {
      // フック。react-hooks の recommended は React Compiler 向けの規則も含むので、使う 2 つだけを書く。
      // exhaustive-deps: このコードには、依存の配列をわざと空にした購読（最初の描画の関数を使い続け、最新の値は ref で見る。
      // docs/PLAN.md 6 章）が多い。依存を足すと振る舞いが変わるものは足さず、その行に理由つきの抑制を書く
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',

      // JSX の基本（eslint-plugin-react の recommended から、下に書いた 3 つを除いたもの）
      'react/display-name': 'error',
      'react/jsx-key': 'error',
      'react/jsx-no-undef': 'error',
      'react/jsx-uses-vars': 'error', // JSX で使ったコンポーネントを、no-unused-vars が「使っていない」としないために要る
      'react/jsx-no-duplicate-props': 'error',
      'react/jsx-no-comment-textnodes': 'error',
      'react/jsx-no-target-blank': 'error',
      'react/no-children-prop': 'error',
      'react/no-danger-with-children': 'error',
      'react/no-deprecated': 'error',
      'react/no-direct-mutation-state': 'error',
      'react/no-find-dom-node': 'error',
      'react/no-is-mounted': 'error',
      'react/no-render-return-value': 'error',
      'react/no-string-refs': 'error',
      'react/no-unescaped-entities': 'error',
      'react/no-unknown-property': 'error',
      'react/require-render-return': 'error',
      // 入れないもの:
      //   react/react-in-jsx-scope・react/jsx-uses-react: JSX は wp.element.createElement になり、React を import しない
      //   react/prop-types: PropTypes を使っていない（引数の説明は JSDoc に書く）。入れると 682 件出る

      // recommended にはないが、バグや危険につながるもの
      'react/button-has-type': 'error', // type のない <button> は、form の中で送信ボタンになる
      'react/jsx-no-script-url': 'error',
      'react/no-unstable-nested-components': 'error', // 描画のたびに作り直され、中の状態とフォーカスが消える
      // HTML をそのまま出すのは、サーバーで wp_kses_post を通したものだけ（CLAUDE.md の「セキュリティ」）。使う行に理由を書く
      'react/no-danger': 'error',
      // 入れないもの:
      //   react/no-array-index-key: 並べ替えも抜き差しもしない一覧（読み込み中の骨組み・固定の列など）で index をキーにしている。22 件
      //   no-shadow: 外側と同じ名前の引数（3 件）。名前の付け方の話で、読み違いは起きていない
    },
  },

  // 公開ページ用の素の JS（ビルドしない。var と即時関数で書いている）
  {
    files: ['plugin/wp-evo-manager/assets/js/**/*.js'],
    languageOptions: { ecmaVersion: 2019, sourceType: 'script', globals: { ...globals.browser } },
  },

  // node で動くもの。配布しないが、import の間違い・未定義の変数はテストや CI のスクリプトを黙って壊すので、同じ規則で見る
  {
    files: NODE,
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } },
  },
  {
    files: PLAYWRIGHT,
    languageOptions: { globals: { ...globals.node, ...globals.browser, wp: 'readonly' } },
  },
];
