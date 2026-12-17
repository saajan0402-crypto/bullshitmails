'use strict';
const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

const EVENTS = ['status', 'new', 'mailbox', 'mailboxes', 'otp-copied', 'open-message', 'update', 'gcal-status'];

async function raw(channel) { return ipcRenderer.invoke(channel); }

contextBridge.exposeInMainWorld('bsm', {
  platform: 'desktop',
  init: () => call('app:init'),
  detect: email => call('account:detect', email),
  saveAccount: acc => call('account:save', acc),
  removeAccount: id => call('account:remove', id),
  reorderAccounts: ids => call('account:reorder', ids),
  list: (accountId, mailbox, opts) => call('mail:list', accountId, mailbox, opts),
  unified: () => call('mail:unified'),
  mailboxes: accountId => call('mail:mailboxes', accountId),
  get: (accountId, mailbox, uid) => call('mail:get', accountId, mailbox, uid),
  setSeen: (accountId, mailbox, uid, seen) => call('mail:setSeen', accountId, mailbox, uid, seen),
  setFlagged: (accountId, mailbox, uid, flagged) => call('mail:setFlagged', accountId, mailbox, uid, flagged),
  flagged: (accountId, mailbox) => call('mail:flagged', accountId, mailbox),
  move: (accountId, mailbox, uid, dest) => call('mail:move', accountId, mailbox, uid, dest),
  archive: (accountId, mailbox, uid) => call('mail:archive', accountId, mailbox, uid),
  trash: (accountId, mailbox, uid) => call('mail:trash', accountId, mailbox, uid),
  search: (accountId, mailbox, q) => call('mail:search', accountId, mailbox, q),
  refreshAll: () => call('mail:refreshAll'),
  send: (accountId, draft) => call('mail:send', accountId, draft),
  createFolder: (accountId, name) => call('mail:createFolder', accountId, name),
  prefetch: (accountId, mailbox, uids) => call('mail:prefetch', accountId, mailbox, uids),
  markAllRead: (accountId, mailbox) => call('mail:markAllRead', accountId, mailbox),
  deleteFolder: (accountId, mailbox, mode) => call('folder:delete', accountId, mailbox, mode),
  moveFolder: (accountId, path, parent) => call('folder:move', accountId, path, parent),
  renameFolder: (accountId, path, name) => call('folder:rename', accountId, path, name),
  exportConfig: () => call('config:exportFile'),
  importConfig: () => call('config:importFile'),
  pickFiles: () => call('dialog:pickFiles'),
  saveAttachment: (accountId, mailbox, uid, index) => call('attachment:save', accountId, mailbox, uid, index),
  saveRule: (rule, opts) => call('rule:save', rule, opts),
  removeRule: id => call('rule:remove', id),
  countRule: rule => call('rule:count', rule),
  reorderRules: ids => call('rule:reorder', ids),
  setSettings: patch => call('settings:set', patch),
  copy: text => call('clipboard:write', text),
  saveText: (name, text) => call('file:saveText', name, text),
  openExternal: url => call('shell:open', url),
  todo: {
    request: (method, path, body) => call('todo:request', method, path, body),
    upload: (base64, type) => call('todo:upload', base64, type),
    connect: url => call('todo:connect', url),
    disconnect: () => call('todo:disconnect'),
    useCompany: () => call('todo:useCompany')
  },
  biz: {
    status: () => call('biz:status'),
    check: url => call('biz:check', url),
    request: (method, path, body) => call('biz:request', method, path, body),
    setup: (url, info) => call('biz:setup', url, info),
    join: (url, code) => call('biz:join', url, code),
    disconnect: () => call('biz:disconnect'),
    shareGoogle: () => call('biz:shareGoogle'),
    readKintai: file => call('biz:readKintai', file)
  },
  gcal: {
    status: () => call('gcal:status'),
    saveClient: (id, secret) => call('gcal:saveClient', id, secret),
    signIn: () => call('gcal:signIn'),
    cancelSignIn: () => call('gcal:cancelSignIn'),
    signOut: () => call('gcal:signOut'),
    suggestGuests: (q, exclude) => call('contacts:suggest', q, exclude),
    warmGuests: () => call('contacts:warm'),
    useCompany: () => call('gcal:useCompany'),
    calendars: () => call('gcal:calendars'),
    events: (ids, timeMin, timeMax) => call('gcal:events', ids, timeMin, timeMax),
    create: (ev, opts) => call('gcal:create', ev, opts),
    update: (ev, opts) => call('gcal:update', ev, opts),
    move: (ev, opts) => call('gcal:move', ev, opts),
    remove: (ev, opts) => call('gcal:delete', ev, opts),
    color: ev => call('gcal:color', ev),
    setHidden: ids => call('gcal:setHidden', ids)
  },
  updateState: () => call('update:state'),
  checkUpdate: () => raw('update:check').catch(() => null),
  installUpdate: () => raw('update:install'),
  on: (event, cb) => {
    if (!EVENTS.includes(event)) return () => {};
    const fn = (_e, data) => cb(data);
    ipcRenderer.on(event, fn);
    return () => ipcRenderer.removeListener(event, fn);
  }
});
