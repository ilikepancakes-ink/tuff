'use strict';
/* WeeChat-style SSH TUI for ilikepancakes.ink.
   Anyone can connect (any username, no password); they get an IRC-like
   client where each "channel" is a page of the real site, fetched live. */
const fs = require('fs');
const { Server } = require('ssh2');

const HOST = process.env.SSH_TUI_HOST || '0.0.0.0';
const PORT = parseInt(process.env.SSH_TUI_PORT || '2222', 10);
const SITE = process.env.SITE_URL || 'https://ilikepancakes.ink';
const HOST_KEY = process.env.SSH_TUI_HOST_KEY || '/opt/tuff-ssh/host_key';

const CHANNELS = [
  { name: '#home',    title: 'ilikepancakes.ink — home' },
  { name: '#aboutme', title: 'about vel',        path: '/abutmw' },
  { name: '#links',   title: 'links',            page: 'links' },
  { name: '#blog',    title: 'blog',             page: 'blog' },
  { name: '#contact', title: 'contact',          page: 'contact' },
  { name: '#donate',  title: 'donate',           path: '/donate' },
];
const COMMANDS = {
  '/home': '#home', '/aboutme': '#aboutme', '/about': '#aboutme',
  '/links': '#links', '/blog': '#blog', '/contact': '#contact',
  '/donate': '#donate',
};

/* ---------- live content ---------- */
function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|fieldset|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}
async function fetchText(path) {
  const res = await fetch(SITE + path, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}
async function channelContent(ch) {
  if (ch.name === '#home') return null; /* MOTD is static */
  if (ch.page === 'blog') {
    const posts = JSON.parse(await fetchText('/api/posts'));
    const lines = ['latest posts (full blog: ' + SITE + '/blog)', ''];
    (Array.isArray(posts) ? posts : posts.posts || []).slice(0, 10).forEach(p => {
      lines.push('* ' + (p.title || 'untitled') +
        (p.created_at ? '  (' + String(p.created_at).slice(0, 10) + ')' : ''));
      if (p.slug) lines.push('  ' + SITE + '/blogs/post/' + p.slug);
    });
    return lines;
  }
  if (ch.page === 'links' || ch.page === 'contact') {
    const html = await fetchText('/');
    const lines = [];
    const re = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html))) {
      const label = m[2].replace(/<[^>]+>/g, '').trim();
      const href = m[1];
      if (!label || href.startsWith('#') || href === '/') continue;
      if (ch.page === 'contact' && !/mail|discord|matrix|xmpp/i.test(label + href)) continue;
      lines.push(label.padEnd(12) + ' ' + (href.startsWith('http') || href.startsWith('mailto:') ? href : SITE + href));
    }
    return [...new Set(lines)];
  }
  return stripHtml(await fetchText(ch.path));
}

/* ---------- TUI ---------- */
const ESC = '\x1b[';
const C = {
  reset: ESC + '0m', bold: ESC + '1m',
  titleBar: ESC + '37;44m', statusBar: ESC + '30;47m',
  bufferActive: ESC + '1;37;44m', buffer: ESC + '37m',
  nickVel: ESC + '1;35m', nickBot: ESC + '1;36m', nickGuest: ESC + '1;32m',
  time: ESC + '90m', sys: ESC + '33m', motd: ESC + '36m',
  border: ESC + '90m', input: ESC + '37m',
};
function pad(str, width) {
  str = String(str);
  if (str.length > width) return str.slice(0, width);
  return str + ' '.repeat(width - str.length);
}
function wrap(text, width) {
  const out = [];
  for (const raw of String(text).split('\n')) {
    let line = raw;
    if (!line) { out.push(''); continue; }
    while (line.length > width) {
      let cut = line.lastIndexOf(' ', width);
      if (cut < width * 0.4) cut = width;
      out.push(line.slice(0, cut));
      line = line.slice(cut).trimStart();
    }
    out.push(line);
  }
  return out;
}
const now = () => new Date().toTimeString().slice(0, 5);

class Session {
  constructor(stream, username) {
    this.stream = stream;
    this.nick = (username || 'guest').replace(/[^\w-]/g, '').slice(0, 16) || 'guest';
    this.cols = 80; this.rows = 24;
    this.current = '#home';
    this.input = '';
    this.history = []; this.histIdx = -1;
    this.buffers = {};
    for (const ch of CHANNELS) this.buffers[ch.name] = [];
    this.motd();
  }
  line(channel, nick, text, nickColor) {
    const color = nickColor || (nick === 'vel' ? C.nickVel : nick === this.nick ? C.nickGuest : C.nickBot);
    this.buffers[channel].push({ time: now(), nick, text, color });
  }
  sys(channel, text) { this.buffers[channel].push({ time: now(), nick: '--', text, color: C.sys }); }
  motd() {
    const b = '#home';
    this.sys(b, 'Connected to ilikepancakes.ink (WeeChat-style SSH TUI)');
    this.sys(b, 'MOTD: welcome to vel\'s little corner of the internet :3');
    this.sys(b, 'Each channel is a page of the real site, fetched live:');
    this.line(b, 'vel', '/aboutme  - who i am', C.nickVel);
    this.line(b, 'vel', '/links    - all my socials', C.nickVel);
    this.line(b, 'vel', '/blog     - latest blog posts', C.nickVel);
    this.line(b, 'vel', '/contact  - how to reach me', C.nickVel);
    this.line(b, 'vel', '/donate   - monero wallet', C.nickVel);
    this.line(b, 'vel', '/home     - back to this channel', C.nickVel);
    this.line(b, 'vel', '/leave    - disconnect (from #home; elsewhere returns home)', C.nickVel);
    this.line(b, 'vel', '/help     - show commands again', C.nickVel);
    this.sys(b, 'Type a command and hit enter. Anything else is just chat with yourself lol');
  }
  async switchTo(name) {
    this.current = name;
    const ch = CHANNELS.find(c => c.name === name);
    if (name !== '#home' && this.buffers[name].length === 0) {
      this.sys(name, 'Now talking in ' + name + ' — ' + ch.title);
      this.sys(name, 'Topic: live content from ' + SITE);
      try {
        const lines = await channelContent(ch);
        for (const l of lines || []) this.line(name, 'vel', l, C.nickVel);
      } catch (e) {
        this.sys(name, 'could not fetch live content (' + e.message + '), try again in a bit');
      }
      this.sys(name, 'Type /home to go back, /leave to disconnect');
    }
    this.render();
  }
  async submit() {
    const text = this.input.trim();
    this.input = '';
    if (!text) { this.render(); return; }
    this.history.unshift(text); this.histIdx = -1;
    if (text.startsWith('/')) {
      const cmd = text.split(/\s+/)[0].toLowerCase();
      if (COMMANDS[cmd]) { await this.switchTo(COMMANDS[cmd]); return; }
      if (cmd === '/leave' || cmd === '/quit' || cmd === '/exit') {
        if (this.current === '#home') { this.close(); return; }
        await this.switchTo('#home'); return;
      }
      if (cmd === '/help') { this.motd(); this.current = '#home'; this.render(); return; }
      if (cmd === '/clear') { this.buffers[this.current] = []; this.render(); return; }
      this.sys(this.current, 'Unknown command: ' + cmd + ' (try /help)');
      this.render(); return;
    }
    this.line(this.current, this.nick, text);
    this.render();
  }
  close() {
    this.stream.write(ESC + '?25h' + ESC + '?1049l' + 'bye :3\r\n');
    this.stream.end();
  }
  render() {
    const { cols, rows } = this;
    const bufW = Math.min(18, Math.max(12, Math.floor(cols * 0.18)));
    const nickW = cols >= 100 ? 16 : 0;
    const chatW = cols - bufW - nickW - 2;
    const chatH = rows - 3; /* title, status, input */
    const ch = CHANNELS.find(c => c.name === this.current);
    let out = ESC + 'H';

    /* title bar */
    const title = ' ' + this.current + ' — ' + ch.title + '  [ilikepancakes.ink]';
    out += C.titleBar + pad(title, cols) + C.reset + '\r\n';

    /* chat lines, wrapped */
    const wrapped = [];
    for (const msg of this.buffers[this.current]) {
      const prefixPlain = msg.time + ' ' + msg.nick.padStart(10) + ' | ';
      const body = wrap(msg.text, chatW - prefixPlain.length);
      body.forEach((part, i) => {
        if (i === 0) wrapped.push(C.time + msg.time + C.reset + ' ' + msg.color + msg.nick.padStart(10) + C.reset + ' ' + C.border + '|' + C.reset + ' ' + part);
        else wrapped.push(' '.repeat(prefixPlain.length) + part);
      });
    }
    const visible = wrapped.slice(-chatH);
    while (visible.length < chatH) visible.unshift('');

    const nicks = ['@vel', '@ChanServ', this.nick];
    for (let i = 0; i < chatH; i++) {
      /* buffer list */
      let bufCell;
      const chan = CHANNELS[i];
      if (chan) {
        const label = (i + 1) + '.' + chan.name;
        bufCell = chan.name === this.current
          ? C.bufferActive + pad(' ' + label, bufW) + C.reset
          : C.buffer + pad(' ' + label, bufW) + C.reset;
      } else bufCell = pad('', bufW);
      let row = bufCell + C.border + '|' + C.reset;
      /* pad chat cell accounting for ANSI codes */
      const plainLen = visible[i].replace(/\x1b\[[0-9;]*m/g, '').length;
      row += visible[i] + ' '.repeat(Math.max(0, chatW - plainLen));
      if (nickW) {
        row += C.border + '|' + C.reset;
        const nick = nicks[i] || '';
        const nickColor = nick === '@vel' ? C.nickVel : nick === this.nick ? C.nickGuest : C.nickBot;
        row += nick ? nickColor + pad(' ' + nick, nickW) + C.reset : pad('', nickW);
      }
      out += row + '\r\n';
    }

    /* status bar */
    const status = ' [' + now() + '] [' + this.nick + '] [' + CHANNELS.findIndex(c => c.name === this.current) + 1 + ':' + this.current + ']';
    out += C.statusBar + pad(status, cols) + C.reset + '\r\n';
    /* input */
    out += C.input + '[' + this.current + '] ' + this.input + ESC + 'K' + C.reset;
    this.stream.write(out);
  }
  start() {
    this.stream.write(ESC + '?1049h' + ESC + '2J');
    this.render();
    this.stream.on('data', async (data) => {
      const s = data.toString('utf8');
      for (const ch of s) {
        if (ch === '\r' || ch === '\n') { await this.submit(); }
        else if (ch === '\x7f' || ch === '\b') { this.input = this.input.slice(0, -1); this.render(); }
        else if (ch === '\x03' || ch === '\x04') { this.close(); return; }
        else if (ch >= ' ') { this.input += ch; this.render(); }
      }
      /* arrow keys arrive as escape sequences */
      if (s === ESC + 'A' && this.history.length) {
        this.histIdx = Math.min(this.histIdx + 1, this.history.length - 1);
        this.input = this.history[this.histIdx]; this.render();
      } else if (s === ESC + 'B') {
        this.histIdx = Math.max(this.histIdx - 1, -1);
        this.input = this.histIdx >= 0 ? this.history[this.histIdx] : ''; this.render();
      }
    });
  }
}

const MAX_TOTAL = 100, MAX_PER_IP = 5;
const ipCounts = new Map();
let totalConns = 0;
const server = new Server({ hostKeys: [fs.readFileSync(HOST_KEY)] }, (client, info) => {
  const ip = info.ip || 'unknown';
  if (totalConns >= MAX_TOTAL || (ipCounts.get(ip) || 0) >= MAX_PER_IP) {
    client.end(); return;
  }
  totalConns++; ipCounts.set(ip, (ipCounts.get(ip) || 0) + 1);
  const idle = setTimeout(() => client.end(), 30 * 60 * 1000);
  client.on('close', () => {
    clearTimeout(idle); totalConns--;
    ipCounts.set(ip, Math.max(0, (ipCounts.get(ip) || 1) - 1));
  });
  let username = 'guest';
  client.on('authentication', (ctx) => { username = ctx.username; ctx.accept(); });
  client.on('ready', () => {
    client.on('session', (accept) => {
      const session = accept();
      let term = null;
      session.on('pty', (acceptPty, reject, info) => {
        term = info; acceptPty();
      });
      session.on('window-change', (acceptW, reject, info) => {
        if (term) { term.cols = info.cols; term.rows = info.rows; }
        if (session._tui) {
          session._tui.cols = info.cols; session._tui.rows = info.rows;
          session._tui.render();
        }
        acceptW();
      });
      session.on('shell', (acceptShell) => {
        const stream = acceptShell();
        const tui = new Session(stream, username);
        if (term) { tui.cols = term.cols; tui.rows = term.rows; }
        session._tui = tui;
        tui.start();
      });
      session.on('exec', (acceptExec, reject, info) => {
        const stream = acceptExec();
        stream.write('This is a TUI, connect without a command: ssh ilikepancakes.ink\r\n');
        stream.exit(0); stream.end();
      });
    });
  });
  client.on('error', () => {});
});
server.listen(PORT, HOST, () => console.log('tuff-ssh TUI on ' + HOST + ':' + PORT));
