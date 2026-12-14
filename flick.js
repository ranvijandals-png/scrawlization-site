// Flick Fight page: reads this week's ladder (names and points only) from the game's online server.
(function () {
  "use strict";
  var SERVER = "https://flick.scrawlization.com";
  var h = location.hostname;
  if (h === "localhost" || h === "127.0.0.1") {
    var m = /[?&]server=([^&]+)/.exec(location.search);
    if (m) SERVER = decodeURIComponent(m[1]);
  }
  var $ = function (id) { return document.getElementById(id); };
  var shown = false;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  function draw(d) {
    var ol = $("top10"), top = (d.top || []).slice(0, 10);
    ol.textContent = "";
    if (!top.length) ol.appendChild(el("li", "dd-empty", "No points yet this week. The first win takes number 1!"));
    top.forEach(function (r, i) {
      var li = el("li", i === 0 ? "wr" : "");
      li.appendChild(el("span", "dd-rk", (i + 1) + "."));
      li.appendChild(el("span", "dd-nm", r.name));
      li.appendChild(el("span", "dd-tm", plural(r.pts, "point", "points")));
      ol.appendChild(li);
    });
    var n = d.players || 0;
    $("count").textContent = n > top.length ? plural(n, "team", "teams") + " on the ladder this week" : "";
    $("status").className = "dd-status";
    $("status").textContent = n ? plural(n, "team", "teams") + " scored this week." : "Nobody has scored yet this week.";
    shown = true;
  }

  function load() {
    fetch(SERVER + "/api/ladder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      cache: "no-store"
    }).then(function (r) {
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    }).then(draw).catch(function () {
      if (shown) return;
      $("status").textContent = "The Flick Fight server is having a nap. Try again soon.";
      $("status").className = "dd-status off";
      $("top10").textContent = "";
    });
  }
  load();
  setInterval(function () { if (!document.hidden) load(); }, 60000);
})();
