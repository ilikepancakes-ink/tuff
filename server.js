const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const multer = require('multer');
require('dotenv').config();
const db = require('./db');
const profiles = require('./profiles');
profiles.startDiscordGateway();
require('./xmpp-profile').start();

const app = express();
app.set('trust proxy', true);
app.use(express.json());

const PORT = process.env.PORT || 6741;

// Ensure uploads directory exists
const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Multer config - 5GB limit
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + crypto.randomBytes(8).toString('hex');
    const ext = path.extname(file.originalname);
    cb(null, uniqueSuffix + ext);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024 * 1024 // 5GB
  }
});

// Load blocked IPs
let blockedIPs = new Set();

function loadBlockedIPs() {
  try {
    if (fs.existsSync('blocklist.txt')) {
      const content = fs.readFileSync('blocklist.txt', 'utf8');
      blockedIPs = new Set(content.split('\n').map(ip => ip.trim()).filter(ip => ip));
    }
  } catch (err) {
    console.error('Error loading blocklist:', err);
  }
}

loadBlockedIPs();

// IP blocking middleware
app.use((req, res, next) => {
  const ip = req.ip;
  if (blockedIPs.has(ip)) {
    return res.redirect('/block');
  }
  next();
});

// Auth helpers
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(64).toString('hex');

function generateToken() {
  return jwt.sign(
    { role: 'admin', timestamp: Date.now() },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
}

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const token = authHeader.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expired', code: 'TOKEN_EXPIRED' });
    }
    return res.status(401).json({ error: 'Invalid token' });
  }
}

// Block page
app.get('/block', (req, res) => {
  const ip = req.ip;
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Blocked - ilikepancakes.ink</title>
    <meta name="description" content="Access has been blocked">
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32">
    <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16">
    <meta name="theme-color" content="#c0c0c0">
    <link rel="stylesheet" href="/assets/css/98.css">
    <link rel="stylesheet" href="/assets/css/style.css">
</head>
<body>
    <div class="window" id="win-main">
        <div class="title-bar">
            <div class="title-bar-text">⛔ Blocked</div>
            <div class="title-bar-controls"><button aria-label="Close"></button></div>
        </div>
        <div class="window-body main-body">
            <div class="dialog-body" style="margin:4px 0 10px">
                <div class="dialog-icon">✕</div>
                <div>
                    <p><b>Blocked</b></p>
                    <p>Your IP: <strong>${ip}</strong></p>
                    <p>get blocked loser haha</p>
                </div>
            </div>
            <hr>
            <p>suck my HRTitties</p>
            <div class="main-actions">
                <a href="mailto:contact@ilikepancakes.ink" class="button">contact webmaster</a>
            </div>
        </div>
        <div class="status-bar"><p class="status-bar-field">blocked</p></div>
    </div>
    <script src="/script.js"></script>
</body>
</html>`);
});

// --- Live profile windows (contact/links) ---
app.get('/api/profile/:service', async (req, res) => {
  try {
    const data = await profiles.getProfile(req.params.service);
    if (!data) return res.status(404).json({ error: 'unknown service' });
    res.json(data);
  } catch (err) {
    console.error('profile lookup failed:', req.params.service, err.message);
    res.status(502).json({ error: 'could not reach that service' });
  }
});

// --- Native replacements for the old third-party embeds ---
app.get('/api/github/repos', async (req, res) => {
  try { res.json(await profiles.getGithubRepos()); }
  catch (err) { console.error('github repos failed:', err.message); res.status(502).json({ error: 'could not reach github' }); }
});

// Anonymous message form: posts to ANON_MESSAGE_WEBHOOK (Discord-compatible)
const anonHits = new Map();
app.post('/api/anon-message', async (req, res) => {
  const message = String((req.body && req.body.message) || '').trim();
  if (!message || message.length > 500) return res.status(400).json({ error: 'message must be 1-500 characters' });
  const now = Date.now();
  const hits = (anonHits.get(req.ip) || []).filter((t) => now - t < 60 * 60 * 1000);
  if (hits.length >= 5) return res.status(429).json({ error: 'slow down, try again later' });
  hits.push(now); anonHits.set(req.ip, hits);
  const webhook = process.env.ANON_MESSAGE_WEBHOOK;
  if (!webhook) return res.status(503).json({ error: 'anonymous messages are not configured yet' });
  try {
    const r = await fetch(webhook, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: message, username: 'anonymous message' }),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    res.json({ ok: true });
  } catch (err) {
    console.error('anon message webhook failed:', err.message);
    res.status(502).json({ error: 'could not send right now' });
  }
});

// Visitor counter (replaces count.getloli.com): unique IP per day, hashed
const VISITORS_FILE = path.join(__dirname, 'visitors.json');
let visitors = { count: Number(process.env.VISITOR_SEED || 1016), seen: {} };
try { visitors = Object.assign(visitors, JSON.parse(fs.readFileSync(VISITORS_FILE, 'utf8'))); } catch {}
app.get('/api/visitors', (req, res) => {
  const day = new Date().toISOString().slice(0, 10);
  const hash = crypto.createHash('sha256').update(req.ip + day).digest('hex').slice(0, 16);
  visitors.seen = { [day]: visitors.seen[day] || [] };
  if (!visitors.seen[day].includes(hash)) {
    visitors.seen[day].push(hash);
    visitors.count++;
    try { fs.writeFileSync(VISITORS_FILE, JSON.stringify(visitors), { mode: 0o600 }); } catch {}
  }
  res.json({ count: visitors.count });
});

// --- Blog Public Routes ---

// Public: get all posts (includes slug)
app.get('/api/posts', (req, res) => {
  const posts = db.getAllPostsWithAttachments();
  res.json(posts);
});

// Public: get single post by slug
app.get('/api/posts/slug/:slug', (req, res) => {
  const post = db.getPostBySlugWithAttachments(req.params.slug);
  if (!post) return res.status(404).json({ error: 'Post not found' });
  res.json(post);
});

// Public: get single post by id (for backward compat / admin)
app.get('/api/posts/:id', (req, res) => {
  const post = db.getPostWithAttachments(parseInt(req.params.id));
  if (!post) return res.status(404).json({ error: 'Post not found' });
  res.json(post);
});

// --- Blog Admin Routes ---

// Admin login
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body;
  if (username === ADMIN_USERNAME && password === ADMIN_PASSWORD) {
    const token = generateToken();
    return res.json({ token });
  }
  res.status(401).json({ error: 'Invalid credentials' });
});

// Admin: create post
app.post('/api/admin/posts', requireAuth, (req, res) => {
  const { title, content } = req.body;
  if (!title || !content) return res.status(400).json({ error: 'Title and content required' });
  const post = db.createPost(title, content, ADMIN_USERNAME);
  res.status(201).json(post);
});

// Admin: update post
app.put('/api/admin/posts/:id', requireAuth, (req, res) => {
  const { title, content } = req.body;
  if (!title || !content) return res.status(400).json({ error: 'Title and content required' });
  const post = db.updatePost(parseInt(req.params.id), title, content);
  if (!post) return res.status(404).json({ error: 'Post not found' });
  res.json(post);
});

// Admin: delete post
app.delete('/api/admin/posts/:id', requireAuth, (req, res) => {
  // Delete associated attachment files
  const attachments = db.getAttachmentsForPost(parseInt(req.params.id));
  for (const att of attachments) {
    const filePath = path.join(UPLOADS_DIR, att.filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }
  db.deletePost(parseInt(req.params.id));
  res.json({ success: true });
});

// Admin: upload attachment
app.post('/api/admin/posts/:id/attachments', requireAuth, (req, res) => {
  const postId = parseInt(req.params.id);
  const post = db.getPost(postId);
  if (!post) return res.status(404).json({ error: 'Post not found' });

  upload.array('files', 10)(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: 'File too large. Maximum size is 5GB.' });
        }
        if (err.code === 'LIMIT_UNEXPECTED_FILE') {
          return res.status(400).json({ error: 'Too many files. Maximum is 10 attachments per post.' });
        }
        return res.status(400).json({ error: err.message });
      }
      return res.status(500).json({ error: 'Upload failed' });
    }

    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No files uploaded' });
    }

    // Check total attachment limit
    const currentCount = db.getAttachmentCount(postId);
    const totalAfter = currentCount + req.files.length;
    if (totalAfter > 10) {
      // Remove uploaded files
      for (const file of req.files) {
        fs.unlinkSync(path.join(UPLOADS_DIR, file.filename));
      }
      return res.status(400).json({ error: `Cannot upload ${req.files.length} file(s). Post already has ${currentCount} attachment(s). Maximum is 10 total.` });
    }

    const attachments = [];
    for (const file of req.files) {
      const att = db.createAttachment(
        postId,
        file.filename,
        file.originalname,
        file.size,
        file.mimetype
      );
      attachments.push(att);
    }

    res.status(201).json({ attachments });
  });
});

// Admin: delete attachment
app.delete('/api/admin/posts/:postId/attachments/:attachmentId', requireAuth, (req, res) => {
  const attachmentId = parseInt(req.params.attachmentId);
  const attachment = db.deleteAttachment(attachmentId);
  if (!attachment) return res.status(404).json({ error: 'Attachment not found' });

  // Delete the file
  const filePath = path.join(UPLOADS_DIR, attachment.filename);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }

  res.json({ success: true });
});

// Serve uploaded files
app.use('/uploads', express.static(UPLOADS_DIR));

// --- Blog Post Page ---
// Serve individual blog post pages at /blogs/post/:slug
app.get('/blogs/post/:slug', (req, res) => {
  const slug = req.params.slug;
  const post = db.getPostBySlugWithAttachments(slug);
  if (!post) {
    return res.status(404).sendFile(path.join(__dirname, '404.html'));
  }

  let attachmentsHtml = '';
  if (post.attachments && post.attachments.length > 0) {
    attachmentsHtml = '<hr><h3>Attachments</h3><ul style="list-style: none; padding: 0;">';
    post.attachments.forEach(att => {
      const sizeStr = formatFileSize(att.file_size);
      attachmentsHtml += `
        <li style="margin-bottom: 8px; padding: 8px 12px; background: #fff; box-shadow: inset -1px -1px #fff, inset 1px 1px grey, inset -2px -2px #dfdfdf, inset 2px 2px #0a0a0a;">
          <a href="/uploads/${att.filename}" target="_blank" >${escapeHtml(att.original_name)}</a>
          <span class="post-meta" style="margin-left: 8px;">(${sizeStr})</span>
        </li>
      `;
    });
    attachmentsHtml += '</ul>';
  }

  const contentHtml = escapeHtml(post.content).replace(/\n/g, '<br>');

  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(post.title)} - ilikepancakes.ink</title>
    <meta name="description" content="${escapeHtml(post.title)}">
    <link rel="icon" type="image/png" sizes="32x32" href="/assets/imgs/favicon-32x32">
    <link rel="icon" type="image/png" sizes="16x16" href="/assets/imgs/favicon-16x16">
    <meta name="theme-color" content="#c0c0c0">
    <link rel="stylesheet" href="/assets/css/98.css">
    <link rel="stylesheet" href="/assets/css/style.css">
</head>
<body>
    <div class="window" id="win-main">
        <div class="title-bar">
            <div class="title-bar-text"><span class="ti">✎</span> vel@ilikepancakes.ink:~/blog/post</div>
            <div class="title-bar-controls">
                <button aria-label="Minimize"></button>
                <button aria-label="Maximize"></button>
                <button aria-label="Close"></button>
            </div>
        </div>
        <div class="window-body main-body">
            <fieldset>
                <legend>${escapeHtml(post.title)}</legend>
                <p class="post-meta">${new Date(post.created_at).toLocaleDateString()} by ${escapeHtml(post.author)}${post.updated_at !== post.created_at ? ' (updated)' : ''}</p>
                <hr>
                <div style="line-height: 1.8;">${contentHtml}</div>
                ${attachmentsHtml}
            </fieldset>
            <div class="main-actions">
                <a class="button" href="/blog">&larr; Back to all posts</a>
                <a class="button" href="/">home</a>
            </div>
        </div>
        <div class="status-bar"><p class="status-bar-field">ready</p><p class="status-bar-field">~/blog/post</p></div>
    </div>
    <script src="/script.js"></script>
</body>
</html>`);
});

// --- Static file serving with extensionless URL support ---
app.use(express.static(__dirname, {
    extensions: ['html', 'htm'],
    index: 'index.html',
    setHeaders: (res, filePath) => {
        // Prevent serving sensitive files
        if (filePath.endsWith('.env') || filePath.endsWith('.db') || filePath.endsWith('.txt') || filePath.endsWith('.json')) {
            res.status(403).end();
        }
    }
}));

// Assets directory with extensionless URL support
app.use('/assets', express.static(path.join(__dirname, 'assets'), {
    extensions: ['html', 'htm', 'css', 'js'],
    index: 'index.html'
}));

// 404
app.use((req, res) => {
    console.log(`404 - File not found: ${req.url}`);
    res.status(404).sendFile(path.join(__dirname, '404.html'));
});

function formatFileSize(bytes) {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const size = (bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0);
  return size + ' ' + units[i];
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/gu, '&' + 'amp;')
    .replace(/</gu, '&' + 'lt;')
    .replace(/>/gu, '&' + 'gt;')
    .replace(/"/gu, '&' + 'quot;')
    .replace(/'/gu, '&#0' + '39;');
}

app.listen(PORT, () => {
    console.log(`Welcome to ilikepancakes.ink running on port ${PORT}! >_<`);
    console.log('Blog API ready at /api/posts');
    console.log('Blog admin at /blog_admin');
});