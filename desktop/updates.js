'use strict';

/*
 * Works out whether GitHub has a newer version. No Electron in here, so it can be tested on its own.
 */

const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

function parseVersion(text) {
  const m = typeof text === 'string' && text.length <= 60 ? VERSION_RE.exec(text) : null;
  return m && { main: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] };
}

/** Above 0 when a is newer than b, by the usual rules: 1.0.0-beta.2 < 1.0.0-beta.10 < 1.0.0. */
function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) if (a.main[i] !== b.main[i]) return a.main[i] - b.main[i];
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xn = /^\d+$/.test(x), yn = /^\d+$/.test(y);
    if (xn && yn) return Number(x) - Number(y);
    if (xn !== yn) return xn ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** The newest release after `current`, or null. Only people already on a beta are offered betas. */
function pickUpdate(releases, current) {
  const mine = parseVersion(current);
  if (!mine || !Array.isArray(releases)) return null;
  let best = null;
  for (const r of releases) {
    const v = r && !r.draft ? parseVersion(r.tag_name) : null;
    if (!v) continue;
    if ((r.prerelease || v.pre.length) && !mine.pre.length) continue;
    if (compareVersions(v, mine) > 0 && (!best || compareVersions(v, best.v) > 0)) best = { v, tag: r.tag_name };
  }
  return best && { version: best.tag.replace(/^v/, ''), tag: best.tag };
}

module.exports = { parseVersion, compareVersions, pickUpdate };
