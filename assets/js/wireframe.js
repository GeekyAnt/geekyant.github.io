// AirTech AI homepage: 90s-movie style wireframe drone deployment.
// Storyboard (one continuous shot, repeating town to town):
//  1. side close-up of a van driving through a wireframe forest
//  2. camera pulls back as the van parks in the middle of an old town; roof hatch opens
//  3. six red target markers pulse in the town
//  4. a relay drone rises (dish locked on a satellite) with six tethered small drones
//  5. small drones fly to their targets, tethers release halfway
//  6. each small drone lands and fades away
//  7. the van drives on, the relay docks back inside while it moves, and the
//     camera settles into the same side close-up for the next town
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
  const AMBER = "255, 176, 0";    // an endpoint with a fault
  const OK = "110, 255, 140";     // fault patched
  const LIGHT = "255, 238, 190";  // windows coming online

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
  // the road runs straight from each town centre to the next
  function segDist(x, z, a, b) {
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const t = clamp(((x - a[0]) * dx + (z - a[2]) * dz) / (dx * dx + dz * dz), 0, 1);
    return Math.hypot(x - (a[0] + dx * t), z - (a[2] + dz * t));
  }
  function roadDist(x, z) {
    const k = Math.floor(z / SPACING);
    return Math.min(
      segDist(x, z, townCenter(k - 1), townCenter(k)),
      segDist(x, z, townCenter(k), townCenter(k + 1)),
      segDist(x, z, townCenter(k + 1), townCenter(k + 2))
    );
  }
  // every road between towns gets a feature: a river with a bridge, a tunnel
  // through a hill, or plain forest
  const featureOf = j => ((j % 3) + 3) % 3; // 0 river, 1 tunnel, 2 forest
  const BRIDGE_S = 0.59, TUNNEL_S = 0.4, TUNNEL_HALF = 3.6;
  function segFrame(j) {
    const a = townCenter(j), b = townCenter(j + 1);
    const d = sub(b, a), len = Math.hypot(d[0], d[2]);
    const f = [d[0] / len, 0, d[2] / len];
    return { a, b, len, f, side: [f[2], 0, -f[0]] };
  }
  // distance across the river (along the road direction) from its centre line
  function riverDist(x, z) {
    const j = Math.floor(z / SPACING);
    let best = 1e9;
    for (let q = j - 1; q <= j; q++) {
      if (featureOf(q) !== 0) continue;
      const S = segFrame(q);
      const m = lerp3(S.a, S.b, BRIDGE_S);
      const rx = x - m[0], rz = z - m[2];
      const along = rx * S.f[0] + rz * S.f[2], across = rx * S.side[0] + rz * S.side[2];
      best = Math.min(best, Math.abs(along - Math.sin(across * 0.12) * 2.5));
    }
    return best;
  }
  function tunnelDist(x, z) {
    const j = Math.floor(z / SPACING);
    let best = 1e9;
    for (let q = j - 1; q <= j; q++) {
      if (featureOf(q) !== 1) continue;
      const S = segFrame(q);
      best = Math.min(best, Math.hypot(...[0, 2].map(i => [x, 0, z][i] - lerp3(S.a, S.b, TUNNEL_S)[i])));
    }
    return best;
  }
  function height(x, z) {
    const k = Math.round(z / SPACING);
    const c = townCenter(k);
    const d = Math.hypot(x - c[0], z - c[2]);
    return hills(x, z) * smooth(13, 24, d) * smooth(3.5, 9, roadDist(x, z)) * smooth(2.5, 7, riverDist(x, z));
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
        if (roadDist(c[0] + lx, c[2] + lz) < 2.3) continue;
        lots.push({ x: lx, z: lz, d, ang: Math.atan2(lz, lx) });
      }
    }
    // six landing targets on open lots, one per 60 degree sector
    const targets = [];
    for (let s = 0; s < 6; s++) {
      const lo = -Math.PI + (s * Math.PI) / 3;
      const pool = lots.filter(l => !l.target && l.d > 4.5 && l.d < 9 && l.ang >= lo && l.ang < lo + Math.PI / 3);
      if (!pool.length) {
        const any = lots.filter(l => !l.target && l.d > 4 && l.d < 10.5);
        if (!any.length) continue;
        pool.push(any[Math.floor(r() * any.length)]);
      }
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
    // the building each endpoint serves (lights up when its drone lands)
    const used = new Set();
    const epB = targets.map(t => {
      let bi = -1, bd = 1e9;
      buildings.forEach((b, i) => {
        const d = Math.hypot(b.x - t[0], b.z - t[2]);
        if (!used.has(i) && d < bd) { bd = d; bi = i; }
      });
      used.add(bi);
      return bi;
    });
    const town = { k, c, targets, buildings, epB };
    towns.set(k, town);
    if (towns.size > 6) towns.delete(Math.min(...towns.keys()));
    return town;
  }

  // ---------- timeline (seconds within one cycle) ----------
  const T = {
    arrive: 12,                       // van drives in from the forest and parks
    lidStart: 11.1, lidEnd: 12.7,
    markStart: 12.7,
    riseStart: 13.7, riseEnd: 16.5,
    emerge: i => 14.4 + i * 0.25,
    depart: slot => (slot === 0 ? 19.7 : 22.1 + slot * 0.45),
    travel: 3.6,
    descend: 1.2,
    fade: 1.8,
    zoomIn: 2.4, zoomOut: 2.6,
    closeIn: [12.1, 14.1], closeOut: [17.9, 19.9],
    scan: 2.6,                        // a faulty endpoint gets scanned and patched first
    exit: 32.5,                       // van pulls out towards the next town
    dockStart: 33.5, dockEnd: 40,     // relay drops back into the moving van
    lidClose: [40, 41.2],
    cycle: 44.5,
  };
  // whole animation runs slower than "story time" for a more cinematic pace
  const SPEED = 0.62;
  const landAt = slot => T.depart(slot) + T.travel;

  const restPos = c => add(c, [0, 10, -25]);
  const restLook = c => add(c, [0, 1.5, 0]);

  // where the van is: driving in on the road from the last town, parked in
  // the square, or driving out towards the next one (speeds match at the seam)
  function vanAt(k, lt) {
    let a, b, s;
    if (lt < T.arrive) {
      const u = lt / T.arrive;
      a = townCenter(k - 1); b = townCenter(k); s = 0.5 + 0.5 * (1 - (1 - u) * (1 - u));
    } else if (lt < T.exit) {
      a = townCenter(k - 1); b = townCenter(k); s = 1;
    } else {
      const u = (lt - T.exit) / (T.cycle - T.exit);
      a = townCenter(k); b = townCenter(k + 1); s = 0.5 * u * u;
    }
    const d = sub(b, a);
    const len = Math.hypot(d[0], d[2]);
    let yaw = Math.atan2(-d[2], d[0]);
    if (lt >= T.exit) {
      // ease the turn out of the square
      const pd = sub(townCenter(k), townCenter(k - 1));
      const yaw0 = Math.atan2(-pd[2], pd[0]);
      yaw = lerp(yaw0, yaw, ease(seg(lt, T.exit, T.exit + 2.5)));
    }
    const p = lerp3(a, b, s);
    return { p, fwd: [Math.cos(yaw), 0, -Math.sin(yaw)], yaw, spin: -(s * len) / 0.32 };
  }
  const parkedVan = k => vanAt(k, T.arrive);
  // close-up from the side of the van, used at the start and end of a cycle
  function sideCam(v) {
    const side = cross([0, 1, 0], v.fwd);
    return {
      pos: add(v.p, add(add(mul(side, -4.8), mul(v.fwd, -0.6)), [0, 1.3, 0])),
      look: add(v.p, add(mul(v.fwd, 1.2), [0, 0.7, 0])),
    };
  }
  function followCam(v) {
    const side = cross([0, 1, 0], v.fwd);
    return {
      pos: add(v.p, add(add(mul(v.fwd, -10), mul(side, -4)), [0, 6, 0])),
      look: add(v.p, add(mul(v.fwd, 3), [0, 2, 0])),
    };
  }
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
  function drawBuilding(b, rgb, alpha, width) {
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
    drawEdges(v, e, rgb || GREEN, alpha === undefined ? depthAlpha([b.x, 0, b.z]) * 0.75 : alpha, width || 1);
  }

  // Delivery van parked in the town square. The cargo roof hatch is
  // hinged on its far edge and folds back to launch the drones.
  const HATCH = { x0: -1.4, x1: 0.3, z: 0.55, y: 1.5 };
  const vanLaunch = v => add(v.p, rotY([(HATCH.x0 + HATCH.x1) / 2, 1.3, 0], v.yaw));
  const LOGO = [[[0.368,0.134],[0.36,0.172],[0.36,0.231],[0.366,0.27],[0.384,0.326],[0.382,0.343],[0.368,0.358],[0.334,0.379],[0.338,0.393],[0.356,0.403],[0.415,0.414],[0.427,0.426],[0.367,0.421],[0.348,0.427],[0.35,0.441],[0.369,0.445],[0.409,0.437],[0.426,0.438],[0.381,0.467],[0.414,0.49],[0.45,0.507],[0.49,0.514],[0.548,0.501],[0.582,0.48],[0.596,0.466],[0.588,0.455],[0.569,0.448],[0.556,0.436],[0.616,0.443],[0.635,0.438],[0.631,0.424],[0.612,0.418],[0.572,0.425],[0.557,0.419],[0.616,0.406],[0.652,0.388],[0.641,0.376],[0.623,0.367],[0.6,0.335],[0.624,0.24],[0.621,0.161],[0.612,0.123],[0.596,0.124],[0.558,0.169],[0.541,0.205],[0.52,0.279],[0.462,0.275],[0.447,0.218],[0.422,0.165],[0.384,0.119],[0.371,0.129]],[[0.412,0.196],[0.421,0.214],[0.436,0.271],[0.432,0.288],[0.416,0.3],[0.4,0.303],[0.392,0.285],[0.384,0.246],[0.384,0.187],[0.39,0.169],[0.404,0.182]],[[0.6,0.195],[0.598,0.254],[0.58,0.31],[0.549,0.288],[0.552,0.25],[0.565,0.213],[0.583,0.178],[0.596,0.174]],[[0.458,0.375],[0.453,0.393],[0.435,0.4],[0.417,0.391],[0.412,0.372],[0.423,0.356],[0.442,0.356]],[[0.567,0.368],[0.566,0.387],[0.551,0.4],[0.533,0.395],[0.522,0.378],[0.53,0.361],[0.548,0.353]],[[0.513,0.416],[0.502,0.432],[0.505,0.449],[0.525,0.454],[0.526,0.466],[0.506,0.468],[0.487,0.463],[0.468,0.469],[0.452,0.461],[0.481,0.442],[0.474,0.425],[0.474,0.409],[0.514,0.411]],[[0.448,0.122],[0.425,0.125],[0.46,0.182],[0.522,0.183],[0.531,0.175],[0.557,0.129],[0.555,0.126],[0.508,0.121],[0.448,0.122]],[[0.319,0.154],[0.241,0.194],[0.195,0.229],[0.154,0.269],[0.104,0.339],[0.069,0.417],[0.055,0.472],[0.049,0.529],[0.053,0.613],[0.066,0.669],[0.087,0.722],[0.131,0.796],[0.189,0.859],[0.234,0.895],[0.31,0.937],[0.365,0.957],[0.451,0.974],[0.51,0.976],[0.596,0.965],[0.68,0.938],[0.731,0.911],[0.779,0.878],[0.84,0.818],[0.874,0.771],[0.913,0.695],[0.936,0.613],[0.94,0.556],[0.937,0.5],[0.918,0.417],[0.896,0.364],[0.851,0.291],[0.814,0.247],[0.745,0.194],[0.669,0.153],[0.646,0.152],[0.649,0.209],[0.721,0.253],[0.766,0.29],[0.821,0.356],[0.848,0.406],[0.873,0.488],[0.877,0.544],[0.875,0.601],[0.851,0.683],[0.824,0.733],[0.791,0.78],[0.75,0.82],[0.703,0.855],[0.652,0.882],[0.597,0.901],[0.54,0.911],[0.452,0.911],[0.394,0.901],[0.339,0.883],[0.287,0.857],[0.219,0.804],[0.181,0.76],[0.151,0.712],[0.128,0.66],[0.114,0.605],[0.11,0.548],[0.114,0.491],[0.139,0.41],[0.182,0.336],[0.219,0.292],[0.264,0.255],[0.314,0.226],[0.334,0.209],[0.341,0.152],[0.319,0.154]],[[0.322,0.275],[0.272,0.31],[0.243,0.338],[0.207,0.386],[0.189,0.422],[0.165,0.498],[0.162,0.557],[0.168,0.616],[0.18,0.654],[0.207,0.707],[0.244,0.755],[0.273,0.783],[0.306,0.807],[0.359,0.835],[0.398,0.849],[0.457,0.862],[0.498,0.864],[0.559,0.858],[0.655,0.824],[0.706,0.79],[0.736,0.764],[0.774,0.717],[0.795,0.683],[0.817,0.628],[0.825,0.589],[0.827,0.549],[0.822,0.49],[0.804,0.433],[0.786,0.397],[0.752,0.348],[0.724,0.319],[0.659,0.272],[0.643,0.274],[0.633,0.312],[0.637,0.328],[0.685,0.365],[0.724,0.411],[0.757,0.483],[0.764,0.522],[0.763,0.582],[0.754,0.62],[0.729,0.675],[0.693,0.723],[0.662,0.749],[0.61,0.78],[0.572,0.795],[0.532,0.803],[0.45,0.803],[0.373,0.778],[0.306,0.733],[0.278,0.704],[0.255,0.671],[0.238,0.635],[0.227,0.597],[0.222,0.558],[0.224,0.518],[0.247,0.442],[0.292,0.376],[0.353,0.324],[0.34,0.269],[0.322,0.275]],[[0.665,0.461],[0.648,0.48],[0.642,0.503],[0.647,0.535],[0.673,0.587],[0.678,0.607],[0.678,0.632],[0.656,0.723],[0.679,0.707],[0.692,0.691],[0.714,0.652],[0.719,0.607],[0.713,0.583],[0.685,0.528],[0.682,0.508],[0.689,0.493],[0.722,0.488],[0.725,0.476],[0.705,0.456],[0.689,0.453],[0.665,0.461]],[[0.303,0.495],[0.292,0.515],[0.265,0.527],[0.293,0.539],[0.307,0.564],[0.312,0.559],[0.32,0.54],[0.348,0.527],[0.321,0.515],[0.308,0.489],[0.303,0.495]],[[0.391,0.512],[0.386,0.566],[0.392,0.605],[0.425,0.7],[0.441,0.775],[0.456,0.78],[0.478,0.779],[0.481,0.718],[0.475,0.648],[0.499,0.648],[0.504,0.65],[0.502,0.781],[0.518,0.78],[0.542,0.779],[0.555,0.712],[0.591,0.609],[0.595,0.54],[0.589,0.509],[0.544,0.532],[0.514,0.541],[0.52,0.57],[0.507,0.589],[0.493,0.595],[0.478,0.59],[0.463,0.572],[0.463,0.557],[0.47,0.543],[0.427,0.527],[0.394,0.505],[0.391,0.512]],[[0.483,0.559],[0.487,0.572],[0.495,0.573],[0.501,0.568],[0.497,0.556],[0.489,0.554],[0.483,0.559]],[[0.357,0.62],[0.339,0.646],[0.335,0.667],[0.337,0.69],[0.358,0.734],[0.38,0.722],[0.402,0.718],[0.404,0.704],[0.373,0.617],[0.368,0.612],[0.357,0.62]],[[0.611,0.614],[0.576,0.717],[0.6,0.722],[0.615,0.731],[0.622,0.735],[0.638,0.706],[0.645,0.662],[0.634,0.631],[0.623,0.619],[0.611,0.614]],[[0.379,0.746],[0.372,0.756],[0.383,0.761],[0.414,0.77],[0.417,0.76],[0.418,0.738],[0.39,0.739],[0.379,0.746]],[[0.567,0.746],[0.566,0.76],[0.573,0.771],[0.607,0.758],[0.611,0.753],[0.592,0.739],[0.572,0.739],[0.567,0.746]]];
  function drawVan(v, lidAngle, vis) {
    const W2 = 0.62;
    const c = v.p;
    const P = (x, y, z) => add(c, rotY([x, y, z], v.yaw));
    const a = depthAlpha(c) * (vis === undefined ? 1 : vis);
    // company logo on both cargo sides, mirrored so it reads from outside
    ctx.beginPath();
    for (const sd of [1, -1]) {
      for (const pl of LOGO) {
        let prev = null;
        for (const [u, w] of pl) {
          const q = P(-0.5 - sd * (u - 0.5) * 0.82, 1.0 - (w - 0.5) * 0.82, sd * (W2 + 0.01));
          if (prev) segTo(prev, q);
          prev = q;
        }
      }
    }
    stroke(CYAN, a * 0.85, 1);
    // side profile (x forward, y up), extruded across z
    const prof = [[-1.55, 0.35], [1.5, 0.35], [1.5, 0.85], [1.1, 0.97], [0.62, 1.5], [-1.55, 1.5]];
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
    const ex = rotY([1, 0, 0], v.yaw);
    ctx.beginPath();
    for (const x of [-1.0, 0.95]) for (const z of [-W2 - 0.02, W2 + 0.02]) {
      circlePath(P(x, 0.32, z), 0.3, ex, [0, 1, 0], 14);
      circlePath(P(x, 0.32, z), 0.12, ex, [0, 1, 0], 8);
      for (const o of [0, Math.PI / 2]) {
        const cs = Math.cos(v.spin + o) * 0.28, sn = Math.sin(v.spin + o) * 0.28;
        segTo(P(x + cs, 0.32 + sn, z), P(x - cs, 0.32 - sn, z));
      }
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

  function drawTarget(p, t, alpha, rgb) {
    const RED = rgb || "255, 70, 70";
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

  function drawTown(town) {
    for (const b of town.buildings) drawBuilding(b);
  }

  function strokeBuckets(buckets, rgb, maxA) {
    for (let bi = 1; bi < buckets.length; bi++) {
      const list = buckets[bi];
      if (!list.length) continue;
      ctx.beginPath();
      for (let q = 0; q < list.length; q += 2) segTo(list[q], list[q + 1]);
      stroke(rgb, (bi / 8) * maxA, 1);
    }
  }

  // road edges and a dashed centre line between towns
  function drawRoad(k) {
    const buckets = Array.from({ length: 9 }, () => []);
    for (let j = k - 1; j <= k + 1; j++) {
      const a = townCenter(j), b = townCenter(j + 1);
      const d = sub(b, a), len = Math.hypot(d[0], d[2]);
      const f = [d[0] / len, 0, d[2] / len], side = [f[2], 0, -f[0]];
      const n = Math.ceil(len / 3);
      for (let i = 0; i < n; i++) {
        const p0 = lerp3(a, b, i / n), p1 = lerp3(a, b, (i + 1) / n);
        const al = fog(toCam(p0)[2]);
        if (al <= 0) continue;
        const bk = buckets[Math.round(al * 8)];
        for (const o of [-1.15, 1.15]) bk.push(add(p0, mul(side, o)), add(p1, mul(side, o)));
        if (i % 2 === 0) bk.push(lerp3(p0, p1, 0.2), lerp3(p0, p1, 0.8));
      }
    }
    strokeBuckets(buckets, GREEN, 0.55);
  }

  function drawFeatures(k, time) {
    for (let j = k - 1; j <= k + 1; j++) {
      const F = featureOf(j);
      if (F === 2) continue;
      const S = segFrame(j);
      if (F === 0) {
        // river banks across the land, flowing water, and a truss bridge
        const m = lerp3(S.a, S.b, BRIDGE_S);
        const at = (across, off) => {
          const along = Math.sin(across * 0.12) * 2.5 + off;
          const x = m[0] + S.side[0] * across + S.f[0] * along;
          const z = m[2] + S.side[2] * across + S.f[2] * along;
          return [x, Math.min(height(x, z), 0.2) - 0.15, z];
        };
        ctx.beginPath();
        for (const off of [-2.1, 2.1]) {
          let prev = null;
          for (let q = -40; q <= 40; q += 2) { const pt = at(q, off); if (prev) segTo(prev, pt); prev = pt; }
        }
        stroke(GREEN, depthAlpha(m) * 0.7, 1);
        ctx.beginPath();
        for (let lane = -1; lane <= 1; lane++) {
          for (let q = -40; q < 40; q += 4) {
            const ph = (q + time * 2.2 + lane * 1.3) % 80 - 40;
            segTo(at(ph, lane * 1.1), at(ph + 1.2, lane * 1.1));
          }
        }
        stroke(CYAN, depthAlpha(m) * 0.55, 1);
        // bridge deck, rails and truss
        const along = t => add(m, mul(S.f, t));
        const P = (t, sd, y) => add(along(t), add(mul(S.side, sd), [0, y, 0]));
        ctx.beginPath();
        for (const sd of [-1.25, 1.25]) {
          segTo(P(-3.4, sd, 0.05), P(3.4, sd, 0.05));
          segTo(P(-3.4, sd, 0.75), P(3.4, sd, 0.75));
          for (let t = -3.4; t < 3.4; t += 0.85) {
            segTo(P(t, sd, 0.05), P(t, sd, 0.75));
            segTo(P(t, sd, 0.05), P(t + 0.85, sd, 0.75));
          }
          segTo(P(-2.1, sd, 0.05), P(-2.1, sd, -0.6));
          segTo(P(2.1, sd, 0.05), P(2.1, sd, -0.6));
        }
        for (let t = -3.4; t <= 3.4; t += 0.85) segTo(P(t, -1.25, 0.05), P(t, 1.25, 0.05));
        stroke(GREEN, depthAlpha(m) * 0.9, 1.2);
      } else {
        // a hill with a tunnel bored through it
        const m = lerp3(S.a, S.b, TUNNEL_S);
        const arch = (t, r, n) => {
          const pts = [];
          for (let q = 0; q <= n; q++) {
            const a = (q / n) * Math.PI;
            pts.push(add(add(m, mul(S.f, t)), add(mul(S.side, Math.cos(a) * r), [0, Math.sin(a) * r * 0.85, 0])));
          }
          return pts;
        };
        const al = depthAlpha(m);
        ctx.beginPath();
        for (const t of [-TUNNEL_HALF, TUNNEL_HALF]) {
          for (const r of [1.55, 1.75]) {
            const pts = arch(t, r, 12);
            for (let q = 1; q < pts.length; q++) segTo(pts[q - 1], pts[q]);
          }
        }
        stroke(GREEN, al, 1.4);
        // hill shell: cross-sections joined lengthwise
        const rings = [];
        for (let t = -8; t <= 8; t += 1.6) {
          const r = 1.9 + 2.2 * Math.cos((t / 8) * (Math.PI / 2));
          rings.push(arch(t, Math.max(r, 2), 10));
        }
        ctx.beginPath();
        rings.forEach((pts, ri) => {
          for (let q = 1; q < pts.length; q++) segTo(pts[q - 1], pts[q]);
          if (ri > 0) for (let q = 0; q < pts.length; q += 2) segTo(rings[ri - 1][q], pts[q]);
        });
        stroke(GREEN, al * 0.8, 1);
      }
    }
  }
  // how visible the van is: it vanishes inside a tunnel
  function vanVisibility(v) {
    const j = Math.floor(v.p[2] / SPACING);
    for (let q = j - 1; q <= j; q++) {
      if (featureOf(q) !== 1) continue;
      const S = segFrame(q);
      const m = lerp3(S.a, S.b, TUNNEL_S);
      const along = Math.abs((v.p[0] - m[0]) * S.f[0] + (v.p[2] - m[2]) * S.f[2]);
      const off = Math.abs((v.p[0] - m[0]) * S.side[0] + (v.p[2] - m[2]) * S.side[2]);
      if (off < 3) return 0.1 + 0.9 * smooth(TUNNEL_HALF - 1.6, TUNNEL_HALF + 0.6, along);
    }
    return 1;
  }

  // windows: a grid on every wall of a building
  function windowsOf(b) {
    if (b.win) return b.win;
    const out = [];
    const hw = b.w / 2, hd = b.d / 2;
    const rows = Math.max(1, Math.floor((b.h - 0.3) / 0.55));
    const walls = [
      [[-hw, -hd - 0.01], [hw, -hd - 0.01]], [[hw, hd + 0.01], [-hw, hd + 0.01]],
      [[hw + 0.01, -hd], [hw + 0.01, hd]], [[-hw - 0.01, hd], [-hw - 0.01, -hd]],
    ];
    for (const [[x0, z0], [x1, z1]] of walls) {
      const L = Math.hypot(x1 - x0, z1 - z0);
      const cols = Math.max(1, Math.floor(L / 0.5));
      const ux = (x1 - x0) / L, uz = (z1 - z0) / L;
      for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
        const t = (q + 0.5) * (L / cols), y = 0.35 + r * 0.55;
        const cx = b.x + x0 + ux * t, cz = b.z + z0 + uz * t;
        const hx = ux * 0.09, hz = uz * 0.09;
        out.push([[cx - hx, y, cz - hz], [cx + hx, y, cz + hz], [cx + hx, y + 0.22, cz + hz], [cx - hx, y + 0.22, cz - hz]]);
      }
    }
    return (b.win = out);
  }
  function quadPath(q) {
    const c = q.map(toCam);
    if (c.some(v => v[2] < NEAR)) return;
    const sc = c.map(toScreen);
    ctx.moveTo(sc[0][0], sc[0][1]);
    for (let i = 1; i < 4; i++) ctx.lineTo(sc[i][0], sc[i][1]);
    ctx.closePath();
  }
  // a building coming online: double flashbang strobe, then steady lights
  function drawLights(town, ltRel, time) {
    town.targets.forEach((_, i) => {
      const bi = town.epB[i];
      if (bi < 0) return;
      const tOn = droneTimes(town, i).down;
      const dt = ltRel - tOn;
      if (dt < 0) return;
      const b = town.buildings[bi];
      const al = depthAlpha([b.x, 0, b.z]);
      if (al <= 0) return;
      const flash = Math.max(Math.exp(-dt * 6), dt > 0.28 ? 0.75 * Math.exp(-(dt - 0.28) * 4) : 0);
      const steady = ease(seg(dt, 0.5, 1.8)) * (0.55 + 0.08 * Math.sin(time * 9 + i * 2));
      ctx.beginPath();
      for (const q of windowsOf(b)) quadPath(q);
      ctx.fillStyle = `rgba(${LIGHT}, ${al * Math.min(1, steady + flash)})`;
      ctx.fill();
      if (flash > 0.02) {
        // blown-out building outline and a burst of light on screen
        ctx.save();
        ctx.shadowColor = "#fff";
        ctx.shadowBlur = 24 * flash;
        drawBuilding(b, `255, 255, 255`, al * flash, 2.4);
        ctx.restore();
        const cc = toCam([b.x, b.h * 0.6, b.z]);
        if (cc[2] > NEAR) {
          const [sx, sy] = toScreen(cc);
          const R = 40 + 900 / cc[2];
          const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, R);
          g.addColorStop(0, `rgba(255,255,255,${0.75 * flash * al})`);
          g.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = g;
          ctx.fillRect(sx - R, sy - R, R * 2, R * 2);
        }
      }
    });
  }

  // scanning beam from a drone over the faulty endpoint's building
  function drawScan(town, i, dronePos, lt, time) {
    const tm = droneTimes(town, i);
    if (!tm.fault || lt < tm.land || lt > tm.scanEnd + 0.6) return;
    const bi = town.epB[i];
    const b = bi >= 0 ? town.buildings[bi] : { x: town.targets[i][0], z: town.targets[i][2], w: 1, d: 1, h: 1.2 };
    const patched = lt >= tm.scanEnd;
    const rgb = patched ? OK : AMBER;
    const al = depthAlpha(dronePos) * (patched ? 1 - seg(lt, tm.scanEnd, tm.scanEnd + 0.6) : seg(lt, tm.land, tm.land + 0.3));
    const y = (b.h + 0.3) * (0.5 + 0.5 * Math.sin(time * 5));
    const hw = b.w / 2 + 0.15, hd = b.d / 2 + 0.15;
    const ring = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => [b.x + x, y, b.z + z]);
    ctx.beginPath();
    for (let q = 0; q < 4; q++) { segTo(ring[q], ring[(q + 1) % 4]); segTo(dronePos, ring[q]); }
    stroke(rgb, al * 0.85, 1.2);
  }

  // little packets of light travelling along a line
  function pulses(a, b, n, speed, time, rgb, alpha, size) {
    for (let q = 0; q < n; q++) {
      const f = (time * speed + q / n) % 1;
      const c = toCam(lerp3(a, b, f));
      if (c[2] < NEAR) continue;
      const [x, y] = toScreen(c);
      const sz = size * Math.min(2.2, Math.max(0.8, 18 / c[2]));
      ctx.fillStyle = `rgba(${rgb}, ${alpha * fog(c[2])})`;
      ctx.fillRect(x - sz / 2, y - sz / 2, sz, sz);
    }
  }

  // wireframe pine forest on both sides of the road, away from towns
  function hash2(ix, iz, salt) {
    let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(salt, 1442695041);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  function drawForest() {
    const G = 3.2;
    const cx = Math.floor(cam.p[0] / G), cz = Math.floor(cam.p[2] / G);
    const buckets = Array.from({ length: 9 }, () => []);
    for (let iz = cz - 6; iz <= cz + 26; iz++) {
      for (let ix = cx - 18; ix <= cx + 18; ix++) {
        if (hash2(ix, iz, 1) < 0.42) continue;
        const x = (ix + hash2(ix, iz, 2)) * G, z = (iz + hash2(ix, iz, 3)) * G;
        const rd = roadDist(x, z);
        if (rd < 3.4 || rd > 24) continue;
        const tc = townCenter(Math.round(z / SPACING));
        if (Math.hypot(x - tc[0], z - tc[2]) < 17) continue;
        if (riverDist(x, z) < 4 || tunnelDist(x, z) < 8) continue;
        const base = [x, height(x, z), z];
        const al = fog(toCam(base)[2]);
        if (al <= 0) continue;
        const h = 1.8 + hash2(ix, iz, 4) * 1.8;
        const bk = buckets[Math.round(al * 8)];
        bk.push(base, add(base, [0, h * 0.25, 0]));
        for (const [y0, r, top] of [[0.22, 0.4, 0.72], [0.5, 0.28, 1]]) {
          const apex = add(base, [0, h * top, 0]);
          const ring = [];
          for (let q = 0; q < 5; q++) {
            const a = (q / 5) * Math.PI * 2 + ix;
            ring.push(add(base, [Math.cos(a) * r * h, h * y0, Math.sin(a) * r * h]));
          }
          for (let q = 0; q < 5; q++) bk.push(ring[q], ring[(q + 1) % 5], ring[q], apex);
        }
      }
    }
    strokeBuckets(buckets, GREEN, 0.6);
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

  // a fault shows up at every other town, on the third drone to leave
  function faultIndex(town) {
    if (town.k % 2 !== 1) return -1;
    for (let i = 0; i < town.targets.length; i++) if (slotOf(town, i) === 2) return i;
    return -1;
  }
  function droneTimes(town, i) {
    const dep = T.depart(slotOf(town, i));
    const land = dep + T.travel;                 // arrives over the target
    const fault = i === faultIndex(town);
    const scanEnd = land + (fault ? T.scan : 0);
    const down = scanEnd + T.descend;            // touched down
    return { dep, land, scanEnd, down, gone: down + T.fade, release: dep + T.travel * 0.5, fault };
  }

  function motherState(k, c, lt, time, van) {
    if (lt < T.riseStart || lt > T.dockEnd) return null;
    const hover = add(c, [0, 5 + Math.sin(time * 1.3) * 0.12, 0]);
    let pos = lerp3(vanLaunch(parkedVan(k)), hover, ease(seg(lt, T.riseStart, T.riseEnd)));
    if (lt > T.exit) {
      // follow the departing van, then sink back in through the hatch
      const drop = ease(seg(lt, T.dockStart, T.dockEnd));
      const above = add(vanLaunch(van), [0, 3.7 * (1 - drop), 0]);
      pos = lerp3(pos, above, ease(seg(lt, T.exit, T.dockStart + 1)));
    }
    return pos;
  }

  function smallState(town, i, lt, mPos, park) {
    const c = town.c, tgt = town.targets[i];
    const em = T.emerge(i);
    if (!mPos || lt < em) return null;
    const tm = droneTimes(town, i);
    const a = (i / 6) * Math.PI * 2;
    const ring = [Math.cos(a) * 1.5, -1.4, Math.sin(a) * 1.5];
    const hoverPt = add(tgt, [0, 2.2, 0]);
    let p;
    if (lt < tm.dep) {
      p = lerp3(vanLaunch(park), add(mPos, ring), ease(seg(lt, em, em + 1.8)));
    } else if (lt < tm.land) {
      const s = ease(seg(lt, tm.dep, tm.land));
      p = lerp3(add(add(c, [0, 5, 0]), ring), hoverPt, s);
      p[1] += Math.sin(Math.PI * s) * 1.3;
    } else if (lt < tm.scanEnd) {
      p = add(hoverPt, [Math.sin(lt * 2.3) * 0.1, Math.sin(lt * 3.1) * 0.06, 0]);
    } else {
      p = lerp3(hoverPt, add(tgt, [0, 0.12, 0]), ease(seg(lt, tm.scanEnd, tm.down)));
    }
    return Object.assign({ p }, tm);
  }

  // ---------- ops log: movie-style readout of what the drones are doing ----------
  const logEl = document.getElementById("log");
  const LOG_MAX = 12;
  const hex = n => "0x" + ((n * 2654435761) >>> 0).toString(16).slice(0, 4).toUpperCase();
  function cycleEvents(town, k) {
    const sec = String(k).padStart(3, "0");
    const site = `site_${sec}`;
    const next = `site_${String(k + 1).padStart(3, "0")}`;
    const ev = [
      [0.3, `> van.route -> ${site}`],
      [1.8, `  terrain.scan --lidar ${hex(k)}`],
      [4.2, `  ticket ${hex(k + 9)} ... assigned`],
      [T.arrive - 0.6, `> ${site}.onsite ... LOCK`],
      [T.lidStart, `  van.hatch.open()`],
      [T.markStart, `> endpoints.discover ... 6 found`],
      [T.riseStart, `  relay.spinup ... rotors nominal`],
      [T.riseStart + 1.4, `  relay.dish -> sat AT-${(k % 7) + 1} ... link clear`],
      [T.riseStart + 2.2, `  sat.cloud.sync ... ok`],
      [T.riseStart + 2.8, `  relay.pwr.share -> units[6] ... ok`],
      [T.riseStart + 3.8, `> relay.mesh.up ... 6 nodes`],
      [T.exit - 3.0, `  ${site}: backup verified ... secured`],
      [T.exit - 1.6, `> ${site}: 6/6 endpoints healthy`],
      [T.exit, `> van.depart -> ${next}`],
      [T.dockStart + 3, `  relay.dock ... descending`],
      [T.dockEnd, `  relay.dock ... secured`],
      [T.lidClose[1], `  van.hatch.close()`],
      [T.cycle - 1.5, `  ticket ${hex(k + 9)} ... closed`],
    ];
    town.targets.forEach((_, i) => {
      const u = `unit_${String(i + 1).padStart(2, "0")}`;
      const ep = `endpoint_${String(i + 1).padStart(2, "0")}`;
      const tm = droneTimes(town, i);
      ev.push([T.emerge(i) + 0.4, `  ${u}.tether.attach ... pwr+ctl`]);
      ev.push([tm.dep, `> ${u}.deploy pkg -> ${ep}`]);
      ev.push([tm.release, `  ${u}.tether.release ... on battery`]);
      if (tm.fault) {
        ev.push([tm.land, `! ${ep} ... FAULT detected`]);
        ev.push([tm.land + 1.1, `  ${u}.diag --scan ${ep}`]);
        ev.push([tm.scanEnd, `> ${ep} ... patched, healthy`]);
      }
      ev.push([tm.down, `  ${ep} ... installed, online`]);
      ev.push([tm.gone, `  ${u}.recall ... dark`]);
    });
    return ev.sort((a, b) => a[0] - b[0]);
  }
  let logCycle = -1, logEvents = [], logPrev = null;
  function logLine(text) {
    if (!logEl) return;
    const line = document.createElement("div");
    if (text.startsWith(">")) line.className = "hi";
    if (text.startsWith("!")) line.className = "warn";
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

    const van = vanAt(k, lt);
    const park = parkedVan(k);
    const mPos = motherState(k, c, lt, time, van);
    const smalls = town.targets.map((_, i) => smallState(town, i, lt, mPos, park));

    // base camera: side close-up of the van in the forest, pulling back to the
    // town overview as it arrives; on the way out, follow the van and relay,
    // then settle back into the same side close-up for the next town
    let pos, look;
    {
      const sc = sideCam(van);
      if (lt < T.exit) {
        const w = ease(seg(lt, 2.5, T.arrive));
        pos = lerp3(sc.pos, restPos(c), w);
        look = lerp3(sc.look, restLook(c), w);
      } else {
        const fc = followCam(van);
        const w1 = ease(seg(lt, T.exit, T.exit + 3.5));
        const w2 = ease(seg(lt, T.dockEnd - 1, T.cycle));
        pos = lerp3(lerp3(restPos(c), fc.pos, w1), sc.pos, w2);
        look = lerp3(lerp3(restLook(c), fc.look, w1), sc.look, w2);
      }
    }

    // launch close-up: push in on the van as the hatch opens and the drones
    // climb out, tilting up with the large drone; hands straight to the chase
    {
      const w = ease(seg(lt, T.closeIn[0], T.closeIn[1])) * (1 - ease(seg(lt, T.closeOut[0], T.closeOut[1])));
      if (w > 0) {
        const lift = mPos ? Math.max(0, mPos[1] - 1.3) : 0;
        const closePos = add(c, [1.8, 2.4 + lift * 0.3, -7.6]);
        const closeLook = add(vanLaunch(park), [0, 0.2 + lift * 0.62, 0]);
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
        const chasePos = add(fs.p, add(add(mul(dir, -2.6), mul(side, 1.5)), [0, 0.3, 0]));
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
    drawRoad(k);
    drawFeatures(k, time);
    drawForest();
    drawTown(prev);
    drawTown(town);
    drawLights(prev, lt + T.cycle, time);
    drawLights(town, lt, time);
    if (lt > T.exit) drawTown(getTown(k + 1));
    const lidOpen = ease(seg(lt, T.lidStart, T.lidEnd)) * (1 - ease(seg(lt, T.lidClose[0], T.lidClose[1])));
    drawVan(van, 2.05 * lidOpen, vanVisibility(van));

    const sat = lerp3(satPos(pc), satPos(c), ease(seg(lt, 0, T.arrive)));
    drawSatellite(sat, time);

    // targets
    town.targets.forEach((p, i) => {
      const on = seg(lt, T.markStart + i * 0.15, T.markStart + i * 0.15 + 0.4);
      const tm = droneTimes(town, i);
      const off = 1 - seg(lt, tm.down, tm.gone);
      const rgb = tm.fault ? (lt < tm.scanEnd ? AMBER : OK) : RED;
      drawTarget(p, time + i * 0.17, on * off * depthAlpha(p), rgb);
    });

    // large drone
    let rig = null, mAlpha = 0;
    if (mPos) {
      mAlpha = depthAlpha(mPos) * seg(lt, T.riseStart, T.riseStart + 0.7) * (1 - seg(lt, T.dockEnd - 0.7, T.dockEnd));
      if (mAlpha > 0) {
        rig = drawMother(mPos, time * 0.25, time, mAlpha, sat);
        if (lt > T.riseEnd - 1) {
          ctx.save();
          ctx.setLineDash([6, 8]);
          ctx.lineDashOffset = -time * 40;
          ctx.beginPath();
          segTo(rig.apex, sat);
          const up = 0.55 * mAlpha * seg(lt, T.riseEnd - 1, T.riseEnd);
          stroke(CYAN, up, 1);
          ctx.restore();
          // control data both ways on the satellite link
          pulses(sat, rig.apex, 3, 0.35, time, CYAN, up * 1.6, 3);
          pulses(rig.apex, sat, 3, 0.35, time + 0.17, DRONE, up * 1.4, 2.5);
        }
      }
    }

    // small drones
    let landed = 0;
    smalls.forEach((st, i) => {
      if (!st) return;
      const p = st.p;
      if (lt >= st.down) landed++;
      const alpha = depthAlpha(p) * (1 - seg(lt, st.down, st.gone));
      drawSmall(p, time * 0.4 + i, time, alpha);
      drawScan(town, i, p, lt, time);

      // tether: attached until halfway to target, then released and reeled in
      if (rig) {
        if (lt < st.release) {
          ctx.beginPath();
          segTo(rig.tether, add(p, [0, 0.08, 0]));
          stroke(DRONE, 0.7 * mAlpha * alpha, 1.1);
          // power and control flowing down the tether
          pulses(rig.tether, add(p, [0, 0.08, 0]), 3, 0.8, time + i * 0.13, CYAN, mAlpha * alpha, 2.6);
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
    if (lt >= T.exit) setStatus("Relocating");
    else if (lt < T.arrive - 0.6) setStatus("In transit");
    else if (lt < T.markStart) setStatus("On site");
    else if (lt < T.riseStart) setStatus("Endpoints found");
    else if (lt < T.depart(0)) setStatus("Deploying");
    else if (landed < 6) setStatus("Deploying " + landed + "/6");
    else setStatus("Deployed 6/6");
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
    const time = reduceMotion ? 27 : startOffset + ((now - t0) / 1000) * SPEED;
    render(time);
    if (!reduceMotion) requestAnimationFrame(frame);
  }

  window.addEventListener("resize", () => { resize(); if (reduceMotion) frame(0); });
  resize();
  requestAnimationFrame(frame);
})();
