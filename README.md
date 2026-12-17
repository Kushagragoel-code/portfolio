# Kushagra Goel — The Night City

A portfolio told as a walk through an amber-lit city at night. You start on a rooftop.
Scrolling drops you onto **Main Avenue** in the rain, at walking height. Each stop has a lit screen
standing on the pavement (the stop's card, in the world); click it to open that section.

| stop | venue        | opens                                  |
| ---- | ------------ | -------------------------------------- |
| 00   | main avenue  | directory of every stop                |
| 01   | projects     | Arena Clash, Rideline                  |
| 02   | open source  | GitHub + contribution slots            |
| 03   | cp stats     | LeetCode / Codeforces / CodeChef       |
| 04   | tech stack   | grouped skills                         |
| 05   | last stop    | contact                                |

## Edit the words

Everything the site says is in **`src/content.js`**: projects, CP numbers, stack, links.
Links set to `"#"` are placeholders.

## Run

```bash
npm install
npm run dev
```

`npm run build` outputs a static site to `dist/`.

## Where things live

- `src/city.js`: the 3D world.
  - Buildings: models, then base colours, then lighting with moon shadows.
  - The avenue, plaza and venue signs (`VENUES`), the street screens (`KIOSKS`), rain, the wet-street
    reflections, traffic and the camera path.
- `src/main.js`: scroll mapping (hero → dive → avenue), one-stop-per-gesture paging, the stop rail,
  section panels, clicking the screens, keyboard.
- `src/sound.js`: the soundscape, mixed soft. Real CC0 field recordings in `public/audio/`
  (credits in `public/audio/CREDITS.md`), loaded only once sound is switched on (~1.4 MB).
- `index.html`: the loader (inline CSS so it paints before the 3D bundle arrives).
- `src/style.css`: type (Unbounded + JetBrains Mono), HUD, the stop rail, panels.

Controls: on the avenue each scroll / swipe / arrow key moves exactly one stop. Click a screen
(or `Enter`) to open the stop you're at, `Esc` closes it; the rail at the bottom and the entrance
board jump to any stop. Honors `prefers-reduced-motion` and falls back without WebGL.

Loading: the counter follows the real build (fonts → city → shader compile → warm-up render),
then offers *enter with sound* / *enter in silence*. The header toggle mutes at any time; the
choice is remembered.
