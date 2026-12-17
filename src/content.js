/* ─────────────────────────────────────────────────────────────
   Everything the site says lives here. Edit this file, not the HTML.
   Links marked "#" are placeholders — swap in the real URLs.
   ───────────────────────────────────────────────────────────── */

export const LINKS = {
  email: "you@example.com",          // placeholder
  github: "#",
  linkedin: "#",
  resume: "#",
  leetcode: "#",
  codeforces: "#",
  codechef: "#",
};

export const PROJECTS = [
  {
    name: "ARENA_CLASH",
    line: "A multiplayer 3D fighting game that runs in the browser.",
    body: "Pick a character, drop into the arena and fight other players in real time — every character plays differently, and the whole thing holds 60fps in a browser tab.",
    tags: ["3D", "multiplayer", "real-time", "60fps"],
    links: [["play", "#"], ["code", "#"]],
  },
  {
    name: "RIDELINE",
    line: "A mini ride-hailing app, end to end.",
    body: "Request a ride, get matched with the nearest driver, and watch the trip move live on the map — rider app, driver app and the matching backend in between.",
    tags: ["full-stack", "real-time", "maps", "matching"],
    links: [["demo", "#"], ["code", "#"]],
  },
];

export const OPEN_SOURCE = {
  // add contributions as they're merged: { repo, what, link, state }
  items: [],
  slots: 3,
};

export const CP = [
  { site: "LeetCode", value: 300, suffix: "+", unit: "problems solved", link: "leetcode" },
  { site: "Codeforces", value: 150, suffix: "", unit: "problems solved", link: "codeforces" },
  { site: "CodeChef", value: 2, suffix: "★", unit: "rating", link: "codechef" },
];

// ⚠ a starting point — keep what you use, delete what you don't
export const STACK = [
  { group: "Languages", items: ["JavaScript", "TypeScript", "Python", "C++"] },
  { group: "Frontend", items: ["React", "HTML / CSS", "Three.js", "Vite"] },
  { group: "Backend", items: ["Node.js", "Express", "REST APIs", "WebSockets"] },
  { group: "Data", items: ["MongoDB", "PostgreSQL", "Redis"] },
  { group: "Tools", items: ["Git", "Linux", "Docker", "Postman"] },
];

/* The stops on the avenue, in order. 0 is the entrance, 5 is the last stop. */
export const STOPS = [
  { key: "entrance", label: "main avenue", title: "MAIN AVENUE" },
  { key: "projects", label: "projects", title: "PROJECTS", teaser: "Things I've built — a 3D multiplayer arena and a ride-hailing app.", cta: "enter" },
  { key: "opensource", label: "open source", title: "OPEN SOURCE", teaser: "Code in the open. Contributions land here as they're merged.", cta: "enter" },
  { key: "cp", label: "cp stats", title: "CP STATS", teaser: "450+ problems solved across LeetCode, Codeforces and CodeChef.", cta: "enter" },
  { key: "stack", label: "tech stack", title: "TECH STACK", teaser: "The tools I reach for, front to back.", cta: "enter" },
  { key: "contact", label: "last stop", title: "LAST STOP", teaser: "End of the line. Open to SDE internships — let's talk.", cta: "get in touch" },
];
