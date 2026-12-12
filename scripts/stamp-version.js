// Appends a build version to the app's JS and CSS URLs so a new deploy is
// never served from a stale cache.
//
// index.html references js/app.js and css/styles.css by a filename that never
// changes. Cache-Control: must-revalidate is supposed to handle that, but
// mobile browsers - iOS home-screen pages especially - hold onto the old copy
// anyway. Changing the URL is the only reliable fix.
//
// Runs as Vercel's buildCommand. Deliberately fail-safe: on any error it
// leaves index.html untouched and exits 0, so a stamping problem can never
// take the site down. Worst case is the old caching behaviour.

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'index.html');

try {
  const version = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 8)
    || String(Date.now());

  let html = fs.readFileSync(FILE, 'utf8');

  // Strip any existing stamp first so repeated builds do not stack them.
  html = html
    .replace(/(src|href)="(js\/app\.js|css\/styles\.css)(\?v=[^"]*)?"/g,
      (_m, attr, file) => `${attr}="${file}?v=${version}"`);

  fs.writeFileSync(FILE, html);

  const stamped = (html.match(/\?v=/g) || []).length;
  console.log(`stamp-version: tagged ${stamped} asset(s) with v=${version}`);
} catch (err) {
  console.error('stamp-version: skipped (' + err.message + ')');
}
