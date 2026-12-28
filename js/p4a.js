/* privacy4all — data-driven page renderer.
 *
 * Every page is a thin HTML shell (<body data-page="id" data-root="../">) that
 * loads this script. Content comes from JSON:
 *   data/site.json        sections, page names, sidebar   (server copy, edited in admin)
 *   data/pages/<id>.json  one page's subsections + blocks (server copy, edited in admin)
 * with seed/… as the fallback when a data/ file has not been saved yet.
 *
 * A page's name lives only in site.json (pages[id].title), so renaming it
 * anywhere renames it everywhere: home tiles, sidebar, breadcrumbs, guide maps,
 * the page heading and any "page:<id>" link.
 *
 * All stored URLs are site-root-relative ("assets/x.png", "page:password-check").
 * When the admin session is active, js/p4a-admin.js is loaded and decorates the
 * rendered page with edit controls (see P4A.afterRender).
 */
(function () {
  'use strict';

  var body = document.body;
  var ROOT = body.getAttribute('data-root') || '';
  var VERSION = '20261225h';
  var pageId = body.getAttribute('data-page') || '';
  if (pageId === '?') {
    pageId = (new URLSearchParams(location.search).get('id') || '').replace(/[^a-z0-9-]/g, '');
  }

  var P = window.P4A = {
    root: ROOT,
    version: VERSION,
    pageId: pageId,
    site: null,
    page: null,
    isAdmin: false,
    editing: false,
    blocks: {},
    widgets: {},
    afterRender: [],
    api: ROOT + 'api/',
    loginUrl: '/admin/login.html',
    sessionUrl: '/admin/check-session.php'
  };

  /* ---------- helpers ---------- */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  P.esc = esc;

  function isExternal(u) { return /^(https?:)?\/\//i.test(u || ''); }

  // Resolve a stored URL to one usable from this page.
  function url(u) {
    if (!u) return '#';
    u = String(u);
    var m = u.match(/^page:([a-z0-9-]+)(#.*)?$/);
    if (m) return href(m[1]) + (m[2] || '');
    if (/^(#|\?|\/|[a-z][a-z0-9+.-]*:)/i.test(u)) {
      if (u.charAt(0) === '#' && pageId !== 'home' && /^#(quick-check|privacy-security|projects|additional-resources|contact|about)$/.test(u)) {
        return ROOT + 'index.html' + u;
      }
      return u;
    }
    return ROOT + u;
  }
  P.url = url;

  function href(id) {
    if (!id || id === 'home') return ROOT + 'index.html';
    var pg = P.site && P.site.pages[id];
    if (pg && pg.link) return url(pg.link);
    if (pg && pg.path) return ROOT + pg.path;
    return ROOT + 'page.html?id=' + encodeURIComponent(id);
  }
  P.href = href;

  function linkAttrs(u) {
    return 'href="' + esc(url(u)) + '"' + (isExternal(u) ? ' target="_blank" rel="noopener"' : '');
  }
  P.linkAttrs = linkAttrs;

  function title(id) {
    if (id === 'home') return 'Home';
    var pg = P.site && P.site.pages[id];
    return pg ? pg.title : id;
  }
  P.title = title;

  // Rich text from the editor: resolve relative/page: links and open external
  // links in a new tab. Stored HTML is only ever written by the admin.
  var tpl = document.createElement('template');
  function rich(html) {
    if (!html) return '';
    tpl.innerHTML = String(html);
    var els = tpl.content.querySelectorAll('[href],[src]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      ['href', 'src'].forEach(function (a) {
        var v = el.getAttribute(a);
        if (v == null) return;
        el.setAttribute(a, url(v));
        if (a === 'href' && isExternal(v) && !el.hasAttribute('target')) {
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noopener');
        }
      });
    }
    return tpl.innerHTML;
  }
  P.rich = rich;

  function slug(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item';
  }
  P.slug = slug;

  function hash(s) {
    var h = 0; s = String(s);
    for (var i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; }
    return (h >>> 0).toString(36);
  }

  function store(key, val) {
    try {
      if (val === undefined) return localStorage.getItem(key);
      if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, val);
    } catch (e) { return null; }
  }

  /* ---------- look: "docs" (default) or "classic" ----------
     docs    — style/docs.css: solid pages, optional header image + frost.
     classic — the original glass look (styles.css + p4a-blocks.css alone).
     Choose with Theme → Style, or ?style=classic / ?style=docs. */
  var html = document.documentElement;
  var STYLES = ['docs', 'classic'];
  var qStyle = new URLSearchParams(location.search).get('style');
  if (STYLES.indexOf(qStyle) !== -1) store('p4a-style', qStyle);
  var STYLE = STYLES.indexOf(store('p4a-style')) !== -1 ? store('p4a-style') : 'docs';
  P.style = STYLE;
  html.setAttribute('data-style', STYLE);
  if (STYLE === 'docs') {
    var dark = store('p4a-theme') ? store('p4a-theme') === 'dark'
      : !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    html.setAttribute('data-theme', dark ? 'dark' : 'light');
    html.setAttribute('data-hc', store('p4a-hc') === 'on' ? 'on' : 'off');
    html.setAttribute('data-hdrimg', store('p4a-hdrimg') === 'off' ? 'off' : 'on');
    var fr = parseFloat(store('p4a-frost'));
    html.style.setProperty('--frost', String(isNaN(fr) ? 0.6 : Math.min(1, Math.max(0, fr))));
  }

  function getJSON(path) {
    return fetch(ROOT + path + '?t=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
  }
  function load(name) {
    return getJSON('data/' + name + '.json').catch(function () { return getJSON('seed/' + name + '.json'); });
  }
  P.load = load;

  /* ---------- structure queries ---------- */

  function parentOf(id) {
    var pages = P.site.pages;
    for (var k in pages) {
      if ((pages[k].parts || []).indexOf(id) !== -1) return k;
    }
    return null;
  }
  P.parentOf = parentOf;

  function sectionOf(id) {
    var top = id, p;
    while ((p = parentOf(top)) && p !== id) top = p;
    var secs = P.site.sections;
    for (var i = 0; i < secs.length; i++) {
      if ((secs[i].items || []).indexOf(top) !== -1) return secs[i];
    }
    return null;
  }
  P.sectionOf = sectionOf;

  function img(src, cls, alt) {
    if (!src) return '';
    return '<img src="' + esc(url(src)) + '" alt="' + esc(alt || '') + '"' + (cls ? ' class="' + cls + '"' : '') + ' loading="lazy">';
  }

  /* ---------- chrome: sidebar + header + footer ---------- */

  function sectionById(id) { return P.site.sections.filter(function (s) { return s.id === id; })[0]; }
  P.sectionById = sectionById;

  function tocEntries() {
    if (pageId === 'home') {
      // On the home page, "On this page" points to each section's own page.
      return P.site.sections.map(function (s) {
        return { href: s.page && P.site.pages[s.page] ? href(s.page) : '#' + s.id, label: s.title };
      });
    }
    return (P.page.subsections || []).filter(function (s) { return s.title && !s.hideFromToc; })
      .map(function (s) { return { href: '#' + s.id, label: s.title }; });
  }

  function ancestors(id) {
    var out = [], p = parentOf(id), guard = 0;
    while (p && guard++ < 6) { out.push(p); p = parentOf(p); }
    return out;
  }
  // Sub-navigation shown under a sidebar item: a topic shows its lesson and
  // first guides; a page with parts shows its parts.
  function subItems(id) {
    var pg = P.site.pages[id];
    if (!pg) return [];
    if (pg.lesson && P.site.pages[pg.lesson]) {
      var guides = topicItems(id, {}).filter(function (x) { return GUIDE_KINDS.indexOf(kindOf(x)) !== -1; });
      return [pg.lesson].concat(guides);
    }
    return pg.parts || [];
  }
  var SIDEBAR_MAX = 5;
  function seeAll(hrefTo, label) {
    return '<a href="' + esc(hrefTo) + '" class="p4a-8 p4a-sb-all">' + esc(label || 'See all') + ' &rarr;</a>';
  }
  // A sidebar child; a lesson nests its parts one level deeper.
  function sidebarKid(k) {
    var cur = k === pageId ? ' is-current' : '';
    var kp = P.site.pages[k] || {};
    var label = kindOf(k) === 'lesson' ? 'Guide' : title(k);
    var a = '<a href="' + esc(href(k)) + '" class="p4a-sb-kid' + cur + '">' + esc(label) + '</a>';
    if (kindOf(k) !== 'lesson' || !(kp.parts || []).length) return a;
    var open = k === pageId || ancestors(pageId).indexOf(k) !== -1;
    return '<div class="p4a-sb-sub p4a-sb-sub2">' + a + '<details' + (open ? ' open' : '') + '><summary aria-label="Show guide parts"></summary><div class="p4a-sb-kids">' +
      kp.parts.map(function (x, i) {
        return '<a href="' + esc(href(x)) + '" class="p4a-sb-kid' + (x === pageId ? ' is-current' : '') + '">' + (i + 1) + '. ' + esc(title(x)) + '</a>';
      }).join('') + '</div></details></div>';
  }
  function sidebarPage(id) {
    var pg = P.site.pages[id];
    if (!pg) return '';
    var here = id === pageId || ancestors(pageId).indexOf(id) !== -1;
    var link = '<a href="' + esc(href(id)) + '" class="p4a-8' + (id === pageId ? ' is-current' : '') + '">' + esc(pg.title) + '</a>';
    var kids = subItems(id);
    if (!kids.length) return link;
    var shown = kids.length > SIDEBAR_MAX ? kids.slice(0, SIDEBAR_MAX - 1) : kids;
    return '<div class="p4a-sb-sub">' + link + '<details' + (here ? ' open' : '') + '><summary aria-label="Show ' + esc(pg.title) + ' pages"></summary>' +
      '<div class="p4a-sb-kids">' + shown.map(sidebarKid).join('') + (kids.length > shown.length ? '<a href="' + esc(href(id)) + '" class="p4a-sb-kid p4a-sb-all">See all &rarr;</a>' : '') + '</div></details></div>';
  }
  function sidebarLink(item) {
    if (item.page) return sidebarPage(item.page);
    if (item.section) {
      var sec = sectionById(item.section);
      return sec ? '<a href="' + esc(sec.page ? href(sec.page) : url('#' + sec.id)) + '" class="p4a-8">' + esc(item.label || sec.title) + '</a>' : '';
    }
    return '<a ' + linkAttrs(item.url) + ' class="p4a-8">' + esc(item.label || item.url) + '</a>';
  }

  function sidebarGroups() {
    var out = '';
    var where = pageId === 'home' ? 'home' : 'pages';
    (P.site.sidebar && P.site.sidebar.groups || []).forEach(function (g, gi) {
      var showOn = g.showOn || 'all';
      if (showOn !== 'all' && showOn !== where) return;
      var items = g.items || [], all = null;
      if (g.fromSection) {
        var sec = sectionById(g.fromSection);
        items = sec ? (sec.items || []).map(function (id) { return { page: id }; }) : [];
        if (sec && sec.page) all = href(sec.page);
      }
      if (!items.length) return;
      var max = g.limit || SIDEBAR_MAX;
      var shown = items.length > max ? items.slice(0, max - 1) : items;
      // Keep the current topic visible even when it falls past the limit.
      items.forEach(function (it) {
        if (it.page && shown.indexOf(it) === -1 && (it.page === pageId || ancestors(pageId).indexOf(it.page) !== -1)) shown = shown.concat([it]);
      });
      out += '<div class="p4a-4" data-sidebar-group="' + gi + '">' + esc(g.label) + '</div><div class="p4a-7">' +
        shown.map(sidebarLink).join('') + (items.length > shown.length && all ? seeAll(all, 'See all ' + items.length) : '') + '</div>';
    });
    if (pageId !== 'home') {
      // Lesson pages list their parts; part pages list the rest of their guide.
      var me = P.site.pages[pageId] || {};
      var own = me.lesson ? [] : me.parts || [];
      var parent = parentOf(pageId);
      var list = own.length ? own : parent && !P.site.pages[parent].lesson ? P.site.pages[parent].parts || [] : [];
      if (list.length) {
        out += '<div class="p4a-4">' + (own.length ? 'IN THIS GUIDE' : 'IN THIS GUIDE') + '</div><div class="p4a-7">' +
          list.map(function (id) { return '<a href="' + esc(href(id)) + '" class="p4a-8' + (id === pageId ? ' is-current' : '') + '">' + esc(title(id)) + '</a>'; }).join('') + '</div>';
      }
    }
    return out;
  }

  function styleSelect() {
    return '<label>Style<select id="theme-style">' +
      '<option value="docs"' + (STYLE === 'docs' ? ' selected' : '') + '>Docs</option>' +
      '<option value="classic"' + (STYLE === 'classic' ? ' selected' : '') + '>Classic</option></select></label>';
  }
  function themePanel() {
    if (STYLE === 'docs') {
      return '<div class="p4a-theme">' +
        '<label><input type="checkbox" id="theme-dark">Dark mode</label>' +
        '<label><input type="checkbox" id="theme-hc">High contrast</label>' +
        '<label><input type="checkbox" id="theme-hdrimg">Header image</label>' +
        '<label class="p4a-theme-range" for="theme-frost">Frost' +
          '<input type="range" id="theme-frost" min="0" max="100" step="5" value="60" aria-describedby="theme-frost-ends">' +
          '<span class="p4a-theme-range-ends" id="theme-frost-ends" aria-hidden="true"><span>Clear</span><span>Frosted</span></span>' +
        '</label>' + styleSelect() +
      '</div>';
    }
    return '<div class="p4a-theme">' +
      '<label><input type="checkbox" id="theme-night">Night mode</label>' +
      '<label><input type="checkbox" id="theme-contrast">High contrast</label>' +
      '<label><input type="checkbox" id="theme-backdrop" checked>Backdrop visibility</label>' +
      '<label class="p4a-theme-range" for="theme-glass">Glass' +
        '<input type="range" id="theme-glass" min="0" max="150" step="5" value="100" aria-describedby="theme-glass-ends">' +
        '<span class="p4a-theme-range-ends" id="theme-glass-ends" aria-hidden="true"><span>CLEAR</span><span>FROSTED</span></span>' +
      '</label>' + styleSelect() +
    '</div>';
  }

  function wireTheme() {
    // Settings popover: closes on Escape or a click outside it.
    var settings = document.getElementById('p4a-settings');
    document.addEventListener('click', function (e) { if (settings.open && !settings.contains(e.target)) settings.open = false; });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') settings.open = false; });
    var sel = document.getElementById('theme-style');
    sel.addEventListener('change', function () { store('p4a-style', sel.value); location.reload(); });
    if (STYLE === 'docs') {
      var frost = document.getElementById('theme-frost');
      var img = document.getElementById('theme-hdrimg');
      [['theme-dark', 'data-theme', 'p4a-theme', 'dark', 'light'], ['theme-hc', 'data-hc', 'p4a-hc', 'on', 'off'],
       ['theme-hdrimg', 'data-hdrimg', 'p4a-hdrimg', 'on', 'off']].forEach(function (t) {
        var el = document.getElementById(t[0]);
        el.checked = html.getAttribute(t[1]) === t[3];
        el.addEventListener('change', function () {
          var v = el.checked ? t[3] : t[4];
          html.setAttribute(t[1], v); store(t[2], v);
          frost.disabled = !img.checked;
        });
      });
      frost.value = Math.round(parseFloat(getComputedStyle(html).getPropertyValue('--frost')) * 100) || 0;
      frost.disabled = !img.checked;
      frost.addEventListener('input', function () {
        var v = (frost.value / 100).toString();
        html.style.setProperty('--frost', v); store('p4a-frost', v);
      });
      return;
    }
    [['theme-night', 'data-night'], ['theme-contrast', 'data-contrast'], ['theme-backdrop', 'data-backdrop']].forEach(function (p) {
      var el = document.getElementById(p[0]);
      var cur = html.getAttribute(p[1]);
      if (cur) el.checked = cur === 'on';
      el.addEventListener('change', function () { html.setAttribute(p[1], el.checked ? 'on' : 'off'); });
    });
    if (!P._glass) {
      P._glass = true;
      var s = document.createElement('script');
      s.src = ROOT + 'js/glass.js?v=' + VERSION;
      document.body.appendChild(s);
    }
  }

  function chrome() {
    var site = P.site;
    var toc = tocEntries();
    var isHome = pageId === 'home';
    var crumbs = '';
    var navInSidebar = STYLE === 'docs' && !isHome;
    var sideNav = navInSidebar && (site.nav || []).length ? '<nav class="p4a-7 p4a-sb-site" aria-label="Site">' + site.nav.map(function (n) {
      return '<a ' + linkAttrs(n.url) + ' class="p4a-8">' + esc(n.label) + '</a>';
    }).join('') + '</nav>' : '';
    var nav = navInSidebar ? '' : (site.nav || []).map(function (n) {
      return '<a ' + linkAttrs(n.url) + ' class="p4a-o">' + esc(n.label) + '</a>';
    }).join('');
    var cats = '<option value="All">All</option>' + site.sections.filter(function (s) { return s.layout !== 'resources'; })
      .map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.title) + '</option>'; }).join('');

    return '' +
      '<div class="p4a-0"><div class="p4a-1">' +
      '<div class="p4a-nav-scrim" id="p4a-nav-scrim"></div>' +
      '<aside class="p4a-2" id="p4a-sidebar">' +
        (isHome ? '<div class="p4a-3">p4a</div>' : '<a href="' + esc(href('home')) + '" class="p4a-3">p4a</a>') + sideNav +
        (toc.length ? '<div class="p4a-4">ON THIS PAGE</div><nav class="p4a-5" id="p4a-toc">' +
          toc.map(function (t) { return '<a href="' + esc(t.href) + '" class="p4a-6">' + esc(t.label) + '</a>'; }).join('') + '</nav>' : '') +
        '<div id="p4a-sidebar-groups">' + sidebarGroups() + '</div>' +
        '<details class="p4a-settings" id="p4a-settings"><summary class="p4a-settings-btn">' +
          '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M8 0a8.2 8.2 0 0 1 .701.031C9.444.095 9.99.645 10.16 1.29l.288 1.107c.018.066.079.158.212.224.231.114.454.243.668.386.123.082.233.09.299.071l1.103-.303c.644-.176 1.392.021 1.82.63.27.385.506.792.704 1.218.315.675.111 1.422-.364 1.891l-.814.806c-.049.048-.098.147-.088.294.016.257.016.515 0 .772-.01.147.038.246.088.294l.814.806c.475.469.679 1.216.364 1.891a7.977 7.977 0 0 1-.704 1.217c-.428.61-1.176.807-1.82.63l-1.102-.302c-.067-.019-.177-.011-.3.071a5.909 5.909 0 0 1-.668.386c-.133.066-.194.158-.211.224l-.29 1.106c-.168.646-.715 1.196-1.458 1.26a8.006 8.006 0 0 1-1.402 0c-.743-.064-1.289-.614-1.458-1.26l-.289-1.106c-.018-.066-.079-.158-.212-.224a5.738 5.738 0 0 1-.668-.386c-.123-.082-.233-.09-.299-.071l-1.103.303c-.644.176-1.392-.021-1.82-.63a8.12 8.12 0 0 1-.704-1.218c-.315-.675-.111-1.422.363-1.891l.815-.806c.05-.048.098-.147.088-.294a6.214 6.214 0 0 1 0-.772c.01-.147-.038-.246-.088-.294l-.815-.806C.635 6.045.431 5.298.746 4.623a7.92 7.92 0 0 1 .704-1.217c.428-.61 1.176-.807 1.82-.63l1.102.302c.067.019.177.011.3-.071.214-.143.437-.272.668-.386.133-.066.194-.158.211-.224l.29-1.106C6.009.645 6.556.095 7.299.03 7.53.01 7.764 0 8 0Zm0 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"/></svg>' +
          'Settings</summary><div class="p4a-settings-body"><div class="p4a-4">THEME</div>' + themePanel() + '</div></details>' +
      '</aside>' +
      '<div class="p4a-a"><div class="p4a-b"></div>' +
      '<header class="p4a-c"><div class="p4a-i">' +
        '<button type="button" class="p4a-menu-btn" id="p4a-menu-btn" aria-label="Open menu" aria-expanded="false" aria-controls="p4a-sidebar">&#9776; Menu</button>' +
        '<div class="p4a-d"><form class="p4a-e" id="p4a-search" role="search">' +
          '<input type="text" placeholder="Search topics..." id="search-input" class="p4a-f" autocomplete="off">' +
          '<select id="search-category" class="p4a-g">' + cats + '</select>' +
          '<button type="submit" id="search-go" class="p4a-h">Go</button>' +
        '</form></div>' +
        '<div class="p4a-j"><div>' +
          (isHome ? '<div class="p4a-k">privacy4all</div><p class="p4a-l" data-edit-site="tagline">' + rich(site.tagline).replace(/<br\s*\/?>/gi, '<span class="p4a-sp"> </span>$&') + '</p>'
                  : STYLE === 'docs' ? '<div class="p4a-hdr-page" id="p4a-hdr-page"></div>'
                  : '<a href="' + esc(href('home')) + '" class="p4a-k" style="text-decoration:none; color:inherit;">privacy4all</a>') +
          '<div id="search-message" class="p4a-m"></div>' +
        '</div>' + (nav ? '<nav class="p4a-n">' + nav + '</nav>' : '') + '</div>' +
      '</div></header>' +
      '<div class="p4a-p"><main class="p4a-q" id="p4a-main"></main>' +
      '<footer id="contact" class="p4a-1q">' + esc(site.footer || '') +
        '<span class="p4a-admin-entry">' + (P.isAdmin ? '' : '<a href="' + esc(P.loginUrl + '?redirect=' + encodeURIComponent(location.pathname + location.search)) + '" class="p4a-admin-login">admin</a>') + '</span>' +
      '</footer></div>' +
      '</div></div></div>';
  }

  /* ---------- home ---------- */

  function tileImage(pg, cls) {
    return pg.image ? img(pg.image, pg.imageFit === 'contain' ? 'p4a-y' : 'p4a-v') : '<span class="p4a-v p4a-tile-blank"></span>';
  }

  // Home previews show a few items per section; the section's own page shows all.
  var HOME_LIMIT = { quick: 6, topics: 8, projects: 4 };
  function limited(sec, full) {
    var items = sec.items || [];
    if (full) return items;
    var n = sec.limit || HOME_LIMIT[sec.layout] || items.length;
    return items.slice(0, n);
  }
  var HOME = {
    quick: function (sec, full) {
      return (sec.description ? '<div class="p4a-21 p4a-rich p4a-sec-desc">' + rich(sec.description) + '</div>' : '') +
        '<div class="p4a-t">' + limited(sec, full).map(function (id, i) {
          var pg = P.site.pages[id]; if (!pg) return '';
          return '<a href="' + esc(href(id)) + '" class="p4a-u" data-item="' + i + '">' + tileImage(pg) +
            '<div><div class="p4a-w">' + esc(pg.title) + '</div><div class="p4a-x">' + esc(pg.summary || '') + '</div></div></a>';
        }).join('') + '<span class="p4a-add-slot" data-add="entry"></span></div>';
    },
    topics: function (sec, full) {
      return '<div class="p4a-10"><div class="p4a-11">' + limited(sec, full).map(function (id, i) {
          var pg = P.site.pages[id]; if (!pg) return '';
          var pic = pg.image ? '<div class="p4a-13">' + img(pg.image, 'p4a-14', pg.title) + '</div>'
            : '<div class="p4a-16"><div class="p4a-17">' + esc(pg.title) + '</div><div class="p4a-18"><span class="p4a-19"></span><span class="p4a-1a">' + esc(pg.summary || 'In progress') + '</span></div></div>';
          return '<a href="' + esc(href(id)) + '" id="topic-' + esc(id) + '" class="p4a-12" data-item="' + i + '">' + pic +
            '<div class="p4a-15">' + esc(pg.title) + '</div></a>';
        }).join('') + '<span class="p4a-add-slot" data-add="entry"></span></div>' +
        '<div class="p4a-1b p4a-rich p4a-sec-desc">' + rich(sec.description) + '</div></div>';
    },
    projects: function (sec, full) {
      return '<div class="p4a-1g"><div class="p4a-1h p4a-rich p4a-sec-desc">' + rich(sec.description) + '</div>' +
        '<div class="p4a-1j">' + limited(sec, full).map(function (id, i) {
          var pg = P.site.pages[id]; if (!pg) return '';
          return '<a href="' + esc(href(id)) + '" class="p4a-1k" data-item="' + i + '"><div class="p4a-1l">' + esc(pg.title) +
            '</div><div class="p4a-1m">' + esc(pg.summary || '') + '</div></a>';
        }).join('') + '<span class="p4a-add-slot" data-add="entry"></span></div></div>';
    },
    resources: function (sec) {
      return (sec.description ? '<div class="p4a-21 p4a-rich p4a-sec-desc">' + rich(sec.description) + '</div>' : '') +
        resourceList(sec.links || []);
    }
  };

  // Resource links; with categories (link.group) they're grouped under headers,
  // in the order each category first appears.
  function resourceList(links) {
    function li(l) {
      return '<li><a ' + linkAttrs(l.url) + '><b>' + esc(l.label) + '</b></a>' + (l.desc ? ' &mdash; ' + esc(l.desc) : '') + '</li>';
    }
    if (!links.some(function (l) { return l.group; })) return '<ul class="p4a-1p">' + links.map(li).join('') + '</ul>';
    var order = [], by = {};
    links.forEach(function (l) {
      var g = l.group || 'Other';
      if (!by[g]) { by[g] = []; order.push(g); }
      by[g].push(l);
    });
    return '<div class="p4a-res-cols">' + order.map(function (g) {
      return '<div class="p4a-res-group"><h3 class="p4a-res-h">' + esc(g) + '</h3><ul class="p4a-1p">' + by[g].map(li).join('') + '</ul></div>';
    }).join('') + '</div>';
  }

  function renderHome() {
    return P.site.sections.map(function (sec, i) {
      var fn = HOME[sec.layout] || HOME.quick;
      var total = (sec.items || []).length, shown = limited(sec).length;
      var more = sec.page && P.site.pages[sec.page] && (total > shown || sec.layout === 'resources')
        ? '<a href="' + esc(href(sec.page)) + '" class="p4a-see-all">See all' + (total > shown ? ' ' + total : '') + ' &rarr;</a>' : '';
      return '<section id="' + esc(sec.id) + '" class="' + (i === 0 ? 'p4a-r' : 'p4a-z') + ' p4a-home-sec" data-section="' + i + '">' +
        '<div class="p4a-sec-head"><h2 class="p4a-s">' +
          (sec.page && P.site.pages[sec.page] ? '<a href="' + esc(href(sec.page)) + '" class="p4a-sec-link">' + esc(sec.title) + '</a>' : esc(sec.title)) +
          '</h2>' + more + '</div>' + fn(sec) + '</section>';
    }).join('');
  }

  // A section's own page: every item, in the same layout as the home page.
  P.blocks['section-list'] = function (b) {
    var sec = sectionById(b.section);
    if (!sec) return '';
    var fn = HOME[sec.layout] || HOME.quick;
    return '<div class="p4a-section-list p4a-layout-' + esc(sec.layout) + '">' + fn(sec, true) + '</div>';
  };

  /* ---------- blocks ---------- */

  function cols(n, fallback) { n = parseInt(n, 10); return n >= 1 && n <= 4 ? n : fallback; }

  var B = P.blocks;

  B.text = function (b) { return '<div class="p4a-21 p4a-rich">' + rich(b.html) + '</div>'; };

  B.subheading = function (b) {
    return b.style === 'h3'
      ? '<h3 class="p4a-20 p4a-20-tight p4a-h3">' + esc(b.text) + '</h3>'
      : '<div class="p4a-label">' + esc(b.text) + '</div>';
  };

  B.divider = function () { return '<hr class="p4a-hr">'; };

  B.checklist = function (b, ctx) {
    var items = b.items || [];
    var key = 'p4a-cl:' + pageId + ':';
    return '<div class="p4a-checklist" data-cl="' + esc(key) + '">' +
      '<div class="p4a-2e">' + (b.title ? '<h3 class="p4a-cl-title">' + esc(b.title) + '</h3>' : '<span></span>') +
      '<span class="p4a-2f" data-cl-progress>0 / ' + items.length + ' done</span></div>' +
      '<div class="p4a-2g">' + items.map(function (it) {
        var k = hash(it.text);
        var det = it.details ? '<button type="button" class="p4a-cl-more" aria-expanded="false" aria-label="More information">+</button>' : '';
        return '<div class="p4a-cl-item" data-k="' + k + '"><div class="p4a-cl-row">' +
          '<button type="button" class="p4a-2h"><span class="p4a-2i"></span><span class="p4a-2j">' + rich(it.text) + '</span></button>' + det + '</div>' +
          (it.details ? '<div class="p4a-cl-details p4a-rich" hidden>' + rich(it.details) + '</div>' : '') + '</div>';
      }).join('') + '</div></div>';
  };

  B.numbered = function (b) {
    var items = b.items || [];
    var label = b.label ? esc(b.label) + ' ' : '';
    var start = parseInt(b.start, 10) || 1;
    if (b.style === 'accordion') {
      return '<div class="bph-steps">' + items.map(function (it, i) {
        return '<details class="bph-step"' + (i === 0 && b.openFirst !== false ? ' open' : '') + '>' +
          '<summary class="bph-step-summary"><span><span class="p4a-26" style="margin:0;">' + label + (start + i) + '</span> ' +
          '<span class="bph-step-title">' + esc(it.title || '') + '</span></span></summary>' +
          '<div class="bph-step-body p4a-rich">' + rich(it.text) + '</div></details>';
      }).join('') + '</div>';
    }
    if (b.style === 'list') {
      return '<ol class="p4a-ol" start="' + start + '" style="--start:' + start + '">' + items.map(function (it) {
        return '<li>' + (it.title ? '<b>' + esc(it.title) + '</b> ' : '') + '<span class="p4a-rich">' + rich(it.text) + '</span></li>';
      }).join('') + '</ol>';
    }
    return '<div class="p4a-grid cols-' + cols(b.cols, 4) + '">' + items.map(function (it, i) {
      var t = it.url ? '<a ' + linkAttrs(it.url) + '>' + esc(it.title || it.url) + '</a>' : esc(it.title || '');
      return '<div class="p4a-23 p4a-num-card"><div class="p4a-26 p4a-num">' + label + (start + i) + '</div><div>' +
        (t ? '<div class="p4a-24">' + t + '</div>' : '') +
        '<div class="p4a-25 p4a-rich">' + rich(it.text) + '</div></div></div>';
    }).join('') + '</div>';
  };

  function itemLabel(it) { return it.label || (/^page:/.test(it.url || '') ? title(it.url.slice(5).split('#')[0]) : it.url); }

  B.redirects = function (b) {
    var items = b.items || [];
    if (b.style === 'cards') {
      return '<div class="p4a-grid cols-' + cols(b.cols, 3) + '">' + items.map(function (it) {
        return '<div class="p4a-23 p4a-redirect-card">' + itemIcon(it) +
          '<div class="p4a-24"><a ' + linkAttrs(it.url) + ' class="p4a-plain">' + esc(itemLabel(it)) + '</a></div>' +
          (it.meta ? '<div class="p4a-meta">' + esc(it.meta) + '</div>' : '') +
          (it.desc ? '<div class="p4a-25 p4a-rich">' + rich(it.desc) + '</div>' : '') +
          '<a ' + linkAttrs(it.url) + ' class="p4a-redirect-link">' + esc(it.linkText || 'Visit') + ' &rarr;</a></div>';
      }).join('') + '</div>';
    }
    if (b.style === 'rows') {
      return '<div class="p4a-redirect-rows">' + items.map(function (it) {
        return '<div class="p4a-redirect-row">' + itemIcon(it) +
          '<div class="p4a-redirect-row-text"><div class="p4a-24">' + esc(itemLabel(it)) + '</div>' +
          (it.meta ? '<div class="p4a-meta">' + esc(it.meta) + '</div>' : '') +
          (it.desc ? '<div class="p4a-25 p4a-rich">' + rich(it.desc) + '</div>' : '') + '</div>' +
          '<a ' + linkAttrs(it.url) + ' class="p4a-glass-btn p4a-btn-redirect p4a-2a">' + esc(it.linkText || 'Open') + ' &rarr;</a></div>';
      }).join('') + '</div>';
    }
    return '<div class="p4a-29">' + items.map(function (it) {
      return '<a ' + linkAttrs(it.url) + ' class="p4a-glass-btn p4a-btn-redirect p4a-2a">' + img(it.icon, 'p4a-2a-icon', '') + esc(itemLabel(it)) + '</a>';
    }).join('') + '</div>';
  };

  B.columns = function (b) {
    var style = b.style || 'divided';
    if (style === 'terms') {
      // Terminology: the term is the label, its definition opens on click.
      var gl = P.site.pages.glossary && pageId !== 'glossary'
        ? '<a href="' + esc(href('glossary')) + '" class="p4a-terms-more">Full glossary A&ndash;Z &rarr;</a>' : '';
      return '<div class="p4a-terms cols-' + Math.min(cols(b.cols, 2), 3) + '">' + (b.items || []).map(function (it) {
        return '<details class="p4a-defn" id="term-' + esc(slug(it.title || '')) + '"><summary><span class="p4a-defn-name">' + esc(it.title || '') + '</span></summary>' +
          '<div class="p4a-defn-def p4a-rich">' + rich(it.html) + '</div></details>';
      }).join('') + '</div>' + gl;
    }
    return '<div class="p4a-grid cols-' + cols(b.cols, 3) + ' p4a-cols-' + style + '">' + (b.items || []).map(function (it) {
      var t = it.title ? (it.url ? '<a ' + linkAttrs(it.url) + ' class="p4a-plain">' + esc(it.title) + '</a>' : esc(it.title)) : '';
      if (style === 'headed') {
        return '<div class="p4a-col">' + (t ? '<h3 class="p4a-col-h">' + t + '</h3><hr class="p4a-hr">' : '') + '<div class="p4a-rich p4a-col-body">' + rich(it.html) + '</div></div>';
      }
      return '<div class="' + (style === 'divided' ? 'p4a-23 ' : '') + 'p4a-col">' + (t ? '<div class="p4a-24">' + t + '</div>' : '') +
        '<div class="p4a-25 p4a-rich">' + rich(it.html) + '</div></div>';
    }).join('') + '</div>';
  };

  B.faq = function (b) {
    return '<div class="p4a-faq">' + (b.items || []).map(function (it, i) {
      return '<details class="p4a-details"' + ((i === 0 && b.openFirst) ? ' open' : '') + '><summary>' + esc(it.q) + '</summary>' +
        '<div class="p4a-rich p4a-faq-a">' + rich(it.a) + '</div></details>';
    }).join('') + '</div>';
  };

  B.resources = function (b) {
    var items = b.items || [];
    if (b.style === 'numbered') {
      return '<div class="p4a-res-num">' + items.map(function (it, i) {
        return '<p>[' + (i + 1) + '] <a ' + linkAttrs(it.url) + '>' + esc(itemLabel(it)) + '</a>' + (it.desc ? ' &mdash; ' + esc(it.desc) : '') + '</p>';
      }).join('') + '</div>';
    }
    return '<ul class="p4a-res-list">' + items.map(function (it) {
      return '<li><a ' + linkAttrs(it.url) + '><b>' + esc(itemLabel(it)) + '</b></a>' + (it.desc ? ' &mdash; ' + esc(it.desc) : '') + '</li>';
    }).join('') + '</ul>';
  };

  // Copy / download icons in the top-right corner of copyable content (docs
  // style; the classic look keeps its "Copy" buttons).
  var ICON = {
    copy: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M5.75 1h6.5c.97 0 1.75.78 1.75 1.75v6.5c0 .97-.78 1.75-1.75 1.75H11v1.25c0 .97-.78 1.75-1.75 1.75h-6.5C1.78 14 1 13.22 1 12.25v-6.5C1 4.78 1.78 4 2.75 4H4V2.75C4 1.78 4.78 1 5.75 1Zm0 1.5a.25.25 0 0 0-.25.25v6.5c0 .14.11.25.25.25h6.5c.14 0 .25-.11.25-.25v-6.5a.25.25 0 0 0-.25-.25ZM4 5.5H2.75a.25.25 0 0 0-.25.25v6.5c0 .14.11.25.25.25h6.5c.14 0 .25-.11.25-.25V11H5.75C4.78 11 4 10.22 4 9.25Z"/></svg>',
    done: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.75.75 0 0 1 1.06-1.06L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"/></svg>',
    download: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M2.75 14A1.75 1.75 0 0 1 1 12.25v-2.5a.75.75 0 0 1 1.5 0v2.5c0 .14.11.25.25.25h10.5a.25.25 0 0 0 .25-.25v-2.5a.75.75 0 0 1 1.5 0v2.5A1.75 1.75 0 0 1 13.25 14ZM7.25 7.69V1.75a.75.75 0 0 1 1.5 0v5.94l1.97-1.97a.75.75 0 1 1 1.06 1.06l-3.25 3.25a.75.75 0 0 1-1.06 0L4.22 6.78a.75.75 0 0 1 1.06-1.06Z"/></svg>'
  };
  var EXT = { bash: 'sh', sh: 'sh', shell: 'sh', zsh: 'sh', python: 'py', py: 'py', js: 'js', javascript: 'js', json: 'json',
    yaml: 'yml', yml: 'yml', toml: 'toml', ini: 'ini', conf: 'conf', nginx: 'conf', powershell: 'ps1', ps1: 'ps1', html: 'html', css: 'css' };
  function copyBar(text, name, ext) {
    return '<div class="p4a-copybar" data-name="' + esc(name) + '" data-ext="' + esc(ext) + '">' +
      '<button type="button" class="p4a-icon-btn" data-act="copy" title="Copy" aria-label="Copy">' + ICON.copy + '</button>' +
      '<button type="button" class="p4a-icon-btn" data-act="download" title="Download" aria-label="Download">' + ICON.download + '</button>' +
      '<textarea class="p4a-copy-src" hidden>' + esc(text) + '</textarea></div>';
  }

  // Light shell colouring: comments, commands, flags, strings, variables,
  // operators. Each piece is escaped; unknown languages stay plain.
  var SHELLISH = { '': 1, bash: 1, sh: 1, shell: 1, zsh: 1, console: 1, terminal: 1 };
  function hlShell(code) {
    return String(code).split('\n').map(function (line) {
      var out = '', cmd = true, m, re = /('(?:[^'\\]|\\.)*'?|"(?:[^"\\]|\\.)*"?|#.*$|\s+|&&|\|\||[|;<>]+|[^\s'"|;<>]+)/g;
      while ((m = re.exec(line))) {
        var t = m[0], c = '';
        if (/^\s+$/.test(t)) { out += t; continue; }
        if (t.charAt(0) === '#') c = 'cm';
        else if (/^['"]/.test(t)) c = 'st';
        else if (/^(&&|\|\||[|;<>]+)$/.test(t)) { c = 'op'; if (!/^[<>]+$/.test(t)) cmd = true; out += '<span class="hl-op">' + esc(t) + '</span>'; continue; }
        else if (cmd && /^[\d*\/,-]+$/.test(t)) c = 'va';
        else if (cmd) { c = 'cmd'; cmd = /^(sudo|doas|env|time|nohup|exec)$/.test(t); }
        else if (/^--?[A-Za-z]/.test(t)) c = 'fl';
        else if (/\$/.test(t)) c = 'va';
        out += c ? '<span class="hl-' + c + '">' + esc(t) + '</span>' : esc(t);
      }
      return out;
    }).join('\n');
  }

  B.code = function (b) {
    var code = b.code || '';
    var copy = b.copy !== false;
    var label = b.label ? '<div class="p4a-code-label">' + esc(b.label) + '</div>' : '';
    if (b.style === 'inline') {
      return label + '<div class="bpe-code-row"><code>' + esc(code) + '</code>' + (copy ? copyBar(code, b.label || title(pageId), EXT[(b.lang || '').toLowerCase()] || 'txt') : '') +
        (copy ? '<button type="button" class="p4a-glass-btn bpe-copy-btn copy-btn" data-copy="' + esc(code) + '">Copy</button>' : '') + '</div>';
    }
    return label + '<div class="p4a-term">' + (copy ? copyBar(code, b.label || title(pageId), EXT[(b.lang || '').toLowerCase()] || 'txt') : '') +
      (copy ? '<button type="button" class="p4a-glass-btn p4a-term-copy copy-btn" data-copy="' + esc(code) + '">Copy</button>' : '') +
      '<pre' + (b.lang ? ' data-lang="' + esc(b.lang) + '"' : '') + '>' + (SHELLISH[(b.lang || '').toLowerCase()] ? hlShell(code) : esc(code)) + '</pre></div>';
  };

  B.template = function (b) {
    return (b.label ? '<div class="p4a-code-label">' + esc(b.label) + '</div>' : '') +
      '<div class="tdt-box">' + copyBar(b.text || '', b.label || title(pageId) + ' template', 'txt') + '<textarea readonly spellcheck="false">' + esc(b.text || '') + '</textarea></div>' +
      '<div class="tdt-copy-row"><button type="button" class="p4a-glass-btn bpe-copy-btn copy-btn" data-copy="' + esc(b.text || '') + '">Copy</button></div>';
  };

  B.callout = function (b) {
    return '<div class="p4a-27">' + (b.label ? '<div class="p4a-callout-label">' + esc(b.label) + '</div>' : '') +
      '<div class="p4a-rich">' + rich(b.html) + '</div></div>';
  };

  B.table = function (b) {
    var head = b.headers || [];
    return '<div class="p4a-2d' + (b.size === 'lg' ? ' p4a-2d-lg' : '') + '"><table>' +
      (head.length ? '<thead><tr>' + head.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead>' : '') +
      '<tbody>' + (b.rows || []).map(function (r) {
        return '<tr>' + r.map(function (c) { return '<td>' + rich(c) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
  };

  var MARK = { yes: 'Yes', part: 'Partial', no: 'No' };
  B.matrix = function (b) {
    var colsArr = b.columns || [];
    return '<div class="p4a-3m"><table><thead><tr><th scope="col"><span class="p4a-3m-label">' + esc(b.corner || 'KEY METRICS') + '</span></th>' +
      colsArr.map(function (c) {
        return '<th scope="col"' + (c.url ? ' data-href="' + esc(url(c.url)) + '"' : '') + '><a class="p4a-3m-head" ' + linkAttrs(c.url || '#') + '>' +
          img(c.icon, '', '') + '<span class="p4a-3m-name">' + esc(c.name) + '</span></a></th>';
      }).join('') + '</tr></thead><tbody>' +
      (b.rows || []).map(function (r) {
        var vals = r.values || [];
        return '<tr><th scope="row">' + esc(r.label) + '</th>' + colsArr.map(function (_, i) {
          var v = (vals[i] || 'no').trim();
          if (!MARK[v]) v = 'no';
          return '<td><span class="p4a-3m-mark ' + v + '" aria-hidden="true"></span><span class="sr-only">' + MARK[v] + '</span></td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>' +
      (b.legend !== false ? '<div class="p4a-3m-legend"><span><span class="p4a-3m-mark yes" aria-hidden="true"></span>YES</span>' +
        '<span><span class="p4a-3m-mark part" aria-hidden="true"></span>PARTIAL / WITH CAVEATS</span>' +
        '<span><span class="p4a-3m-mark no" aria-hidden="true"></span>NO</span></div>' : '') +
      (b.note ? '<div class="p4a-3m-note p4a-rich">' + rich(b.note) + '</div>' : '');
  };

  B.quote = function (b) {
    var q = String(b.quote || '');
    var first = q.charAt(0), rest = q.slice(1);
    var quote = '<div class="p4a-quote-main"><p class="p4a-quote"><span class="p4a-dropcap">' + esc(first) + '</span>' + esc(rest) + '</p>' +
      (b.author ? '<p class="p4a-quote-author">&ndash; ' + esc(b.author) + '</p>' : '') + '</div>';
    var side = '';
    if (b.side === 'image' && b.image) side = '<div class="p4a-quote-side">' + img(b.image, 'p4a-quote-img', b.alt || '') + '</div>';
    if (b.side === 'text') side = '<div class="p4a-quote-side">' + (b.sideLabel ? '<div class="p4a-label-sm">' + esc(b.sideLabel) + '</div>' : '') +
      '<div class="p4a-rich p4a-quote-sidetext">' + rich(b.sideText) + '</div></div>';
    var cls = 'p4a-quote-wrap' + (side ? ' has-side' : '') + (b.sideFirst ? ' side-first' : '');
    return '<div class="' + cls + '">' + (b.sideFirst ? side + quote : quote + side) + '</div>';
  };

  B.flow = function (b) {
    var lines = b.lines || [];
    return '<div class="bph-flow">' + lines.map(function (l, i) {
      var last = i === lines.length - 1 && lines.length > 1;
      return '<div style="padding-left:' + (i * 16) + 'px;' + (last ? ' color:#2f6fed; font-weight:600;' : '') + '">' + esc(l) + '</div>';
    }).join('') + '</div>';
  };

  B.image = function (b) {
    if (!b.src) return '';
    return '<figure class="p4a-figure"' + (b.width ? ' style="max-width:' + (parseInt(b.width, 10) || 100) + '%"' : '') + '>' +
      img(b.src, '', b.alt) + (b.caption ? '<figcaption>' + esc(b.caption) + '</figcaption>' : '') + '</figure>';
  };

  B.widget = function (b) {
    var w = P.widgets[b.name];
    return w ? '<div class="p4a-widget" data-widget="' + esc(b.name) + '">' + w.html(b) + '</div>' : '';
  };

  B.html = function (b) { return '<div class="p4a-html">' + rich(b.html) + '</div>'; };

  // A lettered tile for things without an image or icon.
  // Icon for a link item: its own icon, else the linked page's picture, else a
  // small page / outside-link glyph. (No third-party favicons: fetching them
  // would tell another site who is reading.)
  var GLYPH = {
    page: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M4 1.5h5.6L13 4.9v9.1a.5.5 0 0 1-.5.5h-9A.5.5 0 0 1 3 14V2a.5.5 0 0 1 .5-.5Zm5 .9V5.5h3.1M5.5 8h5v1h-5Zm0 2.5h5v1h-5Z" fill-rule="evenodd"/></svg>',
    link: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M9.5 2H14v4.5h-1.2V4L8.4 8.4l-.8-.8L12 3.2H9.5ZM3 4.5h4v1.2H4.2v6.1h6.1V9H11.5v4H3Z"/></svg>'
  };
  function itemIcon(it) {
    if (it.icon) return img(it.icon, 'p4a-26-icon', '');
    var m = String(it.url || '').match(/^page:([a-z0-9-]+)/), pg = m && P.site.pages[m[1]];
    if (pg && pg.image) return img(pg.image, 'p4a-26-icon p4a-26-pic', '');
    return '<span class="p4a-ph p4a-ph-sm p4a-ph-glyph" aria-hidden="true">' + (m ? GLYPH.page : GLYPH.link) + '</span>';
  }

  function placeholder(name, cls) {
    var c = String(name || '?').replace(/^[^A-Za-z0-9]+/, '').charAt(0).toUpperCase() || '?';
    return '<span class="p4a-ph' + (cls ? ' ' + cls : '') + '" aria-hidden="true">' + esc(c) + '</span>';
  }
  P.placeholder = placeholder;

  /* Topic page map: description on the left, the topic's pages on the right. */
  B['topic-map'] = function (b) {
    var topic = b.topic || pageId, pg = P.site.pages[topic] || {};
    var ids = [];
    if (pg.lesson) ids.push(pg.lesson);
    topicItems(topic, {}).forEach(function (id) {
      var k = kindOf(id);
      if (k !== 'topic' && ids.indexOf(id) === -1 && ((P.site.pages[pg.lesson] || {}).parts || []).indexOf(id) === -1) ids.push(id);
    });
    return '<div class="p4a-1g p4a-topic-map"><div class="p4a-1h p4a-rich p4a-topic-map-desc">' + rich(b.html) + '</div>' +
      '<div class="p4a-1j">' + ids.slice(0, b.limit || 8).map(function (id) {
        var p = P.site.pages[id];
        return '<a href="' + esc(href(id)) + '" class="p4a-1k"><div class="p4a-1l">' + esc(p.title) + ' <span class="p4a-go">&rarr;</span></div><div class="p4a-1m">' + esc(p.summary || '') + '</div></a>';
      }).join('') + (ids.length > (b.limit || 8) ? '<a href="#guides" class="p4a-1k p4a-map-more"><div class="p4a-1m">+ ' + (ids.length - (b.limit || 8)) + ' more below &darr;</div></a>' : '') + '</div></div>';
  };

  /* Lesson container on a topic page: the guide's parts as rows, with a Start button. */
  B['lesson-steps'] = function (b) {
    var L = b.lesson || (P.site.pages[pageId] || {}).lesson, lp = P.site.pages[L];
    if (!lp) return '';
    var parts = lp.parts || [];
    return '<div class="p4a-lesson-box"><div class="p4a-lesson-head"><div><div class="p4a-lesson-name">' + esc(lp.heading || lp.title) + '</div>' +
      '<div class="p4a-lesson-sub">' + esc(b.text || (parts.length ? parts.length + ' short parts — start at the beginning or jump in.' : 'Overview and terminology.')) + '</div></div>' +
      '<a href="' + esc(href(L)) + '" class="p4a-glass-btn p4a-btn-nav p4a-lesson-start">Start &rarr;</a></div>' +
      (parts.length ? '<div class="p4a-lesson-steps">' + parts.map(function (id, i) {
        var p = P.site.pages[id] || { title: id };
        return '<a href="' + esc(href(id)) + '" class="p4a-lesson-step"><span class="p4a-26">PART ' + (i + 1) + '</span>' +
          '<span class="p4a-lesson-step-title">' + esc(p.title) + '</span><span class="p4a-lesson-step-desc">' + esc(p.summary || '') + '</span><span class="p4a-go">&rarr;</span></a>';
      }).join('') + '</div>' : '') + '</div>';
  };

  /* Glossary: every term from every page's Terminology (columns, style "terms"),
     collected at load time and laid out A–Z like a dictionary. */
  B.glossary = function () { return '<div class="p4a-glossary" data-glossary><p class="p4a-2b">Loading the glossary&hellip;</p></div>'; };

  function topicOf(id) { var a = ancestors(id); return a.length ? a[a.length - 1] : id; }
  function collectTerms(pg, id, out) {
    ['intro', 'outro'].forEach(function (k) { (pg[k] || []).forEach(function (b) { addTerms(b, id, out); }); });
    (pg.subsections || []).forEach(function (s) { (s.blocks || []).forEach(function (b) { addTerms(b, id, out); }); });
  }
  function addTerms(b, id, out) {
    if (b.type !== 'columns' || b.style !== 'terms') return;
    (b.items || []).forEach(function (it) {
      if (!it.title) return;
      var key = it.title.toLowerCase().replace(/\s+/g, ' ').trim();
      if (!out[key]) out[key] = { term: it.title, def: it.html || '', from: [] };
      var t = topicOf(id);
      if (out[key].from.indexOf(t) === -1) out[key].from.push(t);
    });
  }
  function buildGlossary(el) {
    var ids = Object.keys(P.site.pages).filter(function (id) { return id !== 'glossary'; });
    Promise.all(ids.map(function (id) {
      return P.loadPage(id).then(function (pg) { return { id: id, pg: pg || {} }; }, function () { return { id: id, pg: {} }; });
    })).then(function (list) {
      var terms = {};
      list.forEach(function (x) { collectTerms(x.pg, x.id, terms); });
      var groups = {};
      Object.keys(terms).sort(function (a, b) { return a.localeCompare(b); }).forEach(function (k) {
        var c = k.charAt(0).toUpperCase();
        if (!/[A-Z]/.test(c)) c = '#';
        (groups[c] = groups[c] || []).push(terms[k]);
      });
      var letters = '#ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
      var bar = '<nav class="p4a-gl-bar" aria-label="Jump to letter">' + letters.map(function (c) {
        return groups[c] ? '<a href="#gl-' + (c === '#' ? 'num' : c) + '">' + c + '</a>' : '<span>' + c + '</span>';
      }).join('') + '</nav>';
      var count = Object.keys(terms).length;
      var body = letters.filter(function (c) { return groups[c]; }).map(function (c) {
        return '<section class="p4a-gl-letter" id="gl-' + (c === '#' ? 'num' : c) + '"><h3 class="p4a-gl-h">' + (c === '#' ? '0–9' : c) + '</h3>' +
          groups[c].map(function (t) {
            var tags = t.from.map(function (id) { return '<a href="' + esc(href(id)) + '#terminology" class="p4a-gl-tag">' + esc(title(id)) + '</a>'; }).join(' ');
            return '<details class="p4a-gl-item"><summary><span class="p4a-gl-term">' + esc(t.term) + '</span><span class="p4a-gl-tags">' +
              t.from.map(function (id) { return esc(title(id)); }).join(', ') + '</span></summary>' +
              '<div class="p4a-gl-def p4a-rich">' + rich(t.def) + '<p class="p4a-gl-src">From: ' + tags + '</p></div></details>';
          }).join('') + '</section>';
      }).join('');
      el.innerHTML = '<p class="p4a-gl-count">' + count + ' terms from across the site. Click a term to read its definition.</p>' + bar + '<div class="p4a-gl-cols">' + body + '</div>';
    });
  }

  /* Everything on a topic: every page tagged with this topic (pages[x].topics),
     optionally its own parts, plus hand-picked pages — grouped by kind. */
  var KINDS = [
    ['lesson', 'Lesson'], ['guide', 'Guides'], ['tutorial', 'Tutorials'], ['checker', 'Checkers & tests'], ['generator', 'Generators'],
    ['tool', 'Tools'], ['checklist', 'Checklists'], ['template', 'Templates'], ['project', 'Projects'],
    ['resource', 'Resources'], ['topic', 'Related topics']
  ];
  var KIND_LABEL = {};
  KINDS.forEach(function (k) { KIND_LABEL[k[0]] = k[1].replace(/s$/, '').replace('Checkers & test', 'Checker'); });
  var GUIDE_KINDS = ['guide', 'tutorial', 'checklist', 'template', 'checker', 'generator', 'tool'];
  P.KINDS = KINDS;
  function kindOf(id) {
    var p = P.site.pages[id] || {};
    if (p.kind) return p.kind;
    if (p.lessonOf) return 'lesson';
    var sec = sectionOf(id);
    if (sec && !parentOf(id) && sec.layout === 'topics') return 'topic';
    if (sec && sec.layout === 'projects' && !parentOf(id)) return 'project';
    if (sec && sec.layout === 'quick') return 'tool';
    return 'guide';
  }
  P.kindOf = kindOf;
  function topicItems(topic, b) {
    var ids = [];
    function add(id) { if (id !== topic && P.site.pages[id] && ids.indexOf(id) === -1) ids.push(id); }
    if (b.includeParts) ((P.site.pages[topic] || {}).parts || []).forEach(add);
    (b.pages || []).forEach(add);
    Object.keys(P.site.pages).forEach(function (id) { if ((P.site.pages[id].topics || []).indexOf(topic) !== -1) add(id); });
    return ids;
  }
  P.topicItems = topicItems;
  B['topic-index'] = function (b) {
    var topic = b.topic || pageId;
    var ids = topicItems(topic, b);
    var skip = [];
    (b.exclude || []).forEach(function (x) { skip.push(x); ((P.site.pages[x] || {}).parts || []).forEach(function (y) { skip.push(y); }); });
    ids = ids.filter(function (id) { return skip.indexOf(id) === -1 && (!b.kinds || b.kinds.indexOf(kindOf(id)) !== -1); });
    if (!ids.length) return b.kinds ? '' : '<p class="p4a-2b">Nothing else is tagged with this topic yet.</p>';
    if (b.style === 'table') {
      // One row per page: name, what it is, and a short description.
      return '<div class="p4a-index-table">' + ids.map(function (id) {
        var p = P.site.pages[id];
        return '<a href="' + esc(href(id)) + '" class="p4a-index-row"><span class="p4a-index-name">' + esc(p.title) + '</span>' +
          '<span class="p4a-index-desc">' + esc(p.summary || '') + '</span><span class="p4a-index-go">Open &rarr;</span></a>';
      }).join('') + '</div>';
    }
    if (b.style === 'cards') {
      return '<div class="p4a-t p4a-cards">' + ids.map(function (id) {
        var p = P.site.pages[id];
        return '<a href="' + esc(href(id)) + '" class="p4a-u">' + (p.image ? img(p.image, p.imageFit === 'contain' ? 'p4a-y' : 'p4a-v', '') : placeholder(p.title)) +
          '<div><div class="p4a-w">' + esc(p.title) + '</div><div class="p4a-x">' + esc(p.summary || '') + '</div></div></a>';
      }).join('') + '</div>';
    }
    if (b.style === 'tiles') {
      return '<div class="p4a-grid cols-' + cols(b.cols, 4) + '">' + ids.map(function (id) {
        var p = P.site.pages[id];
        return '<a href="' + esc(href(id)) + '" class="p4a-topic-card p4a-topic-tile">' + (p.image ? img(p.image, '', '') : '') +
          '<div class="p4a-24">' + esc(p.title) + '</div>' + (p.summary ? '<div class="p4a-25">' + esc(p.summary) + '</div>' : '') + '</a>';
      }).join('') + '</div>';
    }
    var groups = {};
    ids.forEach(function (id) { var k = kindOf(id); (groups[k] = groups[k] || []).push(id); });
    var labels = {};
    KINDS.forEach(function (k) { labels[k[0]] = k[1]; });
    return KINDS.filter(function (k) { return groups[k[0]]; }).map(function (k) {
      return '<div class="p4a-topic-group"><div class="p4a-label">' + esc(k[1]) + '</div>' +
        '<div class="p4a-grid cols-' + cols(b.cols, 3) + '">' + groups[k[0]].map(function (id) {
          var p = P.site.pages[id];
          return '<a href="' + esc(href(id)) + '" class="p4a-23 p4a-topic-card">' +
            '<div class="p4a-24">' + esc(p.title) + '</div>' +
            (p.summary ? '<div class="p4a-25">' + esc(p.summary) + '</div>' : '') +
            '<span class="p4a-redirect-link">Open &rarr;</span></a>';
        }).join('') + '</div></div>';
    }).join('');
  };

  function renderBlock(b, where, si, bi) {
    var fn = B[b.type];
    var inner = fn ? fn(b) : '';
    if (!inner && !b.before && !b.after && !P.editing) return '';
    var bodyHtml = (b.before ? '<div class="p4a-21 p4a-rich p4a-before">' + rich(b.before) + '</div>' : '') + inner +
      (b.after ? '<div class="p4a-21 p4a-rich p4a-after">' + rich(b.after) + '</div>' : '');
    return '<div class="p4a-block p4a-b-' + esc(b.type) + '" data-where="' + where + '" data-sub="' + si + '" data-block="' + bi + '">' +
      bodyHtml + '</div>';
  }
  P.renderBlock = renderBlock;

  // Consecutive blocks marked "card" share one glass card.
  function renderBlocks(list, where, si) {
    var out = '', open = false;
    (list || []).forEach(function (b, bi) {
      if (b.card && !open) { out += '<div class="p4a-1g p4a-card">'; open = true; }
      if (!b.card && open) { out += '</div>'; open = false; }
      out += renderBlock(b, where, si, bi);
    });
    if (open) out += '</div>';
    return out;
  }

  /* ---------- widgets ---------- */

  P.widgets['password-checker'] = {
    label: 'Password strength checker',
    html: function () {
      return '<div class="p4a-2k p4a-pw"><input type="password" class="p4a-2l" placeholder="Type a password to test..." autocomplete="off">' +
        '<div class="p4a-2m"><div class="p4a-2n"></div><div class="p4a-2n"></div><div class="p4a-2n"></div><div class="p4a-2n"></div></div>' +
        '<div class="p4a-2o">Enter a password above</div><ul class="p4a-2p">' +
        '<li data-rule="length" class="pw-pending">At least 12 characters</li>' +
        '<li data-rule="upper" class="pw-pending">Contains uppercase &amp; lowercase</li>' +
        '<li data-rule="number" class="pw-pending">Contains a number</li>' +
        '<li data-rule="symbol" class="pw-pending">Contains a symbol</li></ul></div>';
    },
    init: function (el) {
      var input = el.querySelector('input'), bars = el.querySelectorAll('.p4a-2n'), label = el.querySelector('.p4a-2o');
      var labels = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'];
      function update() {
        var p = input.value;
        var checks = { length: p.length >= 12, upper: /[a-z]/.test(p) && /[A-Z]/.test(p), number: /[0-9]/.test(p), symbol: /[^a-zA-Z0-9]/.test(p) };
        var passed = Object.keys(checks).filter(function (k) { return checks[k]; }).length;
        var color = passed <= 1 ? '#d9534f' : passed === 2 ? '#e0a92b' : passed === 3 ? '#7ab648' : '#2f8f4e';
        bars.forEach(function (bar, i) { bar.style.background = i < passed ? color : '#e5e5e5'; });
        label.textContent = p ? labels[passed] : 'Enter a password above';
        el.querySelectorAll('[data-rule]').forEach(function (li) {
          var ok = checks[li.getAttribute('data-rule')];
          li.classList.toggle('pw-ok', ok); li.classList.toggle('pw-pending', !ok);
        });
      }
      input.addEventListener('input', update);
      update();
    }
  };

  P.widgets['password-generator'] = {
    label: 'Password generator',
    html: function () {
      return '<div class="p4a-gen">' +
        '<div class="p4a-gen-out"><input type="text" class="p4a-2l p4a-gen-pw" readonly aria-label="Generated password">' +
        '<button type="button" class="p4a-glass-btn p4a-btn-action bpe-copy-btn p4a-gen-copy">Copy</button>' +
        '<button type="button" class="p4a-glass-btn p4a-btn-nav bpe-copy-btn p4a-gen-new">New</button></div>' +
        '<div class="p4a-gen-opts"><label>Length <input type="range" min="8" max="64" value="20" class="p4a-gen-len"> <b class="p4a-gen-lenval">20</b></label>' +
        '<label><input type="checkbox" class="p4a-gen-opt" data-set="upper" checked> A–Z</label>' +
        '<label><input type="checkbox" class="p4a-gen-opt" data-set="lower" checked> a–z</label>' +
        '<label><input type="checkbox" class="p4a-gen-opt" data-set="digits" checked> 0–9</label>' +
        '<label><input type="checkbox" class="p4a-gen-opt" data-set="symbols" checked> !@#</label></div>' +
        '<p class="p4a-gen-note">Generated in your browser with <code>crypto.getRandomValues</code> &mdash; nothing is sent anywhere. Save it straight into your password manager.</p></div>';
    },
    init: function (el) {
      var SETS = { upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ', lower: 'abcdefghijkmnopqrstuvwxyz', digits: '23456789', symbols: '!@#$%^&*-_=+?' };
      var out = el.querySelector('.p4a-gen-pw'), len = el.querySelector('.p4a-gen-len'), lv = el.querySelector('.p4a-gen-lenval');
      function rand(n) { // unbiased integer in [0, n)
        var buf = new Uint32Array(1), lim = Math.floor(0x100000000 / n) * n;
        do { crypto.getRandomValues(buf); } while (buf[0] >= lim);
        return buf[0] % n;
      }
      function gen() {
        var sets = [];
        el.querySelectorAll('.p4a-gen-opt').forEach(function (c) { if (c.checked) sets.push(SETS[c.getAttribute('data-set')]); });
        if (!sets.length) { sets = [SETS.lower]; el.querySelector('[data-set="lower"]').checked = true; }
        var n = +len.value, all = sets.join(''), chars = [];
        sets.forEach(function (s) { chars.push(s[rand(s.length)]); }); // at least one of each chosen set
        while (chars.length < n) chars.push(all[rand(all.length)]);
        for (var i = chars.length - 1; i > 0; i--) { var j = rand(i + 1), t = chars[i]; chars[i] = chars[j]; chars[j] = t; }
        out.value = chars.join('');
        lv.textContent = n;
      }
      len.addEventListener('input', gen);
      el.querySelectorAll('.p4a-gen-opt').forEach(function (c) { c.addEventListener('change', gen); });
      el.querySelector('.p4a-gen-new').addEventListener('click', gen);
      var cp = el.querySelector('.p4a-gen-copy');
      cp.addEventListener('click', function () {
        if (navigator.clipboard) navigator.clipboard.writeText(out.value).catch(function () {});
        cp.textContent = 'Copied!'; setTimeout(function () { cp.textContent = 'Copy'; }, 1500);
      });
      gen();
    }
  };

  /* ---------- page ---------- */

  function tocBlock() {
    var pg = P.site.pages[pageId] || {};
    var page = P.page;
    var mode = page.toc || 'auto';
    if (mode === 'none') return '';
    var items;
    if ((pg.parts || []).length && page.tocSource !== 'sections') {
      items = pg.parts.map(function (id, i) {
        var p = P.site.pages[id] || { title: id };
        return { href: href(id), label: 'PART ' + (i + 1), title: p.title, desc: p.summary || '' };
      });
    } else {
      items = (page.subsections || []).filter(function (s) { return s.title && !s.hideFromToc; }).map(function (s, i) {
        return { href: '#' + s.id, label: (i < 9 ? '0' : '') + (i + 1), title: s.title, desc: s.summary || '' };
      });
    }
    if (items.length < 2 && !((pg.parts || []).length && page.tocSource !== 'sections')) return '';
    if (!items.length) return '';
    if (mode === 'auto') mode = kindOf(pageId) === 'lesson' ? 'guidemap' : parentOf(pageId) ? 'table' : items.length <= 4 ? 'guidemap' : 'table';
    // Topic hubs get a "Directory"; the deeper part pages get "In this lesson".
    var sec = sectionOf(pageId);
    var defTitle = kindOf(pageId) === 'lesson' ? 'Guide Map' : parentOf(pageId) ? 'In this lesson'
      : (sec && sec.layout === 'topics') ? 'Directory'
      : mode === 'guidemap' ? 'Guide Map' : 'Jump to a section';
    var tocTitle = page.tocTitle || defTitle;
    if (mode === 'guidemap') {
      return '<section id="guide-map" class="p4a-1z p4a-tocsec"><h2 class="p4a-20">' + esc(tocTitle) + '</h2>' +
        '<div class="p4a-guide-map">' + items.map(function (t) {
          return '<a href="' + esc(t.href) + '" class="p4a-guide-map-tile"><div class="p4a-26" style="margin:0 0 8px;">' + t.label + '</div>' +
            '<div class="p4a-w" style="margin-bottom:6px;">' + esc(t.title) + '</div><div class="p4a-25">' + esc(t.desc) + '</div></a>';
        }).join('') + '</div></section>';
    }
    return '<section id="guide-map" class="p4a-1z p4a-tocsec"><h2 class="p4a-20 p4a-20-tight p4a-toc-h">' + esc(tocTitle) + '</h2>' +
      '<div class="p4a-sub-body"><nav class="tdt-toc' + (items.length > 6 ? ' tdt-toc-2col' : '') + '">' + items.map(function (t, i) {
        return '<a href="' + esc(t.href) + '"' + (t.desc ? ' title="' + esc(t.desc) + '"' : '') + '><span class="tdt-toc-num">' + (i < 9 ? '0' : '') + (i + 1) + '</span>' +
          '<span class="tdt-toc-label">' + esc(t.title) + '</span></a>';
      }).join('') + '</nav></div></section>';
  }

  // Breadcrumb: Home / Topic / Page. Lesson pages are skipped so part pages stay short.
  function breadcrumb() {
    var chain = ancestors(pageId).reverse().filter(function (id) { return kindOf(id) !== 'lesson' || id === pageId; });
    var up = parentOf(pageId) || 'home';
    if (kindOf(up) === 'lesson' && parentOf(up)) up = parentOf(up);
    return '<nav class="p4a-crumbs" aria-label="Breadcrumb"><a href="' + esc(href(up)) + '" class="p4a-crumb-back" aria-label="Back to ' + esc(title(up)) + '">&larr;</a>' +
      '<a href="' + esc(href('home')) + '">Home</a>' +
      chain.map(function (id) { return '<span>/</span><a href="' + esc(href(id)) + '">' + esc(title(id)) + '</a>'; }).join('') +
      '<span>/</span><span class="p4a-crumb-here">' + esc(kindOf(pageId) === 'lesson' ? 'Guide' : title(pageId)) + '</span></nav>';
  }

  function masthead() {
    var pg = P.site.pages[pageId] || { title: pageId };
    var page = P.page;
    var parent = parentOf(pageId);
    var back = breadcrumb();
    if (parent && kindOf(parent) === 'lesson') back += '<div class="p4a-1w p4a-back">PART ' + ((P.site.pages[parent].parts || []).indexOf(pageId) + 1) +
      ' OF ' + (P.site.pages[parent].parts || []).length + '</div>';
    var heading = esc(pg.heading || pg.title);
    var dl = page.download ? '<div class="pcl-download"><button type="button" class="p4a-glass-btn p4a-btn-action pcl-download-trigger">&#8595; Download &#9662;</button>' +
      '<div class="pcl-download-menu"><button type="button" class="pcl-download-item" data-dl="print">Print / Save as PDF</button>' +
      '<button type="button" class="pcl-download-item" data-dl="txt">Download .txt</button>' +
      '<button type="button" class="pcl-download-item" data-dl="doc">Download .doc</button></div></div>' : '';
    if (page.layout === 'hero') {
      var first = (pg.parts || [])[0];
      return '<section class="bph-hero p4a-masthead">' + back +
        '<h1 class="p4a-1x p4a-hero-title">' + heading + '</h1>' +
        (page.lede ? '<div class="p4a-21 p4a-rich p4a-hero-lede">' + rich(page.lede) + '</div>' : '') +
        (first ? '<div class="bph-cta-row"><a href="' + esc(href(first)) + '" class="p4a-glass-btn p4a-btn-nav">Start the Guide</a></div>' : '') + dl + '</section>';
    }
    return '<section class="p4a-1v p4a-masthead"><div>' + back +
      '<h1 class="p4a-1x">' + heading + '</h1>' +
      (page.subtitle ? '<p class="p4a-subtitle">' + esc(page.subtitle) + '</p>' : '') + '</div>' +
      '<div class="p4a-1y">' + (page.meta ? rich(page.meta) : '') + dl + '</div></section>';
  }

  function bottomNav() {
    var parent = parentOf(pageId);
    var pg = P.site.pages[pageId] || {};
    var left = '', right = '';
    if (parent) {
      var parts = P.site.pages[parent].parts || [];
      var i = parts.indexOf(pageId);
      left = i > 0 ? '<a href="' + esc(href(parts[i - 1])) + '" class="p4a-glass-btn p4a-nav-btn-prev">&larr; Part ' + i + ': ' + esc(title(parts[i - 1])) + '</a>'
        : '<a href="' + esc(href(parent)) + '" class="p4a-glass-btn p4a-btn-home">&larr; ' + esc(title(parent)) + '</a>';
      if (i < parts.length - 1) right = '<a href="' + esc(href(parts[i + 1])) + '" class="p4a-glass-btn p4a-btn-nav">Part ' + (i + 2) + ': ' + esc(title(parts[i + 1])) + ' &rarr;</a>';
    } else {
      left = '<a href="' + esc(href('home')) + '" class="p4a-glass-btn p4a-btn-home">&larr; Back to Home</a>';
      if ((pg.parts || []).length) right = '<a href="' + esc(href(pg.parts[0])) + '" class="p4a-glass-btn p4a-btn-nav">Start with Part 1: ' + esc(title(pg.parts[0])) + ' &rarr;</a>';
      else if (pg.lesson && P.site.pages[pg.lesson]) right = '<a href="' + esc(href(pg.lesson)) + '" class="p4a-glass-btn p4a-btn-nav">Start the guide &rarr;</a>';
      else {
        // Overview pages without a guide point on to the next page in their section.
        var sec = sectionOf(pageId), its = sec ? sec.items || [] : [], k = its.indexOf(pageId);
        if (k !== -1 && k < its.length - 1 && P.site.pages[its[k + 1]]) right = '<a href="' + esc(href(its[k + 1])) + '" class="p4a-glass-btn p4a-btn-nav">Next: ' + esc(title(its[k + 1])) + ' &rarr;</a>';
      }
    }
    return '<div class="p4a-2c p4a-2c-nav p4a-bottom-nav">' + left + right + '</div>';
  }

  function renderPage() {
    var page = P.page;
    var subs = page.subsections || [];
    var pg = P.site.pages[pageId] || {};
    var empty = !subs.length && !(page.intro || []).length && !(pg.parts || []).length;
    var out = masthead();
    out += '<div class="p4a-intro" data-where="intro">' + renderBlocks(page.intro, 'intro', -1) + '</div>';
    // The contents normally sit above the sections; page.tocAfter places them after one (e.g. the overview).
    var toc = tocBlock(), placed = false;
    if (!page.tocAfter || !subs.some(function (s) { return s.id === page.tocAfter; })) { out += toc; placed = true; }
    out += subs.map(function (s, si) {
      var inner = renderBlocks(s.blocks, 'sub', si);
      if (!inner && (s.blocks || []).length && !P.editing) return '';
      var sec = '<section id="' + esc(s.id) + '" class="p4a-1z p4a-sub" data-sub="' + si + '">' +
        (s.title && !s.hideTitle ? '<h2 class="p4a-20 p4a-sub-title' + (s.blocks && s.blocks.length ? ' p4a-20-tight' : '') + '">' + esc(s.title) + '</h2>' : '') +
        '<div class="p4a-sub-body">' + inner + '</div></section>';
      return sec + (!placed && s.id === page.tocAfter ? toc : '');
    }).join('');
    if (empty) out += '<div class="p4a-inprogress"><span>In progress&hellip;</span><p>This page is still being written. Check back soon.</p></div>';
    out += '<div class="p4a-outro" data-where="outro">' + renderBlocks(page.outro, 'outro', -2) + '</div>';
    out += bottomNav();
    return out;
  }

  /* ---------- behaviours ---------- */

  function activate(root) {
    root.querySelectorAll('.copy-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var t = btn.getAttribute('data-copy');
        var target = btn.getAttribute('data-copy-target');
        if (target && document.getElementById(target)) t = document.getElementById(target).value;
        if (navigator.clipboard) navigator.clipboard.writeText(t).catch(function () {});
        var o = btn.textContent; btn.textContent = 'Copied!';
        setTimeout(function () { btn.textContent = o; }, 1500);
      });
    });

    root.querySelectorAll('.p4a-copybar').forEach(function (bar) {
      var text = bar.querySelector('.p4a-copy-src').value;
      bar.querySelector('[data-act="copy"]').addEventListener('click', function () {
        var btn = this;
        if (navigator.clipboard) navigator.clipboard.writeText(text).catch(function () {});
        btn.innerHTML = ICON.done; btn.classList.add('is-done'); btn.title = 'Copied';
        setTimeout(function () { btn.innerHTML = ICON.copy; btn.classList.remove('is-done'); btn.title = 'Copy'; }, 1500);
      });
      bar.querySelector('[data-act="download"]').addEventListener('click', function () {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
        a.download = slug(bar.getAttribute('data-name')) + '.' + (bar.getAttribute('data-ext') || 'txt');
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
      });
    });

    root.querySelectorAll('.tdt-box > textarea').forEach(function (ta) {
      function fit() { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }
      fit(); window.addEventListener('resize', fit);
    });

    root.querySelectorAll('.p4a-checklist').forEach(function (cl) {
      var key = cl.getAttribute('data-cl');
      var items = cl.querySelectorAll('.p4a-cl-item');
      var prog = cl.querySelector('[data-cl-progress]');
      function update() {
        var n = cl.querySelectorAll('.p4a-2i.checked').length;
        prog.textContent = n + ' / ' + items.length + ' done';
      }
      items.forEach(function (it) {
        var k = key + it.getAttribute('data-k');
        var box = it.querySelector('.p4a-2i'), txt = it.querySelector('.p4a-2j');
        function set(on) { box.classList.toggle('checked', on); box.textContent = on ? '✓' : ''; txt.classList.toggle('checked', on); }
        set(store(k) === '1');
        it.querySelector('.p4a-2h').addEventListener('click', function (e) {
          if (e.target.closest('a')) return;
          var on = !box.classList.contains('checked'); set(on); store(k, on ? '1' : null); update();
        });
        var more = it.querySelector('.p4a-cl-more');
        if (more) more.addEventListener('click', function () {
          var d = it.querySelector('.p4a-cl-details');
          var open = d.hasAttribute('hidden');
          if (open) d.removeAttribute('hidden'); else d.setAttribute('hidden', '');
          more.setAttribute('aria-expanded', open ? 'true' : 'false');
          more.textContent = open ? '−' : '+';
          it.classList.toggle('open', open);
        });
      });
      update();
    });

    root.querySelectorAll('.p4a-3m').forEach(function (wrap) {
      var table = wrap.querySelector('table');
      if (!table || !table.rows.length) return;
      var lift = document.createElement('div');
      lift.className = 'p4a-3m-lift';
      wrap.insertBefore(lift, table);
      var current = -1;
      function place(col) {
        var th = table.rows[0].cells[col];
        lift.style.left = (table.offsetLeft + th.offsetLeft) + 'px';
        lift.style.width = th.offsetWidth + 'px';
        lift.style.top = (table.offsetTop - 10) + 'px';
        lift.style.height = (table.offsetHeight + 20) + 'px';
      }
      function hide() { current = -1; lift.classList.remove('on', 'slide'); }
      function show(target) {
        var cell = target.closest && target.closest('td, th');
        if (!cell || cell.cellIndex === 0) { hide(); return; }
        if (cell.cellIndex === current) return;
        lift.classList.toggle('slide', current !== -1);
        current = cell.cellIndex; place(current); lift.classList.add('on');
      }
      table.addEventListener('mouseover', function (e) { show(e.target); });
      table.addEventListener('focusin', function (e) { show(e.target); });
      table.addEventListener('focusout', hide);
      table.addEventListener('mouseleave', hide);
      table.addEventListener('click', function (e) {
        var cell = e.target.closest('td, th');
        if (!cell || cell.cellIndex === 0 || e.target.closest('a')) return;
        var u = table.rows[0].cells[cell.cellIndex].getAttribute('data-href');
        if (u) window.open(u, '_blank', 'noopener');
      });
      window.addEventListener('resize', function () { if (current !== -1) place(current); });
    });

    // Tabs inside migrated HTML: .bpe-tabs > [data-tab] switch #tab-<name> panels.
    root.querySelectorAll('.bpe-tabs').forEach(function (bar) {
      var btns = bar.querySelectorAll('[data-tab]');
      var scope = bar.closest('section') || root;
      function show(name) {
        btns.forEach(function (b) {
          var on = b.getAttribute('data-tab') === name;
          b.classList.toggle('bpe-tab-active', on); b.classList.toggle('p4a-btn-nav', on);
          b.classList.toggle('bpe-tab', !on); b.classList.toggle('p4a-btn-action', !on);
          var panel = scope.querySelector('#tab-' + b.getAttribute('data-tab'));
          if (panel) panel.style.display = on ? '' : 'none';
        });
      }
      btns.forEach(function (b) { b.addEventListener('click', function () { show(b.getAttribute('data-tab')); }); });
      var first = bar.querySelector('.bpe-tab-active') || btns[0];
      if (first) show(first.getAttribute('data-tab'));
    });

    root.querySelectorAll('[data-glossary]').forEach(buildGlossary);

    root.querySelectorAll('[data-widget]').forEach(function (el) {
      var w = P.widgets[el.getAttribute('data-widget')];
      if (w && w.init) w.init(el);
    });

    var dl = root.querySelector('.pcl-download');
    if (dl) {
      dl.querySelector('.pcl-download-trigger').addEventListener('click', function (e) { e.stopPropagation(); dl.classList.toggle('open'); });
      document.addEventListener('click', function (e) { if (!dl.contains(e.target)) dl.classList.remove('open'); });
      dl.querySelectorAll('[data-dl]').forEach(function (b) {
        b.addEventListener('click', function () { dl.classList.remove('open'); download(b.getAttribute('data-dl')); });
      });
    }
  }

  function plain(html) { var d = document.createElement('div'); d.innerHTML = html || ''; return d.textContent.trim(); }

  function download(kind) {
    if (kind === 'print') { window.print(); return; }
    var name = title(pageId);
    var groups = [];
    (P.page.subsections || []).forEach(function (s) {
      (s.blocks || []).forEach(function (b) {
        if (b.type === 'checklist') groups.push({ label: b.title || s.title, items: (b.items || []).map(function (i) { return plain(i.text); }) });
      });
    });
    var tagline = P.site.footer || '';
    var blob, file;
    if (kind === 'txt') {
      var lines = [name.toUpperCase(), tagline, ''];
      groups.forEach(function (g) {
        lines.push(g.label.toUpperCase(), '-'.repeat(g.label.length));
        g.items.forEach(function (t) { lines.push('[ ] ' + t); });
        lines.push('');
      });
      blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }); file = slug(name) + '.txt';
    } else {
      var html = '<h1 style="font-family:Georgia,serif;">' + esc(name) + '</h1><p style="font-family:Arial,sans-serif;font-size:11pt;color:#555;">' + esc(tagline) + '</p>';
      groups.forEach(function (g) {
        html += '<h2 style="font-family:Georgia,serif;font-size:14pt;margin-top:24pt;">' + esc(g.label) + '</h2><ul style="font-family:Arial,sans-serif;font-size:11pt;line-height:1.6;">' +
          g.items.map(function (t) { return '<li>&#9633; ' + esc(t) + '</li>'; }).join('') + '</ul>';
      });
      blob = new Blob(['<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>' + esc(name) + '</title></head><body>' + html + '</body></html>'],
        { type: 'application/msword;charset=utf-8' });
      file = slug(name) + '.doc';
    }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = file;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function wireChrome() {
    wireTheme();

    // Phone layout: the sidebar is a slide-out menu.
    var menuBtn = document.getElementById('p4a-menu-btn');
    function setMenu(open) {
      document.body.classList.toggle('p4a-nav-open', open);
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    setMenu(false);
    menuBtn.addEventListener('click', function () { setMenu(!document.body.classList.contains('p4a-nav-open')); });
    document.getElementById('p4a-nav-scrim').addEventListener('click', function () { setMenu(false); });
    document.getElementById('p4a-sidebar').addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setMenu(false); });

    document.getElementById('p4a-search').addEventListener('submit', function (e) {
      e.preventDefault();
      var q = document.getElementById('search-input').value.trim().toLowerCase();
      var cat = document.getElementById('search-category').value;
      var msg = document.getElementById('search-message');
      var secs = P.site.sections.filter(function (s) { return cat === 'All' || s.id === cat; });
      if (!q) {
        if (cat !== 'All') location.href = url('#' + cat);
        return;
      }
      var hits = [];
      secs.forEach(function (s) {
        (s.items || []).forEach(function (id) {
          [id].concat((P.site.pages[id] || {}).parts || []).forEach(function (pid) {
            var p = P.site.pages[pid];
            if (p && hits.indexOf(pid) === -1 && (p.title + ' ' + (p.summary || '') + ' ' + (p.keywords || '')).toLowerCase().indexOf(q) !== -1) hits.push(pid);
          });
        });
      });
      msg.style.display = 'block';
      if (!hits.length) { msg.textContent = 'No matches for "' + q + '"'; return; }
      if (hits.length === 1) { location.href = href(hits[0]); return; }
      msg.innerHTML = 'Results for "' + esc(q) + '": ' + hits.map(function (id) { return '<a href="' + esc(href(id)) + '">' + esc(title(id)) + '</a>'; }).join(' &middot; ');
    });
  }

  /* ---------- render ---------- */

  P.render = function () {
    var y = window.scrollY;
    var night = document.documentElement.getAttribute('data-night');
    var app = document.getElementById('p4a-app');
    if (!app) { app = document.createElement('div'); app.id = 'p4a-app'; body.insertBefore(app, body.firstChild); }
    app.innerHTML = chrome();
    var main = document.getElementById('p4a-main');
    if (pageId === 'home') {
      main.innerHTML = renderHome();
      document.title = 'privacy4all';
    } else {
      main.innerHTML = renderPage();
      document.title = title(pageId) + ' — privacy4all';
    }
    if (night) document.documentElement.setAttribute('data-night', night);
    wireChrome();
    activate(main);
    P.afterRender.forEach(function (fn) { try { fn(main); } catch (e) { console.error(e); } });
    // Docs style: a content page's own header (breadcrumb, title, actions)
    // takes the site header's place. Moved after the admin decorations, so
    // its edit toolbar comes along.
    var slot = document.getElementById('p4a-hdr-page');
    var mh = main.querySelector('.p4a-masthead');
    if (slot && mh) slot.appendChild(mh);
    if (P._rendered) window.scrollTo(0, y);
    else if (location.hash) {
      var t = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (t) setTimeout(function () { t.scrollIntoView(); }, 0);
    }
    P._rendered = true;
  };

  P.loadPage = function (id) {
    if (id === 'home') return Promise.resolve({});
    return load('pages/' + id).catch(function () { return {}; });
  };

  function checkAdmin() {
    return fetch(P.sessionUrl, { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : { admin: false }; })
      .then(function (d) { return !!(d && d.admin); })
      .catch(function () { return false; });
  }

  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.body.appendChild(s);
    });
  }

  function boot() {
    if (!pageId) { body.innerHTML = '<p style="padding:40px">Page not found. <a href="' + ROOT + 'index.html">Home</a></p>'; return; }
    Promise.all([load('site'), P.loadPage(pageId), checkAdmin()]).then(function (r) {
      P.site = r[0];
      P.page = r[1] || {};
      P.isAdmin = r[2];
      if (pageId !== 'home' && !P.site.pages[pageId] && !P.isAdmin) {
        body.innerHTML = '<p style="padding:40px;font-family:sans-serif">Page not found. <a href="' + ROOT + 'index.html">Back home</a></p>';
        return;
      }
      if (P.isAdmin) {
        var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = ROOT + 'style/p4a-admin.css?v=' + VERSION;
        document.head.appendChild(css);
        return loadScript(ROOT + 'js/p4a-admin.js?v=' + VERSION).then(function () { P.render(); });
      }
      P.render();
    }).catch(function (e) {
      console.error(e);
      body.insertAdjacentHTML('afterbegin', '<p style="padding:40px;font-family:sans-serif">Could not load site content.</p>');
    });
  }

  boot();
})();
