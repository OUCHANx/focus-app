/* Voyage Timer — island data & flat SVG art.
   Art coordinate space: viewBox 0 0 120 80, waterline at y=64.
   All fills/strokes use CSS variables so day/night themes apply automatically. */
(function () {
  'use strict';

  var V = function (n) { return 'var(--' + n + ')'; };
  var P = function (d, fill, op) {
    return '<path d="' + d + '" fill="' + fill + '"' + (op ? ' opacity="' + op + '"' : '') + '/>';
  };
  var S = function (d, stroke, w, op) {
    return '<path d="' + d + '" fill="none" stroke="' + stroke + '" stroke-width="' + w +
      '" stroke-linecap="round" stroke-linejoin="round"' + (op ? ' opacity="' + op + '"' : '') + '/>';
  };
  var C = function (cx, cy, r, fill, op) {
    return '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + fill + '"' +
      (op ? ' opacity="' + op + '"' : '') + '/>';
  };
  var E = function (cx, cy, rx, ry, fill, op) {
    return '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + rx + '" ry="' + ry + '" fill="' + fill + '"' +
      (op ? ' opacity="' + op + '"' : '') + '/>';
  };

  /* ---- reusable parts (all sit on the waterline y=64) ---- */

  function mound(cx, w, h, fill) {
    return P('M' + (cx - w) + ' 64 Q' + cx + ' ' + (64 - 2 * h) + ' ' + (cx + w) + ' 64 Z', fill || V('island'));
  }
  function sand(cx, w, h) {
    return P('M' + (cx - w) + ' 64 Q' + cx + ' ' + (64 - 2 * (h || 4)) + ' ' + (cx + w) + ' 64 Z', V('sand'));
  }
  function rock(cx, w, h) {
    return P('M' + (cx - w) + ' 64 Q' + (cx - w * 0.55) + ' ' + (64 - h) + ' ' + cx + ' ' + (64 - h) +
      ' Q' + (cx + w * 0.7) + ' ' + (64 - h * 0.85) + ' ' + (cx + w) + ' 64 Z', V('rock'));
  }
  function peak(cx, w, h, snow) {
    var top = 64 - h;
    var out = P('M' + (cx - w) + ' 64 L' + cx + ' ' + top + ' L' + (cx + w) + ' 64 Z', V('rock'));
    if (snow) {
      var f = 0.34, y = top + h * f;
      out += P('M' + (cx - w * f) + ' ' + y + ' L' + cx + ' ' + top + ' L' + (cx + w * f) + ' ' + y +
        ' Q' + cx + ' ' + (y + 2.5) + ' ' + (cx - w * f) + ' ' + y + ' Z', V('moon'));
    }
    return out;
  }
  function palm(x, s) {
    s = s || 1;
    var tx = x + 5 * s, ty = 64 - 17 * s, leaf = V('island'), lw = 1.7 * s;
    return S('M' + x + ' 64 Q' + (x + s) + ' ' + (64 - 9 * s) + ' ' + tx + ' ' + ty, V('trunk'), 1.9 * s) +
      S('M' + tx + ' ' + ty + ' q' + (-7 * s) + ' ' + (-3 * s) + ' ' + (-11 * s) + ' ' + (2 * s), leaf, lw) +
      S('M' + tx + ' ' + ty + ' q' + (7 * s) + ' ' + (-3 * s) + ' ' + (11 * s) + ' ' + (2 * s), leaf, lw) +
      S('M' + tx + ' ' + ty + ' q' + (-5 * s) + ' ' + (-5 * s) + ' ' + (-9 * s) + ' ' + (-3.5 * s), leaf, lw) +
      S('M' + tx + ' ' + ty + ' q' + (5 * s) + ' ' + (-5 * s) + ' ' + (9 * s) + ' ' + (-3.5 * s), leaf, lw) +
      S('M' + tx + ' ' + ty + ' q0 ' + (-6 * s) + ' ' + (2 * s) + ' ' + (-9 * s), leaf, lw);
  }
  function pine(x, s) {
    s = s || 1;
    return P('M' + (x - 7 * s) + ' 64 L' + x + ' ' + (64 - 9 * s) + ' L' + (x + 7 * s) + ' 64 Z', V('island')) +
      P('M' + (x - 5 * s) + ' ' + (64 - 6 * s) + ' L' + x + ' ' + (64 - 15 * s) + ' L' + (x + 5 * s) + ' ' + (64 - 6 * s) + ' Z', V('island'));
  }
  function tree(x, s) {
    s = s || 1;
    return P('M' + (x - 1.2 * s) + ' 64 h' + (2.4 * s) + ' v' + (-6 * s) + ' h' + (-2.4 * s) + ' Z', V('trunk')) +
      C(x - 4 * s, 64 - 7.5 * s, 4.2 * s, V('island')) +
      C(x + 4 * s, 64 - 7.5 * s, 4.2 * s, V('island')) +
      C(x, 64 - 10.5 * s, 5.5 * s, V('island'));
  }
  function lighthouse(x, s) {
    s = s || 1;
    var h = 20 * s;
    return P('M' + (x - 3.4 * s) + ' 64 L' + (x - 2.1 * s) + ' ' + (64 - h) + ' L' + (x + 2.1 * s) + ' ' + (64 - h) + ' L' + (x + 3.4 * s) + ' 64 Z', V('moon')) +
      '<rect x="' + (x - 3 * s) + '" y="' + (64 - 9 * s) + '" width="' + (6 * s) + '" height="' + (3.2 * s) + '" fill="' + V('accent') + '"/>' +
      P('M' + (x - 3 * s) + ' ' + (64 - h) + ' L' + x + ' ' + (64 - h - 4.5 * s) + ' L' + (x + 3 * s) + ' ' + (64 - h) + ' Z', V('ink-soft')) +
      C(x, 64 - h - 1.2 * s, 1.5 * s, V('accent'));
  }
  function hut(x, s) {
    s = s || 1;
    return '<rect x="' + (x - 4 * s) + '" y="' + (64 - 6 * s) + '" width="' + (8 * s) + '" height="' + (6 * s) + '" fill="' + V('trunk') + '"/>' +
      P('M' + (x - 5.5 * s) + ' ' + (64 - 6 * s) + ' L' + x + ' ' + (64 - 11 * s) + ' L' + (x + 5.5 * s) + ' ' + (64 - 6 * s) + ' Z', V('island'));
  }
  function reed(x, h, lean) {
    return S('M' + x + ' 64 q' + lean + ' ' + (-h / 2) + ' ' + (lean * 1.6) + ' ' + (-h), V('island'), 1.2);
  }
  function bird(x, y, s) {
    s = s || 1;
    return S('M' + (x - 3 * s) + ' ' + y + ' Q' + (x - 1.5 * s) + ' ' + (y - 2 * s) + ' ' + x + ' ' + y +
      ' Q' + (x + 1.5 * s) + ' ' + (y - 2 * s) + ' ' + (x + 3 * s) + ' ' + y, V('ink-soft'), 1.1 * s);
  }
  function star(x, y, r) { return C(x, y, r, V('moon'), 0.9); }

  /* ---- the 24 islands ---- */

  var LIST = [
    /* Tier 1 — Coastal Coves (15–24 min) */
    {
      id: 'gullperch-rock', tier: 1,
      art: function () {
        return rock(60, 18, 13) + rock(74, 9, 7) +
          bird(54, 44, 1) + bird(66, 38, 0.8) + bird(74, 47, 0.7) +
          C(56, 53, 1.4, V('moon'));
      }
    },
    {
      id: 'driftwood-cay', tier: 1,
      art: function () {
        return sand(60, 26, 4.5) +
          S('M44 61 q8 -4 16 -2 q6 1 10 -2', V('trunk'), 2.2) +
          S('M52 58 q3 -4 7 -5', V('trunk'), 1.8) +
          bird(78, 46, 0.8);
      }
    },
    {
      id: 'clamshell-isle', tier: 1,
      art: function () {
        var fan = '';
        for (var a = -2; a <= 2; a++) {
          fan += S('M60 60 L' + (60 + a * 4.6) + ' ' + (60 - 9 + Math.abs(a) * 1.8), V('moon'), 1.6);
        }
        return sand(60, 24, 4) + P('M52 60 Q60 48 68 60 Z', V('moon')) + fan +
          C(60, 61.5, 1.5, V('accent'));
      }
    },
    {
      id: 'lantern-point', tier: 1,
      art: function () {
        return mound(60, 22, 6) +
          S('M66 62 L66 46', V('trunk'), 1.8) +
          '<rect x="62.5" y="40" width="7" height="7" rx="1.4" fill="' + V('trunk') + '"/>' +
          C(66, 43.5, 2, V('accent')) +
          C(66, 43.5, 4.5, V('accent'), 0.25) +
          reed(48, 8, -2) + reed(52, 10, -2.4);
      }
    },

    /* Tier 2 — Nearshore Isles (25–44 min) */
    {
      id: 'palmway-isle', tier: 2,
      art: function () { return sand(60, 28, 5) + mound(64, 16, 5) + palm(56, 1.15); }
    },
    {
      id: 'heron-shallows', tier: 2,
      art: function () {
        return sand(58, 26, 3.5) +
          reed(44, 11, -2.5) + reed(48, 13, -3) + reed(76, 12, 2.6) + reed(80, 9, 2.2) +
          S('M62 64 L62 52', V('ink-soft'), 1.2) +
          S('M66 64 L65 52', V('ink-soft'), 1.2) +
          E(64, 49, 4.5, 3.2, V('moon')) +
          S('M67 47 Q72 44 74 46', V('moon'), 2.2) +
          P('M74 45.4 l4 1 l-4 1.4 Z', V('accent'));
      }
    },
    {
      id: 'saltbloom-atoll', tier: 2,
      art: function () {
        return sand(48, 18, 4) + sand(76, 14, 3.5) + mound(48, 12, 4.5) +
          C(44, 53, 1.7, V('moon')) + C(50, 51, 1.7, V('moon')) + C(47, 56, 1.7, V('moon')) +
          C(76, 56, 1.6, V('moon')) + C(80, 58, 1.4, V('moon')) +
          C(44, 53, 0.7, V('accent')) + C(50, 51, 0.7, V('accent')) + C(47, 56, 0.7, V('accent')) +
          C(76, 56, 0.6, V('accent')) + C(80, 58, 0.6, V('accent'));
      }
    },
    {
      id: 'tidemill-isle', tier: 2,
      art: function () {
        return mound(60, 24, 7) +
          P('M56 58 L57.5 40 L62.5 40 L64 58 Z', V('moon')) +
          P('M55 40 L60 34 L65 40 Z', V('accent-text')) +
          S('M60 44 L52 36 M60 44 L68 36 M60 44 L52 52 M60 44 L68 52', V('trunk'), 1.7) +
          C(60, 44, 1.4, V('ink-soft'));
      }
    },
    {
      id: 'fernhollow-isle', tier: 2,
      art: function () {
        return mound(60, 26, 8) +
          S('M50 60 q-3 -7 2 -13', V('island'), 1.6) + S('M50 60 q3 -8 8 -10', V('island'), 1.6) +
          S('M70 60 q3 -7 -2 -13', V('island'), 1.6) + S('M70 60 q-3 -8 -8 -10', V('island'), 1.6) +
          S('M60 58 q0 -8 1 -12', V('island'), 1.6) +
          C(60, 45, 1.3, V('accent'), 0.8);
      }
    },

    /* Tier 3 — Offshore Islands (45–59 min) */
    {
      id: 'beacon-reach', tier: 3,
      art: function () { return mound(62, 26, 7) + rock(44, 9, 6) + lighthouse(64, 1.15) + bird(46, 40, 0.8); }
    },
    {
      id: 'orchard-holm', tier: 3,
      art: function () {
        return mound(60, 30, 8) +
          tree(48, 1) + tree(62, 1.2) + tree(76, 0.9) +
          C(46, 53, 0.8, V('accent')) + C(51, 51, 0.8, V('accent')) +
          C(60, 49, 0.8, V('accent')) + C(65, 52, 0.8, V('accent')) +
          C(74, 54, 0.8, V('accent'));
      }
    },
    {
      id: 'mistveil-skerry', tier: 3,
      art: function () {
        return peak(54, 16, 18) + peak(70, 12, 12) +
          E(58, 50, 22, 3.5, V('fog'), 0.75) +
          E(66, 43, 16, 3, V('fog'), 0.6) +
          E(52, 36, 12, 2.6, V('fog'), 0.5);
      }
    },
    {
      id: 'twin-sisters', tier: 3,
      art: function () {
        return peak(50, 15, 20, true) + peak(70, 13, 16, true) +
          mound(60, 26, 4, V('island')) + bird(60, 34, 0.8);
      }
    },
    {
      id: 'anchorfall-isle', tier: 3,
      art: function () {
        return mound(60, 26, 7) +
          S('M60 40 L60 56', V('ink-soft'), 2) +
          S('M52 52 Q60 62 68 52', V('ink-soft'), 2) +
          S('M55 43 L65 43', V('ink-soft'), 2) +
          C(60, 38.5, 2.6, V('ink-soft')) + C(60, 38.5, 1.1, V('bg')) +
          reed(44, 9, -2) + reed(78, 8, 2);
      }
    },

    /* Tier 4 — Open Sea (60–89 min) */
    {
      id: 'whalesong-rise', tier: 4,
      art: function () {
        return rock(58, 22, 12) +
          P('M76 64 Q78 54 74 50 Q80 52 82 47 Q84 52 90 50 Q86 54 88 64 Z', V('rock')) +
          star(50, 40, 1) + star(60, 35, 1.3) + star(70, 39, 0.9);
      }
    },
    {
      id: 'cinder-peak', tier: 4,
      art: function () {
        return peak(60, 22, 24) +
          P('M55 40 L60 40.5 L65 40 L63 44 L57 44 Z', V('accent')) +
          C(60, 34, 3.4, V('fog'), 0.55) + C(65, 29, 2.6, V('fog'), 0.4) + C(69, 25, 2, V('fog'), 0.3) +
          mound(60, 30, 3.5);
      }
    },
    {
      id: 'starlit-shoal', tier: 4,
      art: function () {
        return sand(60, 26, 3.5) +
          star(48, 52, 1.2) + star(56, 47, 1.5) + star(66, 50, 1.1) + star(74, 45, 1.3) + star(61, 56, 0.9) +
          C(56, 47, 3.2, V('moon'), 0.18) + C(74, 45, 2.8, V('moon'), 0.16);
      }
    },
    {
      id: 'sunken-crown', tier: 4,
      art: function () {
        return mound(60, 28, 5) +
          '<rect x="44" y="44" width="5" height="18" fill="' + V('rock') + '"/>' +
          '<rect x="56" y="38" width="5" height="24" fill="' + V('rock') + '"/>' +
          '<rect x="68" y="42" width="5" height="20" fill="' + V('rock') + '"/>' +
          S('M44 44 L49 44 M56 38 L61 38 M68 42 L73 42', V('moon'), 2) +
          S('M48 58 q6 -3 10 0', V('island'), 1.6) +
          bird(60, 30, 0.8);
      }
    },

    /* Tier 5 — Far Waters (90–119 min) */
    {
      id: 'aurora-ledge', tier: 5,
      art: function () {
        return P('M40 64 L46 50 L74 50 L82 64 Z', V('rock')) +
          P('M46 50 L50 44 L70 44 L74 50 Z', V('rock')) +
          S('M44 36 Q54 26 64 33 Q74 40 84 28', V('accent'), 3, 0.4) +
          S('M40 30 Q52 18 64 26 Q76 33 88 20', V('island'), 3, 0.35) +
          star(46, 22, 0.9) + star(80, 14, 1.1) + star(66, 16, 0.8);
      }
    },
    {
      id: 'glasswing-isle', tier: 5,
      art: function () {
        var wing = function (x, y, s, op) {
          return E(x - 1.6 * s, y, 1.6 * s, 2.4 * s, V('moon'), op) + E(x + 1.6 * s, y, 1.6 * s, 2.4 * s, V('moon'), op);
        };
        return mound(60, 26, 7) + tree(60, 1.15) +
          wing(48, 44, 1, 0.75) + wing(72, 40, 0.85, 0.65) + wing(64, 30, 0.7, 0.55) +
          C(48, 44, 0.5, V('accent')) + C(72, 40, 0.45, V('accent')) + C(64, 30, 0.4, V('accent'));
      }
    },
    {
      id: 'moonwell-atoll', tier: 5,
      art: function () {
        return P('M34 64 Q42 54 52 60 L52 64 Z', V('sand')) +
          P('M86 64 Q78 54 68 60 L68 64 Z', V('sand')) +
          E(60, 62, 9, 2.4, V('moon'), 0.8) +
          C(60, 38, 6, V('moon'), 0.95) +
          C(60, 38, 9.5, V('moon'), 0.18) +
          star(46, 30, 0.8) + star(74, 26, 1);
      }
    },

    /* Tier 6 — Mythic Reaches (120–180 min) */
    {
      id: 'sleeping-giant', tier: 6,
      art: function () {
        return P('M30 64 Q38 48 48 50 Q54 38 64 42 Q70 44 74 50 Q84 50 90 64 Z', V('rock')) +
          E(56, 41, 3.5, 1.6, V('fog'), 0.5) +
          star(40, 30, 0.9) + star(84, 24, 1) +
          mound(60, 32, 3, V('island'));
      }
    },
    {
      id: 'worldtree-isle', tier: 6,
      art: function () {
        return mound(60, 24, 6) +
          P('M57.5 60 Q57 44 55 36 L60 38 L65 36 Q63 44 62.5 60 Z', V('trunk')) +
          C(48, 32, 8, V('island')) + C(72, 32, 8, V('island')) +
          C(60, 24, 10, V('island')) + C(54, 38, 7, V('island')) + C(66, 38, 7, V('island')) +
          star(60, 12, 1) + C(60, 24, 1.2, V('accent'), 0.9);
      }
    },
    {
      id: 'ultima-thule', tier: 6,
      art: function () {
        return peak(58, 18, 26, true) + peak(74, 10, 13) +
          P('M44 26 a7 7 0 1 0 7 9 a5.6 5.6 0 0 1 -7 -9 Z', V('moon'), 0.95) +
          star(30, 18, 0.9) + star(86, 16, 1.1) + star(70, 10, 0.8) + star(38, 38, 0.7);
      }
    }
  ];

  var TIERS = [
    { tier: 0, min: 5, max: 14, region: 'region.t0' },
    { tier: 1, min: 15, max: 24, region: 'region.t1' },
    { tier: 2, min: 25, max: 44, region: 'region.t2' },
    { tier: 3, min: 45, max: 59, region: 'region.t3' },
    { tier: 4, min: 60, max: 89, region: 'region.t4' },
    { tier: 5, min: 90, max: 119, region: 'region.t5' },
    { tier: 6, min: 120, max: 180, region: 'region.t6' }
  ];

  var byId = {};
  LIST.forEach(function (i) { byId[i.id] = i; });

  function tierFor(minutes) {
    for (var i = TIERS.length - 1; i >= 0; i--) {
      if (minutes >= TIERS[i].min) return TIERS[i];
    }
    return TIERS[0];
  }

  function ofTier(tier) {
    return LIST.filter(function (i) { return i.tier === tier; });
  }

  /* Display name: proper noun, taken from the id ("gullperch-rock" → "Gullperch Rock").
     Identical in every locale by design. */
  function displayName(island) {
    return island.id.split('-').map(function (w) {
      return w === 'thule' ? 'Thule' : w.charAt(0).toUpperCase() + w.slice(1);
    }).join(' ').replace('Ultima Thule', 'Ultima Thule')
      .replace('Sleeping Giant', 'The Sleeping Giant');
  }

  /* Sandbar art for tier-0 drifts (not a collectible island). */
  function sandbarArt() {
    return sand(60, 22, 3.5) + reed(52, 7, -1.8) + reed(56, 9, -2.2) + bird(70, 50, 0.8);
  }

  function renderArt(island, opts) {
    opts = opts || {};
    var inner = island ? island.art() : sandbarArt();
    if (opts.fog) {
      inner = inner
        .replace(/fill="var\(--[a-z0-9-]+\)"/g, 'fill="var(--fog)"')
        .replace(/stroke="var\(--[a-z0-9-]+\)"/g, 'stroke="var(--fog)"');
    }
    var water = opts.water === false ? '' : E(60, 65.5, 42, 3.4, V('sea-2'), 0.7);
    return '<svg viewBox="0 0 120 80" class="island-art' + (opts.fog ? ' fogged' : '') +
      '" aria-hidden="true" focusable="false">' + water + inner + '</svg>';
  }

  /* Inner art markup only (no <svg> wrapper) — used by the scene's nested svg. */
  function artInner(island) {
    return island ? island.art() : sandbarArt();
  }

  window.Islands = {
    LIST: LIST,
    TIERS: TIERS,
    byId: byId,
    tierFor: tierFor,
    ofTier: ofTier,
    displayName: displayName,
    renderArt: renderArt,
    artInner: artInner
  };
})();
