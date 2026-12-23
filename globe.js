// The live Globe: one shared world where every player's Scrawlies grow a
// civilization on their own. This page only watches. The globe itself is
// drawn by WebGL from a small picture of who owns every cell; Scrawlies,
// wonders and labels are drawn on a canvas on top.
(function () {
  "use strict";

  var SERVER = "https://world.scrawlization.com";
  try {
    var q = new URLSearchParams(location.search).get("server");
    if (q && /^(https:\/\/[a-z0-9.-]+|http:\/\/(localhost|127\.0\.0\.1))(:\d+)?$/i.test(q)) SERVER = q;
  } catch (e) {}

  var INK = "#1d2b53", CARD = "#fffdf5", SOFT = "#5b6687", GOLD = "#ffd23f";
  var RUIN = "#8a8f9e", WAR = "#d63c2f", TRADE = "#c99a2e", STONE = "#b8862b", STEEL = "#8d97ad";
  var LAND = rgb("dfe8b8"), SEA = rgb("bcd9ee");
  // each world's look: "sea" is cell value 0 (water on Earth, ice caps on Mars), "land" is empty ground
  var LOOK = {
    earth: { sea: SEA, land: LAND },
    moon: { sea: rgb("eef0f4"), land: rgb("d6d5cf") },
    mars: { sea: rgb("f6f8fc"), land: rgb("e8ad80") }
  };
  var WORLDS = ["earth", "moon", "mars"], NAMES = { earth: "Earth", moon: "Moon", mars: "Mars" };
  var MAX_SPRITES = 30, MAX_DOTS = 400;

  var stage = document.getElementById("stage");
  var glc = document.getElementById("sphere");
  var oc = document.getElementById("over");
  var ctx = oc.getContext("2d");
  var statsEl = document.getElementById("stats");
  var newsEl = document.getElementById("news");
  var toastEl = document.getElementById("toast");
  var tabsEl = document.getElementById("worlds");
  var dim = document.getElementById("dim");
  var cardEl = document.getElementById("card");
  var cardRow = document.getElementById("card-row");

  var g = null, civs = [], civById = new Map(), ruinAt = new Map(), projects = [], cells = null, dozers = [];
  // Earth, the Moon and Mars; "view" is the one on screen. civs, cells, ruinAt and dozers belong to it, civById holds every world's civs.
  var worlds = {}, view = "earth", GW = 1, GH = 1;
  var rockets = [], seenLaunch = new Set();
  var routes = new Map(); // roads and trade routes worked out once per globe year: key -> {pts, kind}
  var faces = new Map(), asked = new Set();
  var lon0 = 0, lat0 = 0.35, zoom = 1, turnTo = null, spinIdle = 0, t0 = performance.now(), T = 0;
  var W = 1, H = 1, dpr = 1;
  var picked = [], dots = [], shown = [], marks = [], pickAt = 0;
  var focus = null; // the civ last tapped: only its wars and trade lines are drawn
  var MAX_LINES = 4; // war and trade lines drawn for the tapped civ, nearest first
  var refreshAt = 0, busy = false, toastTimer = 0;

  // ------------------------------------------------------------ colours

  function rgb(h) { return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  function mix(a, b, k) { return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; }
  function civColour(hex, id, land) {
    var c = hex !== "fffdf5" && /^[0-9a-f]{6}$/i.test(hex) ? mix(land || LAND, rgb(hex), 0.55) : rgb("f4efe0");
    var k = ((id * 2654435761) % 1000) / 1000;
    return k > 0.5 ? mix(c, [255, 255, 255], k * 0.12) : mix(c, [0, 0, 0], k * 0.12);
  }

  // ------------------------------------------------------------ WebGL globe

  var gl = glc.getContext("webgl2", { premultipliedAlpha: false, antialias: false });
  var prog = null, idsTex = null, palTex = null, U = {};
  var VS = "#version 300 es\nin vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
  var FS = [
    "#version 300 es",
    "precision highp float; precision highp int;",
    "uniform sampler2D ids; uniform sampler2D pal;",
    "uniform vec2 size; uniform vec2 centre; uniform float radius; uniform float lon0; uniform float lat0; uniform int mine;",
    // seasons: x, y = how near the equator the snow reaches in the north and south (radians, 9 = none); z, w = autumn 0-1
    "uniform vec4 season;",
    "out vec4 o;",
    "const vec3 ink = vec3(0.114, 0.169, 0.325);",
    "int cellAt(ivec2 p, ivec2 sz){ p.x = (p.x % sz.x + sz.x) % sz.x; p.y = clamp(p.y, 0, sz.y - 1);",
    "  vec2 rg = texelFetch(ids, p, 0).rg; return int(rg.r * 255. + .5) + int(rg.g * 255. + .5) * 256; }",
    "void main(){",
    "  vec2 px = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);",
    "  vec2 q = (px - centre) / radius; q.y = -q.y; float d = length(q); float e = 1. / radius;",
    "  if (d > 1.) {",
    "    float a = 1. - smoothstep(1. + 2. * e, 1. + 3.5 * e, d);",
    "    vec2 sh = (px - centre - vec2(6., 8.)) / radius; float s = length(sh) < 1. ? .15 : 0.;",
    "    o = vec4(ink, max(a, s)); return; }",
    "  float z = sqrt(max(0., 1. - d * d));",
    "  float y0 = q.y * cos(lat0) + z * sin(lat0); float z0 = -q.y * sin(lat0) + z * cos(lat0);",
    "  float lat = asin(clamp(y0, -1., 1.)); float lon = atan(q.x, z0) + lon0;",
    "  ivec2 sz = textureSize(ids, 0);",
    "  vec2 uv = vec2(fract((lon + 3.14159265) / 6.2831853), (1.5707963 - lat) / 3.14159265);",
    "  ivec2 p = ivec2(floor(uv * vec2(sz)));",
    "  int v = cellAt(p, sz); ivec2 ps = textureSize(pal, 0);",
    "  vec4 col = texelFetch(pal, ivec2(v % ps.x, v / ps.x), 0);",
    "  if (season.x < 5.) {",
    "    float al = abs(lat), wob = (.035 * sin(lon * 7. + 1.3) + .02 * sin(lon * 17. + .4)) * min(1., (1.5708 - al) * 4.);",
    "    float sl = lat >= 0. ? season.x : season.y, au = lat >= 0. ? season.z : season.w;",
    "    float snow = smoothstep(sl - .012, sl + .012, al + wob);",
    "    if (v == 0) col.rgb = mix(col.rgb, vec3(.93, .96, 1.), .75 * smoothstep(sl + .2, sl + .22, al + wob));",
    "    else {",
    "      if (v <= 2) col.rgb = mix(col.rgb, vec3(.86, .58, .3), .32 * au * smoothstep(.3, .5, al) * (1. - snow));",
    "      col.rgb = mix(col.rgb, vec3(.97, .98, 1.), snow * (v >= 3 ? .45 : .82)); } }",
    "  float cellPx = radius * z * 6.2832 / float(sz.x);",
    "  int ce = cellAt(p + ivec2(1, 0), sz), cw = cellAt(p + ivec2(-1, 0), sz), cn = cellAt(p + ivec2(0, -1), sz), cs = cellAt(p + ivec2(0, 1), sz);",
    "  bool edge = ce != v || cw != v || cn != v || cs != v;",
    "  if (edge && cellPx > 1.5) {",
    "    if (v >= 3) { if (v == mine) col.rgb = vec3(1., .82, .25); else col.rgb *= .62; }",
    "    else if (v >= 1 && (ce == 0 || cw == 0 || cn == 0 || cs == 0)) col.rgb = mix(col.rgb, ink, .35); }",
    "  col.rgb *= .8 + .2 * z;",
    "  float a = 1. - smoothstep(1. - 2.5 * e, 1. - e, d);",
    "  o = vec4(mix(ink, col.rgb, a), 1.); }"
  ].join("\n");

  function setupGL() {
    if (!gl) return false;
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    }
    try {
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    } catch (e) {
      console.error(e);
      return false;
    }
    gl.useProgram(prog);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    ["ids", "pal", "size", "centre", "radius", "lon0", "lat0", "mine", "season"].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
    gl.uniform1i(U.ids, 0);
    gl.uniform1i(U.pal, 1);
    gl.uniform1i(U.mine, -1);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    idsTex = makeTex(gl.TEXTURE0);
    palTex = makeTex(gl.TEXTURE1);
    gl.activeTexture(gl.TEXTURE0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 1, 1, 0, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array([0, 0]));
    gl.activeTexture(gl.TEXTURE1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([SEA[0], SEA[1], SEA[2], 255]));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    return true;
  }

  function makeTex(unit) {
    var t = gl.createTexture();
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  function uploadMap() {
    var look = LOOK[view] || LOOK.earth;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, idsTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, GW, GH, 0, gl.RG, gl.UNSIGNED_BYTE, cells);
    var n = civs.length + 3, pw = 256, ph = Math.max(1, Math.ceil(n / pw));
    var pal = new Uint8Array(pw * ph * 4);
    function put(i, c) { pal[i * 4] = c[0]; pal[i * 4 + 1] = c[1]; pal[i * 4 + 2] = c[2]; pal[i * 4 + 3] = 255; }
    put(0, look.sea);
    put(1, look.land);
    put(2, mix(look.land, [0, 0, 0], 0.12));
    civs.forEach(function (c, i) { put(i + 3, civColour(c.col, c.id, look.land)); });
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, palTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, pw, ph, 0, gl.RGBA, gl.UNSIGNED_BYTE, pal);
  }

  // ------------------------------------------------------------ geometry

  function centre() { return [W / 2, H / 2]; }
  function baseR() { return Math.min(W, H) * 0.44; }
  function radius() { return baseR() * zoom; }
  function cellLL(c) { return [90 - (Math.floor(c / GW) + 0.5) * 180 / GH, -180 + ((c % GW) + 0.5) * 360 / GW]; }
  function vec(lat, lon) {
    var la = lat * Math.PI / 180, lo = lon * Math.PI / 180;
    return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
  }
  function cellV(c) { var ll = cellLL(c); return vec(ll[0], ll[1]); }
  // where a direction at height h (1 = the ground) lands on screen; [x, y, z], z > 0 faces us
  function projV(v, h) {
    var x = v[0] * Math.cos(lon0) - v[2] * Math.sin(lon0);
    var z = v[2] * Math.cos(lon0) + v[0] * Math.sin(lon0);
    var y2 = v[1] * Math.cos(lat0) - z * Math.sin(lat0);
    var z2 = v[1] * Math.sin(lat0) + z * Math.cos(lat0);
    var c = centre(), r = radius() * (h || 1);
    return [c[0] + x * r, c[1] - y2 * r, z2];
  }
  function projCell(c) { return projV(cellV(c), 1); }
  function hidden(q) {
    var c = centre();
    return q[2] < 0 && Math.hypot(q[0] - c[0], q[1] - c[1]) < radius();
  }
  function cellAt(px, py) {
    var c = centre(), r = radius();
    var x = (px - c[0]) / r, y = -(py - c[1]) / r;
    if (x * x + y * y > 1) return -1;
    var z = Math.sqrt(1 - x * x - y * y);
    var y0 = y * Math.cos(lat0) + z * Math.sin(lat0), z0 = -y * Math.sin(lat0) + z * Math.cos(lat0);
    var lat = Math.asin(Math.max(-1, Math.min(1, y0))) * 180 / Math.PI;
    var lon = (Math.atan2(x, z0) + lon0) * 180 / Math.PI;
    lon = ((lon + 180) % 360 + 360) % 360 - 180;
    var j = Math.min(GH - 1, Math.max(0, Math.floor((90 - lat) / 180 * GH)));
    var i = Math.min(GW - 1, Math.max(0, Math.floor((lon + 180) / 360 * GW)));
    return j * GW + i;
  }
  function valueAt(cell) { return cell < 0 || !cells ? 0 : cells[cell * 2] | (cells[cell * 2 + 1] << 8); }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function norm(v) { var l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function rot(v, axis, a) {
    var c = Math.cos(a), s = Math.sin(a), x = v[0], y = v[1], z = v[2];
    if (axis === "x") return [x, y * c - z * s, y * s + z * c];
    return [x * c + z * s, y, -x * s + z * c];
  }

  // ------------------------------------------------------------ talking to the server

  function api(path) {
    return fetch(SERVER + path, { cache: "no-store" }).then(function (r) {
      return r.json().then(function (d) {
        if (!r.ok) throw new Error((d && d.error) || "The Globe had a problem.");
        return d;
      });
    });
  }

  function refresh() {
    if (busy) return;
    busy = true;
    api("/api/globe").then(function (d) {
      busy = false;
      take(d);
      refreshAt = performance.now() + 2000; // then ask how long until the next year
    }).catch(function () {
      busy = false;
      statsEl.textContent = "The Globe is napping. Trying again soon...";
      refreshAt = performance.now() + 30000;
    });
  }

  // a tiny question every few seconds: has a new year started? Only then fetch the whole globe.
  function check() {
    if (busy) return;
    if (!g) { refresh(); return; }
    busy = true;
    refreshAt = performance.now() + 60000;
    api("/api/health").then(function (h) {
      busy = false;
      if (h.year !== g.year) refresh();
      else refreshAt = performance.now() + Math.max(2, Math.min(20, (typeof h.next_in === "number" ? h.next_in : 10) + 1)) * 1000;
    }).catch(function () { busy = false; refresh(); });
  }

  // one world (Earth, the Moon or Mars) from the server: its map, civs and ruins
  function readWorld(name, m, eras) {
    if (!m || typeof m.map !== "string") return null;
    var raw = atob(m.map);
    if (raw.length !== m.w * m.h * 2) return null;
    var cl = new Uint8Array(raw.length), list = [], ra = new Map();
    for (var i = 0; i < raw.length; i++) cl[i] = raw.charCodeAt(i);
    (m.civs || []).forEach(function (a) {
      var c = { id: a[0], n: a[1], r: a[2], e: a[3], pop: a[4], home: a[5], col: a[6], towns: a[7], wild: a[8] === 1, cells: a[9] };
      c.en = (eras || [])[c.e] || "";
      c.wd = name;
      c.tw = Array.isArray(a[10]) ? a[10] : []; // its other towns, for roads
      c.ix = list.length; // its number in the map is ix + 3
      list.push(c);
    });
    (m.ruins || []).forEach(function (r) { ra.set(r[0], r); });
    // bulldozer crews clearing old ruins: [cell, next cell, firm]
    var dz = (Array.isArray(m.dozers) ? m.dozers : []).filter(function (d) { return Array.isArray(d) && d.length >= 2; });
    // clouds and storms: [kind, lat, lon, heading, radians a year, size in radians, how solid 0-1]
    var wx = (Array.isArray(m.weather) ? m.weather : []).filter(function (w) { return Array.isArray(w) && w.length >= 7; }).slice(0, 20);
    return { w: m.w, h: m.h, cells: cl, civs: list, ruinAt: ra, dozers: dz, weather: wx };
  }

  function take(d) {
    var earth = d && readWorld("earth", d, d.eras);
    if (!earth) return;
    g = d;
    tookAt = performance.now();
    worlds = { earth: earth };
    WORLDS.forEach(function (k) {
      var w = k !== "earth" && readWorld(k, (d.space || {})[k], d.eras);
      if (w) worlds[k] = w;
    });
    civById.clear();
    var total = 0;
    Object.keys(worlds).forEach(function (k) { worlds[k].civs.forEach(function (c) { civById.set(c.id, c); total++; }); });
    // projects on every world, with cells counted on that world
    projects = [];
    ["earth", "moon", "mars"].forEach(function (wd) {
      var list = wd === "earth" ? d.projects : ((d.space || {})[wd] || {}).projects;
      (list || []).forEach(function (a) {
        if (a.length >= 10) projects.push({ id: a[0], k: a[1], n: a[2], c: a[3], c2: a[4], pct: a[5], st: a[6], lead: a[7], ta: a[8], tb: a[9], wd: wd });
      });
    });
    statsEl.textContent = "Year " + fmt(d.year) + " · " + fmt(total) + " civilization" + (total === 1 ? "" : "s") +
      " · a new year every " + (function (t) {
        return t < 60 ? Math.round(t) + " seconds" : t < 90 ? "minute" : Math.round(t / 60) + " minutes";
      })(d.tick || 180) + (d.season && d.season.n ? " · " + d.season.n + " up north, " + d.season.s + " down south" : "");
    routes.clear();
    useWorld(worlds[view] ? view : "earth");
    takeLaunches(d.launches);
    fillNews();
  }

  // show Earth, the Moon or Mars
  function useWorld(name) {
    var w = worlds[name] || worlds.earth;
    if (!w) return;
    view = worlds[name] ? name : "earth";
    civs = w.civs; cells = w.cells; ruinAt = w.ruinAt; dozers = w.dozers; GW = w.w; GH = w.h;
    if (gl && prog) uploadMap();
    worldTabs();
    pickAt = 0;
  }
  function goWorld(name) {
    if (name === view || !worlds[name]) return;
    useWorld(name);
    turnTo = null;
    zoom = 1;
  }
  function worldTabs() {
    tabsEl.textContent = "";
    tabsEl.hidden = Object.keys(worlds).length < 2;
    WORLDS.forEach(function (k) {
      if (!worlds[k]) return;
      var b = el("button", k === view ? "on" : null, NAMES[k] + " " + fmt(worlds[k].civs.length));
      b.type = "button";
      b.setAttribute("aria-pressed", k === view ? "true" : "false");
      b.setAttribute("aria-label", NAMES[k] + ": " + fmt(worlds[k].civs.length) + " civilizations");
      b.addEventListener("click", function () { goWorld(k); });
      tabsEl.appendChild(b);
    });
  }

  // fly to a civ, on whichever world it lives, and open its card
  function goCiv(id) {
    var c = civById.get(id);
    if (c) {
      goWorld(c.wd);
      turnTo = cellLL(c.home);
      setZoom(Math.max(zoom, 3));
    }
    openCiv(id);
  }

  // text with every civ it names ("l": {race: civ id}) turned into links that fly to that civ
  function linked(parent, text, l, skip) {
    var names = Object.keys(l || {}).filter(function (n) { return l[n] !== skip && n.length >= 2; });
    if (!names.length) { parent.appendChild(document.createTextNode(text)); return; }
    names.sort(function (a, b) { return b.length - a.length; });
    var re = new RegExp("\\b(" + names.map(function (n) { return n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("|") + ")(?:es|s)?\\b", "g");
    var at = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > at) parent.appendChild(document.createTextNode(text.slice(at, m.index)));
      parent.appendChild(link(m[0], l[m[1]]));
      at = m.index + m[0].length;
    }
    if (at < text.length) parent.appendChild(document.createTextNode(text.slice(at)));
  }
  function link(text, id) {
    var a = el("span", "lnk", text);
    a.setAttribute("role", "link");
    a.tabIndex = 0;
    a.addEventListener("click", function (e) { e.stopPropagation(); goCiv(id); });
    a.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); goCiv(id); } });
    return a;
  }

  function fillNews() {
    newsEl.textContent = "";
    (g.news || []).forEach(function (e) {
      var li = document.createElement("li");
      var it = el("div", "item");
      var y = el("span", "y", "Year " + fmt(e.y) + ": ");
      it.appendChild(y);
      linked(it, e.t, e.l, e.c);
      var open = e.pj != null ? function () { openProject(e.pj); } : e.c != null ? function () { goCiv(e.c); } : null;
      if (open) {
        it.setAttribute("role", "button");
        it.tabIndex = 0;
        it.addEventListener("click", open);
        it.addEventListener("keydown", function (ev) { if (ev.target === it && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); open(); } });
      }
      li.appendChild(it);
      newsEl.appendChild(li);
    });
  }

  function askFaces(ids) {
    ids.forEach(function (id) { asked.add(id); });
    api("/api/faces?ps=1&ids=" + ids.join(",")).then(function (d) {
      var ps = d.ps || {};
      Object.keys(ps).forEach(function (k) { if (Array.isArray(ps[k])) facePs.set(+k, ps[k]); });
      Object.keys(d).forEach(function (k) { if (k !== "ps" && d[k] && d[k].length) faces.set(+k, squeeze(d[k])); });
    }).catch(function () { ids.forEach(function (id) { asked.delete(id); }); });
  }

  // a drawing (flat [x0, y0, x1, y1, ...] strokes) squeezed into a 1 x 1 box, feet at the bottom
  function squeeze(strokes) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    strokes.forEach(function (s) {
      for (var i = 0; i + 1 < s.length; i += 2) {
        x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); y0 = Math.min(y0, s[i + 1]); y1 = Math.max(y1, s[i + 1]);
      }
    });
    if (x0 === Infinity) return [];
    var bw = Math.max(6, x1 - x0), bh = Math.max(6, y1 - y0), k = 1 / Math.max(bw, bh);
    var ox = (1 - bw * k) / 2, oy = 1 - bh * k;
    return strokes.slice(0, 40).map(function (s) {
      var n = Math.floor(s.length / 2), step = Math.max(1, Math.floor(n / 40)), out = [];
      for (var i = 0; i < n; i += step) out.push([(s[i * 2] - x0) * k + ox, (s[i * 2 + 1] - y0) * k + oy]);
      if (n > 1 && (n - 1) % step) out.push([(s[(n - 1) * 2] - x0) * k + ox, (s[(n - 1) * 2 + 1] - y0) * k + oy]);
      return out;
    });
  }

  // ------------------------------------------------------------ drawing

  function resize() {
    var r = stage.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(1, r.width);
    H = Math.max(1, r.height);
    [glc, oc].forEach(function (c) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); });
    if (gl) gl.viewport(0, 0, glc.width, glc.height);
    pickAt = 0;
  }

  function pick() {
    picked = [];
    dots = [];
    if (!g) return;
    var vis = [];
    civs.forEach(function (c) {
      var q = projCell(c.home);
      if (q[2] < 0.12 || q[0] < 0 || q[1] < 0 || q[0] > W || q[1] > H) return;
      vis.push([c.cells * q[2], c]);
    });
    vis.sort(function (a, b) { return b[0] - a[0]; });
    var want = [];
    vis.forEach(function (v, i) {
      if (i < MAX_SPRITES) {
        picked.push(v[1]);
        if (!faces.has(v[1].id) && !asked.has(v[1].id)) want.push(v[1].id);
      } else if (zoom >= 2 && dots.length < MAX_DOTS) dots.push(v[1]);
    });
    projects.forEach(function (p) {
      if (p.k === "statue" && p.wd === view && !faces.has(p.lead) && !asked.has(p.lead) && want.length < 40) want.push(p.lead);
    });
    if (want.length) askFaces(want.slice(0, 40));
  }

  function line(pts, col, w) {
    if (pts.length < 2) return;
    ctx.strokeStyle = col;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  }
  // a line through 3D points, skipping parts the globe hides
  function line3(pts, col, w, ground) {
    var run = [];
    pts.forEach(function (q) {
      if (ground ? q[2] < 0.04 : hidden(q)) { line(run, col, w); run = []; } else run.push(q);
    });
    line(run, col, w);
  }
  function circle(x, y, r, fill, stroke, w) {
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.5, r), 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = w || 2; ctx.stroke(); }
  }
  function label(text, x, y, size, col, used) {
    ctx.font = size + "px 'Patrick Hand', cursive";
    var tw = ctx.measureText(text).width;
    x = Math.max(tw / 2 + 4, Math.min(W - tw / 2 - 4, x)); // keep it on screen
    var box = [x - tw / 2, y - size, tw, size];
    if (used && used.some(function (o) { return box[0] < o[0] + o[2] && o[0] < box[0] + box[2] && box[1] < o[1] + o[3] && o[1] < box[1] + box[3]; })) return;
    if (used) used.push(box);
    ctx.lineWidth = 5;
    ctx.strokeStyle = CARD;
    ctx.strokeText(text, x - tw / 2, y);
    ctx.fillStyle = col || INK;
    ctx.fillText(text, x - tw / 2, y);
  }
  // Pencil Case colours: one number per line, pen * 16 + colour (0 = plain ink), like the games
  var PEN_COLS = ["#2456c8", "#d23a5b", "#2b9a5a", "#f77f00", "#7b2cbf", "#1b1f2a", "#e91e63", "#0a9fb0", "#f2b705", "#8a5a2b", "#ff8fb1", "#6cc5f0"];
  var PEN_WIDE = [1, 1.6, 1.3, 1.35, 1.5, 2, 1.4, 0.6, 2.2];
  var facePs = new Map();
  function penOf(ps, i) {
    var v = ps && ps[i];
    if (typeof v !== "number" || !(v > 0)) return null;
    return { pen: Math.min(8, Math.floor(v / 16)), col: PEN_COLS[Math.min(11, v % 16)] };
  }
  function drawFace(strokes, x, y, k, col, under, ps) {
    var w = Math.max(1.5, Math.min(7, k * 0.05));
    [[under || CARD, w + 4], [col || INK, w]].forEach(function (pass, pi) {
      strokes.forEach(function (s, si) {
        var c = pass[0], ww = pass[1], p = pi ? penOf(ps, si) : null;
        if (p) { c = p.col; ww = w * PEN_WIDE[p.pen]; }
        if (p && p.pen === 6 && s.length > 1) {
          // rainbow: the colour runs along the line
          var run = 0;
          for (var i = 1; i < s.length; i++) {
            var a0 = [x + s[i - 1][0] * k, y + s[i - 1][1] * k], b0 = [x + s[i][0] * k, y + s[i][1] * k];
            run += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
            line([a0, b0], "hsl(" + Math.round(run * 300 % 360) + ",80%,52%)", ww);
          }
          return;
        }
        if (s.length === 1) { circle(x + s[0][0] * k, y + s[0][1] * k, ww / 2, c); return; }
        line(s.map(function (q) { return [x + q[0] * k, y + q[1] * k]; }), c, ww);
      });
    });
  }
  function zigzag(a, b) {
    var n = Math.max(4, Math.min(80, Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / 14)));
    var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, sx = -dy / L * 6, sy = dx / L * 6, pts = [];
    for (var i = 0; i <= n; i++) {
      var k = i / n, s = i > 0 && i < n ? (i % 2 ? 1 : -1) : 0;
      pts.push([a[0] + dx * k + sx * s, a[1] + dy * k + sy * s]);
    }
    line(pts, WAR, 3);
  }

  function arc(a, b, n, upto, lift) {
    var out = [], m = Math.max(2, Math.floor(n * upto));
    for (var i = 0; i <= m; i++) {
      var t = i / n;
      out.push(projV(norm([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]), lift(t)));
    }
    return out;
  }
  function skyPoint(p, ang, h) {
    var v = [Math.cos(ang), 0, Math.sin(ang)];
    v = rot(rot(v, "x", p.ta * Math.PI / 180), "y", p.tb * Math.PI / 180);
    return projV(v, h);
  }

  function drawProjects(used) {
    marks = [];
    var br = baseR();
    projects.forEach(function (p) {
      if (p.wd !== view) return;
      var done = p.st === 1, gone = p.st === 2;
      var frac = done ? 1 : Math.min(1, Math.max(0.2, p.pct / 100));
      var ink = gone ? RUIN : INK;
      var s = br * 0.2 * Math.min(2.6, Math.max(1, Math.sqrt(zoom)));
      var upto = done ? 1 : Math.min(1, Math.max(0.05, p.pct / 100));
      if (p.k === "railway" || p.k === "bridge" || p.k === "canal") {
        if (p.c2 < 0) return;
        var a = cellV(p.c), b = cellV(p.c2);
        var dd = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        var n = Math.max(8, Math.min(80, Math.floor(dd * 60)));
        if (p.k === "bridge") {
          var hb = 0.02 + 0.05 * dd;
          var deck = arc(a, b, n, upto, function (t) { return 1 + hb * Math.sin(Math.PI * t); });
          var ground = arc(a, b, n, upto, function () { return 1; });
          for (var i = 0; i < deck.length; i += 3) if (!hidden(deck[i]) && ground[i][2] > 0) line([deck[i], ground[i]], ink, 2);
          line3(deck, ink, 7);
          line3(deck, gone ? "#b9bcc6" : STONE, 4);
          var mid = deck[Math.floor(deck.length / 2)];
          if (!hidden(mid)) marks.push([p, mid]);
        } else if (p.k === "canal") {
          var water = arc(a, b, n, upto, function () { return 1; });
          line3(water, ink, 8, true);
          line3(water, gone ? "#b9bcc6" : "#6fa8dc", 5, true);
          var m3 = water[Math.floor(water.length / 2)];
          if (m3[2] > 0.1) marks.push([p, m3]);
        } else {
          var track = arc(a, b, n, upto, function () { return 1; });
          line3(track, ink, 6, true);
          line3(track, "#c6ccd9", 2, true);
          var m2 = track[Math.floor(track.length / 2)];
          if (m2[2] > 0.1) marks.push([p, m2]);
        }
        return;
      }
      if (p.k === "ring") {
        var pts = [], N = 96;
        for (var j = 0; j <= Math.floor(N * upto); j++) pts.push(skyPoint(p, Math.PI * 2 * j / N, 1.3));
        line3(pts, ink, 9);
        line3(pts, gone ? "#b9bcc6" : GOLD, 5);
        for (var k2 = 0; k2 < pts.length; k2 += 12) if (!hidden(pts[k2])) marks.push([p, pts[k2]]);
        return;
      }
      if (p.k === "moon") {
        var mq = skyPoint(p, T * 0.04 + p.tb, 1.75);
        if (hidden(mq)) return;
        var mr = radius() * 0.13;
        circle(mq[0], mq[1], mr + 3, ink);
        if (done) {
          circle(mq[0], mq[1], mr, "#f4efe0");
          circle(mq[0] - mr * 0.3, mq[1] - mr * 0.2, mr * 0.12, ink);
          circle(mq[0] + mr * 0.3, mq[1] - mr * 0.2, mr * 0.12, ink);
          ctx.beginPath();
          ctx.arc(mq[0], mq[1] + mr * 0.1, mr * 0.4, 0.3, Math.PI - 0.3);
          ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.stroke();
        } else {
          circle(mq[0], mq[1], mr, CARD);
          ctx.beginPath();
          ctx.arc(mq[0], mq[1], mr * 0.7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
          ctx.strokeStyle = "#ddd8ca"; ctx.lineWidth = mr * 0.6; ctx.stroke();
        }
        marks.push([p, mq]);
        return;
      }
      var base = projCell(p.c);
      if (base[2] < 0.12 || base[0] < -200 || base[1] < -200 || base[0] > W + 200 || base[1] > H + 200) return;
      var x = base[0], y = base[1];
      s *= 0.6 + 0.4 * base[2];
      if (p.k === "elevator") {
        var v = cellV(p.c), top = 1 + 0.5 * frac, cable = [];
        for (var c = 0; c <= 12; c++) cable.push(projV(v, 1 + (top - 1) * c / 12));
        line3(cable, ink, 4);
        var tip = cable[12];
        if (!hidden(tip)) {
          ctx.fillStyle = gone ? RUIN : STEEL;
          ctx.fillRect(tip[0] - s * 0.22, tip[1] - s * 0.12, s * 0.44, s * 0.24);
          ctx.strokeStyle = ink; ctx.lineWidth = 2.5;
          ctx.strokeRect(tip[0] - s * 0.22, tip[1] - s * 0.12, s * 0.44, s * 0.24);
          marks.push([p, tip]);
        }
        if (done) {
          var lift = projV(v, 1 + (top - 1) * (((T * 0.15 + p.id * 0.37) % 1 + 1) % 1));
          if (!hidden(lift)) circle(lift[0], lift[1], 5, GOLD);
        }
        ctx.fillStyle = ink;
        ctx.fillRect(x - s * 0.3, y - s * 0.08, s * 0.6, s * 0.12);
        return;
      }
      marks.push([p, [x, y - s * 0.5]]);
      var col = gone ? "#b9bcc6" : p.k === "statue" ? GOLD : CARD;
      ctx.lineJoin = "round";
      if (p.k === "statue") {
        ctx.fillStyle = gone ? RUIN : STONE;
        ctx.fillRect(x - s * 0.3, y - s * 0.14, s * 0.6, s * 0.16);
        ctx.strokeStyle = ink; ctx.lineWidth = 2.5;
        ctx.strokeRect(x - s * 0.3, y - s * 0.14, s * 0.6, s * 0.16);
        var hk = s * 1.3 * frac;
        if (faces.has(p.lead)) drawFace(faces.get(p.lead), x - hk * 0.5, y - hk - s * 0.13, hk, col, ink);
        else {
          circle(x, y - s * 0.14 - hk * 0.7, hk * 0.25, col, ink, 2.5);
          line([[x, y - s * 0.14], [x, y - s * 0.14 - hk * 0.45]], ink, 4);
        }
      } else if (p.k === "lantern") {
        var h = s * 1.5 * frac;
        ctx.beginPath();
        ctx.moveTo(x - s * 0.22, y); ctx.lineTo(x + s * 0.22, y); ctx.lineTo(x + s * 0.12, y - h); ctx.lineTo(x - s * 0.12, y - h); ctx.closePath();
        ctx.fillStyle = gone ? col : CARD; ctx.fill();
        if (!gone) {
          for (var st = 0; st < 2; st++) {
            var yy = -h * (0.25 + st * 0.35), w0 = (0.22 + (0.12 - 0.22) * (-yy / h)) * s;
            ctx.fillStyle = WAR;
            ctx.fillRect(x - w0, y + yy - h * 0.1, w0 * 2, h * 0.12);
          }
        }
        ctx.strokeStyle = ink; ctx.lineWidth = 2.5; ctx.stroke();
        if (done) {
          var lx = x, ly = y - h - s * 0.08, ang = T * 1.2 + p.id;
          ctx.beginPath();
          ctx.moveTo(lx, ly);
          ctx.lineTo(lx + Math.cos(ang - 0.12) * s * 3, ly + Math.sin(ang - 0.12) * s * 3);
          ctx.lineTo(lx + Math.cos(ang + 0.12) * s * 3, ly + Math.sin(ang + 0.12) * s * 3);
          ctx.closePath();
          ctx.fillStyle = "rgba(255, 210, 63, .35)"; ctx.fill();
          circle(lx, ly, s * 0.12, GOLD, ink, 2);
        }
      } else if (p.k === "dome") {
        // a glass dome over a tiny city, rising as it is built
        var gr = s * 0.55;
        for (var b2 = 0; b2 < 3; b2++) {
          var bw = gr * 0.28, bh = gr * (0.35 + 0.2 * ((b2 + p.id) % 3)), bx = x - gr * 0.55 + b2 * gr * 0.4;
          ctx.fillStyle = gone ? col : CARD; ctx.fillRect(bx, y - bh, bw, bh);
          ctx.strokeStyle = ink; ctx.lineWidth = 2; ctx.strokeRect(bx, y - bh, bw, bh);
        }
        ctx.beginPath();
        ctx.ellipse(x, y, gr, gr * frac, 0, Math.PI, Math.PI * 2);
        ctx.closePath();
        ctx.fillStyle = gone ? "rgba(138, 143, 158, .3)" : "rgba(191, 230, 255, .55)"; ctx.fill();
        ctx.strokeStyle = ink; ctx.lineWidth = 2.5; ctx.stroke();
      } else if (p.k === "face") {
        // a huge face carved flat into the ground, drawn bit by bit
        var fr = s * 0.55, fy = y - fr * 0.6;
        ctx.beginPath();
        ctx.ellipse(x, fy, fr, fr * 0.6, 0, 0, Math.PI * 2 * frac);
        if (done) { ctx.fillStyle = gone ? "rgba(138, 143, 158, .3)" : "#d9925f"; ctx.fill(); }
        ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.stroke();
        if (frac > 0.5) {
          circle(x - fr * 0.35, fy - fr * 0.12, fr * 0.1, ink);
          circle(x + fr * 0.35, fy - fr * 0.12, fr * 0.1, ink);
          line([[x, fy - fr * 0.05], [x + fr * 0.05, fy + fr * 0.15]], ink, 2.5);
        }
        if (frac > 0.8) {
          ctx.beginPath(); ctx.arc(x, fy + fr * 0.1, fr * 0.4, 0.4, Math.PI - 0.4);
          ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.stroke();
        }
      } else if (p.k === "weather") {
        // a tall tower that puffs out little clouds once it works
        var th = s * 1.5 * frac;
        ctx.beginPath();
        ctx.moveTo(x - s * 0.2, y); ctx.lineTo(x + s * 0.2, y); ctx.lineTo(x + s * 0.1, y - th); ctx.lineTo(x - s * 0.1, y - th); ctx.closePath();
        ctx.fillStyle = gone ? col : "#b9c0d0"; ctx.fill();
        ctx.strokeStyle = ink; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.fillStyle = ink; ctx.fillRect(x - s * 0.17, y - th - s * 0.12, s * 0.34, s * 0.12);
        if (done) {
          for (var pf = 0; pf < 3; pf++) {
            var kk = ((T * 0.25 + pf / 3 + p.id * 0.13) % 1 + 1) % 1;
            var px = x + Math.sin(kk * 5 + pf) * s * 0.3 + kk * s * 0.5, py = y - th - s * 0.2 - kk * s * 1.2, pr = s * (0.12 + kk * 0.2);
            circle(px, py, pr, "rgba(255, 255, 255, " + (0.9 * (1 - kk)).toFixed(2) + ")", "rgba(29, 43, 83, " + (0.5 * (1 - kk)).toFixed(2) + ")", 2);
          }
        }
      } else if (p.k === "telescope") {
        var dr = s * 0.45;
        ctx.beginPath();
        ctx.moveTo(x - dr * 0.2, y - dr * 0.6);
        ctx.lineTo(x + dr * 0.15, y - dr * 0.8);
        ctx.lineTo(x + dr * 0.15 + dr * 1.2 * frac, y - dr * 0.8 - dr * 1.1 * frac);
        ctx.lineTo(x - dr * 0.2 + dr * 1.2 * frac, y - dr * 0.6 - dr * 1.1 * frac);
        ctx.closePath();
        ctx.fillStyle = gone ? RUIN : STEEL; ctx.fill();
        ctx.strokeStyle = ink; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, dr, Math.PI, Math.PI * 2);
        ctx.closePath();
        ctx.fillStyle = gone ? col : CARD; ctx.fill();
        ctx.stroke();
      }
      if (!done && !gone) {
        var sh = s * 1.4;
        ctx.strokeStyle = "rgba(184, 134, 43, .8)"; ctx.lineWidth = 2;
        ctx.beginPath();
        for (var i2 = 0; i2 < 3; i2++) { var sx = x - s * 0.4 + i2 * s * 0.4; ctx.moveTo(sx, y); ctx.lineTo(sx, y - sh); }
        ctx.moveTo(x - s * 0.4, y - sh * 0.5); ctx.lineTo(x + s * 0.4, y - sh * 0.5);
        ctx.moveTo(x - s * 0.4, y); ctx.lineTo(x + s * 0.4, y - sh);
        ctx.stroke();
      }
      if (zoom >= 2.5) label(p.n, x, y + 22, 18, ink, used);
    });
  }

  function frame(now) {
    var dt = Math.min(0.1, (now - t0) / 1000);
    t0 = now;
    T += dt;
    if (turnTo) {
      var tl = turnTo[1] * Math.PI / 180, ta = Math.max(-1.3, Math.min(1.3, turnTo[0] * Math.PI / 180));
      var dl = ((tl - lon0 + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      var k = Math.min(1, dt * 4);
      lon0 += dl * k;
      lat0 += (ta - lat0) * k;
      if (Math.abs(dl) < 0.002 && Math.abs(ta - lat0) < 0.002) turnTo = null;
      spinIdle = -4;
      pickAt = 0;
    } else if (!drag && zoom < 1.6) {
      spinIdle += dt;
      if (spinIdle > 0) lon0 += dt * 0.05;
    }
    if (now > pickAt) { pick(); pickAt = now + 300; }
    if (g && now > refreshAt && dim.hidden) check();

    if (gl && prog) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(U.size, glc.width, glc.height);
      var c = centre();
      gl.uniform2f(U.centre, c[0] * dpr, c[1] * dpr);
      gl.uniform1f(U.radius, radius() * dpr);
      gl.uniform1f(U.lon0, lon0);
      gl.uniform1f(U.lat0, lat0);
      var fc = focus != null ? civById.get(focus) : null;
      gl.uniform1i(U.mine, fc && fc.wd === view ? fc.ix + 3 : -1); // tapped civ's land in gold
      gl.uniform4fv(U.season, seasonLook());
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    drawOver();
    requestAnimationFrame(frame);
  }

  function drawOver() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    shown = [];
    if (!g) return;
    var br = baseR();
    // the tapped civ's lines, nearest few first: on Mars one civ can have dozens of wars and trade partners
    function pairs(list, fn) {
      var me = civById.get(focus);
      if (!me || me.wd !== view) return;
      var mv = cellV(me.home), others = [];
      for (var i = 0; i + 1 < list.length; i += 2) {
        var o = list[i] === focus ? list[i + 1] : list[i + 1] === focus ? list[i] : null;
        var co = o != null && civById.get(o);
        if (co && co.wd === view) {
          var ov = cellV(co.home);
          others.push([Math.hypot(ov[0] - mv[0], ov[1] - mv[1], ov[2] - mv[2]), co]);
        }
      }
      others.sort(function (x, y) { return x[0] - y[0]; });
      var pm = projCell(me.home);
      others.slice(0, MAX_LINES).forEach(function (it) {
        var po = projCell(it[1].home);
        if (pm[2] > 0.1 && po[2] > 0.1) fn(pm, po);
      });
    }
    if (view === "moon") spots(CRATERS, "rgba(29, 43, 83, .06)", "rgba(29, 43, 83, .2)");
    else if (view === "mars") spots(PATCHES, "rgba(120, 52, 20, .13)", null);
    if (zoom >= 2.5) drawRoads();
    drawTraffic();
    drawDozers();
    pairs(g.wars || [], zigzag);
    ctx.setLineDash([3, 8]);
    pairs(g.trade || [], function (a, b) { line([a, b], TRADE, 3); });
    ctx.setLineDash([]);
    if (focus != null && civById.has(focus) && civById.get(focus).wd === view && !picked.some(function (c) { return c.id === focus; })) {
      var fq = projCell(civById.get(focus).home);  // no Scrawly on show: circle its capital
      if (fq[2] > 0.1) { circle(fq[0], fq[1], 15, null, INK, 6); circle(fq[0], fq[1], 15, null, GOLD, 3); }
    }
    dots.forEach(function (c) {
      var q = projCell(c.home);
      if (q[2] > 0.1) circle(q[0], q[1], 2.5, CARD, INK, 1.5);
    });
    if (zoom >= 3) {
      var n = 0;
      ruinAt.forEach(function (r, cell) {
        if (n > 200) return;
        var q = projCell(cell);
        if (q[2] > 0.2 && q[0] > 0 && q[1] > 0 && q[0] < W && q[1] < H) {
          var k = 6;
          ctx.beginPath();
          ctx.moveTo(q[0] - k, q[1] + k); ctx.lineTo(q[0] - k, q[1] - k);
          ctx.moveTo(q[0] + k, q[1] + k); ctx.lineTo(q[0] + k, q[1] - k * 0.4);
          ctx.moveTo(q[0] - k * 1.4, q[1] - k); ctx.lineTo(q[0] + k * 0.6, q[1] - k * 1.1);
          ctx.strokeStyle = RUIN; ctx.lineWidth = 2.5; ctx.stroke();
          n++;
        }
      });
    }
    var used = [];
    drawProjects(used);
    drawWeather();
    var caps = [];
    picked.forEach(function (c) {
      var q = projCell(c.home);
      if (q[2] > 0.12) caps.push([q, c]);
    });
    caps.sort(function (a, b) { return a[0][2] - b[0][2]; });
    caps.forEach(function (it) {
      var q = it[0], c = it[1];
      var k = br * 0.2 * Math.min(2.2, Math.max(1, Math.sqrt(zoom))) * (0.55 + 0.45 * q[2]);
      var hop = Math.max(0, Math.sin(T * 3 + c.id * 1.3)) * k * 0.25;
      shown.push([c, [q[0], q[1] - k * 0.4]]);
      if (c.id === focus) { circle(q[0], q[1] - k * 0.42, k * 0.62, null, INK, 7); circle(q[0], q[1] - k * 0.42, k * 0.62, null, GOLD, 4); }
      if (faces.has(c.id)) drawFace(faces.get(c.id), q[0] - k * 0.5, q[1] - k * 0.85 - hop, k * 0.85, null, null, facePs.get(c.id));
      else circle(q[0], q[1] - hop - k * 0.2, k * 0.18, c.col !== "fffdf5" ? "#" + c.col : CARD, INK, 2);
      label(c.r, q[0], q[1] + 20, 20, INK, used);
    });
    drawRockets(used);
  }

  // ------------------------------------------------------------ roads and traffic

  function vecCell(v) {
    var lat = Math.asin(Math.max(-1, Math.min(1, v[1]))) * 180 / Math.PI, lon = Math.atan2(v[0], v[2]) * 180 / Math.PI;
    var j = Math.min(GH - 1, Math.max(0, Math.floor((90 - lat) / 180 * GH)));
    var i = Math.min(GW - 1, Math.max(0, Math.floor((lon + 180) / 360 * GW)));
    return j * GW + i;
  }
  // the way between two cells: points along the globe, and whether it crosses water (or Mars ice)
  function route(a, b) {
    var key = view + ":" + a + ":" + b;
    if (routes.has(key)) return routes.get(key);
    var va = cellV(a), vb = cellV(b);
    var ang = Math.acos(Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2])));
    var n = Math.max(2, Math.min(40, Math.ceil(ang * GW / 6))), pts = [], wet = 0;
    for (var i = 0; i <= n; i++) {
      var t = i / n, v = norm([va[0] + (vb[0] - va[0]) * t, va[1] + (vb[1] - va[1]) * t, va[2] + (vb[2] - va[2]) * t]);
      pts.push(v);
      if (valueAt(vecCell(v)) === 0) wet++;
    }
    var r = { pts: pts, ang: ang, wet: wet };
    routes.set(key, r);
    return r;
  }

  // up close, roads join each civ's towns to its capital, and trading neighbours to each other
  function drawRoads() {
    var list = picked.concat(dots), drawn = 0;
    var modern = view !== "earth";
    // only short ones: far-off towns and long trade routes would turn into spaghetti again
    function road(r, era, max) {
      if (r.wet || r.ang > max || drawn > 250) return;
      var q = r.pts.map(function (v) { return projV(v, 1); });
      if (q.every(function (p) { return p[2] < 0.1; })) return;
      drawn++;
      if (modern || era >= 4) {
        line3(q, "rgba(29, 43, 83, .3)", 4, true);
        line3(q, "#a3a9b8", 2, true);
      } else if (era >= 2) {
        line3(q, "rgba(29, 43, 83, .3)", 4, true);
        line3(q, "#c7a46b", 2, true);
      } else {
        ctx.setLineDash([4, 5]);
        line3(q, "rgba(120, 86, 40, .75)", 2.5, true);
        ctx.setLineDash([]);
      }
    }
    var seen = new Set();
    list.forEach(function (c) { seen.add(c.id); c.tw.forEach(function (t) { road(route(c.home, t), c.e, 0.12); }); });
    var tr = g.trade || [];
    for (var i = 0; i + 1 < tr.length; i += 2) {
      if (!seen.has(tr[i]) && !seen.has(tr[i + 1])) continue;
      var ca = civById.get(tr[i]), cb = civById.get(tr[i + 1]);
      if (ca && cb && ca.wd === view && cb.wd === view) road(route(ca.home, cb.home), Math.min(ca.e, cb.e), 0.06);
    }
  }

  // a few carts, cars, boats and planes going back and forth on trade routes in view
  var BOAT = "#f4efe0", CAR = ["#e4572e", "#3a7bd5", "#3fa34d", "#ffd23f"];
  function drawTraffic() {
    var tr = g.trade || [], n = 0, br = baseR();
    var k = br * 0.05 * Math.min(2.2, Math.max(1, Math.sqrt(zoom)));
    for (var i = 0; i + 1 < tr.length && n < 12; i += 2) {
      var ca = civById.get(tr[i]), cb = civById.get(tr[i + 1]);
      if (!ca || !cb || ca.wd !== view || cb.wd !== view) continue;
      var pa = projCell(ca.home), pb = projCell(cb.home);
      if (pa[2] < 0.1 && pb[2] < 0.1) continue;
      var r = route(ca.home, cb.home), era = Math.max(ca.e, cb.e);
      if (r.ang < 0.004) continue;
      var kind = view !== "earth" ? (view === "moon" ? "hover" : "rover")
        : era >= 4 && r.ang > 0.1 ? "plane" : r.wet ? "boat" : era >= 5 ? "hover" : era >= 2 ? "car" : "cart";
      var speed = kind === "plane" ? 0.09 : kind === "boat" ? 0.035 : 0.025;
      var dur = Math.max(6, Math.min(45, r.ang / speed)), seed = (tr[i] * 31 + tr[i + 1] * 17) % 97;
      var u = (T / dur + seed / 97) % 2, back = u > 1, t = back ? 2 - u : u;
      var m = r.pts.length - 1, f = t * m, j = Math.min(m - 1, Math.floor(f)), ft = f - j;
      var a = r.pts[j], b = r.pts[j + 1];
      var v = norm([a[0] + (b[0] - a[0]) * ft, a[1] + (b[1] - a[1]) * ft, a[2] + (b[2] - a[2]) * ft]);
      var h = kind === "plane" ? 1.03 + 0.05 * Math.sin(Math.PI * t) : kind === "hover" ? 1.01 : 1;
      var p = projV(v, h), p2 = projV(back ? a : b, h);
      if (p[2] < 0.08 || p[0] < -20 || p[1] < -20 || p[0] > W + 20 || p[1] > H + 20) continue;
      var dx = p2[0] - p[0], dy = p2[1] - p[1];
      n++;
      vehicle(kind, p[0], p[1], dx, dy, k, CAR[(tr[i] + tr[i + 1]) % 4], era);
    }
  }
  function vehicle(kind, x, y, dx, dy, k, col, era) {
    ctx.save();
    ctx.translate(x, y);
    ctx.lineWidth = 2;
    ctx.strokeStyle = INK;
    if (kind === "plane") {
      ctx.rotate(Math.atan2(dy, dx));
      ctx.beginPath();
      ctx.moveTo(k * 1.1, 0); ctx.lineTo(-k * 0.9, -k * 0.18); ctx.lineTo(-k * 0.9, k * 0.18); ctx.closePath();
      ctx.fillStyle = CARD; ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(k * 0.2, 0); ctx.lineTo(-k * 0.25, -k * 0.85); ctx.lineTo(-k * 0.45, -k * 0.85); ctx.lineTo(-k * 0.2, 0);
      ctx.lineTo(-k * 0.45, k * 0.85); ctx.lineTo(-k * 0.25, k * 0.85); ctx.closePath();
      ctx.fillStyle = col; ctx.fill(); ctx.stroke();
      ctx.restore();
      return;
    }
    // everything else is seen from the side and faces the way it goes
    if (dx < 0) ctx.scale(-1, 1);
    var tilt = Math.max(-0.4, Math.min(0.4, Math.atan2(dy, Math.abs(dx) || 1)));
    ctx.rotate(tilt);
    if (kind === "boat") {
      ctx.beginPath();
      ctx.moveTo(-k * 0.8, -k * 0.15); ctx.lineTo(k * 0.8, -k * 0.15); ctx.lineTo(k * 0.5, k * 0.25); ctx.lineTo(-k * 0.55, k * 0.25); ctx.closePath();
      ctx.fillStyle = "#b8862b"; ctx.fill(); ctx.stroke();
      ctx.beginPath();
      if (era >= 3) { ctx.rect(-k * 0.35, -k * 0.55, k * 0.5, k * 0.4); ctx.fillStyle = BOAT; }
      else { ctx.moveTo(-k * 0.05, -k * 0.15); ctx.lineTo(-k * 0.05, -k * 0.95); ctx.lineTo(k * 0.55, -k * 0.25); ctx.closePath(); ctx.fillStyle = BOAT; }
      ctx.fill(); ctx.stroke();
    } else if (kind === "hover") {
      ctx.beginPath();
      ctx.ellipse(0, -k * 0.2, k * 0.75, k * 0.28, 0, 0, Math.PI * 2);
      ctx.fillStyle = col; ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, -k * 0.38, k * 0.3, k * 0.2, 0, Math.PI, Math.PI * 2);
      ctx.fillStyle = "#9ad1f5"; ctx.fill(); ctx.stroke();
      ctx.strokeStyle = "rgba(255, 210, 63, .8)"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-k * 0.5, k * 0.18); ctx.lineTo(k * 0.5, k * 0.18); ctx.stroke();
    } else {
      var body = kind === "cart" ? "#b8862b" : kind === "rover" ? "#e8e2d0" : col;
      ctx.beginPath();
      if (kind === "car") { ctx.moveTo(-k * 0.75, 0); ctx.lineTo(-k * 0.75, -k * 0.35); ctx.lineTo(-k * 0.3, -k * 0.35); ctx.lineTo(-k * 0.15, -k * 0.6); ctx.lineTo(k * 0.35, -k * 0.6); ctx.lineTo(k * 0.5, -k * 0.35); ctx.lineTo(k * 0.75, -k * 0.3); ctx.lineTo(k * 0.75, 0); ctx.closePath(); }
      else ctx.rect(-k * 0.6, -k * 0.5, k * 1.2, k * 0.5);
      ctx.fillStyle = body; ctx.fill(); ctx.stroke();
      if (kind === "rover") { ctx.beginPath(); ctx.moveTo(k * 0.3, -k * 0.5); ctx.lineTo(k * 0.45, -k * 0.95); ctx.stroke(); circle(k * 0.45, -k * 0.98, k * 0.08, WAR, INK, 1.5); }
      var wheels = kind === "rover" ? [-0.45, 0, 0.45] : [-0.4, 0.4];
      wheels.forEach(function (w) { circle(k * w, k * 0.05, k * 0.17, INK); circle(k * w, k * 0.05, k * 0.07, CARD); });
    }
    ctx.restore();
  }

  // bulldozers trundling between the old ruins they are clearing, kicking up dust
  var DOZER = "#f6b40e", DUST = "184, 134, 43";
  function drawDozers() {
    var k = baseR() * 0.065 * Math.min(2.2, Math.max(1, Math.sqrt(zoom)));
    dozers.forEach(function (d, i) {
      var va = cellV(d[0]), vb = cellV(d[1]);
      var u = (T / 9 + i * 0.37) % 2, fwd = u < 1, t = fwd ? u : 2 - u;
      t = t * t * (3 - 2 * t);
      var p = projV(norm([va[0] + (vb[0] - va[0]) * t, va[1] + (vb[1] - va[1]) * t, va[2] + (vb[2] - va[2]) * t]), 1);
      var pa = projV(va, 1), pb = projV(vb, 1), dx = pb[0] - pa[0], dy = pb[1] - pa[1];
      if (Math.abs(dx) + Math.abs(dy) < 3) { // nowhere to drive to: push back and forth on the spot
        dx = 1; dy = 0;
        p = [p[0] + Math.sin(T * 1.7 + i) * k * 0.35, p[1], p[2]];
        fwd = Math.cos(T * 1.7 + i) > 0;
      }
      if (p[2] < 0.1 || p[0] < -30 || p[1] < -30 || p[0] > W + 30 || p[1] > H + 30) return;
      bulldozer(p[0], p[1], dx, dy, k, fwd);
    });
  }
  function bulldozer(x, y, dx, dy, k, dust) {
    ctx.save();
    ctx.translate(x, y);
    if (dx < 0) ctx.scale(-1, 1);
    ctx.rotate(Math.max(-0.35, Math.min(0.35, Math.atan2(dy, Math.abs(dx) || 1))));
    ctx.lineWidth = 2;
    ctx.strokeStyle = INK;
    function poly(pts, fill) {
      ctx.beginPath();
      pts.forEach(function (q, j) { if (j) ctx.lineTo(q[0] * k, q[1] * k); else ctx.moveTo(q[0] * k, q[1] * k); });
      ctx.closePath();
      ctx.fillStyle = fill; ctx.fill(); ctx.stroke();
    }
    if (dust) for (var j = 0; j < 3; j++) {
      var f = (T * 1.4 + j / 3) % 1;
      circle(k * (0.95 + f * 0.55), k * (0.1 - f * 0.5), k * (0.12 + f * 0.2), "rgba(" + DUST + ", " + (0.5 * (1 - f)).toFixed(2) + ")");
    }
    poly([[-0.78, 0.02], [0.45, 0.02], [0.53, 0.13], [0.45, 0.25], [-0.78, 0.25], [-0.86, 0.13]], INK); // tracks
    [-0.6, -0.2, 0.2].forEach(function (w) { circle(k * w, k * 0.13, k * 0.07, STEEL); });
    poly([[-0.72, 0.02], [-0.72, -0.38], [0.38, -0.38], [0.38, 0.02]], DOZER); // body
    poly([[-0.64, -0.38], [-0.64, -0.84], [-0.1, -0.84], [0.02, -0.38]], DOZER); // cab
    poly([[-0.55, -0.47], [-0.55, -0.74], [-0.17, -0.74], [-0.11, -0.47]], "#9ad1f5"); // window
    ctx.beginPath(); ctx.moveTo(k * 0.2, k * -0.38); ctx.lineTo(k * 0.2, k * -0.62); ctx.stroke(); // exhaust
    ctx.beginPath(); ctx.moveTo(k * 0.3, k * -0.15); ctx.lineTo(k * 0.62, k * -0.02); ctx.stroke(); // arm
    poly([[0.58, -0.56], [0.8, -0.5], [0.88, 0.25], [0.6, 0.25]], STEEL); // blade
    ctx.restore();
  }

  // ------------------------------------------------------------ seasons and weather

  var tookAt = 0; // when this globe year arrived, so the clouds keep drifting until the next one
  // Earth's season by the real calendar, for the globe shader: snow lines (radians) and autumn
  function seasonLook() {
    var s = g && g.season, r = Math.PI / 180;
    if (view !== "earth" || !s || !Array.isArray(s.snow) || s.snow.length < 2) return [9, 9, 0, 0];
    var au = Array.isArray(s.autumn) ? s.autumn : [0, 0];
    return [+s.snow[0] * r || 9, +s.snow[1] * r || 9, +au[0] || 0, +au[1] || 0];
  }
  // where a cloud is now: it sets off along its heading at the start of each globe year
  function weatherAt(w) {
    var k = Math.max(0, Math.min(1.1, (performance.now() - tookAt) / 1000 / ((g && g.tick) || 180)));
    var p1 = w[1] * Math.PI / 180, l1 = w[2] * Math.PI / 180, th = w[3] * Math.PI / 180, d = (+w[4] || 0) * k;
    var p2 = Math.asin(Math.max(-1, Math.min(1, Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(th))));
    var l2 = l1 + Math.atan2(Math.sin(th) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
    return vec(p2 * 180 / Math.PI, l2 * 180 / Math.PI);
  }
  // all the weather is drawn on its own layer first, then laid over the globe, fading as you zoom in
  var wc = document.createElement("canvas"), wctx = wc.getContext("2d");
  var CLOUD = "#fbfcff", STORMY = "#b4bccd", RAIN = "rgba(58, 123, 213, .8)", GRIT = "120, 70, 35";
  var PUFFS = [[-0.55, 0.12, 0.42], [-0.15, -0.18, 0.55], [0.35, -0.05, 0.48], [0.72, 0.18, 0.34], [0.1, 0.22, 0.45]];
  function drawWeather() {
    var list = (worlds[view] || {}).weather || [];
    var fade = Math.max(0, Math.min(1, (3.2 - zoom) / 1.2)); // gone up close, so the towns underneath show
    if (!list.length || fade <= 0) return;
    if (wc.width !== oc.width || wc.height !== oc.height) { wc.width = oc.width; wc.height = oc.height; }
    wctx.setTransform(1, 0, 0, 1, 0, 0);
    wctx.clearRect(0, 0, wc.width, wc.height);
    wctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    wctx.lineCap = "round";
    wctx.lineJoin = "round";
    var main = ctx, R = radius(), n = 0;
    ctx = wctx; // the drawing helpers draw on ctx
    try {
      list.forEach(function (w, i) {
        var q = projV(weatherAt(w), 1.04);
        var s = Math.max(9, w[5] * R * 1.25) * (0.45 + 0.55 * Math.max(0, Math.min(1, +w[6] || 1))); // they grow in and shrink away
        s *= 0.35 + 0.65 * Math.sqrt(Math.max(0, q[2])); // and look smaller round the edge of the globe
        if (q[2] < 0.35 || q[0] < -s * 2 || q[1] < -s * 2 || q[0] > W + s * 2 || q[1] > H + s * 2) return;
        n++;
        if (w[0] === "dust") dustStorm(q[0], q[1], s, i);
        else cloud(String(w[0]), q[0], q[1], s, i);
      });
    } finally {
      ctx = main;
    }
    if (!n) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = fade * 0.92;
    ctx.drawImage(wc, 0, 0);
    ctx.restore();
  }
  function cloud(kind, x, y, s, seed) {
    y += Math.sin(T * 0.8 + seed) * s * 0.04;
    if (kind !== "cloud") { // rain or snow falling from underneath
      var snow = kind === "snow", m = snow ? 7 : 9;
      for (var j = 0; j < m; j++) {
        var f = (T * (snow ? 0.35 : 1.3) + j / m + seed * 0.13) % 1;
        var px = x + (j / (m - 1) - 0.5) * s * 1.3 + (snow ? Math.sin(T * 2 + j) * s * 0.06 : -f * s * 0.15), py = y + s * 0.3 + f * s * 0.9;
        ctx.globalAlpha = 1 - f * 0.8;
        if (snow) circle(px, py, Math.max(1.5, s * 0.06), CARD, INK, 1);
        else line([[px, py], [px - s * 0.06, py + s * 0.2]], RAIN, 2);
      }
      ctx.globalAlpha = 1;
    }
    // ink round every puff first, then fill them all, so only the outside edge of the cloud is drawn
    PUFFS.forEach(function (p) { circle(x + p[0] * s, y + p[1] * s, p[2] * s, null, INK, 4); });
    PUFFS.forEach(function (p) { circle(x + p[0] * s, y + p[1] * s, p[2] * s, kind === "storm" ? STORMY : CLOUD); });
    if (kind === "storm" && (T * 0.45 + seed * 0.37) % 1 < 0.1) { // a flash of lightning now and then
      var z = [[x + s * 0.05, y + s * 0.3], [x - s * 0.15, y + s * 0.65], [x + s * 0.1, y + s * 0.65], [x - s * 0.1, y + s * 1.05]];
      line(z, INK, 6);
      line(z, GOLD, 3);
    }
  }
  function dustStorm(x, y, s, seed) {
    circle(x, y, s, "rgba(" + GRIT + ", .22)");
    for (var j = 0; j < 3; j++) { // swirling arms
      var pts = [], a0 = T * 0.9 + seed + j * 2.094;
      for (var k = 0; k <= 16; k++) {
        var t = k / 16, ang = a0 + t * 4.2, rr = s * (0.15 + 0.8 * t);
        pts.push([x + Math.cos(ang) * rr, y + Math.sin(ang) * rr * 0.6]);
      }
      line(pts, "rgba(" + GRIT + ", .6)", 2.5);
    }
    for (j = 0; j < 6; j++) { // flying grit
      var f = (T * 0.6 + j / 6 + seed * 0.21) % 1, an = seed + j * 1.05 + T * 0.9;
      circle(x + Math.cos(an) * s * f, y + Math.sin(an) * s * f * 0.6, 1.6, "rgba(" + GRIT + ", " + (0.8 * (1 - f)).toFixed(2) + ")");
    }
  }

  // made-up craters for the Moon and dark dusty patches for Mars: [lat, lon, size in degrees]
  function scatter(seed, n, lo, hi, maxLat) {
    var s = seed, out = [];
    function r() { s = (s * 16807) % 2147483647; return s / 2147483647; }
    for (var i = 0; i < n; i++) out.push([Math.asin((2 * r() - 1) * Math.sin(maxLat * Math.PI / 180)) * 180 / Math.PI, r() * 360 - 180, lo + Math.pow(r(), 2.5) * (hi - lo)]);
    return out;
  }
  var CRATERS = scatter(7, 70, 1.2, 11, 85), PATCHES = scatter(11, 16, 6, 22, 60);
  function spots(list, fill, stroke) {
    ctx.lineWidth = 2;
    list.forEach(function (k) {
      var cv = vec(k[0], k[1]);
      if (projV(cv, 1)[2] < 0.1) return;
      var e1 = norm(cross(cv, Math.abs(cv[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(cv, e1);
      var a = k[2] * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
      ctx.beginPath();
      for (var j = 0; j <= 20; j++) {
        var t = j / 20 * Math.PI * 2, ct = Math.cos(t) * sa, st = Math.sin(t) * sa;
        var q = projV([cv[0] * ca + e1[0] * ct + e2[0] * st, cv[1] * ca + e1[1] * ct + e2[1] * st, cv[2] * ca + e1[2] * ct + e2[2] * st], 1);
        if (j) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]);
      }
      ctx.fillStyle = fill; ctx.fill();
      if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
    });
  }

  // ------------------------------------------------------------ rockets

  // launches: [civ, from world, from cell, to world, to cell, year]. Each one is seen once, then flies for a few seconds:
  // it lifts off on the world it leaves and lands on the world it goes to, whichever of the two is on screen.
  function takeLaunches(list) {
    (list || []).forEach(function (a) {
      var k = a[0] + ":" + a[5];
      if (seenLaunch.has(k)) return;
      seenLaunch.add(k);
      if (rockets.length < 40) rockets.push({ c: a[0], fw: a[1], fc: a[2], tw: a[3], tc: a[4], t0: T + 0.5 + Math.random() * 8, dur: 9 });
    });
  }
  function drawRockets(used) {
    rockets = rockets.filter(function (r) { return T < r.t0 + r.dur; });
    var br = baseR(), s = br * 0.11 * Math.min(2, Math.max(1, Math.sqrt(zoom)));
    rockets.forEach(function (r) {
      var t = (T - r.t0) / r.dur, k, h, v, off;
      if (t < 0) return;
      if (view === r.fw && t < 0.5) { k = t / 0.5; v = cellV(r.fc); h = 1 + 0.9 * k * k; off = true; }
      else if (view === r.tw && t >= 0.5) { k = (t - 0.5) / 0.5; v = cellV(r.tc); h = 1 + 0.9 * (1 - k) * (1 - k) * (1 - k); off = false; }
      else return;
      var p = projV(v, h), g0 = projV(v, 1), g1 = projV(v, 1.3);
      if (hidden(p)) return;
      // nose points away from the ground, leaning up the screen when it would point at us
      var dx = g1[0] - g0[0], dy = g1[1] - g0[1] - s * 0.6, L = Math.hypot(dx, dy) || 1;
      dx /= L; dy /= L;
      var fade = off ? 1 - Math.max(0, (k - 0.75) / 0.25) : Math.min(1, k / 0.25);
      ctx.globalAlpha = fade;
      // smoke trail back to the ground
      for (var i = 1; i <= 5; i++) {
        var hh = Math.max(1, h - 0.05 * i);
        var q = projV(v, hh);
        if (!hidden(q) && (h - 0.05 * i > 0.99 || i === 1)) circle(q[0] - dx * s * 0.7, q[1] - dy * s * 0.7, s * (0.25 + i * 0.07), "rgba(255, 255, 255, .7)", "rgba(29, 43, 83, .25)", 1.5);
      }
      if ((off && k < 0.3) || (!off && k > 0.85)) {
        var pk = off ? k / 0.3 : (k - 0.85) / 0.15;
        if (g0[2] > 0.05) for (var j = -1; j <= 1; j++) circle(g0[0] + j * s * (0.6 + pk), g0[1] + s * 0.1, s * (0.3 + 0.3 * pk), "rgba(255, 255, 255, .8)", "rgba(29, 43, 83, .3)", 1.5);
      }
      // the rocket: body, nose, fins and a flickering flame
      var x = p[0], y = p[1], nx = -dy, ny = dx, flick = 0.7 + 0.3 * Math.sin(T * 40 + r.c);
      function P(a, b) { return [x + dx * a * s + nx * b * s, y + dy * a * s + ny * b * s]; }
      function poly(pts, fill) {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (var m = 1; m < pts.length; m++) ctx.lineTo(pts[m][0], pts[m][1]);
        ctx.closePath();
        ctx.fillStyle = fill; ctx.fill();
        ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke();
      }
      if (!off || k > 0.02) poly([P(-0.55, -0.18), P(-0.55 - 0.7 * flick, 0), P(-0.55, 0.18)], "#ff9f1c");
      poly([P(-0.5, -0.4), P(-0.15, -0.22), P(-0.15, 0.22), P(-0.5, 0.4)], WAR);
      poly([P(-0.55, -0.22), P(0.45, -0.22), P(0.85, 0), P(0.45, 0.22), P(-0.55, 0.22)], CARD);
      circle(P(0.2, 0)[0], P(0.2, 0)[1], s * 0.1, "#9ad1f5", INK, 1.5);
      ctx.globalAlpha = 1;
      var c = civById.get(r.c);
      if (c && y - s * 1.2 > 70 && ((off && k < 0.7) || (!off && k > 0.3))) {
        label("The " + c.n + (off ? " are off to " + (r.tw === "moon" ? "the Moon!" : "Mars!") : " land!"), x, y - s * 1.2, 17, INK, used);
      }
    });
  }

  // ------------------------------------------------------------ touch and mouse

  var pointers = new Map(), drag = false, moved = false, last = null, press = null, pinch = 0;

  function setZoom(z) { zoom = Math.max(1, Math.min(14, z)); pickAt = 0; }

  glc.addEventListener("pointerdown", function (e) {
    glc.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
    if (pointers.size === 1) { drag = true; moved = false; press = last = [e.offsetX, e.offsetY]; turnTo = null; }
    else { moved = true; pinch = 0; }
  });
  glc.addEventListener("pointermove", function (e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
    if (pointers.size >= 2) {
      var ps = Array.from(pointers.values());
      var d = Math.hypot(ps[0][0] - ps[1][0], ps[0][1] - ps[1][1]);
      if (pinch > 0 && d > 0) setZoom(zoom * d / pinch);
      pinch = d;
      return;
    }
    if (!drag) return;
    if (Math.hypot(e.offsetX - press[0], e.offsetY - press[1]) > 10) moved = true;
    var r = radius();
    lon0 -= (e.offsetX - last[0]) / r;
    lat0 = Math.max(-1.3, Math.min(1.3, lat0 + (e.offsetY - last[1]) / r));
    last = [e.offsetX, e.offsetY];
    pickAt = Math.min(pickAt, performance.now() + 100);
  });
  function up(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    pinch = 0;
    if (pointers.size === 0) {
      drag = false;
      spinIdle = -3;
      if (!moved && e.type === "pointerup") tap(e.offsetX, e.offsetY);
    } else {
      var p = Array.from(pointers.values())[0];
      last = p;
    }
  }
  glc.addEventListener("pointerup", up);
  glc.addEventListener("pointercancel", up);
  glc.addEventListener("wheel", function (e) {
    e.preventDefault();
    setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
  }, { passive: false });
  document.getElementById("zin").addEventListener("click", function () { setZoom(zoom * 1.5); });
  document.getElementById("zout").addEventListener("click", function () { setZoom(zoom / 1.5); });

  function tap(x, y) {
    if (!g) return;
    var best = null, bd = 56, bp = null;
    shown.forEach(function (it) { var d = Math.hypot(it[1][0] - x, it[1][1] - y); if (d < bd) { bd = d; best = it[0].id; } });
    marks.forEach(function (it) { var d = Math.hypot(it[1][0] - x, it[1][1] - y); if (d < bd) { bd = d; bp = it[0].id; } });
    if (bp != null) { focus = null; return openProject(bp); }
    if (best != null) return openCiv(best);
    var cell = cellAt(x, y);
    if (cell < 0) { focus = null; return; }
    var v = valueAt(cell);
    if (v >= 3 && civs[v - 3]) return openCiv(civs[v - 3].id);
    focus = null;
    if (v === 2 && ruinAt.has(cell)) {
      var r = ruinAt.get(cell);
      return toast(r[3] ? "Ruins of the old " + r[1] + " cities, left behind in year " + fmt(r[2]) + " when they all flew off to " + (r[3] === "moon" ? "the Moon." : "Mars.")
        : "Ruins of the ancient " + r[1] + ", who fell in year " + fmt(r[2]) + ".");
    }
    if (v) toast(view === "moon" ? "Empty moon dust. Nobody lives here yet." : view === "mars" ? "Empty red desert. Nobody lives here yet." : "Empty land. Nobody lives here yet.");
    else toast(view === "mars" ? "The ice cap. Far too cold to live on." : "Open sea.");
  }

  function toast(t) {
    toastEl.textContent = t;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 2600);
  }

  // ------------------------------------------------------------ cards

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function openCard(build) {
    cardEl.textContent = "";
    cardRow.textContent = "";
    cardEl.appendChild(el("p", "soft", "Looking it up..."));
    dim.hidden = false;
    build();
  }
  function closeCard() { dim.hidden = true; }
  dim.addEventListener("click", function (e) { if (e.target === dim) closeCard(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeCard(); });

  function rowButton(text, fn) {
    var b = el("button", null, text);
    b.type = "button";
    b.addEventListener("click", fn);
    cardRow.appendChild(b);
    return b;
  }
  function chip(parent, text, fn) {
    var b = el("button", "chip", text);
    b.type = "button";
    b.addEventListener("click", fn);
    parent.appendChild(b);
  }

  function drawing(strokes, ps) {
    var c = el("canvas");
    c.width = 220; c.height = 220;
    var x = c.getContext("2d"), f = squeeze(strokes || []);
    x.lineCap = "round"; x.lineJoin = "round";
    f.forEach(function (s, si) {
      var pts = s.map(function (p) { return [20 + p[0] * 180, 20 + p[1] * 180]; });
      if (pts.length === 1) pts.push([pts[0][0] + 0.1, pts[0][1]]);
      var p = penOf(ps, si);
      x.globalAlpha = p && (p.pen === 4 || p.pen === 5) ? 0.6 : 1;
      x.lineWidth = 7 * (p ? PEN_WIDE[p.pen] : 1);
      if (p && p.pen === 6) {
        // rainbow: the colour runs along the line
        var run = 0;
        for (var i = 1; i < pts.length; i++) {
          x.beginPath(); x.moveTo(pts[i - 1][0], pts[i - 1][1]); x.lineTo(pts[i][0], pts[i][1]);
          run += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
          x.strokeStyle = "hsl(" + Math.round(run * 3 % 360) + ",80%,52%)";
          x.stroke();
        }
        return;
      }
      x.strokeStyle = p ? p.col : INK;
      x.beginPath();
      pts.forEach(function (q, i) { if (i) x.lineTo(q[0], q[1]); else x.moveTo(q[0], q[1]); });
      var L = pts.length;
      if (p && p.pen === 8 && L > 3 && Math.hypot(pts[0][0] - pts[L - 1][0], pts[0][1] - pts[L - 1][1]) < 30) {
        x.fillStyle = p.col; x.fill();
      }
      x.stroke();
    });
    x.globalAlpha = 1;
    return c;
  }

  function openCiv(id) {
    focus = id;
    openCard(function () {
      api("/api/civ/" + id).then(function (c) {
        cardEl.textContent = "";
        var head = el("div", "head");
        if (c.d && c.d.length) head.appendChild(drawing(c.d, c.ps));
        var hv = el("div");
        var h = el("h3", null, "The " + c.n);
        h.id = "card-title";
        hv.appendChild(h);
        hv.appendChild(el("p", null, c.alive ? c.en + " age · " + fmt(c.pop) + " Scrawlies · " + c.towns + " town" + (c.towns === 1 ? "" : "s") +
          (c.wd === "moon" ? " · on the Moon" : c.wd === "mars" ? " · on Mars" : "")
          : "Fell in year " + fmt(c.fell) + ", after " + c.age + " years. Peak " + fmt(c.peak) + " Scrawlies."));
        head.appendChild(hv);
        cardEl.appendChild(head);
        if (c.removed) cardEl.appendChild(el("p", "soft", "Removed from the Globe because players reported it as rude."));
        else if (c.hidden) cardEl.appendChild(el("p", "soft", "Their drawing is hidden."));
        if (c.wild) cardEl.appendChild(el("p", "soft", "A wild civilization the Globe made itself, so nobody is alone."));
        var mood = c.happy > 70 ? "cheerful" : c.happy > 45 ? "content" : c.happy > 25 ? "grumpy" : "miserable";
        var t = "Born " + String(c.born).toLowerCase() + ", they have lived " + c.age + " years. Right now they are " + mood + ".";
        if (c.golden) t += " It is their golden age!";
        if (c.relics > 0) t += " They have dug up " + c.relics + " ancient ruin" + (c.relics === 1 ? "" : "s") + ".";
        cardEl.appendChild(el("p", "soft", t));
        if (c.town_names && c.town_names.length) cardEl.appendChild(el("p", "soft", "Towns: " + c.town_names.join(", ") + "."));
        if (c.projects && c.projects.length) {
          cardEl.appendChild(el("h4", null, "Big projects"));
          c.projects.forEach(function (p) {
            chip(cardEl, p.n + ": " + [p.pct + "% built", "finished", "abandoned"][Math.max(0, Math.min(2, p.st))], function () { openProject(p.id); });
          });
        }
        if (c.rel && c.rel.length) {
          cardEl.appendChild(el("h4", null, "Neighbours"));
          var ul = el("ul");
          var words = { war: "at war", trade: "trading", friendly: "friendly", wary: "wary", neutral: "neutral" };
          c.rel.forEach(function (o) {
            var li = el("li");
            li.appendChild(o.id != null && civById.has(o.id) ? link(o.n, o.id) : document.createTextNode(o.n));
            li.appendChild(document.createTextNode(": " + (words[o.s] || o.s)));
            ul.appendChild(li);
          });
          cardEl.appendChild(ul);
        }
        cardEl.appendChild(el("h4", null, "Their story"));
        var st = el("ul");
        (c.story || []).forEach(function (e) { var li = el("li", null, "Year " + fmt(e.y) + ": "); linked(li, e.t, e.l, c.id); st.appendChild(li); });
        cardEl.appendChild(st);
        if (!c.wild && !c.hidden) {
          var b = rowButton("Report as rude", function () {
            if (b.dataset.sure) { report(c.id); closeCard(); } else { b.dataset.sure = "1"; b.textContent = "Tap again to report"; }
          });
        }
        if (c.alive) rowButton("Show on globe", function () { goWorld(c.wd || "earth"); turnTo = cellLL(c.home); zoom = Math.max(zoom, 4); closeCard(); });
        rowButton("Close", closeCard);
      }).catch(function (e) { cardEl.textContent = ""; cardEl.appendChild(el("p", null, e.message)); rowButton("Close", closeCard); });
    });
  }

  function openProject(id) {
    openCard(function () {
      api("/api/project/" + id).then(function (p) {
        cardEl.textContent = "";
        var h = el("h3", null, p.n);
        h.id = "card-title";
        cardEl.appendChild(h);
        cardEl.appendChild(el("p", "soft", p.what));
        cardEl.appendChild(el("p", null, p.st === 0 ? "Being built: " + p.pct + "% done. Work started in year " + fmt(p.y0) + "."
          : p.st === 1 ? "Finished in year " + fmt(p.y1) + ", after " + (p.y1 - p.y0) + " years of work."
          : "Abandoned in year " + fmt(p.y1) + ", " + p.pct + "% finished."));
        cardEl.appendChild(el("h4", null, "The builders"));
        (p.by || []).forEach(function (b) {
          var tag = !b.alive ? " (fallen)" : p.st === 0 && !b.now ? " (walked off)" : "";
          chip(cardEl, "The " + b.n + tag, function () { openCiv(b.id); });
        });
        cardEl.appendChild(el("h4", null, "Its story"));
        var st = el("ul");
        (p.story || []).forEach(function (e) { var li = el("li", null, "Year " + fmt(e.y) + ": "); linked(li, e.t, e.l); st.appendChild(li); });
        cardEl.appendChild(st);
        var here = projects.find(function (q) { return q.id === id; });
        if (here && here.k !== "ring" && here.k !== "moon") rowButton("Show on globe", function () { goWorld(here.wd); turnTo = cellLL(here.c); zoom = Math.max(zoom, 3); closeCard(); });
        rowButton("Close", closeCard);
      }).catch(function (e) { cardEl.textContent = ""; cardEl.appendChild(el("p", null, e.message)); rowButton("Close", closeCard); });
    });
  }

  // a web visitor gets a random key too, so reports can be counted once each
  function key() {
    var k = "";
    try { k = localStorage.getItem("globe-key") || ""; } catch (e) {}
    if (!/^[0-9a-f]{32}$/.test(k)) {
      var a = new Uint8Array(16);
      crypto.getRandomValues(a);
      k = Array.from(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
      try { localStorage.setItem("globe-key", k); } catch (e) {}
    }
    return k;
  }
  function report(id) {
    fetch(SERVER + "/api/report", { method: "POST", headers: { "Content-Type": "application/json", "X-Scrawl-Key": key() }, body: JSON.stringify({ civ: id }) })
      .then(function () { toast("Thanks for telling us. If enough players report it, it gets removed."); })
      .catch(function () { toast("Couldn't send that. Try again later."); });
  }

  function fmt(n) { return Math.round(n).toLocaleString("en"); }

  // ------------------------------------------------------------ start

  window.addEventListener("resize", resize);
  resize();
  if (!setupGL()) {
    statsEl.textContent = "Your browser can't draw the Globe. Try a newer browser.";
    return;
  }
  (document.fonts && document.fonts.load ? document.fonts.load("20px 'Patrick Hand'") : Promise.resolve()).catch(function () {}).then(function () {});
  refresh();
  requestAnimationFrame(function (now) { t0 = now; frame(now); });
})();
