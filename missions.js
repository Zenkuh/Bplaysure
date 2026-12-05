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
const MST = { seen: "👀 Vue", accepted: "✅ Acceptée", done: "🏁 Faite", refused: "✋ Refusée" };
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
  save(){ store.set("bpMissions", this.data); store.set("bpMissionSt", this.st); store.set("bpMissionSeen", this.seen.slice(-300)); },
  masters(){ return typeof Masters !== "undefined" ? Masters.list.filter(m => m.cfg && m.cfg.code) : []; },
  async start(){
    this.stop(); this.on = true;
    for (const m of this.masters()) {
      try {
        const b = await new Board(m.cfg.code, m.cfg.broker).start();
        this.boards[m.id] = b;
        b.on("mq", o => this.onList(m, o));
        b.on("ms", o => { if (!this.st[m.id] && o.st) { this.st[m.id] = o.st; this.save(); this.render(); } });   // réinstallation : on retrouve ses statuts
        b.onState = s => { if (s === "connecté") this.publish(m.id); };
      } catch (e) { log("📋 Missions : code de « " + m.name + " » illisible."); }
    }
    this.watchNative(); this.render();
    clearInterval(this._t); this._t = setInterval(() => this.render(), 30000);
  },
  stop(){ Object.values(this.boards).forEach(b => b.stop()); this.boards = {}; this.on = false; clearInterval(this._t); },
  profile(){
    const lv = {};
    try { for (const a of Object.keys(GAME_APPS)) { const g = Game.get(a); if (g.tries || g.lvl > 1) lv[a] = [g.lvl, g.wins]; } } catch {}
    return { name: Profiles.cur.name, g: Profiles.cur.gender || "", dom: Profiles.cur.dom || "m",
      eq: Object.keys(Equip).filter(k => Equip[k] === true), lv, at: Date.now() };
  },
  publish(mid){
    const b = this.boards[mid]; if (!b) return;
    b.put("sp", this.profile());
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
    for (const id of Object.keys(st)) if (!list.some(x => x.id === id)) delete st[id];   // missions retirées par le Maître
    this.save(); this.publish(m.id); this.watchNative(); this.render();
    if (fresh.length) {
      const t = fresh.length > 1 ? `📋 ${fresh.length} nouvelles missions` : "📋 Nouvelle mission", tx = `${m.name} : ${fresh[0].t}`;
      beep(880, 120, 2); toast(t, tx);
      if (document.hidden) nativeCall("notify", t, tx);
      log(`📋 ${t} de ${m.name}.`);
    }
  },
  setStatus(mid, id, s, note){
    const st = this.st[mid] || (this.st[mid] = {});
    st[id] = { s, at: Date.now(), ...(note ? { note: String(note).slice(0, 200) } : {}) };
    this.save(); this.publish(mid); this.render();
    log(`📋 Mission ${MST[s].toLowerCase()}.`);
  },
  all(){
    const out = [];
    for (const m of this.masters()) for (const x of ((this.data[m.id] || {}).list || [])) out.push({ m, x, st: (this.st[m.id] || {})[x.id] || { s: "seen" } });
    return out.sort((a, b) => (a.st.s === "done" || a.st.s === "refused") - (b.st.s === "done" || b.st.s === "refused") || (b.x.at || 0) - (a.x.at || 0));
  },
  pending(){ return this.all().filter(a => a.st.s === "seen" || a.st.s === "accepted").length; },
  watchNative(){
    const w = this.on ? this.masters().map(m => ({ id: m.id, code: m.cfg.code, broker: m.cfg.broker || "emqx", name: m.name })) : [];
    nativeCall("missionWatch", JSON.stringify(w), JSON.stringify(this.seen.slice(-300)));
  },
  render(){
    const box = $("mList"); if (!box) return;
    const a = this.all(), n = this.pending();
    $("mSum") && ($("mSum").textContent = !this.on ? "—" : n ? `${n} à faire` : a.length ? "tout est fait" : "aucune");
    document.body.classList.toggle("hasMissions", this.on && n > 0);
    if (!this.on) { box.innerHTML = `<p class="muted">Choisis « Je porte » dans 🎮 Partenaire pour recevoir les missions de ton Maître.</p>`; return; }
    if (!a.length) { box.innerHTML = `<p class="muted">Aucune mission pour l'instant. Elles arrivent ici (et en notification, même appli fermée : vérification toutes les 30 min).</p>`; return; }
    box.innerHTML = a.map(({ m, x, st }) => {
      const open = st.s === "seen" || st.s === "accepted";
      return `<div class="mItem ${st.s}" data-m="${m.id}" data-id="${mEsc(x.id)}">
        <div class="mTop"><b>👑 ${mEsc(x.from || m.name)}</b><span class="mSt">${MST[st.s] || ""}</span></div>
        <div class="mText">${mEsc(x.t)}</div>
        ${x.due ? `<div class="mDue ${x.due < Date.now() && open ? "late" : ""}">${mDue(x.due)}</div>` : ""}
        ${x.rew ? `<div class="mRP">🎁 Si réussie : ${mEsc(x.rew)}</div>` : ""}${x.pun ? `<div class="mRP">⚡ Si ratée : ${mEsc(x.pun)}</div>` : ""}
        ${st.note ? `<div class="mRP">📝 ${mEsc(st.note)}</div>` : ""}
        <div class="mBtns">
          ${x.app && GAME_APPS[x.app] ? `<button data-act="app" data-app="${x.app}">▶️ ${GAME_APPS[x.app]}</button>` : ""}
          ${st.s === "seen" ? `<button data-act="accepted" class="primary">✅ J'accepte</button><button data-act="refused">✋ Refuser</button>` : ""}
          ${st.s === "accepted" ? `<button data-act="done" class="primary">🏁 C'est fait</button>` : ""}
        </div></div>`;
    }).join("");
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
      this.board.onState = () => this.render();
    } catch {}
  },
  stop(){ if (this.board) this.board.stop(); this.board = null; },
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
    if (!ok) { pf.innerHTML = `<p class="muted">Colle d'abord le code de ton Sub ci-dessus : sa fiche et ses missions apparaîtront ici.</p>`; box.innerHTML = ""; $("mNew").disabled = true; return; }
    $("mNew").disabled = false;
    const lv = p && p.lv ? Object.entries(p.lv) : [];
    pf.innerHTML = p ? `<div class="spHead"><b>${mEsc(s.name)}</b> ${p.g === "f" ? "♀️" : p.g === "h" ? "♂️" : ""}${p.name && p.name !== s.name ? ` <small class="muted">(profil « ${mEsc(p.name)} »)</small>` : ""}
        <small class="muted">${p.dom === "f" ? "sert une Maîtresse" : "sert un Maître"} · fiche ${mAgo(p.at)}</small></div>
      <div class="spEq">${(p.eq || []).map(k => `<span>${{ vib: "〰️ Vibrant", stim: "⚡ E-stim", hr: "❤️ Cardio", cam: "📷 Caméra", gyro: "📱 Gyro" }[k] || mEsc(k)}</span>`).join("") || "<span>aucun équipement</span>"}</div>
      ${lv.length ? `<div class="spLv">${lv.map(([a, [l, w]]) => `<span>${mEsc(GAME_APPS[a] || a)} <b>Niv. ${l}</b>${w ? ` · ${w} 🏆` : ""}</span>`).join("")}</div>` : `<p class="muted" style="margin:6px 0 0">Pas encore de partie en carrière.</p>`}`
      : `<p class="muted">${live ? "En attente de la fiche du Sub : elle arrive dès qu'il/elle ouvre BPlaysure (v2.25 ou plus)." : "Connexion au relais…"}</p>`;
    $("mSum") && ($("mSum").textContent = s.name + " · " + (this.list.length ? `${this.list.filter(x => !["done", "refused"].includes((this.st[x.id] || {}).s)).length} en cours` : "aucune mission"));
    box.innerHTML = this.list.length ? this.list.map(x => {
      const st = this.st[x.id];
      return `<div class="mItem ${st ? st.s : "sent"}" data-id="${mEsc(x.id)}">
        <div class="mTop"><span class="mSt">${st ? MST[st.s] + " " + mAgo(st.at) : "📤 Envoyée, pas encore reçue"}</span><button data-act="del" title="Retirer">🗑️</button></div>
        <div class="mText">${mEsc(x.t)}</div>
        ${x.due ? `<div class="mDue ${x.due < Date.now() && !(st && ["done", "refused"].includes(st.s)) ? "late" : ""}">${mDue(x.due)}</div>` : ""}
        ${x.app && GAME_APPS[x.app] ? `<div class="mRP">▶️ ${GAME_APPS[x.app]}</div>` : ""}
        ${x.rew ? `<div class="mRP">🎁 ${mEsc(x.rew)}</div>` : ""}${x.pun ? `<div class="mRP">⚡ ${mEsc(x.pun)}</div>` : ""}
        ${st && st.note ? `<div class="mRP">📝 « ${mEsc(st.note)} »</div>` : ""}
      </div>`;
    }).join("") : `<p class="muted">Aucune mission envoyée.</p>`;
  },
  /* fenêtre « Nouvelle mission » */
  compose(){
    const bg = document.createElement("div"); bg.className = "modalBg";
    const apps = Object.entries(GAME_APPS).map(([k, n]) => `<option value="${k}">${n}</option>`).join("");
    bg.innerHTML = `<div class="modal mCompose"><h3>📋 Mission pour ${mEsc(Subs.cur.name)}</h3>
      <textarea id="mcT" rows="3" maxlength="400" placeholder="Ex. Porter le plug 2 h cet après-midi, puis m'envoyer une photo."></textarea>
      <label class="f"><span>Échéance</span><select id="mcDue"><option value="">Aucune</option><option value="60">Dans 1 h</option><option value="180">Dans 3 h</option>
        <option value="tonight">Ce soir 22 h</option><option value="1440">Dans 24 h</option><option value="4320">Dans 3 jours</option><option value="custom">Date et heure…</option></select></label>
      <input id="mcDate" type="datetime-local" class="hidden">
      <label class="f"><span>Appli liée</span><select id="mcApp"><option value="">Aucune</option>${apps}</select></label>
      <label class="f"><span>🎁 Si réussie</span><input id="mcRew" type="text" maxlength="120" placeholder="optionnel"></label>
      <label class="f"><span>⚡ Si ratée</span><input id="mcPun" type="text" maxlength="120" placeholder="optionnel"></label>
      <div class="row"><button id="mcCancel">Annuler</button><button id="mcOk" class="primary">📤 Envoyer</button></div></div>`;
    document.body.appendChild(bg);
    const q = id => bg.querySelector("#" + id), close = () => bg.remove();
    q("mcDue").onchange = () => q("mcDate").classList.toggle("hidden", q("mcDue").value !== "custom");
    q("mcCancel").onclick = close; bg.addEventListener("click", e => { if (e.target === bg) close(); });
    q("mcOk").onclick = () => {
      const t = q("mcT").value.trim(); if (!t) { q("mcT").focus(); return; }
      const d = q("mcDue").value; let due = null;
      if (d === "tonight") { const x = new Date(); x.setHours(22, 0, 0, 0); if (x < Date.now()) x.setDate(x.getDate() + 1); due = +x; }
      else if (d === "custom") { due = q("mcDate").value ? +new Date(q("mcDate").value) : null; }
      else if (d) due = Date.now() + d * 60000;
      this.add({ t, due, app: q("mcApp").value || null, rew: q("mcRew").value.trim(), pun: q("mcPun").value.trim() });
      close();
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
    if (a === "app") { location.href = b.dataset.app + ".html"; return; }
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
  onNative("open", v => { if (v === "missions" && typeof setTab === "function") { setTab("partner"); $("mCard").open = true; $("mCard").scrollIntoView({ block: "start" }); } });
}
function missionsRole(r){
  const card = $("mCard"); if (!card) return;
  card.classList.toggle("hidden", r === "none");
  $("mSubView").classList.toggle("hidden", r !== "wear"); $("mMstView").classList.toggle("hidden", r !== "ctl");
  $("mTitle").textContent = r === "ctl" ? "🎯 Mon Sub & missions" : "📋 Mes missions"; SubWord.refresh();
  if (r === "wear" && Profiles.unlocked) { MissionsMaster.stop(); MissionsSub.start(); }
  else { MissionsSub.stop(); MissionsSub.watchNative(); document.body.classList.remove("hasMissions"); }
  if (r === "ctl" && Profiles.unlocked) MissionsMaster.start(); else MissionsMaster.stop();
  MissionsSub.render();
}
