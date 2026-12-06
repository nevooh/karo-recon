/* Parent portal: the live version of parent-portal-mockup.html. Talks to /api/parent/* (src/routes/parentRoutes.js).
   Everything that comes from the server is passed through esc() before it goes into the page: student and school
   names are typed by people and must never be treated as HTML. */
(function () {
  'use strict';
  var API = '/api/parent';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var KES = function (n) { return Number(n).toLocaleString('en-KE'); };

  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private window: the sign-in just will not be remembered */ } },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  };

  var S = { token: store.get('karo_parent_token'), me: null, cur: 0, tab: 'home', c: {}, pay: null, payRun: 0, phone: '', filter: 'all' };

  var ICONS = {
    home: '<svg class="i" viewBox="0 0 24 24"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/></svg>',
    fees: '<svg class="i" viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
    pays: '<svg class="i" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>',
    mpesa: '<svg class="i" viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18h2"/></svg>',
    bank: '<svg class="i" viewBox="0 0 24 24"><path d="M3 10l9-6 9 6"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/></svg>',
    cash: '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/></svg>',
    x: '<svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    print: '<svg class="i" viewBox="0 0 24 24"><path d="M7 9V3h10v6"/><rect x="4" y="9" width="16" height="8" rx="2"/><path d="M7 14h10v7H7z"/></svg>'
  };
  var NAV = [['home', 'Home'], ['fees', 'Fees'], ['pays', 'Payments']];

  /* ---------- small helpers ---------- */
  function show(id, on) { $(id).classList.toggle('hidden', !on); }
  function toast(msg) { var t = $('toast'); t.textContent = msg; show('toast', true); clearTimeout(toast.t); toast.t = setTimeout(function () { show('toast', false); }, 3200); }
  function pretty(msisdn) { var d = phoneDigits(msisdn); return d.length === 9 ? '0' + spaced(d) : String(msisdn || ''); }
  /* Phone numbers: digits only, shown as 712 345 678, exactly 9 digits needed. Accepts 0712..., +254712... and 254712... when pasted. */
  var NEED = 9;
  function phoneDigits(v) { var d = String(v || '').replace(/\D/g, ''); if (d.indexOf('254') === 0) d = d.slice(3); else if (d.charAt(0) === '0') d = d.slice(1); return d.slice(0, NEED); }
  function spaced(d) { return d.replace(/(\d{3})(?=\d)/g, '$1 '); }
  function bindPhone(input, onChange) { input.oninput = function () { var d = phoneDigits(this.value); this.value = spaced(d); onChange(d); }; onChange(phoneDigits(input.value)); }
  function digitsNote(d) { return d.length === NEED ? '<span style="color:var(--matched)">&check; Number complete</span>' : (NEED - d.length) + ' more digit' + (NEED - d.length === 1 ? '' : 's') + ' needed (' + d.length + ' of ' + NEED + ')'; }
  function fullPhone(d) { return '0' + d; }
  function fmtDate(iso, withTime) {
    var d = new Date(iso); if (isNaN(d)) return '';
    var o = { timeZone: 'Africa/Nairobi', day: '2-digit', month: 'short', year: 'numeric' };
    if (withTime) { o.hour = 'numeric'; o.minute = '2-digit'; }
    return d.toLocaleString('en-GB', o).replace(',', withTime ? ',' : '');
  }
  function initials(name) { var p = String(name || '').trim().split(/\s+/).filter(Boolean); return p.length ? (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase() : ''; }

  async function api(method, path, body) {
    var res;
    try {
      res = await fetch(API + path, { method: method, headers: Object.assign({ 'Content-Type': 'application/json' }, S.token ? { Authorization: 'Bearer ' + S.token } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) { throw new Error('No internet connection. Please check it and try again.'); }
    var json = null; try { json = await res.json(); } catch (e) { /* no body */ }
    if (res.status === 401 && S.token) { signedOut('Please sign in again.'); throw new Error((json && json.error) || 'Please sign in again.'); }
    if (!res.ok) throw new Error((json && json.error) || 'Something went wrong. Please try again.');
    return json;
  }

  var VIA = { mpesa: 'M-Pesa', bank: 'Bank', cash: 'Cash' };

  /* ---------- sign in ---------- */
  /* Some phones reload this page while the parent is away reading the text. Remember that a code was just sent, so the page comes back to the
     code screen (and does not ask for a second code, which would cancel the first). */
  function rememberPending(r) { if (r && r.expires_in) store.set('karo_pending', JSON.stringify({ phone: S.phone, until: Date.now() + r.expires_in * 1000 })); }
  function pending() {
    try { var p = JSON.parse(store.get('karo_pending') || 'null'); if (p && p.phone && p.until - Date.now() > 5000) return p; } catch (e) { /* none */ }
    store.del('karo_pending'); return null;
  }
  function showLogin(msg) {
    show('app', false); show('tabs', false); show('login', true);
    var p = !msg && pending();
    if (p) { S.phone = p.phone; return loginCode({ expires_in: Math.round((p.until - Date.now()) / 1000) }); }
    loginPhone(msg || '');
  }
  function loginPhone(msg) {
    clearInterval(codeTimer);
    $('loginCard').innerHTML = '<div class="mark">K</div><h1>Welcome back</h1><p>Sign in with the phone number you gave the school.</p>' +
      '<label for="lp">Phone number</label><div class="field"><span>+254</span><input id="lp" inputmode="numeric" autocomplete="tel-national" placeholder="712 345 678" maxlength="11" value="' + esc(spaced(S.phone || '')) + '"></div>' +
      '<div class="digits" id="ldig"></div><div class="err" id="lerr">' + esc(msg || '') + '</div>' +
      '<button class="btn navy" id="lgo" disabled>Send me a code</button>' +
      '<div class="fine">We will text you a 6-digit code. No password to remember.<br>By continuing you agree to the <a href="/terms/" target="_blank" rel="noopener">Terms</a> and <a href="/privacy/" target="_blank" rel="noopener">Privacy Notice</a>.</div>';
    bindPhone($('lp'), function (d) { S.phone = d; $('ldig').innerHTML = digitsNote(d); $('lgo').disabled = d.length !== NEED; $('lerr').textContent = ''; });
    $('lerr').textContent = msg || '';
    $('lgo').onclick = sendCode;
    $('lp').onkeydown = function (e) { if (e.key === 'Enter' && S.phone.length === NEED) sendCode(); };
    $('lp').focus();
  }
  async function sendCode() {
    var btn = $('lgo');
    if (S.phone.length !== NEED) { $('lerr').textContent = 'Enter all 9 digits of the number you gave the school.'; return; }
    btn.disabled = true; $('lerr').textContent = '';
    try { var r = await api('POST', '/otp', { phone: fullPhone(S.phone) }); rememberPending(r); loginCode(r); }
    catch (e) { $('lerr').textContent = e.message; btn.disabled = S.phone.length !== NEED; }
  }
  var codeTimer = null;
  function loginCode(r) {
    var total = (r && r.expires_in) || 120, t0 = Date.now(), RESEND_AFTER = 30, boxes = '';
    clearInterval(codeTimer);
    for (var i = 0; i < 6; i++) boxes += '<input inputmode="numeric" autocomplete="' + (i === 0 ? 'one-time-code' : 'off') + '" aria-label="Digit ' + (i + 1) + '">';
    $('loginCard').innerHTML = '<div class="mark">K</div><h1>Enter your code</h1><p>We texted a code to <b class="mono" style="color:var(--ink)">' + esc('0' + spaced(S.phone)) + '</b></p>' +
      '<label>6-digit code</label><div class="otp" id="otp">' + boxes + '</div>' +
      '<div class="timer" id="lleft"></div>' +
      (r && r.devCode ? '<div class="hint">Test mode (no text-message service set up): your code is <b class="mono">' + esc(r.devCode) + '</b></div>' : '') +
      '<div class="err" id="lerr"></div><button class="btn navy" id="lgo">Sign in</button>' +
      '<button class="linkbtn" id="lagain"></button><br><button class="linkbtn" id="lother">Use a different number</button>';
    var ins = $('otp').querySelectorAll('input');
    function all() { return Array.prototype.map.call(ins, function (x) { return x.value; }).join(''); }
    function fill(d) { d.split('').forEach(function (ch, j) { if (ins[j]) ins[j].value = ch; }); var n = Math.min(d.length, 5); ins[n].focus(); }
    ins[0].focus();
    Array.prototype.forEach.call(ins, function (el, k) {
      el.oninput = function () {
        var d = el.value.replace(/\D/g, '');
        if (d.length > 1) { fill(d.slice(0, 6)); }          // SMS autofill or paste lands in one box: spread it out
        else { el.value = d; if (d && ins[k + 1]) ins[k + 1].focus(); }
        if (all().length === 6) verify();
      };
      el.onkeydown = function (e) { if (e.key === 'Backspace' && !el.value && ins[k - 1]) ins[k - 1].focus(); if (e.key === 'Enter') verify(); };
    });
    $('lgo').onclick = verify;
    $('lother').onclick = function () { clearInterval(codeTimer); store.del('karo_pending'); loginPhone(''); };
    $('lagain').onclick = async function () {
      if (this.disabled) return; this.disabled = true;
      try { var x = await api('POST', '/otp', { phone: fullPhone(S.phone), resend: true }); rememberPending(x); loginCode(x); toast('A new code was sent.'); }
      catch (e) { $('lerr').textContent = e.message; this.disabled = false; }
    };
    function tick() {
      var used = Math.floor((Date.now() - t0) / 1000), left = Math.max(0, total - used);
      if (!$('lleft')) return clearInterval(codeTimer);
      var again = $('lagain');
      if (left > 0) {
        $('lleft').textContent = 'Code expires in ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
        var wait = Math.max(0, RESEND_AFTER - used);
        again.textContent = wait > 0 ? 'Send the code again (in ' + wait + 's)' : 'Send the code again';
        again.disabled = wait > 0;
      } else {
        $('lleft').textContent = 'This code has expired.'; $('lleft').style.color = 'var(--alert)';
        $('lgo').disabled = true; again.textContent = 'Send a new code'; again.disabled = false; clearInterval(codeTimer);
      }
    }
    tick(); codeTimer = setInterval(tick, 1000);
  }
  var verifying = false;
  async function verify() {
    if (verifying) return;
    var ins = $('otp').querySelectorAll('input'), code = Array.prototype.map.call(ins, function (x) { return x.value; }).join('');
    if (code.length !== 6) { $('lerr').textContent = 'Enter the 6-digit code.'; return; }
    verifying = true; $('lgo').disabled = true; $('lerr').textContent = '';
    try {
      var r = await api('POST', '/verify', { phone: fullPhone(S.phone), code: code });
      clearInterval(codeTimer); store.del('karo_pending'); S.token = r.token; store.set('karo_parent_token', r.token);
      await start();
    } catch (e) {
      if ($('lerr')) {
        $('lerr').textContent = e.message; $('lgo').disabled = false;
        Array.prototype.forEach.call(ins, function (x) { x.value = ''; }); ins[0].focus();      // wrong code: clear the boxes
      }
    }
    verifying = false;
  }
  function signedOut(msg) {
    S.token = null; S.me = null; S.c = {}; store.del('karo_parent_token'); closePay(); showLogin(msg);
  }
  async function logout() {
    try { await api('POST', '/logout', {}); } catch (e) { /* signing out locally anyway */ }
    S.phone = ''; signedOut('');
  }

  /* ---------- start ---------- */
  async function start() {
    S.me = await api('GET', '/me');
    if (S.me.token) { S.token = S.me.token; store.set('karo_parent_token', S.me.token); delete S.me.token; }     // the sign-in is renewed each time the portal opens
    S.c = {}; S.cur = 0; S.tab = 'home'; S.filter = 'all';
    if (!S.phone) S.phone = phoneDigits(S.me.phone);
    show('login', false); show('app', true); show('tabs', true);
    draw(); window.scrollTo(0, 0);
  }
  function kid() { return S.me && S.me.children[S.cur]; }
  function cache() { var k = kid(); if (!k) return null; return S.c[k.id] || (S.c[k.id] = {}); }

  /* ---------- shell ---------- */
  function drawShell() {
    var k = kid(), school = k ? k.school.name : 'Parent portal', kids = S.me ? S.me.children : [];
    $('tabs').innerHTML = NAV.map(function (n) { return '<button data-tab="' + n[0] + '" class="' + (S.tab === n[0] ? 'on' : '') + '">' + ICONS[n[0]] + n[1] + '</button>'; }).join('');
    $('side').innerHTML = '<div class="brand"><div class="mark">' + esc((school[0] || 'K').toUpperCase()) + '</div><div><b>' + esc(school) + '</b><span>Parent portal</span></div></div>' +
      NAV.map(function (n) { return '<button class="nv' + (S.tab === n[0] ? ' on' : '') + '" data-tab="' + n[0] + '">' + ICONS[n[0]] + n[1] + '</button>'; }).join('') +
      '<div class="foot"><b>' + esc((S.me && S.me.name) || pretty(S.me && S.me.phone)) + '</b>' + esc(pretty(S.me && S.me.phone)) + '<br><button class="link" id="sideOut">Sign out</button></div>';
    $('topLogo').textContent = (school[0] || 'K').toUpperCase();
    $('topSchool').textContent = school;
    $('who').textContent = initials(S.me && S.me.name) || 'Me';
    $('kids').innerHTML = kids.length < 2 ? '' : kids.map(function (c, i) {
      return '<button class="kid' + (i === S.cur ? ' on' : '') + '" data-kid="' + i + '"><i>' + esc((c.first_name || '?')[0].toUpperCase()) + '</i><span><b>' + esc(c.first_name) + '</b><small>' + esc(c.class || '') + '</small></span></button>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('[data-tab]'), function (b) { b.onclick = function () { go(b.getAttribute('data-tab')); }; });
    Array.prototype.forEach.call(document.querySelectorAll('[data-kid]'), function (b) { b.onclick = function () { S.cur = Number(b.getAttribute('data-kid')); draw(); }; });
    var so = $('sideOut'); if (so) so.onclick = logout;
  }
  function go(t) { S.tab = t; draw(); window.scrollTo(0, 0); }
  function sheetHead(title, id) { return '<div class="grab"></div><div class="hd"><h2>' + esc(title) + '</h2><button class="x" id="' + id + '" aria-label="Close">' + ICONS.x + '</button></div>'; }
  $('who').onclick = function () {
    $('sheet').innerHTML = sheetHead('Account', 'xAcc') +
      '<p class="for">' + esc((S.me && S.me.name) || '') + (S.me && S.me.name ? ' &middot; ' : '') + '<span class="mono">' + esc(pretty(S.me && S.me.phone)) + '</span></p>' +
      '<div class="spacer"></div><button class="btn ghost" id="accOut">Sign out</button>';
    $('shade').classList.add('open'); $('xAcc').onclick = closePay; $('accOut').onclick = function () { closePay(); logout(); };
  };

  /* ---------- screens ---------- */
  function payRow(p) {
    var via = p.kind === 'bank' ? 'bank' : (p.kind === 'cash' ? 'cash' : 'mpesa');
    return '<button class="row" data-rcpt="' + Number(p.id) + '"><div class="ic ' + via + '">' + ICONS[via] + '</div><div class="mid"><b>' + esc(p.reference || (p.channel + ' payment')) + '</b><span>' + esc(fmtDate(p.received_at, p.kind === 'mpesa')) + '</span></div>' +
      '<div class="amt pos">+ ' + KES(p.amount) + '<small>' + esc(p.channel || VIA[via]) + '</small></div></button>';
  }
  function bindRows() { Array.prototype.forEach.call(document.querySelectorAll('[data-rcpt]'), function (b) { b.onclick = function () { openReceipt(Number(b.getAttribute('data-rcpt'))); }; }); }
  function loading() { return '<div class="panel"><div class="skel" style="width:60%"></div><div class="skel" style="width:85%"></div><div class="skel" style="width:40%"></div></div>'; }
  function failBox(msg) { return '<div class="note">' + esc(msg) + ' <button class="link" id="retry">Try again</button></div>'; }

  function homeHtml(d) {
    var c = d.child, b = c.balance, clear = b <= 0, R = 2 * Math.PI * 38;
    var pct = c.due > 0 ? Math.min(1, c.paid / c.due) : (c.paid > 0 ? 1 : 0);
    var state = b > 0 ? 'owing' : (b < 0 ? 'over' : 'cleared'), term = c.term || '';
    var lbl = !c.term ? 'No term has started yet' : (c.state === 'not_billed' ? 'Nothing billed yet &middot; ' + esc(term) : (b > 0 ? 'Balance to pay &middot; ' + esc(term) : (b < 0 ? 'Paid ahead for ' + esc(term) : 'All clear for ' + esc(term))));
    var tagTxt = { owing: 'Balance due', cleared: 'Fully paid', over: 'Paid ahead' }[state];
    var cta = !d.pay.online ? '<button class="btn light" data-pay>How to pay</button>'
      : (b > 0 ? '<button class="btn mpesa" data-pay>' + ICONS.mpesa + 'Pay with M-Pesa</button>' : '<button class="btn light" data-pay>' + ICONS.mpesa + 'Pay in advance</button>');
    var greet = (function () { var h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; })();
    var first = S.me && S.me.name ? String(S.me.name).trim().split(/\s+/)[0] : '';
    var head = first ? '<div class="greet"><small>' + greet + '</small><h1>' + esc(first) + '</h1></div>' : '';
    var hero = '<section class="hero"><div class="row1"><div><div class="lbl">' + lbl + '</div>' +
      '<div class="bal"><small>KES</small>' + KES(Math.abs(b)) + '</div><span class="tag ' + state + '">' + tagTxt + '</span></div>' +
      '<div class="ring"><svg viewBox="0 0 92 92"><circle class="tr" cx="46" cy="46" r="38"/><circle class="pg" cx="46" cy="46" r="38" stroke-dasharray="' + R.toFixed(1) + '" stroke-dashoffset="' + (R * (1 - pct)).toFixed(1) + '"/></svg><b><span>' + Math.round(pct * 100) + '%<small>paid</small></span></b></div></div>' +
      '<div class="cta">' + cta + '</div><div class="meta">' + esc(c.first_name) + ' &middot; ' + esc(c.admission_no) + (c.class ? ' &middot; ' + esc(c.class) : '') + '</div></section>';
    var tiles = '<div class="tiles"><div class="tile"><div class="l">Brought forward</div><div class="n">' + KES(c.brought_forward) + '</div></div>' +
      '<div class="tile"><div class="l">Fees this term</div><div class="n">' + KES(c.fees_charged) + '</div></div>' +
      '<div class="tile"><div class="l">Paid so far</div><div class="n pos">' + KES(c.paid) + '</div></div></div>';
    var recent = d.recent_payments.length ? d.recent_payments.map(payRow).join('') : '<div class="empty">No payments yet.</div>';
    var ph = d.pay.school_phone;
    return head + '<div class="home"><div>' + hero + tiles + '</div><div><div class="sec" style="margin-top:0"><h2>Recent payments</h2><button class="link" data-go="pays">See all</button></div><div class="panel">' + recent + '</div>' +
      (ph ? '<div class="help">Questions about a fee? Call the school on <a href="tel:' + esc(String(ph).replace(/[^\d+]/g, '')) + '">' + esc(ph) + '</a></div>' : '') + '</div></div>';
  }
  function feesHtml(d) {
    var c = d.child, h = '<div class="sec" style="margin-top:6px"><h2>' + esc(d.term || 'This term') + ' fees</h2></div><div class="panel lines">';
    if (d.items.length) {
      h += d.items.map(function (i) { return '<div class="row"><div class="mid"><b>' + esc(i.name) + (i.optional ? '<span class="opt">Optional</span>' : '') + '</b></div><div class="amt">' + KES(i.amount) + '</div></div>'; }).join('');
      h += '<div class="sum"><span>Fees for ' + esc(d.term) + '</span><span class="mono">KES ' + KES(d.total) + '</span></div>';
    } else h += '<div class="empty">The fees for this term have not been set up yet.</div>';
    h += '</div><div class="sec"><h2>Term by term</h2></div><div class="panel">' + (d.by_term.length ? d.by_term.map(function (r) {
      var st = r.balance > 0 ? 'owing' : (r.balance < 0 ? 'over' : 'cleared');
      var tg = '<span class="tag ' + st + '">' + (r.balance > 0 ? 'KES ' + KES(r.balance) + ' due' : (r.balance < 0 ? 'Credit ' + KES(-r.balance) : 'Cleared')) + '</span>';
      return '<div class="row"><div class="mid"><b>' + esc(r.label) + '</b><span>Charged ' + KES(r.fees_charged) + (r.brought_forward ? ' + brought forward ' + KES(r.brought_forward) : '') + ' &middot; Paid ' + KES(r.paid) + '</span></div>' + tg + '</div>';
    }).join('') : '<div class="empty">Nothing billed yet.</div>') + '</div>';
    return h + '<div class="note">Balance = brought forward + fees charged &minus; paid. <b>Optional fees</b> are only charged if you chose them for ' + esc(c.first_name) + '. The school updates this every time a payment arrives.</div>';
  }
  function paysHtml(d) {
    var list = d.payments.filter(function (p) { return S.filter === 'all' || p.kind === S.filter; });
    var total = d.payments.reduce(function (a, p) { return a + Number(p.amount); }, 0);
    var pills = [['all', 'All'], ['mpesa', 'M-Pesa'], ['bank', 'Bank'], ['cash', 'Cash']].map(function (f) { return '<button class="pill' + (S.filter === f[0] ? ' on' : '') + '" data-filter="' + f[0] + '">' + f[1] + '</button>'; }).join('');
    return '<div class="sec" style="margin-top:6px"><h2>Payments for ' + esc(d.child.first_name) + '</h2><span class="muted mono" style="font-size:13px">KES ' + KES(total) + '</span></div><div class="pills">' + pills + '</div><div class="panel">' +
      (list.length ? list.map(payRow).join('') : '<div class="empty">No payments to show.</div>') + '</div>' +
      '<div class="note">Tap a payment for its receipt. Paid at the bank or in cash? It shows here after the school records it.</div>';
  }

  async function draw() {
    drawShell();
    var k = kid(), v = $('view');
    if (!k) { v.innerHTML = '<div class="note">No students are linked to this phone number right now. If this is wrong, please contact the school.</div><button class="btn ghost" id="noKidsOut">Sign out</button>'; $('noKidsOut').onclick = logout; return; }
    var key = S.tab === 'home' ? 'home' : (S.tab === 'fees' ? 'fees' : 'pays'), path = { home: '', fees: '/fees', pays: '/payments?limit=200' }[key];
    var cc = cache();
    if (!cc[key]) {
      v.innerHTML = loading();
      var myKid = k.id, myTab = S.tab;
      try { cc[key] = await api('GET', '/children/' + k.id + path); }
      catch (e) { if (S.token && kid() && kid().id === myKid && S.tab === myTab) { v.innerHTML = failBox(e.message); $('retry').onclick = draw; } return; }
      if (!kid() || kid().id !== myKid || S.tab !== myTab) return;                 // the parent moved on while it loaded
    }
    var d = cc[key];
    v.style.animation = 'none'; void v.offsetWidth; v.style.animation = '';
    v.innerHTML = key === 'home' ? homeHtml(d) : (key === 'fees' ? feesHtml(d) : paysHtml(d));
    bindRows();
    Array.prototype.forEach.call(v.querySelectorAll('[data-pay]'), function (b) { b.onclick = openPay; });
    Array.prototype.forEach.call(v.querySelectorAll('[data-go]'), function (b) { b.onclick = function () { go(b.getAttribute('data-go')); }; });
    Array.prototype.forEach.call(v.querySelectorAll('[data-filter]'), function (b) { b.onclick = function () { S.filter = b.getAttribute('data-filter'); draw(); }; });
  }

  /* ---------- receipt ---------- */
  async function openReceipt(id) {
    var k = kid(); $('sheet').innerHTML = sheetHead('Receipt', 'xr') + loading();
    $('shade').classList.add('open'); $('xr').onclick = closePay;
    try {
      var r = await api('GET', '/children/' + k.id + '/payments/' + id + '/receipt');
      var row = function (a, b, sans) { return b == null || b === '' ? '' : '<div class="kv"><span>' + esc(a) + '</span><b' + (sans ? ' class="t"' : '') + '>' + esc(b) + '</b></div>'; };
      $('sheet').innerHTML = sheetHead('Receipt', 'xr') +
        '<div class="slip"><div class="sc"><b>' + esc(r.school) + '</b><span>Fee payment receipt</span></div>' +
        '<div class="total"><small>Amount received</small><strong><small>KES</small>' + KES(r.amount) + '</strong></div>' +
        row('Receipt no.', r.receipt_no) + row('Date', fmtDate(r.received_at, true), 1) + row('Student', r.student.full_name, 1) + row('Admission no.', r.student.admission_no) +
        row('Class', [r.student.class, r.student.stream].filter(Boolean).join(' '), 1) + row('Paid by', r.channel, 1) + row('Reference', r.reference) + row('Term', r.term, 1) +
        (r.balance_after == null ? '' : row('Balance after', r.balance_after > 0 ? 'KES ' + KES(r.balance_after) : (r.balance_after < 0 ? 'Credit KES ' + KES(-r.balance_after) : 'Cleared'), 1)) + '</div>' +
        '<div class="spacer noprint"></div><button class="btn navy noprint" id="prt">' + ICONS.print + 'Print or save as PDF</button>';
      $('xr').onclick = closePay; $('prt').onclick = function () { window.print(); };
    } catch (e) { $('sheet').innerHTML = sheetHead('Receipt', 'xr') + failBox(e.message); $('xr').onclick = closePay; $('retry').onclick = function () { openReceipt(id); }; }
  }

  /* ---------- the pay sheet ---------- */
  function openPay() {
    var d = cache().home, b = d.child.balance;
    S.pay = { amt: b > 0 ? b : 0, phone: phoneDigits(S.me.phone) || S.phone };
    S.payRun++;
    $('shade').classList.add('open');
    payForm('');
  }
  function closePay() { S.payRun++; $('shade').classList.remove('open'); }
  function copyTxt(t, btn) { try { navigator.clipboard.writeText(t); } catch (e) { /* the number is on screen anyway */ } btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy'; }, 1200); }
  function paybillBlock(d) {
    var pb = d.pay.paybill; if (!pb) return '';
    return '<div class="alt"><h3>' + (d.pay.online ? 'Or pay yourself from the M-Pesa menu' : 'Pay from the M-Pesa menu') + '</h3><div class="muted" style="font-size:12.5px;margin-bottom:4px">Lipa na M-Pesa, then Paybill</div>' +
      '<div class="kv"><span>Business number</span><div><b>' + esc(pb.business_number) + '</b><button data-copy="' + esc(pb.business_number) + '">Copy</button></div></div>' +
      '<div class="kv"><span>Account number</span><div><b>' + esc(pb.account_number) + '</b><button data-copy="' + esc(pb.account_number) + '">Copy</button></div></div>' +
      '<div class="muted" style="font-size:12.5px;margin-top:8px">Always use the admission number as the account, so the money reaches the right child.</div></div>';
  }
  function bindCopy() { Array.prototype.forEach.call(document.querySelectorAll('[data-copy]'), function (b) { b.onclick = function () { copyTxt(b.getAttribute('data-copy'), b); }; }); }
  function payForm(msg) {
    var d = cache().home, c = d.child, b = c.balance, h, a = S.pay.amt;
    h = sheetHead('Pay school fees', 'xp') + '<p class="for">For ' + esc(c.first_name) + ' &middot; ' + esc(c.admission_no) + (b > 0 ? ' &middot; Balance KES ' + KES(b) : '') + '</p>';
    if (d.pay.online) {
      var quick = b > 0 ? '<button data-amt="' + b + '">Full ' + KES(b) + '</button>' + (b > 2000 ? '<button data-amt="' + (Math.round(b / 2 / 100) * 100) + '">Half</button>' : '') + '<button data-amt="1000">1,000</button>' : '<button data-amt="5000">5,000</button><button data-amt="10000">10,000</button>';
      h += '<label style="margin-top:14px" for="amt">How much?</label><div class="big"><span>KES</span><input id="amt" inputmode="numeric" placeholder="0" value="' + (a ? KES(a) : '') + '"></div>' +
        '<div class="quick">' + quick + '</div>' +
        '<label for="ph">Send the M-Pesa request to</label><div class="field"><span>+254</span><input id="ph" inputmode="numeric" autocomplete="tel-national" maxlength="11" value="' + esc(spaced(S.pay.phone || '')) + '"></div>' +
        '<div class="digits" id="pdig"></div><div class="err" id="err">' + esc(msg) + '</div>' +
        '<button class="btn mpesa" id="send" disabled>' + ICONS.mpesa + 'Send request to my phone</button>' + paybillBlock(d);
    } else if (d.pay.paybill) {
      h += paybillBlock(d) + '<div class="note">Online "send to my phone" payment is not switched on for this school yet. Pay from your M-Pesa menu with the numbers above, and it shows here after the school records it.</div><button class="btn ghost" id="xp2">Close</button>';
    } else {
      var banks = d.pay.banks && d.pay.banks.length ? ' (' + esc(d.pay.banks.join(' or ')) + ')' : '';
      h += '<div class="alt" style="margin-top:20px"><h3>Online payment is not switched on yet</h3><div class="muted" style="font-size:13.5px">' + esc(c.school.name) + ' has not set up M-Pesa online payment. Please pay at the school bank account' + banks + ' and use <b class="mono" style="color:var(--ink)">' + esc(c.admission_no) + '</b> as the reference. Your payment shows here after the school records it.' +
        (d.pay.school_phone ? '<br><br>Questions? Call the school on ' + esc(d.pay.school_phone) + '.' : '') + '</div></div><button class="btn ghost" id="xp2">Close</button>';
    }
    $('sheet').innerHTML = h;
    $('xp').onclick = closePay; var x2 = $('xp2'); if (x2) x2.onclick = closePay;
    bindCopy();
    if (d.pay.online) {
      var amt = $('amt');
      amt.oninput = function () { var n = Number(amt.value.replace(/\D/g, '')); S.pay.amt = n; amt.value = n ? KES(n) : ''; };
      Array.prototype.forEach.call(document.querySelectorAll('[data-amt]'), function (q) { q.onclick = function () { S.pay.amt = Number(q.getAttribute('data-amt')); amt.value = KES(S.pay.amt); $('err').textContent = ''; }; });
      bindPhone($('ph'), function (dg) { S.pay.phone = dg; $('pdig').innerHTML = digitsNote(dg); $('send').disabled = dg.length !== NEED; });
      $('send').onclick = sendPush;
    }
  }
  async function sendPush() {
    var d = cache().home, c = d.child, ph = S.pay.phone || '', err = $('err');
    if (!S.pay.amt || S.pay.amt < 1) { err.textContent = 'Enter an amount of at least KES 1.'; return; }
    if (d.pay.max_amount && S.pay.amt > d.pay.max_amount) { err.textContent = 'The most you can pay in one request is KES ' + KES(d.pay.max_amount) + '. Pay in parts if you need to.'; return; }
    if (!/^[17]\d{8}$/.test(ph)) { err.textContent = 'Enter a Safaricom number with all 9 digits, like 712 345 678.'; return; }
    $('send').disabled = true; err.textContent = '';
    var run = ++S.payRun, amount = S.pay.amt;
    try {
      var r = await api('POST', '/children/' + c.id + '/pay', { amount: amount, phone: fullPhone(ph) });
      if (run !== S.payRun) return;
      waiting(c, amount, ph, r.request_id, run);
    } catch (e) { if (run === S.payRun) { payForm(e.message); } }
  }
  function waiting(c, amount, ph, requestId, run) {
    var t0 = Date.now(), msg = '';
    function paint() {
      var left = Math.max(0, 60 - Math.round((Date.now() - t0) / 1000)), slow = Date.now() - t0 > 150000;
      $('sheet').innerHTML = '<div class="grab"></div><div class="state"><div class="phone"></div><h2>Check your phone</h2><p>Enter your M-Pesa PIN on <b class="mono" style="color:var(--ink)">' + esc('0' + spaced(ph)) + '</b> to pay <b style="color:var(--ink)">KES ' + KES(amount) + '</b> for ' + esc(c.first_name) + '.</p>' +
        (msg ? '<p style="margin-top:12px;font-size:13px">' + esc(msg) + '</p>' : '') +
        (slow ? '<p style="margin-top:14px;font-size:12.5px">This is taking longer than usual. If money left your phone, it will show under Payments shortly.</p>'
              : '<p style="margin-top:14px;font-size:12.5px">Waiting for M-Pesa... ' + (left > 0 ? '<span class="mono">' + left + '</span>s' : '') + '</p>') + '</div>' +
        '<div class="spacer"></div><button class="btn ghost" id="wc">' + (slow ? 'Close' : 'Cancel') + '</button>';
      $('wc').onclick = function () {
        S.payRun++;                                                   // stop polling
        if (!slow) api('POST', '/children/' + c.id + '/pay/' + requestId + '/cancel').catch(function () { /* the request times out by itself */ });
        closePay(); draw();
      };
    }
    paint();
    var tick = setInterval(function () { if (run !== S.payRun) return clearInterval(tick); if ($('wc')) paint(); }, 1000);
    (async function poll() {
      while (run === S.payRun && Date.now() - t0 < 300000) {
        await new Promise(function (r) { setTimeout(r, 3000); });
        if (run !== S.payRun) return;
        var st;
        try { st = await api('GET', '/children/' + c.id + '/pay/' + requestId); } catch (e) { continue; }          // a bad connection for a moment: keep trying
        if (run !== S.payRun) return;
        if (st.status === 'paid') { clearInterval(tick); return done(c, amount, st); }
        if (['cancelled', 'failed', 'timeout'].indexOf(st.status) > -1) { clearInterval(tick); return ended(c, st); }
        msg = st.confirmed ? st.message : '';
      }
      clearInterval(tick);
    })();
  }
  async function done(c, amount, st) {
    var cc = cache(); cc.home = null; cc.pays = null; cc.fees = null;                      // the numbers changed: reload them
    var bal = null;
    try { cc.home = await api('GET', '/children/' + c.id); bal = cc.home.child.balance; } catch (e) { /* the receipt below is still true */ }
    var me = S.me.children[S.cur]; if (cc.home) { me.balance = cc.home.child.balance; me.paid = cc.home.child.paid; }
    $('sheet').innerHTML = '<div class="grab"></div><div class="state"><div class="tick"><svg viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg></div><h2>Payment received</h2><p>Thank you. ' + esc(c.first_name) + '\'s balance is updated.</p></div>' +
      '<div class="slip" style="margin-top:16px"><div class="kv"><span>Amount</span><b>KES ' + KES(st.amount || amount) + '</b></div><div class="kv"><span>M-Pesa code</span><b>' + esc(st.receipt || '') + '</b></div><div class="kv"><span>Student</span><b>' + esc(c.admission_no) + '</b></div>' +
      (bal == null ? '' : '<div class="kv"><span>' + (bal > 0 ? 'Balance now' : 'Balance') + '</span><b class="t">' + (bal > 0 ? 'KES ' + KES(bal) : (bal < 0 ? 'Credit KES ' + KES(-bal) : 'Cleared')) + '</b></div>') + '</div>' +
      '<div class="spacer"></div><button class="btn navy" id="dn">Done</button>';
    $('dn').onclick = function () { closePay(); draw(); };
    draw();
  }
  function ended(c, st) {
    $('sheet').innerHTML = '<div class="grab"></div><div class="state"><div class="bad">!</div><h2>' + (st.status === 'cancelled' ? 'Request cancelled' : 'Payment not completed') + '</h2><p>' + esc(st.message) + '</p></div>' +
      '<div class="spacer"></div><button class="btn navy" id="again">Try again</button><button class="btn ghost" id="cl">Close</button>';
    $('again').onclick = function () { S.payRun++; payForm(''); };
    $('cl').onclick = function () { closePay(); draw(); };
  }

  $('shade').addEventListener('click', function (e) { if (e.target.id === 'shade') closePay(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePay(); });

  /* ---------- go ---------- */
  (async function boot() {
    if (!S.token) return showLogin('');
    try { await start(); } catch (e) { if (S.token) { show('app', false); showLogin('Could not open the portal: ' + e.message); } }
  })();
})();