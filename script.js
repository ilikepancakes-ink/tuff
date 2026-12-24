console.log("Welcome to ilikepancakes.ink! >_<");

document.addEventListener('DOMContentLoaded', function () {
  var main = document.getElementById('win-main');
  if (!main) return;
  var tabs = document.querySelectorAll('[role="tab"][data-tab]');
  var topZ = 40;
  var openWindows = {};
  var positions = {};
  try { positions = JSON.parse(sessionStorage.getItem('tuff-window-positions') || '{}'); } catch (e) {}
  function savePositions() {
    try { sessionStorage.setItem('tuff-window-positions', JSON.stringify(positions)); } catch (e) {}
  }

  function makeDraggable(win, bar, key) {
    bar.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button') || win.classList.contains('maximized')) return;
      win.style.zIndex = ++topZ;
      var rect = win.getBoundingClientRect();
      win.style.position = 'fixed';
      win.style.left = rect.left + 'px';
      win.style.top = rect.top + 'px';
      win.style.margin = '0';
      var dx = e.clientX - rect.left, dy = e.clientY - rect.top;
      function move(ev) {
        win.style.left = Math.min(Math.max(ev.clientX - dx, -win.offsetWidth + 90), window.innerWidth - 70) + 'px';
        win.style.top = Math.min(Math.max(ev.clientY - dy, 0), window.innerHeight - 45) + 'px';
      }
      function up() {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        if (key) {
          positions[key] = { left: win.style.left, top: win.style.top };
          savePositions();
        }
      }
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });
    win.addEventListener('pointerdown', function () { win.style.zIndex = ++topZ; });
  }

  /* main window: draggable, close goes to google, minimize/maximize inert */
  makeDraggable(main, main.querySelector('.title-bar'), 'main');
  if (positions.main) {
    main.style.position = 'fixed';
    main.style.left = positions.main.left;
    main.style.top = positions.main.top;
    main.style.margin = '0';
  }
  var mainClose = main.querySelector('.title-bar-controls button[aria-label="Close"]');
  if (mainClose) mainClose.addEventListener('click', function () {
    window.location.href = 'https://www.google.com';
  });

  function setTabState(name, open) {
    tabs.forEach(function (t) {
      if (t.dataset.tab === name) t.setAttribute('aria-selected', open ? 'true' : 'false');
    });
  }

  function closeTabWindow(name) {
    var win = openWindows[name];
    if (!win) return;
    if (!win.classList.contains('maximized')) {
      positions[name] = { left: win.style.left, top: win.style.top };
      savePositions();
    }
    var pane = win.querySelector('.tab-pane');
    pane.classList.remove('active');
    main.querySelector('.window-body').appendChild(pane);
    win.remove();
    delete openWindows[name];
    setTabState(name, false);
  }

  function openTabWindow(name) {
    if (openWindows[name]) { closeTabWindow(name); return; }
    var pane = main.querySelector('.tab-pane[data-pane="' + name + '"]');
    if (!pane) return;
    var win = document.createElement('div');
    win.className = 'window tab-window';
    win.style.zIndex = ++topZ;
    var saved = positions[name];
    if (saved) {
      win.style.left = saved.left;
      win.style.top = saved.top;
    } else {
      var offset = Object.keys(openWindows).length * 28;
      win.style.left = Math.max(8, (window.innerWidth - Math.min(560, window.innerWidth - 16)) / 2 + offset) + 'px';
      win.style.top = (110 + offset) + 'px';
    }
    var bar = document.createElement('div');
    bar.className = 'title-bar';
    var title = document.createElement('div');
    title.className = 'title-bar-text';
    title.textContent = 'vel@ilikepancakes.ink:~/' + name;
    var controls = document.createElement('div');
    controls.className = 'title-bar-controls';
    ['Minimize', 'Maximize', 'Close'].forEach(function (label) {
      var b = document.createElement('button');
      b.setAttribute('aria-label', label);
      if (label === 'Close') b.addEventListener('click', function () { closeTabWindow(name); });
      if (label === 'Maximize') b.addEventListener('click', function () {
        if (win.classList.contains('maximized')) {
          win.classList.remove('maximized');
          b.setAttribute('aria-label', 'Maximize');
          if (win.dataset.prevLeft) { win.style.left = win.dataset.prevLeft; win.style.top = win.dataset.prevTop; }
        } else {
          win.dataset.prevLeft = win.style.left;
          win.dataset.prevTop = win.style.top;
          win.classList.add('maximized');
          b.setAttribute('aria-label', 'Restore');
        }
        win.style.zIndex = ++topZ;
      });
      /* Minimize intentionally does nothing */
      controls.appendChild(b);
    });
    bar.appendChild(title);
    bar.appendChild(controls);
    win.appendChild(bar);
    var body = document.createElement('div');
    body.className = 'window-body tab-window-body';
    pane.classList.add('active');
    body.appendChild(pane);
    win.appendChild(body);
    var status = document.createElement('div');
    status.className = 'status-bar';
    status.innerHTML = '<p class="status-bar-field">ready</p><p class="status-bar-field">~/' + name + '</p>';
    win.appendChild(status);
    document.body.appendChild(win);
    openWindows[name] = win;
    setTabState(name, true);
    makeDraggable(win, bar, name);
    if (name === 'blog') loadPosts();
  }

  tabs.forEach(function (t) {
    t.addEventListener('click', function () { openTabWindow(t.dataset.tab); });
  });

  var initial = 'about';
  if (location.hash) {
    var name = location.hash.slice(1);
    if (main.querySelector('[data-pane="' + name + '"]')) initial = name;
  }
  openTabWindow(initial);

  /* blog tab */
  var postsLoaded = false;
  function loadPosts() {
    var list = document.getElementById('posts-list');
    if (!list || postsLoaded) return;
    postsLoaded = true;
    fetch('/api/posts')
      .then(function (r) { return r.json(); })
      .then(function (posts) {
        if (!posts.length) { list.innerHTML = '<p>No posts yet.</p>'; return; }
        list.innerHTML = '';
        posts.slice(0, 5).forEach(function (post) {
          var div = document.createElement('div');
          div.className = 'post-row';
          var h = document.createElement('h3');
          var a = document.createElement('a');
          a.href = '/blogs/post/' + post.slug;
          a.textContent = post.title;
          h.appendChild(a);
          var meta = document.createElement('p');
          meta.className = 'post-meta';
          meta.textContent = new Date(post.created_at).toLocaleDateString() + ' by ' + post.author;
          div.appendChild(h); div.appendChild(meta);
          list.appendChild(div);
        });
      })
      .catch(function () { list.innerHTML = '<p>couldn\'t load posts :( <a href="/blog">try the blog page</a></p>'; });
  }

});

/* profile pop-up windows (contact / links) */
(function () {
  var open = {};
  var cascade = 0;
  var topZ = 60;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function render(win, data, fallbackUrl) {
    var body = win.querySelector('.profile-body');
    body.innerHTML = '';
    var head = el('div', 'profile-head');
    if (data.avatar && /^(https:\/\/|data:image\/(png|jpeg|gif|webp);base64,)/.test(data.avatar)) {
      var img = el('img', 'profile-avatar');
      img.src = data.avatar; img.alt = '';
      img.onerror = function () { img.replaceWith(el('div', 'profile-avatar profile-avatar-empty', '?')); };
      head.appendChild(img);
    } else {
      head.appendChild(el('div', 'profile-avatar profile-avatar-empty', (data.title || '?').charAt(0)));
    }
    var who = el('div');
    who.appendChild(el('p', 'profile-name', data.displayName || data.username || data.title));
    if (data.username) who.appendChild(el('p', 'profile-username', data.username));
    if (data.status || data.statusText) {
      var st = el('p', 'profile-status');
      st.appendChild(el('span', 'status-dot' + (data.status ? ' ' + data.status : '')));
      st.appendChild(el('span', null, data.statusText || data.status));
      who.appendChild(st);
    }
    head.appendChild(who);
    body.appendChild(head);

    if (data.fields && data.fields.length) {
      var table = el('table', 'kv-table profile-fields');
      data.fields.forEach(function (pair) {
        var tr = el('tr');
        tr.appendChild(el('td', null, pair[0] + ':'));
        tr.appendChild(el('td', null, pair[1]));
        table.appendChild(tr);
      });
      body.appendChild(table);
    }

    var actions = el('div', 'profile-actions');
    var openBtn = el('a', 'button', 'Open profile');
    openBtn.href = data.url || fallbackUrl;
    if (!/^(mailto:|xmpp:)/.test(openBtn.href)) { openBtn.target = '_blank'; openBtn.rel = 'noopener'; }
    var closeBtn = el('button', null, 'Close');
    closeBtn.addEventListener('click', function () { closeWin(win); });
    actions.appendChild(openBtn);
    actions.appendChild(closeBtn);
    body.appendChild(actions);
  }

  function closeWin(win) {
    delete open[win.dataset.service];
    win.remove();
  }

  function openProfile(service, fallbackUrl) {
    if (open[service]) { open[service].style.zIndex = ++topZ; return; }
    var win = el('div', 'window profile-window');
    win.dataset.service = service;
    win.style.zIndex = ++topZ;
    var offset = (cascade++ % 6) * 24;
    win.style.left = Math.max(8, (window.innerWidth - 340) / 2 + offset) + 'px';
    win.style.top = (60 + offset) + 'px';

    var bar = el('div', 'title-bar');
    bar.appendChild(el('div', 'title-bar-text', service + ' — profile'));
    var controls = el('div', 'title-bar-controls');
    var close = el('button');
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', function () { closeWin(win); });
    controls.appendChild(close);
    bar.appendChild(controls);
    win.appendChild(bar);

    var body = el('div', 'window-body profile-body');
    body.appendChild(el('p', null, 'loading profile…'));
    win.appendChild(body);

    var status = el('div', 'status-bar');
    status.appendChild(el('p', 'status-bar-field', 'ready'));
    win.appendChild(status);

    document.body.appendChild(win);
    open[service] = win;

    /* drag by title bar */
    bar.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button')) return;
      win.style.zIndex = ++topZ;
      var dx = e.clientX - win.offsetLeft, dy = e.clientY - win.offsetTop;
      function move(ev) {
        win.style.left = Math.min(Math.max(ev.clientX - dx, -win.offsetWidth + 80), window.innerWidth - 60) + 'px';
        win.style.top = Math.min(Math.max(ev.clientY - dy, 0), window.innerHeight - 50) + 'px';
      }
      function up() {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
      }
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });
    win.addEventListener('pointerdown', function () { win.style.zIndex = ++topZ; });

    fetch('/api/profile/' + service)
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (data) {
        bar.querySelector('.title-bar-text').textContent = data.title + ' — profile';
        render(win, data, fallbackUrl);
      })
      .catch(function () {
        render(win, {
          title: service, displayName: service, username: '',
          statusText: 'could not load live profile',
          fields: [], url: fallbackUrl,
        }, fallbackUrl);
      });
  }

  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[data-profile]');
    if (!a) return;
    e.preventDefault();
    openProfile(a.dataset.profile, a.href);
  });
})();

/* native embed: anon message form */
(function () {
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  var anon = document.getElementById('anon-message');
  if (anon) {
    var count = document.getElementById('anon-count');
    var status = document.getElementById('anon-status');
    var send = document.getElementById('anon-send');
    anon.addEventListener('input', function () {
      count.textContent = anon.value.length + '/500';
      send.disabled = !anon.value.trim();
    });
    send.addEventListener('click', function () {
      send.disabled = true;
      status.textContent = 'sending…';
      fetch('/api/anon-message', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: anon.value.trim() }),
      }).then(function (r) {
        if (!r.ok) throw new Error(r.status);
        anon.value = '';
        count.textContent = '0/500';
        status.textContent = 'sent! thank you :3';
      }).catch(function () {
        status.textContent = 'could not send, try again later';
        send.disabled = false;
      });
    });
  }
})();

/* seasonal snow: Dec 1 -> end of Feb, ramps to mid-season then melts */
(function () {
  var now = new Date();
  var month = now.getMonth(); /* 0=Jan */
  if (month > 1 && month < 11) return; /* Mar-Nov: no snow */
  var startYear = month === 11 ? now.getFullYear() : now.getFullYear() - 1;
  var start = new Date(startYear, 11, 1);
  var end = new Date(startYear + 1, 2, 1); /* Mar 1, exclusive */
  var dayMs = 86400000;
  var totalDays = Math.round((end - start) / dayMs);
  var elapsed = Math.floor((now - start) / dayMs);
  if (elapsed < 0 || elapsed >= totalDays) return;
  var mid = totalDays / 2;
  var intensity = elapsed <= mid ? elapsed / mid : (totalDays - elapsed) / (totalDays - mid);
  intensity = Math.max(0.04, Math.min(1, intensity));

  var ground = document.createElement('div');
  ground.id = 'snow-ground';
  ground.style.height = Math.round(6 + 44 * intensity) + 'px';
  document.body.appendChild(ground);

  var canvas = document.createElement('canvas');
  canvas.id = 'snow-canvas';
  document.body.appendChild(canvas);
  var ctx = canvas.getContext('2d');
  var W, H;
  function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  var count = Math.round(25 + 215 * intensity);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) count = Math.round(count / 4);
  function newFlake(top) {
    var depth = Math.random();
    return {
      x: Math.random() * W,
      y: top ? -6 : Math.random() * H,
      r: 1 + depth * 3.2,
      speed: 0.35 + depth * 1.25,
      sway: Math.random() * Math.PI * 2,
      swaySpeed: 0.004 + Math.random() * 0.012,
      opacity: 0.35 + depth * 0.6,
      vy: 0,
    };
  }
  var flakes = [];
  for (var i = 0; i < count; i++) flakes.push(newFlake(false));
  var landed = []; /* {win, offsetX, r, opacity, stack} */
  var lastRects = new Map();
  var alignedPairs = {};
  var snowIdSeq = 0;

  function windowRects() {
    var rects = [];
    document.querySelectorAll('.window').forEach(function (win) {
      var r = win.getBoundingClientRect();
      if (r.width > 0 && r.bottom > 0 && r.top < H) {
        if (!win.dataset.snowId) win.dataset.snowId = ++snowIdSeq;
        rects.push({ win: win, rect: r });
      }
    });
    return rects;
  }

  function frame() {
    var rects = windowRects();
    /* window moved -> its pile falls off */
    rects.forEach(function (entry) {
      var prev = lastRects.get(entry.win);
      if (prev && (Math.abs(prev.left - entry.rect.left) > 2 || Math.abs(prev.top - entry.rect.top) > 2)) {
        landed = landed.filter(function (l) {
          if (l.win !== entry.win) return true;
          var f = newFlake(false);
          f.x = entry.rect.left + l.offsetX;
          f.y = entry.rect.top - l.stack;
          f.vy = 0.5 + Math.random();
          f.r = l.r; f.opacity = l.opacity;
          flakes.push(f);
          return false;
        });
      }
      lastRects.set(entry.win, { left: entry.rect.left, top: entry.rect.top });
    });
    /* drop piles for closed windows */
    landed = landed.filter(function (l) { return document.body.contains(l.win); });

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#fff';

    /* falling flakes */
    flakes = flakes.filter(function (f) {
      var prevY = f.y;
      f.vy = Math.min(f.vy + 0.03, f.speed);
      f.y += Math.max(f.speed, f.vy);
      f.sway += f.swaySpeed;
      f.x += Math.sin(f.sway) * 0.6;
      if (f.x > W + 6) f.x = -6;
      if (f.x < -6) f.x = W + 6;
      /* land on a window top? */
      for (var j = 0; j < rects.length; j++) {
        var r = rects[j].rect;
        var pileHere = landed.filter(function (l) { return l.win === rects[j].win; }).length;
        var pileTop = r.top - Math.min(14, pileHere / 9);
        if (f.x >= r.left + 2 && f.x <= r.right - 2 && prevY <= pileTop && f.y >= pileTop) {
          if (pileHere < 170) {
            var offsetX = f.x - r.left;
            /* clump: get pulled toward the nearest existing pile */
            var nearest = null, nearestDist = 30;
            landed.forEach(function (l) {
              if (l.win !== rects[j].win) return;
              var d = Math.abs(l.offsetX - offsetX);
              if (d < nearestDist) { nearestDist = d; nearest = l; }
            });
            var local = 0;
            if (nearest) {
              offsetX += (nearest.offsetX - offsetX) * 0.65;
              landed.forEach(function (l) {
                if (l.win === rects[j].win && Math.abs(l.offsetX - offsetX) < 16) local++;
              });
            }
            landed.push({
              win: rects[j].win,
              offsetX: offsetX,
              r: f.r, opacity: f.opacity,
              stack: Math.random() * Math.min(15, 2 + local * 1.1),
            });
          }
          flakes.push(newFlake(true));
          return false;
        }
      }
      if (f.y > H + 6) { f.y = -6; f.x = Math.random() * W; f.vy = 0; }
      ctx.globalAlpha = f.opacity;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
      return true;
    });

    /* windows at the same level: snow gets knocked off or hops across */
    var alignedNow = {};
    for (var a = 0; a < rects.length; a++) {
      for (var b = a + 1; b < rects.length; b++) {
        var ra = rects[a].rect, rb = rects[b].rect;
        var overlap = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        if (Math.abs(ra.top - rb.top) <= 4 && overlap > 40) {
          var key = rects[a].win.dataset.snowId + ':' + rects[b].win.dataset.snowId;
          alignedNow[key] = true;
          if (!alignedPairs[key]) {
            [rects[a], rects[b]].forEach(function (from, idx) {
              var to = idx === 0 ? rects[b] : rects[a];
              landed = landed.filter(function (l) {
                if (l.win !== from.win) return true;
                if (Math.random() < 0.5) {
                  /* knocked off */
                  var f = newFlake(false);
                  f.x = from.rect.left + l.offsetX;
                  f.y = from.rect.top - l.stack;
                  f.vy = 0.5 + Math.random();
                  f.r = l.r; f.opacity = l.opacity;
                  flakes.push(f);
                  return false;
                } else {
                  /* moves to the other window */
                  l.win = to.win;
                  l.offsetX = Math.max(3, Math.min(to.rect.width - 3,
                    from.rect.left + l.offsetX - to.rect.left));
                }
                return true;
              });
            });
          }
        }
      }
    }
    alignedPairs = alignedNow;

    /* piles slowly clump tighter */
    landed.forEach(function (l) {
      var nearest = null, nearestDist = 22;
      landed.forEach(function (o) {
        if (o === l || o.win !== l.win) return;
        var d = Math.abs(o.offsetX - l.offsetX);
        if (d < nearestDist && d > 1.5) { nearestDist = d; nearest = o; }
      });
      if (nearest) l.offsetX += (nearest.offsetX - l.offsetX) * 0.01;
    });

    /* piles resting on window tops */
    landed.forEach(function (l) {
      var r = l.win.getBoundingClientRect();
      ctx.globalAlpha = Math.min(1, l.opacity + 0.25);
      ctx.beginPath();
      ctx.arc(r.left + l.offsetX, r.top - l.stack, l.r + 0.7, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    requestAnimationFrame(frame);
  }
  frame();
})();
