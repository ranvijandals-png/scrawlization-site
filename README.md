# scrawlization.com

The Scrawlization website, served by GitHub Pages.

- index.html: landing page
- privacy.html: privacy policy (link this in the Play Console)
- world-delete.html: how to delete a Scrawlie Card and Globe data. Its address, https://scrawlization.com/world-delete, is both the "Delete account URL" and "Delete data URL" in World's Play Console listing, so don't rename it.
- CNAME: the custom domain
- drift.html, drift.css, drift.js: Doodle Drift page; reads world records from https://drift.scrawlization.com/api/public (race server in the Scrawlization-Drift repo). Test locally with ?server=http://127.0.0.1:PORT on localhost.
- depths.html, depths.css, depths.js: Doodle Depths page; reads this week's Ink Spill ladder from https://depths.scrawlization.com/api/public (server in the Scrawlization-Depths repo). Uses drift.css for the shared game-page pieces. Test locally with ?server=http://127.0.0.1:PORT on localhost.
- flick.html, flick.js: Flick Fight page (not linked from the home page yet); reads this week's ladder (team names and points) from POST https://flick.scrawlization.com/api/ladder (server in the Scrawlization repo, flick-server/). Uses drift.css and depths.css for the shared pieces. Test locally with ?server=http://127.0.0.1:PORT on localhost.
- drift-delete.html: how to ask for Doodle Drift data to be deleted. Its address, https://scrawlization.com/drift-delete, is both the "Delete account URL" (Scrawlie Card) and "Delete data URL" in Doodle Drift's Play Console listing, so don't rename it.
- flick-privacy.html: Flick Fight's own privacy policy (link this in Flick Fight's Play Console listing).
- sitemap.xml, robots.txt: for search engines. Add a new public page to sitemap.xml and bump its lastmod.
- Pages for games that aren't announced yet, and the World privacy policy and shared terms that name them, carry `<meta name="robots" content="noindex">`. When a game goes public, remove that line from its pages, give them the same head tags as drift.html, and add them to sitemap.xml.
