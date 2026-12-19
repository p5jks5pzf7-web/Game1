// Lootix — сервер без зависимостей (нужен только Node.js 18+)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
try { fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n').forEach(l => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}
const PORT = +process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const BOT_LINK = process.env.BOT_LINK || '';
const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const REF_MIN = 30;
if (!BOT_TOKEN) console.warn('⚠️  BOT_TOKEN не задан — вход через Telegram работать не будет');

let db = { users: {}, wd: [], chat: [] };
try { db = Object.assign(db, JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))); } catch (e) {}
let dirty = false;
const touch = () => { dirty = true; };
setInterval(() => { if (!dirty) return; dirty = false; const t = DATA_FILE + '.tmp'; fs.writeFile(t, JSON.stringify(db), err => { if (!err) fs.rename(t, DATA_FILE, () => {}); }); }, 2000);
process.on('SIGTERM', () => { try { fs.writeFileSync(DATA_FILE, JSON.stringify(db)); } catch (e) {} process.exit(0); });

function checkInit(initData) {
  if (!BOT_TOKEN || typeof initData !== 'string') return null;
  const p = new URLSearchParams(initData), hash = p.get('hash'); if (!hash) return null; p.delete('hash');
  const str = [...p.entries()].map(([k, v]) => k + '=' + v).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const h = crypto.createHmac('sha256', secret).update(str).digest('hex');
  try { if (!crypto.timingSafeEqual(Buffer.from(h), Buffer.from(hash))) return null; } catch (e) { return null; }
  if (Date.now() / 1000 - (+p.get('auth_date') || 0) > 7 * 86400) return null;
  try { return JSON.parse(p.get('user')); } catch (e) { return null; }
}
const num = (v, max = 1e15) => Math.max(0, Math.min(max, Math.floor(+v || 0)));
const str = (v, n) => String(v == null ? '' : v).slice(0, n);
function getUser(tu) {
  const id = String(tu.id); let u = db.users[id];
  if (!u) { u = db.users[id] = { id, n: '', u: '', e: '🎅', g: 0, s: 0, st: {}, last: 0, b: 0, ref: '', rc: 0, gift: 0, t: Date.now() }; touch(); }
  u.u = str(tu.username, 40); u.fn = str(tu.first_name, 40); u.last = Date.now();
  return u;
}
const name = u => u.n || u.fn || 'Игрок';
const isAdmin = id => ADMIN_IDS.includes(String(id));
const ranked = () => Object.values(db.users).filter(u => !u.b).sort((a, b) => b.s - a.s);

const H = {
  hello(u, b) {
    const r = String(b.ref || '');
    if (!u.ref && /^\d+$/.test(r) && r !== u.id && db.users[r]) { u.ref = r; touch(); }
    return { ok: true, botLink: BOT_LINK || undefined, min: REF_MIN, total: Object.keys(db.users).length, maxVideos: 5, maxVideoMB: 50, pending: 0 };
  },
  sync(u, b) {
    u.s = num(b.score, 1e12); u.n = str(b.nick, 20); const a = b.av || {};
    u.e = str(a.e, 8) || '🎅'; u.g = num(a.g, 20);
    const s = b.st || {}; u.st = { lvl: num(s.lvl, 1e4), open: num(s.open), kills: num(s.kills), best: num(s.best), accs: num(s.accs, 100), num: str(s.num, 20) };
    touch(); return { ok: true };
  },
  top(u) {
    const r = ranked();
    return { ok: true, top: r.slice(0, 50).map(x => ({ id: +x.id, n: name(x), e: x.e, s: x.s, v: 0 })), rank: r.findIndex(x => x.id === u.id) + 1, total: r.length };
  },
  user(u, b) {
    const r = ranked(); let t = null;
    if (b.id != null) t = db.users[String(b.id)];
    else { const q = str(b.q, 40).toLowerCase().replace(/^@/, ''); if (q) t = Object.values(db.users).find(x => x.u.toLowerCase() === q || name(x).toLowerCase() === q); }
    if (!t || t.b) return { ok: true, found: false };
    return { ok: true, found: true, p: { id: +t.id, e: t.e, g: t.g, n: name(t), u: t.u, last: t.last, s: t.s, rank: r.findIndex(x => x.id === t.id) + 1, st: t.st, vids: [] } };
  },
  'ref/claim'(u) {
    const mine = Object.values(db.users).filter(x => x.ref === u.id); let n = 0, pending = 0;
    mine.forEach(x => { if (x.rd) return; if (x.s >= REF_MIN) { x.rd = 1; n++; } else pending++; });
    u.rc += n; if (n) touch();
    return { ok: true, n, pending, min: REF_MIN, claimed: u.rc };
  },
  withdraw(u, b) {
    const w = { id: str(b.id, 30), t: Date.now(), u: str(b.u, 40).replace(/^@/, ''), n: num(b.n, 1e6), c: num(b.c), s: 'wait', uid: u.id, nm: name(u) };
    if (!w.id || !w.u || w.n < 100) return { ok: false, err: 'bad' };
    if (db.wd.some(x => x.id === w.id)) return { ok: true };
    if (db.wd.filter(x => x.uid === u.id && x.s === 'wait').length >= 3) return { ok: false, err: 'limit' };
    db.wd.unshift(w); db.wd = db.wd.slice(0, 2000); touch(); return { ok: true };
  },
  'withdraw/my'(u) { return { ok: true, list: db.wd.filter(x => x.uid === u.id).slice(0, 50).map(x => ({ id: x.id, s: x.s })) }; },
  'gift/claim'(u) { const n = u.gift || 0; u.gift = 0; if (n) touch(); return { ok: true, n }; },
  'chat/list'() { return { ok: true, list: db.chat.slice(-50) }; },
  'chat/send'(u, b) { db.chat.push({ id: 'm' + Date.now(), uid: u.id, n: name(u), tx: str(b.tx, 300), t: Date.now(), likes: 0 }); db.chat = db.chat.slice(-200); touch(); return { ok: true }; },
  'chat/like'() { return { ok: true }; },
  'video/list'() { return { ok: true, list: [] }; },
  'video/delete'() { return { ok: true }; },
  ai() { return { ok: false }; },
};
const A = {
  'admin/list'() { return { ok: true, list: Object.values(db.users).sort((a, b) => b.s - a.s).slice(0, 300).map(x => ({ id: +x.id, n: name(x), b: x.b, s: x.s })) }; },
  'admin/ban'(u, b) { const t = db.users[String(b.id)]; if (!t) return { ok: false, err: 'no user' }; t.b = b.ban ? 1 : 0; touch(); return { ok: true }; },
  'admin/give'(u, b) { const t = db.users[String(b.id)]; if (!t) return { ok: false, err: 'Игрок не найден' }; t.gift = (t.gift || 0) + num(b.n, 1e13); touch(); return { ok: true }; },
  'admin/withdrawals'() { return { ok: true, list: db.wd.slice(0, 300) }; },
  'admin/withdraw_set'(u, b) { const w = db.wd.find(x => x.id === b.id); if (!w) return { ok: false }; if (b.s === 'ok' || b.s === 'no') { w.s = b.s; touch(); } return { ok: true }; },
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function serveStatic(req, res) {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const roots = [path.join(__dirname, 'public'), __dirname];
  for (const root of roots) {
    const f = path.join(root, p);
    if (!f.startsWith(root) || /server\.js$|\.env|data\.json|package/.test(f)) continue;
    if (fs.existsSync(f) && fs.statSync(f).isFile()) { res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); return fs.createReadStream(f).pipe(res); }
  }
  res.writeHead(404); res.end('Not found');
}
const send = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };

http.createServer((req, res) => {
  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res);
  if (req.method !== 'POST' || !req.url.startsWith('/api/')) { res.writeHead(405); return res.end(); }
  const route = req.url.slice(5).split('?')[0]; let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 2e5) req.destroy(); });
  req.on('end', () => {
    let b; try { b = JSON.parse(raw || '{}'); } catch (e) { return send(res, 400, { ok: false }); }
    const tu = checkInit(b.initData); if (!tu) return send(res, 200, { ok: false, err: 'auth' });
    const u = getUser(tu); if (u.b) return send(res, 200, { ok: false, err: 'Вы заблокированы' });
    if (A[route]) return send(res, 200, isAdmin(u.id) ? A[route](u, b) : { ok: false, err: 'Нет доступа' });
    if (!H[route]) return send(res, 404, { ok: false });
    try { send(res, 200, H[route](u, b)); } catch (e) { console.error(e); send(res, 500, { ok: false }); }
  });
}).listen(PORT, () => console.log('Lootix запущен на порту ' + PORT));
