// スマホ版（Android）の中身を作る：画面（dist-mobile）＋ 組み込みNode.js 用の1ファイル（dist-mobile/nodejs/main.js）
//   node scripts/build-mobile.mjs          画面とNode側を作る
//   node scripts/build-mobile.mjs --sync   さらに android/ へコピー（npx cap sync android）
import { build as viteBuild } from 'vite';
import { build as esbuild } from 'esbuild';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist-mobile');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

fs.rmSync(out, { recursive: true, force: true });
// スマホでは日本語フォント（Noto Sans JP・約12MB）を同梱せず、Android に最初から入っている同じデザインの
// Noto Sans CJK JP を使う。アプリが小さくなり、起動時のスタイル読み込みも軽くなる。
const systemJpFont = {
  name: 'bsj-system-jp-font',
  enforce: 'pre',
  resolveId(id) { return id.startsWith('@fontsource/noto-sans-jp') ? '\0bsj-empty.css' : null; },
  load(id) { return id === '\0bsj-empty.css' ? '' : null; }
};
await viteBuild({ configFile: path.join(root, 'vite.config.mjs'), plugins: [systemJpFont], build: { outDir: out, emptyOutDir: true }, logLevel: 'warn' });

// Node側：依存ライブラリごと1ファイルにまとめる（node_modules を丸ごと入れるより起動が速く、アプリも小さい）
const nodeDir = path.join(out, 'nodejs');
fs.mkdirSync(nodeDir, { recursive: true });
await esbuild({
  entryPoints: [path.join(root, 'mobile/node/main.js')],
  outfile: path.join(nodeDir, 'main.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['bridge'],
  legalComments: 'none',
  minify: false,
  logLevel: 'warning'
});
fs.writeFileSync(path.join(nodeDir, 'package.json'), JSON.stringify({ name: 'bullshitjobs-node', version: pkg.version, private: true, main: 'main.js' }, null, 2));
const size = fs.statSync(path.join(nodeDir, 'main.js')).size;
console.log(`dist-mobile を作りました（Node側 ${(size / 1024 / 1024).toFixed(1)}MB）`);

if (process.argv.includes('--sync')) execSync('npx cap sync android', { cwd: root, stdio: 'inherit' });
