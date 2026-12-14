// AirTech AI homepage: 90s-movie style wireframe drone deployment.
// Storyboard (one cycle, then repeats town to town):
//  1. fly over hilly terrain
//  2. settle on a cube in the middle of an old town, lid folds back
//  3. six red target markers pulse in the town
//  4. a large drone rises (antenna locked on a satellite) with six tethered small drones
//  5. small drones fly to their targets, tethers release halfway
//  6. each small drone lands and fades away
//  7. the large drone flies off over the horizon, camera moves on to the next town
// Plain canvas 2D with a tiny hand-rolled 3D projection. No libraries.
(function () {
  "use strict";
  const canvas = document.getElementById("scene");
  const ctx = canvas.getContext("2d");
  const statusEl = document.getElementById("status");
  const sectorEl = document.getElementById("sector");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const GREEN = "61, 255, 160";
  const CYAN = "0, 229, 255";
  const RED = "255, 70, 70";
  const DRONE = "228, 255, 250"; // near-white: the "live" objects

  // ---------- small math kit ----------
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const lerp = (a, b, t) => a + (b - a) * t;
  const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
  const ease = t => t * t * (3 - 2 * t);
  const easeIn = t => t * t * t;
  const smooth = (a, b, x) => ease(seg(x, a, b));
  function rng(seed) {
    let s = (seed * 2654435761) >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- canvas ----------
  let W = 0, H = 0, F = 1;
  let stars = [];
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    F = Math.min(H * 1.05, W * 1.25);
    const r = rng(7);
    stars = Array.from({ length: 70 }, () => [r() * W, r() * H * 0.35, r() * 0.35 + 0.1]);
  }

  // ---------- camera ----------
  const cam = { p: [0, 0, 0], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1] };
  function setCamera(pos, target) {
    cam.p = pos;
    cam.f = norm(sub(target, pos));
    cam.r = norm(cross([0, 1, 0], cam.f));
    cam.u = cross(cam.f, cam.r);
  }
  const NEAR = 0.2;
  function toCam(p) {
    const d = sub(p, cam.p);
    return [dot(d, cam.r), dot(d, cam.u), dot(d, cam.f)];
  }
  function toScreen(c) {
    return [W / 2 + (c[0] * F) / c[2], H / 2 - (c[1] * F) / c[2]];
  }
  const fog = z => clamp(1 - (z - 30) / 60, 0, 1);

  // add a world-space segment to the current path, clipped at the near plane
  function segTo(a, b) {
    let ca = toCam(a), cb = toCam(b);
    if (ca[2] < NEAR && cb[2] < NEAR) return;
    if (ca[2] < NEAR) ca = lerp3(ca, cb, (NEAR - ca[2]) / (cb[2] - ca[2]));
    else if (cb[2] < NEAR) cb = lerp3(cb, ca, (NEAR - cb[2]) / (ca[2] - cb[2]));
    const sa = toScreen(ca), sb = toScreen(cb);
    ctx.moveTo(sa[0], sa[1]);
    ctx.lineTo(sb[0], sb[1]);
  }
  function depthAlpha(p) { return fog(toCam(p)[2]); }

  function stroke(rgb, alpha, width) {
    if (alpha <= 0.003) return;
    ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
    ctx.lineWidth = width || 1;
    ctx.stroke();
  }

  function drawEdges(verts, edges, rgb, alpha, width) {
    ctx.beginPath();
    for (const [a, b] of edges) segTo(verts[a], verts[b]);
    stroke(rgb, alpha, width);
  }

  // a circle lying in the plane spanned by unit vectors e1, e2
  function circlePath(center, radius, e1, e2, n) {
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const p = add(center, add(mul(e1, Math.cos(a) * radius), mul(e2, Math.sin(a) * radius)));
      if (prev) segTo(prev, p);
      prev = p;
    }
  }

  // ---------- world layout ----------
  const SPACING = 90;
  const townCenter = k => [Math.sin(k * 1.7) * 12, 0, k * SPACING];

  function hills(x, z) {
    return (
      Math.sin(x * 0.21 + z * 0.13) * 1.6 +
      Math.sin(z * 0.29 - x * 0.17) * 1.2 +
      Math.sin(x * 0.53 + z * 0.41) * 0.5 +
      1.9
    );
  }
  function height(x, z) {
    const k = Math.round(z / SPACING);
    const c = townCenter(k);
    const d = Math.hypot(x - c[0], z - c[2]);
    return hills(x, z) * smooth(13, 24, d);
  }

  // towns are generated once per index and cached
  const towns = new Map();
  function getTown(k) {
    if (towns.has(k)) return towns.get(k);
    const r = rng(k + 11);
    const c = townCenter(k);
    const lots = [];
    const step = 2.7;
    for (let gx = -4; gx <= 4; gx++) {
      for (let gz = -4; gz <= 4; gz++) {
        const lx = gx * step + (r() - 0.5) * 0.5;
        const lz = gz * step + (r() - 0.5) * 0.5;
        const d = Math.hypot(lx, lz);
        if (d < 3.4 || d > 11.5) continue;
        lots.push({ x: lx, z: lz, d, ang: Math.atan2(lz, lx) });
      }
    }
    // six landing targets on open lots, one per 60 degree sector
    const targets = [];
    for (let s = 0; s < 6; s++) {
      const lo = -Math.PI + (s * Math.PI) / 3;
      const pool = lots.filter(l => !l.target && l.d > 4.5 && l.d < 9 && l.ang >= lo && l.ang < lo + Math.PI / 3);
      if (!pool.length) continue;
      const pick = pool[Math.floor(r() * pool.length)];
      pick.target = true;
      targets.push([c[0] + pick.x, 0, c[2] + pick.z]);
    }
    // buildings on the remaining lots
    const buildings = [];
    let church = false;
    for (const l of lots) {
      if (l.target || r() < 0.18) continue;
      const w = 1.1 + r() * 0.9, dpt = 1.1 + r() * 0.9;
      let h = 0.9 + r() * 1.4;
      let kind = "house";
      if (!church && l.d > 5 && l.d < 7.5 && r() < 0.35) { kind = "church"; h = 3.2; church = true; }
      buildings.push({ x: c[0] + l.x, z: c[2] + l.z, w, d: dpt, h, ridgeX: r() < 0.5, kind });
    }
    const town = { k, c, targets, buildings };
    towns.set(k, town);
    if (towns.size > 6) towns.delete(Math.min(...towns.keys()));
    return town;
  }

  // ---------- timeline (seconds within one cycle) ----------
  const T = {
    flyEnd: 8,
    settleEnd: 10.5,
    lidStart: 9.6, lidEnd: 11.2,
    markStart: 11.2,
    riseStart: 12.2, riseEnd: 15,
    emerge: i => 12.9 + i * 0.25,
    depart: slot => (slot === 0 ? 18.2 : 20.6 + slot * 0.45),
    travel: 3.6,
    descend: 1.2,
    fade: 1.8,
    zoomIn: 2.4, zoomOut: 2.6,
    closeIn: [10.6, 12.6], closeOut: [16.4, 18.4],
    leaveStart: 30, leaveEnd: 35.2,
    cycle: 36.6,
  };
  // whole animation runs slower than "story time" for a more cinematic pace
  const SPEED = 0.62;
  const landAt = slot => T.depart(slot) + T.travel;

  const restPos = c => add(c, [0, 10, -25]);
  const restLook = c => add(c, [0, 1.5, 0]);
  const approachPos = c => add(c, [0, 12.5, -34]);
  const leaveDest = c => add(c, [0, 10, 85]);
  const satPos = c => add(c, [-14, 15.5, 58]);

  // ---------- terrain ----------
  const CELL = 2.5;
  function drawTerrain() {
    const cx = Math.floor(cam.p[0] / CELL) * CELL;
    const cz = Math.floor(cam.p[2] / CELL) * CELL;
    const nx = 41, nz = 40;
    const x0 = cx - 20 * CELL, z0 = cz - 2 * CELL;
    const grid = [];
    for (let j = 0; j < nz; j++) {
      const row = [];
      const z = z0 + j * CELL;
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * CELL;
        row.push([x, height(x, z), z]);
      }
      grid.push(row);
    }
    // bucket segments by fog level to keep stroke calls low
    const buckets = Array.from({ length: 9 }, () => []);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const p = grid[j][i];
        const a = fog(toCam(p)[2]);
        if (a <= 0) continue;
        const b = Math.round(a * 8);
        if (i + 1 < nx) buckets[b].push(p, grid[j][i + 1]);
        if (j + 1 < nz) buckets[b].push(p, grid[j + 1][i]);
      }
    }
    for (let b = 1; b < 9; b++) {
      const list = buckets[b];
      if (!list.length) continue;
      ctx.beginPath();
      for (let s = 0; s < list.length; s += 2) segTo(list[s], list[s + 1]);
      stroke(GREEN, (b / 8) * 0.42, 1);
    }
  }

  // ---------- town ----------
  function drawBuilding(b) {
    const hw = b.w / 2, hd = b.d / 2, y = b.h;
    const roof = b.kind === "church" ? 0.9 : 0.6;
    const v = [
      [b.x - hw, 0, b.z - hd], [b.x + hw, 0, b.z - hd], [b.x + hw, 0, b.z + hd], [b.x - hw, 0, b.z + hd],
      [b.x - hw, y, b.z - hd], [b.x + hw, y, b.z - hd], [b.x + hw, y, b.z + hd], [b.x - hw, y, b.z + hd],
    ];
    const e = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
    if (b.kind === "church") {
      // pyramid steeple
      v.push([b.x, y + roof * 2.2, b.z]);
      e.push([4, 8], [5, 8], [6, 8], [7, 8]);
    } else if (b.ridgeX) {
      v.push([b.x - hw, y + roof, b.z], [b.x + hw, y + roof, b.z]);
      e.push([8, 9], [4, 8], [7, 8], [5, 9], [6, 9]);
    } else {
      v.push([b.x, y + roof, b.z - hd], [b.x, y + roof, b.z + hd]);
      e.push([8, 9], [4, 8], [5, 8], [7, 9], [6, 9]);
    }
    drawEdges(v, e, GREEN, depthAlpha([b.x, 0, b.z]) * 0.75, 1);
  }

  // Delivery van parked in the town square. The cargo roof hatch is
  // hinged on its far edge and folds back to launch the drones.
  const VAN_YAW = 0.35;
  const HATCH = { x0: -1.4, x1: 0.3, z: 0.55, y: 1.5 };
  const vanLaunch = c => add(c, rotY([(HATCH.x0 + HATCH.x1) / 2, 1.3, 0], VAN_YAW));
  function drawVan(c, lidAngle) {
    const W2 = 0.62;
    const P = (x, y, z) => add(c, rotY([x, y, z], VAN_YAW));
    // side profile (x forward, y up), extruded across z
    const prof = [[-1.55, 0.35], [1.5, 0.35], [1.5, 0.85], [1.1, 0.97], [0.62, 1.5], [-1.55, 1.5]];
    const a = depthAlpha(c);
    ctx.beginPath();
    for (const z of [-W2, W2]) {
      for (let i = 0; i < prof.length; i++) {
        const [x1, y1] = prof[i], [x2, y2] = prof[(i + 1) % prof.length];
        segTo(P(x1, y1, z), P(x2, y2, z));
      }
    }
    for (const [x, y] of prof) segTo(P(x, y, -W2), P(x, y, W2));
    // cab door, side window, cargo door seams, bumper
    for (const z of [-W2, W2]) {
      segTo(P(0.55, 0.38, z), P(0.55, 1.47, z));
      segTo(P(0.62, 0.98, z), P(1.05, 0.98, z));
      segTo(P(-0.35, 0.38, z), P(-0.35, 1.47, z));
      segTo(P(-1.55, 0.55, z), P(1.5, 0.55, z));
    }
    segTo(P(-1.55, 0.38, 0), P(-1.55, 1.47, 0));
    stroke(GREEN, a, 1.4);
    // headlights
    ctx.beginPath();
    for (const z of [-0.42, 0.42]) {
      segTo(P(1.5, 0.66, z - 0.12), P(1.5, 0.66, z + 0.12));
      segTo(P(1.5, 0.76, z - 0.12), P(1.5, 0.76, z + 0.12));
    }
    stroke(CYAN, a * 0.9, 1.2);
    // wheels
    const ex = rotY([1, 0, 0], VAN_YAW);
    ctx.beginPath();
    for (const x of [-1.0, 0.95]) for (const z of [-W2 - 0.02, W2 + 0.02]) {
      circlePath(P(x, 0.32, z), 0.3, ex, [0, 1, 0], 14);
      circlePath(P(x, 0.32, z), 0.12, ex, [0, 1, 0], 8);
    }
    stroke(GREEN, a, 1.2);
    // hatch opening on the roof
    const { x0, x1, z: hz, y } = HATCH;
    ctx.beginPath();
    segTo(P(x0, y, -hz), P(x1, y, -hz)); segTo(P(x1, y, -hz), P(x1, y, hz));
    segTo(P(x1, y, hz), P(x0, y, hz)); segTo(P(x0, y, hz), P(x0, y, -hz));
    stroke(GREEN, a * 0.7, 1);
    // hatch lid, hinged along the far edge (z = +hz)
    const lid = [[x0, -hz], [x1, -hz], [x1, hz], [x0, hz], [x0 + 0.2, -hz + 0.15], [x1 - 0.2, -hz + 0.15], [x1 - 0.2, hz - 0.15], [x0 + 0.2, hz - 0.15]]
      .map(([x, z]) => {
        const dz = z - hz;
        return P(x, y + 0.02 - dz * Math.sin(lidAngle), hz + dz * Math.cos(lidAngle));
      });
    drawEdges(lid, [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4]], CYAN, a, 1.4);
  }

  function drawTarget(p, t, alpha) {
    if (alpha <= 0) return;
    const ex = [1, 0, 0], ez = [0, 0, 1];
    const base = add(p, [0, 0.02, 0]);
    ctx.beginPath();
    circlePath(base, 0.55, ex, ez, 20);
    stroke(RED, alpha * 0.95, 1.6);
    ctx.beginPath();
    circlePath(base, 0.18, ex, ez, 10);
    stroke(RED, alpha * 0.95, 1.2);
    for (let k = 0; k < 2; k++) {
      const ph = (t * 0.9 + k * 0.5) % 1;
      ctx.beginPath();
      circlePath(base, 0.55 + ph * 1.1, ex, ez, 24);
      stroke(RED, alpha * (1 - ph) * 0.8, 1);
    }
  }

  // ---------- drones ----------
  function rotY(p, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
  }

  function drawRotor(center, radius, spin, rgb, alpha) {
    ctx.beginPath();
    circlePath(center, radius, [1, 0, 0], [0, 0, 1], 12);
    const b1 = [Math.cos(spin) * radius, 0, Math.sin(spin) * radius];
    segTo(add(center, b1), sub(center, b1));
    stroke(rgb, alpha, 1);
  }

  function drawMother(pos, yaw, t, alpha, sat) {
    if (alpha <= 0) return;
    const ring = (r, y) => Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      return add(pos, rotY([Math.cos(a) * r, y, Math.sin(a) * r], yaw));
    });
    const lo = ring(0.45, 0), hi = ring(0.38, 0.2), bot = ring(0.25, -0.12);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      segTo(lo[i], lo[j]); segTo(hi[i], hi[j]); segTo(bot[i], bot[j]);
      segTo(lo[i], hi[i]); segTo(lo[i], bot[i]);
    }
    // arms and skids
    const tips = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const tip = add(pos, rotY([Math.cos(a) * 1.05, 0.12, Math.sin(a) * 1.05], yaw));
      segTo(add(pos, rotY([Math.cos(a) * 0.42, 0.1, Math.sin(a) * 0.42], yaw)), tip);
      tips.push(tip);
    }
    for (const sx of [-0.3, 0.3]) {
      const a1 = add(pos, rotY([sx, -0.45, -0.45], yaw)), a2 = add(pos, rotY([sx, -0.45, 0.45], yaw));
      segTo(a1, a2);
      segTo(add(pos, rotY([sx, -0.12, -0.2], yaw)), a1);
      segTo(add(pos, rotY([sx, -0.12, 0.2], yaw)), a2);
    }
    stroke(DRONE, alpha, 1.4);
    tips.forEach((tip, i) => drawRotor(add(tip, [0, 0.06, 0]), 0.4, t * 25 + i, DRONE, alpha * 0.8));

    // mast + directional dish aimed at the satellite
    const mastTop = add(pos, [0, 0.62, 0]);
    const dir = norm(sub(sat, mastTop));
    const e1 = norm(cross(dir, [0, 1, 0]));
    const e2 = cross(e1, dir);
    const rimC = add(mastTop, mul(dir, 0.05));
    const apex = add(mastTop, mul(dir, 0.3));
    ctx.beginPath();
    segTo(add(pos, [0, 0.2, 0]), mastTop);
    circlePath(rimC, 0.2, e1, e2, 10);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      segTo(add(rimC, add(mul(e1, Math.cos(a) * 0.2), mul(e2, Math.sin(a) * 0.2))), apex);
    }
    stroke(CYAN, alpha, 1.2);
    return { tether: add(pos, [0, -0.15, 0]), apex };
  }

  function drawSmall(pos, yaw, t, alpha) {
    if (alpha <= 0) return;
    const v = [[-0.12, 0, -0.12], [0.12, 0, -0.12], [0.12, 0, 0.12], [-0.12, 0, 0.12], [0, 0.08, 0], [0, -0.1, 0]]
      .map(p => add(pos, rotY(p, yaw)));
    ctx.beginPath();
    segTo(v[0], v[1]); segTo(v[1], v[2]); segTo(v[2], v[3]); segTo(v[3], v[0]);
    for (let i = 0; i < 4; i++) { segTo(v[i], v[4]); segTo(v[i], v[5]); }
    const tips = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const tip = add(pos, rotY([Math.cos(a) * 0.36, 0.03, Math.sin(a) * 0.36], yaw));
      segTo(add(pos, rotY([Math.cos(a) * 0.15, 0, Math.sin(a) * 0.15], yaw)), tip);
      tips.push(tip);
    }
    stroke(DRONE, alpha, 1.2);
    tips.forEach((tip, i) => drawRotor(tip, 0.15, t * 30 + i, DRONE, alpha * 0.75));
  }

  function drawSatellite(p, t) {
    const proj = toCam(p);
    if (proj[2] < NEAR) return;
    const s = 1.2;
    const body = [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5],
      [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]]
      .map(q => add(p, mul(rotY(q, t * 0.15), s)));
    drawEdges(body, [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]], CYAN, 0.8, 1.2);
    for (const side of [-1, 1]) {
      const q = [[0.6, -0.35, 0], [2.6, -0.35, 0], [2.6, 0.35, 0], [0.6, 0.35, 0], [1.6, -0.35, 0], [1.6, 0.35, 0]]
        .map(([x, y, z]) => add(p, mul(rotY([x * side, y, z], t * 0.15), s)));
      drawEdges(q, [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5]], CYAN, 0.6, 1);
    }
  }

  // ---------- one cycle ----------
  let lastStatus = "";
  function setStatus(text) {
    if (text === lastStatus || !statusEl) return;
    lastStatus = text;
    statusEl.textContent = text;
  }

  function drawTown(town, lt, active) {
    for (const b of town.buildings) drawBuilding(b);
    const lid = active ? 2.05 * ease(seg(lt, T.lidStart, T.lidEnd)) : 2.05;
    drawVan(town.c, lid);
  }

  // the drone the camera rides along with: the one heading deepest into town
  function followIndex(town) {
    let best = 0;
    town.targets.forEach((t, i) => { if (t[2] > town.targets[best][2]) best = i; });
    return best;
  }
  // departure order: the followed drone leaves first, the rest after it
  function slotOf(town, i) {
    const f = followIndex(town);
    if (i === f) return 0;
    return i < f ? i + 1 : i;
  }

  function motherState(c, lt, time) {
    if (lt < T.riseStart) return null;
    const hover = add(c, [0, 5 + Math.sin(time * 1.3) * 0.12, 0]);
    let pos = lerp3(vanLaunch(c), hover, ease(seg(lt, T.riseStart, T.riseEnd)));
    pos = lerp3(pos, leaveDest(c), easeIn(seg(lt, T.leaveStart, T.leaveEnd)));
    return pos;
  }

  function smallState(town, i, lt, mPos) {
    const c = town.c, tgt = town.targets[i];
    const em = T.emerge(i);
    if (!mPos || lt < em) return null;
    const a = (i / 6) * Math.PI * 2;
    const ring = [Math.cos(a) * 1.5, -1.4, Math.sin(a) * 1.5];
    const slot = slotOf(town, i);
    const dep = T.depart(slot), land = dep + T.travel;
    const hoverPt = add(tgt, [0, 2.2, 0]);
    let p;
    if (lt < dep) {
      p = lerp3(vanLaunch(c), add(mPos, ring), ease(seg(lt, em, em + 1.8)));
    } else if (lt < land) {
      const s = ease(seg(lt, dep, land));
      p = lerp3(add(add(c, [0, 5, 0]), ring), hoverPt, s);
      p[1] += Math.sin(Math.PI * s) * 1.3;
    } else {
      p = lerp3(hoverPt, add(tgt, [0, 0.12, 0]), ease(seg(lt, land, land + T.descend)));
    }
    return { p, dep, land, release: dep + T.travel * 0.5, gone: land + T.descend + T.fade };
  }

  // ---------- ops log: movie-style readout of what the drones are doing ----------
  const logEl = document.getElementById("log");
  const LOG_MAX = 12;
  const hex = n => "0x" + ((n * 2654435761) >>> 0).toString(16).slice(0, 4).toUpperCase();
  function cycleEvents(town, k) {
    const sec = String(k).padStart(3, "0");
    const site = `site_${sec}`;
    const ev = [
      [0.2, `> route.plot -> ${site}`],
      [1.6, `  terrain.scan --lidar ${hex(k)}`],
      [4.2, `  ticket ${hex(k + 9)} ... assigned`],
      [8.0, `> ${site}.onsite ... LOCK`],
      [9.6, `  van.hatch.open()`],
      [11.2, `> endpoints.discover ... 6 found`],
      [12.2, `  relay.spinup ... rotors nominal`],
      [13.6, `  relay.dish -> sat AT-${(k % 7) + 1} ... link clear`],
      [14.4, `  sat.cloud.sync ... ok`],
      [15.0, `  relay.pwr.share -> units[6] ... ok`],
      [16.0, `> relay.mesh.up ... 6 nodes`],
      [T.leaveStart - 3.4, `  ${site}: backup verified ... secured`],
      [T.leaveStart - 2.2, `> ${site}: 6/6 endpoints healthy`],
      [T.leaveStart, `> relay.relocate -> site_${String(k + 1).padStart(3, "0")}`],
      [T.leaveEnd, `  ticket ${hex(k + 9)} ... closed`],
    ];
    town.targets.forEach((_, i) => {
      const u = `unit_${String(i + 1).padStart(2, "0")}`;
      const ep = `endpoint_${String(i + 1).padStart(2, "0")}`;
      const slot = slotOf(town, i);
      const dep = T.depart(slot), land = dep + T.travel;
      ev.push([T.emerge(i) + 0.4, `  ${u}.tether.attach ... pwr+ctl`]);
      ev.push([dep, `> ${u}.deploy pkg -> ${ep}`]);
      ev.push([dep + T.travel * 0.5, `  ${u}.tether.release ... on battery`]);
      ev.push([land + T.descend, `  ${ep} ... installed`]);
      ev.push([land + T.descend + T.fade, `  ${u}.recall ... dark`]);
    });
    return ev.sort((a, b) => a[0] - b[0]);
  }
  let logCycle = -1, logEvents = [], logPrev = null;
  function logLine(text) {
    if (!logEl) return;
    const line = document.createElement("div");
    if (text.startsWith(">")) line.className = "hi";
    logEl.appendChild(line);
    while (logEl.children.length > LOG_MAX) logEl.removeChild(logEl.firstChild);
    let n = 0;
    const type = () => {
      n += 2;
      line.textContent = text.slice(0, n);
      if (n < text.length) setTimeout(type, 16);
    };
    type();
  }
  function updateLog(town, k, lt) {
    if (k !== logCycle) {
      logCycle = k;
      logEvents = cycleEvents(town, k);
      if (logPrev === null) { logPrev = lt; return; } // first frame: don't replay the past
      logPrev = -1;
    }
    for (const [t, text] of logEvents) if (t > logPrev && t <= lt) logLine(text);
    logPrev = lt;
  }

  function render(time) {
    const k = Math.floor(time / T.cycle) + 1;
    const lt = time - (k - 1) * T.cycle;
    const town = getTown(k);
    const prev = getTown(k - 1);
    const c = town.c, pc = prev.c;

    const mPos = motherState(c, lt, time);
    const smalls = town.targets.map((_, i) => smallState(town, i, lt, mPos));

    // overview camera path
    let pos, look;
    if (lt < T.flyEnd) {
      const s = ease(lt / T.flyEnd);
      pos = lerp3(restPos(pc), approachPos(c), s);
      pos[1] += Math.sin(Math.PI * s) * 3;
      look = lerp3(add(pc, [0, 8, 60]), restLook(c), ease(seg(lt, 0, T.flyEnd)));
    } else if (lt < T.settleEnd) {
      pos = lerp3(approachPos(c), restPos(c), ease(seg(lt, T.flyEnd, T.settleEnd)));
      look = restLook(c);
    } else {
      pos = restPos(c);
      look = lerp3(restLook(c), add(c, [0, 8, 60]), ease(seg(lt, T.leaveStart, T.leaveStart + 3)));
    }

    // launch close-up: push in on the van as the hatch opens and the drones
    // climb out, tilting up with the large drone; hands straight to the chase
    {
      const w = ease(seg(lt, T.closeIn[0], T.closeIn[1])) * (1 - ease(seg(lt, T.closeOut[0], T.closeOut[1])));
      if (w > 0) {
        const lift = mPos ? Math.max(0, mPos[1] - 1.3) : 0;
        const closePos = add(c, [1.8, 2.4 + lift * 0.3, -7.6]);
        const closeLook = add(vanLaunch(c), [0, 0.2 + lift * 0.62, 0]);
        pos = lerp3(pos, closePos, w);
        look = lerp3(look, closeLook, w);
      }
    }

    // chase camera: glide in on one drone as it sets off, ride along while it
    // is tethered, then pull back out to the overview once the tether lets go
    const fi = followIndex(town), fs = smalls[fi];
    if (fs) {
      const w = ease(seg(lt, fs.dep - T.zoomIn, fs.dep)) * (1 - ease(seg(lt, fs.release, fs.release + T.zoomOut)));
      if (w > 0) {
        const a = (fi / 6) * Math.PI * 2;
        const from = add(add(c, [0, 5, 0]), [Math.cos(a) * 1.5, -1.4, Math.sin(a) * 1.5]);
        const dir = norm([town.targets[fi][0] - from[0], 0, town.targets[fi][2] - from[2]]);
        const side = cross([0, 1, 0], dir);
        const chasePos = add(fs.p, add(add(mul(dir, -2.4), mul(side, 0.8)), [0, 0.85, 0]));
        const chaseLook = add(fs.p, add(mul(dir, 0.8), [0, -0.1, 0]));
        pos = lerp3(pos, chasePos, w);
        look = lerp3(look, chaseLook, w);
      }
    }
    pos = add(pos, [parallax.x * 1.5, -parallax.y * 0.8, 0]);
    setCamera(pos, look);

    ctx.fillStyle = "#020403";
    ctx.fillRect(0, 0, W, H);
    for (const [x, y, a] of stars) {
      ctx.fillStyle = `rgba(${GREEN}, ${a})`;
      ctx.fillRect(x, y, 1.2, 1.2);
    }

    drawTerrain();
    drawTown(prev, lt, false);
    drawTown(town, lt, true);

    const sat = lerp3(satPos(pc), satPos(c), ease(seg(lt, 0, T.settleEnd)));
    drawSatellite(sat, time);

    // targets
    town.targets.forEach((p, i) => {
      const on = seg(lt, T.markStart + i * 0.15, T.markStart + i * 0.15 + 0.4);
      const sl = T.depart(slotOf(town, i)) + T.travel;
      const off = 1 - seg(lt, sl + T.descend, sl + T.descend + T.fade);
      drawTarget(p, time + i * 0.17, on * off * depthAlpha(p));
    });

    // large drone
    let rig = null, mAlpha = 0;
    if (mPos) {
      mAlpha = depthAlpha(mPos) * seg(lt, T.riseStart, T.riseStart + 0.7) * (1 - seg(lt, T.leaveEnd - 1, T.leaveEnd));
      if (mAlpha > 0) {
        rig = drawMother(mPos, time * 0.25, time, mAlpha, sat);
        if (lt > T.riseEnd - 1) {
          ctx.save();
          ctx.setLineDash([6, 8]);
          ctx.lineDashOffset = -time * 40;
          ctx.beginPath();
          segTo(rig.apex, sat);
          stroke(CYAN, 0.55 * mAlpha * seg(lt, T.riseEnd - 1, T.riseEnd), 1);
          ctx.restore();
        }
      }
    }

    // small drones
    let landed = 0;
    smalls.forEach((st, i) => {
      if (!st) return;
      const p = st.p;
      if (lt >= st.land + T.descend) landed++;
      const alpha = depthAlpha(p) * (1 - seg(lt, st.land + T.descend, st.gone));
      drawSmall(p, time * 0.4 + i, time, alpha);

      // tether: attached until halfway to target, then released and reeled in
      if (rig) {
        if (lt < st.release) {
          ctx.beginPath();
          segTo(rig.tether, add(p, [0, 0.08, 0]));
          stroke(DRONE, 0.7 * mAlpha * alpha, 1.1);
        } else {
          const u = seg(lt, st.release, st.release + 0.9);
          if (u < 1) {
            ctx.beginPath();
            segTo(rig.tether, lerp3(rig.tether, p, (1 - u) * 0.5));
            stroke(DRONE, 0.55 * mAlpha * (1 - u), 1);
          }
        }
      }
    });

    updateLog(town, k, lt);

    // HUD + status
    drawHUD(time, k);
    if (lt < T.flyEnd) setStatus("In transit");
    else if (lt < T.markStart) setStatus("Site acquired");
    else if (lt < T.riseStart) setStatus("Endpoints found");
    else if (lt < T.depart(0)) setStatus("Deploying");
    else if (landed < 6) setStatus("Deploying " + landed + "/6");
    else if (lt < T.leaveStart) setStatus("Deployed 6/6");
    else setStatus("Relocating");
    if (sectorEl) sectorEl.textContent = "Sector " + String(k).padStart(3, "0");
  }

  function drawHUD(time, k) {
    ctx.strokeStyle = `rgba(${GREEN}, 0.5)`;
    ctx.lineWidth = 1;
    const m = 22, L = 26;
    ctx.beginPath();
    [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]].forEach(([x, y, sx, sy]) => {
      ctx.moveTo(x + sx * L, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + sy * L);
    });
    for (let i = 0; i < 20; i++) {
      const y = H * 0.25 + i * ((H * 0.5) / 19);
      const len = i % 5 === 0 ? 14 : 7;
      ctx.moveTo(W - m, y);
      ctx.lineTo(W - m - len, y);
    }
    ctx.stroke();
    ctx.font = "11px 'Share Tech Mono', monospace";
    ctx.fillStyle = `rgba(${GREEN}, 0.7)`;
    ctx.textAlign = "right";
    ctx.fillText("ALT " + cam.p[1].toFixed(1).padStart(5, "0"), W - m - 20, H * 0.25 - 10);
    ctx.fillText("T+" + time.toFixed(2), W - m - 20, H * 0.25 - 26);
    ctx.textAlign = "left";
  }

  // ---------- loop ----------
  const parallax = { x: 0, y: 0, tx: 0, ty: 0 };
  window.addEventListener("pointermove", e => {
    parallax.tx = e.clientX / W - 0.5;
    parallax.ty = e.clientY / H - 0.5;
  });

  // ?t=SECONDS jumps to a point in the loop (handy for previews)
  const startOffset = parseFloat(new URLSearchParams(location.search).get("t")) || 0;
  const t0 = performance.now();
  function frame(now) {
    parallax.x += (parallax.tx - parallax.x) * 0.03;
    parallax.y += (parallax.ty - parallax.y) * 0.03;
    const time = reduceMotion ? 24 : startOffset + ((now - t0) / 1000) * SPEED;
    render(time);
    if (!reduceMotion) requestAnimationFrame(frame);
  }

  window.addEventListener("resize", () => { resize(); if (reduceMotion) frame(0); });
  resize();
  requestAnimationFrame(frame);
})();
