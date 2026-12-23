// Doodle Drift page: reads the public world records from the race server.
(function () {
  "use strict";
  var SERVER = "https://drift.scrawlization.com";
  var h = location.hostname;
  if (h === "localhost" || h === "127.0.0.1") {
    var m = /[?&]server=([^&]+)/.exec(location.search);
    if (m) SERVER = decodeURIComponent(m[1]);
  }
  var TRACKS = [["table", "Kitchen Table"], ["tub", "Bubble Bathtub"], ["hall", "Long Hallway"], ["desk", "Homework Desk"],
    ["fridge", "Fridge Shelves"], ["bed", "Under the Bed"], ["sand", "Garden Sandpit"], ["toy", "Toy Box"],
    ["prim", "Caveman Camp"], ["anc", "Ancient Village"], ["med", "Medieval Crossroads"], ["ind", "Smokestack City"], ["mod", "Skyscraper City"],
    ["fut", "Future Highway"], ["lun", "Lunar Federation"], ["belt", "Asteroid Belt"], ["mars", "Mars Republic"],
    ["ship", "The Mothership"], ["board", "Blackboard"], ["shelf", "Bookshelf"]];
  // Secret or later-update tracks: listed once somebody has a time on them.
  var LATER = { belt: 1, shelf: 1 };
  var NAMES = {};
  TRACKS.forEach(function (t) { NAMES[t[0]] = t[1]; });

  var $ = function (id) { return document.getElementById(id); };
  var data = null, pick = "table", back = false, boards = {};

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function trackName(id) {
    var r = /_r$/.test(id);
    var b = id.replace(/_r$/, "");
    return (NAMES[b] || "A drawn track") + (r ? " (backwards)" : "");
  }
  function fmt(t) {
    var m = Math.floor(t / 60), s = t - m * 60;
    return m + ":" + (s < 10 ? "0" : "") + s.toFixed(2);
  }
  function get(path) {
    return fetch(SERVER + path, { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    });
  }
  function countdown(sec) {
    var d = Math.floor(sec / 86400), hr = Math.floor(sec % 86400 / 3600), mn = Math.max(1, Math.floor(sec % 3600 / 60));
    return d > 0 ? d + (d === 1 ? " day " : " days ") + hr + " h" : hr > 0 ? hr + " h " + mn + " min" : mn + " min";
  }
  function current() { return pick + (back ? "_r" : ""); }

  function drawGrid() {
    var g = $("grid");
    g.textContent = "";
    TRACKS.forEach(function (t) {
      if (LATER[t[0]] && !(data && (data.records[t[0]] || data.records[t[0] + "_r"]))) return;
      var id = t[0] + (back ? "_r" : "");
      var b = el("button", "dd-t" + (t[0] === pick ? " on" : ""));
      b.type = "button";
      b.appendChild(el("span", "dd-tn", t[1]));
      var rec = data && data.records[id];
      b.appendChild(el("span", "dd-tr", rec ? fmt(rec.t) + " " + rec.name : "no time yet"));
      b.onclick = function () { pick = t[0]; drawGrid(); drawPanel(); };
      g.appendChild(b);
    });
  }

  function drawPanel() {
    var id = current();
    $("pname").textContent = trackName(id);
    var ol = $("top10");
    var show = function (b) {
      ol.textContent = "";
      if (!b.top.length) {
        ol.appendChild(el("li", "dd-empty", "Nobody has raced this one online yet. The first time sent in is the world record!"));
      }
      b.top.forEach(function (r) {
        var li = el("li", r.rank === 1 ? "wr" : "");
        li.appendChild(el("span", "dd-rk", r.rank + "."));
        li.appendChild(el("span", "dd-nm", r.name));
        li.appendChild(el("span", "dd-tm", fmt(r.t)));
        ol.appendChild(li);
      });
      $("pcount").textContent = b.count ? b.count + (b.count === 1 ? " racer" : " racers") + " on this track" : "";
    };
    if (!data) { ol.textContent = ""; $("pcount").textContent = ""; return; }
    if (boards[id]) return show(boards[id]);
    ol.textContent = "";
    ol.appendChild(el("li", "dd-empty", "Loading…"));
    get("/api/public/board?track=" + encodeURIComponent(id)).then(function (b) {
      boards[id] = b;
      if (current() === id) show(b);
    }).catch(function () {
      if (current() === id) { ol.textContent = ""; ol.appendChild(el("li", "dd-empty", "Couldn't load this board. Try again in a moment.")); }
    });
  }

  function drawTop() {
    $("daily").querySelector(".dd-big").textContent = trackName(data.daily);
    var c = data.cup, box = $("cup"), now = Date.now() / 1000;
    $("cupname").textContent = c.name || "Weekend cup";
    box.querySelector(".dd-big").textContent = c.tracks.map(trackName).join(", ");
    var ol = box.querySelector(".dd-mini");
    ol.textContent = "";
    var when = el("li", "dd-when", c.open ? "Open now, closes in " + countdown(c.closes - now) : "Opens Friday, in " + countdown(c.opens - now));
    ol.appendChild(when);
    c.top.slice(0, 3).forEach(function (r) {
      var li = el("li");
      li.appendChild(el("span", "dd-rk", r.rank + "."));
      li.appendChild(el("span", "dd-nm", r.name));
      li.appendChild(el("span", "dd-tm", fmt(r.t)));
      ol.appendChild(li);
    });
    if (c.open && !c.top.length) ol.appendChild(el("li", "dd-empty", "No finishers yet."));
    var n = data.racers;
    $("status").textContent = n ? n + (n === 1 ? " racer" : " racers") + " online so far" + (data.hub ? ", " + data.hub + " drawn tracks shared" : "") + "." : "No times yet. Be the first!";
  }

  $("back").onchange = function () { back = this.checked; drawGrid(); drawPanel(); };

  function load() {
    get("/api/public").then(function (d) {
      data = d;
      drawTop(); drawGrid(); drawPanel();
    }).catch(function () {
      $("status").textContent = "The race server is having a nap. Try again soon.";
      $("status").className = "dd-status off";
      drawGrid();
    });
  }
  drawGrid();
  load();
  setInterval(function () { if (!document.hidden && data) { boards = {}; load(); } }, 60000);
})();
