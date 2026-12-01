// Webアプリ版の api.js と同じ形。通信はアプリ本体（Node側）を通して Cloudflare Worker へ。
const bsm = () => window.bsm.todo;

async function call(method, path, body) {
  const { status, data } = await bsm().request(method, path, body);
  if (status === 409) {
    const e = new Error('conflict');
    e.conflict = true;
    e.current = data.current;
    throw e;
  }
  if (status < 200 || status >= 300) throw new Error((data && data.error) || `HTTP ${status}`);
  return data;
}

const readBase64 = file => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

export const api = {
  sync: since => call('GET', `/api/sync?since=${since}`),
  put: (kind, id, body) => call('PUT', `/api/${kind}/${id}`, body),
  remove: (kind, id, rev) => call('DELETE', `/api/${kind}/${id}?rev=${rev}`),
  uploadImage: async file => {
    if (file.size > 10 * 1024 * 1024) throw new Error('画像は10MBまでです');
    return bsm().upload(await readBase64(file), file.type || 'image/png');
  }
};
