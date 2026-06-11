# ⛵ Voyage — a sailing focus timer

**Voyage** is a calm, sailing-themed focus timer for your browser.
Set sail, stay focused, and discover islands.

Every focus session is a voyage: pick a length, cast off, and watch your little
ship cross a quiet sea. Finish the session and you arrive at an island, which is
added to your logbook. Give up halfway and the sea simply carries you home —
no punishment, your minutes still count. The longer you sail, the farther the
waters you can reach: 24 islands wait across six regions, from the Coastal
Coves (15 min) to the Mythic Reaches (120 min+).

- **No account, no server, no tracking** — your logbook lives in your browser
- **Works offline** — a service worker caches the whole app
- **Installs like an app on phones** — responsive portrait layout, safe-area
  aware, 44px touch targets; add it to your home screen from the browser menu
  (iOS: Share → Add to Home Screen)
- **8 languages** — English, 简体中文, Español, 日本語, Português, Français, Deutsch, 한국어
- **Day & night themes** (follows your system, or set manually)
- **Generated ocean sound** — gentle waves, a departure tick and an arrival bell,
  synthesised live with the Web Audio API (no audio files)
- **Honest timer** — the countdown is anchored to the wall clock, so background
  tabs, laptop sleep and accidental reloads never lose a voyage
- Optional desktop notification when you arrive
- Accessible: reduced-motion support, a "still water" pause control, keyboard
  operable, WCAG-checked palette

## Run it

It is a fully static site — no build step, no dependencies.

```bash
# any static file server works, e.g.:
python3 -m http.server 4173
# then open http://localhost:4173
```

Or just deploy the folder to **GitHub Pages** (Settings → Pages → deploy from
branch) and it works as-is.

## How it plays

| Voyage length | Waters you reach |
|---|---|
| 5–14 min | Harbor Waters (a quiet drift — no new islands, miles still count) |
| 15–24 min | Coastal Coves |
| 25–44 min | Nearshore Isles |
| 45–59 min | Offshore Islands |
| 60–89 min | Open Sea |
| 90–119 min | Far Waters |
| 120–180 min | Mythic Reaches |

1 focused minute = 1 nautical mile. Miles add up to ranks: Deckhand → Bosun →
Navigator → Captain → Admiral. Your logbook records every voyage — including
the ones where you turned back.

## Project layout

```
index.html          single page, all views
css/style.css       design tokens (day/night), scene animation, layout
js/i18n.js          8-language dictionary + tiny runtime (no library)
js/islands.js       24 islands: data + flat SVG art, drawn with CSS variables
js/audio.js         Web Audio: noise-based ocean ambience, chimes (no assets)
js/app.js           timer engine, persistence, scene layout, views
sw.js               offline cache (registered on https only)
manifest.webmanifest  PWA install metadata
assets/             SVG favicons + PNG app icons
tools/check-i18n.mjs  key-parity check across all dictionaries
```

### Engineering notes

- The timer's single source of truth is an absolute `endTime` written to
  `localStorage` **before** the first tick. Ticks only render; completion is
  detected by comparing to the wall clock, also from a Web Worker heartbeat so
  Chrome's background-tab throttling can't delay the arrival.
- Closing the tab mid-voyage is not failure: on the next load the voyage
  resumes, or — if time already ran out — the island is credited. Only the
  explicit "Turn back" ends a voyage early.
- A second tab mirrors the running voyage via the `storage` event; duplicate
  bookkeeping is prevented by a per-voyage `startedAt` key.
- All data can be exported/imported as JSON from the logbook.
- The scene SVG uses `preserveAspectRatio: slice`, which crops the sides on
  portrait phones — `layoutScene()` in `js/app.js` repositions the dock, boat
  track, island and sun into the visible band on every resize.
- When you change any cached file, bump `CACHE` in `sw.js` so installed
  clients pick up the new version.

## 日本語

**Voyage** は「航海」をテーマにした、目に優しいフォーカスタイマーです。
集中時間を選んで出航すると、小さな帆船が静かな海を渡っていきます。完走すると
島に到着し、航海日誌のコレクションに加わります。途中でやめても罰はありません
— 海があなたを静かに港へ送り届け、進んだ分の海里はきちんと記録されます。

長く集中するほど遠い海域へ。15分の「沿岸の入り江」から、120分超の「幻の海域」
まで、24の島があなたを待っています。

アカウント不要・オフライン動作・データはブラウザ内のみ。8言語対応。

## License

[MIT](LICENSE)
