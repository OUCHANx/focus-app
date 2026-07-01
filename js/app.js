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

  /* Reposition dock / boat / island / sun for the visible slice of the scene.
     preserveAspectRatio="slice" crops the sides on portrait phones, so every
     actor is placed inside the actually-visible band of viewBox coordinates. */
  function layoutScene() {
    var w = window.innerWidth, h = window.innerHeight;
    if (!w || !h) return;
    var scale = Math.max(w / 1200, h / 675);
    var visW = w / scale;
    var L = 600 - visW / 2;
    var R = 600 + visW / 2;
    var margin = Math.max(8, visW * 0.02);
    var narrow = visW < 700;

    var dockS = narrow ? 0.55 : 1;
    var dockX = L + margin;
    $('#dock').setAttribute('transform',
      'translate(' + (dockX - 24 * dockS).toFixed(1) + ' ' + (503 * (1 - dockS)).toFixed(1) + ') scale(' + dockS + ')');
    var dockEnd = dockX + (160 - 24) * dockS;

    var boatScale = Math.max(0.62, Math.min(1, visW / 1100));
    var islandW = Math.max(110, Math.min(240, visW * (narrow ? 0.42 : 0.5)));
    var islandH = islandW * 2 / 3;
    var islandX = R - margin * 0.5 - islandW;
    var si = $('#scene-island');
    si.setAttribute('x', islandX.toFixed(1));
    si.setAttribute('y', (508 - islandH * 0.8).toFixed(1));
    si.setAttribute('width', islandW.toFixed(1));
    si.setAttribute('height', islandH.toFixed(1));

    var x0 = dockEnd + 28 * boatScale + 18;
    var end = islandX + islandW * 0.42;
    var span = Math.max(110, end - x0);
    var scene = $('#scene');
    scene.style.setProperty('--boat-x0', x0.toFixed(1) + 'px');
    scene.style.setProperty('--boat-span', span.toFixed(1) + 'px');
    scene.style.setProperty('--boat-scale', boatScale.toFixed(3));
    scene.style.setProperty('--sun-shift', ((L + visW * (narrow ? 0.84 : 0.78)) - 920).toFixed(1) + 'px');
    scene.style.setProperty('--sun-y', narrow ? '62px' : '0px'); // keep clear of the countdown
  }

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

  var lastProgressWriteAt = 0;

  function setProgress(p, instant) {
    p = Math.max(0, Math.min(1, p));
    // The boat transitions over 1s anyway — 1Hz writes are visually identical
    // and avoid re-targeting the transition 4x a second.
    var now = Date.now();
    if (!instant && p > 0 && p < 1 && now - lastProgressWriteAt < 900) return;
    lastProgressWriteAt = now;
    if (instant) document.documentElement.classList.add('no-anim');
    $('#scene').style.setProperty('--progress', String(p));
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

  function sameLocalDay(a, b) {
    var da = new Date(a), db = new Date(b);
    return da.getFullYear() === db.getFullYear() &&
      da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
  }

  function minutesOn(dayMs) {
    var sum = 0;
    logbook.forEach(function (e) {
      if (e.at && sameLocalDay(e.at, dayMs)) sum += (e.elapsedMin || 0);
    });
    return sum;
  }

  function renderHarbor() {
    var todayMin = minutesOn(Date.now());
    var todayLine = $('#today-line');
    todayLine.textContent = todayMin > 0 ? t('harbor.today', { time: fmtMinutes(todayMin) }) : '';
    todayLine.hidden = todayMin <= 0;
    $('#firstrun-hint').hidden = logbook.length > 0;
    var progressLine = $('#progress-line');
    if (stats.voyages > 0) {
      progressLine.textContent = t('harbor.progressLine', {
        found: Object.keys(visitsByIsland()).length,
        total: Islands.LIST.length,
        nmi: stats.nmi
      });
      progressLine.hidden = false;
    } else {
      progressLine.hidden = true;
    }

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
    var note = '';
    if (dest.sandbar) {
      note = t('harbor.sandbarNote');
    } else {
      // Quiet information scent when the next region is almost in reach.
      for (var ti = 0; ti < Islands.TIERS.length; ti++) {
        var nt = Islands.TIERS[ti];
        if (nt.min > selectedMin && nt.min - selectedMin <= 5) {
          note = t('harbor.nextTier', { region: t(nt.region), min: nt.min });
          break;
        }
      }
    }
    $('#dest-note').textContent = note;
    $('#dest-note').hidden = !note;
  }

  function selectMinutes(min) {
    selectedMin = clampMin(min);
    renderHarbor();
  }

  /* ---- voyage ---- */

  function setupVoyageView(dest) {
    currentDest = dest;
    updateAnchorUI();
    $('#voyage-dest').textContent = maskedDestName(dest);
    var intention = voyage && voyage.intention;
    $('#intention-line').textContent = intention || '';
    $('#intention-line').hidden = !intention;
    setSceneIsland(dest);
    renderTick(true);
  }

  function remainingMs() {
    if (!voyage) return 0;
    // While anchored (paused), the remaining time is frozen at the moment the
    // anchor dropped; endTime shifts forward when the anchor is weighed.
    var ref = voyage.anchoredAt || Date.now();
    return Math.max(0, voyage.endTime - ref);
  }

  /* Minutes of actual sailing (excludes time spent at anchor). */
  function elapsedActiveMin(v) {
    var anchored = (v.anchorMs || 0) + (v.anchoredAt ? Date.now() - v.anchoredAt : 0);
    return Math.max(0, Math.floor((Date.now() - v.startedAt - anchored) / 60000));
  }

  function updateAnchorUI() {
    var anchored = !!(voyage && voyage.anchoredAt);
    document.body.classList.toggle('anchored', anchored);
    $('#btn-anchor').textContent = t(anchored ? 'voyage.weigh' : 'voyage.anchor');
  }

  function toggleAnchor() {
    if (!voyage || finished) return;
    if (voyage.anchoredAt) {
      var pausedFor = Date.now() - voyage.anchoredAt;
      voyage.endTime += pausedFor;
      voyage.anchorMs = (voyage.anchorMs || 0) + pausedFor;
      voyage.anchoredAt = null;
    } else {
      voyage.anchoredAt = Date.now();
    }
    lsSet(LS.current, voyage);
    updateAnchorUI();
    renderTick(true);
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
    var big = readout === 'time' ? fmtCountdown(rem) : t('harbor.nmi', { n: remNmi });
    var sub = readout === 'time' ? t('voyage.toGo', { n: remNmi }) : fmtCountdown(rem);
    if (big !== lastBig) { $('#countdown').textContent = big; lastBig = big; }
    if (sub !== lastSub) { $('#countdown-sub').textContent = sub; lastSub = sub; }
    setProgress(1 - rem / total, instant);
    if (currentDest) {
      var icon = voyage.anchoredAt ? '⚓' : '⛵';
      var title = t('harbor.nmi', { n: remNmi }) + ' ' + icon + ' ' + maskedDestName(currentDest);
      if (title !== lastTitle) { document.title = title; lastTitle = title; }
    }
  }
  var lastBig = '', lastSub = '', lastTitle = '';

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
    $('#intention').value = '';
    if (settings.ambience && !settings.soundHinted) {
      settings.soundHinted = true;
      saveSettings();
      toast(t('settings.soundHint'));
    }

    if (settings.wakeLock) requestWakeLock();

    setupVoyageView(dest);
    setView('voyage');
    $('#countdown').focus({ preventScroll: true });
    var cap = $('#castoff-caption');
    cap.classList.remove('show');
    void cap.offsetWidth;
    cap.classList.add('show');
    document.body.classList.add('departing'); // sails rise
    setTimeout(function () { document.body.classList.remove('departing'); }, 1400);
    startTicking();
  }

  function alreadyLogged(v) {
    return logbook.some(function (e) { return e.startedAt === v.startedAt; });
  }

  function finishVoyage(opts) {
    if (!voyage || finished) return;
    finished = true;
    stopTicking();
    closeConfirm(false); // the question may still be open when the ship arrives
    var v = voyage;
    var dest = destOfVoyage(v);
    var rankUp = null;

    if (!alreadyLogged(v)) {
      var rankBefore = rankFor(stats.nmi);
      logbook.push({
        type: 'arrival', islandId: v.islandId, startedAt: v.startedAt, at: v.endTime,
        durationMin: v.durationMin, elapsedMin: v.durationMin, cargo: v.cargo, intention: v.intention
      });
      lsSet(LS.logbook, logbook);
      stats.totalMin += v.durationMin;
      stats.voyages += 1;
      stats.nmi += v.durationMin;
      lsSet(LS.stats, stats);
      var rankAfter = rankFor(stats.nmi);
      if (rankAfter !== rankBefore) rankUp = rankAfter;
      // Ask the browser not to evict the logbook under storage pressure.
      try {
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
      } catch (e) { /* ignore */ }
    }
    lsRemove(LS.current);

    if (settings.bell) {
      if (v.tier >= 5) Audio.harborBell();
      else Audio.arrivalChime();
    }
    Audio.calm();
    releaseWakeLock();

    if (document.hidden) notifyArrival(dest, v);

    arrivalInfo = { dest: dest, v: v, rankUp: rankUp };
    setProgress(1, false);
    voyage = null;
    document.body.classList.remove('anchored');

    var showCard = function () {
      setView('arrival');
      renderArrival(); // after the view is visible so the live region announces
      document.title = '🏝️ ' + t('arrival.landHo');
      setFavicon(true);
      $('#arrival-title').focus({ preventScroll: true });
      // The right moment to offer the bell: just after the first payoff.
      maybeShowNotifyBanner();
      if (stats.voyages > 0 && stats.voyages % 10 === 0) {
        setTimeout(function () { toast(t('logbook.backupNudge')); }, 2500);
      }
    };
    // Give the ship its arrival beat: let it visibly glide the last stretch to
    // the island before the card rises (mirrors the turn-back drift). Skipped
    // when the voyage already ended while the page was closed or hidden.
    if ((opts && opts.instant) || document.hidden) showCard();
    else setTimeout(showCard, 1900);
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
    var rankUp = arrivalInfo.rankUp;
    $('#arrival-rankup').textContent = rankUp ? t('arrival.rankUp', { rank: t(rankUp) }) : '';
    $('#arrival-rankup').hidden = !rankUp;
    // Return visits stay alive: a small curio found ashore, varying per visit.
    var curio = '';
    if (!dest.sandbar && !dest.isNew) {
      var visitCount = visitsByIsland()[dest.island.id] || 1;
      var seed = dest.island.id.length * 7 + visitCount;
      curio = t('curio.' + ((seed % 8) + 1));
    }
    $('#arrival-curio').textContent = curio;
    $('#arrival-curio').hidden = !curio;
    $('#arrival-meta').textContent =
      fmtMinutes(v.durationMin) + ' · ' + t('harbor.nmi', { n: v.durationMin }) + ' · ' + fmtDate(v.endTime);
  }

  function notifyArrival(dest, v) {
    if (!settings.notify) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    var title = t('notify.title', { island: destName(dest) });
    var opts = {
      body: t('notify.body', { min: v.durationMin }),
      icon: 'assets/icon-192.png',
      tag: 'voyage-complete'
    };
    var legacy = function () {
      try {
        var n = new Notification(title, opts);
        n.onclick = function () { window.focus(); n.close(); };
      } catch (e) { /* Android Chrome requires the SW path; OS may block */ }
    };
    // Android Chrome throws on the page-context constructor — prefer the SW.
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.ready
        .then(function (reg) {
          if (reg && reg.showNotification) reg.showNotification(title, opts);
          else legacy();
        })
        .catch(legacy);
    } else {
      legacy();
    }
  }

  /* ---- turn back ---- */

  function openConfirm() {
    if (!voyage) return;
    var elapsedMin = Math.min(voyage.durationMin, elapsedActiveMin(voyage));
    var island = maskedDestName(destOfVoyage(voyage));
    // Sub-minute false starts get honest copy (and won't be logged at all).
    $('#confirm-body').textContent = elapsedMin < 1
      ? t('voyage.confirmBodyShort', { island: island })
      : t('voyage.confirmBody', { island: island, n: elapsedMin });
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
    var elapsedMin = Math.min(v.durationMin, elapsedActiveMin(v));

    // A sub-minute false start shouldn't permanently stain the logbook.
    if (elapsedMin >= 1 && !alreadyLogged(v)) {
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

  /* Calm 7-day bar chart: minutes per local day, today highlighted. */
  function renderWeekChart() {
    var days = [];
    var maxMin = 0;
    for (var i = 6; i >= 0; i--) {
      var dayMs = Date.now() - i * 86400000;
      var min = minutesOn(dayMs);
      maxMin = Math.max(maxMin, min);
      days.push({ ms: dayMs, min: min, today: i === 0 });
    }
    var lang = window.i18n.getLang();
    var wd;
    try { wd = new Intl.DateTimeFormat(lang, { weekday: 'narrow' }); }
    catch (e) { wd = null; }

    var W = 322, H = 96, barW = 30, gap = 16, base = H - 22, maxH = 56;
    var parts = [];
    days.forEach(function (d, idx) {
      var x = 8 + idx * (barW + gap);
      var h = maxMin > 0 ? Math.max(d.min > 0 ? 4 : 2, (d.min / maxMin) * maxH) : 2;
      var fill = d.today ? 'var(--accent)' : 'var(--sea-3)';
      parts.push('<rect x="' + x + '" y="' + (base - h) + '" width="' + barW +
        '" height="' + h + '" rx="3" fill="' + fill + '"' + (d.min === 0 ? ' opacity="0.35"' : '') + '/>');
      if (d.min > 0) {
        parts.push('<text x="' + (x + barW / 2) + '" y="' + (base - h - 5) +
          '" text-anchor="middle" class="wk-val">' + fmtNum(d.min) + '</text>');
      }
      var label = wd ? wd.format(new Date(d.ms)) : new Date(d.ms).getDay();
      parts.push('<text x="' + (x + barW / 2) + '" y="' + (base + 15) +
        '" text-anchor="middle" class="wk-day' + (d.today ? ' wk-today' : '') + '">' + label + '</text>');
    });
    var total = days.reduce(function (s, d) { return s + d.min; }, 0);
    $('#week-chart').innerHTML =
      '<svg viewBox="0 0 ' + W + ' ' + H + '" class="week-svg" role="img" aria-label="' +
      t('logbook.week') + ': ' + fmtMinutes(total) + '">' + parts.join('') + '</svg>';
  }

  function rankFor(nmi) {
    if (nmi >= 10000) return 'rank.admiral';
    if (nmi >= 7000) return 'rank.commodore';
    if (nmi >= 4000) return 'rank.captain';
    if (nmi >= 1500) return 'rank.navigator';
    if (nmi >= 500) return 'rank.bosun';
    return 'rank.deckhand';
  }

  var RANK_STEPS = [
    [500, 'rank.bosun'], [1500, 'rank.navigator'], [4000, 'rank.captain'],
    [7000, 'rank.commodore'], [10000, 'rank.admiral']
  ];

  function renderLogbook() {
    $('#rank-name').textContent = t(rankFor(stats.nmi));
    var nextRank = null;
    for (var ri = 0; ri < RANK_STEPS.length; ri++) {
      if (stats.nmi < RANK_STEPS[ri][0]) { nextRank = RANK_STEPS[ri]; break; }
    }
    $('#rank-progress').textContent = nextRank
      ? t('rank.progress', { n: nextRank[0] - stats.nmi, rank: t(nextRank[1]) })
      : '';
    renderWeekChart();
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
      var pool = Islands.ofTier(tier.tier);
      var found = pool.filter(function (i) { return !!visits[i.id]; }).length;
      head.textContent = t(tier.region) + ' · ' + fmtNum(found) + ' / ' + fmtNum(pool.length);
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
      empty.textContent = t('logbook.empty') + ' ' + t('logbook.emptyHint');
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
        if (logbook.length &&
            !window.confirm(t('logbook.importConfirm', { n: logbook.length }))) {
          return;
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
    if (wasOpen) {
      var back = document.body.getAttribute('data-view') === 'voyage'
        ? $('#btn-voyage-settings') : $('#btn-settings');
      back.focus({ preventScroll: true });
    }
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
      updateAnchorUI();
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
      // An anchored voyage is frozen — judge completion by its frozen remainder.
      var remaining = cur.anchoredAt ? cur.endTime - cur.anchoredAt : cur.endTime - Date.now();
      if (remaining <= 0) {
        finishVoyage({ instant: true });
      } else {
        setView('voyage');
        renderTick(true);
        startTicking();
        if (settings.wakeLock) requestWakeLock();
        // Audio can only start after a user gesture; arm a one-time unlock.
        // touchend included: iOS qualifies the gesture at finger-lift.
        var unlocked = false;
        var unlockOnce = function () {
          if (unlocked || !voyage || finished) return;
          unlocked = true;
          Audio.unlock();
          Audio.setAmbience(settings.ambience);
          Audio.setVolume(settings.volume);
          Audio.sail();
        };
        document.addEventListener('pointerdown', unlockOnce, { once: true });
        document.addEventListener('touchend', unlockOnce, { once: true });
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
    } else if (cur && voyage && cur.startedAt === voyage.startedAt) {
      // Same voyage updated elsewhere (anchor dropped/weighed) — adopt it.
      voyage = cur;
      updateAnchorUI();
      renderTick(true);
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
    $('#btn-voyage-settings').addEventListener('click', openSettings);
    $('#btn-settings-close').addEventListener('click', closeSettings);
    $('#settings-backdrop').addEventListener('click', closeSettings);

    $('#countdown').addEventListener('click', function () {
      if (document.body.classList.contains('openwater')) {
        document.body.classList.remove('openwater');
        return;
      }
      readout = readout === 'time' ? 'nmi' : 'time';
      renderTick(true);
    });
    $('#btn-anchor').addEventListener('click', toggleAnchor);
    $('#btn-turnback').addEventListener('click', openConfirm);
    $('#btn-keep').addEventListener('click', closeConfirm);
    $('#btn-confirm-turnback').addEventListener('click', confirmTurnBack);
    $('#btn-openwater').addEventListener('click', function (e) {
      e.stopPropagation();
      document.body.classList.add('openwater');
      var hint = $('#openwater-hint');
      var coarse = window.matchMedia('(pointer: coarse)').matches;
      hint.textContent = t(coarse ? 'voyage.openWaterHintTouch' : 'voyage.openWaterHint');
      hint.classList.add('show');
      setTimeout(function () { hint.classList.remove('show'); }, 4000);
    });
    // Touch devices have no Esc — any tap on the open water brings you back.
    document.addEventListener('click', function () {
      if (document.body.classList.contains('openwater')) {
        document.body.classList.remove('openwater');
      }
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
      if (!document.hidden) {
        if (settings.wakeLock && voyage && !finished) requestWakeLock();
        // iOS may leave the context 'interrupted' after calls/route changes.
        if (voyage && !finished) Audio.resumeIfNeeded();
      }
    });
    window.addEventListener('focus', wake);
    window.addEventListener('pageshow', wake);
    window.addEventListener('storage', onStorageEvent);

    var relayout = null;
    var queueLayout = function () {
      clearTimeout(relayout);
      relayout = setTimeout(layoutScene, 120);
    };
    window.addEventListener('resize', queueLayout);
    window.addEventListener('orientationchange', queueLayout);

    // Build the audio buffers on the first touch so cast-off never stutters.
    document.addEventListener('pointerdown', function () { Audio.prewarm(); },
      { once: true, passive: true });
  }

  /* ---- boot ---- */

  function boot() {
    buildWaves();
    layoutScene();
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
    // Gentle welcome after a quiet week — never a count of days missed.
    if (logbook.length && document.body.getAttribute('data-view') === 'harbor') {
      var lastAt = 0;
      logbook.forEach(function (e) { if (e.at > lastAt) lastAt = e.at; });
      if (Date.now() - lastAt > 7 * 86400000) {
        setTimeout(function () { toast(t('welcome.back')); }, 1200);
      }
    }
    // https only: a cache-first worker on localhost makes development confusing.
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(function () { /* offline still works via HTTP cache */ });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
