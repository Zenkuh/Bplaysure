/* ======================================================================
 * Couche commune : client Buttplug, rôles des actionneurs, sorties,
 * capteurs (caméra, gyroscope/accéléromètre, cardio BLE), sécurité.
 * Fonctionne dans l'APK (WebView + pont natif « AndroidBridge »)
 * comme dans Chrome (Web Bluetooth).
 * ====================================================================== */
"use strict";

/* Registre des applications : nom, page, icône (menu, télécommande, partenaire). Une nouvelle appli s'ajoute ici. */
const MODE_PAGES = { menu: "index.html", motion: "motion.html", deep: "deep.html", denial: "denial.html", public: "public.html", ahegao: "ahegao.html", seek: "seek.html", making: "making.html", tribute: "tribute.html", eyes: "eyes.html", deck: "deck.html", mind: "mind.html" };
const MODE_NAMES = { menu: "Menu", motion: "Posture Trainer · Tenir", deep: "Blow Trainer", denial: "Denial Control", public: "Public Play", ahegao: "Ahegao Detector", seek: "Vibe & Seek", making: "Posture Trainer · Faire", tribute: "Tribute", eyes: "Eye Contact", deck: "Obedience Deck", mind: "Mind Games", leash: "Invisible Leash", screen: "Digital Leash" };
const MODE_ICONS = { menu: "🏠", motion: "📍", deep: "💋", denial: "✋", public: "🚶", ahegao: "😵", seek: "🧭", making: "🧎", tribute: "🪙", eyes: "👁️", deck: "🃏", mind: "🧠", leash: "🦮", screen: "📵" };
/* Modes qui n'ont de sens qu'avec un Maître connecté : masqués en mode « Seul·e » */
const MASTER_ONLY = ["tribute", "deck"];
const CAREER_MODES = ["motion", "deep", "public", "ahegao", "seek", "making", "tribute", "eyes", "deck", "mind", "denial"];
const modeName = m => MODE_NAMES[m] || (m ? String(m) : "—");
const modeLabel = m => ((MODE_ICONS[m] || "📱") + " " + modeName(m)).trim();

const $ = id => document.getElementById(id);
const num = id => +$(id).value;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const NATIVE = typeof window.AndroidBridge !== "undefined";
function log(msg){
  const l = $("log"); if (!l) return console.log(msg);
  l.textContent += `[${new Date().toLocaleTimeString()}] ${msg}\n`; l.scrollTop = l.scrollHeight;
}
/* ---------------------------------------------------------------------
 * Profils : chaque profil a ses propres données (carrière, réglages,
 * équipement, Maîtres appairés…). Le 1er profil garde les clés d'origine
 * (compatibilité), les autres sont préfixés « pf:<id>: ».
 * Clés communes à tous les profils : la liste des profils et les mises à jour.
 * ------------------------------------------------------------------- */
const isGlobalKey = k => k === "bpProfiles" || k === "bpOnboarded" || k.startsWith("bpUpd") || k === "bpBrokerTest";
const Profiles = {
  raw: (() => { try { const r = JSON.parse(localStorage.getItem("bpProfiles")); if (r && r.list && r.list.length) return r; } catch {} return { list: [{ id: "p0", name: "Moi" }], active: "p0" }; })(),
  get list(){ return this.raw.list; },
  get cur(){ return this.raw.list.find(p => p.id === this.raw.active) || this.raw.list[0]; },
  prefix(id){ return id === "p0" ? "" : "pf:" + id + ":"; },
  save(){ try { localStorage.setItem("bpProfiles", JSON.stringify(this.raw)); } catch {} },
  /* clés (sans préfixe) appartenant au profil id */
  keys(id = this.cur.id){
    const pre = this.prefix(id), out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i); if (isGlobalKey(k)) continue;
      if (pre) { if (k.startsWith(pre)) out.push(k.slice(pre.length)); } else if (!k.startsWith("pf:")) out.push(k);
    }
    return out;
  },
  get unlocked(){ const c = this.cur; return !c.pin || sessionStorage.getItem("bpUnlocked") === c.id; },
  hash(id, pin){ let h = 0x811c9dc5; for (const ch of "bplaysure:" + id + ":" + pin) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); },
  unlock(pin){ const c = this.cur; if (!c.pin || this.hash(c.id, pin) === c.pin) { sessionStorage.setItem("bpUnlocked", c.id); return true; } return false; },
  add(name){ const id = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); this.raw.list.push({ id, name: String(name).slice(0, 30) || "Profil" }); this.save(); return id; },
  switchTo(id){ if (!this.raw.list.some(p => p.id === id)) return; this.raw.active = id; this.save(); sessionStorage.removeItem("bpUnlocked"); },
  remove(id){
    if (this.raw.list.length < 2) return false;
    const pre = this.prefix(id); this.keys(id).forEach(k => localStorage.removeItem(pre + k));
    this.raw.list = this.raw.list.filter(p => p.id !== id);
    if (this.raw.active === id) this.raw.active = this.raw.list[0].id;
    this.save(); return true;
  },
  /* sauvegarde complète du profil actuel (fichier JSON) */
  exportData(){
    const pre = this.prefix(this.cur.id), data = {};
    this.keys().forEach(k => { const v = localStorage.getItem(pre + k); if (v != null) data[k] = v; });
    return { app: "BPlaysure", kind: "profile", v: 1, name: this.cur.name, exportedAt: new Date().toISOString(), data };
  },
  /* import dans un NOUVEAU profil (rien n'est écrasé) ; renvoie son id */
  importData(o){
    if (!o || o.app !== "BPlaysure" || o.kind !== "profile" || typeof o.data !== "object") throw new Error("ce fichier n'est pas une sauvegarde BPlaysure");
    let name = String(o.name || "Profil importé").slice(0, 26);
    while (this.raw.list.some(p => p.name === name)) name += " (2)";
    const id = this.add(name), pre = this.prefix(id);
    for (const [k, v] of Object.entries(o.data)) if (typeof v === "string" && !isGlobalKey(k) && !k.startsWith("pf:")) localStorage.setItem(pre + k, v);
    return id;
  },
};
const sk = k => isGlobalKey(k) ? k : Profiles.prefix(Profiles.raw.active) + k;
const store = {
  get(k, d){ try { const v = localStorage.getItem(sk(k)); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v){ try { localStorage.setItem(sk(k), JSON.stringify(v)); return true; } catch { return false; } },
  del(k){ try { localStorage.removeItem(sk(k)); } catch {} }
};
/* profil verrouillé par PIN : seules les pages d'accueil peuvent s'ouvrir */
const IS_MENU = /(^|\/)(index\.html)?$/.test(location.pathname);
if (!IS_MENU && !Profiles.unlocked) location.replace("index.html");

/* ---------------------------------------------------------------------
 * Équipement choisi dans le menu (masque les réglages inutiles)
 *   vib : jouet vibrant · stim : électrostimulation · hr : ceinture cardio
 *   cam : caméra · gyro : gyroscope/accéléromètre du téléphone
 * ------------------------------------------------------------------- */
/* ordinateur (navigateur sans écran tactile) : pas de gyroscope par défaut */
const IS_DESKTOP = !NATIVE && typeof matchMedia === "function" && !matchMedia("(pointer: coarse)").matches;
const EQUIP_DEFAULT = { vib: true, stim: false, hr: false, cam: true, gyro: !IS_DESKTOP };
const Equip = { ...EQUIP_DEFAULT, ...store.get("bpEquip", {}) };
const EQUIP_LABELS = { vib: "Jouet vibrant", stim: "E-stim", hr: "Ceinture cardio", cam: "Caméra", gyro: "Gyroscope" };
/* data-need="a,b" : tous requis · data-any="a b" : au moins un */
function applyEquip(root = document){
  root.querySelectorAll("[data-need],[data-any]").forEach(el => {
    const all = (el.dataset.need || "").split(",").filter(Boolean).every(k => Equip[k]);
    const any = el.dataset.any ? el.dataset.any.split(" ").some(k => Equip[k]) : true;
    const show = all && any;
    if (el.tagName === "OPTION") { el.hidden = !show; el.disabled = !show; }
    else el.classList.toggle("hidden", !show);
  });
  root.querySelectorAll("select").forEach(s => {
    const o = s.options[s.selectedIndex];
    if (o && o.disabled) { const first = [...s.options].find(x => !x.disabled); if (first) { s.value = first.value; s.dispatchEvent(new Event("change")); } }
  });
  const eq = $("equipLine");
  if (eq) eq.textContent = Object.keys(EQUIP_LABELS).filter(k => Equip[k]).map(k => EQUIP_LABELS[k]).join(" · ") || "aucun";
}
/* Mémorise les volets ouverts/fermés */
function persistDetails(page){
  document.querySelectorAll("details.card[id]").forEach(d => {
    const k = "open:" + page + ":" + d.id, v = store.get(k, null);
    if (v !== null) d.open = v;
    d.addEventListener("toggle", () => store.set(k, d.open));
  });
}

/* ---------------------------------------------------------------------
 * Client Buttplug minimal (spec v3), WebSocket brut
 * ------------------------------------------------------------------- */
class ButtplugClient {
  constructor(name){ this.name = name; this.ws = null; this.nextId = 1; this.pending = new Map(); this.devices = new Map(); this.pingTimer = null; this.onChange = () => {}; this.onClose = () => {}; }
  get connected(){ return !!this.ws && this.ws.readyState === WebSocket.OPEN; }
  connect(url){
    return new Promise((resolve, reject) => {
      let ws;
      try { ws = new WebSocket(url); } catch (e) { return reject(e); }
      this.ws = ws;
      ws.onmessage = e => { try { JSON.parse(e.data).forEach(m => this._handle(m)); } catch (err) { log("Message illisible : " + err.message); } };
      ws.onerror = () => reject(new Error("Connexion impossible à " + url + " (Intiface est-il lancé, serveur démarré ?)"));
      ws.onclose = () => {
        clearInterval(this.pingTimer); this.devices.clear(); Out.reset();
        reject(new Error("Intiface a fermé la connexion"));
        // une tentative qui échoue n'est pas une « connexion perdue » : seule une connexion établie le signale
        if (this.ws === ws) { this.onChange(); if (ws._opened) this.onClose(); }
      };
      ws.onopen = async () => {
        ws._opened = true;
        try {
          const info = (await this.send("RequestServerInfo", { ClientName: this.name, MessageVersion: 3 })).ServerInfo;
          this.maxPing = info.MaxPingTime || 0; this.lastPing = Date.now();
          if (info.MaxPingTime > 0) this.pingTimer = setInterval(() => this.pingIfDue(true), Math.max(200, info.MaxPingTime / 2));
          const list = await this.send("RequestDeviceList", {});
          list.DeviceList.Devices.forEach(d => this._add(d));
          resolve(info);
        } catch (err) { reject(err); }
      };
    });
  }
  send(type, body){
    if (!this.connected) return Promise.reject(new Error("Non connecté"));
    const Id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(Id, { resolve, reject });
      this.ws.send(JSON.stringify([{ [type]: { ...body, Id } }]));
      setTimeout(() => { if (this.pending.delete(Id)) reject(new Error(type + " : pas de réponse")); }, 5000);
    });
  }
  _handle(msg){
    const type = Object.keys(msg)[0], body = msg[type];
    if (body.Id && this.pending.has(body.Id)) {
      const p = this.pending.get(body.Id); this.pending.delete(body.Id);
      type === "Error" ? p.reject(new Error(body.ErrorMessage)) : p.resolve(msg);
      return;
    }
    if (type === "DeviceAdded") this._add(body);
    else if (type === "DeviceRemoved") { this.devices.delete(body.DeviceIndex); log("Appareil retiré #" + body.DeviceIndex); this.onChange(); }
    else if (type === "ScanningFinished") log("Scan terminé.");
    else if (type === "Error") log("Erreur serveur : " + body.ErrorMessage);
  }
  _add(d){
    const scal = (d.DeviceMessages && d.DeviceMessages.ScalarCmd) || [];
    const actuators = scal.map((a, i) => ({ index: i, type: a.ActuatorType, desc: a.FeatureDescriptor || "", steps: a.StepCount || 20 }));
    this.devices.set(d.DeviceIndex, { index: d.DeviceIndex, name: d.DeviceDisplayName || d.DeviceName, actuators });
    log(`Appareil ajouté : ${d.DeviceName} (${actuators.length} actionneur(s))`);
    this.onChange();
  }
  /* Ping Intiface (aussi appelé par le réveil natif quand l'écran est éteint) */
  pingIfDue(force = false){
    if (!this.connected || !this.maxPing) return;
    if (force || Date.now() - this.lastPing > this.maxPing / 2) { this.lastPing = Date.now(); this.send("Ping", {}).catch(() => {}); }
  }
  scalar(deviceIndex, scalars){ return this.send("ScalarCmd", { DeviceIndex: deviceIndex, Scalars: scalars }); }
  stopAll(){ Out.allStopped(); return this.send("StopAllDevices", {}); }
}

/* ---------------------------------------------------------------------
 * File d'envoi vers les jouets (stabilité Bluetooth / Intiface)
 *  - une seule commande en cours par appareil (on attend la réponse)
 *  - au moins 200 ms entre deux commandes ; seule la dernière valeur compte
 *  - rien n'est envoyé si le cran réel du moteur ne change pas
 *  - un arrêt (0) passe en priorité
 * ------------------------------------------------------------------- */
const Out = {
  q: new Map(), GAP: 200, errAt: 0, count: 0,
  _dev(di){ let d = this.q.get(di); if (!d) { d = { want: new Map(), sent: new Map(), busy: false, last: 0, timer: null }; this.q.set(di, d); } return d; },
  set(di, ai, v, type){ this._dev(di).want.set(ai, { v, type }); this.flush(di); },
  reset(){ for (const d of this.q.values()) clearTimeout(d.timer); this.q.clear(); },
  allStopped(){ for (const d of this.q.values()) { for (const [ai, w] of d.want) { w.v = 0; d.sent.set(ai, 0); } } },
  flush(di){
    const d = this.q.get(di), bp = App.bp; if (!d || !bp || !bp.connected) return;
    const changed = [...d.want].filter(([ai, w]) => d.sent.get(ai) !== w.v);
    if (!changed.length) return;
    const stopping = changed.every(([, w]) => w.v === 0), now = Date.now();
    if (d.busy && !(stopping && now - d.last > 800)) return;     // un arrêt ne reste jamais bloqué plus de 0,8 s
    const wait = d.last + this.GAP - now;
    if (wait > 0 && !stopping) { if (!d.timer) d.timer = setTimeout(() => { d.timer = null; this.flush(di); }, wait); return; }
    d.busy = true; d.last = now; this.count++;
    const scalars = changed.map(([ai, w]) => ({ Index: ai, Scalar: w.v, ActuatorType: w.type }));
    bp.scalar(di, scalars).then(
      () => changed.forEach(([ai, w]) => d.sent.set(ai, w.v)),
      e => { changed.forEach(([ai]) => d.sent.delete(ai)); d.last = Date.now() + 500; this.err(e); }
    ).finally(() => { d.busy = false; this.flush(di); });
  },
  err(e){ if (Date.now() - this.errAt > 5000) { this.errAt = Date.now(); log("⚠ Envoi au jouet échoué : " + e.message); } }
};

/* ---------------------------------------------------------------------
 * Application : état partagé, rôles, sorties, coque d'interface
 * ------------------------------------------------------------------- */
const App = {
  bp: null,
  /* la séance en cours est-elle déjà gagnée ? (défi atteint, réussite hors carrière, mission validée, appli qui le signale) */
  wonAt: 0,
  isWon(){
    if (!this.armed) return false;
    const t0 = (typeof Stats !== "undefined" && Stats.cur && Stats.cur.t) || this.armedAt || 0;
    if (this.wonAt && this.wonAt >= t0) return true;
    try {
      if (typeof Game !== "undefined") {
        if (Game.run && (Game.run.reached || Game.run.won)) return true;
        if (Game.last && Game.last.ok && Game.last.at >= t0) return true;
      }
      if (typeof MissionRun !== "undefined" && MissionRun.wonAt >= t0 && MissionRun.wonAt) return true;
    } catch {}
    return false;
  },
  roles: {},             // "devIndex:actIndex" -> { role: none|vib|stim, max }
  _armed: false, armedAt: 0,
  get armed(){ return this._armed; },
  set armed(v){ v = !!v; if (v && !this._armed) { this.armedAt = Date.now(); this._wonLog = false; } this._armed = v; },
  cap: { vib: () => 100, stim: () => 0 },
  last: { vib: -1, stim: -1 },
  emergencyStop: () => {},
  allowBackground: false,  // true : la session continue écran éteint (mode Sortie, Denial sans caméra)
  suspended: false,        // écran verrouillé avec liaison partenaire : programme auto en pause, télécommande active
  onDisconnect: () => {},
  wakeLock: null,
};

/* Rôles mémorisés par nom d'appareil (partagés entre les 3 modes) */
const ROLE_KEY = "bpRoles";
function roleMemKey(dev, act){ return dev.name + "#" + act.index + "#" + act.type; }

function renderDevices(labels){
  const box = $("devices"); if (!box) return;
  const bp = App.bp;
  if (!bp.devices.size) { box.innerHTML = '<p class="muted">Aucun appareil.</p>'; return; }
  const mem = store.get(ROLE_KEY, {});
  box.innerHTML = "";
  for (const d of bp.devices.values()) {
    const el = document.createElement("div"); el.className = "dev";
    const title = document.createElement("b"); title.textContent = d.name + " "; const idx = document.createElement("span"); idx.className = "muted"; idx.textContent = "#" + d.index; title.appendChild(idx); el.appendChild(title);
    if (!d.actuators.length) { const s = document.createElement("span"); s.className = "muted"; s.textContent = "Pas d'actionneur scalaire (non pilotable ici)."; el.appendChild(s); }
    d.actuators.forEach(a => {
      const key = d.index + ":" + a.index, mk = roleMemKey(d, a);
      if (!App.roles[key]) App.roles[key] = mem[mk] ? { ...mem[mk] } : { role: a.type === "Vibrate" ? "vib" : "none", max: 100 };
      const r = App.roles[key];
      const line = document.createElement("label");
      const name = document.createElement("span"); name.textContent = `${a.type}${a.desc ? " · " + a.desc : ""} [${a.index}]`;
      const ctl = document.createElement("span");
      ctl.innerHTML = `<select class="roleSel"><option value="none">Ignorer</option>${Equip.vib ? `<option value="vib">${labels.vib}</option>` : ""}${Equip.stim && labels.stim ? `<option value="stim">${labels.stim}</option>` : ""}</select> max <input type="number" min="0" max="100" class="maxIn" style="width:70px">%`;
      const sel = ctl.querySelector("select"), mx = ctl.querySelector("input");
      sel.value = [...sel.options].some(o => o.value === r.role) ? r.role : "none"; mx.value = r.max;
      sel.onchange = () => { r.role = sel.value; saveRole(mk, r); sendLevel("vib", 0, true); sendLevel("stim", 0, true); log(`Actionneur ${d.name} [${a.index}] → ${sel.value}`); };
      mx.onchange = () => { r.max = clamp(+mx.value, 0, 100); mx.value = r.max; saveRole(mk, r); };
      line.appendChild(name); line.appendChild(ctl); el.appendChild(line);
    });
    box.appendChild(el);
  }
}
function saveRole(mk, r){ const mem = store.get(ROLE_KEY, {}); mem[mk] = { role: r.role, max: r.max }; store.set(ROLE_KEY, mem); }

/* Envoie un niveau (0–100) à tous les actionneurs d'un rôle, avec plafonds */
/* ---------------------------------------------------------------------
 * Plafond de shock unique (profil) : aucune appli ni aucun partenaire ne le dépasse.
 * En Master/Sub, c'est le Maître qui le fixe (mémorisé pour ce couplage).
 * ------------------------------------------------------------------- */
const StimCap = {
  own(){ this.migrate(); return clamp(Math.round(+store.get("stimCapAll", 20)) || 0, 0, 100); },
  setOwn(v){ store.set("stimCapAll", clamp(Math.round(+v) || 0, 0, 100)); this.sync(); },
  msKey(){ return typeof Partner !== "undefined" && Partner.cfg && Partner.cfg.code ? "bpMsCap:" + Partner.cfg.code : null; },
  ms(){
    if (typeof Partner === "undefined" || !Partner.ms) return null;
    const k = this.msKey(), v = k ? store.get(k, null) : null;
    return v == null ? null : clamp(Math.round(+v) || 0, 0, 100);
  },
  get(){ const m = this.ms(); return m != null ? m : this.own(); },
  imposed(){ return this.ms() != null; },
  /* première fois : reprend le plus bas des plafonds réglés dans les applis (le plus prudent) */
  migrate(){
    if (store.get("stimCapAll", null) != null) return;
    let lo = null;
    for (const k of Profiles.keys()) {
      const c = store.get(k, null);
      if (c && typeof c === "object" && c.maxStim != null && +c.maxStim > 0) lo = lo == null ? +c.maxStim : Math.min(lo, +c.maxStim);
    }
    store.set("stimCapAll", lo == null ? 20 : clamp(Math.round(lo), 1, 100));
  },
  /* l'ancien réglage « Plafond shock » de chaque appli suit le plafond global, masqué */
  sync(){
    const e = $("maxStim"); if (!e) return;
    const v = String(this.get()); if (e.value !== v) e.value = v;
    e.disabled = true;
    const l = e.closest("label.f");
    if (l && !l.classList.contains("hidden")) l.classList.add("hidden");
    if (l && !l.nextElementSibling?.classList?.contains("capNote")) {
      const n = document.createElement("p"); n.className = "muted capNote"; l.after(n);
    }
    const n = l && l.nextElementSibling;
    if (n && n.classList.contains("capNote")) n.textContent = `⚡ Plafond de shock : ${v} %` + (this.imposed() ? " (fixé par ton Maître)" : " (réglé dans Moi › Mon équipement, pour toutes les applis)");
  },
};

function sendLevel(role, pct, force = false, opts = {}){
  // Vibration imposée par le partenaire (télécommande)
  let fromMaster = !!opts.master, fromPartner = !!opts.partner;
  if (role === "vib" && typeof Partner !== "undefined") { const o = Partner.vibOverride(); if (o != null) { pct = o; fromMaster = Partner.ms; fromPartner = true; } }
  if (App.suspended && !fromPartner) pct = 0;     // écran verrouillé : seul le partenaire pilote
  // Mode Master/Sub : le plafond du mode ne s'applique pas aux commandes du partenaire
  // (le « max % » de chaque appareil, réglé dans Appareils, reste toujours appliqué)
  // défi déjà gagné (objectif, score, mission…) : bouger ou enfreindre une règle ensuite ne coûte plus rien.
  // Seuls le Maître (télécommande) et les punitions de mission restent possibles.
  if (role === "stim" && pct > 0 && !fromPartner && !opts.act && App.isWon()) {
    if (!App._wonLog) { App._wonLog = true; log("🏆 Défi déjà gagné : plus aucun shock automatique pour cette séance."); }
    pct = 0;
  }
  const cap = role === "stim" ? StimCap.get() : fromMaster ? 100 : App.cap[role]();
  pct = App.armed || opts.act ? clamp(pct, 0, clamp(cap, 0, 100)) : 0;     // opts.act : récompense / punition d'une mission
  if (!force && Math.abs(pct - App.last[role]) < 1) return pct;
  App.last[role] = pct;
  if (role === "stim") Coyote.set(Equip.stim ? pct : 0);   // DG-LAB Coyote 3.0 en Bluetooth direct (s'il est connecté)
  const bp = App.bp;
  if (!bp || !bp.connected) return pct;
  if (!Equip[role]) return 0;   // équipement non sélectionné : jamais d'envoi
  for (const [key, r] of Object.entries(App.roles)) {
    if (r.role !== role) continue;
    const [di, ai] = key.split(":").map(Number);
    const dev = bp.devices.get(di); if (!dev || !dev.actuators[ai]) continue;
    const act = dev.actuators[ai], steps = act.steps || 20, v = clamp(pct * r.max / 10000, 0, 1);
    // stim : arrondi vers le bas (jamais au-dessus du plafond) ; vibration : au plus proche
    const q = (role === "stim" ? Math.floor(v * steps + 1e-9) : Math.round(v * steps)) / steps;
    Out.set(di, ai, q, act.type);
  }
  return pct;
}

/* Écran toujours allumé pendant une session (l'APK le fait déjà nativement) */
async function keepAwake(on){
  try {
    if (on && !App.wakeLock && navigator.wakeLock) { App.wakeLock = await navigator.wakeLock.request("screen"); App.wakeLock.addEventListener("release", () => { App.wakeLock = null; }); }
    else if (!on && App.wakeLock) { await App.wakeLock.release(); App.wakeLock = null; }
  } catch {}
}

/* Volet « Appareils » injecté dans <details id="conn"> + câblage en-tête et barre d'actions */
/* ---------------------------------------------------------------------
 * HUD : le monitoring du haut résumé en petits widgets « verre »
 * (icône + chiffre + mini-courbe), construits automatiquement à partir
 * des jauges (.stat) et indicateurs (.kpis) de chaque appli.
 * Toucher le HUD (ou ▾) affiche le panneau complet.
 * Vue caméra plein écran : bouton ⛶ sur chaque caméra, HUD par-dessus.
 * ------------------------------------------------------------------- */
const HUD_ICONS = [[/excit/i, "🔥"], [/agit/i, "🏃"], [/vib/i, "〰️"], [/shock|stim/i, "⚡"], [/cœur|cardio|bpm|fc\b/i, "❤️"], [/profond/i, "📏"], [/maintien|tenue|temps|durée/i, "⏱️"],
  [/écart|ressembl|dérive/i, "🎯"], [/brusque|tremb/i, "💥"], [/regard/i, "👁️"], [/ahegao|score|crédit/i, "⭐"], [/distance|proche/i, "📍"], [/bruit|son/i, "🔊"], [/mouv|activ/i, "🏃"]];
const HUD_COLORS = { vibC: "var(--vib)", stimC: "var(--stim)", accC: "var(--acc)", warnC: "var(--warn)" };
const Hud = {
  items: [], el: null, name: "",
  init(name){
    const top = document.querySelector(".top"), hdr = top && top.querySelector("header"), dock = top && top.querySelector(".dock");
    if (!hdr || !dock || $("hud")) return;
    this.name = name; this.dock = dock;
    const h = document.createElement("div"); h.id = "hud"; this.el = h;
    h.innerHTML = `<div class="hudBan" id="hudBan"></div><div class="hudRow" id="hudRow"></div>`;
    top.insertBefore(h, dock);
    // bouton ▾ / ▴ : panneau complet
    const b = document.createElement("button"); b.id = "dockBtn"; b.className = "icon"; b.title = "Monitoring détaillé";
    hdr.insertBefore(b, $("connState"));
    const k = "dockFull:" + name;
    this.setFull = on => { document.body.classList.toggle("dockFull", on); b.textContent = on ? "▴" : "▾"; store.set(k, on); };
    b.onclick = () => this.setFull(!document.body.classList.contains("dockFull"));
    h.onclick = e => { if (!e.target.closest("button")) this.setFull(!document.body.classList.contains("dockFull")); };
    this.setFull(store.get(k, false));
    this.build(); this.tick(); setInterval(() => { this.tick(); this.armWatch(); }, 300);
    if ($("menuBtn")) { $("menuBtn").innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`; $("menuBtn").setAttribute("aria-label", "Retour au menu"); $("menuBtn").classList.add("back"); }   // icône dessinée : un caractère « ‹ » dépasse du bouton selon la police
    this.cams();
  },
  build(){
    const row = $("hudRow"); row.innerHTML = ""; this.items = [];
    this.dock.querySelectorAll(".stat").forEach(st => {
      const sp = st.querySelectorAll(":scope>span"), bar = st.querySelector(".meter>div");
      if (sp.length < 2 || !bar) return;
      const lab = sp[0].textContent.trim(), ic = (HUD_ICONS.find(([re]) => re.test(lab)) || [0, "•"])[1];
      const col = HUD_COLORS[[...bar.classList].find(c => HUD_COLORS[c])] || "var(--acc)";
      const w = document.createElement("div"); w.className = "hw"; w.style.setProperty("--c", col); w.title = lab;
      w.innerHTML = `<small class="hl">${lab.replace(/</g, "&lt;")}</small><i>${ic}</i><span class="hv"></span><canvas width="120" height="36"></canvas>`;
      row.appendChild(w); this.items.push({ kind: "s", src: st, val: sp[sp.length - 1], bar, w, cv: w.querySelector("canvas"), hist: [], col });
    });
    this.dock.querySelectorAll(".kpis>div").forEach(d => {
      const b = d.querySelector("b"); if (!b) return;
      const lab = d.firstChild && d.firstChild.nodeType === 3 ? d.firstChild.textContent.trim() : "";
      const w = document.createElement("div"); w.className = "hw kp";
      w.innerHTML = `<span class="hv"></span><small>${lab.replace(/</g, "&lt;")}</small>`;
      row.appendChild(w); this.items.push({ kind: "k", src: d, val: b, w });
    });
    // rien à résumer : on garde le panneau complet
    document.body.classList.toggle("noHud", !this.items.length);
  },
  tick(){
    const ban = this.dock.querySelector(".banner"); $("hudBan").textContent = ban ? ban.textContent.trim() : "";
    for (const it of this.items) {
      const vis = !it.src.closest(".hidden") && getComputedStyle(it.src).display !== "none";
      it.w.classList.toggle("hidden", !vis); if (!vis) continue;
      it.w.querySelector(".hv").textContent = it.val.textContent.trim();
      if (it.kind !== "s") continue;
      const v = parseFloat(it.bar.style.width) || 0; it.hist.push(v); if (it.hist.length > 40) it.hist.shift();
      const c = it.cv.getContext("2d"), W = it.cv.width, H = it.cv.height, n = it.hist.length;
      c.clearRect(0, 0, W, H); if (n < 2) continue;
      const css = getComputedStyle(it.w).getPropertyValue("--c").trim(), col = css.startsWith("var(") ? getComputedStyle(document.documentElement).getPropertyValue(css.slice(4, -1)).trim() : css;
      c.beginPath(); it.hist.forEach((y, i) => { const X = i / 39 * W, Y = H - 3 - y / 100 * (H - 6); i ? c.lineTo(X, Y) : c.moveTo(X, Y); });
      c.strokeStyle = col || "#C9A46A"; c.lineWidth = 2.5; c.lineJoin = "round"; c.stroke();
      c.lineTo((n - 1) / 39 * W, H); c.lineTo(0, H); c.closePath(); c.globalAlpha = .18; c.fillStyle = col || "#C9A46A"; c.fill(); c.globalAlpha = 1;
    }
  },
  /* cadre caméra vide : un gros bouton « Démarrer la caméra » à la place du rectangle noir */
  camPh(){
    const v = $("video"), btn = $("camBtn"); if (!v || !btn || $("camPh")) return;
    let host = v.closest(".camWrap");
    // pas de cadre caméra (Denial) : on en crée un autour de la vidéo, sinon la zone « Démarrer » recouvre le choix de caméra
    if (!host) { host = document.createElement("div"); host.className = "camWrap"; v.parentNode.insertBefore(host, v); host.appendChild(v); }
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    const ph = document.createElement("button"); ph.type = "button"; ph.id = "camPh"; ph.className = "camPh";
    ph.innerHTML = `<span class="cpIc">📷</span><b>Démarrer la caméra</b><small>L'image reste sur ton appareil</small>`;
    ph.onclick = e => { e.stopPropagation(); btn.click(); };
    host.appendChild(ph);
    const sync = () => { const on = !!v.srcObject; ph.classList.toggle("hidden", on); host.classList.toggle("camEmpty", !on); btn.classList.toggle("camIdle", !on); };   // un seul bouton pour démarrer : la zone caméra
    sync(); setInterval(sync, 400);
    this.camGuard(v);
  },
  /* Aperçu caméra figé ou noir alors que la caméra tourne (vu sur Android pendant le partage à la télécommande) :
   * relance la lecture, puis rebranche le flux si plus aucune image n'arrive. */
  camGuard(v){
    let lastF = Date.now(), lastT = -1, kicks = 0;
    const onF = () => { lastF = Date.now(); if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(onF); };
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(onF);
    setInterval(() => {
      const s = v.srcObject, live = s && s.getVideoTracks && s.getVideoTracks().some(t => t.readyState === "live" && t.enabled);
      const r = v.getBoundingClientRect(), shown = v.offsetParent !== null && r.width > 20 && r.bottom > 0 && r.top < innerHeight;
      if (!live || !shown || document.visibilityState === "hidden") { lastF = Date.now(); kicks = 0; return; }
      if (!v.requestVideoFrameCallback) { if (v.currentTime !== lastT) { lastT = v.currentTime; lastF = Date.now(); } }
      if (v.paused) { v.play().catch(() => {}); return; }
      if (Date.now() - lastF > 2500 && kicks < 5) {
        kicks++; lastF = Date.now();
        v.srcObject = null; v.srcObject = s; v.play().catch(() => {});
        if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(onF);
        console.warn("aperçu caméra figé : flux rebranché");
      } else if (Date.now() - lastF < 1500) kicks = 0;
    }, 1000);
  },
  /* vue caméra plein écran (la vidéo garde ses proportions : les dessins de l'IA restent alignés) */
  cams(){
    this.camPh();
    if ($("camViewBtn")) return;   // Eye Contact a sa propre vue caméra
    document.querySelectorAll(".camWrap").forEach(w => {
      const b = document.createElement("button"); b.className = "camMaxBtn"; b.title = "Plein écran"; b.textContent = "⛶";
      b.onclick = e => { e.stopPropagation(); this.camMax(w, !w.classList.contains("max")); };
      w.appendChild(b);
    });
    window.addEventListener("resize", () => { const w = document.querySelector(".camWrap.max"); if (w) this.fit(w); });
  },
  fit(w){
    const v = w.querySelector("video"), ar = v && v.videoWidth ? v.videoWidth / v.videoHeight : 4 / 3, W = innerWidth, H = innerHeight;
    const ww = Math.min(W, H * ar), hh = ww / ar;
    Object.assign(w.style, { width: ww + "px", height: hh + "px", left: (W - ww) / 2 + "px", top: (H - hh) / 2 + "px" });
  },
  /* boutons utiles repris dans la vue plein écran (ils déclenchent les vrais boutons de l'appli) */
  CAM_ACTIONS: { deep: ["cal0", "cal1"], motion: ["recBtn", "practiceBtn"] },
  camActs(on){
    let bar = $("camActs");
    if (!on) { if (bar) bar.remove(); clearInterval(this._actT); return; }
    const key = typeof AppTabs !== "undefined" && AppTabs.key, ids = (this.CAM_ACTIONS[key] || []).filter(id => $(id));
    if (!ids.length) return;
    if (!bar) { bar = document.createElement("div"); bar.id = "camActs"; document.body.appendChild(bar); }
    bar.innerHTML = ""; const px = ids.map(id => { const b = document.createElement("button"); b.onclick = e => { e.stopPropagation(); $(id).click(); }; bar.appendChild(b); return [b, $(id)]; });
    const sync = () => px.forEach(([b, o]) => { b.textContent = o.textContent.trim(); b.disabled = o.disabled; b.className = o.className;
      b.classList.toggle("hidden", !!o.closest(".hidden, .awayHidden")); });
    sync(); clearInterval(this._actT); this._actT = setInterval(sync, 300);
  },
  camMax(w, on){
    this.camActs(on);
    const b = w._maxBtn || (w._maxBtn = w.querySelector(".camMaxBtn"));
    w.classList.toggle("max", on); document.body.classList.toggle("camMax", on);
    // le bouton ✕ sort du cadre caméra : sinon le bandeau du haut (au-dessus) captait le toucher
    b.textContent = on ? "✕" : "⛶"; b.title = on ? "Quitter le plein écran" : "Plein écran";
    b.classList.toggle("out", on); (on ? document.body : w).appendChild(b);
    VidMirror.set(w.querySelector("video"), w, on, "cover");
    if (on) { this.fit(w); nativeCall("immersive", true, false); }
    else { this.autoCam = false; ["width", "height", "left", "top"].forEach(k => w.style[k] = ""); nativeCall("immersive", false, false); }
  },
  /* à l'armement : caméra en plein écran si elle tourne ; au désarmement, on en sort */
  autoCam: false, wasArmed: false,
  armWatch(){
    const a = !!(typeof App !== "undefined" && App.armed);
    if (a === this.wasArmed) return; this.wasArmed = a;
    if (!store.get("camAutoMax", true)) return;
    const live = v => v && v.srcObject && v.offsetParent !== null && v.readyState >= 2;
    if (typeof window.camView === "function" && $("camViewBtn")) {   // Eye Contact
      const full = document.body.classList.contains("camFull");
      if (a && !full && live($("video"))) { camView(true); this.autoCam = true; }
      else if (!a && full && this.autoCam) { camView(false); this.autoCam = false; }
      return;
    }
    const cur = document.querySelector(".camWrap.max");
    if (a && !cur) {
      const w = [...document.querySelectorAll(".camWrap")].find(w => live(w.querySelector("video")));
      if (w && (w._maxBtn || w.querySelector(".camMaxBtn"))) { this.camMax(w, true); this.autoCam = true; }
    } else if (!a && cur && this.autoCam) this.camMax(cur, false);
  },
};

/* ---------------------------------------------------------------------
 * Onglets de chaque appli : 🎮 Jeu (l'écran de jeu, sans défiler),
 * ⚙️ Réglages (paramètres, Intiface, journal), 🏆 Carrière.
 * ------------------------------------------------------------------- */
/* description de chaque appli (reprise du menu), affichée dans ❓ Aide */
const APP_DESC = {"motion": "<b>Tenir la position</b> : enregistre une posture puis tiens-la. Des anneaux montrent la marge de chaque articulation ; tenue → vibration croissante, posture perdue → shock et temps de pénalité. Difficulté, zones surveillées, rounds à l'aveugle et shocks surprise en option. L'autre mode, <b>Faire les positions</b>, enchaîne des poses imposées.", "deep": "Profondeur mesurée (bouche suivie par l'IA, gode coloré ou repère), compteur de 100 %, guide de rythme, consignes vocales, séries et pauses respiration imposées. Aussi sur ton/ta partenaire.", "denial": "Montée progressive, détection de l'approche, edges, fin autorisée ou refusée.", "public": "Taquineries discrètes en public : montée lente, plafond anti-bruit, selon que tu marches, es assis·e ou en transport. Fonctionne écran éteint.", "seek": "Chasse au trésor GPS : dessine une zone sur la carte, un trésor y est caché, les vibrations te guident. Creuse au bon endroit avant d'épuiser tes jetons. Fonctionne écran éteint.", "making": "<b>Faire les positions</b> : une pose est annoncée (garde-à-vous, Nadu, à genoux, table…) : prends-la à temps et tiens-la. L'IA de la caméra juge la ressemblance : vibration si c'est bien, shock si tu t'en éloignes. L'autre mode, <b>Tenir la position</b>, te fait garder une seule posture.", "tribute": "Garde le doigt sur l'écran pendant une série de shocks croissants pour gagner des crédits de plaisir. Ton Maître les dépense en vibrations… quand il le décide.", "eyes": "Regarde la caméra sans détourner les yeux : la vibration monte tant que le regard tient, un shock part dès que tu fuis ou fermes les yeux. Mode Trance : une voix te dicte des phrases à répéter à voix haute, bien répétées → vibration, ratées → shock.", "deck": "Le Maître prépare des cartes cachées (immobilité, shocks, vagues, tease…). Un seul bouton : « Je me soumets ». Abandonner = pénalité de brat.", "mind": "Master Mind (vert, orange, rouge), Simon sous vibration, séquence dictée à l'oreille : chaque erreur se paie, chaque série est récompensée.", "ahegao": "L'IA de la caméra reconnaît ta tête d'ahegao : vibration tant que tu la fais, shock si tu ne la fais plus depuis trop longtemps."};
/* Posture Trainer : un seul jeu, deux modes (deux écrans) — Tenir la position · Faire les positions */
const PostureMode = {
  MODES: [["motion", "🧍 Tenir la pose"], ["making", "🧎 Faire les poses"]],
  mount(key, into){
    if (!into || $("postMode")) return;
    store.set("postureMode", key);
    const d = document.createElement("div"); d.id = "postMode"; d.className = "postSeg keep";
    d.innerHTML = this.MODES.map(([k, t]) => `<button data-k="${k}" class="${k === key ? "sel" : ""}">${t}</button>`).join("");
    into.insertBefore(d, into.firstChild);
    d.addEventListener("click", e => { const b = e.target.closest("button"); if (!b || b.dataset.k === key) return;
      App.emergencyStop(); store.set("postureMode", b.dataset.k);
      if (typeof Partner !== "undefined") Partner.nav();
      setTimeout(() => { location.href = MODE_PAGES[b.dataset.k]; }, 200); });
  },
};
const PLAY_SECTIONS = { motion: ["secReport", "secDetect"], deep: ["secMeasure"], denial: ["secSensors"], public: ["secSensors"], seek: ["secResult", "secMap"],
  making: ["secCam"], tribute: ["secPlay"], eyes: ["secTrance", "secDetect"], deck: ["secPlay"], mind: ["secPlay"], ahegao: ["secDetect"] };
const STAGE_SECTIONS = { motion: "secDetect", seek: "secMap", eyes: () => (($("gMode") || {}).value === "trance" ? "secTrance" : "secDetect") };
/* Réglages rapides : l'essentiel de chaque appli, en double des vrais réglages (mêmes valeurs, synchronisés) */
const QUICK = {
  motion: ["holdGoal:Durée à tenir (s)", "stillThr:Tolérance (%)", "vibOnMove:Si la posture est perdue", "maxVib"],
  making: ["nRounds:Nombre de poses", "holdS", "thr", "maxVib"],
  deep: ["workS", "sets", "vibDepth", "maxVib"],
  denial: ["edgeGoal", "rampS", "vibMax", "stimOn:Shock à chaque edge"],
  public: ["capQuiet", "heatMin", "softOnly", "sessionMax", "maxVib"],
  seek: ["zoneR", "nTre", "tokens", "timeMin"],
  tribute: ["tribS", "stimStart", "stimEnd", "reward"],
  eyes: ["grace", "vibTop", "stimLvl", "maxVib"],
  deck: ["rndN", "rndMax", "penLvl", "maxVib"],
  mind: ["rounds", "rewTop", "punLvl", "maxVib"],
  ahegao: ["thr", "graceS", "vibOn", "maxVib"],
};
const QuickSet = {
  rows: [],
  build(key){
    const ids = (QUICK[key] || []).map(x => x.split(":")).filter(([id]) => $(id) && $(id).closest("label.f"));
    if (!ids.length) return null;
    const d = document.createElement("details"); d.className = "card"; d.id = "secQuick"; d.open = true; d.dataset.tab = "cfg";
    d.innerHTML = `<summary>⚡ Réglages rapides</summary><div class="body"></div>`;
    const body = d.lastChild;
    for (const [id, short] of ids) {
      const o = $(id), lab = o.closest("label.f"), row = document.createElement("label"); row.className = "f";
      const sp = document.createElement("span"); sp.textContent = short || ((lab.querySelector(":scope>span") || {}).textContent || id).trim();
      const c = o.cloneNode(true); c.id = "q_" + id; c.removeAttribute("name");
      if (o.type === "checkbox") c.checked = o.checked; else c.value = o.value;
      const push = () => {
        if (o.type === "checkbox") o.checked = c.checked; else o.value = c.value;
        o.dispatchEvent(new Event("input", { bubbles: true })); o.dispatchEvent(new Event("change", { bubbles: true }));
      };
      c.addEventListener("input", push); c.addEventListener("change", push);
      row.append(sp, c); body.appendChild(row); this.rows.push({ o, c, lab, row });
    }
    const cap = document.createElement("p"); cap.className = "muted quickCap"; cap.style.margin = "8px 0 0"; body.appendChild(cap); this.cap = cap;
    setInterval(() => this.sync(), 600);
    d.querySelector("summary").addEventListener("click", e => { if (!document.body.classList.contains("console")) e.preventDefault(); });   // téléphone : toujours ouvert
    return d;
  },
  sync(){
    let any = false;
    for (const r of this.rows) {
      if (document.activeElement !== r.c) {
        if (r.o.type === "checkbox") r.c.checked = r.o.checked; else if (r.c.value !== r.o.value) r.c.value = r.o.value;
      }
      r.c.disabled = r.o.disabled; r.c.title = r.o.title;
      const hid = hiddenUp(r.lab) || r.lab.classList.contains("awayHidden");
      r.row.classList.toggle("hidden", hid); any = any || !hid;
    }
    if (this.cap) { this.cap.classList.toggle("hidden", !Equip.stim); this.cap.textContent = `⚡ Plafond de shock : ${StimCap.get()} %` + (StimCap.imposed() ? " (fixé par ton Maître)" : " (réglé dans Moi, pour toutes les applis)"); }
    if ($("secQuick")) $("secQuick").classList.toggle("hidden", !any && !Equip.stim);
  },
};
/* Mise en page des applis
 *  - PC (≥ 1000 px) : « console » en 3 colonnes : réglages à gauche (recherche, rubriques), jeu au centre,
 *    tableau de bord + réglages rapides à droite : on règle en regardant la caméra et le résultat.
 *  - Téléphone : onglet Réglages réduit à l'essentiel (réglages rapides + appareils) ; le reste derrière
 *    un seul bouton « Tous les réglages ». */
/* Interface Simple / Avancé (réglage du profil, modifiable dans Moi et dans chaque appli)
 *  - Simple : l'essentiel — réglages rapides + appareils ; tout le reste garde ses valeurs
 *    (par défaut, ou celles choisies en mode Avancé)
 *  - Avancé : toutes les rubriques, la recherche (PC) et le journal */
const UIMode = {
  get(){
    let m = store.get("uiMode", null);
    if (m == null) { m = store.get("allCfg", false) ? "adv" : "simple"; store.set("uiMode", m); }   // reprend l'ancien « Tous les réglages »
    return m === "adv" ? "adv" : "simple";
  },
  set(m){ store.set("uiMode", m === "adv" ? "adv" : "simple"); this.apply(); },
  apply(){
    const adv = this.get() === "adv";
    document.body.classList.toggle("uiAdv", adv); document.body.classList.toggle("uiSimple", !adv);
    document.querySelectorAll(".uiSeg button").forEach(b => b.classList.toggle("sel", b.dataset.m === (adv ? "adv" : "simple")));
    if (typeof Console !== "undefined" && Console.main) Console.place();
  },
  seg(){
    const d = document.createElement("div"); d.className = "uiSeg";
    d.innerHTML = `<button type="button" data-m="simple">✨ Simple</button><button type="button" data-m="adv">🛠️ Avancé</button>`;
    d.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      this.set(b.dataset.m);
      toast(b.dataset.m === "adv" ? "🛠️ Mode Avancé" : "✨ Mode Simple", b.dataset.m === "adv" ? "tous les réglages sont visibles" : "l'essentiel seulement (les autres réglages restent tels quels)");
    });
    return d;
  },
};

/* Mise en page des applis
 *  - PC (≥ 1000 px) : « console » en 3 colonnes : réglages à gauche, jeu au centre, tableau de bord à droite.
 *    Simple : à gauche Appareils + Réglages rapides + Carrière. Avancé : toutes les rubriques et la recherche,
 *    les réglages rapides passent dans le tableau de bord.
 *  - Téléphone : onglet Réglages = Simple/Avancé en tête ; Simple n'affiche que réglages rapides + appareils. */
const Console = {
  on: false, mq: matchMedia("(min-width:1000px)"),
  init(key, main){
    this.main = main;
    StimCap.sync(); setInterval(() => StimCap.sync(), 1000);
    const quick = QuickSet.build(key), conn = $("conn");
    const first = [...main.children].find(e => e.dataset.tab === "cfg") || null;
    // choix Simple / Avancé en tête des réglages (téléphone)
    const segP = UIMode.seg(); segP.id = "uiSegPhone"; segP.dataset.tab = "cfg"; main.insertBefore(segP, first);
    if (quick) main.insertBefore(quick, conn || first);
    const nAdv = [...main.children].filter(e => e.dataset.tab === "cfg" && e !== quick && e !== conn && e !== segP).length;
    const more = document.createElement("button"); more.id = "allCfgBtn"; more.dataset.tab = "cfg"; more.type = "button";
    more.textContent = `🛠️ Plus de réglages (${nAdv})`;
    more.onclick = () => { UIMode.set("adv"); toast("🛠️ Mode Avancé", "tous les réglages sont visibles"); };
    main.insertBefore(more, conn ? conn.nextSibling : quick ? quick.nextSibling : null);
    this.order = [...main.children];
    // colonne des réglages (PC)
    const col = document.createElement("aside"); col.id = "cfgCol";
    col.innerHTML = `<div class="cfgHead"><b>Réglages</b><small>enregistrés automatiquement</small></div>`;
    const segD = UIMode.seg(); col.appendChild(segD);
    const srch = document.createElement("input"); srch.id = "cfgSearch"; srch.type = "search"; srch.placeholder = "🔎 Chercher un réglage…"; srch.autocomplete = "off"; col.appendChild(srch);
    const note = document.createElement("p"); note.id = "simpleNote"; note.className = "muted";
    note.innerHTML = `Mode Simple : l'essentiel. Les ${nAdv} autres rubriques gardent leurs valeurs ; <a href="#" id="toAdv">tout afficher</a>.`;
    col.appendChild(note);
    document.body.insertBefore(col, main);
    $("toAdv").onclick = e => { e.preventDefault(); UIMode.set("adv"); };
    $("cfgSearch").addEventListener("input", () => this.filter($("cfgSearch").value));
    this.mq.addEventListener("change", () => this.place());
    UIMode.apply();
  },
  place(){
    const w = this.mq.matches, main = this.main, col = $("cfgCol"), quick = $("secQuick"), dock = document.querySelector(".top>.dock");
    const adv = UIMode.get() === "adv";
    this.on = w; document.body.classList.toggle("console", w);
    if (w) {
      const cfg = this.order.filter(e => e.dataset.tab === "cfg" && e !== quick && e.id !== "allCfgBtn" && e.id !== "uiSegPhone");
      const car = this.order.filter(e => e.dataset.tab === "car");
      [...cfg, ...car].forEach(e => col.appendChild(e));
      if (!this._carClosed) { car.forEach(e => { if (e.tagName === "DETAILS") e.open = false; }); this._carClosed = true; }
      if (quick) {
        if (adv && dock) dock.appendChild(quick);
        else { const c = $("conn"); c && c.parentNode === col ? c.after(quick) : col.insertBefore(quick, col.querySelector(":scope>details")); }
        quick.open = true;
      }
      if (!adv && $("cfgSearch").value) { $("cfgSearch").value = ""; this.filter(""); }
      AppTabs.set("play");
    } else {
      const sb = $("appSheet") && $("appSheet").querySelector(".asBody");
      this.order.forEach(e => (sb && e.dataset.tab !== "play" ? sb : main).appendChild(e));
      if (quick) quick.open = true;
      if (typeof AppTabs !== "undefined" && AppTabs.key) { document.body.classList.remove("console"); AppTabs.set("play"); }
    }
  },
  filter(q){
    const n = t => (t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    q = n(q.trim());
    $("cfgCol").querySelectorAll(":scope>details").forEach(sec => {
      const labs = [...sec.querySelectorAll("label.f")], title = n((sec.querySelector(":scope>summary") || {}).textContent);
      let hit = false;
      labs.forEach(l => { const m = !q || title.includes(q) || n(l.textContent).includes(q); l.classList.toggle("srchHide", !m); hit = hit || (m && !!q && !l.closest(".hidden")); });
      const show = !q || hit || title.includes(q);
      sec.classList.toggle("srchHide", !show);
      if (q && show) sec.open = true;
    });
  },
};
const AppTabs = {
  key: null, cur: "play", away: [],
  init(){
    const file = (location.pathname.split("/").pop() || "").toLowerCase();
    this.key = Object.keys(MODE_PAGES).find(k => MODE_PAGES[k] === file);
    const play = PLAY_SECTIONS[this.key], main = document.querySelector("main"), top = document.querySelector(".top");
    if (!play || !main || !top || $("appTabs")) { document.body.classList.add("fitted"); return; }
    [...main.children].forEach(el => { el.dataset.tab = play.includes(el.id) ? "play" : el.id === "secGame" ? "car" : "cfg"; });
    // les réglages rangés dans l'écran de jeu partent dans l'onglet Réglages (mêmes éléments, mêmes id)
    const groups = [], help = [];   // un menu de réglages par bloc de jeu d'origine
    play.forEach(id => { const sec = $(id), b = sec && (sec.querySelector(":scope>.body") || sec);
      if (!b) return; const moved = [];
      [...b.children].forEach(e => { if (e.matches(".keep")) return;
        if (e.matches("p.muted:not([id])")) help.push(e); else if (e.matches("label.f, #aiInfo, .toCfg")) moved.push(e); });
      b.querySelectorAll("label.f").forEach(e => { if (!moved.includes(e) && !e.closest("#selfShop, .camWrap, .keep, .toCfg") && !e.querySelector("button")) { e._home = e.parentElement; moved.push(e); this.away.push(e); } });
      if (moved.length) groups.push({ title: sec.dataset.cfgTitle || ((sec.querySelector(":scope>summary") || {}).firstChild || {}).textContent || "", moved });
    });
    const firstCfg = [...main.children].find(el => el.dataset.tab === "cfg");
    groups.forEach((g, i) => {
      const d = document.createElement("details"); d.className = "card"; d.id = i ? "secPlayCfg" + i : "secPlayCfg"; d.open = false; d.dataset.tab = "cfg";
      d.innerHTML = `<summary>${groups.length > 1 && g.title.trim() ? g.title.trim() : "🎮 Réglages du jeu"}</summary><div class="body"></div>`;
      g.moved.forEach(e => d.lastChild.appendChild(e));
      main.insertBefore(d, firstCfg || null);
    });
    // les descriptions de l'écran de jeu passent derrière un bouton ❓ Aide
    const sheet = document.createElement("div"); sheet.id = "helpSheet"; sheet.className = "hidden";
    sheet.innerHTML = `<div class="hsBox"><div class="hsHead"><b>❓ Aide · ${((document.querySelector(".top h1") || {}).firstChild || {}).textContent || "Comment jouer"}</b><button id="hsClose">✕</button></div><div class="hsBody"></div></div>`;
    if (APP_DESC[this.key]) { const p = document.createElement("p"); p.className = "hsIntro"; p.innerHTML = APP_DESC[this.key]; sheet.querySelector(".hsBody").appendChild(p); }
    help.forEach(e => sheet.querySelector(".hsBody").appendChild(e));
    document.body.appendChild(sheet);
    // une fois la page construite : 🔌 Appareils en tête des Réglages, menus repliés, descriptions dans ❓ Aide
    setTimeout(() => {
      const conn = $("conn"), cfg = () => [...main.children].filter(el => el.dataset.tab === "cfg");
      if (conn) { conn.dataset.tab = "cfg"; main.insertBefore(conn, cfg().find(el => el !== conn) || null); }
      const hb = sheet.querySelector(".hsBody");
      cfg().forEach(sec => {
        if (sec.tagName === "DETAILS") sec.open = false;
        const b = sec.querySelector(":scope>.body"); if (!b) return;
        const ps = [...b.children].filter(e => e.matches("p.muted:not([id])") && !e.matches(".keep"));
        if (!ps.length) return;
        const h = document.createElement("h4"); h.className = "hsSec";
        h.textContent = ((sec.querySelector(":scope>summary") || {}).firstChild || {}).textContent || "";
        hb.appendChild(h); ps.forEach(e => hb.appendChild(e));
      });
      Console.init(this.key, main);
      this.set("play");
    }, 0);
    sheet.addEventListener("click", e => { if (e.target === sheet || e.target.id === "hsClose") sheet.classList.add("hidden"); });
    const hasCar = !!$("secGame");
    // v2.50 : sur téléphone, Réglages et Paliers s'ouvrent dans un panneau par-dessus le jeu
    const sh = document.createElement("div"); sh.id = "appSheet"; sh.className = "hidden";
    sh.innerHTML = `<div class="asBox" role="dialog" aria-modal="true"><div class="asHead"><b id="asTitle">Réglages</b><button type="button" class="asHelp" aria-label="Aide">?</button><button type="button" class="asClose" aria-label="Fermer">✕</button></div><div class="asBody"></div></div>`;
    document.body.appendChild(sh);
    sh.addEventListener("click", e => {
      if (e.target === sh || e.target.closest(".asClose")) this.set("play");
      else if (e.target.closest(".asHelp")) sheet.classList.remove("hidden");
    });
    BackStack.push(() => { const hs = $("helpSheet"); if (this.cur === "play" || document.body.classList.contains("console") || (hs && !hs.classList.contains("hidden"))) return false; this.set("play"); return true; });
    const bar = document.createElement("div"); bar.id = "appTabs";
    bar.innerHTML = `<button data-t="play">🎮 Jeu</button><button data-t="cfg">⚙️ Réglages</button>${hasCar ? `<button data-t="car">🏆 Paliers</button>` : ""}<button class="helpBtn" title="Aide" aria-label="Aide">?</button>`;
    top.appendChild(bar); this.placeBar(); Console.mq.addEventListener("change", () => this.placeBar());
    bar.addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return;
      if (b.classList.contains("helpBtn")) sheet.classList.remove("hidden"); else this.set(b.dataset.t === this.cur && b.dataset.t !== "play" ? "play" : b.dataset.t); });
    // hauteur réelle du haut de page : l'écran de jeu s'ajuste pour tenir sans défiler
    const upd = () => { document.documentElement.style.setProperty("--topH", top.getBoundingClientRect().height + "px"); this.fit(); };
    if (window.ResizeObserver) new ResizeObserver(upd).observe(top); upd();
    this.set("play");
    // l'ajustement se fait avant l'affichage : dès qu'un bloc de jeu change de taille (contenu ajouté au
    // lancement, polices chargées…), on recalcule dans la même image, sans redimensionnement visible
    addEventListener("resize", () => this.fit()); setInterval(() => this.fit(), 700);
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => this.fit());
      main.querySelectorAll(':scope>[data-tab="play"]').forEach(sec => ro.observe(sec.querySelector(":scope>.body") || sec));
    }
    // l'écran de jeu reste masqué jusqu'à ce que sa taille finale soit posée (page chargée + polices)
    // on attend que la mise en page ne bouge plus (3 mesures identiques de suite) avant d'afficher
    let last = "", same = 0;
    const done = () => { clearInterval(chk); document.body.classList.add("fitted"); };
    const chk = setInterval(() => {
      this.fit(); const sig = main.style.zoom + "|" + document.querySelector(".top").offsetHeight + "|" + main.scrollHeight;
      same = sig === last ? same + 1 : 0; last = sig;
      if (same >= 3 && document.readyState === "complete") done();
    }, 50);
    setTimeout(done, 1500);
  },
  /* téléphone : boutons Paliers / Réglages dans l'en-tête ; PC : sous l'en-tête, comme avant */
  placeBar(){
    const bar = $("appTabs"), top = document.querySelector(".top"), hdr = top && top.querySelector("header"); if (!bar || !hdr) return;
    if (Console.mq.matches) { if (bar.parentNode !== top) top.appendChild(bar); }
    else if (bar.parentNode !== hdr) hdr.insertBefore(bar, $("dockBtn") && $("dockBtn").parentNode === hdr ? $("dockBtn") : null);
  },
  /* écran de jeu sur téléphone : tout doit tenir sans défiler.
     1) la caméra / la carte rapetisse, 2) s'il le faut encore, l'ensemble est réduit (zoom). */
  /* grand écran : la scène de jeu (caméra, carte, spirale…) prend la place, le reste se range à côté */
  layout(){
    const main = document.querySelector("main"); if (!main) return;
    const play = [...main.children].filter(e => e.dataset.tab === "play" && getComputedStyle(e).display !== "none");
    let st = STAGE_SECTIONS[this.key]; if (typeof st === "function") st = st();
    play.forEach(e => e.classList.toggle("stage", play.length === 1 || e.id === st));
  },
  fit(){
    const main = document.querySelector("main"); if (!main) return;
    this.layout();
    // un réglage sorti d'un bloc masqué (ex. options d'une autre source) reste masqué
    this.away.forEach(e => e.classList.toggle("awayHidden", !!e._home.closest(".hidden")));
    const on = innerWidth < 1000 && !document.body.classList.contains("camMax") && !document.body.classList.contains("camFull")
      && !main.querySelector("#touchPad.full, .camWrap.max");   // zone plein écran dans la page : pas de zoom
    const flex = [...document.querySelectorAll('main>[data-tab="play"] video, main>[data-tab="play"] .mapWrap')];
    // remise à zéro puis mesure dans la même image : aucun clignotement
    main.style.zoom = ""; flex.forEach(e => { e.style.maxHeight = ""; if (e.classList.contains("mapWrap")) e.style.height = ""; });
    if (!on) return;
    const se = document.scrollingElement; let over = se.scrollHeight - innerHeight;
    if (over <= 1) return;
    const f = flex.filter(e => e.offsetParent !== null && e.getBoundingClientRect().height > 100).sort((a, b) => b.getBoundingClientRect().height - a.getBoundingClientRect().height)[0];
    if (f) {
      const h = f.getBoundingClientRect().height, nh = Math.max(150, h - over);
      if (f.classList.contains("mapWrap")) f.style.height = nh + "px"; f.style.maxHeight = nh + "px";
      over = se.scrollHeight - innerHeight; if (over <= 1) return;
    }
    const mh = main.getBoundingClientRect().height, z = Math.max(.92, (mh - over) / mh);   // lisibilité : on ne réduit presque pas le texte, on fait défiler
    main.style.zoom = z.toFixed(3);
  },
  set(t){
    if (document.body.classList.contains("console")) {      // PC : réglages et carrière toujours à côté du jeu
      this.cur = "play"; document.body.dataset.apptab = "play";
      const sec = t === "car" ? $("secGame") : t === "cfg" ? $("conn") : null;
      if (sec) { sec.open = true; sec.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
      return;
    }
    this.cur = t; document.body.dataset.apptab = t; store.set("appTab:" + this.key, t);
    document.querySelectorAll("#appTabs button").forEach(b => b.classList.toggle("sel", b.dataset.t === t));
    if (t === "play") document.querySelectorAll('main>[data-tab="play"]').forEach(d => { if (d.tagName === "DETAILS") d.open = true; });
    if (t === "car" && $("secGame")) $("secGame").open = true;
    const sh = $("appSheet");
    if (sh) {
      sh.classList.toggle("hidden", t === "play"); document.body.classList.toggle("sheetOpen", t !== "play");
      $("asTitle").textContent = t === "car" ? "Paliers" : "Réglages";
      if (t !== "play") sh.querySelector(".asBody").scrollTop = 0;
    }
    this.fit();
  },
};

function initShell({ clientName, roleLabels, emergencyStop, onDisconnect, background = false }){
  App.bp = new ButtplugClient(clientName);
  App.allowBackground = background;
  nativeCall("setBackground", !!background);
  App.emergencyStop = () => { if (typeof Partner !== "undefined") Partner.cancel(); App.suspended = false; emergencyStop(); };
  App.onDisconnect = onDisconnect || (() => {});
  // monitoring : widgets compacts sur téléphone (HUD), panneau complet sur demande
  Hud.init(clientName);
  AppTabs.init();
  const conn = $("conn");
  conn.innerHTML = `<summary>🔌 Appareils <small id="connSum">non connecté</small></summary><div class="body">
    <label class="f"><span>Serveur Intiface</span><input id="wsUrl" type="text" value="ws://127.0.0.1:12345"></label>
    <label class="f"><span>Reconnexion automatique</span><input id="autoConn" type="checkbox"></label>
    <div class="row"><button id="connectBtn" class="primary">Connecter</button><button id="scanBtn">Scanner</button></div>
    <div id="devices"><p class="muted">Aucun appareil.</p></div>
    <div class="dev cyDev" id="cyRow" data-need="stim"><b>⚡ DG-LAB Coyote 3.0</b> <small class="muted">Bluetooth direct</small>
      <div class="row" style="margin:6px 0 0;align-items:center"><span style="flex:1" id="cySt">—</span><button id="cyBtn">Connecter</button></div><div id="cyList"></div></div>
    <p class="muted">Lance Intiface Central et démarre son serveur avant de connecter. Choisis le rôle de chaque actionneur : rien n'est mis en « Shock » automatiquement. Les rôles sont mémorisés pour tous les modes.<br>Équipement : <span id="equipLine"></span> (modifiable depuis le menu ☰).</p></div>`;
  // Coyote 3.0 : état + connexion depuis chaque appli (réglages complets dans le menu ☰, Mon équipement)
  Coyote.onChange(c => {
    $("cySt").textContent = c.label() + (c.on && c.a >= 0 ? ` · actuel A ${c.a} / B ${c.b}` : "");
    $("cyBtn").textContent = c.on || c.st === "wait" ? "Déconnecter" : "Connecter";
    $("cyList").innerHTML = c.listHtml();
  });
  $("cyBtn").onclick = async () => {
    try { if (Coyote.on || Coyote.st === "wait") Coyote.disconnect(); else await Coyote.connect(); }
    catch (e) { $("cySt").textContent = e.message; }
  };
  const setConn = txt => { const cs = $("connState"); cs.textContent = bp.connected ? "🔌 Jouet ✓" : "🔌 Jouet ✗"; cs.title = txt; cs.classList.toggle("on", bp.connected); $("connSum").textContent = txt; };
  $("wsUrl").value = store.get("bpUrl", "ws://127.0.0.1:12345");
  $("autoConn").checked = store.get("bpAuto", false);
  $("autoConn").onchange = () => store.set("bpAuto", $("autoConn").checked);

  const bp = App.bp;
  bp.onChange = () => renderDevices(roleLabels);
  /* Connexion avec nouvelles tentatives : Intiface n'accepte qu'un client à la fois, et
     l'ancien écran met parfois un instant à libérer sa place lors d'un changement de page. */
  let userClosed = false, retryTimer = null, tries = 0, connecting = false;
  const scheduleRetry = () => {
    clearTimeout(retryTimer);
    if (userClosed || !$("autoConn").checked) return;
    const delay = Math.min(10000, 1500 * Math.max(1, tries));
    setConn("reconnexion…");
    retryTimer = setTimeout(doConnect, delay);
  };
  bp.onClose = () => {
    App.roles = {}; setConn("déconnecté"); $("connectBtn").textContent = "Connecter";
    if ($("autoConn").checked && !userClosed) {
      // reconnexion automatique : la séance continue, les appareils sont simplement à l'arrêt en attendant
      if (App.armed) log("⚠ Connexion Intiface perdue : appareils à l'arrêt, la séance continue et la reconnexion est en cours.");
    } else {
      if (App.armed) log("⚠ Connexion Intiface perdue : session désarmée par sécurité.");
      App.onDisconnect();
    }
    if (!userClosed && !connecting) { log("Déconnecté d'Intiface."); scheduleRetry(); }
  };
  const doConnect = async () => {
    if (connecting || bp.connected) return;
    connecting = true; userClosed = false; clearTimeout(retryTimer);
    const url = $("wsUrl").value.trim(); store.set("bpUrl", url);
    setConn("connexion…");
    try {
      const info = await bp.connect(url);
      tries = 0;
      for (const k in App.last) App.last[k] = -1;   // renvoie les niveaux en cours après une reconnexion
      setConn("connecté · " + info.ServerName); $("connectBtn").textContent = "Déconnecter";
      log("Connecté à " + info.ServerName);
    } catch (e) {
      tries++;
      if (tries === 1 || tries % 5 === 0) log(e.message + ($("autoConn").checked ? " — nouvel essai automatique…" : ""));
      setConn("déconnecté");
      scheduleRetry();
    } finally { connecting = false; }
  };
  $("connectBtn").onclick = () => {
    if (bp.connected) { userClosed = true; clearTimeout(retryTimer); bp.ws.close(1000); }
    else { tries = 0; doConnect(); }
  };
  $("scanBtn").onclick = async () => {
    try { await bp.send("StartScanning", {}); log("Scan en cours…"); setTimeout(() => bp.send("StopScanning", {}).catch(() => {}), 10000); }
    catch (e) { log(e.message); }
  };
  if ($("autoConn").checked) setTimeout(doConnect, 300);   // laisse l'écran précédent libérer Intiface
  else if (!store.get("open:" + clientName + ":conn", null)) conn.open = true;
  $("connState").onclick = () => { AppTabs.key && AppTabs.set("cfg"); conn.open = true; conn.scrollIntoView({ behavior: "smooth", block: "center" }); };
  persistDetails(clientName);
  applyEquip();

  $("estop").onclick = () => App.emergencyStop();
  $("menuBtn").onclick = () => {
    App.emergencyStop();
    if (typeof Partner !== "undefined") Partner.nav();
    setTimeout(() => { location.href = "index.html"; }, 200);
  };
  document.addEventListener("keydown", e => {
    if (["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) return;
    if (e.code === "Space" || e.code === "Escape") { e.preventDefault(); App.emergencyStop(); }
  });
  document.addEventListener("visibilitychange", () => { document.hidden ? App.onHidden() : App.onVisible(); });
  window.addEventListener("pagehide", stopAllRaw);
  window.addEventListener("beforeunload", stopAllRaw);
}
/* En quittant l'écran : tout arrêter et libérer proprement la place chez Intiface */
function stopAllRaw(){
  try {
    if (App.bp && App.bp.connected) {
      App.bp.ws.send(JSON.stringify([{ StopAllDevices: { Id: 999999 } }]));
      App.bp.onClose = () => {}; App.bp.ws.close(1000);
    }
  } catch {}
}

/* Fenêtre de confirmation avec case « j'accepte » obligatoire */
/* Boîte de dialogue : check = case à cocher obligatoire (sinon OK direct) ;
   input = { value, placeholder, type, maxlength } : renvoie le texte saisi (ou null si annulé) */
/* Touche Retour d'Android (appelée par l'appli native) et Échap sur PC : ferme ce qui est ouvert par-dessus,
 * du plus haut au plus bas. Renvoie true si quelque chose a été fermé (sinon : retour normal de la page). */
/* masqué pour de vrai ? (le panneau Réglages fermé ne compte pas : ses réglages restent actifs) */
function hiddenUp(el){ const h = el && el.closest(".hidden"); return !!h && h.id !== "appSheet"; }
const BackStack = [];      // fonctions de fermeture ajoutées par les pages (renvoient true si elles ont fermé quelque chose)
function bpBack(){
  const vis = el => el && !el.classList.contains("hidden") && getComputedStyle(el).display !== "none";
  // 1) fenêtres (modales), la plus récente d'abord
  const bgs = [...document.querySelectorAll(".modalBg")].filter(vis);
  const bg = bgs[bgs.length - 1];
  if (bg) {
    const btn = bg.querySelector("#stBack") || bg.querySelector(".mno") || bg.querySelector("[data-close]") || bg.querySelector("#stClose")
      || [...bg.querySelectorAll("button")].find(b => /^(✕|×|annuler|fermer|plus tard|retour|non)$/i.test(b.textContent.trim()) || /fermer|retour/i.test(b.getAttribute("aria-label") || ""));
    if (btn) btn.click(); else bg.remove();
    return true;
  }
  // 2) panneaux propres à une page (éditeur, vidéo agrandie…)
  for (let i = BackStack.length - 1; i >= 0; i--) { try { if (BackStack[i]()) return true; } catch {} }
  // 3) aide, caméra plein écran, assistant de calibration
  const hs = $("helpSheet"); if (hs && !hs.classList.contains("hidden")) { hs.classList.add("hidden"); return true; }
  if (document.body.classList.contains("camMax") && typeof Hud !== "undefined") { const w = document.querySelector(".camWrap.max"); if (w) { Hud.camMax(w, false); Hud.autoCam = false; return true; } }
  const lv = $("lcView"); if (lv && lv.classList.contains("big")) { $("lcFull").click(); return true; }
  return false;
}
window.bpBack = bpBack;
addEventListener("keydown", e => { if (e.key === "Escape" && bpBack()) e.preventDefault(); });

function confirmDialog({ title, html = "", check, input, ok = "Confirmer", cancel = "Annuler" }){
  return new Promise(res => {
    const bg = document.createElement("div"); bg.className = "modalBg";
    bg.innerHTML = `<div class="modal"><h3></h3><div class="mbody"></div>
      ${input ? `<input class="minput" style="width:100%;margin:8px 0">` : ""}
      ${check ? `<label class="f"><span class="mchk"></span><input type="checkbox" class="mcb"></label>` : ""}
      <div class="row"><button class="mno"></button><button class="mok primary"></button></div></div>`;
    bg.querySelector("h3").textContent = title; bg.querySelector(".mbody").innerHTML = html;
    bg.querySelector(".mno").textContent = cancel; const okB = bg.querySelector(".mok"); okB.textContent = ok;
    const inp = bg.querySelector(".minput");
    if (inp) { inp.type = input.type || "text"; inp.value = input.value || ""; inp.placeholder = input.placeholder || ""; if (input.maxlength) inp.maxLength = input.maxlength; if (input.type === "password") inp.inputMode = "numeric"; }
    if (check) { bg.querySelector(".mchk").textContent = check; const cb = bg.querySelector(".mcb"); okB.disabled = true; cb.onchange = () => { okB.disabled = !cb.checked; }; }
    const close = v => { bg.remove(); res(v); };
    okB.onclick = () => close(inp ? inp.value : true); bg.querySelector(".mno").onclick = () => close(inp ? null : false);
    if (inp) inp.onkeydown = e => { if (e.key === "Enter" && !okB.disabled) okB.onclick(); };
    document.body.appendChild(bg);
    if (inp) setTimeout(() => inp.focus(), 50);
  });
}
/* Enregistrer / partager un fichier texte (sauvegarde) : feuille de partage Android ou téléchargement */
function saveTextFile(name, text, mime = "application/json"){
  if (nativeCall("shareFile", name, text, mime)) return;
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/* Bandeau temporaire en haut de l'écran */
function toast(title, text = "", color = "var(--acc)"){
  const t = document.createElement("div"); t.className = "toast"; t.style.borderLeftColor = color;
  t.textContent = title; if (text) { const s = document.createElement("small"); s.textContent = text; t.appendChild(s); }
  document.body.appendChild(t);
  setTimeout(() => t.classList.add("out"), 3500); setTimeout(() => t.remove(), 3900);
}

/* ---------------------------------------------------------------------
 * Sons (Web Audio)
 * ------------------------------------------------------------------- */
let actx = null;
function beep(freq = 880, ms = 150, times = 1){
  const s = $("sound"); if (s && !s.checked) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    for (let i = 0; i < times; i++) {
      const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * (ms / 1000 + 0.08);
      o.frequency.value = freq; g.gain.setValueAtTime(0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + ms / 1000);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + ms / 1000);
    }
  } catch {}
}

/* Motifs de vibration prêts à l'emploi (Tribute, Obedience Deck, Mind Games).
   VibFx.level(fx, ms) → intensité 0–100 au temps ms d'un effet { type, I, D (s) } */
const VIB_TYPES = { wave: "Vague", burst: "Rafale continue", tease: "Tease aléatoire", pulse: "Pulsations", ramp: "Montée progressive", heart: "Battements" };
const VibFx = {
  level(fx, ms){
    const D = Math.max(0.1, fx.D) * 1000, t = ms / D, I = fx.I;
    if (ms < 0 || ms >= D) return 0;
    switch (fx.type) {
      case "burst": return I;
      case "wave":  { const P = D / Math.max(1, Math.round(D / 12000)); return I * (0.5 - 0.5 * Math.cos(2 * Math.PI * ms / P)); }   // vagues de ~12 s
      case "ramp":  return I * t;
      case "pulse": return (ms % 1000) < 500 ? I : I * 0.15;
      case "heart": { const k = ms % 1100; return k < 140 || (k > 260 && k < 400) ? I : I * 0.1; }
      case "tease": { const k = Math.floor(ms / 700); const r = Math.abs(Math.sin(k * 12.9898 + (fx.seed || 1) * 78.233) * 43758.5453) % 1; return r > 0.45 ? I * (0.4 + 0.6 * r) : 0; }
    }
    return 0;
  },
};

/* Consignes vocales : synthèse vocale d'Android (ou du navigateur). Case « voice » de la page. */
const Speak = {
  last: {}, 
  say(text, key = text, minGap = 0){
    const v = $("voice"); if (v && !v.checked) return;
    const t = Date.now(); if (minGap && t - (this.last[key] || 0) < minGap) return;
    this.last[key] = t;
    if (nativeCall("speak", text)) return;
    try { const u = new SpeechSynthesisUtterance(text); u.lang = "fr-FR"; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch {}
  },
  /* lit une phrase quoi qu'il arrive (réglage « Annonces vocales » ignoré) et prévient quand c'est fini */
  _end: null,
  native(){ return NATIVE && window.AndroidBridge && typeof AndroidBridge.speakEx === "function"; },
  line(text, onEnd, rate = 1, vol = 1, pitch = 1){
    let done = false; const fin = () => { if (done) return; done = true; this._end = null; clearTimeout(t); onEnd && onEnd(); };
    const t = setTimeout(fin, Math.min(20000, 1200 + text.length * 85 / rate));   // filet de sécurité
    this._end = fin;
    if (this.native()) { nativeCall("speakEx", text, vol, rate, pitch, false, "line"); return; }
    if (nativeCall("speak", text)) return;
    try { const u = new SpeechSynthesisUtterance(text); u.lang = "fr-FR"; u.rate = rate; u.volume = vol; u.pitch = pitch; u.onend = u.onerror = fin; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch { fin(); }
  },
  /* murmure : très bas, lent, à la suite (sans prévenir de la fin) */
  whisper(text, vol = 0.15, rate = 0.75, pitch = 0.8){
    if (this.native()) return nativeCall("speakEx", text, vol, rate, pitch, true, "w");
    if (NATIVE) return false;   // ancienne version native : pas de volume réglable
    try { const u = new SpeechSynthesisUtterance(text); u.lang = "fr-FR"; u.rate = rate; u.volume = vol; u.pitch = pitch; speechSynthesis.speak(u); return true; } catch { return false; }
  },
  hush(){ if (this.native()) nativeCall("speakStop"); else { try { speechSynthesis.cancel(); } catch {} } },
};

/* ---------------------------------------------------------------------
 * Personnalisation des phrases selon le profil
 *  {fier|fière}  → forme masculine | féminine selon « Je suis » (non précisé : masculine)
 *  {M}           → le Maître : nom donné au Maître appairé (ou nom de son profil) en jeu Maître / Sub,
 *                  sinon « mon Maître » / « ma Maîtresse » selon « Je sers »
 * ------------------------------------------------------------------- */
const Persona = {
  gender(){ return Profiles.cur.gender || ""; },
  domF(){ return Profiles.cur.dom === "f"; },
  masterName(){
    try {
      if (typeof Masters !== "undefined" && typeof Partner !== "undefined" && Partner.cfg.enabled) {
        const m = Masters.cur, bad = ["", "maître", "maitre", "maîtresse", "moi", "profil"];
        if (m && !bad.includes(String(m.name || "").trim().toLowerCase())) return m.name.trim();
        if (m && m.peerName && !bad.includes(m.peerName.trim().toLowerCase())) return m.peerName.trim();
      }
    } catch {}
    return this.domF() ? "ma Maîtresse" : "mon Maître";
  },
  render(t){
    const f = this.gender() === "f";
    return String(t).replace(/\{([^{}|]*)\|([^{}|]*)\}/g, (_, a, b) => f ? b : a).replace(/\{M\}/g, () => this.masterName())
      .replace(/(^|[.!?]\s+)(mon|ma) (Maître|Maîtresse)/g, (_, p, d, w) => p + d[0].toUpperCase() + d.slice(1) + " " + w);
  },
};

/* ---------------------------------------------------------------------
 * « Sub » → « soumis / soumise » dans toute l'interface (version française)
 *  Le genre vient du profil de la personne concernée : le sien quand on porte,
 *  celui du partenaire quand on contrôle (SubWord.src le fournit).
 *  Les textes d'origine sont gardés : un changement de genre réécrit tout.
 * ------------------------------------------------------------------- */
const SubWord = {
  src: null, orig: new WeakMap(), out: new WeakMap(),
  who(){ let o = null; try { o = this.src && this.src(); } catch {} return o || { g: Profiles.cur.gender || "", dom: Profiles.cur.dom || "m" }; },
  fix(t){
    if (!t || !/Sub\b/.test(t)) return t;
    const { g, dom } = this.who(), f = g === "f", h = g === "h";
    const n = f ? "soumise" : h ? "soumis" : "soumis·e", M = dom === "f" ? "Maîtresse" : "Maître";
    const art = { le: f ? "la" : h ? "le" : "le/la", ton: f ? "ta" : h ? "ton" : "ton/ta", du: f ? "de la" : h ? "du" : "du/de la",
      un: f ? "une" : h ? "un" : "un·e", mon: f ? "ma" : h ? "mon" : "mon/ma", au: f ? "à la" : h ? "au" : "au/à la" };
    const cap = x => x[0].toUpperCase() + x.slice(1), K = { le: "le", la: "le", ton: "ton", ta: "ton", du: "du", une: "un", un: "un", mon: "mon", ma: "mon", au: "au" };
    return t.replace(/\bMaster\/Sub\b/g, `${M}/${n}`)
      .replace(/\b(le|la|ton|ta|du|une|un|mon|ma|au|Le|La|Ton|Ta|Du|Une|Un|Mon|Ma|Au)\s+Sub\b/g, (m, a) => { let w = art[K[a.toLowerCase()]]; if (a[0] !== a[0].toLowerCase()) w = cap(w); return w + " " + n; })
      .replace(/\bSub\b/g, (m, off, str) => /^[^A-Za-zÀ-ÿ]*$/.test(str.slice(0, off)) ? cap(n) : n);
  },
  node(t){
    const p = t.parentNode; if (!p || /^(SCRIPT|STYLE|TEXTAREA)$/.test(p.nodeName)) return;
    const v = t.nodeValue;
    if (this.out.get(t) !== v) this.orig.set(t, v);          // texte nouveau ou changé par la page
    const o = this.orig.get(t); if (!o || !/Sub\b/.test(o)) return;
    const r = this.fix(o); this.out.set(t, r); if (r !== v) t.nodeValue = r;
  },
  attrs(el){ for (const a of ["placeholder", "title"]) { const v = el.getAttribute && el.getAttribute(a); if (v && /Sub\b/.test(v)) el.setAttribute(a, this.fix(v)); } },
  walk(root){
    if (root.nodeType === 3) return this.node(root);
    if (root.nodeType !== 1 || /^(SCRIPT|STYLE|TEXTAREA)$/.test(root.nodeName)) return;
    this.attrs(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) this.node(t);
    root.querySelectorAll && root.querySelectorAll("[placeholder],[title]").forEach(e => this.attrs(e));
  },
  refresh(){ if (document.body) this.walk(document.body); },
  init(){
    this.refresh();
    new MutationObserver(ms => { for (const m of ms) { if (m.type === "characterData") this.node(m.target); else m.addedNodes.forEach(n => this.walk(n)); } })
      .observe(document.body, { childList: true, subtree: true, characterData: true });
  },
};
if (document.body) SubWord.init(); else addEventListener("DOMContentLoaded", () => SubWord.init());

/* ---------------------------------------------------------------------
 * Écoute (reconnaissance vocale) : moteur Android dans l'appli, Web Speech sur PC (Chrome / Edge)
 *  start(cb) → cb({ type: "ready" | "part" | "rms" | "result" | "error", text, alts, level, code, silent })
 *  silent = rien d'audible / rien compris (compte comme un échec) ; sinon erreur technique (ni récompense ni punition)
 * ------------------------------------------------------------------- */
const Listen = {
  cb: null, rec: null,
  native(){ return NATIVE && window.AndroidBridge && typeof AndroidBridge.listen === "function"; },
  available(){
    if (this.native()) { try { return AndroidBridge.canListen(); } catch { return true; } }
    return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  },
  emit(e){ const cb = this.cb; if (!cb) return; if (e.type === "result" || e.type === "error") this.cb = null; cb(e); },
  start(cb, lang = "fr-FR", silenceMs = 1500){
    this.stop(); this.cb = cb;
    if (this.native()) { nativeCall("listen", lang, silenceMs); return; }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return this.emit({ type: "error", code: "indisponible" });
    const r = this.rec = new SR(); let got = false;
    r.lang = lang; r.interimResults = true; r.maxAlternatives = 5; r.continuous = false;
    r.onstart = () => this.emit({ type: "ready" });
    r.onresult = ev => {
      const res = ev.results[ev.results.length - 1];
      if (!res.isFinal) return this.emit({ type: "part", text: res[0].transcript });
      got = true; this.emit({ type: "result", alts: [...res].map(a => a.transcript) });
    };
    r.onerror = ev => { got = true; const c = ev.error; this.emit({ type: "error", code: c, silent: c === "no-speech" || c === "no-match" }); };
    r.onend = () => { if (!got) this.emit({ type: "error", code: "no-speech", silent: true }); };
    try { r.start(); } catch (e) { this.emit({ type: "error", code: e.message }); }
  },
  stop(){
    this.cb = null;
    if (this.native()) nativeCall("listenStop");
    if (this.rec) { try { this.rec.abort(); } catch {} this.rec = null; }
  },
};


/* ---------------------------------------------------------------------
 * Caméra (avant/arrière) + détection de mouvement par différence d'images
 * ------------------------------------------------------------------- */
async function openCamera(video, facing = "user", w = 640, h = 480){
  const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: w }, height: { ideal: h } }, audio: false });
  video.srcObject = s; try { await video.play(); } catch {}
  return s;
}
class CamMotion {
  constructor(video){ this.video = video; this.stream = null; this.W = 80; this.H = 60; this.prev = null;
    this.c = document.createElement("canvas"); this.c.width = this.W; this.c.height = this.H; this.ctx = this.c.getContext("2d", { willReadFrequently: true }); }
  get on(){ return !!this.stream; }
  async start(facing){ this.stop(); this.stream = await openCamera(this.video, facing); }
  stop(){ if (this.stream) this.stream.getTracks().forEach(t => t.stop()); this.stream = null; this.video.srcObject = null; this.prev = null; }
  /* % de pixels qui ont changé (0–100) ou null si pas d'image */
  sample(thr = 25){
    const v = this.video;
    if (!this.stream || v.readyState < 2) return null;
    this.ctx.drawImage(v, 0, 0, this.W, this.H);
    const d = this.ctx.getImageData(0, 0, this.W, this.H).data, g = new Uint8Array(this.W * this.H);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) g[p] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    let m = 0;
    if (this.prev) { let c = 0; for (let i = 0; i < g.length; i++) if (Math.abs(g[i] - this.prev[i]) > thr) c++; m = c / g.length * 100; }
    this.prev = g; return m;
  }
}

/* ---------------------------------------------------------------------
 * Gyroscope + accéléromètre du téléphone (DeviceMotion)
 * Le téléphone est posé/attaché sur le corps (ou le lit) : toute
 * secousse ou rotation est mesurée.
 * ------------------------------------------------------------------- */
const Gyro = {
  on: false, last: 0, peakA: 0, peakR: 0, grav: null, hp: null, trS: 0, trN: 0,
  async start(){
    if (typeof DeviceMotionEvent === "undefined") throw new Error("Capteurs de mouvement indisponibles sur cet appareil.");
    if (typeof DeviceMotionEvent.requestPermission === "function") {
      const r = await DeviceMotionEvent.requestPermission(); if (r !== "granted") throw new Error("Permission capteurs refusée.");
    }
    if (!this.on) window.addEventListener("devicemotion", this._h);
    this.on = true; this.last = 0;
    setTimeout(() => { if (this.on && !this.last) log("⚠ Aucun signal du gyroscope/accéléromètre (appareil sans capteur ?)."); }, 2000);
  },
  stop(){ window.removeEventListener("devicemotion", this._h); this.on = false; this.grav = null; this.hp = null; },
  _h: e => {
    const G = Gyro; G.last = Date.now();
    const ig = e.accelerationIncludingGravity;
    if (ig && ig.x != null) {
      const v = [ig.x, ig.y, ig.z];
      G.grav = G.grav ? G.grav.map((g, i) => 0.9 * g + 0.1 * v[i]) : v;      // gravité (passe-bas)
      G.hp = v.map((x, i) => x - G.grav[i]);                                   // linéaire (passe-haut)
    }
    const la = e.acceleration && e.acceleration.x != null ? [e.acceleration.x, e.acceleration.y, e.acceleration.z] : G.hp;
    if (la) { const m = Math.hypot(la[0], la[1], la[2]); G.peakA = Math.max(G.peakA, m); G.trS += m * m; G.trN++; }
    const rr = e.rotationRate;
    if (rr && rr.alpha != null) G.peakR = Math.max(G.peakR, Math.hypot(rr.alpha, rr.beta || 0, rr.gamma || 0));
  },
  get live(){ return this.on && Date.now() - this.last < 1000; },
  /* Score 0–100 : max(accélération / accMax, rotation / rotMax) depuis le dernier appel */
  sample(accMax, rotMax){
    if (!this.live) return null;
    const s = Math.max(this.peakA / Math.max(0.05, accMax), this.peakR / Math.max(1, rotMax)) * 100;
    this.peakA = 0; this.peakR = 0;
    return clamp(s, 0, 100);
  },
  /* Tremblements : accélération linéaire efficace (m/s²) depuis le dernier appel */
  tremor(){ if (!this.live || !this.trN) return null; const r = Math.sqrt(this.trS / this.trN); this.trS = 0; this.trN = 0; return r; },
  /* Vecteur gravité normalisé (inclinaison du téléphone) */
  tilt(){
    if (!this.live || !this.grav) return null;
    const n = Math.hypot(...this.grav); return n > 1 ? this.grav.map(x => x / n) : null;
  }
};

/* ---------------------------------------------------------------------
 * Ceinture cardio BLE (service standard heart_rate 0x180D)
 * APK : pont natif Android. Navigateur : Web Bluetooth.
 * ------------------------------------------------------------------- */
const HR = {
  bpm: null, last: 0, name: null, onStatus: () => {}, onBpm: () => {},
  get live(){ return this.bpm != null && Date.now() - this.last < 5000; },
  _push(bpm){ this.bpm = bpm; this.last = Date.now(); this.onBpm(bpm); },
  _status(txt){ this.onStatus(txt); log("Cardio : " + txt); },
  async connect(){
    if (NATIVE && window.AndroidBridge.hrConnect) { window.AndroidBridge.hrConnect(); return; }
    if (!navigator.bluetooth) throw new Error("Bluetooth indisponible : utilise l'APK, ou Chrome/Edge.");
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ services: ["heart_rate"] }] });
    this._dev = dev;
    dev.addEventListener("gattserverdisconnected", () => this._webReconnect(1));
    await this._webSubscribe(dev);
  },
  /* Navigateur : reconnexion automatique à la même ceinture */
  async _webReconnect(n){
    if (this._dev !== undefined && n > 30) { this.bpm = null; this._status("perdu ⚠"); return; }
    this._status("liaison perdue, reconnexion…");
    await new Promise(r => setTimeout(r, Math.min(8000, 1000 * n)));
    try { await this._webSubscribe(this._dev); } catch { this._webReconnect(n + 1); }
  },
  async _webSubscribe(dev){
    const server = await dev.gatt.connect();
    const ch = await (await server.getPrimaryService("heart_rate")).getCharacteristic("heart_rate_measurement");
    ch.addEventListener("characteristicvaluechanged", e => {
      const v = e.target.value, flags = v.getUint8(0);
      this._push((flags & 1) ? v.getUint16(1, true) : v.getUint8(1));
    });
    await ch.startNotifications();
    this.name = dev.name; this._status("connecté · " + dev.name);
  }
};
/* ---------------------------------------------------------------------
 * DG-LAB Coyote 3.0 (e-stim 2 canaux) en Bluetooth direct, sans Intiface
 *  APK : pilote natif (Coyote.java), la liaison reste ouverte d'une appli à l'autre.
 *  Navigateur (PC, Chrome / Edge) : Web Bluetooth, à reconnecter sur chaque écran.
 * Le rôle ⚡ E-stim de toutes les applis lui est envoyé (sendLevel). Comme les applis DG-LAB, chaque canal a :
 *  - un SEUIL (début de sensation) ;
 *  - un PLAFOND (le maximum supportable, 0–200, aussi écrit dans l'appareil : même la molette ne peut pas le dépasser).
 *  x % = seuil + (35 % + 65 % × x) de l'écart seuil → plafond : un shock part toujours d'un niveau bien senti (plancher de DuoSync).
 * Sans nouvelle consigne pendant 2,5 s, l'intensité retombe à 0.
 * ------------------------------------------------------------------- */
const COYOTE_WAVES = { cont: "Continu", pulse: "Pulsé", wave: "Vagues", ramp: "Montées", tickle: "Picotements" };
const Coyote = {
  st: "off", txt: "non connecté", bat: -1, a: -1, b: -1, level: 0, fns: [],
  cfg: Object.assign({ ch: "AB", maxA: 20, maxB: 20, baseA: 10, baseB: 10, wave: "cont" }, store.get("bpCoyote", {})),
  la: 0, lb: 0, cal: false,
  get on(){ return this.st === "on"; },
  get native(){ return NATIVE && window.AndroidBridge && typeof AndroidBridge.coyoteConnect === "function"; },
  onChange(fn){ this.fns.push(fn); fn(this); },
  emit(){ this.fns.forEach(f => { try { f(this); } catch {} }); },
  save(c){
    const g = Object.assign(this.cfg, c);
    g.maxA = clamp(Math.round(+g.maxA || 0), 0, 200); g.maxB = clamp(Math.round(+g.maxB || 0), 0, 200);
    g.baseA = clamp(Math.round(+g.baseA || 0), 0, Math.max(0, g.maxA - 1)); g.baseB = clamp(Math.round(+g.baseB || 0), 0, Math.max(0, g.maxB - 1));
    store.set("bpCoyote", g); this.apply(); this.emit();
  },
  /* plafonds écrits dans l'appareil : 200 pendant la calibration (on cherche justement le maximum) */
  lim(){ const c = this.cfg; return this.cal ? [200, 200] : [c.maxA, c.maxB]; },
  /* intensité réelle (0–200) d'un canal pour x %.
     Comme DuoSync (plancher 35 %) : un shock part toujours d'au moins 35 % de la plage seuil → maximum.
     Sans ce plancher, les intensités par défaut des applis (12–15 %) tombaient juste au seuil : à peine senties. */
  FLOOR: .35,
  strength(pct, ch){
    const c = this.cfg, mx = ch === "B" ? c.maxB : c.maxA, b = Math.min(ch === "B" ? c.baseB : c.baseA, mx);
    pct = clamp(+pct || 0, 0, 100); if (pct <= 0 || mx <= 0) return 0;
    return Math.max(1, Math.round(b + (mx - b) * (this.FLOOR + (1 - this.FLOOR) * pct / 100)));
  },
  apply(){
    const c = this.cfg, ua = c.ch !== "B", ub = c.ch !== "A", [la, lb] = this.lim();
    if (this.native) nativeCall("coyoteConfig", la, lb, ua, ub, c.wave);
    else if (this.w && this.w.ready) this._webLimits();
  },
  async connect(){
    if (this.native) { this.apply(); nativeCall("coyoteConnect"); return; }
    if (!navigator.bluetooth) throw new Error("Bluetooth indisponible : utilise l'APK, ou Chrome / Edge sur PC.");
    await this._webConnect();
  },
  disconnect(){ this.found = []; if (this.native) nativeCall("coyoteDisconnect"); else this._webClose(); },
  /* appareils Bluetooth vus pendant la recherche (choix à la main si le Coyote n'est pas reconnu par son nom) */
  found: [],
  connectAddr(a){ this.found = []; this.emit(); nativeCall("coyoteConnectAddr", a); },
  listHtml(){
    if (this.on || !this.found.length) return "";
    return `<div class="cyFound"><small class="muted">Appareils détectés : touche ton Coyote (le plus proche est en haut)</small>` +
      this.found.map(d => `<button type="button" data-cyaddr="${d.addr}">📶 ${d.name ? d.name.replace(/[<&]/g, "") : "sans nom"} <small>${d.addr.slice(-5)} · ${d.rssi} dBm</small></button>`).join("") + `</div>`;
  },
  /* pct : 0–100 % de la plage seuil → plafond (les deux canaux) */
  set(pct){
    if (this.cal) return;                       // calibration en cours : seule elle pilote
    this.level = clamp(+pct || 0, 0, 100);
    this._raw(this.strength(this.level, "A"), this.strength(this.level, "B"));
  },
  /* intensités réelles (0–200) envoyées telles quelles, bornées par les plafonds écrits dans l'appareil */
  _raw(a, b){
    const [la, lb] = this.lim();
    this.sa = clamp(Math.round(a), 0, la); this.sb = clamp(Math.round(b), 0, lb);
    this.la = la ? this.sa / la * 100 : 0; this.lb = lb ? this.sb / lb * 100 : 0;
    if (this.native) nativeCall("coyoteSet", this.la, this.lb);
  },
  zero(){ this.level = 0; this.la = this.lb = 0; this.sa = this.sb = 0; if (this.native) nativeCall("coyoteZero"); },
  /* assistant de calibration (menu Mon équipement) : intensité réelle à la main sur un canal */
  calStart(){ this.cal = true; this.zero(); this.apply(); clearInterval(this._ct); this._ct = setInterval(() => { if (this.native && (this.sa || this.sb)) nativeCall("coyoteSet", this.la, this.lb); }, 800); },
  calSet(ch, s){ if (!this.cal) return; this._raw(ch === "A" ? s : 0, ch === "B" ? s : 0); },
  calEnd(){ clearInterval(this._ct); this._ct = null; this.zero(); this.cal = false; this.apply(); },
  /* essai manuel depuis le menu : sec secondes à pct % du plafond, puis 0 */
  test(pct = 30, sec = 2){
    if (!this.on) return;
    this.set(pct); clearInterval(this._tt); const end = Date.now() + sec * 1000;
    this._tt = setInterval(() => { if (Date.now() >= end) { clearInterval(this._tt); this._tt = null; this.zero(); } else this.set(pct); }, 400);
    log(`⚡ Coyote : essai ${sec} s à ${pct} % du plafond.`);
  },
  label(){
    const c = this.cfg, ch = c.ch === "AB" ? `A ${c.baseA}→${c.maxA} · B ${c.baseB}→${c.maxB}` : c.ch === "A" ? `A ${c.baseA}→${c.maxA}` : `B ${c.baseB}→${c.maxB}`;
    return this.on ? `connecté · max ${ch}` + (this.bat >= 0 ? ` · 🔋 ${this.bat} %` : "") : this.txt;
  },

  /* ---------- navigateur : Web Bluetooth ---------- */
  w: null,
  async _webConnect(){
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ name: "47L121000" }], optionalServices: [0x180C, 0x180A] });
    this.w = { dev, ready: false, tick: 0, busy: false };
    dev.addEventListener("gattserverdisconnected", () => { if (this.w && this.w.dev === dev && !this.w.closing) this._webLost(1); });
    await this._webOpen();
  },
  async _webOpen(){
    const w = this.w; this.st = "wait"; this.txt = "connexion…"; this.emit();
    const srv = await w.dev.gatt.connect(), svc = await srv.getPrimaryService(0x180C);
    w.wr = await svc.getCharacteristic(0x150A);
    try {
      const nt = await svc.getCharacteristic(0x150B);
      nt.addEventListener("characteristicvaluechanged", e => { const v = e.target.value; if (v.getUint8(0) === 0xB1) { this.a = v.getUint8(2); this.b = v.getUint8(3); this.emit(); } });
      await nt.startNotifications();
    } catch {}
    try { const bs = await srv.getPrimaryService(0x180A), bc = await bs.getCharacteristic(0x1500); this.bat = (await bc.readValue()).getUint8(0); } catch {}
    this.level = 0; await this._webLimits(); w.ready = true; this.st = "on"; this.txt = "connecté"; this.emit(); log("⚡ Coyote 3.0 connecté.");
    clearInterval(w.loop); w.lastSet = 0;
    w.loop = setInterval(() => this._webTick(), 100);
  },
  async _webLost(n){
    const w = this.w; if (!w) return; w.ready = false; clearInterval(w.loop);
    if (n > 20) { this.st = "off"; this.txt = "perdu ⚠"; this.emit(); return; }
    this.st = "wait"; this.txt = "liaison perdue, reconnexion…"; this.emit();
    await new Promise(r => setTimeout(r, Math.min(8000, 1000 * n)));
    try { await this._webOpen(); } catch { this._webLost(n + 1); }
  },
  async _webWrite(bytes){
    const w = this.w; if (!w || !w.wr || w.busy) return;
    w.busy = true;
    try { await (w.wr.writeValueWithoutResponse ? w.wr.writeValueWithoutResponse(bytes) : w.wr.writeValue(bytes)); } catch {}
    w.busy = false;
  },
  // équilibrages de Howl et DuoSync (fréquence 200, largeur 0), qui donnent leur pleine force au Coyote 3.0
  _webLimits(){ const [la, lb] = this.lim(); return this._webWrite(new Uint8Array([0xBF, la, lb, 200, 200, 0, 0])); },
  _webTick(){
    const w = this.w; if (!w || !w.ready) return;
    const c = this.cfg, ua = c.ch !== "B", ub = c.ch !== "A";
    const a = ua ? (this.sa || 0) : 0, b = ub ? (this.sb || 0) : 0;
    const p = new Uint8Array(20); p[0] = 0xB0; p[1] = 0x0F; p[2] = a; p[3] = b;
    const [la, lb] = this.lim();
    const sa = coyoteShape(c.wave, a > 0, w.tick, la ? a / la : 0), sb = coyoteShape(c.wave, b > 0, w.tick + 3, lb ? b / lb : 0); w.tick++;
    for (let i = 0; i < 4; i++) { p[4 + i] = sa[0][i]; p[8 + i] = ua ? sa[1][i] : 101; p[12 + i] = sb[0][i]; p[16 + i] = ub ? sb[1][i] : 101; }
    this._webWrite(p);
  },
  async _webClose(){
    const w = this.w; if (!w) return; w.closing = true; this.level = 0; this.sa = this.sb = 0;
    if (w.ready) { this._webTick(); await new Promise(r => setTimeout(r, 200)); }
    clearInterval(w.loop); try { w.dev.gatt.disconnect(); } catch {}
    this.w = null; this.st = "off"; this.txt = "déconnecté"; this.emit();
  },
};
/* fréquence (Hz) → octet de période du protocole V3 (10–240), comme DuoSync */
function coyotePeriod(hz){
  const ms = clamp(Math.round(1000 / clamp(hz, 1, 100)), 10, 1000);
  return ms <= 100 ? ms : ms <= 600 ? Math.floor((ms - 100) / 5) + 100 : Math.floor((ms - 600) / 10) + 200;
}
/* formes d'onde (identiques au pilote natif) : [fréquences ×4, intensités ×4] pour 4 × 25 ms.
   k : force du shock (0–1 du plafond). Continu et impulsions : 30 Hz pour un shock léger → 90 Hz pour un fort (DuoSync). */
function coyoteShape(wave, on, t, k = 1){
  const f = [], s = [], hz = coyotePeriod(30 + 60 * clamp(k, 0, 1));
  for (let i = 0; i < 4; i++) {
    const k = t * 4 + i; let fr = hz, st = 100;
    if (wave === "pulse") st = Math.floor(k / 4) % 2 === 0 ? 100 : 0;   // garde la fréquence liée à la force
    else if (wave === "wave") { fr = 12; st = Math.round(50 + 50 * Math.sin(k * Math.PI / 20)); }
    else if (wave === "tickle") fr = 60;
    else if (wave === "ramp") { fr = 15; st = Math.floor((k % 40) * 100 / 39); }
    f.push(fr); s.push(on ? st : 0);
  }
  return [f, s];
}
/* ---------------------------------------------------------------------
 * Plein écran vidéo sans écran noir.
 * Sur Android, une <video> étirée à tout l'écran est affichée par la WebView via un autre chemin
 * (incrustation matérielle), qui sort noir sur certains téléphones : c'était l'écran noir du plein écran,
 * côté Sub comme côté télécommande. En plein écran, la vidéo devient donc minuscule et invisible (elle continue
 * de tourner) et une toile la redessine à chaque image, à sa place et sous les dessins de l'IA.
 * fit : "cover" (zone à la proportion de la vidéo, ou recadrée) ou "contain" (bandes noires).
 * ------------------------------------------------------------------- */
const VidMirror = {
  set(v, host, on, fit = "cover"){
    if (!v || !host) return;
    let c = host.querySelector(":scope > canvas.vidMirror");
    if (!on) {
      if (c) { cancelAnimationFrame(c._raf); c.remove(); }
      v.classList.remove("vidMirrored"); return;
    }
    if (!c) {
      c = document.createElement("canvas"); c.className = "vidMirror"; v.after(c);
      const x = c.getContext("2d", { alpha: false });
      const draw = () => {
        c._raf = requestAnimationFrame(draw);
        if (!v.videoWidth || v.readyState < 2) return;
        if (c.width !== v.videoWidth || c.height !== v.videoHeight) { c.width = v.videoWidth; c.height = v.videoHeight; }
        try { x.drawImage(v, 0, 0, c.width, c.height); } catch {}
      };
      draw();
    }
    c.style.objectFit = fit;
    v.classList.add("vidMirrored");
    if (v.paused) v.play().catch(() => {});
  },
};
/* Appel sûr d'une méthode du pont Android (sans effet dans un navigateur) */
function nativeCall(name, ...args){
  try { if (NATIVE && typeof window.AndroidBridge[name] === "function") { window.AndroidBridge[name](...args); return true; } } catch (e) { console.warn(name, e); }
  return false;
}
/* Événements génériques venant du code Java : window.__native(type, valeur) */
const NativeBus = {};
function onNative(type, fn){ (NativeBus[type] = NativeBus[type] || []).push(fn); }
/* Coyote : état venant du pilote natif ; relance de la consigne chaque seconde (sinon il coupe au bout de 2,5 s) */
onNative("coyote", v => { try { Object.assign(Coyote, JSON.parse(v)); } catch {} if (Coyote.on) Coyote.found = []; Coyote.emit(); });
onNative("coyoteScan", v => { try { Coyote.found = JSON.parse(v); } catch {} Coyote.emit(); });
document.addEventListener("click", e => { const b = e.target.closest("[data-cyaddr]"); if (b) Coyote.connectAddr(b.dataset.cyaddr); });
if (Coyote.native) { Coyote.apply(); nativeCall("coyoteReport"); }
setInterval(() => {
  if (Coyote.level > 0 && !Coyote._tt && !Coyote.cal && !(App.armed && Equip.stim)) Coyote.zero();          // séance désarmée : jamais de courant
  if (Coyote.native && Coyote.on && !Coyote.cal && Coyote.level > 0) nativeCall("coyoteSet", Coyote.la, Coyote.lb);
}, 1000);
addEventListener("pagehide", () => { if (Coyote.cal) Coyote.calEnd(); else Coyote.zero(); });
/* voix : fin de phrase lue, reconnaissance vocale (voir Speak.line et Listen) */
onNative("ttsDone", id => { if (id !== "w" && Speak._end) setTimeout(() => Speak._end && Speak._end(), 150); });
onNative("speechReady", () => Listen.emit({ type: "ready" }));
onNative("speechPart", v => Listen.emit({ type: "part", text: v }));
onNative("speechRms", v => Listen.emit({ type: "rms", level: +v }));
onNative("speech", v => { let a = []; try { a = JSON.parse(v); } catch {} Listen.emit(a.length ? { type: "result", alts: a } : { type: "error", code: "7", silent: true }); });
onNative("speechErr", v => Listen.emit({ type: "error", code: v, silent: v === "6" || v === "7" }));
/* ---------------------------------------------------------------------
 * Écran verrouillé / application en arrière-plan
 *  - mode prévu pour (Sortie, Denial sans caméra) : rien ne change
 *  - liaison partenaire active : le programme automatique se met en pause
 *    (ses capteurs caméra sont coupés), le partenaire garde la main
 *  - sinon : arrêt par sécurité, comme avant
 * ------------------------------------------------------------------- */
App.onHidden = () => {
  if (!App.armed || App.allowBackground || App.suspended) return;
  if (typeof Partner !== "undefined" && Partner.cfg.enabled && Partner.started) {
    App.suspended = true;
    sendLevel("vib", 0, true); sendLevel("stim", 0, true);
    log("🔒 Écran verrouillé : programme automatique en pause, ton/ta partenaire garde la main.");
    Partner.send(true);
  } else { log("Application masquée → arrêt par sécurité."); App.emergencyStop(); }
};
App.onVisible = () => {
  if (!App.suspended) return;
  App.suspended = false; log("🔓 Écran déverrouillé : programme automatique repris.");
  if (typeof Partner !== "undefined") Partner.send(true);
};
/* Le code natif réveille la page écran éteint si le mode le permet ou si un partenaire est lié */
App.syncBg = () => nativeCall("setBgAllowed", !!(App.allowBackground || (typeof Partner !== "undefined" && Partner.cfg.enabled)));

/* Réveil natif écran éteint : chaque module y ajoute ses tâches périodiques */
const BgHooks = [];
window.__bgTick = () => BgHooks.forEach(f => { try { f(); } catch (e) { console.warn(e); } });

/* Minuteur fiable même écran éteint (Android ralentit setTimeout en arrière-plan) :
   sert surtout à couper la stim à l'heure. Vérifié toutes les 50 ms et à chaque réveil natif. */
const Sched = {
  list: [],
  at(t, fn){ const o = { t, fn }; this.list.push(o); return o; },
  after(ms, fn){ return this.at(Date.now() + ms, fn); },
  cancel(o){ this.list = this.list.filter(x => x !== o); },
  run(){
    const n = Date.now(); if (!this.list.some(x => x.t <= n)) return;
    const due = this.list.filter(x => x.t <= n).sort((a, b) => a.t - b.t);
    this.list = this.list.filter(x => x.t > n);
    due.forEach(x => { try { x.fn(); } catch (e) { console.warn(e); } });
  }
};
setInterval(() => Sched.run(), 50);
BgHooks.push(() => Sched.run());
window.__native = (type, val) => { (NativeBus[type] || []).forEach(f => { try { f(val); } catch (e) { console.warn(e); } }); };
onNative("log", v => log(v));
onNative("stop", why => {
  log(why === "volume" ? "⛔ Arrêt d'urgence : volume bas ×3." : why === "secousse" ? "⛔ Arrêt d'urgence : téléphone secoué." : "⛔ Arrêt demandé depuis la notification.");
  App.emergencyStop();
  if (why === "volume" || why === "secousse") { beep(330, 300, 2); if (typeof toast === "function") toast("⛔ ARRÊT d'urgence", why === "volume" ? "volume bas ×3" : "téléphone secoué", "var(--bad)"); }
});

/* ---------------------------------------------------------------------
 * Séances : statistiques (Moi) et arrêt d'urgence natif pendant une séance armée
 *   bpStats : [{ a: appli, t: début (ms), d: durée (s), w: défi réussi (true/false/null) }]
 * ------------------------------------------------------------------- */
const Stats = {
  KEY: "bpStats", cur: null, KEEP_TL: 40,
  all(){ const l = store.get(this.KEY, []); return Array.isArray(l) ? l : []; },
  app(){ return typeof AppTabs !== "undefined" && AppTabs.key ? AppTabs.key : (location.pathname.split("/").pop() || "").replace(".html", ""); },
  /* chaque appli peut fournir ses chiffres de séance : Stats.extra = () => [["Score", 120], ["Record", "82 %"], …]
   * (appelé pendant la séance : le dernier relevé est gardé, même si l'appli remet ses compteurs à zéro au désarmement) */
  extra: null,
  /* séance : { a, t, d, w, x:[[libellé, valeur]], g:{ vib, stim, shocks, hr:[min, moy, max] }, k:{ lvl, ok, why, xp }, by, ms, tl:[[s, vib, stim, hr]] } */
  close(){
    const c = this.cur; if (!c) return; this.cur = null;
    const d = Math.round((Date.now() - c.t) / 1000); if (d < 5) return;          // armé par erreur : ignoré
    let w = null, k = null;
    try {
      if (typeof Game !== "undefined" && Game.last && Game.last.at >= c.t && Game.last.why !== "interrompu") w = !!Game.last.ok;
      if (typeof Game !== "undefined" && Game.app === c.a) {
        const g = Game.get(c.a), L = Game.last && Game.last.at >= c.t ? Game.last : null;
        k = { lvl: c.lvl, ok: L ? !!L.ok : null, why: L && !L.ok ? (L.why || "") : "", xp: Math.max(0, (g.xp || 0) - (c.xp0 || 0)), free: L ? !!L.free : !c.career };
      }
    } catch {}
    const e = { a: c.a, cat: c.cat, t: c.t, d, w };
    try { if (typeof Score !== "undefined") e.sc = { gain: Math.round(Score.gainT), malus: Math.round(Score.malus), faults: Score.faults }; } catch {}
    if (c.x && c.x.length) e.x = c.x;
    const hr = c.hrN ? [c.hrMin, Math.round(c.hrSum / c.hrN), c.hrMax] : null;
    e.g = { vib: Math.round(c.vib), stim: Math.round(c.stim), shocks: c.shocks, vibAvg: c.n ? Math.round(c.vibSum / c.n) : 0 }; if (hr) e.g.hr = hr;
    if (k) e.k = k;
    if (c.ms) e.ms = c.ms;
    if (c.mi) e.mi = c.mi;
    if (c.tl.length > 1) e.tl = c.tl;
    const rb = Object.keys(c.beat); if (rb.length) e.rb = rb;
    const l = this.all(); l.push(e);
    // la courbe ne se garde que pour les dernières séances (place)
    let kept = 0; for (let i = l.length - 1; i >= 0; i--) if (l[i].tl && ++kept > this.KEEP_TL) delete l[i].tl;
    store.set(this.KEY, l.slice(-1500));
    // le Maître voit la séance tout de suite (fiche republiée)
    try { if (typeof MissionsSub !== "undefined" && MissionsSub.on) MissionsSub.publishAll(); } catch {}
    // record battu : la récompense choisie (Moi › Mes statistiques) est jouée une fois la séance finie
    if (rb.includes("pts") && !(typeof MissionRun !== "undefined" && MissionRun.active)) {
      const act = store.get("recReward", "rWave");
      if (act && typeof MissionAct !== "undefined" && MissionAct.DEFS[act]) MissionAct.queue({ act, from: "ton nouveau record" });
    }
  },
  /* meilleures valeurs de chaque chiffre suivi d'une appli : { clé: { l, v, s (texte), t (date) } } ; « d » = séance la plus longue */
  /* cat : "p1"…"p20" ou "libre" (séance sans catégorie = d'avant les paliers = libre) ; absente = toutes */
  records(app, before, list, cat){
    const r = {};
    for (const s of list || this.all()) {
      if (s.a !== app || (before && s.t >= before)) continue;
      if (cat && (s.cat || "libre") !== cat) continue;
      const rows = (s.x || []).filter(x => x[2]).concat([["Séance la plus longue", Stats.dur(s.d), "d", s.d]]);
      for (const [l, txt, k, v] of rows) if (isFinite(v) && v > 0 && (!r[k] || v > r[k].v)) r[k] = { l, v, s: txt, t: s.t };
    }
    return r;
  },
  /* chiffre principal d'une appli (objectif visuel) : le premier chiffre suivi qu'elle déclare */
  /* valeur en cours d'un chiffre suivi (séance armée) : [libellé, texte, clé, valeur] */
  row(k){
    const c = this.cur; if (!c) return null;
    if (k === "d") { const s = Math.round((Date.now() - c.t) / 1000); return ["Séance la plus longue", Stats.dur(s), "d", s]; }
    return (c.x || []).find(r => r[2] === k) || null;
  },
  /* catégorie de la séance qui commence : palier choisi (mode Palier d'une appli à paliers) ou libre */
  cat(app){
    try { if (typeof Game !== "undefined" && typeof GAME_APPS !== "undefined" && GAME_APPS[app] && Game.app === app && Game.career) return "p" + Game.get(app).lvl; } catch {}
    return "libre";
  },
  mainKey(app, list){
    if ((list || this.all()).some(x => x.a === app && x.x && x.x.some(r => r[2] === "pts"))) return "pts"; const s = [...(list || this.all())].reverse().find(x => x.a === app && x.x && x.x.some(r => r[2])); return s ? s.x.find(r => r[2])[2] : "d"; },
  /* pour le Maître : les 40 dernières séances (courbe gardée pour les 3 dernières, allégée) */
  forMaster(){
    const l = this.all().slice(-40), n = l.length;
    return l.map((s, i) => { const o = { ...s }; if (o.tl && i >= n - 3) { const k = Math.ceil(o.tl.length / 60); o.tl = o.tl.filter((_, j) => j % k === 0); } else delete o.tl; return o; });
  },
  /* pour le Maître : records de chaque appli → { app: { clé: [libellé, valeur, texte] } } */
  recSummary(){
    const o = {}, all = this.all();
    for (const a of new Set(all.map(x => x.a))) for (const cat of new Set(all.filter(x => x.a === a).map(x => x.cat || "libre"))) {
      const r = this.records(a, 0, all, cat), k = Object.keys(r); if (!k.length) continue;
      ((o[a] = o[a] || {})[cat] = {}); for (const x of k) o[a][cat][x] = [r[x].l, r[x].v, r[x].s];
    }
    return o;
  },
  onRecord(row, prev){
    toast("🏆 Nouveau record !", `${row[0]} : ${row[1]} (avant : ${prev.s})`, "#E6C88F"); beep(1320, 120, 3);
    log(`🏆 Nouveau record — ${row[0]} : ${row[1]} (ancien : ${prev.s}).`);
    RecGoal.render();
  },
  sample(){
    const c = this.cur; if (!c) return;
    const v = (App.last && App.last.vib) || 0, st = (App.last && App.last.stim) || 0;
    c.n++; c.vibSum += v; c.vib = Math.max(c.vib, v); c.stim = Math.max(c.stim, st);
    if (st > 0 && !c.stOn) c.shocks++; c.stOn = st > 0;
    const hr = typeof HR !== "undefined" && HR.live ? HR.bpm : null;
    if (hr) { c.hrN++; c.hrSum += hr; c.hrMin = Math.min(c.hrMin, hr); c.hrMax = Math.max(c.hrMax, hr); }
    c.pv = Math.max(c.pv, v); c.ps = Math.max(c.ps, st);
    const s = Math.round((Date.now() - c.t) / 1000);
    if (s - c.lastTl >= c.step) {                         // un point toutes les `step` s (pic de la période)
      c.tl.push([s, Math.round(c.pv), Math.round(c.ps), hr || 0]); c.pv = c.ps = 0; c.lastTl = s;
      if (c.tl.length > 240) { c.tl = c.tl.filter((_, i) => i % 2 === 0); c.step *= 2; }   // longue séance : on espace les points
    }
    if (typeof Score !== "undefined" && c.n % 2 === 0) { const sp = Math.round(Score.pts); c.x = [["Points", sp + " pts", "pts", sp]].concat((c.x || []).filter(r => r[2] !== "pts")); }
    if (this.extra && c.n % 2 === 0) { try { const x = this.extra(); if (Array.isArray(x)) c.x = (typeof Score !== "undefined" ? [["Points", Math.round(Score.pts) + " pts", "pts", Math.round(Score.pts)]] : []).concat(x.filter(r => r && r[1] != null && r[1] !== "").map(([l, v, k, raw]) => k ? [String(l), String(v), k, Math.round(+raw * 100) / 100] : [String(l), typeof v === "number" ? Math.round(v * 10) / 10 : String(v)])); } catch {} }
    // records battus en direct
    if (c.x) for (const r of c.x) {
      if (!r[2]) continue; const b = c.rec0[r[2]];
      if (b && b.v > 0 && r[3] > b.v && !c.beat[r[2]]) { c.beat[r[2]] = r[3]; this.onRecord(r, b); }
    }
    const dk = c.rec0.d; if (dk && dk.v > 0 && s > dk.v && !c.beat.d) { c.beat.d = s; this.onRecord(["Séance la plus longue", Stats.dur(s), "d", s], dk); }
    // mission « bats ton record » : validée dès que la valeur fixée par le Maître est dépassée
    try {
      const mr = typeof MissionRun !== "undefined" && MissionRun.active;
      if (mr && mr.pts && !c.misDone && typeof Score !== "undefined" && Score.pts >= mr.pts) { c.misDone = true; MissionRun.autoEnd(true, null, `${Math.round(Score.pts)} points${typeof mr.pal === "number" ? " au palier " + mr.pal : ""}`); }
      if (mr && mr.rec && !c.misDone) {
        const row = this.row(mr.rec.k);
        if (row && row[3] > (+mr.rec.v || 0)) { c.misDone = true; MissionRun.autoEnd(true, null, `record battu : ${row[0]} ${row[1]}${mr.rec.s ? " (à battre : " + mr.rec.s + ")" : ""}`); }
      }
    } catch {}
  },
  tick(){
    const on = !!App.armed;
    if (on && !this.cur) {
      try { if (typeof Score !== "undefined") Score.reset(); } catch {}
      const cat = this.cat(this.app());
      this.cur = { a: this.app(), cat, t: Date.now(), rec0: this.records(this.app(), 0, null, cat), beat: {}, n: 0, vib: 0, stim: 0, vibSum: 0, shocks: 0, stOn: false, hrN: 0, hrSum: 0, hrMin: 999, hrMax: 0, pv: 0, ps: 0, tl: [], lastTl: -99, step: 5 };
      try { if (typeof Game !== "undefined" && Game.app) { this.cur.xp0 = Game.get(Game.app).xp || 0; this.cur.lvl = Game.get(Game.app).lvl; this.cur.career = !!Game.run || !!Game.career; } } catch {}
      try { if (typeof Partner !== "undefined" && Partner.ms) this.cur.ms = (typeof Masters !== "undefined" && Masters.cur && Masters.cur.name) || "Maître"; } catch {}
      try { if (typeof MissionRun !== "undefined" && MissionRun.active) this.cur.mi = String(MissionRun.active.t || MissionRun.active.title || "mission").slice(0, 80); } catch {}
    }
    else if (!on && this.cur) this.close();
    if (on) this.sample();
    if (on !== this._on) { this._on = on; nativeCall("sessionActive", on, store.get("shakeStop", true) !== false); }
  },
};
/* Objectif visuel dans chaque appli : le record à battre, et où tu en es pendant la séance */
const RecGoal = {
  el: null,
  init(){
    if (IS_MENU || this.el || document.body.classList.contains("remotePg")) return;   // télécommande : la progression du Sub est dans son volet
    const main = document.querySelector("main"); if (!main) return;
    this.el = document.createElement("div"); this.el.id = "recGoal"; this.el.className = "recGoal hidden"; this.el.dataset.tab = "play";
    const mr = $("mRunBox"); if (mr) mr.after(this.el); else main.prepend(this.el);
    this.render(); setInterval(() => this.render(), 1000);
  },
  render(){
    const el = this.el; if (!el) return;
    const app = Stats.app(), c = Stats.cur, cat = c ? c.cat : Stats.cat(app), rec = c ? c.rec0 : Stats.records(app, 0, null, cat);
    const esc = t => String(t).replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
    const mr = typeof MissionRun !== "undefined" && MissionRun.active && MissionRun.active.rec;
    const hasScore = typeof Score !== "undefined";
    const k = mr ? mr.k : hasScore ? "pts" : Stats.mainKey(app), b = rec[k];
    const target = mr ? { l: mr.l, v: +mr.v || 0, s: mr.s || String(mr.v) } : b;
    const pal = cat === "libre" ? "Libre" : "Palier " + cat.slice(1);
    // chiffre en cours
    const row = c ? (k === "pts" && hasScore ? ["Points", Math.round(Score.pts) + " pts", "pts", Score.pts] : Stats.row(k)) : null;
    const beat = row && target && target.v > 0 && row[3] > target.v, pct = row && target && target.v > 0 ? clamp(row[3] / target.v * 100, 0, 100) : 0;
    // dernier malus (4 s)
    const mal = hasScore && c && Score.last && Date.now() - Score.last.at < 4000 ? Score.last : null;
    // ouverture du palier suivant
    let un = "";
    try { if (cat !== "libre" && typeof Game !== "undefined" && Game.app === app) { const u = Game.unlockInfo(app), g = Game.get(app); un = g.top >= MAX_LVL ? "tous les paliers ouverts 👑" : g.lvl === g.top ? `${u.n}/${u.need} réussite${u.need > 1 ? "s" : ""} pour ouvrir le palier ${g.top + 1}` : `palier ${g.top} : seul le plus haut ouvert fait avancer`; } } catch {}
    const reward = store.get("recReward", "rWave"), rw = !mr && reward && typeof MissionAct !== "undefined" && MissionAct.DEFS[reward] ? MissionAct.name(reward) : "";
    el.classList.remove("hidden"); el.classList.toggle("beat", !!beat); el.classList.toggle("mal", !!mal);
    const recTxt = target ? `${mr ? "Mission : plus de" : beat ? "Record battu ! Ancien :" : "Record :"} <b>${esc(target.s)}</b>${mr && target.l ? " (" + esc(target.l) + ")" : ""}` : "Pas encore de record à ce palier : ton premier score le fixera";
    el.innerHTML = `<span>${beat ? "🥇" : "🏆"}</span><div><b>${pal}${row ? ` · ${esc(row[1])}` : ""}</b>
      <small>${recTxt}${rw && !beat && target ? ` · 🎁 ${esc(rw)}` : ""}</small>
      ${mal ? `<small class="recMal">−${mal.m} · ${mal.n}${mal.n === 1 ? "re" : "e"} faute${mal.reason ? " (" + esc(mal.reason) + ")" : ""}</small>` : ""}
      ${c && target ? `<div class="recBar"><i style="width:${beat ? 100 : pct.toFixed(1)}%"></i></div>` : ""}
      ${un ? `<small class="recUn">${esc(un)}</small>` : ""}</div>`;
  },
};
if (!IS_MENU) addEventListener("load", () => setTimeout(() => RecGoal.init(), 900));

Stats.dur = s => { s = Math.round(+s || 0); return s >= 3600 ? `${Math.floor(s / 3600)} h ${String(Math.floor(s % 3600 / 60)).padStart(2, "0")}` : s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")}` : `${s} s`; };
/* résumé compact (envoyé au Maître avec la fiche du Sub, et réutilisable ailleurs) */
Stats.summary = function(){
  const l = this.all(), day = 864e5, now = new Date(), d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const days = new Set(l.map(x => { const d = new Date(x.t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }));
  let streak = 0, cur = days.has(d0) ? d0 : d0 - day; while (days.has(cur)) { streak++; cur -= day; }
  const d7 = []; for (let i = 6; i >= 0; i--) { const t = d0 - i * day; d7.push(Math.round(l.filter(x => x.t >= t && x.t < t + day).reduce((a, x) => a + x.d, 0))); }
  const per = {}; for (const x of l) per[x.a] = (per[x.a] || 0) + x.d;
  let wins = 0; try { for (const a of Object.keys(GAME_APPS)) wins += Game.get(a).wins; } catch {}
  return { tot: Math.round(l.reduce((a, x) => a + x.d, 0)), n: l.length, streak, wins, d7, d0,
    top: Object.entries(per).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([a, d]) => [a, Math.round(d)]), last: l.length ? l[l.length - 1].t : 0 };
};
if (!IS_MENU) { setInterval(() => Stats.tick(), 500); addEventListener("pagehide", () => { Stats.close(); nativeCall("sessionActive", false, false); }); }

/* ---------------------------------------------------------------------
 * Denial Control : apprentissage des edges (profil appris)
 *   edgeLearn : { s: [{ t: début, e: [edge…] }] }   (8 dernières séances avec au moins un edge)
 *   edge : { k: n° de l'edge, src: "btn"|"auto"|"partner", tb: s depuis le début de la montée,
 *            vib: % de vibration, hrD: bpm au-dessus du repos (ou null), base: repos, ag: agitation moyenne (0-100 ou null),
 *            mm/am: réglages caméra/gyro du moment, thr: seuil d'edge, an: anticipation, miss: la détection ne l'avait pas vu venir,
 *            early: « trop tôt » signalé après un edge automatique }
 *   Le profil ne touche jamais au shock : uniquement détection, montée et vibration.
 * ------------------------------------------------------------------- */
const EdgeLearn = {
  KEY: "edgeLearn", MIN_EDGES: 4, MIN_SESS: 2,
  data(){ const d = store.get(this.KEY, null); return d && Array.isArray(d.s) ? d : { s: [] }; },
  save(d){ d.s = d.s.filter(s => s.e.length || s === d.s[d.s.length - 1]).slice(-8); store.set(this.KEY, d); },
  begin(){ const d = this.data(); d.s.push({ t: Date.now(), e: [] }); this.save(d); this.sessIdx = d.s.length - 1; },
  add(edge){ const d = this.data(); const s = d.s[d.s.length - 1]; if (!s) return; s.e.push(edge); this.save(d); },
  markEarly(){ const d = this.data(); const s = d.s[d.s.length - 1]; const e = s && s.e[s.e.length - 1]; if (!e) return false; e.early = true; this.save(d); return true; },
  reset(){ store.del(this.KEY); },
  /* quantile pondéré : les séances récentes comptent plus */
  q(items, p){
    const l = items.filter(x => x.v != null && isFinite(x.v)).sort((a, b) => a.v - b.v); if (!l.length) return null;
    const tot = l.reduce((a, x) => a + x.w, 0); let acc = 0;
    for (const x of l) { acc += x.w; if (acc >= tot * p) return x.v; } return l[l.length - 1].v;
  },
  cv(vals){ vals = vals.filter(v => v != null); if (vals.length < 3) return null; const m = vals.reduce((a, v) => a + v, 0) / vals.length; if (m <= 0) return null; const sd = Math.sqrt(vals.reduce((a, v) => a + (v - m) ** 2, 0) / vals.length); return sd / m; },
  /* calcule le profil et les réglages conseillés (null tant qu'il n'y a pas assez de données) */
  profile(){
    const d = this.data(), S = d.s.filter(s => s.e.length), n = S.length;
    const all = [], good = [], btn = [], ratios = [];
    S.forEach((s, i) => {
      const w = Math.pow(0.8, n - 1 - i);
      let prev = null;
      for (const e of s.e) {
        const x = { ...e, w }; all.push(x);
        if (e.early) { prev = null; continue; }
        if (!(e.tb >= 5)) continue;                                  // edge déclenché dès l'armement : pas significatif
        good.push(x); if (e.src === "btn") btn.push(x);
        if (prev && prev.tb > 5 && e.tb > 0) ratios.push({ v: e.tb / prev.tb, w });
        prev = e;
      }
    });
    const autoN = all.filter(e => e.src === "auto").length, earlyN = all.filter(e => e.early).length;
    const p = { sessions: n, edges: good.length, btn: btn.length, auto: autoN, early: earlyN,
      need: Math.max(0, this.MIN_EDGES - good.length), needS: Math.max(0, this.MIN_SESS - n) };
    p.ready = p.need === 0 && p.needS === 0;
    if (!good.length) return p;
    const W = (l, f) => l.map(x => ({ v: f(x), w: x.w }));
    const firsts = good.filter(e => e.k === 1);
    p.tb1 = this.q(W(firsts.length >= 2 ? firsts : good, e => e.tb), 0.5);
    p.tbAll = this.q(W(good, e => e.tb), 0.5);
    p.vib = this.q(W(good.filter(e => e.vib != null), e => e.vib), 0.6);
    p.ratio = ratios.length >= 2 ? clamp(this.q(ratios, 0.5), 0.4, 1.5) : 0.85;
    const hrSet = (btn.filter(e => e.hrD != null).length >= 3 ? btn : good).filter(e => e.hrD != null);
    p.hrD = hrSet.length >= 3 ? this.q(W(hrSet, e => e.hrD), 0.5) : null;
    p.hrDlow = hrSet.length >= 3 ? this.q(W(hrSet, e => e.hrD), 0.4) : null;
    p.base = this.q(W(good.filter(e => e.base), e => e.base), 0.5);
    const agSet = good.filter(e => e.ag != null && e.ag > 0);
    p.ag = agSet.length >= 3 ? this.q(W(agSet, e => e.ag), 0.5) : null;
    const lastS = S[n - 1], recent = S.slice(-3).flatMap(s => s.e);
    const rb = recent.filter(e => e.src === "btn"), ra = recent.filter(e => e.src === "auto");
    p.missRate = rb.length ? rb.filter(e => e.miss).length / rb.length : 0;
    p.earlyRate = ra.length ? ra.filter(e => e.early).length / ra.length : 0;
    p.seen = good.length ? Math.round(good.filter(e => e.src === "auto" || (e.src === "btn" && !e.miss)).length / good.length * 100) : null;
    /* réglages conseillés */
    const set = {};
    const thr = (lastS.e.find(e => e.thr) || {}).thr || 85;
    if (p.tb1) set.rampS = clamp(Math.round(p.tb1 * 1.1 / 5) * 5, 20, 900);
    if (p.vib != null) set.vibMax = clamp(Math.round(p.vib + 8), 15, 100);
    if (p.hrDlow != null) set.hrDelta = clamp(Math.round(p.hrDlow * 100 / thr), 5, 100);
    if (agSet.length >= 3) {
      const mm = this.q(W(agSet.filter(e => e.mm), e => e.ag / thr * e.mm), 0.5), am = this.q(W(agSet.filter(e => e.am), e => e.ag / thr * e.am), 0.5);
      if (mm) set.motMax = clamp(Math.round(mm), 1, 100);
      if (am) set.accMax = clamp(Math.round(am * 10) / 10, 0.1, 20);
    }
    const cvH = this.cv(hrSet.map(e => e.hrD)), cvA = this.cv(agSet.map(e => e.ag));
    if (cvH != null) set.wHr = clamp(Math.round(10 * (1 - cvH)), 1, 10);
    if (cvA != null) set.wMot = clamp(Math.round(10 * (1 - cvA)), 1, 10);
    const an0 = (lastS.e.find(e => e.an != null) || {}).an;
    if (an0 != null) set.anticip = clamp(an0 + (p.missRate > 0.4 ? 1.5 : 0) - (p.earlyRate > 0.3 ? 1.5 : 0), 0, 15);
    p.set = set;
    return p;
  },
  /* durée de montée attendue pour le prochain edge de la séance en cours */
  expectTb(p, sessTbs){
    if (!p || !p.ready || !p.tb1) return null;
    if (sessTbs.length) return sessTbs[sessTbs.length - 1] * p.ratio;
    return p.tb1;
  },
  LABELS: { rampS: ["Durée de la montée", " s"], vibMax: ["Vibration max", " %"], hrDelta: ["Seuil cardio : repos +", " bpm"], motMax: ["Sensibilité caméra", " %"], accMax: ["Sensibilité gyro", " m/s²"], wHr: ["Poids du cardio", ""], wMot: ["Poids de l'agitation", ""], anticip: ["Anticipation", " s"] },
  fmtT(s){ s = Math.round(s); return s < 60 ? s + " s" : Math.floor(s / 60) + " min " + String(s % 60).padStart(2, "0"); },
  /* phrases lisibles pour la carte « Profil appris » */
  lines(p){
    const L = [];
    if (p.hrD != null) L.push(`❤️ Tu edges en général vers <b>+${Math.round(p.hrD)} bpm</b>` + (p.base ? ` au-dessus du repos (≈ ${Math.round(p.base)} bpm)` : " au-dessus du repos"));
    if (p.tb1) L.push(`⏱️ Premier edge environ <b>${this.fmtT(p.tb1)}</b> après le début de la montée`);
    if (p.ratio && p.edges >= 3) L.push(p.ratio < 0.97 ? `⚡ Les edges suivants arrivent environ <b>${Math.round((1 - p.ratio) * 100)} % plus vite</b>` : p.ratio > 1.03 ? `🐢 Les edges suivants arrivent environ <b>${Math.round((p.ratio - 1) * 100)} % plus lentement</b>` : `➖ Les edges suivants arrivent au même rythme`);
    if (p.vib != null) L.push(`〰️ Vibration au moment de l'edge : environ <b>${Math.round(p.vib)} %</b>`);
    if (p.ag != null) L.push(`🏃 Agitation au moment de l'edge : environ <b>${Math.round(p.ag)}</b>/100`);
    if (p.seen != null && p.edges) L.push(`🎯 La détection automatique a vu venir <b>${p.seen} %</b> de tes edges` + (p.early ? ` · ${p.early} signalé${p.early > 1 ? "s" : ""} trop tôt` : ""));
    return L;
  },
  html(p, opts = {}){
    const esc = s => String(s);
    if (!p.edges && !p.early) return `<p class="muted" style="margin:6px 0">Pas encore de données. Arme une séance de Denial Control et appuie sur <b>PROCHE !</b> quand tu y es presque : l'appli apprend de chaque edge.</p>`;
    let h = p.ready ? "" : `<p class="muted" style="margin:6px 0">🧠 En apprentissage : encore ${[p.need ? `${p.need} edge${p.need > 1 ? "s" : ""}` : "", p.needS ? `${p.needS} séance${p.needS > 1 ? "s" : ""}` : ""].filter(Boolean).join(" et ")} avant d'appliquer des réglages.</p>`;
    h += `<ul class="learnList">${this.lines(p).map(l => `<li>${l}</li>`).join("")}</ul>`;
    if (p.ready && p.set && opts.settings !== false) {
      const s = Object.entries(p.set).filter(([k]) => this.LABELS[k]).map(([k, v]) => `${this.LABELS[k][0]} ${v}${this.LABELS[k][1]}`);
      if (s.length) h += `<p class="muted" style="margin:6px 0 0">Réglages appris : ${s.join(" · ")}</p>`;
    }
    h += `<p class="muted" style="margin:6px 0 0;font-size:12px">${p.sessions} séance${p.sessions > 1 ? "s" : ""} · ${p.edges} edge${p.edges > 1 ? "s" : ""} (${p.btn} avec PROCHE !)</p>`;
    return esc(h);
  },
};

/* Appelé par le code Java */
window.__nativeHR = (type, val) => {
  if (type === "bpm") HR._push(+val);
  else if (type === "lost") { HR.bpm = null; HR._status("perdu ⚠"); }
  else HR._status(String(val));
};

/* ---------------------------------------------------------------------
 * Sauvegarde générique de réglages
 * ------------------------------------------------------------------- */
const Cfg = {
  save(key, fields, checks = [], extra = {}, quiet = false){
    const c = { ...(store.get(key, null) || {}), ...extra }; fields.forEach(f => { if ($(f)) c[f] = $(f).value; }); checks.forEach(f => { if ($(f)) c[f] = $(f).checked; });
    const ok = store.set(key, c); if (!quiet && !this._quiet) log(ok ? "Réglages sauvegardés." : "Sauvegarde impossible.");
  },
  /* chaque modification d'un réglage est enregistrée toute seule (plus besoin de « Sauvegarder ») :
     on passe par le bouton « Sauvegarder » de la page (qui garde aussi ses données en plus : calibration, zones, paliers…) */
  auto(key, fields, checks){
    let t = 0;
    const now = () => { if (this._noSave) return; this._quiet = true; try { const b = $("saveCfg"); if (b && b.onclick) b.onclick(); else this.save(key, fields, checks); } catch {} this._quiet = false; };
    const on = e => { if (!e.target || !e.target.closest || !e.target.closest(".card, #cfgCol, .dock")) return; clearTimeout(t); t = setTimeout(now, 400); };
    document.addEventListener("change", on); document.addEventListener("input", on);
    addEventListener("pagehide", now);
  },
  load(key, fields, checks = []){
    if (!this._auto) { this._auto = true; this.auto(key, fields, checks); }
    const c = store.get(key, null); if (!c) return null;
    fields.forEach(f => { if (c[f] !== undefined && $(f)) $(f).value = c[f]; });
    checks.forEach(f => { if (c[f] !== undefined && $(f)) $(f).checked = c[f]; });
    return c;
  },
  reset(key){ this._noSave = true; store.del(key); location.reload(); }
};

/* ---------------------------------------------------------------------
 * Mission avec réglages imposés par le Maître (acceptée dans le menu → store « bpMissionRun »).
 * Dans l'appli concernée : réglages appliqués et verrouillés, carrière suspendue, tes propres
 * réglages ne sont pas enregistrés par-dessus. Libéré par « Mission terminée » ou « Quitter la mission ».
 * ------------------------------------------------------------------- */
const MissionRun = {
  page(){ return location.pathname.split("/").pop().replace(/\.html$/, ""); },
  cur(){
    const r = store.get("bpMissionRun", null);
    if (!r || r.app !== this.page() || Date.now() - (r.at || 0) > 48 * 3600e3) return null;
    return r;
  },
  apply(){
    const r = this.cur(); if (!r || this.active) return;
    this.active = r;
    Cfg._noSave = true;                                   // les valeurs imposées ne remplacent pas tes réglages
    let palOk = false;
    if (typeof Game !== "undefined" && Game.app) {
      if (typeof r.pal === "number") {                   // mission jouée à un palier précis (jamais un palier fermé)
        palOk = Game.select(Game.app, r.pal);
        if (!palOk) log(`📋 Palier ${r.pal} demandé par la mission : pas encore débloqué. Mission jouée en Libre.`);
        try { Object.defineProperty(Game, "career", { get: () => palOk, configurable: true }); Game.applyLevel(); Game.render(); } catch {}
      }
      else if (r.pal === "libre") { try { Object.defineProperty(Game, "career", { get: () => false, configurable: true }); Game.applyLevel(); Game.render(); } catch {} }
      else if (r.auto) this.gameMode(r);                  // défi de mission : objectifs = réglages de l'appli, résultat → mission
      else {                                              // la carrière ne doit pas réécrire les valeurs imposées
        try { Object.defineProperty(Game, "career", { get: () => false, configurable: true }); Game.hooks.apply && Game.hooks.apply(Game.params(), false); } catch {}
      }
      const gm = $("gPMode"), gp = $("gPal"); [gm, gp].forEach(x => x && x.querySelectorAll("button").forEach(b => { b.disabled = true; b.title = "Mission en cours"; }));
    }
    if (palOk) r.cfg = {};                                // en Palier, ce sont les réglages du palier qui comptent
    for (const [id, v] of Object.entries(r.cfg || {})) {
      const el = $(id); if (!el) continue;
      if (el.type === "checkbox") el.checked = !!v; else el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
      el.disabled = true; el.title = "Imposé par ta mission";
      const l = el.closest("label"); if (l) l.classList.add("mLocked");
    }
    const txt = Object.keys(r.cfg || {}).map(k => `${(r.labels || {})[k] || k}${(r.units || {})[k] || ""}`).join(" · ") || "aucun réglage imposé";
    const box = document.createElement("div"); box.className = "mRunBox"; box.id = "mRunBox";
    const esc = t => String(t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    box.innerHTML = `<div class="mRunT">📋 <b>Mission${r.from ? " de " + esc(r.from) : ""}</b></div><div class="mRunTx">« ${esc(r.t)} »</div>
      ${Object.keys(r.cfg || {}).length || !r.rec ? `<div class="mRunCfg">🔒 Imposé : ${esc(txt)}</div>` : ""}
      ${r.auto ? `<div class="mRunCfg">🤖 Validée automatiquement à la fin du défi (objectif atteint = faite, défi perdu = ratée)</div>` : ""}
      ${r.pal === "libre" ? `<div class="mRunCfg">🎛️ Mode Libre</div>` : ""}
      ${typeof r.pal === "number" ? `<div class="mRunCfg">🏆 ${palOk ? "Palier " + r.pal : "Libre (palier " + r.pal + " pas encore ouvert)"}</div>` : ""}
      ${r.pts ? `<div class="mRunCfg">🎯 Fais au moins <b>${esc(r.pts)} points</b>${typeof r.pal === "number" ? " au palier " + r.pal : ""}. Validée dès que c'est fait.</div>` : ""}
      ${r.rec ? `<div class="mRunCfg">🏆 Objectif : battre ton record — ${esc(r.rec.l)} : plus de <b>${esc(r.rec.s || r.rec.v)}</b>. Validée dès que c'est fait.</div>` : ""}
      ${r.rewA || r.punA ? `<div class="mRunCfg">${r.rewA ? "🎁 " + esc(MissionAct.name(r.rewA)) : ""}${r.rewA && r.punA ? " · " : ""}${r.punA ? "⚡ " + esc(MissionAct.name(r.punA)) : ""}</div>` : ""}
      <div class="row"><button type="button" id="mRunEnd" class="primary">🏁 Mission terminée</button><button type="button" id="mRunQuit">Quitter la mission</button></div>`;
    const main = document.querySelector("main"); if (main) main.prepend(box);
    $("mRunEnd").onclick = () => this.finish();
    $("mRunQuit").onclick = async () => {
      if (!await confirmDialog({ title: "Quitter la mission ?", html: "<p>Les réglages imposés sont libérés et tu retrouves les tiens. La mission reste acceptée : tu pourras la reprendre depuis le menu.</p>", ok: "Quitter" })) return;
      store.del("bpMissionRun"); Cfg._noSave = true; location.reload();
    };
    document.addEventListener("click", e => {
      const l = e.target.closest && e.target.closest("label.mLocked"); if (!l) return;
      toast("🔒 Imposé par ta mission", "Ce réglage est fixé par ton Maître jusqu'à la fin de la mission.", "#E6C88F");
    }, true);
    log(`📋 Mission : réglages imposés appliqués (${txt}).`);
  },
  /* résumé automatique des séances faites dans cette appli depuis le début de la mission */
  summary(){
    const r = this.active; if (!r) return "";
    const l = Stats.all().filter(x => x.a === r.app && x.t >= r.at);
    if (!l.length) return "";
    const d = Math.round(l.reduce((a, x) => a + x.d, 0) / 60), w = l.filter(x => x.w === true).length;
    return `Séance : ${d < 1 ? "moins d'1 min" : d + " min"}${l.length > 1 ? ` en ${l.length} fois` : ""}${w ? ` · ${w} défi${w > 1 ? "s" : ""} réussi${w > 1 ? "s" : ""}` : ""}`;
  },
  /* Défi de mission : on garde le moteur des défis (objectifs, vies, réussite / échec), mais avec les valeurs
   * des réglages de l'appli (imposées ou non) au lieu de celles du niveau, et sans toucher à la carrière. */
  gameMode(r){
    const G = Game, map = this.probe();
    const orig = G.params.bind(G);
    G.params = () => { const p = orig(); for (const [k, id] of Object.entries(map)) { const el = $(id); if (el && el.type !== "checkbox" && el.value !== "" && isFinite(+el.value)) p[k] = +el.value; } return p; };
    Object.defineProperty(G, "career", { get: () => true, configurable: true });
    G.win = function(){
      const run = this.run; if (!run || run.won) return;
      run.won = true; this.last = { app: this.app, ok: true, mission: true, at: Date.now() };
      toast("🏆 Mission réussie !", "objectif atteint", "#E6C88F"); beep(1320, 120, 4);
      MissionRun.autoEnd(true);
    };
    G.fail = function(reason){
      const run = this.run; if (!run || run.won) return this.end();
      this.last = { app: this.app, ok: false, mission: true, why: reason, at: Date.now() };
      toast("❌ Mission ratée", reason, "var(--mute)");
      MissionRun.autoEnd(false, reason); this.end(true);
    };
    const end = G.end.bind(G);
    G.end = function(silent){ const run = this.run; if (run && !silent && !run.reached && !run.won && MissionRun.active) MissionRun.note = "défi interrompu"; return end(silent); };
    try { G.applyLevel(); } catch {}
  },
  /* retrouve quel réglage de la page correspond à chaque paramètre de défi (on observe ce que l'appli y écrit) */
  probe(){
    const G = Game, spec = (typeof SPEC !== "undefined" && SPEC[G.app]) || [], map = {};
    if (!G.hooks || !G.hooks.apply || !spec.length) return map;
    const els = [...document.querySelectorAll("input,select")], snap = els.map(e => [e, e.value, e.checked, e.disabled, e.title]);
    const p = {}; spec.forEach((sp, i) => p[sp.k] = 7000 + i * 11 + 0.5);
    try { G.hooks.apply(p, true); } catch {}
    for (const e of els) { const v = +e.value; const sp = spec.find((x, i) => Math.abs(v - (7000 + i * 11 + 0.5)) < 1e-6); if (sp) map[sp.k] = e.id; }
    for (const [e, v, c, d, t] of snap) { e.value = v; e.checked = c; e.disabled = d; e.title = t; }
    return map;
  },
  async autoEnd(ok, reason, how){
    const r = this.active; if (!r || this._ended) return; this._ended = true;
    if (ok) this.wonAt = Date.now();
    const auto = this.summary(), note = (ok ? "🤖 Validée automatiquement : " + (how || "objectif atteint") : "🤖 Ratée : " + (reason || "défi perdu")) + (auto ? " — " + auto : "");
    if (ok && how) { toast("🏆 Mission réussie !", how, "#E6C88F"); beep(1320, 120, 4); }
    let acted = false;
    const act = ok ? r.rewA : r.punA;
    if (act) { MissionAct.play({ act, from: r.from, t: r.t }); acted = true; }
    this.report(ok ? "done" : "failed", note, acted);
    const box = $("mRunBox"); if (box) { box.querySelector(".row").innerHTML = `<b>${ok ? "🏁 Mission faite : ton Maître est prévenu." : "❌ Mission ratée : ton Maître est prévenu."}</b>`; }
    store.del("bpMissionRun");
  },
  report(s, note, acted){
    const r = this.active;
    if (typeof MissionsSub !== "undefined" && MissionsSub.on) MissionsSub.setStatus(r.mid, r.id, s, note, { noAct: acted });
    else store.set("bpMissionFin", { mid: r.mid, id: r.id, s, note, acted });   // transmis à la prochaine ouverture du menu
  },
  async finish(){
    const r = this.active; if (!r) return;
    const auto = this.summary();
    const note = await confirmDialog({ title: "🏁 Mission terminée", html: `<p>Un mot pour ${r.from ? r.from.replace(/</g, "&lt;") : "ton Maître"} (optionnel) :</p>${auto ? `<p class="muted">Ajouté automatiquement : ${auto}</p>` : ""}`,
      input: { value: "", maxlength: 160, placeholder: "Comment ça s'est passé…" }, ok: "Envoyer" });
    if (note === false || note == null) return;
    const full = [String(note).trim(), auto].filter(Boolean).join(" — ");
    const acted = !!r.rewA; if (r.rewA) MissionAct.play({ act: r.rewA, from: r.from, t: r.t });
    this.report("done", full, acted); this._ended = true;
    store.del("bpMissionRun"); toast("🏁 Mission terminée", "ton Maître est prévenu", "var(--ok)");
    if (!acted) setTimeout(() => { Cfg._noSave = true; location.reload(); }, 900);
    else { const box = $("mRunBox"); if (box) box.querySelector(".row").innerHTML = "<b>🏁 Mission faite : ton Maître est prévenu.</b>"; }
  },
};
if (!IS_MENU) addEventListener("load", () => setTimeout(() => { try { MissionRun.apply(); } catch (e) { console.warn(e); } }, 600));

/* ---------------------------------------------------------------------
 * Récompenses / punitions automatiques d'une mission, jouées par le jouet du Sub.
 * File « bpMAct » : jouée dans une appli, jouet connecté, hors séance armée, après 10 s
 * d'avertissement. Toujours dans la limite des plafonds (vibration de l'appareil, shock global).
 * ARRÊT coupe tout.
 * ------------------------------------------------------------------- */
const MissionAct = {
  DEFS: {
    rSoft:   { kind: "r", name: "〰️ Vibration douce, 5 min", steps: [[25, 300]] },
    rWave:   { kind: "r", name: "🌊 Vagues de plaisir, 3 min", wave: [15, 70, 8], d: 180 },
    rStrong: { kind: "r", name: "🔥 Vibration forte, 1 min", steps: [[80, 60]] },
    pShock3: { kind: "p", name: "⚡ 3 shocks", shocks: [3, 4] },
    pShock10:{ kind: "p", name: "⚡ 10 shocks espacés", shocks: [10, 6] },
    pTease:  { kind: "p", name: "😈 5 min de frustration", tease: 300 },
  },
  name(k){ return (this.DEFS[k] || {}).name || k; },
  queue(o){ const L = store.get("bpMAct", []); L.push({ ...o, at: Date.now() }); store.set("bpMAct", L.slice(-5)); },
  ready(){ return (App.bp && App.bp.connected) || Coyote.on; },
  tick(){
    if (IS_MENU || this.busy || App.armed) return;
    const L = store.get("bpMAct", []); if (!L.length || !this.ready()) return;
    const o = L.shift(); store.set("bpMAct", L); this.play(o);
  },
  stop(){ clearInterval(this._t); clearTimeout(this._w); this.busy = false; try { sendLevel("vib", 0, true, { act: true }); sendLevel("stim", 0, true, { act: true }); } catch {} const b = $("mActBox"); if (b) b.remove(); },
  play(o){
    const d = this.DEFS[o.act]; if (!d || this.busy) return;
    this.busy = true;
    if (!this._hooked) { this._hooked = true; const es = App.emergencyStop; App.emergencyStop = () => { if (this.busy) { this.stop(); log("⛔ Récompense / punition de mission arrêtée."); } es(); }; }
    const box = document.createElement("div"); box.id = "mActBox"; box.className = "mActBox " + d.kind;
    const main = document.querySelector("main"); if (main) main.prepend(box);
    let left = 10;
    const head = `${d.kind === "r" ? "🎁 Récompense" : "⚡ Punition"}${o.from ? " de " + String(o.from).replace(/</g, "&lt;") : ""} : <b>${d.name}</b>`;
    box.innerHTML = `${head}<div class="mActT">dans 10 s</div>`; beep(d.kind === "r" ? 990 : 440, 150, 2);
    log(`${d.kind === "r" ? "🎁" : "⚡"} Mission : ${d.name} dans 10 s (ARRÊT pour couper).`);
    this._t = setInterval(() => {
      left--; const t = box.querySelector(".mActT"); if (t) t.textContent = left > 0 ? `dans ${left} s` : "en cours…";
      if (left > 0) return;
      clearInterval(this._t); this.run(d, () => { box.remove(); this.busy = false; log("Mission : terminé."); });
    }, 1000);
  },
  run(d, done){
    const t0 = Date.now(), V = (v) => sendLevel("vib", v, true, { act: true }), S = (v) => sendLevel("stim", v, true, { act: true });
    const stimLvl = () => Math.round(StimCap.get() * 0.7);
    if (d.steps) {
      const [v, sec] = d.steps[0]; V(v);
      this._w = setTimeout(() => { V(0); done(); }, sec * 1000);
    } else if (d.wave) {
      const [a, b, per] = d.wave;
      this._t = setInterval(() => { const e = (Date.now() - t0) / 1000; if (e > d.d) { clearInterval(this._t); V(0); return done(); } V(a + (b - a) * (0.5 - 0.5 * Math.cos(2 * Math.PI * e / per))); }, 250);
    } else if (d.shocks) {
      let n = 0; const [count, gap] = d.shocks;
      const one = () => {
        if (Equip.stim) { S(stimLvl()); setTimeout(() => S(0), 1000); } else { V(100); setTimeout(() => V(0), 1000); }
        if (++n >= count) { this._w = setTimeout(done, 1200); return; }
        this._w = setTimeout(one, gap * 1000);
      };
      one();
    } else if (d.tease) {
      this._t = setInterval(() => { const e = (Date.now() - t0) / 1000; if (e > d.tease) { clearInterval(this._t); V(0); return done(); } V(Math.random() < 0.35 ? 8 + Math.random() * 12 : 0); }, 2500);
    } else done();
  },
};
if (!IS_MENU) setInterval(() => { try { MissionAct.tick(); } catch {} }, 2000);

/* Bouton « Copier le journal » sous chaque journal (pour diagnostiquer un souci) */
(() => {
  const l = document.getElementById("log"); if (!l || l.classList.contains("hidden")) return;
  const b = document.createElement("button"); b.textContent = "Copier le journal"; b.style.marginTop = "8px";
  b.onclick = async () => {
    const txt = `BPlaysure · ${document.title} · ${navigator.userAgent}\n` + l.textContent;
    try { await navigator.clipboard.writeText(txt); b.textContent = "Copié ✓"; }
    catch { if (!nativeCall("share", txt)) b.textContent = "Copie impossible"; }
    setTimeout(() => { b.textContent = "Copier le journal"; }, 2000);
  };
  l.after(b);
})();
