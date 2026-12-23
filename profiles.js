// Live profile lookups for the contact/links windows.
// Server-side so tokens stay secret and CORS is a non-issue.
// Env: DISCORD_BOT_TOKEN (profile + presence via gateway), XMPP_BOT_* (see xmpp-profile.js)
const https = require('https');

const DISCORD_USER_ID = process.env.DISCORD_USER_ID || '1141746562922459136';

function httpsGet(url, headers) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: Object.assign({ 'User-Agent': 'tuff-site (ilikepancakes.ink)' }, headers || {}) }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return resolve(httpsGet(new URL(res.headers.location, url).toString(), headers));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 2e6) req.destroy(); });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.setTimeout(8000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function getJson(url, headers) {
  const r = await httpsGet(url, headers);
  if (r.status !== 200) throw new Error('HTTP ' + r.status);
  return JSON.parse(r.body);
}

function stripHtml(s) {
  if (!s) return '';
  return s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&rsquo;/g, "'").replace(/&nbsp;/g, ' ').replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
    .replace(/\n{3,}/g, '\n\n').trim();
}
function og(html, prop) {
  const m = html.match(new RegExp('property="og:' + prop + '" content="([^"]*)"'));
  return m ? stripHtml(m[1]) : '';
}
function fmtDate(d) {
  if (!d) return null;
  const date = new Date(d);
  return isNaN(date) ? String(d) : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
function fields(pairs) {
  return pairs.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => [k, String(v)]);
}

/* ---------------- Discord presence (gateway) ---------------- */
const discordPresence = { status: null, activities: [], connected: false, intentsBlocked: false };
let discordIntents = 1 | 2 | 256;
let gatewayStarted = false;
function startDiscordGateway() {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token || gatewayStarted || typeof WebSocket === 'undefined') return;
  gatewayStarted = true;
  let heartbeat = null, seq = null, retryMs = 5000;
  function connect() {
    const ws = new WebSocket('wss://gateway.discord.gg/?v=10&encoding=json');
    ws.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.s) seq = msg.s;
      if (msg.op === 10) { // hello
        clearInterval(heartbeat);
        heartbeat = setInterval(() => { try { ws.send(JSON.stringify({ op: 1, d: seq })); } catch {} }, msg.d.heartbeat_interval);
        ws.send(JSON.stringify({
          op: 2,
          d: {
            token,
            intents: discordIntents, // GUILDS | GUILD_MEMBERS | GUILD_PRESENCES (privileged: enable in dev portal)
            properties: { os: 'linux', browser: 'tuff-site', device: 'tuff-site' },
          },
        }));
      }
      if (msg.op === 0 && msg.t === 'READY') { discordPresence.connected = true; retryMs = 5000; }
      if (msg.op === 0 && msg.t === 'GUILD_CREATE' && Array.isArray(msg.d.presences)) {
        const p = msg.d.presences.find((x) => x.user && x.user.id === DISCORD_USER_ID);
        if (p) { discordPresence.status = p.status; discordPresence.activities = p.activities || []; }
      }
      if (msg.op === 0 && msg.t === 'PRESENCE_UPDATE' && msg.d.user && msg.d.user.id === DISCORD_USER_ID) {
        discordPresence.status = msg.d.status;
        discordPresence.activities = msg.d.activities || [];
      }
    };
    ws.onclose = (ev) => {
      discordPresence.connected = false;
      if (ev && ev.code === 4014 && discordIntents !== 1) {
        // privileged intents not enabled in the dev portal: fall back so the
        // gateway at least connects; presence stays empty until enabled
        discordIntents = 1;
        discordPresence.intentsBlocked = true;
        console.error('discord gateway: privileged intents disallowed (4014), enable Presence + Server Members intents');
      }
      clearInterval(heartbeat);
      setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, 120000);
    };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }
  connect();
}

/* ---------------- per-service profiles ---------------- */
const BADGES = [[1, 'Discord Staff'], [2, 'Partner'], [4, 'HypeSquad Events'], [8, 'Bug Hunter'], [64, 'HypeSquad Bravery'], [128, 'HypeSquad Brilliance'], [256, 'HypeSquad Balance'], [512, 'Early Supporter'], [16384, 'Bug Hunter Gold'], [131072, 'Early Verified Bot Developer'], [4194304, 'Active Developer']];

const handlers = {
  async github() {
    const headers = { Accept: 'application/vnd.github+json' };
    if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
    const u = await getJson('https://api.github.com/users/ilikepancakes-ink', headers);
    return {
      title: 'GitHub', avatar: u.avatar_url, displayName: u.name || u.login, username: '@' + u.login,
      status: null, statusText: 'GitHub has no online status',
      url: u.html_url,
      fields: fields([
        ['Bio', u.bio], ['Location', u.location], ['Company', u.company],
        ['Public repos', u.public_repos], ['Public gists', u.public_gists],
        ['Followers', u.followers], ['Following', u.following],
        ['Joined', fmtDate(u.created_at)], ['Last updated', fmtDate(u.updated_at)],
        ['User ID', u.id],
      ]),
    };
  },

  async mastodon() {
    const u = await getJson('https://woof.tech/api/v1/accounts/lookup?acct=ilikepancakes_ink');
    const extra = (u.fields || []).map((f) => [stripHtml(f.name), stripHtml(f.value)]);
    return {
      title: 'Mastodon', avatar: u.avatar, displayName: u.display_name, username: '@' + u.acct + '@woof.tech',
      status: null, statusText: 'Mastodon has no online status',
      url: u.url,
      fields: fields([
        ['Bio', stripHtml(u.note)], ...extra,
        ['Posts', u.statuses_count], ['Followers', u.followers_count], ['Following', u.following_count],
        ['Last post', fmtDate(u.last_status_at)], ['Joined', fmtDate(u.created_at)],
        ['Locked account', u.locked ? 'yes' : 'no'], ['Bot', u.bot ? 'yes' : 'no'],
      ]),
    };
  },

  async matrix() {
    const u = await getJson('https://tuwunel.desuwa.moe/_matrix/client/v3/profile/%40ilikepancakes%3Adesuwa.moe');
    let avatar = null;
    if (u.avatar_url && u.avatar_url.startsWith('mxc://')) {
      const [, server, media] = u.avatar_url.match(/^mxc:\/\/([^/]+)\/(.+)$/) || [];
      if (server) avatar = 'https://tuwunel.desuwa.moe/_matrix/media/v3/thumbnail/' + server + '/' + media + '?width=128&height=128&method=crop';
    }
    return {
      title: 'Matrix', avatar, displayName: u.displayname || 'ilikepancakes',
      username: '@ilikepancakes:desuwa.moe',
      status: null, statusText: 'presence needs a logged-in client',
      url: 'https://matrix.to/#/@ilikepancakes@desuwa.moe',
      fields: fields([['Homeserver', 'desuwa.moe'], ['Display name', u.displayname]]),
    };
  },

  async discord() {
    const token = process.env.DISCORD_BOT_TOKEN;
    if (!token) {
      return {
        title: 'Discord', avatar: null, displayName: 'ilikepancakes', username: 'user ' + DISCORD_USER_ID,
        status: null, statusText: 'set DISCORD_BOT_TOKEN in .env to enable',
        url: 'https://discord.com/users/' + DISCORD_USER_ID,
        fields: fields([['User ID', DISCORD_USER_ID], ['Profile API', 'waiting for bot token']]),
      };
    }
    startDiscordGateway();
    const u = await getJson('https://discord.com/api/v10/users/' + DISCORD_USER_ID, { Authorization: 'Bot ' + token });
    const avatar = u.avatar
      ? 'https://cdn.discordapp.com/avatars/' + u.id + '/' + u.avatar + '.' + (u.avatar.startsWith('a_') ? 'gif' : 'png') + '?size=128'
      : 'https://cdn.discordapp.com/embed/avatars/' + Number((BigInt(u.id) >> 22n) % 6n) + '.png';
    const created = new Date(Number((BigInt(u.id) >> 22n) + 1420070400000n));
    const badges = BADGES.filter(([bit]) => (u.public_flags & bit) === bit).map(([, n]) => n);
    const activity = (discordPresence.activities || [])
      .map((a) => (a.type === 4 ? (a.state || a.name) : a.name)).filter(Boolean).join(', ');
    return {
      title: 'Discord', avatar, displayName: u.global_name || u.username, username: '@' + u.username,
      status: discordPresence.status,
      statusText: discordPresence.status
        ? discordPresence.status + (activity ? ' — ' + activity : '')
        : (discordPresence.intentsBlocked ? 'enable Presence + Server Members intents for the bot to show status' : discordPresence.connected ? 'presence not visible (bot must share a server with me)' : 'connecting to gateway…'),
      url: 'https://discord.com/users/' + u.id,
      fields: fields([
        ['Status', activity || null],
        ['Badges', badges.join(', ') || null],
        ['Account created', fmtDate(created)],
        ['User ID', u.id],
        ['Bot account', u.bot ? 'yes' : 'no'],
      ]),
    };
  },


  async spacehey() {
    const r = await httpsGet('https://spacehey.com/ilikepancakes');
    if (r.status !== 200) throw new Error('HTTP ' + r.status);
    const text = stripHtml(r.body.replace(/<script.*?<\/script>|<style.*?<\/style>/gs, ' ')).replace(/\s+/g, ' ');
    const grab = (re) => { const m = text.match(re); return m ? m[1].trim() : null; };
    const lastActive = grab(/Last active: (\d+)/);
    return {
      title: 'SpaceHey', avatar: og(r.body, 'image') || null,
      displayName: grab(/About (ilikepancakes\.ink)/) || 'ilikepancakes.ink',
      username: 'spacehey.com/ilikepancakes',
      status: null,
      statusText: lastActive ? 'last active ' + fmtDate(Number(lastActive) * 1000) : null,
      url: 'https://spacehey.com/ilikepancakes',
      fields: fields([
        ['Mood', grab(/Mood: ([^|]+?) View my:/)],
        ['About', og(r.body, 'description')],
        ['Friends', grab(/has (\d+) friends/)],
        ['Last active', lastActive ? fmtDate(Number(lastActive) * 1000) : null],
      ]),
    };
  },

  async osmium() {
    const r = await httpsGet('https://osm.pm/hallo');
    if (r.status !== 200) throw new Error('HTTP ' + r.status);
    const text = stripHtml(r.body.replace(/<script.*?<\/script>|<style.*?<\/style>/gs, ' ')).replace(/\s+/g, ' ');
    const img = og(r.body, 'image');
    return {
      title: 'Osmium', avatar: img ? new URL(img, 'https://osm.pm').toString() : null,
      displayName: 'ilikepancakes-ink', username: '@hallo',
      status: null, statusText: 'no public presence API',
      url: 'https://osm.pm/hallo',
      fields: fields([['Bio', text.replace(/^.*?Download /, '').replace(/ Open in Osmium.*$/, '')]]),
    };
  },

  async xmpp() {
    return require('./xmpp-profile').getProfile();
  },

  async email() {
    return {
      title: 'Email', avatar: null, displayName: 'vel', username: 'contact@ilikepancakes.ink',
      status: null, statusText: null,
      url: 'mailto:contact@ilikepancakes.ink',
      fields: fields([['Address', 'contact@ilikepancakes.ink'], ['Replies', 'email or discord DM :3']]),
    };
  },
};

const cache = new Map();
async function getProfile(service) {
  if (!handlers[service]) return null;
  const hit = cache.get(service);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) {
    // Discord presence is live, don't serve it stale
    if (service !== 'discord') return hit.data;
  }
  try {
    const data = await handlers[service]();
    cache.set(service, { at: Date.now(), data });
    return data;
  } catch (err) {
    if (hit) return hit.data; // stale beats broken (e.g. GitHub rate limit)
    throw err;
  }
}

let reposCache = null;
async function getGithubRepos() {
  if (reposCache && Date.now() - reposCache.at < 10 * 60 * 1000) return reposCache.data;
  const headers = { Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
  const repos = await getJson('https://api.github.com/users/ilikepancakes-ink/repos?sort=updated&per_page=30', headers);
  const data = repos.filter((r) => !r.fork).sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at)).slice(0, 6).map((r) => ({
    name: r.name, description: r.description, language: r.language,
    stars: r.stargazers_count, forks: r.forks_count, url: r.html_url,
    updated: fmtDate(r.pushed_at),
  }));
  reposCache = { at: Date.now(), data };
  return data;
}

module.exports = { getProfile, services: Object.keys(handlers), startDiscordGateway, getGithubRepos };
