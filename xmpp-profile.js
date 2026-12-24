// XMPP profile bot: logs in as a bot account on our own Prosody,
// subscribes to Vel's JID, tracks presence live, and refreshes the
// XEP-0054 (vcard-temp) contact info every 24 hours.
// Env: XMPP_BOT_JID, XMPP_BOT_PASSWORD, XMPP_TARGET_JID, XMPP_CONNECT_HOST
const net = require('net');
const tls = require('tls');
const fs = require('fs');
const path = require('path');

const BOT_JID = process.env.XMPP_BOT_JID || '';
const BOT_PASSWORD = process.env.XMPP_BOT_PASSWORD || '';
const TARGET = (process.env.XMPP_TARGET_JID || 'ilikepancakes@weeb.onl').toLowerCase();
const DOMAIN = BOT_JID.split('@')[1] || 'xmpp.ilikepancakes.ink';
const CONNECT_HOST = process.env.XMPP_CONNECT_HOST || DOMAIN;
const CACHE_FILE = process.env.XMPP_PROFILE_CACHE || path.join(__dirname, 'xmpp-profile.json');
const DAY = 24 * 60 * 60 * 1000;

const state = {
  configured: Boolean(BOT_JID && BOT_PASSWORD),
  connected: false,
  subscription: null, // none | to | from | both
  presence: null,     // { show, status, type, at }
  vcard: null,        // { fields: [[k,v]], avatar, fn, nickname }
  vcardAt: null,
  lastError: null,
};

try {
  const cached = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  Object.assign(state, cached, { configured: state.configured, connected: false });
} catch {}

function saveCache() {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify({
      subscription: state.subscription, presence: state.presence,
      vcard: state.vcard, vcardAt: state.vcardAt, avatar: state.avatar || null,
    }), { mode: 0o600 });
  } catch {}
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function unesc(s) {
  return String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');
}
function attr(xml, name) {
  const m = xml.match(new RegExp(name + '="([^"]*)"')) || xml.match(new RegExp(name + "='([^']*)'"));
  return m ? unesc(m[1]) : null;
}
function tagText(xml, tag) {
  const m = xml.match(new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>'));
  return m ? unesc(m[1].replace(/<[^>]+>/g, '')).trim() : null;
}

/* Extract complete top-level stanzas from a stream buffer. */
function extractStanzas(buf) {
  const out = [];
  let rest = buf;
  for (;;) {
    const start = rest.indexOf('<');
    if (start === -1) return { stanzas: out, rest: '' };
    rest = rest.slice(start);
    if (rest.startsWith('<?')) {
      const end = rest.indexOf('?>');
      if (end === -1) break;
      rest = rest.slice(end + 2); continue;
    }
    const tagMatch = rest.match(/^<([a-zA-Z0-9:_-]+)/);
    if (!tagMatch) break;
    const tag = tagMatch[1];
    // stream open tag is never closed until disconnect
    if (tag === 'stream:stream') {
      const end = rest.indexOf('>');
      if (end === -1) break;
      out.push(rest.slice(0, end + 1));
      rest = rest.slice(end + 1); continue;
    }
    // scan with depth counting
    let depth = 0, i = 0, done = false;
    while (i < rest.length) {
      const lt = rest.indexOf('<', i);
      if (lt === -1) break;
      const gt = rest.indexOf('>', lt);
      if (gt === -1) break;
      const chunk = rest.slice(lt, gt + 1);
      if (chunk.startsWith('</')) depth--;
      else if (!chunk.endsWith('/>') && !chunk.startsWith('<?') && !chunk.startsWith('<!')) depth++;
      i = gt + 1;
      if (depth === 0) { done = true; break; }
    }
    if (!done) break;
    out.push(rest.slice(0, i));
    rest = rest.slice(i);
  }
  return { stanzas: out, rest };
}

function parseVCard(xml) {
  const fields = [];
  const add = (label, value) => { if (value) fields.push([label, value]); };
  const fn = tagText(xml, 'FN');
  const nickname = tagText(xml, 'NICKNAME');
  add('Full name', fn);
  add('Nickname', nickname);
  add('About', tagText(xml, 'DESC'));
  add('Title', tagText(xml, 'TITLE'));
  add('Role', tagText(xml, 'ROLE'));
  add('Organization', tagText(xml, 'ORGNAME'));
  add('Website', tagText(xml, 'URL'));
  add('Email', tagText(xml, 'USERID'));
  add('Birthday', tagText(xml, 'BDAY'));
  const city = tagText(xml, 'LOCALITY'), country = tagText(xml, 'CTRY');
  add('Location', [city, country].filter(Boolean).join(', ') || null);
  let avatar = null;
  const photo = xml.match(/<PHOTO>([\s\S]*?)<\/PHOTO>/);
  if (photo) {
    const type = tagText(photo[1], 'TYPE');
    const bin = (tagText(photo[1], 'BINVAL') || '').replace(/\s+/g, '');
    const ext = tagText(photo[1], 'EXTVAL');
    if (bin && bin.length < 700000) avatar = 'data:' + (type || 'image/png') + ';base64,' + bin;
    else if (ext && /^https:\/\//.test(ext)) avatar = ext;
  }
  return { fields, avatar, fn, nickname };
}

let socket = null;
let started = false;
let iqSeq = 0;
const pendingIq = new Map();

function send(xml) { if (socket && !socket.destroyed) socket.write(xml); }

function queryVCard() {
  if (!state.connected) return;
  const id = 'vcard-' + (++iqSeq);
  pendingIq.set(id, 'vcard');
  send('<iq type="get" id="' + id + '" to="' + esc(TARGET) + '"><vCard xmlns="vcard-temp"/></iq>');
  // avatar may live in PEP (XEP-0084) instead of the vCard: ask for metadata
  const mid = 'avatar-meta-' + (++iqSeq);
  pendingIq.set(mid, 'avatar-meta');
  send('<iq type="get" id="' + mid + '" to="' + esc(TARGET) +
    '"><pubsub xmlns="http://jabber.org/protocol/pubsub"><items node="urn:xmpp:avatar:metadata"/></pubsub></iq>');
  // also re-probe presence so status is fresh even if we missed updates
  send('<presence to="' + esc(TARGET) + '" type="probe"/>');
}

function handleStanza(xml) {
  if (xml.startsWith('<stream:stream')) return;
  if (xml.startsWith('<stream:features')) {
    if (xml.includes('<starttls') && !socket.encrypted) {
      send('<starttls xmlns="urn:ietf:params:xml:ns:xmpp-tls"/>');
    } else if (xml.includes('<mechanisms') && !state.authed) {
      const auth = Buffer.from('\0' + BOT_JID.split('@')[0] + '\0' + BOT_PASSWORD).toString('base64');
      send('<auth xmlns="urn:ietf:params:xml:ns:xmpp-sasl" mechanism="PLAIN">' + auth + '</auth>');
    } else if (xml.includes('<bind')) {
      const id = 'bind-' + (++iqSeq);
      pendingIq.set(id, 'bind');
      send('<iq type="set" id="' + id + '"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"><resource>tuff</resource></bind></iq>');
    }
    return;
  }
  if (xml.startsWith('<proceed')) {
    const plain = socket;
    plain.removeAllListeners('data');
    socket = tls.connect({ socket: plain, servername: DOMAIN }, () => {
      socket.encrypted = true;
      attach(socket);
      openStream();
    });
    socket.on('error', onSocketError);
    return;
  }
  if (xml.startsWith('<success')) { state.authed = true; openStream(); return; }
  if (xml.startsWith('<failure')) { state.lastError = 'SASL auth failed'; console.error('xmpp-profile: auth failed'); socket.destroy(); return; }

  if (xml.startsWith('<iq')) {
    const id = attr(xml, 'id'), type = attr(xml, 'type'), from = (attr(xml, 'from') || '').toLowerCase();
    const kind = pendingIq.get(id);
    if (kind) pendingIq.delete(id);
    if (kind === 'bind' && type === 'result') {
      state.connected = true;
      state.lastError = null;
      console.log('xmpp-profile: logged in as ' + BOT_JID);
      const rid = 'roster-' + (++iqSeq);
      pendingIq.set(rid, 'roster');
      send('<iq type="get" id="' + rid + '"><query xmlns="jabber:iq:roster"/></iq>');
      send('<presence><show>chat</show><status>tuff profile bot</status></presence>');
      send('<presence to="' + esc(TARGET) + '" type="subscribe"/>');
      queryVCard();
    } else if (kind === 'roster' && type === 'result') {
      const item = xml.match(new RegExp('<item[^>]*jid="' + TARGET.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^>]*>'));
      if (item) state.subscription = attr(item[0], 'subscription');
      saveCache();
    } else if (kind === 'avatar-meta') {
      const info = xml.match(/<info[^>]*>/);
      if (type === 'result' && info) {
        const avatarId = attr(info[0], 'id');
        const avatarType = attr(info[0], 'type') || 'image/png';
        if (avatarId) {
          const did = 'avatar-data-' + (++iqSeq);
          pendingIq.set(did, 'avatar-data:' + avatarType);
          send('<iq type="get" id="' + did + '" to="' + esc(TARGET) +
            '"><pubsub xmlns="http://jabber.org/protocol/pubsub"><items node="urn:xmpp:avatar:data"><item id="' +
            esc(avatarId) + '"/></items></pubsub></iq>');
        }
      }
    } else if (kind && kind.startsWith('avatar-data')) {
      if (type === 'result') {
        const data = (tagText(xml, 'data') || '').replace(/\s+/g, '');
        if (data && data.length < 700000) {
          state.avatar = 'data:' + kind.split(':')[1] + ';base64,' + data;
          console.log('xmpp-profile: PEP avatar updated');
          saveCache();
        }
      }
    } else if (kind === 'vcard') {
      if (type === 'result' && xml.includes('<vCard')) {
        state.vcard = parseVCard(xml);
        state.vcardAt = new Date().toISOString();
        console.log('xmpp-profile: vCard updated (' + state.vcard.fields.length + ' fields)');
      } else {
        state.lastError = 'vCard query ' + type;
        console.log('xmpp-profile: vCard query returned ' + type + ' from ' + from);
      }
      saveCache();
    } else if (type === 'get' || type === 'set') {
      // answer pings etc. politely
      send('<iq type="result" id="' + esc(id || '') + '" to="' + esc(from) + '"/>');
    }
    return;
  }

  if (xml.startsWith('<presence')) {
    const from = (attr(xml, 'from') || '').toLowerCase();
    const type = attr(xml, 'type');
    if (from.split('/')[0] !== TARGET) return;
    if (type === 'subscribe') {
      // Vel adding the bot back: approve
      send('<presence to="' + esc(TARGET) + '" type="subscribed"/>');
      send('<presence to="' + esc(TARGET) + '" type="subscribe"/>');
      return;
    }
    if (type === 'subscribed' || type === 'unsubscribed') {
      state.subscription = type === 'subscribed' ? 'to' : 'none';
      saveCache();
      if (type === 'subscribed') queryVCard();
      return;
    }
    state.presence = {
      type: type || 'available',
      show: tagText(xml, 'show'),
      status: tagText(xml, 'status'),
      at: new Date().toISOString(),
    };
    saveCache();
  }
}

function openStream() {
  send('<?xml version="1.0"?><stream:stream to="' + esc(DOMAIN) +
    '" xmlns="jabber:client" xmlns:stream="http://etherx.jabber.org/streams" version="1.0">');
}

let buffer = '';
function attach(sock) {
  sock.setEncoding('utf8');
  sock.on('data', (chunk) => {
    buffer += chunk;
    const { stanzas, rest } = extractStanzas(buffer);
    buffer = rest;
    stanzas.forEach(handleStanza);
  });
}

let retryMs = 5000;
function onSocketError(err) {
  state.lastError = err.message;
  console.error('xmpp-profile: socket error', err.message);
}
function connect() {
  if (!state.configured) return;
  state.authed = false;
  buffer = '';
  socket = net.connect(5222, CONNECT_HOST, () => { retryMs = 5000; openStream(); });
  attach(socket);
  socket.on('error', onSocketError);
  socket.on('close', () => {
    const was = state.connected;
    state.connected = false;
    if (was) console.log('xmpp-profile: disconnected, reconnecting');
    setTimeout(connect, retryMs);
    retryMs = Math.min(retryMs * 2, 300000);
  });
  socket.setTimeout(0);
}

function start() {
  if (started || !state.configured) return;
  started = true;
  connect();
  // XEP-0054 refresh every 24 hours (and presence probe with it)
  setInterval(queryVCard, DAY);
  // keepalive whitespace ping
  setInterval(() => send(' '), 60000);
}

function getProfile() {
  const p = state.presence;
  let status = null, statusText;
  if (!state.configured) {
    statusText = 'set XMPP_BOT_JID + XMPP_BOT_PASSWORD in .env to enable';
  } else if (p && p.type !== 'unavailable') {
    status = { chat: 'online', away: 'idle', xa: 'idle', dnd: 'dnd' }[p.show] || 'online';
    statusText = status + (p.status ? ' — ' + p.status : '');
  } else if (p && p.type === 'unavailable') {
    status = 'offline';
    statusText = 'offline' + (p.status ? ' — ' + p.status : '');
  } else if (state.subscription === 'to' || state.subscription === 'both') {
    statusText = 'subscribed, waiting for presence';
  } else {
    statusText = 'waiting for ' + TARGET + ' to accept ' + BOT_JID + ' as a contact';
  }
  const v = state.vcard || { fields: [] };
  return {
    title: 'XMPP',
    avatar: v.avatar || state.avatar || null,
    displayName: v.fn || v.nickname || TARGET.split('@')[0],
    username: TARGET,
    status, statusText,
    url: 'xmpp:' + TARGET,
    fields: [
      ['JID', TARGET],
      ['Server', TARGET.split('@')[1]],
      ...v.fields,
      ...(state.vcardAt ? [['Contact info updated', new Date(state.vcardAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })]] : []),
    ],
  };
}

module.exports = { start, getProfile, queryVCard, _state: state };
