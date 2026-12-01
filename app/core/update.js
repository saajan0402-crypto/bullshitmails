'use strict';
// スマホ版の新しいバージョン確認（GitHub Releases の最新を見る）。
// 画面側は安全設定（CSP）で外部へ直接通信できないため、Node側から問い合わせる。
const REPO = 'saajan0402-crypto/bullshitmails';

async function latestRelease() {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'BullShitJobs' },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new Error(`GitHub に問い合わせできませんでした（HTTP ${res.status}）`);
  const rel = await res.json();
  const apk = (rel.assets || []).find(a => /\.apk$/i.test(a.name));
  return {
    version: String(rel.tag_name || '').replace(/^v/, ''),
    apkUrl: apk ? apk.browser_download_url : null,
    page: rel.html_url || `https://github.com/${REPO}/releases/latest`
  };
}

module.exports = { latestRelease, REPO };
