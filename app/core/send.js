'use strict';
// 送信（SMTP）
const nodemailer = require('nodemailer');
const MailComposer = require('nodemailer/lib/mail-composer');
const fs = require('fs');
const path = require('path');

function transportFor(account) {
  return nodemailer.createTransport({
    host: account.smtp.host,
    port: account.smtp.port,
    secure: account.smtp.secure !== false,
    requireTLS: account.smtp.secure === false && !account.smtp.insecure, // insecure はテスト用
    auth: { user: account.username || account.email, pass: account.password },
    connectionTimeout: 15000,
    greetingTimeout: 15000
  });
}

async function verifySmtp(account) {
  const t = transportFor(account);
  try { await t.verify(); } finally { t.close(); }
}

function splitAddresses(s) {
  return String(s || '').split(/[,、;\n]/).map(x => x.trim()).filter(Boolean);
}

/**
 * draft = { to, cc, bcc, subject, text, inReplyTo, references, attachments: [filePath] }
 * @returns raw message Buffer（送信済みフォルダに保存する用）
 */
async function sendMail(account, draft) {
  const fromName = account.displayName || '';
  const mail = {
    from: fromName ? { name: fromName, address: account.email } : account.email,
    to: splitAddresses(draft.to),
    cc: splitAddresses(draft.cc),
    bcc: splitAddresses(draft.bcc),
    subject: draft.subject || '',
    text: draft.text || '',
    inReplyTo: draft.inReplyTo || undefined,
    references: draft.references && draft.references.length ? draft.references : undefined
  };
  if (mail.to.length + mail.cc.length + mail.bcc.length === 0) throw new Error('宛先を入力してください');
  // PC版はファイルの場所、スマホ版は中身（base64）を直接渡す
  const attachments = (draft.attachments || []).map(a => (typeof a === 'string'
    ? { filename: path.basename(a), path: a }
    : { filename: a.name, content: Buffer.from(a.base64, 'base64') }));
  const raw = await new MailComposer({ ...mail, attachments }).compile().build();
  const t = transportFor(account);
  try {
    await t.sendMail({ envelope: { from: account.email, to: [...mail.to, ...mail.cc, ...mail.bcc] }, raw });
  } finally { t.close(); }
  return raw;
}

module.exports = { sendMail, verifySmtp };
