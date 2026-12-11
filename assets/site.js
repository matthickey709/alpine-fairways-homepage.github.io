/* Alpine Fairways: scroll motion. Progressive: with JavaScript off, or with reduced
   motion on, every page shows its finished state. Only transforms and opacity move. */
(function () {
  var root = document.documentElement;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var header = document.querySelector('.site-header');
  var hero = document.querySelector('[data-hero]');
  var vh = window.innerHeight;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---- Reveal on scroll ---- */
  var auto = document.querySelectorAll('main .venture, main .note-list li, main .photo');
  for (var a = 0; a < auto.length; a++) auto[a].setAttribute('data-reveal', '');
  var reveals = document.querySelectorAll('[data-reveal]');

  if (!reduce && 'IntersectionObserver' in window) {
    // Anything already on screen at load shows straight away, so nothing flashes.
    for (var r = 0; r < reveals.length; r++) {
      var box = reveals[r].getBoundingClientRect();
      if (box.top < vh * 0.92 && box.bottom > 0) reveals[r].classList.add('is-in', 'no-anim');
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.01 });
    for (var k = 0; k < reveals.length; k++) if (!reveals[k].classList.contains('is-in')) io.observe(reveals[k]);
    root.classList.add('js');
    requestAnimationFrame(function () {
      var done = document.querySelectorAll('.no-anim');
      for (var d = 0; d < done.length; d++) done[d].classList.remove('no-anim');
    });
  } else {
    root.classList.add('js');
    for (var q = 0; q < reveals.length; q++) reveals[q].classList.add('is-in', 'no-anim');
  }

  /* ---- Word-by-word statement ---- */
  var words = document.querySelector('[data-words]');
  if (words && !reduce) {
    var list = words.textContent.trim().split(/\s+/);
    words.setAttribute('aria-label', words.textContent.trim());
    words.textContent = '';
    words.style.setProperty('--n', list.length);
    list.forEach(function (w, i) {
      var s = document.createElement('span');
      s.className = 'w';
      s.setAttribute('aria-hidden', 'true');
      s.style.setProperty('--i', i);
      s.textContent = w;
      words.appendChild(s);
      if (i < list.length - 1) words.appendChild(document.createTextNode(' '));
    });
  }

  /* ---- Scroll-linked scenes ---- */
  var scenes = [];
  document.querySelectorAll('[data-scene]').forEach(function (el) {
    scenes.push({ el: el, start: 0.92, end: 0.18, kind: el.className });
  });
  if (words && !reduce) scenes.push({ el: words, start: 0.88, end: 0.32, kind: 'words' });

  var visible = new Set();
  if ('IntersectionObserver' in window) {
    var sio = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        var s = scenes.filter(function (x) { return x.el === e.target; })[0];
        if (e.isIntersecting) visible.add(s); else visible.delete(s);
        e.target.classList.toggle('is-live', e.isIntersecting);
      });
      schedule();
    }, { rootMargin: '10% 0px 10% 0px' });
    scenes.forEach(function (s) { sio.observe(s.el); });
  } else {
    scenes.forEach(function (s) { visible.add(s); });
  }

  var WORDS = function (n) {
    if (n < 2) return 'Swill';
    if (n < 4) return 'Some Bad';
    if (n < 6) return 'Half Decent';
    if (n < 8) return 'Proper Drop';
    if (n < 9) return 'Wicked';
    return 'Absolute Creamer';
  };

  function paintScene(s, p) {
    if (s.last === p) return;
    s.last = p;
    var el = s.el;
    el.style.setProperty('--p', p.toFixed(4));

    if (el.classList.contains('scene--suspect')) {
      var rows = s.rows || (s.rows = el.querySelectorAll('.ds-log li'));
      var spent = 0;
      for (var i = 0; i < rows.length; i++) {
        var on = p >= parseFloat(rows[i].getAttribute('data-at'));
        rows[i].classList.toggle('on', on);
        if (on && !rows[i].hasAttribute('data-free')) spent++;
      }
      var tags = s.tags || (s.tags = el.querySelector('[data-tags]'));
      if (tags) tags.textContent = 20 - spent;
    } else if (el.classList.contains('scene--pint')) {
      var score = 8.6 * clamp(p / 0.75, 0, 1); // same curve as --score in site.css
      var num = s.num || (s.num = el.querySelector('[data-score]'));
      var word = s.word || (s.word = el.querySelector('[data-word]'));
      num.textContent = score.toFixed(1);
      var w = p < 0.04 ? '' : WORDS(score);
      if (word.textContent !== w) word.textContent = w;
    } else if (el.classList.contains('scene--trivia')) {
      var tb = s.tb || (s.tb = el.querySelector('.tb'));
      tb.classList.toggle('is-picked', p > 0.7);
      tb.classList.toggle('is-open', p > 0.82);
    }
  }

  /* ---- One frame loop for header, hero, scenes and reading progress ---- */
  var article = !document.querySelector('.home') && location.pathname.indexOf('/notes/') === 0 &&
    location.pathname.replace(/\/$/, '') !== '/notes' && document.querySelector('main .prose');
  var bar = null;
  if (article && header) {
    bar = document.createElement('div');
    bar.className = 'read-progress';
    bar.setAttribute('aria-hidden', 'true');
    header.appendChild(bar);
  }

  var darkZones = document.querySelectorAll('.closer, .site-footer');
  var ticking = false;
  function schedule() { if (!ticking) { ticking = true; requestAnimationFrame(frame); } }

  function frame() {
    ticking = false;
    var y = window.scrollY || window.pageYOffset;

    if (header) {
      header.classList.toggle('is-scrolled', y > 8);
      if (hero) header.classList.toggle('is-solid', y > hero.offsetHeight - header.offsetHeight);
      var mid = header.offsetHeight / 2, dark = false;
      for (var z = 0; z < darkZones.length; z++) {
        var zr = darkZones[z].getBoundingClientRect();
        if (zr.top <= mid && zr.bottom > mid) { dark = true; break; }
      }
      header.classList.toggle('is-dark', dark);
    }

    if (hero && !reduce) {
      var hp = clamp(y / hero.offsetHeight, 0, 1);
      if (hp !== hero._hp) { hero._hp = hp; hero.style.setProperty('--hp', hp.toFixed(4)); }
    }

    if (!reduce) {
      visible.forEach(function (s) {
        var top = s.el.getBoundingClientRect().top;
        var p = clamp((vh * s.start - top) / (vh * (s.start - s.end)), 0, 1);
        paintScene(s, Math.round(p * 1000) / 1000);
      });
    }

    if (bar) {
      var rect = article.getBoundingClientRect();
      var total = rect.height - vh * 0.6;
      bar.style.setProperty('--read', clamp(-rect.top / (total > 0 ? total : 1), 0, 1).toFixed(4));
    }
  }

  // Set every scene's starting state before the first paint.
  if (!reduce) scenes.forEach(function (s) {
    var top = s.el.getBoundingClientRect().top;
    paintScene(s, Math.round(clamp((vh * s.start - top) / (vh * (s.start - s.end)), 0, 1) * 1000) / 1000);
  });
  frame();

  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', function () { vh = window.innerHeight; schedule(); }, { passive: true });
})();
