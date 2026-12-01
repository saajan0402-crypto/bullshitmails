'use strict';
// 設定（アカウント・ルール・各種設定）とメール一覧キャッシュの保存
// パスワードは crypto.encrypt / decrypt（Electron の safeStorage = Windows DPAPI）で暗号化して保存する
const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  notifications: true,
  showPreview: false,
  theme: 'system',
  weekStart: 0,
  google: {},
  autoCopyOtp: true,
  loadRemoteImages: false,
  minimizeToTray: true,
  launchAtLogin: false
};

class Store {
  constructor(dir, crypto) {
    this.dir = dir;
    this.crypto = crypto || { encrypt: s => 'plain:' + Buffer.from(s).toString('base64'), decrypt: s => Buffer.from(s.replace(/^plain:/, ''), 'base64').toString() };
    this.file = path.join(dir, 'config.json');
    this.cacheDir = path.join(dir, 'cache');
    fs.mkdirSync(this.cacheDir, { recursive: true });
    this.data = { accounts: [], rules: [], settings: { ...DEFAULT_SETTINGS } };
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = { ...this.data, ...raw, settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) } };
    } catch (e) { /* 初回 */ }
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  // ---- accounts ----
  listAccounts() {
    return this.data.accounts.map(({ secret, ...a }) => a);
  }
  getAccountWithPassword(id) {
    const a = this.data.accounts.find(x => x.id === id);
    if (!a) return null;
    const { secret, ...rest } = a;
    return { ...rest, password: secret ? this.crypto.decrypt(secret) : '' };
  }
  upsertAccount(acc) {
    const { password, ...rest } = acc;
    const i = this.data.accounts.findIndex(x => x.id === acc.id);
    const prev = i >= 0 ? this.data.accounts[i] : {};
    const next = { ...prev, ...rest };
    if (password) next.secret = this.crypto.encrypt(password);
    if (i >= 0) this.data.accounts[i] = next; else this.data.accounts.push(next);
    this.save();
    return this.listAccounts().find(a => a.id === acc.id);
  }
  removeAccount(id) {
    this.data.accounts = this.data.accounts.filter(a => a.id !== id);
    this.data.rules.forEach(r => { if (r.accountIds) r.accountIds = r.accountIds.filter(x => x !== id); });
    this.save();
    fs.rmSync(path.join(this.cacheDir, id), { recursive: true, force: true });
  }
  reorderAccounts(ids) {
    this.data.accounts.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    this.save();
  }

  // ---- rules ----
  listRules() { return this.data.rules; }
  upsertRule(rule) {
    const i = this.data.rules.findIndex(r => r.id === rule.id);
    if (i >= 0) this.data.rules[i] = rule; else this.data.rules.unshift(rule);
    this.save();
    return rule;
  }
  removeRule(id) {
    this.data.rules = this.data.rules.filter(r => r.id !== id);
    this.save();
  }

  // ---- secrets（暗号化して保存：Googleのトークンなど） ----
  getSecret(name) {
    const v = (this.data.secrets || {})[name];
    if (!v) return null;
    try { return this.crypto.decrypt(v); } catch (e) { return null; }
  }
  setSecret(name, value) {
    this.data.secrets = this.data.secrets || {};
    if (value == null || value === '') delete this.data.secrets[name];
    else this.data.secrets[name] = this.crypto.encrypt(String(value));
    this.save();
  }

  // ---- settings ----
  getSettings() { return this.data.settings; }
  setSettings(patch) {
    this.data.settings = { ...this.data.settings, ...patch };
    this.save();
    return this.data.settings;
  }

  // ---- cache ----
  cacheFile(accountId, mailbox) {
    const safe = Buffer.from(mailbox).toString('base64url');
    return path.join(this.cacheDir, accountId, safe + '.json');
  }
  readCache(accountId, mailbox) {
    try { return JSON.parse(fs.readFileSync(this.cacheFile(accountId, mailbox), 'utf8')); } catch (e) { return null; }
  }
  writeCache(accountId, mailbox, data) {
    const f = this.cacheFile(accountId, mailbox);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(data));
  }
}

module.exports = { Store, DEFAULT_SETTINGS };
