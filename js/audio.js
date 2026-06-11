/* Voyage Timer — generated audio (no asset files).
   One lazily-created AudioContext, constructed inside a user-gesture handler.
   Ocean ambience = looped pre-rendered brown+pink noise buffers, lowpass-filtered,
   with two slow incommensurate LFOs breathing the swell gain.
   Chimes = additive sine partials with exponential decay, fresh nodes per strike. */
(function () {
  'use strict';

  var ctx = null;
  var nodes = null;        // ambience graph, built once
  var masterGain = null;   // user volume
  var ambienceOn = true;
  var volume = 0.15;
  var suspendTimer = null;

  function makeNoiseBuffer(kind, seconds) {
    var rate = ctx.sampleRate;
    var len = Math.floor(seconds * rate);
    var fade = Math.floor(rate * 0.05);
    var buf = ctx.createBuffer(2, len, rate);
    for (var ch = 0; ch < 2; ch++) {
      var data = buf.getChannelData(ch);
      // Generate len + fade samples in one continuous stream, then crossfade the
      // extra tail into the head: the loop point becomes seamless at full level
      // (no fade-to-silence dip at the seam).
      var stream = new Float32Array(len + fade);
      if (kind === 'brown') {
        var last = 0;
        for (var i = 0; i < stream.length; i++) {
          var white = Math.random() * 2 - 1;
          last = (last + 0.02 * white) / 1.02;
          stream[i] = last * 3.5;
        }
      } else { // pink — Paul Kellet's refined method
        var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (var j = 0; j < stream.length; j++) {
          var w = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + w * 0.0555179;
          b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.96900 * b2 + w * 0.1538520;
          b3 = 0.86650 * b3 + w * 0.3104856;
          b4 = 0.55000 * b4 + w * 0.5329522;
          b5 = -0.7616 * b5 - w * 0.0168980;
          stream[j] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
          b6 = w * 0.115926;
        }
      }
      data.set(stream.subarray(0, len));
      for (var k = 0; k < fade; k++) {
        var tcross = k / fade;
        data[k] = stream[len + k] * (1 - tcross) + data[k] * tcross;
      }
    }
    return buf;
  }

  function buildAmbience() {
    var now = ctx.currentTime;

    masterGain = ctx.createGain();
    masterGain.gain.value = 0; // silent until sail(); lets prewarm build the graph safely
    masterGain.connect(ctx.destination);

    var swellGain = ctx.createGain();
    swellGain.gain.value = 0.5;

    var brownSrc = ctx.createBufferSource();
    brownSrc.buffer = makeNoiseBuffer('brown', 10);
    brownSrc.loop = true;
    var brownLP = ctx.createBiquadFilter();
    brownLP.type = 'lowpass';
    brownLP.frequency.value = 600;
    brownLP.Q.value = 0.7;
    brownSrc.connect(brownLP).connect(swellGain).connect(masterGain);

    // Different length from the brown buffer so the two loop seams never align.
    var pinkSrc = ctx.createBufferSource();
    pinkSrc.buffer = makeNoiseBuffer('pink', 12.3);
    pinkSrc.loop = true;
    var pinkLP = ctx.createBiquadFilter();
    pinkLP.type = 'lowpass';
    pinkLP.frequency.value = 350;
    pinkLP.Q.value = 0.7;
    var pinkGain = ctx.createGain();
    pinkGain.gain.value = 0.08;
    pinkSrc.connect(pinkLP).connect(pinkGain).connect(masterGain);

    var lfo1 = ctx.createOscillator();
    lfo1.frequency.value = 0.07;
    var lfo1Gain = ctx.createGain();
    lfo1Gain.gain.value = 0.2;
    lfo1.connect(lfo1Gain).connect(swellGain.gain);

    var lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 0.11;
    var lfo2Gain = ctx.createGain();
    lfo2Gain.gain.value = 0.1;
    lfo2.connect(lfo2Gain).connect(swellGain.gain);

    var lfoFilter = ctx.createGain();
    lfoFilter.gain.value = 250;
    lfo1.connect(lfoFilter).connect(brownLP.frequency);

    brownSrc.start(now);
    pinkSrc.start(now);
    lfo1.start(now);
    lfo2.start(now);

    nodes = { swellGain: swellGain };
  }

  function createCtx() {
    if (ctx) return true;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      ctx = new AC();
      buildAmbience();
    } catch (e) { ctx = null; return false; }
    return true;
  }

  function ensureCtx() {
    if (!createCtx()) return false;
    if (ctx.state !== 'running') {
      var p = ctx.resume();
      if (p && p.catch) p.catch(function () { /* needs a gesture; sail()/strike() retry later */ });
    }
    if (suspendTimer) { clearTimeout(suspendTimer); suspendTimer = null; }
    return true;
  }

  function setMaster(v, tc) {
    if (!masterGain) return;
    masterGain.gain.setTargetAtTime(v, ctx.currentTime, tc || 0.05);
  }

  /* Additive chime. partials = [ratio, amp, durFraction, detuneHz?][]
     Never creates the AudioContext itself: a chime with no prior user gesture
     (e.g. a voyage that finished while the page was closed) stays silent
     instead of queueing a stale bell into a suspended context. */
  function strike(f0, partials, totalDur, busGain, shimmer) {
    if (!ctx) return;
    var scale = volume <= 0.001 ? 0 : Math.min(2, volume / 0.15);
    if (!scale) return; // volume slider at zero silences chimes too
    if (suspendTimer) { clearTimeout(suspendTimer); suspendTimer = null; }

    var schedule = function () {
      var now = ctx.currentTime + 0.03; // headroom so the attack ramp is rendered
      var bus = ctx.createGain();
      bus.gain.value = busGain * scale;
      bus.connect(ctx.destination);
      var list = partials.slice();
      if (shimmer) list.push([1.0, 0.5, 1.0, 1]); // doubled fundamental, +1 Hz detune
      var lastOsc = null, lastEnd = 0;
      list.forEach(function (p) {
        var osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = f0 * p[0] + (p[3] || 0);
        var g = ctx.createGain();
        var dur = Math.max(0.15, totalDur * p[2]);
        g.gain.setValueAtTime(0, now);
        g.gain.linearRampToValueAtTime(p[1], now + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        osc.connect(g).connect(bus);
        osc.start(now);
        osc.stop(now + dur + 0.1);
        if (now + dur >= lastEnd) { lastEnd = now + dur; lastOsc = osc; }
      });
      if (lastOsc) lastOsc.onended = function () { bus.disconnect(); };
    };

    if (ctx.state === 'running') {
      schedule();
    } else {
      var p = ctx.resume();
      if (p && p.then) p.then(schedule, function () { /* still blocked — skip */ });
    }
  }

  var CHIME_PARTIALS = [
    [1.0, 1.0, 1.0],
    [2.0, 0.5, 0.6],
    [2.92, 0.25, 0.35],
    [4.07, 0.12, 0.2]
  ];

  /* Risset-style bell table: [ratio, amp, durMult, detuneHz] */
  var BELL_PARTIALS = [
    [0.56, 1.0, 1.0], [0.56, 0.67, 0.9, 1], [0.92, 1.0, 0.65], [0.92, 1.8, 0.55, 1.7],
    [1.19, 2.67, 0.325], [1.7, 1.67, 0.35], [2.0, 1.46, 0.25], [2.74, 1.33, 0.2],
    [3.0, 1.33, 0.15], [3.76, 1.0, 0.1], [4.07, 1.33, 0.075]
  ];

  // iOS: keep playing despite the silent switch (Safari 16.4+; harmless elsewhere).
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
  } catch (e) { /* ignore */ }

  window.VoyageAudio = {
    /* Must be called from a user gesture (Cast Off click). */
    unlock: function () { return ensureCtx(); },

    /* Build the noise buffers ahead of time (first touch in the harbor) so the
       cast-off click doesn't pay the ~50ms buffer synthesis on the main thread. */
    prewarm: function () {
      if (!ctx && createCtx()) ctx.suspend();
    },

    /* After tab switches / iOS audio interruptions: resume only if we already
       have a context (never creates one outside a gesture). */
    resumeIfNeeded: function () {
      if (!ctx || suspendTimer) return;
      if (ctx.state !== 'running') {
        var p = ctx.resume();
        if (p && p.catch) p.catch(function () { /* still blocked */ });
      }
    },

    setAmbience: function (on) {
      ambienceOn = on;
      if (ctx) setMaster(on ? volume : 0, 0.2);
    },
    setVolume: function (v) {
      volume = Math.max(0, Math.min(0.4, v));
      if (ctx && ambienceOn) setMaster(volume);
    },
    getVolume: function () { return volume; },

    /* Start the sea (resume context + bring gain up). */
    sail: function () {
      if (!ensureCtx()) return;
      setMaster(ambienceOn ? volume : 0, 0.3);
    },

    /* Gentle 2s fade then suspend — used on turn-back and after arrival. */
    calm: function () {
      if (!ctx) return;
      setMaster(0, 0.5);
      if (suspendTimer) clearTimeout(suspendTimer);
      suspendTimer = setTimeout(function () {
        suspendTimer = null;
        if (ctx && ctx.state === 'running') ctx.suspend();
      }, 5500); // long enough for the 4s harbor bell tail
    },

    departureTick: function () { strike(783.99, CHIME_PARTIALS, 1.2, 0.12); },
    arrivalChime: function () { strike(523.25, CHIME_PARTIALS, 2.5, 0.25, true); },
    harborBell: function () { strike(329.6, BELL_PARTIALS.map(function (p) { return [p[0], p[1] / 2.67, p[2], p[3]]; }), 4, 0.3); }
  };
})();
