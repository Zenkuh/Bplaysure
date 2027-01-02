/* =====================================================================
 * Missions et profil partagé entre le Maître et le Sub
 *
 *  Sub (« Je porte ») : reçoit les missions de chacun de ses Maîtres, les accepte / les marque
 *    faites / les refuse, et publie sa fiche (profil, niveaux de carrière, équipement).
 *  Maître (« Je contrôle ») : voit la fiche du Sub sélectionné, écrit des missions et suit leur statut.
 *
 *  Tout passe par le relais en messages retenus et chiffrés (classe Board d'outdoor.js) : le
 *  destinataire les reçoit dès qu'il se connecte. Téléphone du Sub app fermée : l'appli native
 *  vérifie toutes les 30 min et affiche une notification (voir MissionCheck.java).
 * ===================================================================== */
const MST = { seen: "👀 Vue", accepted: "✅ Acceptée", done: "🏁 Faite", refused: "✋ Refusée", failed: "❌ Ratée", missed: "⌛ Manquée" };
const MFINAL = ["done", "refused", "failed", "missed"];
/* Missions récurrentes : x.rep = { k, hm: "21:00", dow (chaque semaine), durH (heures pour la faire) } */
const REP = { daily: "Tous les jours", weekdays: "Du lundi au vendredi", mwf: "Lundi, mercredi et vendredi", weekly: "Chaque semaine" };
const repDays = r => r.k === "daily" ? [0, 1, 2, 3, 4, 5, 6] : r.k === "weekdays" ? [1, 2, 3, 4, 5] : r.k === "mwf" ? [1, 3, 5] : [+r.dow || 0];
const dKey = t => { const d = new Date(t); return String(d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()); };
function occList(x, from, to){
  const out = [], [h, mi] = String(x.rep.hm || "21:00").split(":").map(Number), d = new Date(from); d.setHours(0, 0, 0, 0);
  for (let i = 0; i < 40 && +d <= to; i++, d.setDate(d.getDate() + 1)) {
    if (!repDays(x.rep).includes(d.getDay())) continue;
    const s = new Date(d); s.setHours(h || 0, mi || 0, 0, 0);
    if (+s + (x.rep.durH || 3) * 3600e3 < (x.at || 0)) continue;          // avant la création de la série
    out.push({ id: x.id + "@" + dKey(+s), start: +s, due: +s + (x.rep.durH || 3) * 3600e3 });
  }
  return out;
}
const repText = r => r ? `🔁 ${REP[r.k] || ""}${r.k === "weekly" ? " (" + ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"][+r.dow || 0] + ")" : ""} à ${r.hm} · ${r.durH || 3} h pour la faire` : "";
/* Bilan d'obéissance sur 30 jours (missions terminées : faites, refusées, ratées, manquées) */
function obeyOf(hist){
  const t0 = Date.now() - 30 * 864e5, l = hist.filter(h => h.at >= t0), c = { done: 0, refused: 0, failed: 0, missed: 0 };
  l.forEach(h => { if (c[h.s] != null) c[h.s]++; });
  const n = c.done + c.refused + c.failed + c.missed;
  let streak = 0; for (const h of [...hist].sort((a, b) => b.at - a.at)) { if (h.s === "done") streak++; else break; }
  return { ...c, n, sc: n ? Math.round(c.done / n * 100) : null, streak };
}
const obeyText = o => !o || !o.n ? "" : `${o.sc} % · ${o.done} faite${o.done > 1 ? "s" : ""}, ${o.refused} refusée${o.refused > 1 ? "s" : ""}, ${o.failed} ratée${o.failed > 1 ? "s" : ""}, ${o.missed} manquée${o.missed > 1 ? "s" : ""}${o.streak > 1 ? ` · 🔥 ${o.streak} de suite` : ""}`;
const mEsc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const mAgo = ts => {
  if (!ts) return "jamais"; const s = Math.max(0, (Date.now() - ts) / 1000);
  return s < 90 ? "à l'instant" : s < 5400 ? `il y a ${Math.round(s / 60)} min` : s < 129600 ? `il y a ${Math.round(s / 3600)} h` : `il y a ${Math.round(s / 86400)} j`;
};
const mDue = due => {
  if (!due) return "";
  const d = new Date(due), left = due - Date.now(), abs = Math.abs(left) / 60000;
  const txt = abs < 90 ? `${Math.round(abs)} min` : abs < 2160 ? `${Math.round(abs / 60)} h` : `${Math.round(abs / 1440)} j`;
  return (left >= 0 ? `⏰ dans ${txt}` : `⌛ en retard de ${txt}`) + ` (${d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })} ${d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })})`;
};

/* ------------------------------- Côté Sub ------------------------------- */
const MissionsSub = {
  boards: {}, on: false,
  data: store.get("bpMissions", {}),       // idMaître → { list, v }
  st: store.get("bpMissionSt", {}),        // idMaître → { idMission: { s, at, note } }
  seen: store.get("bpMissionSeen", []),    // "idMaître:idMission" déjà signalées
  hist: store.get("bpMHist", []),          // [{ mid, id, s, at, t }] missions terminées (bilan sur 30 j)
  save(){ store.set("bpMissions", this.data); store.set("bpMissionSt", this.st); store.set("bpMissionSeen", this.seen.slice(-300)); store.set("bpMHist", this.hist.slice(-300)); },
  obey(mid){ return obeyOf(mid ? this.hist.filter(h => h.mid === mid) : this.hist); },
  masters(){ return typeof Masters !== "undefined" ? Masters.list.filter(m => m.cfg && m.cfg.code) : []; },
  async start(){
    this.stop(); this.on = true;
    for (const m of this.masters()) {
      try {
        const b = await new Board(m.cfg.code, m.cfg.broker).start();
        this.boards[m.id] = b;
        b.on("mq", o => this.onList(m, o));
        b.on("ms", o => { if (!this.st[m.id] && o.st) { this.st[m.id] = o.st; this.save(); this.render(); } });   // réinstallation : on retrouve ses statuts
        b.on("cap", o => this.onCap(m, o));
        b.onState = s => { if (s === "connecté") this.publish(m.id); };
      } catch (e) { log("📋 Missions : code de « " + m.name + " » illisible."); }
    }
    this.watchNative(); this.render();
    /* mission terminée depuis une appli (bouton « Mission terminée ») : on transmet au Maître */
    const fin = store.get("bpMissionFin", null);
    if (fin && this.masters().some(m => m.id === fin.mid)) { store.del("bpMissionFin"); this.setStatus(fin.mid, fin.id, fin.s || "done", fin.note, { noAct: !!fin.acted }); }
    clearInterval(this._dg); this._dg = setInterval(() => { if (document.getElementById("mNotif") && this.notifSt === "ok") this.notifUI(); }, 5000);
    clearInterval(this._t); this._t = setInterval(() => this.render(), 30000);
  },
  stop(){ Object.values(this.boards).forEach(b => b.stop()); this.boards = {}; this.on = false; clearInterval(this._t); },
  msOn(m){ const c = m && m.cfg; return !!(c && c.msWearer && c.msPartner && c.msCode === c.code); },
  profile(m){
    const lv = {};
    try { for (const a of Object.keys(GAME_APPS)) { const g = Game.get(a); if (g.tries || g.top > 1) lv[a] = [g.lvl, g.wins, g.top]; } } catch {}
    const o = { name: Profiles.cur.name, g: Profiles.cur.gender || "", dom: Profiles.cur.dom || "m",
      eq: Object.keys(Equip).filter(k => Equip[k] === true), lv, at: Date.now() };
    try { o.st = Stats.summary(); } catch {}
    try { o.rc = Stats.recSummary(); } catch {}
    try { if (!m || !m.cfg || m.cfg.shareStats !== false) o.ss = Stats.forMaster(); } catch {}
    if (m) o.ob = this.obey(m.id);
    try { const p = EdgeLearn.profile(); if (p.edges) o.dl = { hrD: p.hrD != null ? Math.round(p.hrD) : null, tb1: p.tb1 || null, e: p.edges, s: p.sessions, seen: p.seen, ratio: p.ratio }; } catch {}
    if (m) {   // plafond de shock tel que ce Maître le voit
      const ms = this.msOn(m), own = StimCap.own(), mv = store.get("bpMsCap:" + m.cfg.code, null);
      o.cap = { ms, own, v: ms && mv != null ? clamp(+mv, 0, 100) : own, pv: m.cfg.stim ? Math.min(+m.cfg.stimCap || 0, own) : 0, at: store.get("bpMsCap:" + m.cfg.code + ":at", 0) };
    }
    return o;
  },
  /* Master/Sub : le Maître fixe le plafond de shock depuis son menu (message retenu, appliqué même hors séance) */
  onCap(m, o){
    if (!this.msOn(m) || !o || o.v == null) return;
    const k = "bpMsCap:" + m.cfg.code, at = +o.v || 0;
    if (at <= store.get(k + ":at", 0)) return;
    const v = clamp(Math.round(+o.cap) || 0, 0, 100);
    store.set(k, v); store.set(k + ":at", at); StimCap.sync();
    log(`👑 Plafond de shock fixé par ${m.name} : ${v} %`); toast("👑 Plafond de shock", `${v} % (fixé par ${m.name})`, "#E6C88F");
    this.publish(m.id);
  },
  publish(mid){
    const b = this.boards[mid]; if (!b) return;
    b.put("sp", this.profile(this.masters().find(m => m.id === mid)));
    if (this.st[mid]) b.put("ms", { st: this.st[mid] });
  },
  publishAll(){ Object.keys(this.boards).forEach(id => this.publish(id)); },
  onList(m, o){
    const list = Array.isArray(o.list) ? o.list.slice(0, 50) : [];
    this.data[m.id] = { list, v: o.v, name: m.name };
    const st = this.st[m.id] || (this.st[m.id] = {}), fresh = [];
    for (const x of list) {
      const k = m.id + ":" + x.id;
      if (!this.seen.includes(k)) { this.seen.push(k); fresh.push(x); }
      if (!st[x.id]) st[x.id] = { s: "seen", at: Date.now() };    // le Maître voit qu'elle est arrivée
    }
    for (const id of Object.keys(st)) if (!list.some(x => x.id === id.split("@")[0])) delete st[id];   // missions retirées par le Maître
    this.save(); this.publish(m.id); this.watchNative(); this.render();
    if (fresh.length) {
      const t = fresh.length > 1 ? `📋 ${fresh.length} nouvelles missions` : "📋 Nouvelle mission", tx = `${m.name} : ${fresh[0].t}`;
      beep(880, 120, 2); toast(t, tx);
      nativeCall("missionNotify", fresh.length, tx, JSON.stringify(fresh.map(x => m.id + ":" + x.id)));   // appli en arrière-plan : vraie notification Android (le natif ne signale jamais deux fois la même mission)
      log(`📋 ${t} de ${m.name}.`);
    }
  },
  /* mission (ou occurrence « id@date » d'une mission récurrente) */
  find(mid, id){
    const [base, day] = String(id).split("@"), x = (((this.data[mid] || {}).list) || []).find(z => z.id === base);
    if (!x || !day || !x.rep) return x || null;
    const o = occList(x, Date.now() - 9 * 864e5, Date.now() + 9 * 864e5).find(z => z.id === id);
    return o ? { ...x, id, due: o.due, start: o.start, series: x.id } : { ...x, id, series: x.id };
  },
  setStatus(mid, id, s, note, opts){
    const run = store.get("bpMissionRun", null);
    if (run && run.mid === mid && run.id === id && MFINAL.includes(s)) store.del("bpMissionRun");
    const st = this.st[mid] || (this.st[mid] = {});
    if (st[id] && st[id].s === s && MFINAL.includes(s)) return;
    st[id] = { s, at: Date.now(), ...(note ? { note: String(note).slice(0, 200) } : {}) };
    const x = this.find(mid, id);
    if (MFINAL.includes(s)) {
      this.hist.push({ mid, id, s, at: Date.now(), t: x ? String(x.t).slice(0, 80) : "" });
      // récompense / punition appliquée par l'appli (jouée dans une appli, jouet connecté)
      const act = x ? (s === "done" ? x.rewA : (s === "failed" || s === "missed") ? x.punA : null) : null;
      if (act && !(opts && opts.noAct) && typeof MissionAct !== "undefined") MissionAct.queue({ act, from: x.from || "", t: x.t });
    }
    this.save(); this.publish(mid); this.render();
    log(`📋 Mission ${MST[s].toLowerCase()}.`);
  },
  all(){
    const out = [];
    const now = Date.now();
    for (const m of this.masters()) for (const x of ((this.data[m.id] || {}).list || [])) {
      const S = this.st[m.id] || {};
      if (!x.rep) { out.push({ m, x, st: S[x.id] || { s: "seen" } }); continue; }
      // récurrente : l'occurrence en cours (à faire), sinon la prochaine (à venir)
      const occ = occList(x, now - 864e5, now + 8 * 864e5);
      const cur = occ.filter(o => o.start <= now && now <= o.due && !MFINAL.includes((S[o.id] || {}).s)).pop();
      const o = cur || occ.find(o => o.start > now);
      if (!o) continue;
      out.push({ m, x: { ...x, id: o.id, due: o.due, start: o.start, series: x.id }, st: cur ? (S[o.id] || { s: "seen" }) : { s: "upcoming" }, streak: this.streak(m.id, x.id) });
    }
    return out.sort((a, b) => (a.st.s === "done" || a.st.s === "refused") - (b.st.s === "done" || b.st.s === "refused") || (b.x.at || 0) - (a.x.at || 0));
  },
  pending(){ return this.all().filter(a => a.st.s === "seen" || a.st.s === "accepted").length; },
  streak(mid, sid){ let n = 0; for (const h of [...this.hist].filter(h => h.mid === mid && h.id.startsWith(sid + "@")).sort((a, b) => b.at - a.at)) { if (h.s === "done") n++; else break; } return n; },
  /* échéances dépassées → « manquée » (et punition éventuelle), occurrences récurrentes comprises */
  sweep(){
    const now = Date.now();
    for (const m of this.masters()) {
      const S = this.st[m.id] || {};
      for (const x of ((this.data[m.id] || {}).list || [])) {
        if (!x.rep) { const s = (S[x.id] || { s: "seen" }).s; if (x.due && now > x.due && (s === "seen" || s === "accepted")) this.setStatus(m.id, x.id, "missed", "Échéance dépassée"); continue; }
        for (const o of occList(x, now - 7 * 864e5, now)) if (now > o.due && !MFINAL.includes((S[o.id] || {}).s)) this.setStatus(m.id, o.id, "missed", "Échéance dépassée");
      }
    }
  },
  /* rappels Android à heure fixe : 30 min avant l'échéance, à l'échéance, et début des missions récurrentes */
  alarms(){
    const L = [], now = Date.now();
    for (const { m, x, st } of this.all()) {
      const tx = `${x.from || m.name} : ${x.t}`;
      // pas de spam : la mission a déjà été signalée à son arrivée. Seule une mission récurrente prévient
      // de chaque nouvelle occurrence, et un seul rappel quand l'échéance approche (rien une fois l'échéance passée).
      if (st.s === "upcoming" && x.start && x.series) L.push({ k: x.id + ":start", at: x.start, title: "📋 Mission du jour", text: tx });
      if ((st.s === "seen" || st.s === "accepted" || st.s === "upcoming") && x.due && x.due - 1800e3 > now)
        L.push({ k: x.id + ":30", at: x.due - 1800e3, title: "⏰ Mission : plus que 30 min", text: tx });
    }
    const j = JSON.stringify(L.filter(a => a.at > now - 60000).slice(0, 40));
    if (j !== this._al) { this._al = j; nativeCall("missionAlarms", "sub", j); }
  },
  /* État des notifications du téléphone (appli fermée) : sans elles, aucune alerte de nouvelle mission */
  notifSt: null,
  notifUI(){
    const box = $("mNotif"); if (!box) return;
    if (!NATIVE || !this.on || !this.masters().length || !this.notifSt) { box.innerHTML = ""; return; }
    if (this.notifSt === "ok") { box.innerHTML = this.diagHtml(); return; }
    box.innerHTML = `<div class="mNotif off">🔕 Les notifications de BPlaysure sont ${this.notifSt === "off" ? "coupées dans les réglages du téléphone" : "bloquées"} : tu ne seras pas prévenu${Persona.gender() === "f" ? "e" : Persona.gender() ? "" : "·e"} des nouvelles missions.
          <div class="mBtns"><button data-n="ask" class="primary">Autoriser les notifications</button></div></div>`;
  },
  /* Diagnostic : chaque condition nécessaire à une notification, en clair, avec le bouton pour la corriger */
  diag(){ try { return NATIVE && AndroidBridge.missionDiag ? JSON.parse(AndroidBridge.missionDiag()) : null; } catch { return null; } },
  diagHtml(){
    const d = this.diag();
    if (!d) return `<div class="mNotif ok">🔔 Notifications actives.<div class="mBtns"><button data-n="test">Tester</button></div></div>`;
    const R = d.relays || {}, N = d.notes || {};
    const relOk = Object.values(R).some(v => v === "connecté");
    const ago = t => { if (!t) return "jamais"; const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`; };
    const rows = [
      [d.notif && d.channel, "Notifications autorisées", d.notif && d.channel ? "" : `<button data-n="ask">Autoriser</button>`],
      [d.live && relOk, "Veille en direct (connexion permanente)", !d.live ? `<button data-n="liveOn" class="primary">Activer</button>` : relOk ? `<span class="muted">${Object.entries(R).filter(([, v]) => v === "connecté").map(([k]) => k === "hivemq" ? "HiveMQ" : "EMQX").join(" + ")}</span>` : `<span class="muted">${Object.entries(R).map(([k, v]) => (k === "hivemq" ? "HiveMQ" : "EMQX") + " : " + v).join(" · ") || "démarrage…"}</span>`],
      [d.battery, "Batterie sans restriction", d.battery ? "" : `<button data-n="bat" class="primary">Régler</button>`],
      [!d.restricted, "Activité en arrière-plan autorisée", d.restricted ? `<button data-n="app">Ouvrir</button>` : ""],
    ];
    const bad = rows.filter(r => !r[0]).length;
    const brandTip = /xiaomi|redmi|poco|huawei|honor|oppo|realme|oneplus|vivo|samsung/i.test(d.brand || "")
      ? `<p class="muted" style="font-size:12.5px;margin:6px 0 0">${mEsc(d.brand)} : ajoute aussi BPlaysure aux applis « jamais mises en veille » / « démarrage automatique » dans les réglages de batterie du téléphone.</p>` : "";
    return `<div class="mNotif ${bad ? "off" : "ok"}">
      <div class="mDiagH">${bad ? `⚠️ ${bad} réglage${bad > 1 ? "s" : ""} à corriger pour recevoir les missions à coup sûr` : "🔔 Missions reçues en direct, même appli fermée"}</div>
      ${rows.map(([ok, t, act]) => `<div class="mDiagR"><span>${ok ? "✅" : "❌"} ${t}</span>${act}</div>`).join("")}
      <div class="muted" style="font-size:12px;margin-top:6px">Dernière liste reçue : ${ago(N.rx_at)} · dernière vérification de secours : ${ago(N.alarm_at)}${N.notif ? ` · dernière alerte : ${ago(N.notif_at)}` : ""}</div>
      ${brandTip}
      <div class="mBtns"><button data-n="test">Tester une notification</button>${d.live ? `<button data-n="liveOff" title="Arrête la connexion permanente (les vérifications toutes les 15 min restent)">Couper la veille</button>` : ""}</div></div>`;
  },
  watchNative(){
    const w = this.on ? this.masters().map(m => ({ id: m.id, code: m.cfg.code, broker: m.cfg.broker || "emqx", name: m.name })) : [];
    nativeCall("missionWatch", JSON.stringify(w), JSON.stringify(this.seen.slice(-300)));
  },
  render(){
    if (this.on && !this._sw) { this._sw = true; try { this.sweep(); this.alarms(); } catch (e) { console.warn(e); } this._sw = false; }
    const box = $("mList"); if (!box) return;
    this.notifUI();
    const a = this.all(), n = this.pending();
    $("mSum") && ($("mSum").textContent = !this.on ? "—" : n ? `${n} à faire` : a.length ? "tout est fait" : "aucune");
    document.body.classList.toggle("hasMissions", this.on && n > 0);
    $("tabBadge") && ($("tabBadge").textContent = !n ? "" : n > 9 ? "9+" : String(n));
    if (!this.on) { box.innerHTML = `<p class="muted">Passe en Sub dans À deux pour recevoir les missions de ton Maître.</p>`; return; }
    if (!a.length) { box.innerHTML = `<p class="muted">Aucune mission pour l'instant.</p>`; return; }
    const ob = this.obey();
    box.innerHTML = (ob.n ? `<div class="mObey">📊 30 derniers jours : <b>${obeyText(ob)}</b></div>` : "") + a.map(({ m, x, st, streak }) => {
      const open = st.s === "seen" || st.s === "accepted";
      return `<div class="mItem ${st.s}" data-m="${m.id}" data-id="${mEsc(x.id)}">
        <div class="mTop"><b>👑 ${mEsc(x.from || m.name)}</b><span class="mSt">${st.s === "upcoming" ? "🗓️ À venir" : MST[st.s] || ""}</span></div>
        <div class="mText">${mEsc(x.t)}</div>
        ${x.rep ? `<div class="mRP">${mEsc(repText(x.rep))}${streak > 1 ? ` · 🔥 ${streak} de suite` : ""}</div>` : ""}
        ${st.s === "upcoming" ? `<div class="mDue">🗓️ Prochaine : ${new Date(x.start).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "short" })} à ${new Date(x.start).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</div>`
          : x.due ? `<div class="mDue ${x.due < Date.now() && open ? "late" : ""}">${mDue(x.due)}</div>` : ""}
        ${x.cfg ? `<div class="mRP mCfgL">⚙️ Imposé : ${mEsc(mCfgText(x))}</div>` : ""}
        ${x.rec ? `<div class="mRP">🏆 Bats ton record — ${mEsc(x.rec.l)} : plus de ${mEsc(x.rec.s)}</div>` : ""}
        ${x.pal != null ? `<div class="mRP">🏆 ${x.pal === "libre" ? "Mode Libre" : "Palier " + mEsc(x.pal)}</div>` : ""}${x.pts ? `<div class="mRP">🎯 Au moins ${mEsc(x.pts)} points</div>` : ""}
        ${x.rew || x.rewA ? `<div class="mRP">🎁 Si réussie : ${mEsc([x.rewA ? MissionAct.name(x.rewA) : "", x.rew].filter(Boolean).join(" + "))}</div>` : ""}${x.pun || x.punA ? `<div class="mRP">⚡ Si ratée ou manquée : ${mEsc([x.punA ? MissionAct.name(x.punA) : "", x.pun].filter(Boolean).join(" + "))}</div>` : ""}
        ${x.auto ? `<div class="mRP">🤖 Validée automatiquement selon le résultat dans l'appli</div>` : ""}
        ${st.note ? `<div class="mRP">📝 ${mEsc(st.note)}</div>` : ""}
        <div class="mBtns">
          ${x.app && (st.s === "seen" || st.s === "accepted") ? `<button data-act="app" data-app="${x.app}"${x.cfg ? ' class="primary"' : ""}>▶️ ${mEsc(mAppName(x.app))}</button>` : ""}
          ${st.s === "seen" ? `<button data-act="accepted" class="primary">✅ J'accepte</button><button data-act="refused">✋ Refuser</button>` : ""}
          ${st.s === "accepted" ? `<button data-act="done" class="primary">🏁 C'est fait</button>` : ""}
        </div></div>`;
    }).join("");
  },
};

/* Réglages imposés par une mission : « Durée à tenir 60 s · Tolérance 10 % » */
const mAppName = a => (typeof GAME_APPS !== "undefined" && GAME_APPS[a]) || (typeof modeName === "function" ? modeName(a) : a);
function mCfgText(x){
  if (!x.cfg) return "";
  return Object.entries(x.cfg).map(([k, v]) => `${(x.labels || {})[k] || k}${(x.units || {})[k] || " : " + v}`).join(" · ");
}
/* Lecture des réglages essentiels d'une appli (liste QUICK) directement dans sa page : type, bornes, choix */
const MissionSchema = {
  cache: {},
  async get(app){
    if (this.cache[app]) return this.cache[app];
    const ids = (typeof QUICK !== "undefined" && QUICK[app]) || [];
    const doc = new DOMParser().parseFromString(await (await fetch(app + ".html")).text(), "text/html");
    const out = [];
    for (const q of ids) {
      const [id, lab] = q.split(":"), el = doc.getElementById(id); if (!el) continue;
      const span = el.closest("label") && el.closest("label").querySelector("span");
      let label = lab || (span ? span.textContent.trim() : id);
      const unit = (label.match(/\(([^)]+)\)\s*$/) || [])[1] || "";
      label = label.replace(/\s*\([^)]*\)\s*$/, "");
      if (el.tagName === "SELECT") out.push({ id, label, type: "select", opts: [...el.options].map(o => [o.value, o.textContent.trim()]) });
      else if (el.type === "checkbox") out.push({ id, label, type: "check" });
      else out.push({ id, label, unit: unit ? " " + unit : "", type: "num", min: el.min, max: el.max, step: el.step || "1", def: el.value });
    }
    return (this.cache[app] = out);
  },
};

/* ------------------------------ Côté Maître ------------------------------ */
const MissionsMaster = {
  board: null, subId: null, sp: null, st: {}, list: [], v: 0,
  key(k){ return `bpM${k}:${this.subId}`; },
  async start(){
    this.stop();
    const s = typeof Subs !== "undefined" && Subs.cur; if (!s) return this.render();
    this.subId = s.id; this.sp = store.get(this.key("Prof"), null); this.st = store.get(this.key("St"), {});
    const L = store.get(this.key("List"), { list: [], v: 0 }); this.list = L.list; this.v = L.v;
    this.render();
    let ok = false; try { ok = b32dec(s.code || "").length >= 24; } catch {}
    if (!ok) return;
    try {
      this.board = await new Board(s.code, s.broker).start();
      this.board.on("sp", o => { this.sp = o; store.set(this.key("Prof"), o); store.set("bpLinked:" + s.code.trim(), Date.now()); this.render(); if (typeof moreState === "function") moreState(); SubWord.refresh(); });
      this.board.on("ms", o => { this.st = o.st || {}; store.set(this.key("St"), this.st); this.render(); });
      this.board.on("mq", o => { if ((o.v || 0) > this.v) { this.list = o.list || []; this.v = o.v; this.saveList(); this.render(); } });
      this.board.on("cap", o => { const c = this.capSent(); if (!c || (o.v || 0) > c.v) { store.set(this.key("Cap"), { cap: o.cap, v: o.v }); this.render(); } });
      this.board.onState = () => this.render();
      /* filet de sécurité : si le relais n'a pas notre dernière liste (envoi interrompu, relais qui a tout
       * oublié…), on la renvoie. Une mission créée ici finit toujours par atteindre le relais. */
      clearTimeout(this._sync); this._sync = setTimeout(() => {
        const b = this.board; if (!b || !this.list.length) return;
        if (!b.last.mq || (b.last.mq.v || 0) < this.v) { b.put("mq", { list: this.list }); log("📋 Missions renvoyées au relais."); }
      }, 5000);
    } catch {}
  },
  stop(){ clearTimeout(this._sync); if (this.board) this.board.stop(); this.board = null; },
  capSent(){ return this.subId ? store.get(this.key("Cap"), null) : null; },
  /* plafond affiché : le dernier envoyé s'il est plus récent que la fiche, sinon celui de la fiche */
  capState(){
    const p = this.sp, c = this.capSent();
    if (!p || !p.cap) return null;
    const pending = !!(c && c.v > (p.cap.at || 0) && c.cap !== p.cap.v);
    return { ms: p.cap.ms, v: pending ? c.cap : p.cap.v, own: p.cap.own, pv: p.cap.pv, pending };
  },
  setCap(v){
    if (!this.board) return false;
    v = clamp(Math.round(v), 0, 100);
    const o = { cap: v, v: Date.now() }; store.set(this.key("Cap"), o);
    this.board.put("cap", { cap: v }); this.render(); return true;
  },
  saveList(){ store.set(this.key("List"), { list: this.list, v: this.v }); },
  push(){
    this.v = Date.now(); this.saveList();
    if (this.board) this.board.put("mq", { list: this.list });
    this.render();
  },
  add(m){
    this.list.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), at: Date.now(), from: Profiles.cur.name, ...m });
    this.list = this.list.slice(0, 30); this.push();
    log(`📋 Mission envoyée à ${Subs.cur.name}.`);
  },
  del(id){ this.list = this.list.filter(x => x.id !== id); this.push(); },
  render(){
    const box = $("mMList"), pf = $("subProf"); if (!box || !pf) return;
    const s = typeof Subs !== "undefined" && Subs.cur, p = this.sp, live = this.board && this.board.state === "connecté";
    let ok = false; try { ok = s && b32dec(s.code || "").length >= 24; } catch {}
    if (typeof renderSubDash === "function") renderSubDash({ s, p, live, ok, cap: this.capState() });
    if (!ok) { pf.innerHTML = `<p class="muted">Colle d'abord le code de ton Sub ci-dessus : sa fiche et ses missions apparaîtront ici.</p>`; box.innerHTML = ""; $("mNew").disabled = true; return; }
    $("mNew").disabled = false;
    const lv = p && p.lv ? Object.entries(p.lv) : [];
    if (typeof renderSubDash === "function") pf.innerHTML = "";      // menu : fiche affichée dans le tableau de bord du Sub
    else pf.innerHTML = p ? `<div class="spHead"><b>${mEsc(s.name)}</b> ${p.g === "f" ? "♀️" : p.g === "h" ? "♂️" : ""}${p.name && p.name !== s.name ? ` <small class="muted">(profil « ${mEsc(p.name)} »)</small>` : ""}
        <small class="muted">${p.dom === "f" ? "sert une Maîtresse" : "sert un Maître"} · fiche ${mAgo(p.at)}</small></div>
      <div class="spEq">${(p.eq || []).map(k => `<span>${{ vib: "〰️ Vibrant", stim: "⚡ E-stim", hr: "❤️ Cardio", cam: "📷 Caméra", gyro: "📱 Gyro" }[k] || mEsc(k)}</span>`).join("") || "<span>aucun équipement</span>"}</div>
      ${lv.length ? `<div class="spLv">${lv.map(([a, [l, w]]) => `<span>${mEsc(GAME_APPS[a] || a)} <b>Palier ${l}</b>${w ? ` · ${w} 🏆` : ""}</span>`).join("")}</div>` : `<p class="muted" style="margin:6px 0 0">Pas encore de partie en carrière.</p>`}`
      : `<p class="muted">${live ? "En attente de la fiche du Sub : elle arrive dès qu'il/elle ouvre BPlaysure (v2.25 ou plus)." : "Connexion au relais…"}</p>`;
    $("mSum") && ($("mSum").textContent = s.name + " · " + (this.list.length ? `${this.list.filter(x => !["done", "refused"].includes((this.st[x.id] || {}).s)).length} en cours` : "aucune mission"));
    this.alarms();
    const ob = p && p.ob;
    box.innerHTML = (ob && ob.n ? `<div class="mObey">📊 Obéissance, 30 derniers jours : <b>${obeyText(ob)}</b></div>` : "") + (this.list.length ? this.list.map(x => {
      if (x.rep) {          // récurrente : les 7 dernières occurrences
        const occ = occList(x, Date.now() - 13 * 864e5, Date.now() + 8 * 864e5), past = occ.filter(o => o.start <= Date.now()).slice(-7), nx = occ.find(o => o.start > Date.now());
        const ic = o => { const z = this.st[o.id]; return z ? { done: "✅", refused: "✋", failed: "❌", missed: "⌛", accepted: "⏳", seen: "👀" }[z.s] || "·" : o.due < Date.now() ? "⌛" : "·"; };
        return `<div class="mItem" data-id="${mEsc(x.id)}">
          <div class="mTop"><span class="mSt">${mEsc(repText(x.rep))}</span><button data-act="del" title="Retirer">🗑️</button></div>
          <div class="mText">${mEsc(x.t)}</div>
          ${past.length ? `<div class="mOcc">${past.map(o => `<span title="${new Date(o.start).toLocaleDateString("fr-FR")}">${new Date(o.start).toLocaleDateString("fr-FR", { weekday: "short" })}<b>${ic(o)}</b></span>`).join("")}</div>` : ""}
          ${nx ? `<div class="mDue">🗓️ Prochaine : ${new Date(nx.start).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "short" })} à ${x.rep.hm}</div>` : ""}
          ${this.extras(x)}
        </div>`;
      }
      const st = this.st[x.id];
      return `<div class="mItem ${st ? st.s : "sent"}" data-id="${mEsc(x.id)}">
        <div class="mTop"><span class="mSt">${st ? MST[st.s] + " " + mAgo(st.at) : "📤 Envoyée, pas encore reçue"}</span><button data-act="del" title="Retirer">🗑️</button></div>
        <div class="mText">${mEsc(x.t)}</div>
        ${x.due ? `<div class="mDue ${x.due < Date.now() && !(st && ["done", "refused"].includes(st.s)) ? "late" : ""}">${mDue(x.due)}</div>` : ""}
        ${x.app ? `<div class="mRP">▶️ ${mEsc(mAppName(x.app))}</div>` : ""}
        ${this.extras(x)}
        ${st && st.note ? `<div class="mRP">📝 « ${mEsc(st.note)} »</div>` : ""}
      </div>`;
    }).join("") : `<p class="muted">Aucune mission envoyée.</p>`);
  },
  extras(x){
    return `${x.cfg ? `<div class="mRP mCfgL">⚙️ ${mEsc(mCfgText(x))}</div>` : ""}${x.rec ? `<div class="mRP">🏆 Record à battre — ${mEsc(x.rec.l)} : ${mEsc(x.rec.s)}</div>` : ""}${x.auto ? `<div class="mRP">🤖 Validation automatique</div>` : ""}
      ${x.rew || x.rewA ? `<div class="mRP">🎁 ${mEsc([x.rewA ? MissionAct.name(x.rewA) : "", x.rew].filter(Boolean).join(" + "))}</div>` : ""}${x.pun || x.punA ? `<div class="mRP">⚡ ${mEsc([x.punA ? MissionAct.name(x.punA) : "", x.pun].filter(Boolean).join(" + "))}</div>` : ""}`;
  },
  /* rappel au Maître : échéance passée sans mission faite (vérifié au moment du rappel, appli fermée) */
  alarms(){
    if (typeof Subs === "undefined") return;
    const L = [], now = Date.now();
    for (const sb of Subs.list || []) {
      if (!sb.code) continue;
      const list = sb.id === this.subId ? this.list : (store.get(`bpMList:${sb.id}`, { list: [] }).list || []);
      const st = sb.id === this.subId ? this.st : store.get(`bpMSt:${sb.id}`, {});
      for (const x of list) {
        const items = x.rep ? occList(x, now, now + 8 * 864e5).map(o => ({ id: o.id, due: o.due })) : x.due ? [{ id: x.id, due: x.due }] : [];
        for (const o of items) if (o.due > now - 60000 && !MFINAL.includes((st[o.id] || {}).s))
          L.push({ k: "m:" + o.id + ":late", at: o.due + 60000, title: "⌛ Mission non faite", text: `${sb.name} : ${x.t}`, chk: { code: sb.code, id: o.id } });
      }
    }
    const j = JSON.stringify(L.sort((a, b) => a.at - b.at).slice(0, 40));
    if (j !== this._al) { this._al = j; nativeCall("missionAlarms", "mst", j); }
  },
  /* modèles de missions (enregistrés sur cet appareil) */
  tpls(){ return store.get("bpMTpl", []); },
  /* fenêtre « Nouvelle mission » */
  compose(){
    const bg = document.createElement("div"); bg.className = "modalBg";
    const apps = Object.keys(QUICK).map(k => `<option value="${k}">${mEsc(mAppName(k))}</option>`).join("");
    const T = this.tpls();
    const acts = k => Object.entries(MissionAct.DEFS).filter(([, d]) => d.kind === k).map(([id, d]) => `<option value="${id}">${mEsc(d.name)}</option>`).join("");
    bg.innerHTML = `<div class="modal mCompose"><h3>📋 Mission pour ${mEsc(Subs.cur.name)}</h3>
      ${T.length ? `<label class="f"><span>📑 Modèle</span><select id="mcTpl"><option value="">—</option>${T.map((t, i) => `<option value="${i}">${mEsc(t.name)}</option>`).join("")}</select></label>` : ""}
      <textarea id="mcT" rows="3" maxlength="400" placeholder="Ex. Porter le plug 2 h cet après-midi, puis m'envoyer une photo."></textarea>
      <label class="f"><span>Échéance</span><select id="mcDue"><option value="">Aucune</option><option value="60">Dans 1 h</option><option value="180">Dans 3 h</option>
        <option value="tonight">Ce soir 22 h</option><option value="1440">Dans 24 h</option><option value="4320">Dans 3 jours</option><option value="custom">Date et heure…</option></select></label>
      <input id="mcDate" type="datetime-local" class="hidden">
      <label class="f"><span>🔁 Répéter</span><select id="mcRep"><option value="">Non</option>${Object.entries(REP).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
      <div id="mcRepBox" class="hidden mcCfg">
        <label class="f"><span>À partir de</span><input id="mcHm" type="time" value="21:00"></label>
        <label class="f hidden" id="mcDowL"><span>Jour</span><select id="mcDow">${["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"].map((d, i) => `<option value="${i}" ${i === new Date().getDay() ? "selected" : ""}>${d}</option>`).join("")}</select></label>
        <label class="f"><span>Temps pour la faire</span><select id="mcDur"><option value="1">1 h</option><option value="3" selected>3 h</option><option value="6">6 h</option><option value="12">12 h</option><option value="24">24 h</option></select></label>
        <p class="muted" style="font-size:12.5px;margin:2px 0 0">Une nouvelle mission arrive à chaque fois (notification à l'heure), et tu vois sa régularité.</p>
      </div>
      <label class="f"><span>Appli liée</span><select id="mcApp"><option value="">Aucune</option>${apps}</select></label>
      <div id="mcCfg" class="mcCfg hidden"></div>
      <label class="f hidden" id="mcPalL"><span>🏆 Palier<br><small class="muted">seulement ceux que ton Sub a ouverts</small></span><select id="mcPal"></select></label>
      <label class="f hidden" id="mcPtsL"><span>🎯 Points à atteindre<br><small class="muted">validée dès qu'ils sont faits · vide = non</small></span><input id="mcPts" type="number" min="1" max="100000" step="10" placeholder="non" style="width:110px"></label>
      <label class="f hidden" id="mcRecL"><span>🏆 Objectif : battre un record<br><small class="muted">validée dès que le Sub fait mieux</small></span><select id="mcRec"><option value="">Non</option></select></label>
      <label class="f hidden" id="mcAutoL"><span>🤖 Validation automatique<br><small class="muted">faite ou ratée selon le résultat du défi dans l'appli</small></span><input id="mcAuto" type="checkbox" checked></label>
      <label class="f"><span>🎁 Si réussie</span><select id="mcRewA"><option value="">Rien d'automatique</option>${acts("r")}</select></label>
      <input id="mcRew" type="text" maxlength="120" placeholder="🎁 et/ou en mots (optionnel)">
      <label class="f"><span>⚡ Si ratée ou manquée</span><select id="mcPunA"><option value="">Rien d'automatique</option>${acts("p")}</select></label>
      <input id="mcPun" type="text" maxlength="120" placeholder="⚡ et/ou en mots (optionnel)">
      <p class="muted" style="font-size:12.5px;margin:4px 0">Récompense et punition automatiques sont jouées par le jouet du Sub dans une appli (après 10 s d'avertissement), dans la limite de son plafond. ARRÊT les coupe.</p>
      <label class="f"><span>⭐ Garder comme modèle</span><input id="mcSave" type="checkbox"></label>
      <div class="row"><button id="mcCancel">Annuler</button><button id="mcOk" class="primary">📤 Envoyer</button></div></div>`;
    document.body.appendChild(bg);
    const q = id => bg.querySelector("#" + id), close = () => bg.remove();
    q("mcDue").onchange = () => q("mcDate").classList.toggle("hidden", q("mcDue").value !== "custom");
    q("mcRep").onchange = () => {
      const r = q("mcRep").value; q("mcRepBox").classList.toggle("hidden", !r); q("mcDowL").classList.toggle("hidden", r !== "weekly");
      q("mcDue").closest("label").classList.toggle("hidden", !!r); if (r) q("mcDate").classList.add("hidden");
    };
    q("mcCancel").onclick = close; bg.addEventListener("click", e => { if (e.target === bg) close(); });
    /* appli liée : ses réglages essentiels, laissés « au choix » ou imposés */
    let schema = [];
    q("mcApp").onchange = async () => {
      const app = q("mcApp").value, box = q("mcCfg"); schema = [];
      box.classList.toggle("hidden", !app); q("mcAutoL").classList.toggle("hidden", !(app && typeof GAME_APPS !== "undefined" && GAME_APPS[app]));
      // paliers ouverts du Sub (fiche envoyée par son téléphone) : jamais un palier fermé
      const isG = !!(app && typeof GAME_APPS !== "undefined" && GAME_APPS[app]);
      const lv = (this.sp && this.sp.lv && this.sp.lv[app]) || [1, 0, 1], top = lv[2] || lv[0] || 1;
      q("mcPal").innerHTML = `<option value="">Au choix du Sub</option><option value="libre">🎛️ Libre</option>` + Array.from({ length: top }, (_, i) => `<option value="${i + 1}">Palier ${i + 1}</option>`).join("");
      q("mcPalL").classList.toggle("hidden", !isG); q("mcPtsL").classList.toggle("hidden", !isG);
      // records du Sub pour le palier choisi
      const recFill = () => {
        const pv = q("mcPal").value, cat = pv === "" ? null : pv === "libre" ? "libre" : "p" + pv;
        const byCat = (this.sp && this.sp.rc && app && this.sp.rc[app]) || {};
        const rc = cat ? byCat[cat] || {} : {};
        q("mcRec").innerHTML = `<option value="">Non</option>` + Object.entries(rc).map(([k, [l, v, s]]) => `<option value="${mEsc(k)}">${mEsc(l)} : plus de ${mEsc(s)}</option>`).join("");
        q("mcRecL").classList.toggle("hidden", !Object.keys(rc).length);
      };
      q("mcPal").onchange = recFill; recFill();
      if (!app) return;
      box.innerHTML = `<p class="muted">Chargement des réglages…</p>`;
      try { schema = await MissionSchema.get(app); } catch { box.innerHTML = `<p class="muted">Réglages indisponibles.</p>`; return; }
      if (q("mcApp").value !== app) return;
      box.innerHTML = `<div class="mcH">⚙️ Réglages imposés <small class="muted">laisse « au choix » pour ne rien imposer</small></div>` + schema.map(f => {
        let c;
        if (f.type === "select") c = `<select data-k="${f.id}"><option value="">Au choix</option>${f.opts.map(([v, t]) => `<option value="${mEsc(v)}">${mEsc(t)}</option>`).join("")}</select>`;
        else if (f.type === "check") c = `<select data-k="${f.id}"><option value="">Au choix</option><option value="1">Oui</option><option value="0">Non</option></select>`;
        else c = `<input data-k="${f.id}" type="number" inputmode="decimal" min="${f.min}" max="${f.max}" step="${f.step}" placeholder="au choix" title="Valeur actuelle par défaut : ${mEsc(f.def)}" style="width:110px">`;
        return `<label class="f"><span>${mEsc(f.label)}${f.unit ? `<small class="muted">${mEsc(f.unit)}</small>` : ""}</span>${c}</label>`;
      }).join("") + `<p class="muted" style="font-size:12.5px;margin:4px 0 0">Si ton Sub accepte, ces réglages sont verrouillés pendant la séance (ses propres réglages ne sont pas modifiés). Le plafond de shock reste celui en vigueur.</p>`;
    };
    q("mcOk").onclick = () => {
      const t = q("mcT").value.trim(); if (!t) { q("mcT").focus(); return; }
      const d = q("mcDue").value; let due = null;
      if (d === "tonight") { const x = new Date(); x.setHours(22, 0, 0, 0); if (x < Date.now()) x.setDate(x.getDate() + 1); due = +x; }
      else if (d === "custom") { due = q("mcDate").value ? +new Date(q("mcDate").value) : null; }
      else if (d) due = Date.now() + d * 60000;
      const cfg = {}, labels = {}, units = {};
      for (const f of schema) {
        const el = q("mcCfg").querySelector(`[data-k="${f.id}"]`); if (!el || el.value === "") continue;
        let v = el.value;
        if (f.type === "check") v = v === "1";
        else if (f.type === "num") { v = +v; if (!isFinite(v)) continue; if (f.min !== "") v = Math.max(+f.min, v); if (f.max !== "") v = Math.min(+f.max, v); }
        cfg[f.id] = v; labels[f.id] = f.label;
        units[f.id] = f.type === "select" ? " : " + (f.opts.find(o => o[0] === v) || [, v])[1] : f.type === "check" ? (v ? " : oui" : " : non") : " : " + v + (f.unit || "");
      }
      const app = q("mcApp").value || null, has = Object.keys(cfg).length > 0, rk = q("mcRep").value;
      const rep = rk ? { k: rk, hm: q("mcHm").value || "21:00", dow: +q("mcDow").value, durH: +q("mcDur").value } : null;
      const auto = !!(app && typeof GAME_APPS !== "undefined" && GAME_APPS[app] && q("mcAuto").checked);
      const pv = q("mcPal").value, pcat = pv === "" ? null : pv === "libre" ? "libre" : "p" + pv;
      const rk2 = q("mcRec").value, rcs = rk2 && pcat && this.sp && this.sp.rc && this.sp.rc[app] && this.sp.rc[app][pcat] && this.sp.rc[app][pcat][rk2];
      const rec = rcs ? { k: rk2, l: rcs[0], v: rcs[1], s: rcs[2], cat: pcat } : null;
      const pal = pv === "" ? undefined : pv === "libre" ? "libre" : +pv, pts = +q("mcPts").value > 0 ? Math.round(+q("mcPts").value) : undefined;
      const mis = { t, due: rep ? null : due, app, ...(rec ? { rec } : {}), ...(pal !== undefined ? { pal } : {}), ...(pts ? { pts } : {}), rew: q("mcRew").value.trim(), pun: q("mcPun").value.trim(), rewA: q("mcRewA").value || null, punA: q("mcPunA").value || null,
        ...(rep ? { rep } : {}), ...(auto ? { auto: true } : {}), ...(app && has ? { cfg, labels, units } : {}) };
      if (q("mcSave").checked) {
        const name = t.length > 40 ? t.slice(0, 38) + "…" : t, L = this.tpls().filter(z => z.name !== name);
        L.unshift({ name, ...mis, due: null, dueSel: q("mcDue").value }); store.set("bpMTpl", L.slice(0, 20)); toast("⭐ Modèle enregistré", name);
      }
      this.add(mis);
      close();
    };
    /* modèle : remplit le formulaire (réglages imposés compris) */
    if (q("mcTpl")) q("mcTpl").onchange = async () => {
      const tp = T[+q("mcTpl").value]; if (!tp) return;
      q("mcT").value = tp.t || ""; q("mcRew").value = tp.rew || ""; q("mcPun").value = tp.pun || "";
      q("mcRewA").value = tp.rewA || ""; q("mcPunA").value = tp.punA || ""; q("mcDue").value = tp.dueSel && tp.dueSel !== "custom" ? tp.dueSel : ""; q("mcDue").onchange();
      q("mcRep").value = tp.rep ? tp.rep.k : ""; if (tp.rep) { q("mcHm").value = tp.rep.hm; q("mcDow").value = tp.rep.dow; q("mcDur").value = tp.rep.durH; } q("mcRep").onchange();
      q("mcApp").value = tp.app || ""; await q("mcApp").onchange(); q("mcAuto").checked = tp.auto !== false;
      if (tp.rec) q("mcRec").value = [...q("mcRec").options].some(o => o.value === tp.rec.k) ? tp.rec.k : "";
      for (const [k, v] of Object.entries(tp.cfg || {})) { const el = q("mcCfg").querySelector(`[data-k="${k}"]`); if (el) el.value = typeof v === "boolean" ? (v ? "1" : "0") : v; }
    };
    setTimeout(() => q("mcT").focus(), 50);
  },
};

/* --------------------------- Branchement au menu --------------------------- */
function missionsInit(){
  if (!$("mCard")) return;
  $("mList").addEventListener("click", async e => {
    const b = e.target.closest("button[data-act]"), it = e.target.closest(".mItem"); if (!b || !it) return;
    const mid = it.dataset.m, id = it.dataset.id, a = b.dataset.act;
    if (a === "app") {
      const m = MissionsSub.masters().find(z => z.id === mid), x = MissionsSub.find(mid, id);
      const st = (MissionsSub.st[mid] || {})[id] || { s: "seen" };
      if (x && (x.cfg || x.auto || x.rewA || x.punA || x.rec || x.pal != null || x.pts)) {
        if (st.s !== "accepted") {
          const ok = await confirmDialog({ title: "📋 Accepter la mission ?", html: (x.cfg ? `<p>${mEsc(x.from || (m && m.name) || "Ton Maître")} impose ces réglages pour la séance :</p><p><b>${mEsc(mCfgText(x))}</b></p><p class="muted">Ils seront verrouillés dans ${mEsc(mAppName(x.app))} jusqu'à la fin de la mission. Tes propres réglages ne sont pas modifiés.</p>` : `<p>Mission dans ${mEsc(mAppName(x.app))}.</p>`)
            + (x.auto ? `<p class="muted">🤖 Elle sera validée (ou ratée) automatiquement selon ton résultat.</p>` : "")
            + (x.pal != null ? `<p>🏆 ${x.pal === "libre" ? "Mode Libre" : "Palier " + mEsc(x.pal)}</p>` : "")
            + (x.pts ? `<p>🎯 Fais au moins <b>${mEsc(x.pts)} points</b>. Validée dès que c'est fait.</p>` : "")
            + (x.rec ? `<p>🏆 Objectif : battre ton record — <b>${mEsc(x.rec.l)} : plus de ${mEsc(x.rec.s)}</b>. Validée dès que c'est fait.</p>` : "")
            + (x.rewA || x.punA ? `<p class="muted">${x.rewA ? "🎁 Si réussie : " + mEsc(MissionAct.name(x.rewA)) + "<br>" : ""}${x.punA ? "⚡ Si ratée : " + mEsc(MissionAct.name(x.punA)) : ""}</p>` : ""), ok: "✅ J'accepte et je lance" });
          if (!ok) return;
          MissionsSub.setStatus(mid, id, "accepted", "");
        }
        store.set("bpMissionRun", { mid, id, app: x.app, cfg: x.cfg || {}, labels: x.labels || {}, units: x.units || {}, t: x.t, from: x.from || (m && m.name) || "", auto: !!x.auto, rewA: x.rewA || null, punA: x.punA || null, rec: x.rec || null, pal: x.pal ?? null, pts: x.pts || null, at: Date.now() });
        setTimeout(() => { location.href = x.app + ".html"; }, 300);
        return;
      }
      location.href = b.dataset.app + ".html"; return;
    }
    let note = "";
    if (a === "done" || a === "refused") {
      note = await confirmDialog({ title: a === "done" ? "🏁 Mission faite" : "✋ Refuser la mission", html: "<p>Un mot pour ton Maître (optionnel) :</p>",
        input: { value: "", maxlength: 200, placeholder: a === "done" ? "Comment ça s'est passé…" : "Pourquoi…" }, ok: a === "done" ? "Envoyer" : "Refuser" });
      if (note === false || note == null) return;
    }
    MissionsSub.setStatus(mid, id, a, typeof note === "string" ? note.trim() : "");
  });
  $("mMList").addEventListener("click", async e => {
    const b = e.target.closest("button[data-act=del]"), it = e.target.closest(".mItem"); if (!b || !it) return;
    if (await confirmDialog({ title: "Retirer cette mission ?", html: "<p>Elle disparaîtra aussi chez ton Sub.</p>", ok: "Retirer" })) MissionsMaster.del(it.dataset.id);
  });
  $("mNew").onclick = () => MissionsMaster.compose();
  $("mNotif").addEventListener("click", e => {
    const b = e.target.closest("button[data-n]"); if (!b) return;
    if (b.dataset.n === "ask") nativeCall("notifAsk");
    else if (b.dataset.n === "liveOn" || b.dataset.n === "liveOff") { nativeCall("missionLive", b.dataset.n === "liveOn"); setTimeout(() => MissionsSub.notifUI(), 1500); }
    else if (b.dataset.n === "app") nativeCall("appSettings");
    else if (b.dataset.n === "test") { nativeCall("notifTest"); toast("🔔 Notification de test envoyée", "regarde la barre de notifications"); }
    else nativeCall("batterySettings");
  });
  onNative("notifState", v => { MissionsSub.notifSt = v; MissionsSub.notifUI(); });
  nativeCall("notifCheck");
  document.addEventListener("visibilitychange", () => { if (!document.hidden) nativeCall("notifCheck"); });   // retour des réglages
  onNative("open", v => { if (v === "missions" && typeof setTab === "function") { setTab("missions"); $("mCard").open = true; } });
}
function missionsRole(r){
  const card = $("mCard"); if (!card) return;
  card.classList.toggle("hidden", r === "none"); $("mNone") && $("mNone").classList.toggle("hidden", r !== "none");
  $("mSubView").classList.toggle("hidden", r !== "wear"); $("mMstView").classList.toggle("hidden", r !== "ctl");
  $("mTitle").textContent = r === "ctl" ? "📋 Missions" : "📋 Mes missions"; SubWord.refresh();
  if (r === "wear" && Profiles.unlocked) { MissionsMaster.stop(); MissionsSub.start(); }
  else {
    MissionsSub.stop(); document.body.classList.remove("hasMissions");
    // profil verrouillé par PIN : on NE touche PAS à la surveillance native (sinon plus aucune notification)
    if (Profiles.unlocked) MissionsSub.watchNative();
  }
  if (r === "ctl" && Profiles.unlocked) MissionsMaster.start(); else MissionsMaster.stop();
  MissionsSub.render();
}
