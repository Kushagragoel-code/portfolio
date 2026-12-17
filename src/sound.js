/* ─────────────────────────────────────────────────────────────
   The city's sound — real field recordings (all CC0, see public/audio/CREDITS.md),
   mixed to be soft: everything passes a gentle low-pass and a soft compressor,
   nothing is sharp, thunder is far away.

   Beds (looped): rain heard from the rooftop, rain on the street, a little wind up high.
   Cues: the dive, footsteps while you walk, distant thunder. Panels muffle the street.
   Nothing loads or plays until the visitor chooses sound.
   ───────────────────────────────────────────────────────────── */

const KEY = "kg-sound";
const BASE = `${import.meta.env.BASE_URL}audio/`;
const FILES = {
  rainRoof: "rain-roof.mp3",
  rainStreet: "rain-street.mp3",
  wind: "wind.mp3",
  steps: "steps.mp3",
  thunder1: "thunder-1.mp3",
  thunder2: "thunder-2.mp3",
};
const BEDS = ["rainRoof", "rainStreet", "wind"];

export function createSound() {
  let ctx = null, master, muffle, bus;
  const buf = {};
  const beds = {};
  let enabled = false, loading = null;
  let thunderTimer = 25, thunderFlip = 0;
  let stepsVoice = null;
  const state = { dive: 0, panel: false, street: false };

  const savePref = (v) => { try { localStorage.setItem(KEY, v ? "on" : "off"); } catch {} };
  const now = () => ctx.currentTime;
  const to = (param, v, tc = 0.5) => param.setTargetAtTime(v, now(), tc);

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0;
    // the softening: roll off the hiss and the bite, then a gentle compressor so nothing jumps out
    const lowcut = ctx.createBiquadFilter(); lowcut.type = "highpass"; lowcut.frequency.value = 45;
    const soften = ctx.createBiquadFilter(); soften.type = "lowpass"; soften.frequency.value = 8500; soften.Q.value = 0.5;
    muffle = ctx.createBiquadFilter(); muffle.type = "lowpass"; muffle.frequency.value = 20000; muffle.Q.value = 0.4;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -24; comp.knee.value = 18; comp.ratio.value = 2.5; comp.attack.value = 0.02; comp.release.value = 0.4;
    bus = ctx.createGain();
    bus.connect(lowcut); lowcut.connect(soften); soften.connect(muffle); muffle.connect(comp); comp.connect(master);
    master.connect(ctx.destination);

    document.addEventListener("visibilitychange", () => {
      if (!ctx) return;
      if (document.hidden) ctx.suspend(); else if (enabled) ctx.resume();
    });
  }

  function load() {
    if (loading) return loading;
    loading = Promise.all(Object.entries(FILES).map(async ([k, f]) => {
      try {
        const res = await fetch(BASE + f);
        if (!res.ok) throw new Error(res.status);
        buf[k] = await ctx.decodeAudioData(await res.arrayBuffer());
        if (BEDS.includes(k)) startBed(k);
      } catch (e) { console.warn("sound: couldn't load", f, e); }
    }));
    return loading;
  }

  // a looping bed through its own gain (and optional filter)
  function startBed(k) {
    const src = ctx.createBufferSource();
    src.buffer = buf[k]; src.loop = true;
    const g = ctx.createGain(); g.gain.value = 0;
    let head = src;
    if (k === "wind") {
      const f = ctx.createBiquadFilter(); f.type = "lowpass";
      f.frequency.value = 1100; f.Q.value = 0.5;
      src.connect(f); head = f;
    } else {
      // soft rain: take the hiss off the top, keep the rounded patter underneath
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass";
      lp.frequency.value = k === "rainRoof" ? 2400 : 2800; lp.Q.value = 0.4;
      const shelf = ctx.createBiquadFilter(); shelf.type = "highshelf";
      shelf.frequency.value = 1500; shelf.gain.value = -6;
      const body = ctx.createBiquadFilter(); body.type = "lowshelf";
      body.frequency.value = 300; body.gain.value = 3;
      src.connect(lp); lp.connect(shelf); shelf.connect(body); head = body;
    }
    head.connect(g); g.connect(bus);
    src.start(0, Math.random() * buf[k].duration);
    beds[k] = g;
    applyBeds(1.5);
  }

  function applyBeds(tc = 0.6) {
    if (!ctx) return;
    const d = Math.min(1, state.dive);
    const inside = state.panel ? 0.5 : 1;
    const roof = 1 - Math.min(1, d / 0.7);
    // rain is a soft background — present, never in front
    beds.rainRoof && to(beds.rainRoof.gain, (0.06 + 0.12 * roof) * inside, tc);
    beds.rainStreet && to(beds.rainStreet.gain, (0.025 + 0.15 * d) * inside, tc);
    beds.wind && to(beds.wind.gain, 0.08 * roof * inside, tc);
    to(muffle.frequency, state.panel ? 1100 : 20000, 0.25);
  }

  /* one-shot from a recording, with its own soft envelope */
  function play(k, { gain = 0.3, rate = 1, offset = 0, dur, fadeIn = 0.04, fadeOut = 0.3, pan = 0, panTo, lowpass } = {}) {
    const b = buf[k];
    if (!b) return null;
    const t = now();
    offset = Math.min(offset, Math.max(0, b.duration - 0.5));
    const len = Math.min(dur ?? Infinity, (b.duration - offset) / rate);
    const src = ctx.createBufferSource(); src.buffer = b; src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(fadeIn, len / 2));
    g.gain.setValueAtTime(gain, t + Math.max(Math.min(fadeIn, len / 2), len - fadeOut));
    g.gain.linearRampToValueAtTime(0, t + len);
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    if (panTo !== undefined) { p.pan.setValueAtTime(pan, t); p.pan.linearRampToValueAtTime(panTo, t + len); }
    let head = src;
    if (lowpass) { const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = lowpass; f.Q.value = 0.5; src.connect(f); head = f; }
    head.connect(g); g.connect(p); p.connect(bus);
    src.start(t, offset);
    src.stop(t + len + 0.05);
    return { src, g };
  }

  const cues = {
    dive() { play("wind", { gain: 0.2, offset: 2, dur: 3.2, fadeIn: 1.0, fadeOut: 1.6, lowpass: 2000 }); },
    land() {},
    // footsteps: one soft stretch of the recording for each walk between stops
    walkStart() {
      if (stepsVoice) return;
      stepsVoice = play("steps", { gain: 0.4, offset: Math.random() * 2, dur: 6, fadeIn: 0.35, fadeOut: 0.6, lowpass: 3800 });
    },
    walkStop() {
      if (!stepsVoice) return;
      const v = stepsVoice; stepsVoice = null;
      v.g.gain.cancelScheduledValues(now());
      v.g.gain.setTargetAtTime(0, now(), 0.18);
      try { v.src.stop(now() + 1); } catch {}
    },
    thunder() {
      thunderFlip ^= 1;
      play(thunderFlip ? "thunder1" : "thunder2", { gain: 0.6, lowpass: 800, fadeIn: 0.8, fadeOut: 2.5, rate: 0.92 });
    },
    // a soft wooden "tock" for hovering: no clicks, no beeps
    tick() {
      const t = now();
      const o = ctx.createOscillator(); o.type = "sine";
      o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(380, t + 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.016, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      o.connect(g); g.connect(bus); o.start(t); o.stop(t + 0.15);
    },
  };

  function setEnabled(on) {
    enabled = on;
    savePref(on);
    if (on) {
      init();
      if (!ctx) { enabled = false; return false; }
      ctx.resume();
      load();
      applyBeds();
      master.gain.cancelScheduledValues(now());
      master.gain.setTargetAtTime(0.42, now(), 1.2);          // fade in slowly, and keep it low
    } else if (ctx) {
      cues.walkStop();
      master.gain.cancelScheduledValues(now());
      master.gain.setTargetAtTime(0, now(), 0.2);
      setTimeout(() => { if (!enabled) ctx.suspend(); }, 900);
    }
    return enabled;
  }

  return {
    get enabled() { return enabled; },
    get state() { return ctx?.state ?? "off"; },
    get loaded() { return Object.keys(buf).length; },
    prefersOn: () => localStorage.getItem(KEY) !== "off",
    setEnabled,
    toggle: () => setEnabled(!enabled),
    /** call every frame */
    update(dt, { dive, panel, street, walking = false }) {
      if (!enabled || !ctx) return;
      if (Math.abs(dive - state.dive) > 0.01 || panel !== state.panel) {
        state.dive = dive; state.panel = panel; applyBeds();
      }
      state.street = street;
      if (walking && !panel) cues.walkStart(); else cues.walkStop();
      thunderTimer -= dt;
      if (thunderTimer <= 0) { cues.thunder(); thunderTimer = 45 + Math.random() * 50; }
    },
    play(name) { if (enabled && ctx && cues[name]) cues[name](); },
  };
}
