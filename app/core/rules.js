'use strict';
// 振り分けルール
// rule = { id, enabled, match: 'all'|'any', conditions: [{ field, value }], folder, accountIds: [] (空=全アカウント), markRead }
// field: from(差出人アドレス) | fromDomain | fromName | subject | to

const FIELD_LABELS = {
  from: '差出人が',
  fromDomain: '差出人のドメインが',
  fromName: '差出人名に含む',
  subject: '件名に含む',
  to: '宛先に含む'
};

const lc = s => String(s || '').toLowerCase().trim();

function testCondition(cond, msg) {
  const v = lc(cond.value);
  if (!v) return false;
  const fromAddr = lc(msg.from && msg.from.address);
  switch (cond.field) {
    case 'from': return fromAddr === v || fromAddr.includes(v);
    case 'fromDomain': {
      const d = fromAddr.split('@')[1] || '';
      const want = v.replace(/^@/, '');
      return d === want || d.endsWith('.' + want);
    }
    case 'fromName': return lc(msg.from && msg.from.name).includes(v);
    case 'subject': return lc(msg.subject).includes(v);
    case 'to': return (msg.to || []).concat(msg.cc || []).some(a => lc(a.address).includes(v) || lc(a.name).includes(v));
    default: return false;
  }
}

function ruleAppliesToAccount(rule, accountId) {
  return !rule.accountIds || rule.accountIds.length === 0 || rule.accountIds.includes(accountId);
}

function matchRule(rule, msg) {
  if (!rule.enabled || !rule.folder || !rule.conditions || rule.conditions.length === 0) return false;
  const results = rule.conditions.map(c => testCondition(c, msg));
  return rule.match === 'any' ? results.some(Boolean) : results.every(Boolean);
}

/** 最初に当てはまったルールを返す（上にあるルールが優先） */
function findRule(rules, accountId, msg) {
  return (rules || []).find(r => ruleAppliesToAccount(r, accountId) && matchRule(r, msg)) || null;
}

/** 既存メールに適用するための IMAP SEARCH 条件を作る */
function toImapSearch(rule) {
  const parts = rule.conditions.filter(c => lc(c.value)).map(c => {
    const v = String(c.value).trim();
    switch (c.field) {
      case 'from': return { from: v };
      case 'fromDomain': return { from: '@' + v.replace(/^@/, '') };
      case 'fromName': return { from: v };
      case 'subject': return { subject: v };
      case 'to': return { or: [{ to: v }, { cc: v }] };
      default: return null;
    }
  }).filter(Boolean);
  if (parts.length === 0) return null;
  if (rule.match === 'any' && parts.length > 1) return { or: parts };
  return Object.assign({}, ...parts.map(p => p.or ? { or: p.or } : p));
}

module.exports = { findRule, matchRule, testCondition, toImapSearch, FIELD_LABELS, ruleAppliesToAccount };
