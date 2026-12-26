/* ======================================================================
 * Caméra en direct pour la télécommande
 *  - Sub (role "w", pages avec caméra) : partage sa caméra au Maître s'il l'a autorisé
 *    (réglage par Maître, cfg.cam). Vidéo directe WebRTC si le débit est bon,
 *    sinon « schéma » : seulement les dessins de l'IA (squelette, repères), jamais l'image.
 *  - Maître (role "r", remote.html) : demande le flux, l'affiche, choisit Auto / Schéma.
 * Signalisation par la liaison chiffrée existante (messages { t: "lc", k: … }).
 * Rien n'est enregistré, nulle part.
 * Nécessite common.js et outdoor.js (et partner.js côté Sub).
 * ====================================================================== */
"use strict";

const LiveCam = {
  ICE: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }, { urls: "stun:stun.cloudflare.com:3478" }],
  GOOD_BPS: 250000,       // en dessous (≈ 6 s de suite), on passe au schéma
  role: null, pc: null, mode: "off", why: "", _p: Promise.resolve(),
  tx(o){ return Link.send({ t: "lc", ...o }); },
  closePc(){
    const pc = this.pc; this.pc = null; if (pc) { try { pc.ontrack = pc.onicecandidate = pc.onconnectionstatechange = null; pc.close(); } catch {} }
    clearInterval(this.ccT); this.ccT = null; if (this.ccS) { this.ccS.getTracks().forEach(t => t.stop()); this.ccS = null; }
    this.dropSrc();
  },

  /* =========================== Côté Sub =========================== */
  want: 0, wantQ: "auto", killed: false, pausedUntil: 0, retryAt: 0, lowN: 0, lastBytes: 0, lastT: 0, t0: 0, skT: null,
  video(){ return document.getElementById("video"); },
  allowed(){ return typeof Partner !== "undefined" && Partner.started && !!Partner.cfg.cam; },
  camOn(){ const v = this.video(); return !!(v && v.srcObject && v.srcObject.getVideoTracks().some(t => t.readyState === "live")); },
  state(){
    return { ok: typeof Partner !== "undefined" && !!Partner.cfg.cam, has: !!this.video(), cam: this.camOn(), mode: this.mode,
      why: this.why, cut: this.killed || Date.now() < this.pausedUntil };
  },
  initSub(){
    if (this.role || !this.video()) return;
    this.role = "w";
    const b = document.createElement("div"); b.id = "lcBanner"; b.className = "hidden";
    b.innerHTML = `<span id="lcBTxt">🔴 En direct</span><button type="button" id="lcCut">Couper</button>`;
    document.body.appendChild(b);
    document.getElementById("lcCut").onclick = () => this.cut();
    const oc = Partner.cancel.bind(Partner);       // ARRÊT coupe aussi le partage (30 s)
    Partner.cancel = () => { oc(); if (this.mode !== "off") { this.pausedUntil = Date.now() + 30000; this.stop("ARRÊT"); } };
    setInterval(() => this.tickSub(), 1000);
    addEventListener("pagehide", () => this.stop("page fermée"));
  },
  cut(){
    this.killed = true; this.stop("coupé par toi");
    log("📹 Partage de la caméra coupé jusqu'à la fermeture de cet écran.");
    if (typeof toast === "function") toast("📹 Partage coupé", "jusqu'à ce que tu quittes cet écran", "var(--mute)");
  },
  stop(why){
    const was = this.mode;
    clearInterval(this.skT); this.skT = null; this.closePc(); this.mode = "off";
    if (was !== "off") { log("📹 Partage de la caméra arrêté" + (why ? " (" + why + ")" : "") + "."); this.report(); }
    this.banner();
  },
  report(){ if (typeof Partner !== "undefined" && Partner.started) { this.tx({ k: "state", ...this.state() }); Partner.send(true); } },
  tickSub(){
    const wanted = Date.now() - this.want < 15000;
    if (!wanted || !this.allowed() || this.killed || Date.now() < this.pausedUntil || !this.camOn()) {
      if (this.mode !== "off") this.stop(!wanted ? "le Maître a arrêté de regarder" : !this.camOn() ? "caméra éteinte" : "");
      return;
    }
    if (this.mode === "off") {
      if (this.wantQ === "skel" || Date.now() < this.retryAt) this.startSkel(); else this.startVideo();
    } else if (this.mode === "skel" && this.wantQ === "auto" && Date.now() >= this.retryAt) {   // retour en Auto (ou nouvel essai après un débit faible)
      clearInterval(this.skT); this.skT = null; this.retryAt = 0; this.startVideo();
    } else if ((this.mode === "video" || this.mode === "connecting") && this.wantQ === "skel") {
      this.closePc(); this.why = "choisi par le Maître"; this.startSkel();
    } else if (this.mode === "connecting" && Date.now() - this.t0 > 12000) this.fallback("connexion directe impossible sur ce réseau");
    else if (this.mode === "video") this.checkRate();
    this.banner();
  },
  async startVideo(){
    this.closePc(); this.mode = "connecting"; this.t0 = Date.now(); this.why = ""; this.lowN = 0; this.lastBytes = 0; this.lastT = 0;
    this.report();
    try {
      const stream = this.composite(), tr = stream.getVideoTracks()[0];
      const pc = this.pc = new RTCPeerConnection({ iceServers: this.ICE });
      const snd = pc.addTrack(tr, stream);
      pc.onicecandidate = e => { if (e.candidate && this.pc === pc) this.tx({ k: "ice", c: e.candidate.toJSON() }); };
      pc.onconnectionstatechange = () => {
        if (this.pc !== pc) return;
        const s = pc.connectionState;
        if (s === "connected" && this.mode === "connecting") {
          this.mode = "video"; this.t0 = Date.now(); this.limit(snd, tr);
          log("📹 Caméra partagée en direct (vidéo)."); this.report(); this.banner();
        } else if (s === "failed") this.fallback("connexion vidéo perdue");
        else if (s === "disconnected") setTimeout(() => { if (this.pc === pc && pc.connectionState === "disconnected") this.fallback("connexion vidéo perdue"); }, 5000);
      };
      await this.limit(snd, tr);
      const off = await pc.createOffer(); await pc.setLocalDescription(off);
      this.tx({ k: "offer", sdp: pc.localDescription.sdp });
    } catch (e) { this.fallback("vidéo indisponible sur cet appareil"); }
  },
  async limit(snd, tr){   // ≈ 640 px de large, 900 kb/s max : léger pour la 4G
    try {
      const p = snd.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      Object.assign(p.encodings[0], { maxBitrate: 900000, maxFramerate: 20 });
      await snd.setParameters(p);
    } catch {}
  },
  async checkRate(){
    const pc = this.pc; if (!pc || Date.now() - this.t0 < 5000) return;
    let bytes = 0, avail = null;
    try { (await pc.getStats()).forEach(r => {
      if (r.type === "outbound-rtp" && r.kind === "video") bytes += r.bytesSent || 0;
      if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded" && r.availableOutgoingBitrate) avail = r.availableOutgoingBitrate;
    }); } catch { return; }
    const now = Date.now(), rate = this.lastT ? (bytes - this.lastBytes) * 8 / ((now - this.lastT) / 1000) : null;
    this.lastBytes = bytes; this.lastT = now;
    if (rate == null) return;
    const good = avail != null ? avail >= this.GOOD_BPS : rate >= this.GOOD_BPS * 0.6;
    this.lowN = good ? 0 : this.lowN + 1;
    if (this.lowN >= 6) this.fallback("débit trop faible");
  },
  /* Vidéo envoyée = image de la caméra + calques de l'appli (squelette, zones, anneaux) incrustés :
   * le Maître voit exactement ce que voit le Sub, et ça suit tout seul un changement de caméra. */
  /* Lecteur caché, sur une copie du flux caméra : l'aperçu affiché au Sub n'est jamais lu par l'envoi.
   * (Sur certains téléphones Android, lire en continu la <video> affichée pour l'envoyer figeait ou noircissait l'aperçu.) */
  srcVid(){
    const v = this.video(), s = v && v.srcObject, tr = s && s.getVideoTracks()[0];
    if (!tr || tr.readyState !== "live") return v;
    if (this.sv && this.svFrom === tr && this.sv.srcObject && this.sv.srcObject.getVideoTracks().some(t => t.readyState === "live")) return this.sv;
    this.dropSrc();
    const sv = this.sv = document.createElement("video"); sv.muted = true; sv.playsInline = true; sv.setAttribute("playsinline", "");
    try { sv.srcObject = new MediaStream([tr.clone()]); sv.play().catch(() => {}); this.svFrom = tr; } catch { this.sv = null; return v; }
    return sv;
  },
  dropSrc(){ if (this.sv) { try { this.sv.srcObject.getTracks().forEach(t => t.stop()); } catch {} this.sv.srcObject = null; this.sv = null; } this.svFrom = null; },
  composite(){
    const v0 = this.video(), c = this.cc || (this.cc = document.createElement("canvas"));
    const draw = () => {
      const v = this.srcVid() || v0;
      if (!v.videoWidth) return;
      const W = Math.min(640, v.videoWidth), H = Math.round(W * v.videoHeight / v.videoWidth);
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      const x = c.getContext("2d"); x.drawImage(v, 0, 0, W, H); this.drawOverlays(x, W, H);
    };
    draw(); clearInterval(this.ccT); this.ccT = setInterval(draw, 50);
    this.ccS = c.captureStream(20);
    return this.ccS;
  },
  /* calques <canvas> dessinés par l'appli au-dessus de la vidéo, recalés sur l'image */
  drawOverlays(x, W, H){
    const v = this.video(), wrap = v.closest(".camWrap") || v.parentElement;
    const ovs = [...wrap.querySelectorAll("canvas")].filter(c => c.width > 0 && c.height > 0 && c !== this.cc && c !== this.skc);
    const vr = v.getBoundingClientRect();
    for (const o of ovs) {
      const r = o.getBoundingClientRect();
      if (vr.width > 0 && r.width > 0) x.drawImage(o, (r.left - vr.left) / vr.width * W, (r.top - vr.top) / vr.height * H, r.width / vr.width * W, r.height / vr.height * H);
      else x.drawImage(o, 0, 0, W, H);
    }
    return ovs.length;
  },
  fallback(why){
    this.closePc(); this.why = why; this.retryAt = Date.now() + 120000;   // nouvel essai vidéo dans 2 min
    log("📹 " + why + " : passage au schéma (aucune image envoyée).");
    this.startSkel();
  },
  startSkel(){
    this.mode = "skel"; clearInterval(this.skT); this.skT = setInterval(() => this.sendSk(), 340);
    this.report(); this.banner();
  },
  /* Schéma : uniquement les calques dessinés par l'appli au-dessus de la vidéo (jamais la vidéo elle-même) */
  sendSk(){
    const v = this.video(); if (!v) return;
    const W = 240, H = Math.round(W * ((v.videoHeight || 480) / (v.videoWidth || 640)));
    const c = this.skc || (this.skc = document.createElement("canvas")); c.width = W; c.height = H;
    const x = c.getContext("2d"); x.fillStyle = "#190D14"; x.fillRect(0, 0, W, H);
    if (!this.drawOverlays(x, W, H)) { x.fillStyle = "#888"; x.font = "14px sans-serif"; x.textAlign = "center"; x.fillText("Pas de schéma pour cette appli", W / 2, H / 2); }
    let url; try { url = c.toDataURL("image/webp", 0.6); } catch { return; }
    if (!url.startsWith("data:image/webp")) url = c.toDataURL("image/jpeg", 0.6);
    if (url.length > 90000) return;
    if (url === this._lastSk && Date.now() - this._lastSkT < 3000) return;
    this._lastSk = url; this._lastSkT = Date.now();
    this.tx({ k: "sk", img: url });
  },
  banner(){
    const b = document.getElementById("lcBanner"); if (!b) return;
    const on = this.mode !== "off";
    b.classList.toggle("hidden", !on);
    if (on) document.getElementById("lcBTxt").textContent = `🔴 ${typeof Partner !== "undefined" ? Partner.masterName : "Ton Maître"} voit ${this.mode === "skel" ? "le schéma (sans image)" : this.mode === "connecting" ? "ta caméra (connexion…)" : "ta caméra en direct"}`;
  },
  rxSub(m){
    switch (m.k) {
      case "want": this.want = Date.now(); this.wantQ = m.q === "skel" ? "skel" : "auto"; if (m.first) this.report(); break;
      case "stop": this.want = 0; this.stop("le Maître a arrêté de regarder"); break;
      case "answer": { const pc = this.pc; if (pc) this._p = this._p.then(() => pc.setRemoteDescription({ type: "answer", sdp: m.sdp })).catch(() => {}); break; }
      case "ice": { const pc = this.pc; if (pc && m.c) this._p = this._p.then(() => pc.addIceCandidate(m.c)).catch(() => {}); break; }
    }
  },

  /* =========================== Côté Maître (télécommande) =========================== */
  watching: false, q: "auto", sub: null, lastSkAt: 0, lastWant: 0,
  initRemote(){
    this.role = "r"; this.q = store.get("lcQ", "auto");
    const q = document.getElementById("lcQ"); q.value = this.q;
    q.onchange = () => { this.q = q.value; store.set("lcQ", this.q); if (this.watching) this.tx({ k: "want", q: this.q }); };
    document.getElementById("lcGo").onclick = () => this.watching ? this.unwatch() : this.watch();
    // plein écran : la vue passe par-dessus toute la page ; sur PC / navigateur on demande aussi le vrai plein écran
    const full = on => {
      const v = document.getElementById("lcView"), b = document.getElementById("lcFull");
      // sortie de la carte pendant le plein écran : un parent animé ou transformé l'empêcherait de couvrir l'écran
      if (on && v.parentNode !== document.body) { this._ph = document.createComment("lcView"); v.before(this._ph); document.body.appendChild(v); }
      if (!on && this._ph) { this._ph.replaceWith(v); this._ph = null; }
      v.classList.toggle("big", on); document.body.classList.toggle("lcBig", on);
      VidMirror.set(document.getElementById("lcVid"), v, on, "contain");   // sinon écran noir sur Android
      b.textContent = on ? "✕" : "⛶"; b.title = b.ariaLabel = on ? "Quitter le plein écran" : "Plein écran";
      try {
        if (on && !document.fullscreenElement && v.requestFullscreen && !window.AndroidBridge) v.requestFullscreen().catch(() => {});
        if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
      } catch {}
      try { if (on && screen.orientation && screen.orientation.lock) screen.orientation.lock("landscape").catch(() => {}); if (!on && screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch {}
    };
    document.getElementById("lcFull").onclick = () => full(!document.getElementById("lcView").classList.contains("big"));
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && document.getElementById("lcView").classList.contains("big") && !window.AndroidBridge) full(false); });
    const sk = document.getElementById("lcShock"); if (sk) sk.onclick = () => { if (typeof shock === "function") shock(); };
    const st = document.getElementById("lcStop"); if (st) st.onclick = () => { const s = document.getElementById("stopR"); if (s) s.click(); };
    setInterval(() => this.tickR(), 1000);
  },
  watch(){ this.watching = true; this.lastWant = 0; this.tickR(); this.ui(); log("📹 Demande de la caméra du Sub…"); },
  unwatch(){
    this.watching = false; this.tx({ k: "stop" }); this.closePc();
    const v = document.getElementById("lcVid"); v.srcObject = null; document.getElementById("lcImg").removeAttribute("src");
    this.ui();
  },
  tickR(){
    if (this.watching && Link.peerLive && Date.now() - this.lastWant > 4000) { this.tx({ k: "want", q: this.q, first: !this.lastWant }); this.lastWant = Date.now(); }
    this.ui();
  },
  peer(st){ this.sub = st && st.cam ? st.cam : null; },
  rxR(m){
    if (!this.watching && m.k !== "state") return;
    switch (m.k) {
      case "offer": {
        this.closePc();
        const pc = this.pc = new RTCPeerConnection({ iceServers: this.ICE });
        pc.ontrack = e => { const v = document.getElementById("lcVid"); v.srcObject = e.streams[0] || new MediaStream([e.track]); v.play().catch(() => {}); this.ui(); };
        pc.onicecandidate = e => { if (e.candidate && this.pc === pc) this.tx({ k: "ice", c: e.candidate.toJSON() }); };
        this._p = this._p.then(async () => {
          await pc.setRemoteDescription({ type: "offer", sdp: m.sdp });
          const a = await pc.createAnswer(); await pc.setLocalDescription(a);
          this.tx({ k: "answer", sdp: pc.localDescription.sdp });
        }).catch(() => {});
        break;
      }
      case "ice": { const pc = this.pc; if (pc && m.c) this._p = this._p.then(() => pc.addIceCandidate(m.c)).catch(() => {}); break; }
      case "sk": document.getElementById("lcImg").src = m.img; this.lastSkAt = Date.now(); break;
      case "state":
        this.sub = { ...(this.sub || {}), ...m };
        if (m.mode !== "video" && m.mode !== "connecting") { this.closePc(); document.getElementById("lcVid").srcObject = null; }
        break;
    }
    this.ui();
  },
  ui(){
    const $$ = id => document.getElementById(id), s = this.sub, live = Link.peerLive;
    const sec = $$("secCam"); if (!sec) return;
    $$("lcGo").textContent = this.watching ? "■ Arrêter" : "▶ Regarder";
    $$("lcGo").classList.toggle("primary", !this.watching);
    const mode = s ? s.mode : "off";
    const showVid = this.watching && mode === "video" && $$("lcVid").srcObject;
    const showImg = this.watching && mode === "skel" && Date.now() - this.lastSkAt < 8000;
    $$("lcVid").classList.toggle("hidden", !showVid);
    $$("lcImg").classList.toggle("hidden", !showImg);
    let msg = "";
    if (!live) msg = "Sub hors ligne.";
    else if (!s || !s.ok) msg = "Le Sub n'a pas autorisé le partage de sa caméra. Il ou elle l'active dans Partenaire → Je porte.";
    else if (!s.has) msg = "Le Sub n'est pas dans une appli avec caméra.";
    else if (s.cut) msg = "Le Sub a coupé le partage.";
    else if (!s.cam) msg = "Caméra du Sub éteinte : l'image s'affichera dès qu'elle sera démarrée.";
    else if (!this.watching) msg = "Appuie sur ▶ Regarder pour voir ce qui se passe.";
    else if (mode === "connecting" || (mode === "video" && !showVid)) msg = "Connexion vidéo…";
    else if (mode === "skel" && !showImg) msg = "Chargement du schéma…";
    else if (mode === "off") msg = "En attente du Sub…";
    $$("lcMsg").textContent = msg; $$("lcMsg").classList.toggle("hidden", !msg);
    if ($$("secCam")) $$("secCam").classList.toggle("hidden", !(live && s && s.ok && s.has));   // rien à montrer : pas de volet caméra
    $$("lcBadge").classList.toggle("hidden", !(showImg));
    $$("lcBadge").textContent = "Schéma" + (s && s.why ? " · " + s.why : "");
    $$("lcSum").textContent = !this.watching ? (s && s.ok ? "autorisée" : "") : mode === "video" ? "🔴 vidéo en direct" : mode === "skel" ? "🔴 schéma" : "…";
  },
};

/* Sub : branché automatiquement sur les pages qui ont une caméra */
if (typeof Partner !== "undefined") addEventListener("load", () => { try { LiveCam.initSub(); } catch (e) { console.warn(e); } });
