# scrawlization.com

The Scrawlization website, served by GitHub Pages.

- index.html: landing page
- privacy.html: privacy policy (link this in the Play Console)
- CNAME: the custom domain
- drift.html, drift.css, drift.js: Doodle Drift page; reads world records from https://drift.scrawlization.com/api/public (race server in the Scrawlization-Drift repo). Test locally with ?server=http://127.0.0.1:PORT on localhost.
- depths.html, depths.css, depths.js: Doodle Depths page; reads this week's Ink Spill ladder from https://depths.scrawlization.com/api/public (server in the Scrawlization-Depths repo). Uses drift.css for the shared game-page pieces. Test locally with ?server=http://127.0.0.1:PORT on localhost.
