// Le Binôme — code commun (site public, juges, admin, écran)
window.LB = (() => {
  const SB_URL = 'https://tcfvyjgdvppptvsoophy.supabase.co';
  const SB_KEY = 'sb_publishable_G4RGCFyPvRMOMXZ_2403CA_ROIHchSV'; // clé publique (faite pour le navigateur)
  const sb = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, detectSessionInUrl: true } });

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euros = c => (c == null ? '—' : (c / 100).toLocaleString('fr-FR', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }) + ' €');
  const num = v => (v === '' || v == null || isNaN(+v) ? null : +v);
  const fmt = s => { if (s == null) return '—'; s = Math.max(0, s); const m = Math.floor(s / 60), x = Math.floor(s % 60); return String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0'); };
  const parseTime = v => { v = String(v || '').trim(); if (!v) return null; const p = v.split(/[:.,h ]+/).map(Number); if (p.some(isNaN)) return NaN; return p.length === 1 ? p[0] : p.length === 2 ? p[0] * 60 + p[1] : p[0] * 3600 + p[1] * 60 + p[2]; };
  const dateFr = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'Date à venir';
  const isDuo = d => /bin[oô]me|duo/i.test(d || '');
  let toastT;
  const toast = (m, bad) => { let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); } t.textContent = m; t.className = 'on' + (bad ? ' bad' : ''); clearTimeout(toastT); toastT = setTimeout(() => t.className = '', 3200); };
  const err = e => (e && (e.message || e.error_description)) || 'Une erreur est survenue';

  // ----- Scores et classement -----
  const strength = s => { if (!s) return null; const p = num(s.press), q = num(s.squat), a = num(s.dl1), b = num(s.dl2); if (p == null || q == null || (a == null && b == null)) return null; const d = a != null && b != null ? (a + b) / 2 : (a ?? b); return Math.round((p + q + d) * 10) / 10; };
  const mKey = s => { if (!s) return null; if (num(s.metcon_s) != null) return +s.metcon_s; if (num(s.metcon_reps_left) != null) return 1e6 + (+s.metcon_reps_left); return null; };
  const mTxt = s => num(s?.metcon_s) != null ? fmt(+s.metcon_s) : num(s?.metcon_reps_left) != null ? 'CAP +' + s.metcon_reps_left : '—';
  const rankBy = (list, key, dir) => { const vals = list.map(key); const ok = vals.filter(v => v != null).sort((x, y) => dir * (x - y)); return vals.map(v => v == null ? null : ok.indexOf(v) + 1); };
  function board(athletes, scoresById, division) {
    const L = athletes.filter(a => a.division === division), n = L.length;
    const sc = a => scoresById[a.id];
    const rs = rankBy(L, a => strength(sc(a)), -1), re = rankBy(L, a => num(sc(a)?.ski_m), -1), rm = rankBy(L, a => mKey(sc(a)), 1);
    const rows = L.map((a, i) => ({ a, s: sc(a), str: strength(sc(a)), ski: num(sc(a)?.ski_m), mk: mKey(sc(a)), rs: rs[i], re: re[i], rm: rm[i],
      pts: (rs[i] ?? n + 1) + (re[i] ?? n + 1) + (rm[i] ?? n + 1), any: rs[i] != null || re[i] != null || rm[i] != null }));
    rows.sort((x, y) => x.pts - y.pts || (x.mk ?? 9e9) - (y.mk ?? 9e9) || (y.str ?? 0) - (x.str ?? 0));
    let last = null; rows.forEach((r, i) => { r.rank = last && last.pts === r.pts && last.mk === r.mk ? last.rank : i + 1; last = r; });
    return rows;
  }

  // ----- Chrono des vagues -----
  function heatState(heat, zones, now = Date.now()) {
    if (!heat || !heat.started_at) return { started: false };
    const el = (now - new Date(heat.started_at).getTime()) / 1000; let acc = 0;
    const total = zones.reduce((s, z) => s + z[1] * 60, 0);
    for (let i = 0; i < zones.length; i++) { const d = zones[i][1] * 60; if (el < acc + d) return { started: true, el, i, zone: zones[i][0], inZone: el - acc, left: acc + d - el, next: zones[i + 1]?.[0], total }; acc += d; }
    return { started: true, done: true, el, total };
  }
  const metconStart = (heat, zones) => new Date(heat.started_at).getTime() + zones.slice(0, -1).reduce((s, z) => s + z[1] * 60, 0) * 1000;

  // ----- Chargement d'un événement complet (public) -----
  async function loadEventData(eventId) {
    const [a, s, h, n] = await Promise.all([
      sb.from('athletes').select('*').eq('event_id', eventId).order('bib'),
      sb.from('scores').select('*').eq('event_id', eventId),
      sb.from('heats').select('*').eq('event_id', eventId).order('sort'),
      sb.from('announcements').select('*').eq('event_id', eventId).order('created_at', { ascending: false }),
    ]);
    const scores = {}; (s.data || []).forEach(x => scores[x.athlete_id] = x);
    return { athletes: a.data || [], scores, heats: h.data || [], news: n.data || [] };
  }
  function live(eventId, onChange) {
    const ch = sb.channel('ev-' + eventId);
    ['athletes', 'scores', 'heats', 'announcements'].forEach(t => ch.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: 'event_id=eq.' + eventId }, onChange));
    ch.subscribe();
    return () => sb.removeChannel(ch);
  }
  // Couleur de la salle + couleur de texte lisible dessus
  const accent = c => {
    if (!/^#[0-9a-f]{6}$/i.test(c || '')) return;
    const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    const L = .2126 * r + .7152 * g + .0722 * b;
    document.documentElement.style.setProperty('--acc', c);
    document.documentElement.style.setProperty('--on-acc', L > .35 ? '#0f1218' : '#ffffff');
  };
  // Pictogrammes au trait arrondi (dessinés pour Le Binôme)
  const ICONS = {
    calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.6"/><path d="M16.5 14.6c2.6.2 4.4 1.9 5 4.9"/>',
    timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5V9.5M10 2.5h4M18.5 6.5l1.5-1.5"/>',
    trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M7 6H4.5a3 3 0 0 0 3 4M17 6h2.5a3 3 0 0 1-3 4M12 14v3.5M8.5 21h7M9.5 17.5h5"/>',
    megaphone: '<path d="M3 10v4a1 1 0 0 0 1 1h3l8 4.5v-15L7 9H4a1 1 0 0 0-1 1z"/><path d="M18.5 9a4 4 0 0 1 0 6M7 15l1.5 5"/>',
    arrow: '<path d="M4 12h15M13 6l6 6-6 6"/>',
    check: '<path d="M4.5 12.5l5 5L19.5 7"/>',
    ticket: '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4V8z"/><path d="M14 6v12" stroke-dasharray="2 2.5"/>',
    heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
    screen: '<rect x="2.5" y="4" width="19" height="13" rx="2.5"/><path d="M8 21h8M12 17v4"/>',
    bolt: '<path d="M13 2.5L4.5 13.5H11l-1 8 8.5-11H12l1-8z"/>',
    euro: '<path d="M17.5 6.5A7 7 0 1 0 17.5 17.5M4 10.5h9M4 13.5h9"/>',
  };
  const icon = n => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;

  // ----- Connexion équipe (juges, admin) -----
  async function staffSession() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return { session: null, role: null };
    const { data } = await sb.from('staff').select('role').eq('user_id', session.user.id).maybeSingle();
    return { session, role: data?.role || null };
  }
  const authMsg = e => {
    const m = (e && (e.code || e.message || '')) + '';
    if (/rate|429|over_email/i.test(m)) return 'Trop de liens demandés : le service d\'e-mail est limité à quelques envois par heure. Connectez-vous avec votre mot de passe, ou réessayez dans une heure.';
    if (/invalid.*credentials|invalid_grant/i.test(m)) return 'E-mail ou mot de passe incorrect.';
    if (/weak|short|at least/i.test(m)) return 'Mot de passe trop court : 8 caractères minimum.';
    return err(e);
  };
  async function sendLoginLink(email) {
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href.split('#')[0] } });
    if (error) throw new Error(authMsg(error));
  }
  // Bloc de connexion commun (lien e-mail ou mot de passe)
  function loginBox(container, title, msg) {
    container.innerHTML = `<div class="card" style="max-width:520px;margin:30px auto"><h2>${esc(title)}</h2>${msg ? `<p>${msg}</p>` : ''}
    <form id="lpw"><label for="le">E-mail</label><input id="le" type="email" required autocomplete="email">
    <label for="lp">Mot de passe</label><input id="lp" type="password" autocomplete="current-password" placeholder="Laissez vide pour recevoir un lien par e-mail">
    <div class="row" style="margin-top:12px"><button id="lgo">Se connecter</button><button type="button" class="ghost" id="llink">Recevoir un lien par e-mail</button></div></form><div id="ls" class="mute" style="margin-top:10px"></div></div>`;
    const email = () => $('#le').value.trim();
    $('#lpw').onsubmit = async e => {
      e.preventDefault();
      if (!$('#lp').value) return $('#llink').click();
      const { error } = await sb.auth.signInWithPassword({ email: email(), password: $('#lp').value });
      if (error) return toast(authMsg(error), true);
      location.reload();
    };
    $('#llink').onclick = async () => {
      if (!email()) return toast('Saisissez votre e-mail.', true);
      try { await sendLoginLink(email()); $('#ls').textContent = 'Lien envoyé. Ouvrez l\'e-mail sur cet appareil et touchez le lien. Pensez à définir un mot de passe une fois connecté.'; } catch (x) { toast(x.message, true); }
    };
  }
  function passwordForm(container) {
    container.innerHTML = `<form id="pwf" class="card" style="max-width:520px"><h2>Mon mot de passe</h2><p class="mute" style="margin-top:0">Pour vous connecter sans attendre d'e-mail. 8 caractères minimum.</p>
    <label for="np1">Nouveau mot de passe</label><input id="np1" type="password" autocomplete="new-password" minlength="8" required>
    <label for="np2">Confirmer</label><input id="np2" type="password" autocomplete="new-password" minlength="8" required>
    <div class="row" style="margin-top:12px"><button>Enregistrer</button></div></form>`;
    $('#pwf').onsubmit = async e => {
      e.preventDefault();
      if ($('#np1').value !== $('#np2').value) return toast('Les deux mots de passe sont différents.', true);
      const { error } = await sb.auth.updateUser({ password: $('#np1').value });
      if (error) return toast(authMsg(error), true);
      $('#pwf').reset(); toast('Mot de passe enregistré. Vous pourrez vous connecter avec.');
    };
  }

  return { sb, $, $$, esc, euros, num, fmt, parseTime, dateFr, isDuo, toast, err, strength, mKey, mTxt, board, heatState, metconStart, loadEventData, live, accent, icon, staffSession, sendLoginLink, loginBox, passwordForm, authMsg };
})();
