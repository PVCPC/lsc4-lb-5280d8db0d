// LSC4 "Your fleet" for the progress map: Sign in with GitHub, then your own lsc4-fleet board, full screen, the way the
// fleet portal (portal/index.html) draws it: Team progress, You, Batch timeline, Agents, Pull requests, Usage and limits,
// Activity and Closest misses, on the portal's wallpapers. Add it to a page with one tag, at the end of <body>:
//   <script src="fleet-panel.js"></script>          (fleet-panel.css and walls/ sit next to it)
// It draws inside its own shadow root, so the map's themes and this board's styles never reach each other.
// Team progress, the You card and your feed events come from the map's own feed.json, worked out for the signed-in login
// the way the portal's server.py (parse_feed) does. The rest is your PC's portal state, which report.py sends to the
// lsc4-signin Worker; its /status answers only with the signed-in person's own board.
// Its buttons (Start, Stop, Finish batches, Test alerts, Restart, the safe settings) post a command from a fixed list to
// the Worker's mailbox; that person's PC picks it up, runs it through its own portal's API and posts the answer back.
// Markup, styles and drawing code are the fleet portal's (index.html, style.css, app.js), used with its author's OK.
// All text from outside goes through esc().
(() => {
'use strict';
const API = 'https://lsc4-signin.billy-60b.workers.dev';
const HERE = document.currentScript.src;
const CSS = new URL('fleet-panel.css', HERE).href, WALLS = new URL('walls/', HERE).href;
const KEY = 'lsc4-session';
const POLL = 30;   // seconds between reads while the board is open (each fleet posts every 30 s)

// ---- session: /callback sends people back with #lsc4-session=<token>; keep it and take it out of the address bar ----
const hash = location.hash.match(/^#lsc4-session=([\w.-]+)$/);
if (hash) { localStorage.setItem(KEY, hash[1]); history.replaceState(null, '', location.pathname + location.search); }
const claims = t => {   // only to show the login and drop an expired token; the Worker checks the signature
  try { const o = JSON.parse(atob(t.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))); return o.exp * 1000 > Date.now() ? o : null; } catch { return null; }
};
let token = localStorage.getItem(KEY), me = token && claims(token), last = null, timer = 0, tick = 0;
let FEED = null, feedAt = 0, feedErr = null;
if (!me) { localStorage.removeItem(KEY); token = null; }

// ---- helpers, as in the portal (app.js) ----
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = n => (n ?? 0).toLocaleString();
const ms = t => t == null ? NaN : typeof t === 'number' ? (t > 1e12 ? t : t * 1000) : Date.parse(t);
const ago = t => {
  const s = Math.max(0, (Date.now() - ms(t)) / 1000);
  if (!isFinite(s)) return '?';
  return s < 60 ? Math.round(s) + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? (s / 3600).toFixed(1) + ' h ago' : Math.round(s / 86400) + ' d ago';
};
const until = t => {
  const s = (ms(t) - Date.now()) / 1000;
  if (!isFinite(s)) return '?';
  if (s <= 0) return 'now';
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
};
const kb = b => b >= 1048576 ? (b / 1048576).toFixed(2) + ' MB' : b >= 1024 ? (b / 1024).toFixed(1) + ' KB' : (b || 0) + ' B';
const tok = n => n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n || 0);
const band = r => r >= 0.85 ? 'hi' : r >= 0.6 ? 'mid' : 'lo';
const pct = r => Math.round(r * 100) + '%';
const days = t => (Date.now() - ms(t)) / 86400000;
const EVERY = { me: 300, agents: 5, fleet: 3, feed: 60, prs: 60, usage: 60, mycpp: 1800, near: 600 };
const REPO = { cpp: 'C++', rust: 'Rust' };
// the portal's provider logos (portal/*.svg), by file name, as data: URLs
const LOGOS = { "claude-code.svg": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+DQogIDx0aXRsZT5DbGF1ZGUgQ29kZTwvdGl0bGU+DQogIDxwYXRoIGNsaXAtcnVsZT0iZXZlbm9kZCINCiAgICAgICAgZD0iTTIwLjk5OCAxMC45NDlIMjR2My4xMDJoLTN2My4wMjhoLTEuNDg3VjIwSDE4di0yLjkyMWgtMS40ODdWMjBIMTV2LTIuOTIxSDlWMjBINy40ODh2LTIuOTIxSDZWMjBINC40ODd2LTIuOTIxSDNWMTQuMDVIMFYxMC45NWgzVjVoMTcuOTk4djUuOTQ5ek02IDEwLjk0OWgxLjQ4OFY4LjEwMkg2djIuODQ3em0xMC41MSAwSDE4VjguMTAyaC0xLjQ5djIuODQ3eiINCiAgICAgICAgZmlsbD0iI0Q5Nzc1NyINCiAgICAgICAgZmlsbC1ydWxlPSJldmVub2RkIiAvPg0KPC9zdmc+", "openai.svg": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjE4MC41IDE4MC41IDM1NC42NzQgMzU0LjY3NCI+PHBhdGggZD0iTTUwOC43NDkgMzE3LjM5OWM4LjAyOC0zMC4wODUuMjQyLTYzLjUxNS0yMy4zNi04Ny4xMTctMjMuNjAxLTIzLjYwMS01Ny4wMjktMzEuMzg3LTg3LjExNi0yMy4zNTktMjIuMDQyLTIxLjk5NS01NC44ODMtMzEuOTY3LTg3LjEyNS0yMy4zMjctMzIuMjQyIDguNjM4LTU1LjY5OCAzMy42OTYtNjMuNzg4IDYzLjc2NS0zMC4wNjkgOC4wOS01NS4xMjcgMzEuNTQ5LTYzLjc2NSA2My43ODgtOC42MzggMzIuMjQyIDEuMzMyIDY1LjA4MyAyMy4zMjkgODcuMTI1LTguMDI4IDMwLjA4NS0uMjQxIDYzLjUxNSAyMy4zNiA4Ny4xMTcgMjMuNjAxIDIzLjYwMSA1Ny4wMjkgMzEuMzg4IDg3LjExNyAyMy4zNTkgMjIuMDQxIDIxLjk5NSA1NC44ODUgMzEuOTY3IDg3LjEyNCAyMy4zMjkgMzIuMjQyLTguNjM4IDU1LjY5OC0zMy42OTUgNjMuNzg4LTYzLjc2NCAzMC4wNy04LjA5MSA1NS4xMjctMzEuNTQ5IDYzLjc2NS02My43ODlzLTEuMzMxLTY1LjA4My0yMy4zMjktODcuMTI0em0tMzcuODUtNzIuNjIzYzE1Ljk5MyAxNS45OTQgMjIuNTg5IDM3LjgyNSAxOS43ODggNTguNjM2bC03NS4xMS00My4zNjZhMTAuMjMgMTAuMjMgMCAwIDAtMTAuMjMyIDBsLTg3Ljk0NCA1MC43NzR2LTMzLjI5NGE2LjU5IDYuNTkgMCAwIDEgMy4yNzUtNS42ODlsNjYuOTY4LTM4LjY2M2MyNi41MzQtMTQuODIxIDYwLjcwMi0xMC45NTEgODMuMjU3IDExLjYwMnptLTExMy4wNjIgNjYuMzY4IDQwLjQzOCAyMy4zNDd2NDYuNjk0bC00MC40MzggMjMuMzQ3LTQwLjQzOS0yMy4zNDd2LTQ2LjY5NHptLTkzLjA2MS00MS40NTFjLjQzMS0zMC4zODggMjAuODY4LTU4LjA0NCA1MS42NzctNjYuMyAyMS44NDctNS44NTMgNDQuMDUyLS42NDkgNjAuNjc0IDEyLjE4bC03NS4xMTMgNDMuMzY0YTEwLjIzIDEwLjIzIDAgMCAwLTUuMTE2IDguODYxdjEwMS41NDhsLTI4LjgzMy0xNi42NDdhNi41OSA2LjU5IDAgMCAxLTMuMjg5LTUuNjgydi03Ny4zMjZ6bS02MS4zODUgNDYuNzYxYzUuODUzLTIxLjg0NiAyMS40NjMtMzguNDc2IDQwLjg4NS00Ni40NTV2ODYuNzMxYzAgMy42NTQgMS45NSA3LjAzMyA1LjExNiA4Ljg2MWw4Ny45NDUgNTAuNzc0LTI4LjgzNCAxNi42NDhhNi41OSA2LjU5IDAgMCAxLTYuNTY0LjAwN2wtNjYuOTY4LTM4LjY2M2MtMjYuMTAzLTE1LjU2OC0zOS44MzMtNDcuMDk2LTMxLjU4LTc3LjkwM00yNDQuNzc1IDQ3MC45Yy0xNS45OTQtMTUuOTk0LTIyLjU4OS0zNy44MjUtMTkuNzg5LTU4LjYzNmw3NS4xMSA0My4zNjZhMTAuMjQgMTAuMjQgMCAwIDAgMTAuMjMyIDBsODcuOTQ1LTUwLjc3NHYzMy4yOTNhNi41OSA2LjU5IDAgMCAxLTMuMjc2IDUuNjlsLTY2Ljk2OCAzOC42NjNjLTI2LjUzNCAxNC44Mi02MC43MDIgMTAuOTUtODMuMjU3LTExLjYwMnptMjA2LjEyMi0yNC45MThjLS40MzEgMzAuMzg5LTIwLjg2OCA1OC4wNDUtNTEuNjc3IDY2LjMwMS0yMS44NDcgNS44NTMtNDQuMDUyLjY0OS02MC42NzMtMTIuMTgxbDc1LjExMi00My4zNjRhMTAuMjMgMTAuMjMgMCAwIDAgNS4xMTYtOC44NjFWMzQ2LjMyOWwyOC44MzQgMTYuNjQ4YTYuNTkgNi41OSAwIDAgMSAzLjI4OCA1LjY4MnY3Ny4zMjZ6bTYxLjM4NS00Ni43NjFjLTUuODUzIDIxLjg0Ny0yMS40NjMgMzguNDc2LTQwLjg4NSA0Ni40NTV2LTg2LjczYTEwLjIzIDEwLjIzIDAgMCAwLTUuMTE2LTguODYxbC04Ny45NDUtNTAuNzc0IDI4LjgzNC0xNi42NDhhNi41OSA2LjU5IDAgMCAxIDYuNTY0LS4wMDhsNjYuOTY4IDM4LjY2M2MyNi4xMDMgMTUuNTY5IDM5LjgzNCA0Ny4wOTcgMzEuNTggNzcuOTAzIi8+PC9zdmc+", "meta.svg": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNTYiIGhlaWdodD0iMTcxIiBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJ4TWlkWU1pZCIgdmlld0JveD0iMCAwIDI1NiAxNzEiPjxkZWZzPjxsaW5lYXJHcmFkaWVudCBpZD0iYSIgeDE9IjEzLjg3OCUiIHgyPSI4OS4xNDQlIiB5MT0iNTUuOTM0JSIgeTI9IjU4LjY5NCUiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiMwMDY0RTEiLz48c3RvcCBvZmZzZXQ9IjQwJSIgc3RvcC1jb2xvcj0iIzAwNjRFMSIvPjxzdG9wIG9mZnNldD0iODMlIiBzdG9wLWNvbG9yPSIjMDA3M0VFIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMDA4MkZCIi8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9ImIiIHgxPSI1NC4zMTUlIiB4Mj0iNTQuMzE1JSIgeTE9IjgyLjc4MiUiIHkyPSIzOS4zMDclIj48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjMDA4MkZCIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMDA2NEUwIi8+PC9saW5lYXJHcmFkaWVudD48L2RlZnM+PHBhdGggZmlsbD0iIzAwODFGQiIgZD0iTTI3LjY1MSAxMTIuMTM2YzAgOS43NzUgMi4xNDYgMTcuMjggNC45NSAyMS44MiAzLjY3NyA1Ljk0NyA5LjE2IDguNDY2IDE0Ljc1MSA4LjQ2NiA3LjIxMSAwIDEzLjgwOC0xLjc5IDI2LjUyLTE5LjM3MiAxMC4xODUtMTQuMDkyIDIyLjE4Ni0zMy44NzQgMzAuMjYtNDYuMjc1bDEzLjY3NS0yMS4wMWM5LjQ5OS0xNC41OTEgMjAuNDkzLTMwLjgxMSAzMy4xLTQxLjgwNkMxNjEuMTk2IDQuOTg1IDE3Mi4yOTggMCAxODMuNDcgMGMxOC43NTggMCAzNi42MjUgMTAuODcgNTAuMyAzMS4yNTdDMjQ4LjczNSA1My41ODQgMjU2IDgxLjcwNyAyNTYgMTEwLjcyOWMwIDE3LjI1My0zLjQgMjkuOTMtOS4xODcgMzkuOTQ2LTUuNTkxIDkuNjg2LTE2LjQ4OCAxOS4zNjMtMzQuODE4IDE5LjM2M3YtMjcuNjE2YzE1LjY5NSAwIDE5LjYxMi0xNC40MjIgMTkuNjEyLTMwLjkyNyAwLTIzLjUyLTUuNDg0LTQ5LjYyMy0xNy41NjQtNjguMjczLTguNTc0LTEzLjIzLTE5LjY4NC0yMS4zMTMtMzEuOTA3LTIxLjMxMy0xMy4yMiAwLTIzLjg1OSA5Ljk3LTM1LjgxNSAyNy43NS02LjM1NiA5LjQ0NS0xMi44ODIgMjAuOTU2LTIwLjIwOCAzMy45NDRsLTguMDY2IDE0LjI4OWMtMTYuMjAzIDI4LjcyOC0yMC4zMDcgMzUuMjcxLTI4LjQwOCA0Ni4wNy0xNC4yIDE4LjkxLTI2LjMyNCAyNi4wNzYtNDIuMjg3IDI2LjA3Ni0xOC45MzUgMC0zMC45MS04LjItMzguMzI1LTIwLjU1NkMyLjk3MyAxMzkuNDEzIDAgMTI2LjIwMiAwIDExMS4xNDhsMjcuNjUxLjk4OFoiLz48cGF0aCBmaWxsPSJ1cmwoI2EpIiBkPSJNMjEuODAyIDMzLjIwNkMzNC40OCAxMy42NjYgNTIuNzc0IDAgNzMuNzU3IDAgODUuOTEgMCA5Ny45OSAzLjU5NyAxMTAuNjA1IDEzLjg5N2MxMy43OTggMTEuMjYxIDI4LjUwNSAyOS44MDUgNDYuODUzIDYwLjM2OGw2LjU4IDEwLjk2N2MxNS44ODEgMjYuNDU5IDI0LjkxNyA0MC4wNyAzMC4yMDUgNDYuNDkgNi44MDIgOC4yNDMgMTEuNTY1IDEwLjcgMTcuNzUyIDEwLjcgMTUuNjk1IDAgMTkuNjEyLTE0LjQyMiAxOS42MTItMzAuOTI3bDI0LjM5My0uNzY2YzAgMTcuMjUzLTMuNCAyOS45My05LjE4NyAzOS45NDYtNS41OTEgOS42ODYtMTYuNDg4IDE5LjM2My0zNC44MTggMTkuMzYzLTExLjM5NSAwLTIxLjQ5LTIuNDc1LTMyLjY1NC0xMy4wMDctOC41ODItOC4wODMtMTguNjE1LTIyLjQ0My0yNi4zMzQtMzUuMzUybC0yMi45Ni0zOC4zNTJDMTE4LjUyOCA2NC4wOCAxMDcuOTYgNDkuNzMgMTAxLjg0NSA0My4yM2MtNi41NzgtNi45ODgtMTUuMDM2LTE1LjQyOC0yOC41MzItMTUuNDI4LTEwLjkyMyAwLTIwLjIgNy42NjYtMjcuOTYzIDE5LjM5TDIxLjgwMiAzMy4yMDZaIi8+PHBhdGggZmlsbD0idXJsKCNiKSIgZD0iTTczLjMxMiAyNy44MDJjLTEwLjkyMyAwLTIwLjIgNy42NjYtMjcuOTYzIDE5LjM5LTEwLjk3NiAxNi41NjgtMTcuNjk4IDQxLjI0NS0xNy42OTggNjQuOTQ0IDAgOS43NzUgMi4xNDYgMTcuMjggNC45NSAyMS44Mkw5LjAyNyAxNDkuNDgyQzIuOTczIDEzOS40MTMgMCAxMjYuMjAyIDAgMTExLjE0OCAwIDgzLjc3MiA3LjUxNCA1NS4yNCAyMS44MDIgMzMuMjA2IDM0LjQ4IDEzLjY2NiA1Mi43NzQgMCA3My43NTcgMGwtLjQ0NSAyNy44MDJaIi8+PC9zdmc+", "amazon-badge.svg": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMDI0IDEwMjQiPg0KICAgPGNpcmNsZSBjeD0iNTEyIiBjeT0iNTEyIiByPSI1MTIiIHN0eWxlPSJmaWxsOiNmOTAiLz4NCiAgIDxwYXRoIGQ9Ik0yNTYuOSA2NDAuNWMxLjUtMi41IDQtMi42IDcuNC0uNSA3Ny42IDQ1IDE2Mi4xIDY3LjYgMjUzLjMgNjcuNiA2MC45IDAgMTIxLTExLjQgMTgwLjMtMzRsNi43LTNjMi45LTEuMyA1LTIuMSA2LjMtMi44IDQuOC0xLjkgOC4zLTEgMTEuMiAyLjggMi42IDMuNyAxLjkgNy4yLTIuNiAxMC4yLTUuNSA0LjEtMTIuOCA4LjgtMjEuNSAxNC0yNi41IDE1LjktNTYuMyAyOC4xLTg5LjMgMzYuOC0zMi43IDguNy02NSAxMy05Ni40IDEzLTQ4LjMgMC05NC4xLTguNS0xMzcuMy0yNS4zLTQzLjEtMTYuOS04MS41LTQwLjgtMTE1LjktNzEuNS0yLjEtMS42LTMuMi0zLjItMy4yLTQuNyAwLTEgLjQtMS45IDEuMS0yLjhsLS4xLjJ6bTE0MC4yLTEzMi43YzAtMjEuNCA1LjMtMzkuOCAxNS45LTU1IDEwLjYtMTUuMiAyNS0yNi43IDQzLjUtMzQuNSAxNy03LjEgMzcuNS0xMi4zIDYyLjEtMTUuNCA4LjMtMSAyMi0yLjIgNDEtMy43di03LjljMC0xOS44LTIuMi0zMy4zLTYuNC00MC02LjQtOS4yLTE2LjYtMTMuOS0zMC43LTEzLjloLTMuOWMtMTAuMiAxLTE5LjEgNC4yLTI2LjYgOS44LTcuNSA1LjgtMTIuMyAxMy40LTE0LjQgMjMuNC0xLjMgNi40LTQuNCA5LjktOS4zIDEwLjlsLTUzLjgtNi43Yy01LjMtMS4zLTcuOS0zLjgtNy45LTguMyAwLTEgLjEtMS45LjUtMy4yIDUuMy0yNy41IDE4LjItNDggMzguOC02MS41IDIwLjgtMTMuMSA0NC44LTIwLjggNzIuNC0yMi40aDExLjVjMzUuMiAwIDYzLjEgOS4zIDgzIDI3LjUgMi45IDMuMiA1LjggNi40IDguNiAxMC4yIDIuNiAzLjUgNC44IDYuNyA2IDkuNiAxLjYgMi45IDMuMiA3IDQuMiAxMi4yIDEuMyA1LjQgMi4yIDkgMi45IDEwLjkuNiAyLjIgMS4zIDYuNCAxLjYgMTMuMS4yIDYuNy40IDEwLjUuNCAxMS44djExMi43YzAgOCAxLjMgMTUuNCAzLjUgMjIuMSAyLjIgNi43IDQuNSAxMS41IDYuNyAxNC40bDEwLjkgMTQuNGMxLjkgMi45IDIuOSA1LjUgMi45IDcuNyAwIDIuNi0xLjMgNC44LTMuOCA2LjctMjUuNiAyMi40LTM5LjcgMzQuNi00MS45IDM2LjUtMy41IDIuOS04IDMuMi0xMy40IDEtNC4yLTMuNS04LTcuMS0xMS4yLTEwLjZsLTYuNi03LjRjLTEuMy0xLjYtMy41LTQuNS02LjgtOWwtNi40LTkuM2MtMTcuMyAxOC45LTM0LjIgMzAuNy01MS4yIDM1LjUtMTAuNSAzLjItMjMuMyA0LjgtMzkuMSA0LjgtMjMuNyAwLTQzLjUtNy4zLTU4LjktMjIuMS0xNS40LTE0LjctMjMtMzUuNS0yMy02Mi43bC0xLjEtMS42em04MC05LjRjMCAxMi4xIDMgMjEuOCA5LjEgMjkuMSA2LjEgNy4zIDE0LjQgMTAuOSAyNC43IDEwLjkgMSAwIDIuMy0uMSA0LjItLjQgMS45LS4zIDIuOS0uNSAzLjUtLjUgMTMuMS0zLjQgMjMtMTEuOCAzMC40LTI1LjEgMy41LTYgNi4xLTEyLjQgNy43LTE5LjQgMS45LTYuOCAyLjYtMTIuNiAyLjktMTcuMS4zLTQuMi4zLTExLjUuMy0yMS40VjQ0M2MtMTcuOSAwLTMxLjcgMS4zLTQxIDMuOC0yNy4yIDcuNy00MSAyNS00MSA1MS45bC0uNy0uNHYuMXptMTk1LjYgMTUwYy42LTEuMyAxLjYtMi4zIDIuOC0zLjYgNy43LTUuMiAxNS4yLTguOCAyMi40LTEwLjcgMTEuNy0yLjggMjMuMy00LjcgMzQuNC01LjEgMy0uMyA2IDAgOC44LjYgMTMuOSAxLjMgMjIuNCAzLjYgMjUgNyAxLjMgMS45IDEuOSA0LjkgMS45IDguM3YzLjJjMCAxMC45LTMgMjMuNy04LjkgMzguNHMtMTQuMiAyNi42LTI0LjcgMzUuOWMtMS42IDEuMy0zIDEuOS00LjIgMS45LS42IDAtMS4zIDAtMS45LS4zLTEuOS0uOS0yLjMtMi42LTEuNC01LjEgMTEuNS0yNi45IDE3LjItNDUuNyAxNy4yLTU2LjMgMC0zLjItLjYtNS44LTEuOS03LjMtMy4xLTMuNS0xMS43LTUuNS0yNi4xLTUuNS01LjIgMC0xMS40LjMtMTguNiAxLTcuNyAxLTE0LjkgMS45LTIxLjMgMi45LTEuOSAwLTMuMi0uMy0zLjgtLjktLjYtLjYtLjgtMS0uNC0xLjYgMC0uNC4xLS42LjQtMS4zdi0xLjNsLjMtLjJ6IiBzdHlsZT0iZmlsbDojZmZmIi8+DQo8L3N2Zz4NCg==" };
const LOGO = { Codex: 'openai.svg', Claude: 'claude-code.svg' };
const logo = (n, src) => (src = LOGOS[src || LOGO[n] || LOGO[String(n).split(' ')[0]]]) ? `<span class="logo"><img src="${esc(src)}" alt=""></span>`
  : `<span class="logo letter">${esc(String(n || '?')[0].toUpperCase())}</span>`;
const GH = '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>';
const avatar = size => `https://github.com/${encodeURIComponent(me.login)}.png?size=${size}`;

// ---- feed.json -> team and personal numbers, read the way the portal's server.py (parse_feed) reads them ----
const GROUPS = ['Proven', 'Flat, proof owed', 'Tested, not proven', 'Written, no test yet', 'Mentioned, not written', 'Still to decompile'];
function parseFeed(f, ME) {
  const ch = f.charts || {}, dd = ch.days || [];
  if (!dd.length) return null;
  const d = dd[dd.length - 1], g = d.slice(1, 7), b = d.slice(7, 13), sum = a => a.reduce((x, y) => x + y, 0);
  const n = sum(g) || 1, B = sum(b) || 1, pc = (x, t) => t ? Math.round(10000 * x / t) / 100 : 0;
  const [cppN, cppB] = d.length > 14 ? [d[13], d[14]] : [0, 0];
  const team = { day: d[0], functions: sum(g), bytes: sum(b), groups: g.map((x, i) => [GROUPS[i], x, b[i]]),
    rust: [sum(g.slice(0, 4)), pc(sum(g.slice(0, 4)), n), pc(sum(b.slice(0, 4)), B)], proven: [g[0], pc(g[0], n), pc(b[0], B)],
    cpp: [cppN, pc(cppN, n), pc(cppB, B), cppB] };
  const newest = k => ((ch[k] || []).at(-1) || [])[1] || {}, lb = newest('lb'), cpp = newest('cpp'), lo = ME.toLowerCase();
  const of = o => Object.entries(o).filter(([who]) => who.toLowerCase() === lo).map(([, v]) => v);   // a name may be spelt two ways
  const rust = of(lb).reduce((a, v) => [a[0] + v[0], a[1] + v[1]], [0, 0]), mine = of(cpp).reduce((a, v) => a + v, 0);
  const me = { rust_bytes: rust[0], proven_bytes: rust[1], cpp_fns: mine, cpp_share: pc(mine, cppN),
    cpp_rank: mine ? 1 + Object.values(cpp).filter(v => v > mine).length : null, cpp_people: Object.keys(cpp).length, prs14: of(ch.pp || {})[0] || [] };
  const events = f.events || [], gates = {};
  for (const e of [...events].reverse()) if (e.k === 'gate') gates[String(e.n)] = [e.t, e.x];   // newest first in the feed: the newest gate line per PR wins
  return { generated_at: f.generated_at, sum: f.sum, team, me, mine: events.filter(e => String(e.who || '').toLowerCase() === lo).slice(0, 40), gates };
}
// the site's live branch through GitHub's file server (minutes fresh, no API limit to share with the map), else the copy beside the page
const site = location.hostname.match(/^([^.]+)\.github\.io$/), siteRepo = location.pathname.split('/')[1];
const FEEDS = [`https://raw.githubusercontent.com/${site && siteRepo ? site[1] + '/' + siteRepo : 'PVCPC/lsc4-lb-5280d8db0d'}/live/feed.json`, 'feed.json'];
async function readFeed() {
  for (const u of FEEDS) {
    try {
      const r = await fetch(u, { cache: 'no-cache' });
      if (!r.ok) continue;
      const f = await r.json();
      if (!FEED || !(f.generated_at < FEED.generated_at)) FEED = f;   // an older feed is never drawn over a newer one
      feedAt = Date.now(); feedErr = null;
      return;
    } catch { /* the next source */ }
  }
  feedErr = 'could not read feed.json';
}

// ---- the board: the portal's page (index.html); its buttons send commands to your PC ----
const BOARD = `<div id="bg" aria-hidden="true"></div>
<header class="top">
  <div class="wrap top-in">
    <div class="brand"><span class="dot" id="pulse"></span> LSC4 <b>agent portal</b></div>
    <div class="top-r">
      <span class="muted" id="clock"></span>
      <button id="btn-notify" title="Show a notification on this device when one of your PRs merges or closes, or a row is given up, while this page is open">Notifications</button>
      <button data-cmd="alerts" title="Raises a test merged and a test closed alert on your PC: a toast there, then a notification here if Notifications is on">Test alerts</button>
      <button id="btn-wall" title="Next wallpaper" hidden>Wallpaper</button>
      <button id="btn-set" title="Your agents: on or off, jobs, batch size, model">Settings</button>
      <span class="seg"><span class="seg-st" id="fleet-st"></span>
        <button data-cmd="start" class="go" title="Starts every agent that is on: it claims rows on GitHub in your name">Start<span class="long"> fleet</span></button>
        <button data-cmd="drain" title="Each agent finishes the batches in hand, claims no more, then stops">Finish batches</button>
        <button data-cmd="stop" class="halt" title="Stops every agent now; rows in progress go back in its queue">Stop<span class="long"> fleet</span></button></span>
      <img class="av" id="av" alt="">
      <button id="out" class="quiet" title="Sign out of the map on this browser">Sign out</button>
    </div>
    <button id="x" title="Back to the map" aria-label="Back to the map">✕</button>
  </div>
</header>
<main class="wrap">
  <section id="set-sec" hidden><div class="card">
    <div class="sec-h"><h2>Settings</h2><span class="muted small" id="set-st"></span></div>
    <div id="set"></div>
    <p class="muted small">Keys, paths and new agents stay on your PC's own Settings page: keys never come to the map. A change here
      takes effect when that agent restarts (its Restart button below).</p>
  </div></section>
  <div id="cmds" class="cmds" hidden aria-live="polite"></div>
  <div id="warn" class="warn" hidden></div>

  <section class="hero">
    <div class="card team">
      <div class="sec-h"><h1>Team progress</h1><span class="age" data-at="feed"></span></div>
      <p class="muted sub" id="team-sub"></p>
      <div id="team-bars"></div>
      <div class="stack" id="team-stack" aria-label="Every function by its map colour"></div>
      <div class="legend" id="team-legend"></div>
    </div>
    <div class="card me">
      <div class="sec-h"><h2 id="me-name">You</h2><span class="age" data-at="mycpp"></span></div>
      <div id="me"></div>
    </div>
  </section>

  <section id="nothing" hidden><div class="card"><h2>Nothing from your PC yet</h2><p class="muted">The PC app sends the rest of this board
    here once <b>Show my board on the LSC4 map</b> is ticked on its settings page. It sends every 30 seconds while it runs. Only you can see it,
    signed in as <b id="nothing-who"></b>.</p>
    <div class="get"><a class="dl" href="https://github.com/MaliceDevelops/lsc4-fleet/archive/refs/heads/main.zip">Download the PC app</a>
      <p>A small program that runs on your PC and hands map work to the AI you already use (Claude, Codex, or a local model).</p>
      <ol class="steps">
        <li>Unzip it anywhere. It needs Python 3.12 or newer (python.org).</li>
        <li>Double-click <span class="mono">start.cmd</span>. A black window sets it up (a minute or two the first time), then closes by itself.</li>
        <li>Your browser opens its settings page, <span class="mono">http://127.0.0.1:8787/settings.html</span>. The app keeps running in the background with no window.</li>
        <li>Fill in your XDK folder and game image, and add the AI you use. Its Setup check lists anything still missing.</li>
        <li>Tick <b>Show my board on the LSC4 map</b> and press Save settings. This board fills in within a minute.</li>
      </ol>
      <p class="muted small">The download is private for now: if GitHub shows 404, sign in to GitHub, or ask Malice for access.</p></div></div></section>

  <section id="fleet-sec" hidden>
    <div class="card">
      <div class="sec-h"><h2>Batch timeline</h2><span class="age" data-at="fleet"></span></div>
      <div id="fleet"></div>
      <div class="legend"><span style="--c:var(--cash)">exact</span><span style="--c:var(--wasted)">missed</span><span style="--c:var(--amber)">running</span><span style="--c:rgba(255,255,255,.18)">waiting</span></div>
    </div>
  </section>

  <section class="pc-sec">
    <div class="sec-h"><h2>Agents</h2><span class="age" data-at="agents"></span></div>
    <div class="agents" id="agents"></div>
  </section>

  <section class="two pc-sec">
    <div class="card">
      <div class="sec-h"><h2>Pull requests</h2><span class="age" data-at="prs"></span></div>
      <div id="slots"></div>
      <h3>Claimed issues</h3>
      <div id="claims"></div>
      <h3>Past pull requests</h3>
      <div id="past"></div>
    </div>
    <div class="card">
      <div class="sec-h"><h2>Usage and limits</h2><span class="age" data-at="usage"></span></div>
      <div id="usage"></div>
    </div>
  </section>

  <section class="two">
    <div class="card">
      <div class="sec-h"><h2>Activity</h2></div>
      <div id="activity"></div>
    </div>
    <div class="card pc-sec">
      <div class="sec-h"><h2>Closest misses</h2><span class="age" data-at="near"></span></div>
      <p class="muted small">Rows a harness worker got to 85% or more that are still unmatched on main.</p>
      <div id="near"></div>
    </div>
  </section>

  <footer class="muted small" id="foot"></footer>
</main>
<div id="tip"></div>`;

const host = document.createElement('div');
host.style.visibility = 'hidden';   // until its stylesheet is in
const root = host.attachShadow({ mode: 'open' });
root.innerHTML = `<link rel="stylesheet" href="${esc(CSS)}">
  <button class="open" id="open"></button>
  <div class="view" id="view" hidden role="dialog" aria-modal="true" aria-label="Your fleet">${BOARD}</div>`;
root.querySelector('link').onload = () => { host.style.visibility = ''; };
document.body.appendChild(host);
const $ = s => root.querySelector(s);

// ---- wallpaper: walls/walls.json beside this script lists the images, as in the portal ----
let walls = null, wall = +(localStorage.getItem('lsc4-fleet-wall') || 0);
const setWall = () => { if (!walls?.length) return; wall %= walls.length; $('#bg').style.backgroundImage = `url("${WALLS}${encodeURI(walls[wall])}")`; localStorage.setItem('lsc4-fleet-wall', wall); };
function readWalls() {
  if (walls) return;
  walls = [];
  fetch(WALLS + 'walls.json').then(r => r.ok ? r.json() : []).then(w => { walls = (Array.isArray(w) ? w : []).filter(x => typeof x === 'string'); $('#btn-wall').hidden = !walls.length; setWall(); }).catch(() => {});
}
$('#btn-wall').onclick = () => { wall++; setWall(); };

// ---- notifications: the portal's alerts (PR merged / closed while your PC's portal runs, rows given up in the feed),
//      as a notification on this device. The portal's merge animations stay on the PC (Test alerts). ----
const NKEY = 'lsc4-fleet-notify';
const notifyOn = () => 'Notification' in window && Notification.permission === 'granted' && localStorage.getItem(NKEY) === '1';
const drawNotify = () => { const b = $('#btn-notify'); b.setAttribute('aria-pressed', notifyOn()); b.disabled = !('Notification' in window); };
$('#btn-notify').onclick = async () => {
  if (notifyOn()) localStorage.setItem(NKEY, '0');
  else if ('Notification' in window && await Notification.requestPermission() === 'granted') localStorage.setItem(NKEY, '1');
  drawNotify();
  schedule();
};
function raise(a) {
  if (!notifyOn()) return;
  try {
    new Notification(a.kind === 'merged' ? 'PR merged' : a.kind === 'gaveup' ? 'Row given up' : 'PR closed',
      { body: (a.n ? `${REPO[a.repo] || ''} #${a.n}: ` : '') + a.title, icon: avatar(96) });
  } catch { /* a phone browser that only lets installed apps notify */ }
}
// The first reading only marks what already happened; alerts are for what happens while this page is open (or since its last visit).
function checkAlerts(S) {
  const ka = 'lsc4-fleet-alert:' + me.login, kg = 'lsc4-fleet-gaveup:' + me.login;
  if (S.pc) {
    const al = S.alerts || [], seen = localStorage.getItem(ka);
    if (seen === null) localStorage.setItem(ka, Math.max(0, ...al.map(a => a.id)));
    else for (const a of al) if (a.id > +seen) { raise(a); localStorage.setItem(ka, a.id); }
  }
  if (S.feed) {
    const gave = S.feed.mine.filter(e => e.k === 'gaveup'), g = localStorage.getItem(kg);
    const newest = gave.reduce((m, e) => Math.max(m, ms(e.t)), +(g || 0));
    if (g !== null) for (const e of gave) if (ms(e.t) > +g) raise({ kind: 'gaveup', repo: '', n: e.n, title: e.x });
    localStorage.setItem(kg, newest);
  }
}

// ---- panels: the portal's (app.js) ----
function drawAges(S) {
  root.querySelectorAll('.age[data-at]').forEach(el => {
    const k = el.dataset.at, at = S.at?.[k], err = S.err?.[k], now = k === 'feed' ? Date.now() / 1000 : S.now;
    el.classList.toggle('stale', !!err || (at && (now - at) > 3 * EVERY[k] + 15));
    el.textContent = err ? 'error: ' + err.slice(0, 120) : at ? 'read ' + ago(at) : S.pc || k === 'feed' ? 'reading…' : 'needs your PC';
    el.title = err || '';
  });
}

function drawTeam(F, mine) {
  if (!F) return;
  const T = F.team;
  $('#team-sub').textContent = `${num(T.functions)} functions · ${kb(T.bytes)} of game code · from the live page's feed, generated ${ago(F.generated_at)}`;
  $('#team-bars').innerHTML = [['Written in Rust', T.rust, 'rust'], ['Proven', T.proven, 'proven'], ['Matched in C++', T.cpp, 'cpp']].map(([name, v, k]) =>
    `<div class="bar-row ${k}"><div class="bar-top"><b>${name}</b><span class="num">${num(v[0])} fns · <b>${v[1]}%</b> of functions · <b>${v[2]}%</b> of code</span></div>
     <div class="track"><div class="fill" style="width:${+v[1]}%"></div><div class="fill code" style="width:${+v[2]}%" title="${+v[2]}% of the code"></div></div></div>`).join('');
  $('#team-stack').innerHTML = T.groups.map((g, i) => `<i style="width:${100 * g[1] / T.functions}%;background:var(--g${i})" title="${esc(g[0])}: ${num(g[1])} functions, ${kb(g[2])}"></i>`).join('');
  $('#team-legend').innerHTML = T.groups.map((g, i) => `<span style="--c:var(--g${i})">${esc(g[0])} <b class="num">${num(g[1])}</b></span>`).join('');
  const me = F.me, p14 = me.prs14 || [], top = Math.max(1, ...p14);
  $('#me').innerHTML = `<div class="big num">${num(me.cpp_fns)}</div>
    <div class="muted">C++ functions matched${me.cpp_rank ? ` · #${me.cpp_rank} of ${me.cpp_people} people` : ''} · ${me.cpp_share}% of the team's C++</div>
    <dl class="kv">
      <dt>Code size of my C++ matches</dt><dd>${mine ? `<b>${kb(mine.bytes)}</b> <span class="muted">(${num(mine.bytes)} bytes)</span>` : '…'}</dd>
      <dt>Share of all game code</dt><dd>${mine ? (100 * mine.bytes / T.bytes).toFixed(2) + '%' : '…'}</dd>
      <dt>Rust code written</dt><dd>${kb(me.rust_bytes)}</dd>
      <dt>Rust code proven</dt><dd>${kb(me.proven_bytes)}</dd>
      <dt>PRs merged, last 14 days</dt><dd>${num(p14.reduce((a, b) => a + b, 0))}</dd>
    </dl>
    <div class="spark" title="PRs merged per day, today on the right">${p14.map(x => `<i class="${x ? '' : 'z'}" style="height:${Math.max(8, 100 * x / top)}%" title="${+x}"></i>`).join('')}</div>`;
}

const spinner = '<span class="spinner"><span class="double-bounce1"></span><span class="double-bounce2"></span></span>';
const pill = st => `<span class="pill ${esc(st)}">${st === 'working' ? spinner : '<span class="still"></span>'}${esc(st[0].toUpperCase() + st.slice(1))}</span>`;

// "round 3 of 8 · pass 2 of 2": harness.py logs one event per round and restarts the round count at 1 for each pass
function roundsText(c, compiles) {
  if (!c || !c.rounds) return `${compiles.length} round${compiles.length === 1 ? '' : 's'}`;
  const last = compiles[compiles.length - 1], pass = Math.max(1, compiles.filter(x => x[0] === 1).length);
  return `round ${last ? last[0] : 0} of ${c.rounds}${c.passes > 1 ? ` · pass ${pass} of ${c.passes}` : ''}`;
}

function harnessRows(a) {
  const rows = (a.active || []).slice(0, 3).map(r => {
    const comp = r.compiles.filter(c => c[3] === 'compile'), last = r.compiles[r.compiles.length - 1];
    const top = Math.max(0, ...comp.map(c => c[1] / c[2]));
    const chips = r.compiles.map(c => c[3] === 'compile'
      ? `<span class="chip ${band(c[1] / c[2])}${c[1] / c[2] === top ? ' best' : ''}" title="round ${esc(c[0])}, ${ago(c[4])}">${esc(c[1])}/${esc(c[2])}</span>`
      : `<span class="chip lo" title="round ${esc(c[0])}: nothing compiled">${esc(c[3])}</span>`).join('');
    const at = a.claim?.rowof?.[r.addr];  // fleet rows: place in the batch, the same cell the timeline shows
    return `<div class="row"><div class="row-h"><span><b>${at ? `Row ${esc(at)} of ${esc(a.claim.total)}` : r.n && r.n !== '-' ? 'Row ' + esc(r.n) : 'Past the table'}</b> · <span class="mono">0x${esc(r.addr)}</span> · #${esc(r.issue)}</span>
      <span>best <b class="${band(r.best)}">${pct(r.best)}</b></span></div>
      <div class="chips">${chips || '<span class="muted small">waiting for the first compile…</span>'}</div>
      <div class="small muted">${last ? 'last compile ' + ago(last[4]) : 'started ' + ago(r.started)} · ${roundsText(a.claim, r.compiles)}${r.seed > 0 ? ' · seeded at ' + pct(r.seed) : ''}</div></div>`;
  });
  if ((a.active || []).length > 3) rows.push(`<div class="small muted">and ${a.active.length - 3} more rows in progress</div>`);
  if (!rows.length) {
    const r = (a.recent || [])[0];
    rows.push(r ? `<div class="row a-line"><b>last row</b><span class="mono">0x${esc(r.addr)}</span> <span class="tag ${r.exact ? 'EXACT' : 'miss'}">${r.exact ? 'EXACT' : 'miss'}</span> ${esc((r.score || []).join('/'))} · ${ago(r.done)}</div>`
      : `<div class="row small muted">No rows logged yet. The per-compile log starts with the next harness run.</div>`);
  }
  return rows.join('');
}

function agentCard(a) {
  let head = `${esc(a.name)}${a.lane ? ` <span class="muted">· ${esc(a.lane)}</span>` : ''}`, body = '', foot = [];
  if (a.kind === 'harness') {
    const c = a.claim, at = c && Math.min(c.total, c.done + c.running);  // the furthest row it has started
    const miss = c && c.done - c.exact;
    const took = c && c.mine && c.done + c.running;
    const claim = c && c.mine ? `<div class="claim"><div class="row-h small"><span>${c.batch ? `batch <b>${esc(c.batch)}</b> · ` : ''}took <b>${took}</b> of ${c.total} rows (${Math.round(100 * took / c.total)}%) · ${c.running} running</span>
      <span><span class="ok">${c.exact} exact</span>${miss ? ` · <span class="bad">${miss} missed</span>` : ''}</span></div>
      <div class="strip slim">${[...(c.cells || '')].map(k => `<i class="${esc(k)}"></i>`).join('') || '<i></i>'}</div></div>`
      : c && c.total ? `<div class="claim"><div class="row-h small"><span>${c.batch ? `batch <b>${esc(c.batch)}</b> · ` : ''}row <b>${at}</b> of <b>${c.total}</b> claimed · ${c.done} done · ${c.running} running</span>
      <span class="ok">${c.exact} exact</span></div>
      <div class="track slim" title="${c.done} of ${c.total} rows finished"><div class="fill" style="width:${100 * c.done / c.total}%"></div></div></div>` : '';
    const doing = c && c.activity ? `<div class="claim small"><span class="doing">⏳ ${esc(c.activity)}</span> <span class="muted">· for ${ago(c.since * 1000).replace(' ago', '')}</span></div>` : '';
    body = `<div class="a-model">${esc(a.model)}${a.port ? ` · proxy :${esc(a.port)} ${a.proxy ? '<span class="ok">up</span>' : '<span class="bad">down</span>'}` : ''}</div>` + doing + claim + harnessRows(a);
    foot = [`today ${a.today.rows} rows · <span class="ok">${a.today.exact} exact</span>`, `week ${a.week.exact} exact of ${a.week.rows}`,
      `tokens today ${tok(a.today.tok[0])} in / ${tok(a.today.tok[1])} out`, a.last ? 'last event ' + ago(a.last) : 'no events yet'];
  } else if (a.kind === 'codex') {
    body = `<div class="a-model">${esc(a.model || '')}</div>` + (a.threads.length ? a.threads.map(t => `<div class="row">
      <div class="row-h"><b>${esc(t.name || 'thread')}</b><span class="${t.working ? 'ok' : 'muted'}">${t.working ? 'working' : 'idle'} · ${ago(Date.now() / 1000 - t.age)}</span></div>
      ${t.cmd ? `<div class="a-line"><b>ran</b><span class="mono">${esc(t.cmd)}</span></div>` : ''}
      ${t.result ? `<div class="a-line"><b>result</b><span class="mono">${esc(t.result)}</span></div>` : ''}
      ${t.said ? `<div class="a-line"><b>said</b>${esc(t.said)}</div>` : ''}</div>`).join('')
      : '<div class="row small muted">No Codex thread in the last 6 hours.</div>');
    const t = a.threads[0]?.tokens;
    if (t) foot = [`newest thread: ${tok(t[0])} in (${tok(t[1])} cached) · ${tok(t[2])} out`];
  } else {
    body = `<div class="a-model">${esc(a.model || '')}</div>
      ${a.tool ? `<div class="row a-line"><b>doing</b>${esc(a.tool)}</div>` : ''}
      ${a.said ? `<div class="a-line"><b>said</b>${esc(a.said)}</div>` : ''}`;
    foot = [`session ${tok(a.tokens?.[0])} in · ${tok(a.tokens?.[1])} cache reads · ${tok(a.tokens?.[2])} out`, 'last ' + ago(a.last)];
  }
  const re = a.kind === 'harness' ? `<button class="mini" data-cmd="restart" data-agent="${esc(String(a.name).toLowerCase())}" ${CAN ? '' : 'disabled'} title="Stops this agent, then starts the fleet again">Restart</button>` : '';
  return `<div class="agent ${esc(a.state)}"><div class="a-head">${logo(a.name, a.logo)}<div><div class="a-name">${head}</div></div>${pill(a.state || 'idle')}${re}</div>
    ${body}<div class="a-foot">${foot.map(f => `<span>${f}</span>`).join('')}</div></div>`;
}

// uTorrent-style strip per fleet agent: one cell per row of the batch headed to its next PR, lowest address on the left
// elapsed h:mm:ss from epoch seconds t0 to t1 (or now)
const clock = (t0, t1) => {
  const d = Math.max(0, Math.floor((t1 || Date.now() / 1000) - t0)), p = n => String(n).padStart(2, '0');
  return `⏱ ${Math.floor(d / 3600)}:${p(Math.floor(d / 60) % 60)}:${p(d % 60)}`;
};
let FLEET = [];
function drawFleet(F) {
  FLEET = F || [];
  $('#fleet-sec').hidden = !(F && F.length);
  if (!F || !F.length) return;
  $('#fleet').innerHTML = F.map((t, ti) => {
    const n = k => t.cells.split(k).length - 1, done = n('e') + n('m');
    return `<div class="tl"><div class="row-h small"><span><b>${esc(t.agent[0].toUpperCase() + t.agent.slice(1))}</b> · batch <b>${esc(t.batch)}</b>${t.issue ? ' · #' + esc(t.issue) : ''} · ${t.pr ? 'in PR #' + esc(t.pr) : 'goes into the next PR'}${t.started ? ` · <span class="timer${t.ended ? ' done' : ''}" data-t0="${+t.started}" data-t1="${+t.ended || ''}" title="${t.ended ? 'first row started to last row finished' : 'time since its first row started'}">${clock(t.started, t.ended)}</span>` : ''}${t.activity ? ` · <span class="doing">${esc(t.activity)}</span>` : ''}</span>
      <span><b class="ok">${num(t.exact_bytes)}</b> / ${num(t.bytes)} bytes · <b>${done}</b> of <b>${t.cells.length}</b> rows · <span class="ok">${n('e')} exact</span> · <span class="bad">${n('m')} missed</span> · <span class="mid">${n('r')} running</span> · ${n('q')} waiting</span></div>
      <div class="strip">${[...t.cells].map((k, i) => `<i class="${esc(k)}" data-t="${ti}:${i}"></i>`).join('')}</div></div>`;
  }).join('');
}

// One styled tooltip for the whole board: timeline cells build theirs from FLEET, anything else uses its title
const TIP = $('#tip');
const STATE_NAME = { e: 'exact', m: 'missed', r: 'running', q: 'waiting' };
function tipFor(el) {
  if (el.dataset.t) {
    const [ti, i] = el.dataset.t.split(':').map(Number), t = FLEET[ti], k = t?.cells[i], tip = t?.tips?.[i];
    if (!tip) return null;
    const [addr, size, key, score] = tip;
    return `<div class="tip-h"><span class="sw ${esc(k)}"></span>Row ${i + 1} of ${t.cells.length} · <b>${STATE_NAME[k] || ''}</b></div>
      <div class="tip-addr">0x${esc(addr)}</div>
      <div class="tip-sub">${esc(size)} bytes${key ? ' · ' + esc(key) : ''}${score ? ' · ' + esc(score) : ''}</div>`;
  }
  if (el.hasAttribute('title')) { el.dataset.title = el.title; el.removeAttribute('title'); }  // keeps the browser's own tooltip away
  return el.dataset.title ? esc(el.dataset.title) : null;
}
$('#view').addEventListener('mouseover', e => {
  const el = e.target.closest?.('[data-t],[title],[data-title]'), h = el && tipFor(el);
  TIP.classList.toggle('on', !!h);
  if (h) TIP.innerHTML = h;
});
$('#view').addEventListener('mousemove', e => {
  if (!TIP.classList.contains('on')) return;
  const w = TIP.offsetWidth, hgt = TIP.offsetHeight;
  TIP.style.left = Math.min(innerWidth - w - 8, e.clientX + 14) + 'px';
  TIP.style.top = (e.clientY + 18 + hgt > innerHeight ? e.clientY - hgt - 12 : e.clientY + 18) + 'px';
});
$('#view').addEventListener('scroll', () => TIP.classList.remove('on'), { passive: true });

function drawPRs(P, gates) {
  if (!P) return;
  const slot = (key, p) => {
    const g = key === 'rust' && gates?.[p.number];
    return `<div class="slot"><div><a href="${esc(p.url)}" target="_blank" rel="noopener">#${esc(p.number)}</a> ${p.isDraft ? '<span class="chip mid">draft</span>' : ''}</div>
      <div class="t">${esc(p.title)}</div>
      <div class="chips">${(p.issues || []).map(i => `<span class="chip">#${esc(i)}</span>`).join('')}</div>
      <div class="muted small">open ${ago(p.createdAt)}${g ? ` · gate: ${esc(g[1])} ${ago(g[0])}` : ''}</div></div>`;
  };
  let slots = '', claims = [], past = [];
  for (const key of ['cpp', 'rust']) {
    const R = P[key];
    if (!R) continue;
    const open = R.prs.filter(p => p.state === 'OPEN').sort((a, b) => a.createdAt < b.createdAt ? -1 : 1);
    const cells = [0, 1, 2].map(i => open[i] ? slot(key, open[i]) : '<div class="slot free">Free slot</div>').concat(open.slice(3).map(p => slot(key, p)));
    slots += `<div class="repo"><div class="repo-h"><b>${REPO[key]} repo</b><span class="${open.length >= 3 ? 'bad' : 'muted'}">${open.length} of 3 open</span></div><div class="slots">${cells.join('')}</div></div>`;
    claims.push(...(R.claims || []).map(c => ({ ...c, key })));
    past.push(...R.prs.filter(p => p.state !== 'OPEN').map(p => ({ ...p, key })));
  }
  $('#slots').innerHTML = slots;
  $('#claims').innerHTML = claims.length ? '<div class="list">' + claims.map(c => `<div class="li"><span class="tag">${REPO[c.key]}</span>
    <a href="${esc(c.url)}" target="_blank" rel="noopener">#${esc(c.number)} ${esc(c.title)}</a><span class="${days(c.updatedAt) >= 6 ? 'bad' : 'muted'}">${ago(c.updatedAt)}</span></div>`).join('') + '</div>'
    : '<div class="small muted">No open issues assigned to you.</div>';
  past.sort((a, b) => (b.mergedAt || b.closedAt) > (a.mergedAt || a.closedAt) ? 1 : -1);
  $('#past').innerHTML = '<div class="list">' + past.slice(0, 14).map(p => `<div class="li"><span class="tag ${esc(p.state)}">${esc(p.state.toLowerCase())}</span>
    <a href="${esc(p.url)}" target="_blank" rel="noopener">${REPO[p.key]} #${esc(p.number)} ${esc(p.title)}</a><span class="muted">${ago(p.mergedAt || p.closedAt)}</span></div>`).join('') + '</div>';
}

const gauge = (label, w) => !w || w.pct == null ? '' : `<div class="gauge"><span>${label}</span><div class="track"><div class="fill${w.pct >= 90 ? ' hot' : ''}" style="width:${Math.min(100, +w.pct)}%"></div></div>
  <span class="num">${Math.round(w.pct)}% · ${w.resets == null ? 'not started' : 'resets in ' + until(w.resets)}</span></div>`;

function drawUsage(U) {
  if (!U) return;
  const box = (name, title, tag, inner) => `<div class="u"><div class="u-h">${logo(name, (U.agents || []).find(a => a.name === name)?.logo)}<b>${esc(title)}</b>${tag ? `<span class="tag">${esc(tag)}</span>` : ''}</div>${inner}</div>`;
  const err = e => `<div class="small err">${esc(e.err)}</div>${e.hint ? `<div class="small muted">Sign it in once: <span class="mono">${esc(e.hint)}</span></div>` : ''}`;
  let h = '';
  for (const k of Object.keys(U).filter(k => k.startsWith('Claude'))) {
    const C = U[k], old = Date.now() - ms(C.read) > 3600e3;
    h += box('Claude', k, C.plan && C.plan + ' plan', C.err ? err(C) : gauge('5 hours', C.windows?.[0]) + gauge('Week', C.windows?.[1]) +
      `<div class="small ${old ? 'mid' : 'muted'}">${C.cost != null ? `this session $${(+C.cost).toFixed(2)} at API prices (your plan covers it) · ` : ''}` +
      `as of ${ago(C.read)}${C.src === 'cache' ? ', when Claude Code last started' : ', from the status line'}</div>`);
  }
  for (const k of Object.keys(U).filter(k => k.startsWith('Codex'))) {
    const X = U[k];
    h += box('Codex', k, X.plan && X.plan + ' plan', X.err ? err(X) : gauge('5 hours', X.windows?.[0]) + gauge('Week', X.windows?.[1]) +
      `<div class="small ${X.reached ? 'bad' : 'muted'}">${X.reached ? 'Limit reached · ' : ''}credits: ${esc(X.credits?.unlimited ? 'unlimited' : X.credits?.balance ?? '0')}</div>`);
  }
  for (const M of U.agents || []) {   // one box per agent in the settings
    const A = M.aws, free = M.free_until && ms(M.free_until) > Date.now();
    const rl = Object.entries(M.rl || {}).filter(([, v]) => v);
    const title = `${M.name[0].toUpperCase() + M.name.slice(1)} (${M.keys > 1 ? M.keys + ' API keys' : String(M.connect).endsWith('-cli') ? 'subscription' : M.connect === 'litellm' ? 'via LiteLLM' : 'API key'})`;
    h += box(M.name, title, M.model, (A ? (A.err ? err(A) : `<div class="gauge"><span>Credits</span>
      <b class="num ${A.credits < 20 ? 'bad' : 'ok'}" style="grid-column:span 2">$${(+A.credits).toFixed(2)} ${esc(A.unit || '')} left · plan ends ${esc((A.expires || '').slice(0, 10))}</b></div>`) : '') +
      (M.free_until ? `<div class="small ${free ? 'ok' : ''}">${free ? `muse-ember-1.1 is free until Dec 15, 11:59 PM PT (${until(M.free_until)} left)` : `this week $${(+M.cost_week).toFixed(2)} at $0.07 / $0.35 per 1M tokens`}</div>` : '') +
      `<div class="small muted">tokens today ${tok(M.today?.[0])} in / ${tok(M.today?.[1])} out · week ${tok(M.week?.[0])} / ${tok(M.week?.[1])}</div>` +
      rl.map(([w, v]) => `<div class="small muted">${esc(w)} per-minute room: ${esc(Object.entries(v).filter(([k]) => k.includes('remaining')).map(([k, x]) => k.replace(/.*remaining-/, '') + ' ' + x).join(', '))}</div>`).join('') +
      (M.billing ? `<div class="small muted"><a href="${esc(M.billing)}" target="_blank" rel="noopener">billing page</a></div>` : ''));
  }
  $('#usage').innerHTML = h || '<div class="small muted">No agents yet: add one on your PC\'s settings page.</div>';
}

function drawActivity(S) {
  const items = [];
  for (const a of S.alerts || []) items.push({ t: ms(a.t), tag: a.kind, text: `${REPO[a.repo] || ''} #${a.n} ${a.title}` });
  for (const a of S.agents || []) for (const r of a.recent || [])
    items.push({ t: ms(r.done), tag: r.exact ? 'EXACT' : 'miss', text: `${a.name}${a.lane ? ' ' + a.lane : ''}: ${r.n && r.n !== '-' ? 'row ' + r.n + ' ' : ''}0x${r.addr} ${(r.score || []).join('/')}` });
  for (const e of S.feed?.mine || []) items.push({ t: ms(e.t), tag: e.k, text: (e.n ? '#' + e.n + ' ' : '') + (e.x || '') });
  items.sort((a, b) => b.t - a.t);
  $('#activity').innerHTML = items.length ? '<div class="list">' + items.slice(0, 30).map(i => `<div class="li"><span class="tag ${esc(i.tag)}">${esc(i.tag)}</span>
    <span>${esc(i.text)}</span><span class="muted">${ago(i.t)}</span></div>`).join('') + '</div>' : '<div class="small muted">Nothing yet. PR merges and closes since the portal started, your events in the live feed, and harness compiles land here.</div>';
}

function drawNear(N) {
  if (!N) return;
  $('#near').innerHTML = N.length ? '<div class="list">' + N.map(r => `<div class="li"><span class="mono">0x${esc(r[0])}</span>
    <span><b class="${band(r[1])}">${pct(r[1])}</b> <span class="muted">${esc(r[2])} · ${esc(r[3])}${r[4] && r[4] !== '-' ? ' · row ' + esc(r[4]) : ''}</span></span><span></span></div>`).join('') + '</div>'
    : '<div class="small muted">None right now.</div>';
}

function drawWarnings(S, w) {
  for (const [k, R] of Object.entries(S.prs || {})) {
    const open = R.prs.filter(p => p.state === 'OPEN').length;
    if (open >= 3) w.push(`${REPO[k]} repo: all 3 PR slots are full. No new PR there until one merges.`);
    for (const c of R.claims || []) if (days(c.updatedAt) >= 6) w.push(`${REPO[k]} #${c.number} has had no activity for ${Math.floor(days(c.updatedAt))} days. At 7, others may take it.`);
  }
  const acts = Object.values(S.prs || {}).flatMap(R => R.prs.flatMap(p => [p.createdAt, p.mergedAt, p.closedAt])).filter(Boolean).map(ms);
  if (acts.length && (Date.now() - Math.max(...acts)) / 86400000 >= 12) w.push('No PR activity for 12 days: hand-outs close after 14 days without a claim, comment, push or PR.');
  for (const [k, X] of Object.entries(S.usage || {})) if (k.startsWith('Codex') && X.reached) w.push(`${k} has hit a usage limit. The 5-hour window resets in ${until(X.windows?.[0]?.resets)}.`);
  for (const M of S.usage?.agents || []) {
    const A = M.aws;
    if (A && A.credits != null && A.credits < 20) w.push(`AWS credits are down to $${(+A.credits).toFixed(2)}: ${M.name} runs on them.`);
    if (M.free_until && ms(M.free_until) > Date.now() && ms(M.free_until) - Date.now() < 2 * 86400000) w.push(`Muse Ember stops being free in ${until(M.free_until)} (${M.name}).`);
  }
  if (S.setup?.draining) w.push('Finishing the batches in hand: your fleet claims no more and stops when they are done. Start fleet takes this away.');
  if (S.pc && !S.setup) w.push("Your PC's lsc4-fleet is older than this board's buttons: update it and restart its portal to use them.");
  if (S.agents && !S.agents.some(a => a.kind === 'harness')) w.push('No agents set up yet: open Settings on your PC\'s portal to add one.');
  $('#warn').hidden = !w.length;
  $('#warn').innerHTML = w.map(x => `<div>${esc(x)}</div>`).join('');
}

// ---- commands: a button posts one to the mailbox; your PC picks it up (every 10 s while this board is open) and answers ----
const CMD = { start: 'Start fleet', stop: 'Stop fleet', drain: 'Finish batches', alerts: 'Test alerts', restart: 'Restart', set: 'Settings' };
const SURE = {
  start: () => 'Start your fleet?\n\nIt claims rows on GitHub in your name and works through them until you stop it.',
  stop: () => 'Stop your fleet now?\n\nEvery agent stops at once; the rows in progress go back in its queue for next time.',
  restart: a => `Restart ${a.agent}?\n\nIt stops ${a.agent}, then starts the fleet again: any agent that isn't running starts too, and claims rows on GitHub in your name.`,
};
const SAYS = { sending: 'sending…', pending: 'sent… waiting for your PC', running: 'your PC is on it…', done: 'done ✓', failed: 'failed',
  expired: 'expired: your PC did not pick it up within 2 minutes, so it never ran' };
let CAN = false, sending = null;
async function send(command, args = {}) {
  if (SURE[command] && !confirm(SURE[command](args))) return;
  sending = { command, args, state: 'sending', created: Date.now() / 1000 };
  drawCmds();
  try {
    const r = await fetch(API + '/command', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command, args }) });
    if (r.status === 401) return signOut();
    const o = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(o.error || 'the sign-in server answered ' + r.status);
    sending = null;
    await load();   // shows it as sent, then reads every 3 s until your PC answers
  } catch (e) {
    sending = { ...sending, state: 'failed', result: "couldn't send it: " + (e.message || e) };
    drawCmds();
  }
}
const busy = () => sending?.state === 'sending' || (last?.commands || []).some(c => (c.state === 'pending' || c.state === 'running') && last.now - c.created < 180);
function drawCmds() {
  const all = [...(sending ? [sending] : []), ...(last?.commands || [])].slice(0, 3);
  $('#cmds').hidden = !all.length;
  $('#cmds').innerHTML = all.map(c => {
    const what = CMD[c.command] + (c.args?.agent ? ' ' + c.args.agent : '') +
      (c.command === 'set' ? ': ' + Object.entries(c.args).filter(([k]) => k !== 'agent').map(([k, v]) => `${k} ${v === '' ? '(default)' : v}`).join(', ') : '');
    return `<div class="cmd ${esc(c.state)}"><b>${esc(what)}</b><span class="st">${esc(SAYS[c.state] || c.state)}${c.state === 'failed' && c.result ? ': ' + esc(c.result) : ''}</span>
      <span class="muted when">${ago(c.created)}</span>${c.state === 'done' && c.result ? `<div class="out">${esc(c.result)}</div>` : ''}</div>`;
  }).join('');
}
$('#view').addEventListener('click', e => {
  const b = e.target.closest('button[data-cmd]');
  if (b && !b.disabled) send(b.dataset.cmd, b.dataset.agent ? { agent: b.dataset.agent } : {});
});

// Settings: only what is safe from a web page (on/off, jobs, batch size, model). Your PC sends no key, and takes none.
const CONNECT = { direct: 'API key', litellm: 'through LiteLLM', 'claude-cli': 'Claude subscription', 'codex-cli': 'ChatGPT subscription', 'opencode-cli': 'OpenCode free models' };
let setDrawn = '';
$('#btn-set').onclick = () => {
  const on = $('#set-sec').hidden;
  $('#set-sec').hidden = !on;
  $('#btn-set').setAttribute('aria-pressed', on);
  setDrawn = '';
  drawSet(state());
  if (on) $('#view').scrollTo({ top: 0, behavior: 'smooth' });   // it is the first thing on the board
};
function drawSet(S) {
  const U = S.setup, k = JSON.stringify(U || null);
  $('#set-st').textContent = U ? (U.running.length ? 'running: ' + U.running.join(', ') : 'the fleet is stopped') : '';
  // never redrawn under an edit; a saved change comes back with your PC's next board
  if ($('#set-sec').hidden || k === setDrawn || root.querySelector('#set form.dirty')) return;
  setDrawn = k;
  $('#set').innerHTML = U?.agents?.length ? U.agents.map(a => `<form class="set-row" data-agent="${esc(a.name)}">
      <div class="set-name"><b>${esc(a.name)}</b><span class="muted small">${esc(CONNECT[a.connect] || a.connect)}${a.helps ? ' · helps ' + esc(a.helps) : ''} ·
        ${U.running.includes(a.name) ? '<span class="ok">running</span>' : 'not running'}</span></div>
      <label class="on"><input type="checkbox" name="enabled" ${a.enabled ? 'checked' : ''}> On</label>
      <label>Jobs <input type="number" name="jobs" min="1" max="16" required value="${+a.jobs}"></label>
      <label>Batch <input type="number" name="batch" min="1" max="500" required value="${+a.batch}"></label>
      <label class="grow">Model <input name="model" value="${esc(a.model || '')}" maxlength="100" pattern="[\\w.:\\/@\\-]*" spellcheck="false" placeholder="default"></label>
      <button type="submit" ${CAN ? '' : 'disabled'}>Save</button></form>`).join('')
    : `<p class="muted">${S.pc ? "Your PC's lsc4-fleet is older than these settings: update it and restart its portal." : 'Nothing from your PC yet.'}</p>`;
}
$('#set').addEventListener('input', e => e.target.form?.classList.add('dirty'));
$('#set').addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target, a = (last?.data?.setup?.agents || []).find(x => x.name === f.dataset.agent);
  if (!a) return;
  const v = { enabled: f.elements.enabled.checked, jobs: +f.elements.jobs.value, batch: +f.elements.batch.value, model: f.elements.model.value.trim() }, args = { agent: a.name };
  for (const k in v) if (v[k] !== (a[k] ?? '')) args[k] = v[k];
  f.classList.remove('dirty');
  if (Object.keys(args).length > 1) send('set', args);
});

// ---- the map's button, opening and closing the board ----
// The portal's state as the board reads it: your PC's report (if any), its team numbers from the map's feed.
function state() {
  const D = last?.data || null;
  const S = { ...(D || {}), at: { ...(D?.at || {}) }, err: { ...(D?.err || {}) }, now: D?.now || Date.now() / 1000, pc: D, feed: null };
  delete S.at.feed; delete S.err.feed;
  if (FEED) { S.feed = parseFeed(FEED, me.login); S.at.feed = feedAt / 1000; }
  if (feedErr) S.err.feed = feedErr;
  return S;
}

const isOpen = () => !$('#view').hidden;
let scrollWas = '';
function setOpen(on) {
  if (on !== isOpen()) {
    $('#view').hidden = !on;
    if (on) {
      if (!document.querySelector('link[data-lsc4-fonts]'))   // the portal's fonts; a shadow root can't load its own
        document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" data-lsc4-fonts href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Inter+Tight:wght@600;700;800;900&display=swap">');
      readWalls();
      scrollWas = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      draw();
      load();
      $('#x').focus();
      tick = setInterval(() => {   // the clock and the batch clocks tick between reads
        $('#clock').textContent = new Date().toLocaleTimeString();
        for (const el of root.querySelectorAll('.timer:not(.done)')) el.textContent = clock(+el.dataset.t0);
      }, 1000);
    } else {
      document.documentElement.style.overflow = scrollWas;
      clearInterval(tick);
      TIP.classList.remove('on');
    }
  }
  schedule();
}
// read every POLL s while the board is open and looked at, or all the time while notifications are on; every 3 s while a command is out
let fast = false;
function schedule() {
  clearInterval(timer);
  fast = isOpen() && busy();
  if (token && (isOpen() || notifyOn())) timer = setInterval(() => { if (!document.hidden || notifyOn()) load(); }, (fast ? 3 : POLL) * 1000);
}
function signOut() {
  localStorage.removeItem(KEY);
  token = me = last = null;
  setOpen(false);
  drawButton();
}

function drawButton() {
  const b = $('#open'), working = (last?.data?.agents || []).filter(a => a.state === 'working').length;
  b.innerHTML = token ? `<img class="av" src="${avatar(48)}" alt=""><span>Your fleet</span>
    <span class="dot ${working ? 'on' : ''}" title="${working ? working + ' agents working' : 'no agent working'}"></span>`
    : `${GH}<span>Sign in with GitHub</span>`;
  b.title = token ? `Signed in as ${me.login}: your own lsc4-fleet board` : 'See your own lsc4-fleet board here';
  b.onclick = () => token ? setOpen(true) : location.assign(API + '/login' + (location.origin === 'http://127.0.0.1:8790' ? '?preview' : ''));
}

function draw() {
  drawButton();
  if (!token || !isOpen()) return;
  const S = state(), L = last || {}, sent = L.updated_at, late = sent && Date.now() / 1000 - sent > 180;
  $('#av').src = avatar(48);
  $('#av').title = 'Signed in as ' + me.login;
  $('#me-name').textContent = me.login;
  $('#nothing-who').textContent = me.login;
  for (const el of root.querySelectorAll('.pc-sec')) el.hidden = !S.pc;
  $('#nothing').hidden = !!S.pc || !L.read;
  const pulse = $('#pulse');
  pulse.className = 'dot' + (!sent ? '' : late || L.err ? ' off' : ' on');
  pulse.title = L.err ? "Couldn't read your board: " + L.err : sent ? 'Your PC sent this ' + ago(sent) : 'Nothing from your PC yet';
  CAN = !!S.setup && !late;   // a PC that sends its settings runs commands; one that went quiet would let them expire
  for (const b of root.querySelectorAll('.top button[data-cmd], #btn-set')) {
    b.disabled = !CAN;
    if (!CAN) b.title = S.pc && !S.setup ? "Your PC's lsc4-fleet is older than these buttons" : 'Your PC is not sending its board, so nothing would pick this up';
  }
  const U = S.setup;
  $('#fleet-st').textContent = !U ? '' : U.draining ? 'finishing batches' : U.running.length ? 'running' : 'stopped';
  $('#fleet-st').className = 'seg-st ' + (!U ? '' : U.draining ? 'mid' : U.running.length ? 'ok' : 'muted');
  const w = [];
  if (L.err) w.push(`Couldn't read your board: ${L.err}. Trying again in ${POLL} s.`);
  if (late) w.push(`Your PC last sent this ${ago(sent)}. Is the fleet portal still running?`);
  const panels = [() => drawAges(S), () => drawTeam(S.feed, S.mycpp), () => drawFleet(S.fleet), () => { if (S.agents) $('#agents').innerHTML = S.agents.map(agentCard).join(''); },
    () => drawPRs(S.prs, S.feed?.gates), () => drawUsage(S.usage), () => drawActivity(S), () => drawNear(S.near), () => drawWarnings(S, w), drawCmds, () => drawSet(S)];
  for (const f of panels) try { f(); } catch (e) { console.error(e); }  // one broken panel never blanks the rest
  $('#foot').textContent = `Signed in as ${me.login}. ${sent ? `Your PC sent this board ${ago(sent)}; it sends every 30 s while its portal runs.` : 'Nothing from your PC yet.'}` +
    ' Only you can see it. Team progress and the You card come from the map\'s public feed. The buttons send a command to your PC: it picks one up' +
    ' within about 10 s while this board is open, and one it has not picked up within 2 minutes never runs.';
}

async function load() {
  if (!token) return;
  try {
    // ?open: the board is on screen, so your PC asks for commands every 10 s (for 3 minutes after it was last seen)
    const r = await fetch(API + '/status' + (isOpen() && !document.hidden ? '?open=1' : ''), { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
    if (r.status === 401) return signOut();
    if (!r.ok) throw new Error('the sign-in server answered ' + r.status);
    last = { ...await r.json(), read: Date.now() };
  } catch (e) {
    last = { ...(last || {}), read: Date.now(), err: e.message || String(e) };
  }
  if (Date.now() - feedAt > 55e3) await readFeed();
  if (!token) return;
  checkAlerts(state());
  draw();
  if (fast !== (isOpen() && busy())) schedule();
}

$('#out').onclick = signOut;
$('#x').onclick = () => setOpen(false);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) setOpen(false); });
drawNotify();
drawButton();
if (token) {
  if (hash) setOpen(true);   // just signed in: straight to the board
  else { load(); schedule(); }   // one read now, so the button's dot shows whether an agent is working
}
})();
