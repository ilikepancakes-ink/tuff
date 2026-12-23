console.log("Welcome to ilikepancakes.ink! >_<");

document.addEventListener('DOMContentLoaded', function () {
  /* tabs */
  var tabs = document.querySelectorAll('[role="tab"][data-tab]');
  var panes = document.querySelectorAll('.tab-pane[data-pane]');
  function selectTab(name) {
    tabs.forEach(function (t) { t.setAttribute('aria-selected', t.dataset.tab === name ? 'true' : 'false'); });
    panes.forEach(function (p) { p.classList.toggle('active', p.dataset.pane === name); });
    if (name === 'blog') loadPosts();
  }
  tabs.forEach(function (t) {
    t.addEventListener('click', function () { selectTab(t.dataset.tab); });
  });
  if (location.hash) {
    var name = location.hash.slice(1);
    if (document.querySelector('[data-pane="' + name + '"]')) selectTab(name);
  }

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

/* native embeds: visitor counter, github panel, anon message form */
(function () {
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  var counter = document.getElementById('visitor-counter');
  if (counter) {
    fetch('/api/visitors').then(function (r) { return r.json(); }).then(function (d) {
      var digits = String(d.count).padStart(7, '0');
      counter.innerHTML = '';
      digits.split('').forEach(function (ch) { counter.appendChild(el('span', null, ch)); });
    }).catch(function () {});
  }

  var panel = document.getElementById('github-panel');
  if (panel) {
    Promise.all([
      fetch('/api/profile/github').then(function (r) { return r.json(); }),
      fetch('/api/github/repos').then(function (r) { return r.json(); }),
    ]).then(function (results) {
      var profile = results[0], repos = results[1];
      panel.innerHTML = '';
      var head = el('div', 'profile-head');
      var img = el('img', 'profile-avatar');
      img.src = profile.avatar; img.alt = '';
      head.appendChild(img);
      var who = el('div');
      who.appendChild(el('p', 'profile-name', profile.displayName));
      who.appendChild(el('p', 'profile-username', profile.username));
      var stats = {};
      (profile.fields || []).forEach(function (f) { stats[f[0]] = f[1]; });
      who.appendChild(el('p', 'profile-status',
        (stats['Public repos'] || '?') + ' repos · ' + (stats['Followers'] || '?') +
        ' followers · ' + (stats['Following'] || '?') + ' following'));
      head.appendChild(who);
      panel.appendChild(head);
      if (stats['Bio']) panel.appendChild(el('p', null, stats['Bio']));
      var list = el('ul', 'repo-list sunken-panel');
      repos.forEach(function (repo) {
        var li = el('li');
        var a = el('a', 'repo-name', repo.name);
        a.href = repo.url; a.target = '_blank'; a.rel = 'noopener';
        li.appendChild(a);
        if (repo.description) li.appendChild(el('p', 'repo-desc', repo.description));
        li.appendChild(el('p', 'repo-meta',
          [repo.language, '★ ' + repo.stars, '⑂ ' + repo.forks, 'updated ' + repo.updated]
            .filter(Boolean).join(' · ')));
        list.appendChild(li);
      });
      panel.appendChild(list);
    }).catch(function () {
      panel.innerHTML = '';
      panel.appendChild(el('p', 'embed-loading', 'could not load github right now'));
    });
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
