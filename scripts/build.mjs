// JSX を WordPress 同梱の React（wp.element）向けにビルドする。
// 出力（plugin/wp-evo-manager/assets/build/app.js）はリポジトリにコミットするため、
// プラグイン利用者は Node.js なしで動かせる。
import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const options = {
  entryPoints: ['plugin/wp-evo-manager/assets/src/index.jsx'],
  outfile: 'plugin/wp-evo-manager/assets/build/app.js',
  bundle: true,
  format: 'iife',
  target: ['es2019'],
  jsxFactory: 'wp.element.createElement',
  jsxFragment: 'wp.element.Fragment',
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  legalComments: 'inline',
  banner: { js: '/*! WP Evo Manager | GPL-2.0-or-later | https://github.com/yama/wp-evo-manager */' },
  logLevel: 'info',
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
