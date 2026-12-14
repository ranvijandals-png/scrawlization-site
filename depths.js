// Doodle Depths page: reads the public Ink Spill ladder from the game's online server.
(function () {
  "use strict";
  var SERVER = "https://depths.scrawlization.com";
  var h = location.hostname;
  if (h === "localhost" || h === "127.0.0.1") {
    var m = /[?&]server=([^&]+)/.exec(location.search);
    if (m) SERVER = decodeURIComponent(m[1]);
  }
  var BUILDS = { fighter: "Fighter", archer: "Archer", caster: "Caster" };
  var $ = function (id) { return document.getElementById(id); };
  var data = null, got = 0;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function clock(t) {
    var mn = Math.floor(t / 60), s = Math.round(t - mn * 60);
    return mn + ":" + (s < 10 ? "0" : "") + s;
  }
  function countdown(sec) {
    sec = Math.max(0, sec);
    var d = Math.floor(sec / 86400), hr = Math.floor(sec % 86400 / 3600), mn = Math.max(1, Math.floor(sec % 3600 / 60));
    return d > 0 ? d + (d === 1 ? " day " : " days ") + hr + " h" : hr > 0 ? hr + " h " + mn + " min" : mn + " min";
  }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function row(r, who) {
    var li = el("li", r.rank === 1 ? "wr" : "");
    li.appendChild(el("span", "dd-rk", r.rank + "."));
    li.appendChild(el("span", "dd-nm", r.name));
    if (who) li.appendChild(el("span", "dp-who", "Lv " + r.lv + (BUILDS[r.build] ? " " + BUILDS[r.build] : "")));
    li.appendChild(el("span", "dd-tm", "page " + r.page + " · " + clock(r.t)));
    return li;
  }

  function draw() {
    var ol = $("top10");
    ol.textContent = "";
    if (!data.ladder.length) ol.appendChild(el("li", "dd-empty", "Nobody has mopped up a page yet this week. The first one in is number 1!"));
    data.ladder.forEach(function (r) { ol.appendChild(row(r, true)); });
    $("count").textContent = data.n > data.ladder.length ? plural(data.n, "player", "players") + " on the ladder this week" : "";
    var last = $("last");
    last.textContent = "";
    if (!data.last.length) last.appendChild(el("li", "dd-empty", "No ladder last week."));
    data.last.forEach(function (r) { last.appendChild(row(r, false)); });
    var wb = data.wb, bar = $("wbbar");
    if (!wb) {
      $("wb").textContent = "No shared fight yet";
      bar.hidden = true;
    } else if (wb.down) {
      $("wb").textContent = "Beaten by " + plural(wb.players, "player", "players");
      bar.hidden = true;
    } else {
      $("wb").textContent = Math.round(wb.hp * 100) + "% left, " + plural(wb.players, "player", "players") + " fighting";
      bar.hidden = false;
      bar.firstChild.style.width = Math.round(wb.hp * 100) + "%";
    }
    $("status").className = "dd-status";
    $("status").textContent = data.players ? plural(data.players, "player", "players") + " online so far, " + data.town + " in town right now." : "No players yet. Be the first!";
    tick();
  }
  function tick() {
    if (data) $("ends").textContent = countdown(data.ends - (Date.now() - got) / 1000);
  }

  function load() {
    fetch(SERVER + "/api/public", { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    }).then(function (d) {
      data = d;
      got = Date.now();
      draw();
    }).catch(function () {
      if (data) return;
      $("status").textContent = "The Doodle Depths server is having a nap. Try again soon.";
      $("status").className = "dd-status off";
      $("top10").textContent = "";
      $("ends").textContent = "?";
      $("wb").textContent = "?";
    });
  }
  load();
  setInterval(function () { if (!document.hidden) load(); }, 60000);
  setInterval(tick, 30000);
})();
