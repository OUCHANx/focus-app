/* Voyage Timer — application logic.
   Timer truth = wall clock (endTime in localStorage); ticks only render.
   Survives reloads, background-tab throttling and OS sleep. */
(function () {
  'use strict';

  var t = window.i18n.t;
  var Islands = window.Islands;
  var Audio = window.VoyageAudio;
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

  var LS = {
    current: 'voyagetimer.v1.current',
    logbook: 'voyagetimer.v1.logbook',
    stats: 'voyagetimer.v1.stats',
    settings: 'voyagetimer.v1.settings'
  };

  function lsGet(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* full/private */ }
  }
  function lsRemove(key) {
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  /* ---- state ---- */

  var settings = Object.assign({
    v: 1, theme: 'auto', ambience: true, volume: 0.15, bell: true, notify: false,
    wakeLock: false, stillWater: false, lastDurationMin: 25, notifyAsked: false
  }, lsGet(LS.settings, {}));
  var stats = Object.assign({ totalMin: 0, voyages: 0, nmi: 0 }, lsGet(LS.stats, {}));
  var logbook = lsGet(LS.logbook, []);
  if (!Array.isArray(logbook)) logbook = [];

  var voyage = null;          // active voyage object (mirrors LS.current)
  var finished = true;        // idempotence guard; true when no live voyage
  var arrivalInfo = null;     // data for the arrival card
  var currentDest = null;     // destination of the active voyage (cached for ticks)
  var selectedMin = clampMin(settings.lastDurationMin || 25);
  var selectedCargo = 'study';
  var readout = 'time';       // 'time' | 'nmi' primary countdown readout
  var tickInterval = null;
  var worker = null;
  var wakeLockSentinel = null;
  var toastTimer = null;
  var darkMedia = window.matchMedia('(prefers-color-scheme: dark)');

  function saveSettings() { lsSet(LS.settings, settings); }
  function clampMin(n) { return Math.max(5, Math.min(180, Math.round(n) || 25)); }

  /* ---- destinations ---- */

  function visitsByIsland() {
    var map = {};
    logbook.forEach(function (e) {
      if (e.type === 'arrival' && e.islandId) map[e.islandId] = (map[e.islandId] || 0) + 1;
    });
    return map;
  }

  function destinationFor(min) {
    var tier = Islands.tierFor(min);
    if (tier.tier === 0) return { sandbar: true, tier: tier, isNew: false };
    var pool = Islands.ofTier(tier.tier);
    var visits = visitsByIsland();
    for (var i = 0; i < pool.length; i++) {
      if (!visits[pool[i].id]) return { island: pool[i], tier: tier, isNew: true };
    }
    var best = pool[0];
    for (var j = 1; j < pool.length; j++) {
      if ((visits[pool[j].id] || 0) < (visits[best.id] || 0)) best = pool[j];
    }
    return { island: best, tier: tier, isNew: false };
  }

  function destOfVoyage(v) {
    var island = v.islandId ? Islands.byId[v.islandId] : null;
    // Unknown id (hand-edited record, island removed in a future version):
    // degrade to a sandbar drift instead of crashing the resume path.
    if (!island) return { sandbar: true, tier: Islands.tierFor(v.durationMin), isNew: false };
    var visited = logbook.some(function (e) { return e.type === 'arrival' && e.islandId === v.islandId; });
    return { island: island, tier: Islands.tierFor(v.durationMin), isNew: !visited };
  }

  function destName(dest) {
    return dest.sandbar ? t('harbor.sandbarName') : Islands.displayName(dest.island);
  }

  /* Mid-voyage display name: undiscovered islands stay a mystery until arrival,
     so show the region they lie in instead of spoiling the reveal. */
  function maskedDestName(dest) {
    return (dest.isNew && !dest.sandbar) ? t(dest.tier.region) : destName(dest);
  }

  /* ---- locale formatting ---- */

  function fmtNum(n) {
    try { return new Intl.NumberFormat(window.i18n.getLang()).format(n); } catch (e) { return String(n); }
  }
  function fmtDate(ms) {
    try { return new Date(ms).toLocaleDateString(window.i18n.getLang(), { dateStyle: 'medium' }); }
    catch (e) { return new Date(ms).toLocaleDateString(); }
  }
  function fmtMinutes(min) {
    if (min >= 60) return t('time.hm', { h: Math.floor(min / 60), m: min % 60 });
    return t('harbor.minutes', { n: min });
  }

  /* ---- scene ---- */

  function buildWaves() {
    // Full wavelength must divide 1200 so the translateX(-1200px) loop is seamless.
    var make = function (baseY, amp, period) {
      var half = period / 2;
      var d = 'M0 ' + baseY + ' Q' + (half / 2) + ' ' + (baseY - amp) + ' ' + half + ' ' + baseY;
      for (var x = half; x < 2400; x += half) d += ' T' + (x + half) + ' ' + baseY;
      return d + ' L2400 675 L0 675 Z';
    };
    $('#wave-back').setAttribute('d', make(450, 6, 150));
    $('#wave-mid').setAttribute('d', make(490, 8, 120));
    $('#wave-front').setAttribute('d', make(565, 10, 100));
  }

  function setProgress(p, instant) {
    if (instant) document.documentElement.classList.add('no-anim');
    document.documentElement.style.setProperty('--progress', String(Math.max(0, Math.min(1, p))));
    if (instant) {
      void document.documentElement.offsetWidth; // flush so the jump isn't animated
      document.documentElement.classList.remove('no-anim');
    }
  }

  function setSceneIsland(dest) {
    $('#scene-island-inner').innerHTML =
      dest ? Islands.artInner(dest.sandbar ? null : dest.island) : '';
  }

  /* ---- views ---- */

  var prevView = null;

  function setView(name) {
    document.body.setAttribute('data-view', name);
    document.body.classList.remove('openwater');
    if (name !== 'arrival') {
      setTitleIdle();
      setFavicon(false);
    }
    if (name === 'harbor') {
      setProgress(0, true);
      setSceneIsland(null);
      renderHarbor();
      // Returning from another view: put focus somewhere sensible.
      if (prevView && prevView !== 'harbor') $('#btn-castoff').focus({ preventScroll: true });
    }
    if (name === 'logbook') {
      renderLogbook();
      var h = $('#view-logbook h1');
      if (h) h.focus({ preventScroll: true });
    }
    prevView = name;
  }

  function setTitleIdle() { document.title = 'Voyage'; }
  function setFavicon(arrival) {
    var link = $('#favicon');
    if (link) link.setAttribute('href', arrival ? 'assets/favicon-arrival.svg' : 'assets/favicon.svg');
  }

  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 5000);
  }

  /* ---- harbor ---- */

  function renderHarbor() {
    $$('#duration-pills button').forEach(function (b) {
      b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-min')) === selectedMin));
    });
    var input = $('#custom-min');
    if (Number(input.value) !== selectedMin) input.value = selectedMin;

    $$('#cargo-seg button').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-cargo') === selectedCargo));
    });

    $$('#duration-pills button').forEach(function (b) {
      b.setAttribute('aria-label', t('harbor.minutes', { n: Number(b.getAttribute('data-min')) }));
    });

    var dest = destinationFor(selectedMin);
    $('#dest-art').innerHTML = dest.sandbar
      ? Islands.renderArt(null, {})
      : Islands.renderArt(dest.island, { fog: dest.isNew });
    $('#dest-name').textContent = dest.isNew && !dest.sandbar ? '???' : destName(dest);
    $('#dest-region').textContent = t(dest.tier.region);
    $('#dest-meta').textContent = fmtMinutes(selectedMin) + ' · ' + t('harbor.nmi', { n: selectedMin });
    $('#dest-note').textContent = dest.sandbar ? t('harbor.sandbarNote') : '';
    $('#dest-note').hidden = !dest.sandbar;
  }

  function selectMinutes(min) {
    selectedMin = clampMin(min);
    renderHarbor();
  }

  /* ---- voyage ---- */

  function setupVoyageView(dest) {
    currentDest = dest;
    $('#voyage-dest').textContent = maskedDestName(dest);
    var intention = voyage && voyage.intention;
    $('#intention-line').textContent = intention || '';
    $('#intention-line').hidden = !intention;
    setSceneIsland(dest);
    renderTick(true);
  }

  function remainingMs() {
    return voyage ? Math.max(0, voyage.endTime - Date.now()) : 0;
  }

  function fmtCountdown(ms) {
    var totalSec = Math.ceil(ms / 1000);
    var h = Math.floor(totalSec / 3600);
    var m = Math.floor((totalSec % 3600) / 60);
    var s = totalSec % 60;
    var mm = String(m).padStart(2, '0');
    var ss = String(s).padStart(2, '0');
    return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }

  function renderTick(instant) {
    if (!voyage) return;
    var total = voyage.durationMin * 60000;
    var rem = remainingMs();
    if (rem > total) {
      // System clock moved backwards: rebase so the voyage keeps its length.
      voyage.endTime = Date.now() + total;
      lsSet(LS.current, voyage);
      rem = total;
    }
    var remNmi = Math.ceil(rem / 60000);
    if (readout === 'time') {
      $('#countdown').textContent = fmtCountdown(rem);
      $('#countdown-sub').textContent = t('voyage.toGo', { n: remNmi });
    } else {
      $('#countdown').textContent = t('harbor.nmi', { n: remNmi });
      $('#countdown-sub').textContent = fmtCountdown(rem);
    }
    setProgress(1 - rem / total, instant);
    if (currentDest) {
      document.title = t('harbor.nmi', { n: remNmi }) + ' ⛵ ' + maskedDestName(currentDest);
    }
  }

  function tick() {
    if (!voyage || finished) return;
    renderTick(false);
    if (remainingMs() <= 0) finishVoyage();
  }

  function startTicking() {
    stopTicking();
    tickInterval = setInterval(tick, 250);
    if (window.Worker && window.URL && window.Blob) {
      try {
        var workerUrl = URL.createObjectURL(
          new Blob(['setInterval(function(){postMessage(0)},1000)'], { type: 'text/javascript' })
        );
        worker = new Worker(workerUrl);
        URL.revokeObjectURL(workerUrl); // worker keeps running; avoids leaking one URL per voyage
        worker.onmessage = tick;
      } catch (e) { worker = null; }
    }
    tick();
  }

  function stopTicking() {
    if (tickInterval) { clearInterval(tickInterval); tickInterval = null; }
    if (worker) { worker.terminate(); worker = null; }
  }

  function castOff() {
    if (voyage) return;
    var dest = destinationFor(selectedMin);
    var now = Date.now();
    voyage = {
      v: 1,
      startedAt: now,
      endTime: now + selectedMin * 60000,
      durationMin: selectedMin,
      islandId: dest.sandbar ? null : dest.island.id,
      tier: dest.tier.tier,
      cargo: selectedCargo,
      intention: ($('#intention').value || '').trim().slice(0, 80)
    };
    lsSet(LS.current, voyage);
    finished = false;
    settings.lastDurationMin = selectedMin;
    saveSettings();

    Audio.unlock();
    Audio.setAmbience(settings.ambience);
    Audio.setVolume(settings.volume);
    if (settings.bell) Audio.departureTick();
    Audio.sail();

    maybeShowNotifyBanner();
    if (settings.wakeLock) requestWakeLock();

    setupVoyageView(dest);
    setView('voyage');
    $('#countdown').focus({ preventScroll: true });
    var cap = $('#castoff-caption');
    cap.classList.remove('show');
    void cap.offsetWidth;
    cap.classList.add('show');
    startTicking();
  }

  function alreadyLogged(v) {
    return logbook.some(function (e) { return e.startedAt === v.startedAt; });
  }

  function finishVoyage() {
    if (!voyage || finished) return;
    finished = true;
    stopTicking();
    closeConfirm(false); // the question may still be open when the ship arrives
    var v = voyage;
    var dest = destOfVoyage(v);

    if (!alreadyLogged(v)) {
      logbook.push({
        type: 'arrival', islandId: v.islandId, startedAt: v.startedAt, at: v.endTime,
        durationMin: v.durationMin, elapsedMin: v.durationMin, cargo: v.cargo, intention: v.intention
      });
      lsSet(LS.logbook, logbook);
      stats.totalMin += v.durationMin;
      stats.voyages += 1;
      stats.nmi += v.durationMin;
      lsSet(LS.stats, stats);
    }
    lsRemove(LS.current);

    if (settings.bell) {
      if (v.tier >= 5) Audio.harborBell();
      else Audio.arrivalChime();
    }
    Audio.calm();
    releaseWakeLock();

    if (document.hidden) notifyArrival(dest, v);

    arrivalInfo = { dest: dest, v: v };
    setProgress(1, false);
    setView('arrival');
    renderArrival(); // after the view is visible so the live region announces
    document.title = '🏝️ ' + t('arrival.landHo');
    setFavicon(true);
    $('#arrival-title').focus({ preventScroll: true });
    voyage = null;
  }

  function renderArrival() {
    if (!arrivalInfo) return;
    var dest = arrivalInfo.dest, v = arrivalInfo.v;
    $('#arrival-title').textContent = dest.sandbar ? t('arrival.driftTitle') : t('arrival.landHo');
    $('#arrival-art').innerHTML = Islands.renderArt(dest.sandbar ? null : dest.island, {});
    $('#arrival-name').textContent = destName(dest);
    var flavor = dest.sandbar
      ? t('arrival.driftBody')
      : t('island.' + dest.island.id + '.flavor');
    $('#arrival-flavor').textContent = flavor;
    $('#arrival-revisit').textContent = (!dest.sandbar && !dest.isNew) ? t('arrival.returnVisit') : '';
    $('#arrival-revisit').hidden = dest.sandbar || dest.isNew;
    $('#arrival-meta').textContent =
      fmtMinutes(v.durationMin) + ' · ' + t('harbor.nmi', { n: v.durationMin }) + ' · ' + fmtDate(v.endTime);
  }

  function notifyArrival(dest, v) {
    if (!settings.notify) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      var n = new Notification(t('notify.title', { island: destName(dest) }), {
        body: t('notify.body', { min: v.durationMin }),
        icon: 'assets/favicon-arrival.svg',
        tag: 'voyage-complete'
      });
      n.onclick = function () { window.focus(); n.close(); };
    } catch (e) { /* blocked at OS level */ }
  }

  /* ---- turn back ---- */

  function openConfirm() {
    if (!voyage) return;
    var elapsedMin = Math.min(voyage.durationMin,
      Math.max(1, Math.floor((Date.now() - voyage.startedAt) / 60000)));
    $('#confirm-body').textContent = t('voyage.confirmBody', {
      island: maskedDestName(destOfVoyage(voyage)),
      min: elapsedMin
    });
    $('#confirm-modal').classList.add('open');
    $('#btn-keep').focus();
  }

  function closeConfirm(restoreFocus) {
    var modal = $('#confirm-modal');
    if (!modal.classList.contains('open')) return;
    modal.classList.remove('open');
    if (restoreFocus !== false && document.body.getAttribute('data-view') === 'voyage') {
      $('#btn-turnback').focus({ preventScroll: true });
    }
  }

  function confirmTurnBack() {
    closeConfirm(false);
    if (!voyage || finished) return;
    finished = true;
    stopTicking();
    var v = voyage;
    var elapsedMin = Math.min(v.durationMin,
      Math.max(0, Math.floor((Date.now() - v.startedAt) / 60000)));

    if (!alreadyLogged(v)) {
      logbook.push({
        type: 'turnback', islandId: v.islandId, startedAt: v.startedAt, at: Date.now(),
        durationMin: v.durationMin, elapsedMin: elapsedMin, cargo: v.cargo, intention: v.intention
      });
      lsSet(LS.logbook, logbook);
      stats.totalMin += elapsedMin;
      stats.nmi += elapsedMin;
      lsSet(LS.stats, stats);
    }
    lsRemove(LS.current);

    Audio.calm();
    releaseWakeLock();
    voyage = null;

    document.documentElement.classList.add('drifting');
    setProgress(0, false);
    setTimeout(function () {
      document.documentElement.classList.remove('drifting');
      setView('harbor');
      toast(t('harbor.returned'));
    }, 1500);
  }

  /* ---- notifications opt-in ---- */

  function maybeShowNotifyBanner() {
    if (!('Notification' in window)) return;
    if (settings.notifyAsked || Notification.permission !== 'default') return;
    settings.notifyAsked = true;
    saveSettings();
    var banner = $('#notify-banner');
    // Re-inject the text so the role=status live region actually announces it.
    banner.querySelector('p').textContent = t('notifyBanner.text');
    banner.classList.add('show');
    setTimeout(function () { banner.classList.remove('show'); }, 12000);
  }

  function requestNotifyPermission(onDone) {
    Notification.requestPermission().then(function (perm) {
      settings.notify = perm === 'granted';
      saveSettings();
      syncSettingsUI();
      if (onDone) onDone(perm);
    });
  }

  /* ---- wake lock ---- */

  function requestWakeLock() {
    if (!('wakeLock' in navigator)) return;
    navigator.wakeLock.request('screen').then(function (sentinel) {
      wakeLockSentinel = sentinel;
      sentinel.addEventListener('release', function () {
        wakeLockSentinel = null;
        // The OS may release it while we're still visible mid-voyage; re-acquire.
        if (settings.wakeLock && voyage && !finished && !document.hidden) {
          setTimeout(requestWakeLock, 1000);
        }
      });
    }).catch(function () { /* low battery etc. */ });
  }
  function releaseWakeLock() {
    if (wakeLockSentinel) { wakeLockSentinel.release().catch(function () {}); wakeLockSentinel = null; }
  }

  /* ---- theme & motion ---- */

  function applyTheme() {
    var mode = settings.theme === 'auto' ? (darkMedia.matches ? 'night' : 'day') : settings.theme;
    document.documentElement.setAttribute('data-theme', mode);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', mode === 'night' ? '#131C26' : '#FBF6EC');
  }

  function applyStillWater() {
    document.documentElement.toggleAttribute('data-still', settings.stillWater);
  }

  /* ---- logbook ---- */

  function rankFor(nmi) {
    if (nmi >= 10000) return 'rank.admiral';
    if (nmi >= 4000) return 'rank.captain';
    if (nmi >= 1500) return 'rank.navigator';
    if (nmi >= 500) return 'rank.bosun';
    return 'rank.deckhand';
  }

  function renderLogbook() {
    $('#rank-name').textContent = t(rankFor(stats.nmi));
    $('#stat-total').textContent = fmtMinutes(stats.totalMin);
    $('#stat-voyages').textContent = fmtNum(stats.voyages);
    var visits = visitsByIsland();
    $('#stat-islands').textContent = fmtNum(Object.keys(visits).length) + ' / ' + fmtNum(Islands.LIST.length);
    $('#stat-miles').textContent = fmtNum(stats.nmi);

    var firstByIsland = {};
    logbook.forEach(function (e) {
      if (e.type === 'arrival' && e.islandId && !firstByIsland[e.islandId]) firstByIsland[e.islandId] = e.at;
    });

    var collection = $('#collection');
    collection.innerHTML = '';
    Islands.TIERS.forEach(function (tier) {
      if (tier.tier === 0) return;
      var section = document.createElement('section');
      section.className = 'region';
      var head = document.createElement('h3');
      head.textContent = t(tier.region);
      var hint = document.createElement('p');
      hint.className = 'region-hint';
      hint.textContent = t('logbook.tierHint', { min: tier.min });
      section.appendChild(head);
      section.appendChild(hint);
      var grid = document.createElement('div');
      grid.className = 'isle-grid';
      Islands.ofTier(tier.tier).forEach(function (island) {
        var discovered = !!visits[island.id];
        var card = document.createElement(discovered ? 'button' : 'div');
        card.className = 'isle' + (discovered ? ' discovered' : '');
        if (discovered) {
          card.type = 'button';
          card.setAttribute('aria-expanded', 'false');
        }
        card.innerHTML =
          Islands.renderArt(island, { fog: !discovered }) +
          '<span class="isle-name">' + (discovered ? Islands.displayName(island) : '???') + '</span>';
        if (discovered) {
          var detail = document.createElement('div');
          detail.className = 'isle-detail';
          detail.id = 'isle-detail-' + island.id;
          detail.hidden = true;
          detail.innerHTML =
            '<p class="isle-flavor"></p><p class="isle-meta"></p>';
          detail.querySelector('.isle-flavor').textContent = t('island.' + island.id + '.flavor');
          detail.querySelector('.isle-meta').textContent =
            t('logbook.firstDiscovered', { date: fmtDate(firstByIsland[island.id]) }) + ' · ' +
            t('logbook.visits', { n: visits[island.id] });
          card.setAttribute('aria-controls', detail.id);
          card.addEventListener('click', function () {
            var open = detail.hidden;
            detail.hidden = !open;
            card.setAttribute('aria-expanded', String(open));
          });
          var wrap = document.createElement('div');
          wrap.className = 'isle-wrap';
          wrap.appendChild(card);
          wrap.appendChild(detail);
          grid.appendChild(wrap);
        } else {
          grid.appendChild(card);
        }
      });
      section.appendChild(grid);
      collection.appendChild(section);
    });

    var list = $('#voyage-log');
    list.innerHTML = '';
    if (!logbook.length) {
      var empty = document.createElement('p');
      empty.className = 'log-empty';
      empty.textContent = t('logbook.empty');
      list.appendChild(empty);
      return;
    }
    logbook.slice().reverse().slice(0, 100).forEach(function (e) {
      var row = document.createElement('div');
      row.className = 'log-row' + (e.type === 'turnback' ? ' turnback' : '');
      var what;
      if (e.type === 'turnback') {
        what = t('logbook.turnedBack', { x: e.elapsedMin, y: e.durationMin });
      } else if (!e.islandId) {
        what = t('logbook.sandbarEntry');
      } else {
        what = Islands.displayName(Islands.byId[e.islandId] || { id: e.islandId });
      }
      var meta = fmtDate(e.at) + ' · ' + fmtMinutes(e.type === 'turnback' ? e.elapsedMin : e.durationMin) +
        ' · ' + t('cargo.' + (e.cargo || 'study'));
      row.innerHTML = '<span class="log-what"></span><span class="log-meta"></span>' +
        (e.intention ? '<span class="log-intention"></span>' : '');
      row.querySelector('.log-what').textContent = what;
      row.querySelector('.log-meta').textContent = meta;
      if (e.intention) {
        row.querySelector('.log-intention').textContent = t('logbook.quote', { s: e.intention });
      }
      list.appendChild(row);
    });
  }

  /* ---- export / import ---- */

  function exportLogbook() {
    var blob = new Blob([JSON.stringify({
      v: 1, app: 'voyage-timer', exportedAt: Date.now(),
      stats: stats, logbook: logbook, settings: settings
    }, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'voyage-logbook.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }

  function importLogbook(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(reader.result);
        if (!data || data.v !== 1 || !Array.isArray(data.logbook) || typeof data.stats !== 'object') {
          throw new Error('bad shape');
        }
        logbook = data.logbook;
        stats = Object.assign({ totalMin: 0, voyages: 0, nmi: 0 }, data.stats);
        lsSet(LS.logbook, logbook);
        lsSet(LS.stats, stats);
        renderLogbook();
        toast(t('logbook.importOk'));
      } catch (e) {
        toast(t('logbook.importErr'));
      }
    };
    reader.readAsText(file);
  }

  /* ---- settings UI ---- */

  function syncSettingsUI() {
    $$('#set-theme button').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-theme-opt') === settings.theme));
    });
    $('#set-ambience').checked = settings.ambience;
    $('#set-volume').value = Math.round(settings.volume / 0.4 * 100);
    $('#voyage-volume').value = Math.round(settings.volume / 0.4 * 100);
    $('#set-bell').checked = settings.bell;
    $('#set-still').checked = settings.stillWater;
    var notifyRow = $('#row-notify');
    if (!('Notification' in window) || Notification.permission === 'denied') {
      notifyRow.hidden = true;
    } else {
      notifyRow.hidden = false;
      $('#set-notify').checked = settings.notify && Notification.permission === 'granted';
    }
    var wakeRow = $('#row-wakelock');
    if (!('wakeLock' in navigator)) wakeRow.hidden = true;
    else $('#set-wakelock').checked = settings.wakeLock;
    var sel = $('#set-lang');
    if (sel) sel.value = window.i18n.getLang();
    var topSel = $('#lang-select');
    if (topSel) topSel.value = window.i18n.getLang();
  }

  function openSettings() {
    syncSettingsUI();
    $('#settings-panel').classList.add('open');
    $('#settings-backdrop').classList.add('open');
    $('#btn-settings-close').focus({ preventScroll: true });
  }
  function closeSettings() {
    var wasOpen = $('#settings-panel').classList.contains('open');
    $('#settings-panel').classList.remove('open');
    $('#settings-backdrop').classList.remove('open');
    if (wasOpen) $('#btn-settings').focus({ preventScroll: true });
  }

  function setVolumeFromSlider(value) {
    settings.volume = (Number(value) / 100) * 0.4;
    saveSettings();
    Audio.setVolume(settings.volume);
    $('#set-volume').value = value;
    $('#voyage-volume').value = value;
  }

  /* ---- language selectors ---- */

  function buildLangSelects() {
    ['#lang-select', '#set-lang'].forEach(function (sel) {
      var el = $(sel);
      if (!el) return;
      el.innerHTML = '';
      window.i18n.available().forEach(function (code) {
        var opt = document.createElement('option');
        opt.value = code;
        opt.textContent = window.i18n.labels[code] || code;
        el.appendChild(opt);
      });
      el.value = window.i18n.getLang();
    });
  }

  function refreshDynamic() {
    var view = document.body.getAttribute('data-view');
    if (view === 'harbor') renderHarbor();
    if (view === 'logbook') renderLogbook();
    if (view === 'arrival') renderArrival();
    if (view === 'voyage' && voyage) {
      currentDest = destOfVoyage(voyage);
      $('#voyage-dest').textContent = maskedDestName(currentDest);
      renderTick(true);
    }
  }

  /* ---- resume on load / multi-tab ---- */

  function resume() {
    try {
      var cur = lsGet(LS.current, null);
      var valid = cur &&
        typeof cur.endTime === 'number' && isFinite(cur.endTime) &&
        typeof cur.startedAt === 'number' && isFinite(cur.startedAt) &&
        typeof cur.durationMin === 'number' && isFinite(cur.durationMin) && cur.durationMin > 0;
      if (!valid) {
        if (cur) lsRemove(LS.current); // corrupt record — never let it brick the boot
        setView('harbor');
        return;
      }
      voyage = cur;
      finished = false;
      var dest = destOfVoyage(cur);
      setupVoyageView(dest);
      if (cur.endTime <= Date.now()) {
        finishVoyage();
      } else {
        setView('voyage');
        renderTick(true);
        startTicking();
        if (settings.wakeLock) requestWakeLock();
        // Audio can only start after a user gesture; arm a one-time unlock.
        var unlockOnce = function () {
          if (voyage && !finished) {
            Audio.unlock();
            Audio.setAmbience(settings.ambience);
            Audio.setVolume(settings.volume);
            Audio.sail();
          }
        };
        document.addEventListener('pointerdown', unlockOnce, { once: true });
      }
    } catch (e) {
      // Whatever went wrong, recover to a usable harbor.
      lsRemove(LS.current);
      voyage = null;
      finished = true;
      stopTicking();
      setView('harbor');
    }
  }

  function onStorageEvent(e) {
    if (e.key === LS.logbook || e.key === LS.stats) {
      // Another tab imported or logged — refresh our snapshot so a later
      // finish here doesn't clobber it.
      logbook = lsGet(LS.logbook, logbook);
      stats = Object.assign({ totalMin: 0, voyages: 0, nmi: 0 }, lsGet(LS.stats, {}));
      if (document.body.getAttribute('data-view') === 'logbook') renderLogbook();
      return;
    }
    if (e.key !== LS.current) return;
    // Re-read shared state so both tabs agree.
    logbook = lsGet(LS.logbook, logbook);
    stats = Object.assign({ totalMin: 0, voyages: 0, nmi: 0 }, lsGet(LS.stats, {}));
    var cur = lsGet(LS.current, null);
    if (cur && !voyage) {
      // Another tab cast off — mirror the voyage here.
      voyage = cur;
      finished = false;
      setupVoyageView(destOfVoyage(cur));
      setView('voyage');
      startTicking();
      if (settings.wakeLock) requestWakeLock();
    } else if (!cur && voyage && !finished) {
      if (remainingMs() <= 0) {
        // Another tab completed it — celebrate here too (dedupe guard skips re-logging).
        finishVoyage();
      } else {
        // Another tab turned back.
        finished = true;
        stopTicking();
        voyage = null;
        setView('harbor');
      }
    }
  }

  /* ---- wiring ---- */

  function bind() {
    $$('#duration-pills button').forEach(function (b) {
      b.addEventListener('click', function () { selectMinutes(Number(b.getAttribute('data-min'))); });
    });
    $('#custom-min').addEventListener('change', function () {
      selectMinutes(Number(this.value));
    });
    $$('#cargo-seg button').forEach(function (b) {
      b.addEventListener('click', function () {
        selectedCargo = b.getAttribute('data-cargo');
        renderHarbor();
      });
    });
    $('#btn-castoff').addEventListener('click', castOff);

    $('#btn-logbook').addEventListener('click', function () { setView('logbook'); });
    $('#btn-logbook-back').addEventListener('click', function () { setView('harbor'); });
    $('#btn-settings').addEventListener('click', openSettings);
    $('#btn-settings-close').addEventListener('click', closeSettings);
    $('#settings-backdrop').addEventListener('click', closeSettings);

    $('#countdown').addEventListener('click', function () {
      readout = readout === 'time' ? 'nmi' : 'time';
      renderTick(true);
    });
    $('#btn-turnback').addEventListener('click', openConfirm);
    $('#btn-keep').addEventListener('click', closeConfirm);
    $('#btn-confirm-turnback').addEventListener('click', confirmTurnBack);
    $('#btn-openwater').addEventListener('click', function () {
      document.body.classList.add('openwater');
      var hint = $('#openwater-hint');
      hint.classList.add('show');
      setTimeout(function () { hint.classList.remove('show'); }, 4000);
    });

    $('#btn-again').addEventListener('click', function () { setView('harbor'); });
    $('#btn-view-logbook').addEventListener('click', function () { setView('logbook'); });

    $('#btn-export').addEventListener('click', exportLogbook);
    $('#set-export').addEventListener('click', exportLogbook);
    var importInput = $('#file-import');
    $('#btn-import').addEventListener('click', function () { importInput.click(); });
    $('#set-import').addEventListener('click', function () { importInput.click(); });
    importInput.addEventListener('change', function () {
      if (this.files && this.files[0]) importLogbook(this.files[0]);
      this.value = '';
    });

    $$('#set-theme button').forEach(function (b) {
      b.addEventListener('click', function () {
        settings.theme = b.getAttribute('data-theme-opt');
        saveSettings();
        applyTheme();
        syncSettingsUI();
      });
    });
    $('#set-ambience').addEventListener('change', function () {
      settings.ambience = this.checked;
      saveSettings();
      Audio.setAmbience(settings.ambience);
    });
    $('#set-volume').addEventListener('input', function () { setVolumeFromSlider(this.value); });
    $('#voyage-volume').addEventListener('input', function () { setVolumeFromSlider(this.value); });
    $('#set-bell').addEventListener('change', function () {
      settings.bell = this.checked;
      saveSettings();
    });
    $('#set-notify').addEventListener('change', function () {
      if (this.checked && Notification.permission === 'default') {
        requestNotifyPermission();
      } else {
        settings.notify = this.checked && Notification.permission === 'granted';
        saveSettings();
        syncSettingsUI();
      }
    });
    $('#set-wakelock').addEventListener('change', function () {
      settings.wakeLock = this.checked;
      saveSettings();
      if (settings.wakeLock && voyage && !finished) requestWakeLock();
      else releaseWakeLock();
    });
    $('#set-still').addEventListener('change', function () {
      settings.stillWater = this.checked;
      saveSettings();
      applyStillWater();
    });
    $('#btn-still').addEventListener('click', function () {
      settings.stillWater = !settings.stillWater;
      saveSettings();
      applyStillWater();
    });

    $('#notify-allow').addEventListener('click', function () {
      $('#notify-banner').classList.remove('show');
      requestNotifyPermission();
    });
    $('#notify-later').addEventListener('click', function () {
      $('#notify-banner').classList.remove('show');
    });

    ['#lang-select', '#set-lang'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.addEventListener('change', function () { window.i18n.setLang(this.value); });
    });
    document.addEventListener('voyage:langchange', function () {
      buildLangSelects();
      refreshDynamic();
      syncSettingsUI();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (document.body.classList.contains('openwater')) {
          document.body.classList.remove('openwater');
        } else if ($('#confirm-modal').classList.contains('open')) {
          closeConfirm();
        } else if ($('#settings-panel').classList.contains('open')) {
          closeSettings();
        } else if ($('#notify-banner').classList.contains('show')) {
          $('#notify-banner').classList.remove('show');
        }
      }
    });

    // Minimal focus trap while the turn-back dialog is open.
    $('#confirm-modal').addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var first = $('#btn-keep');
      var last = $('#btn-confirm-turnback');
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });

    var wake = function () { if (voyage && !finished) tick(); };
    document.addEventListener('visibilitychange', function () {
      wake();
      if (!document.hidden && settings.wakeLock && voyage && !finished) requestWakeLock();
    });
    window.addEventListener('focus', wake);
    window.addEventListener('pageshow', wake);
    window.addEventListener('storage', onStorageEvent);
  }

  /* ---- boot ---- */

  function boot() {
    buildWaves();
    applyTheme();
    applyStillWater();
    darkMedia.addEventListener
      ? darkMedia.addEventListener('change', applyTheme)
      : darkMedia.addListener(applyTheme);
    window.i18n.apply();
    buildLangSelects();
    bind();
    syncSettingsUI();
    setTitleIdle();
    resume();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
