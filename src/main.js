import "@fontsource-variable/unbounded";
import "@fontsource-variable/jetbrains-mono";
import "lenis/dist/lenis.css";
import "./style.css";
import Lenis from "lenis";
import { createCity } from "./city.js";
import { createSound } from "./sound.js";
import { STOPS, PROJECTS, OPEN_SOURCE, CP, STACK, LINKS } from "./content.js";

const html = document.documentElement;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const small = innerWidth < 900;
const pad = (n) => String(n).padStart(2, "0");
const LAST = STOPS.length - 1;

html.classList.add("is-intro");

/* ───────────── Clock: it's always night shift ───────────── */
const clock = document.getElementById("clock");
const tickClock = () => {
  const d = new Date();
  clock.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
tickClock();
setInterval(tickClock, 15000);

/* ───────────── City (built behind the loader — see boot() at the end) ───────────── */
let city = null;
const sound = createSound();
if (import.meta.env.DEV) window.__sound = sound;

/* ───────────── In-world labels (seen from the rooftop) ───────────── */
const TAG_NAMES = ["you are here", ...STOPS.slice(1).map((s) => s.label)];
const labels = TAG_NAMES.map((name, i) => {
  const el = document.createElement("div");
  el.className = "tag" + (i === 0 ? " tag--you" : "");
  el.innerHTML = `<i></i><span><b>${pad(i)}</b>${name}</span>`;
  document.body.appendChild(el);
  return el;
});

/* ───────────── Scroll: hero → dive → avenue (one stop per screen) ───────────── */
const DIVE_VH = 1.6;
const STOP_VH = 1.15;
const track = document.querySelector(".track");
const vh = () => innerHeight;
const sizeTrack = () => (track.style.height = `${(DIVE_VH + LAST * STOP_VH) * vh()}px`);
sizeTrack();

const scrollFor = (k) => (DIVE_VH + k * STOP_VH) * vh();
const nearestStop = (y = scrollY) => Math.min(LAST, Math.max(0, Math.round((y - DIVE_VH * vh()) / (STOP_VH * vh()))));

/* The avenue moves one stop per gesture: you can't overshoot a stop, however hard you scroll.
   Wheel and touch both arrive here (syncTouch), before Lenis smooths them. */
let paging = false;      // a stop-to-stop walk is running
let quietUntil = 0;      // swallow the tail of the gesture that started it
let gestureAcc = 0;
function walkTo(k, duration) {
  k = Math.max(0, Math.min(LAST, k));
  paging = true;
  gestureAcc = 0;
  const y = scrollFor(k);
  const done = () => { paging = false; quietUntil = performance.now() + 220; };
  if (!lenis) { scrollTo(0, y); done(); return; }
  lenis.scrollTo(y, {
    duration: duration ?? Math.min(4.5, 1.5 + Math.abs(nearestStop() - k) * 0.55),
    easing: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
    force: true, lock: true, onComplete: done,
  });
  setTimeout(() => { if (paging) done(); }, 5000);    // never get stuck
}
const goTo = (k) => walkTo(k);

function onGesture({ deltaY, event }) {
  if (!introDone || panelOpen) return true;
  const isTouch = event.type.includes("touch");
  const now = performance.now();
  const y = lenis.animatedScroll;
  const entry = scrollFor(0);
  const dir = Math.sign(deltaY);
  if (!dir) { if (isTouch && paging) { event.cancelable && event.preventDefault(); return false; } return true; }

  // still in the dive: scroll freely, but land exactly on the entrance
  if (y < entry - 2 && !paging) {
    if (dir > 0 && lenis.targetScroll + deltaY > entry - 2) {
      event.cancelable && event.preventDefault();
      walkTo(0, Math.max(0.9, Math.min(2, ((entry - y) / vh()) * 1.4)));
      return false;
    }
    return true;
  }
  // at the entrance, scrolling up: back up into the dive
  if (!paging && dir < 0 && nearestStop(y) === 0 && y <= entry + 2) return true;

  event.cancelable && event.preventDefault();
  if (paging) return false;
  if (now < quietUntil) {                       // the tail of the last swipe (trackpad inertia) — ignore it
    if (!isTouch) quietUntil = now + 160;
    return false;
  }
  gestureAcc += deltaY;
  if (Math.abs(gestureAcc) > (isTouch ? 28 : 34)) walkTo(nearestStop(y) + Math.sign(gestureAcc));
  return false;
}

const lenis = reducedMotion ? null : new Lenis({
  autoRaf: false, lerp: 0.075, wheelMultiplier: 0.8,
  syncTouch: true, touchMultiplier: 1.4,
  virtualScroll: (data) => onGesture(data) !== false,
});
if (import.meta.env.DEV) window.__lenis = lenis;
lenis?.stop();
scrollTo(0, 0);

/* ───────────── The rail: every stop on the street, and how many are still ahead ───────────── */
const rail = document.getElementById("rail");
rail.innerHTML = STOPS.map((s, i) => `
  <li><button type="button" data-go="${i}" aria-label="Stop ${pad(i)}: ${s.label}">
    <b>${pad(i)}</b><span>${s.label}</span>
  </button></li>`).join("");
const railItems = [...rail.children];
const railNext = document.getElementById("railNext");
const railEnter = document.getElementById("railEnter");
const srStop = document.getElementById("srStop");
function renderRail(k) {
  railItems.forEach((li, i) => {
    li.classList.toggle("is-past", i < k);
    li.classList.toggle("is-here", i === k);
    li.classList.toggle("is-ahead", i > k);
  });
  document.documentElement.style.setProperty("--rail", (k / LAST).toFixed(3));
  const left = LAST - k;
  railNext.innerHTML = left
    ? `<span class="amber">${left} more ${left === 1 ? "stop" : "stops"} ahead</span> · next <b>${STOPS[k + 1].label}</b> <i>↓</i>`
    : `<span class="amber">end of the line</span> · ${LAST} stops walked`;
  railEnter.hidden = k === 0;
  if (k > 0) railEnter.innerHTML = `${k === LAST ? STOPS[k].cta : `${STOPS[k].cta} ${STOPS[k].label}`} <kbd>↵</kbd>`;
  railEnter.dataset.open = k;
  srStop.textContent = k === 0
    ? `Main avenue. ${LAST} stops ahead.`
    : `Stop ${k} of ${LAST}: ${STOPS[k].title}. ${STOPS[k].teaser}`;
}

/* ───────────── Section panels ───────────── */
const panel = document.getElementById("panel");
const panelBody = document.getElementById("panelBody");
const link = (href, text) => `<a href="${href}"${href.startsWith("http") ? ' target="_blank" rel="noopener"' : ""}>${text}</a>`;

const BODIES = {
  projects: () => `
    <p class="panel__lede">Two shipped, more in the garage.</p>
    <ol class="proj">
      ${PROJECTS.map((p, i) => `
      <li class="proj__item">
        <span class="proj__idx">${pad(i + 1)}</span>
        <div class="proj__main">
          <h3>${p.name}</h3>
          <p class="proj__line">${p.line}</p>
          <p class="proj__body">${p.body}</p>
          <ul class="chips">${p.tags.map((t) => `<li>${t}</li>`).join("")}</ul>
        </div>
        <div class="proj__links">${p.links.map(([l, h]) => link(h, `${l} <span>↗</span>`)).join("")}</div>
      </li>`).join("")}
      <li class="proj__item proj__item--soon">
        <span class="proj__idx">${pad(PROJECTS.length + 1)}</span>
        <div class="proj__main"><h3>NEXT BUILD</h3><p class="proj__line">In the garage. Check back soon.</p></div>
      </li>
    </ol>`,

  opensource: () => `
    <p class="panel__lede">Code in the open. Every merged contribution gets a row on this street.</p>
    ${link(LINKS.github, `<span class="big-link">github profile <span>↗</span></span>`)}
    <ul class="oss">
      ${OPEN_SOURCE.items.map((o) => `
      <li><span class="oss__repo">${o.repo}</span><span class="oss__what">${link(o.link, o.what)}</span><span class="oss__state">${o.state}</span></li>`).join("")}
      ${Array.from({ length: Math.max(0, OPEN_SOURCE.slots - OPEN_SOURCE.items.length) }, () => `
      <li class="oss__slot"><span class="oss__repo">open slot</span><span class="oss__what">the next merged PR lands here</span><span class="oss__state">pending</span></li>`).join("")}
    </ul>`,

  cp: () => {
    const solved = CP.filter((c) => c.unit === "problems solved").reduce((a, c) => a + c.value, 0);
    return `
    <p class="panel__lede">Timed problems, every week. It's where I learned to think in edge cases.</p>
    <div class="stats">
      ${CP.map((c) => `
      <a class="stat" href="${LINKS[c.link]}">
        <p class="stat__site">${c.site} <span>↗</span></p>
        <p class="stat__num"><span data-count="${c.value}">0</span><sup>${c.suffix}</sup></p>
        <p class="stat__unit">${c.unit}</p>
      </a>`).join("")}
    </div>
    <p class="stats__total"><b>${solved}+</b> problems solved across platforms</p>`;
  },

  stack: () => `
    <p class="panel__lede">What I reach for, front to back.</p>
    <div class="stack">
      ${STACK.map((g) => `
      <div class="stack__group">
        <p class="stack__name">${g.group}</p>
        <ul class="chips chips--big">${g.items.map((t) => `<li>${t}</li>`).join("")}</ul>
      </div>`).join("")}
    </div>`,

  contact: () => `
    <p class="panel__lede">Looking for an SDE internship where I can ship real things. Fastest ways to reach me:</p>
    <ul class="contact">
      <li><span>email</span>${link(`mailto:${LINKS.email}`, `${LINKS.email} <i>↗</i>`)}</li>
      <li><span>github</span>${link(LINKS.github, `github <i>↗</i>`)}</li>
      <li><span>linkedin</span>${link(LINKS.linkedin, `linkedin <i>↗</i>`)}</li>
      <li><span>résumé</span>${link(LINKS.resume, `download pdf <i>↗</i>`)}</li>
    </ul>`,

  route: () => `
    <p class="panel__lede">The whole street at a glance. Pick a stop.</p>
    <ul class="dir dir--big">${STOPS.map((st, i) => `
      <li><button type="button" data-go="${i}" data-close><b>${pad(i)}</b><span>${st.label}</span><em>${st.teaser ?? "the entrance — every stop starts here"}</em><i>→</i></button></li>`).join("")}
    </ul>`,
};

let panelOpen = false;
let lastFocus = null;
function openPanel(k, key = STOPS[k].key) {
  if (key === "entrance") return;
  const s = STOPS[k] ?? {};
  const isRoute = key === "route";
  document.getElementById("panelNum").textContent = isRoute ? "--" : pad(k);
  document.getElementById("panelKicker").textContent = isRoute ? "the route" : s.label;
  document.getElementById("panelTitle").textContent = isRoute ? "THE ROUTE" : s.title;
  panelBody.innerHTML = BODIES[key]();
  panel.querySelector(".panel__sheet").scrollTop = 0;
  panel.hidden = false;
  lastFocus = document.activeElement;
  requestAnimationFrame(() => {
    html.classList.add("is-panel");
    panel.querySelector(".panel__close").focus({ preventScroll: true });
  });
  panelOpen = true;
  lenis?.stop();
  countUp();
}
function closePanel() {
  if (!panelOpen) return;
  panelOpen = false;
  html.classList.remove("is-panel");
  setTimeout(() => { if (!panelOpen) panel.hidden = true; }, 600);
  lenis?.start();
  lastFocus?.focus?.({ preventScroll: true });
}
function countUp() {
  panelBody.querySelectorAll("[data-count]").forEach((el) => {
    const to = +el.dataset.count;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / 1300);
      el.textContent = Math.round(to * (1 - Math.pow(1 - t, 4)));
      if (t < 1) requestAnimationFrame(step);
    };
    if (reducedMotion) el.textContent = to; else requestAnimationFrame(step);
  });
}

/* ───────────── One click handler for every control ───────────── */
document.addEventListener("click", (e) => {
  const go = e.target.closest("[data-go]");
  const open = e.target.closest("[data-open]");
  const close = e.target.closest("[data-close]");
  if (close) closePanel();
  if (go) { if (introDone) goTo(+go.dataset.go); return; }
  if (open) { openPanel(+open.dataset.open); return; }
  if (panelOpen || !introDone || !city || e.target.closest("a, button, [data-ui]")) return;
  const hit = city.pick(e.clientX, e.clientY);
  if (!hit) return;
  if (hit.stop === 0) { if (hit.row > 0) goTo(hit.row); return; }
  if (hit.stop === stop) openPanel(hit.stop); else goTo(hit.stop);
});
// the pointer finds the screens
let hoverKey = "";
addEventListener("pointermove", (e) => {
  if (!city || e.pointerType !== "mouse") return;
  const hit = !panelOpen && introDone && !e.target.closest("a, button, [data-ui]") ? city.pick(e.clientX, e.clientY) : null;
  const usable = hit && (hit.stop !== 0 || hit.row > 0);
  const key = usable ? `${hit.stop}:${hit.row}` : "";
  if (key === hoverKey) return;
  hoverKey = key;
  if (usable) sound.play("tick");
  city.setHover(usable ? hit.stop : -1, usable ? hit.row : -1);
  html.classList.toggle("is-pointing", !!usable);
}, { passive: true });
document.querySelector(".menu").addEventListener("click", () => introDone && openPanel(0, "route"));

/* ───────────── Intro ───────────── */
const INTRO_SECONDS = 5.2;
let intro = reducedMotion ? 1 : 0;
let introDone = false;
let started = false;     // the visitor has walked through the loader

function finishIntro() {
  if (introDone) return;
  introDone = true;
  html.classList.remove("is-intro");
  html.classList.add("is-ready");
  lenis?.start();
}

document.getElementById("skip").addEventListener("click", () => { intro = 1; finishIntro(); });

/* ───────────── Loop state ───────────── */
let last = performance.now();
const t0 = last;
let sy = 0;            // smoothed scroll, in px
let stop = -1, atStop = false, chapter = -2;
let prevDive = 0;
const pt = {};
const copyEl = document.querySelector(".hero__copy");
let copyRect = copyEl.getBoundingClientRect();
addEventListener("resize", () => { copyRect = copyEl.getBoundingClientRect(); sizeTrack(); city?.resize(); });

addEventListener("keydown", (e) => {
  if (!started) return;
  if (!introDone && (e.key === "Escape" || e.key === "Enter" || e.key === " ")) { intro = 1; finishIntro(); return; }
  if (e.key === "Escape") closePanel();
  if (panelOpen) return;
  if (e.key === "Enter" && stop > 0 && atStop && !e.target.closest("button, a")) openPanel(stop);
  const onAve = scrollY >= scrollFor(0) - 2;
  const fwd = ["ArrowDown", "PageDown", " "].includes(e.key), back = ["ArrowUp", "PageUp"].includes(e.key);
  if (onAve && (fwd || back) && !e.target.closest("input, textarea")) {
    if (back && nearestStop() === 0) return;
    e.preventDefault();
    if (!paging) walkTo(nearestStop() + (fwd ? 1 : -1));
  }
});

const clamp01 = (x) => Math.min(1, Math.max(0, x));

function loop(now) {
  lenis?.raf(now);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const time = (now - t0) / 1000;

  if (!introDone && started) {
    intro = Math.min(1, intro + dt / INTRO_SECONDS);
    if (intro >= 1) finishIntro();
  }

  sy += (scrollY - sy) * (1 - Math.exp(-6 * dt));
  if (Math.abs(scrollY - sy) < 0.5) sy = scrollY;
  const dive = clamp01(sy / (DIVE_VH * vh()));
  const ave = Math.min(LAST, Math.max(0, (sy - DIVE_VH * vh()) / (STOP_VH * vh())));

  if (city) {
    city.update(time, dt, intro, dive, ave);

    city.stops.forEach((p, i) => {
      city.project(p, pt);
      const el = labels[i];
      // keep the front screen clean: no tags over your name
      const overCopy = dive < 0.2 && pt.x < copyRect.right + 20 && pt.y > copyRect.top - 30;
      const show = pt.visible && introDone && pt.depth < 38 && !overCopy && pt.y > 90 && dive < 0.6 && !(i === 0 && dive > 0.25);
      el.style.transform = `translate3d(${pt.x}px, ${pt.y}px, 0)`;
      el.classList.toggle("is-on", show);
      el.style.setProperty("--fade", Math.max(0.35, 1 - pt.depth / 40).toFixed(2));
    });
  }

  html.style.setProperty("--dive", dive.toFixed(4));

  // which stop are we standing at?
  const onStreet = dive >= 0.9;
  const k = Math.round(ave);
  if (onStreet && k !== stop) { stop = k; renderRail(k); }
  if (!onStreet && stop !== -1) stop = -1;
  // sound: the dive, the landing, footsteps between stops, neon catching as you arrive
  const off = Math.abs(ave - k);
  sound.update(dt, {
    dive, panel: panelOpen, street: onStreet,
    walking: onStreet && off > 0.07,
  });
  if (dive > 0.04 && prevDive <= 0.04) sound.play("dive");
  prevDive = dive;
  const nowAt = onStreet && Math.abs(ave - k) < 0.12;
  if (nowAt !== atStop) atStop = nowAt;
  html.classList.toggle("is-street", onStreet);

  const ch = dive < 0.5 ? -1 : Math.round(ave);
  if (ch !== chapter) {
    chapter = ch;
    document.getElementById("chapNum").textContent = ch < 0 ? "00" : pad(ch);
    document.getElementById("chapName").textContent = ch < 0 ? "the city" : STOPS[ch].label;
  }

  requestAnimationFrame(loop);
}
/* ───────────── Sound toggle ───────────── */
const sndBtn = document.getElementById("snd");
function showSound() {
  sndBtn.setAttribute("aria-pressed", String(sound.enabled));
  sndBtn.querySelector(".snd__label").textContent = sound.enabled ? "sound on" : "sound off";
}
sndBtn.addEventListener("click", () => { sound.toggle(); showSound(); });
rail.addEventListener("pointerover", (e) => {
  const b = e.target.closest("button");
  if (b && !b.contains(e.relatedTarget)) sound.play("tick");
});

/* ───────────── Boot: build the city behind the loader, then let the visitor in ───────────── */
const loader = document.getElementById("loader");
const ldNum = document.getElementById("ldNum");
const ldStep = document.getElementById("ldStep");
let shown = 0, target = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(function tickLoader() {
  shown += (target - shown) * 0.09;
  if (target - shown < 0.4) shown = target;
  ldNum.textContent = String(Math.round(shown)).padStart(3, "0");
  loader.style.setProperty("--p", (shown / 100).toFixed(3));
  if (!started) setTimeout(tickLoader, 16);
})();
async function stage(pct, text) {
  target = pct;
  ldStep.innerHTML = `<span>›</span> ${text}`;
  await wait(reducedMotion ? 0 : 260);   // let it paint, and let each step be read
}

function enter(withSound) {
  if (started) return;
  started = true;
  if (withSound) sound.setEnabled(true);
  showSound();
  loader.classList.add("is-gone");
  setTimeout(() => loader.remove(), 1500);
  // the title reveal begins while the camera is still descending
  setTimeout(() => html.classList.add("is-title"), reducedMotion ? 0 : 2600);
  if (reducedMotion) finishIntro();
}
document.getElementById("ldSound").addEventListener("click", () => enter(true));
document.getElementById("ldSilent").addEventListener("click", () => enter(false));

async function boot() {
  await stage(6, "wiring the grid");
  await Promise.race([document.fonts?.ready, wait(2500)]);
  await stage(22, "setting the type");
  await stage(34, "raising the towers");
  try {
    city = createCity(document.getElementById("city"), { small, reducedMotion, stops: STOPS });
    if (import.meta.env.DEV) window.__city = city;
    await stage(58, "lighting the neon");
    await city.warmup();
    await stage(84, "letting it rain");
  } catch (err) {
    console.warn("WebGL unavailable — showing the static fallback.", err);
    html.classList.add("no-webgl");
    city = null;
  }
  await stage(100, "the city is ready");
  requestAnimationFrame(loop);
  while (shown < 100) await wait(50);
  loader.classList.add("is-ready");
  loader.querySelector(".loader__top span:last-child").textContent = "night city · ready";
  (sound.prefersOn() ? document.getElementById("ldSound") : document.getElementById("ldSilent")).focus({ preventScroll: true });
}
boot();
