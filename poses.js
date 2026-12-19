/* =====================================================================
 * Bibliothèque des poses (Posture Trainer) — partagée entre « Faire les poses » et « Tenir la pose ».
 * fig : silhouette de face dans un carré 0–100 (H tête, S épaules, E coudes, W poignets, P hanches,
 * K genoux, A chevilles ; [gauche de l'image, droite de l'image]).
 * ===================================================================== */
const POSES = [
  { id: "attention", fr: "Garde-à-vous", en: "Attention", grp: "Debout", desc: "Debout, pieds joints, bras le long du corps, regard droit.",
    fig: { H: [50, 9], S: [[42, 21], [58, 21]], E: [[39, 35], [61, 35]], W: [[39, 49], [61, 49]], P: [[45, 49], [55, 49]], K: [[47, 70], [53, 70]], A: [[48, 91], [52, 91]] } },
  { id: "wait", fr: "Attente", en: "Wait", grp: "Debout", desc: "Debout, pieds légèrement écartés, mains dans le dos.",
    fig: { H: [50, 9], S: [[42, 21], [58, 21]], E: [[37, 37], [63, 37]], W: [[46, 47], [54, 47]], P: [[45, 49], [55, 49]], K: [[45, 70], [55, 70]], A: [[44, 91], [56, 91]] }, hidden: ["W"] },
  { id: "wall", fr: "Au mur", en: "Wall", grp: "Debout", desc: "De dos à la caméra, jambes écartées, mains en haut contre le mur.",
    fig: { H: [50, 14], S: [[42, 24], [58, 24]], E: [[36, 12], [64, 12]], W: [[43, 3], [57, 3]], P: [[45, 52], [55, 52]], K: [[40, 72], [60, 72]], A: [[33, 93], [67, 93]] }, back: true },
  { id: "service", fr: "À ton service", en: "At your service", grp: "Debout", desc: "Debout, mains jointes devant toi, à hauteur du bassin.",
    fig: { H: [50, 9], S: [[42, 21], [58, 21]], E: [[40, 37], [60, 37]], W: [[49, 51], [51, 51]], P: [[45, 49], [55, 49]], K: [[46, 70], [54, 70]], A: [[46, 91], [54, 91]] } },
  { id: "inspection", fr: "Inspection", en: "Inspection", grp: "Debout", desc: "Debout, pieds écartés, mains derrière la tête, coudes bien ouverts.",
    fig: { H: [50, 12], S: [[42, 23], [58, 23]], E: [[29, 13], [71, 13]], W: [[45, 8], [55, 8]], P: [[45, 50], [55, 50]], K: [[43, 71], [57, 71]], A: [[40, 92], [60, 92]] } },
  { id: "kneel", fr: "À genoux", en: "Kneel", grp: "À genoux", desc: "À genoux assis·e sur les talons, genoux serrés, mains sur les cuisses.",
    fig: { H: [50, 26], S: [[42, 38], [58, 38]], E: [[39, 54], [61, 54]], W: [[45, 70], [55, 70]], P: [[45, 64], [55, 64]], K: [[46, 82], [54, 82]], A: [[46, 86], [54, 86]] } },
  { id: "nadu", fr: "Nadu", en: "Nadu", grp: "À genoux", desc: "À genoux sur les talons, genoux grand écartés, mains sur les cuisses paumes vers le haut.",
    fig: { H: [50, 26], S: [[42, 38], [58, 38]], E: [[37, 55], [63, 55]], W: [[37, 72], [63, 72]], P: [[45, 64], [55, 64]], K: [[29, 82], [71, 82]], A: [[44, 86], [56, 86]] } },
  { id: "ready", fr: "Prête à servir", en: "Ready to please", grp: "À genoux", desc: "À genoux, genoux écartés, penché·e en avant, mains au sol devant toi.",
    fig: { H: [50, 38], S: [[42, 48], [58, 48]], E: [[43, 66], [57, 66]], W: [[46, 86], [54, 86]], P: [[45, 68], [55, 68]], K: [[28, 84], [72, 84]], A: [[44, 88], [56, 88]] } },
  { id: "collar", fr: "Mets-moi le collier", en: "Collar me", grp: "À genoux", desc: "À genoux, genoux écartés, mains derrière la tête, nuque dégagée.",
    fig: { H: [50, 26], S: [[42, 38], [58, 38]], E: [[31, 26], [69, 26]], W: [[45, 22], [55, 22]], P: [[45, 64], [55, 64]], K: [[30, 82], [70, 82]], A: [[44, 86], [56, 86]] } },
  { id: "humble", fr: "Humble", en: "Humble", grp: "Au sol", desc: "À genoux, front au sol, bras tendus devant toi (face à la caméra).",
    fig: { H: [50, 80], S: [[41, 62], [59, 62]], E: [[39, 76], [61, 76]], W: [[44, 92], [56, 92]], P: [[43, 34], [57, 34]], K: [[38, 66], [62, 66]], A: [[40, 74], [60, 74]] } },
  { id: "stool", fr: "Tabouret", en: "Stool", grp: "Au sol", desc: "À genoux replié·e sur toi-même, front au sol, bras contre le corps (de profil).",
    fig: { H: [82, 82], S: [[72, 70], [72, 70]], E: [[66, 84], [66, 84]], W: [[54, 86], [54, 86]], P: [[38, 58], [38, 58]], K: [[56, 84], [56, 84]], A: [[28, 86], [28, 86]] } },
  { id: "table", fr: "Table", en: "Table", grp: "Au sol", desc: "À quatre pattes, dos plat, bras tendus (de profil).",
    fig: { H: [84, 38], S: [[73, 44], [73, 44]], E: [[74, 60], [74, 60]], W: [[75, 76], [75, 76]], P: [[35, 44], [35, 44]], K: [[35, 74], [35, 74]], A: [[12, 76], [12, 76]] } },
  { id: "floor", fr: "Au sol", en: "Floor", grp: "Au sol", desc: "Allongé·e à plat ventre, jambes tendues, bras le long du corps (de profil).",
    fig: { H: [90, 78], S: [[79, 80], [79, 80]], E: [[70, 82], [70, 82]], W: [[59, 82], [59, 82]], P: [[48, 80], [48, 80]], K: [[29, 81], [29, 81]], A: [[9, 82], [9, 82]] } },
  { id: "doll", fr: "Poupée", en: "Sex doll", grp: "Au sol", desc: "Allongé·e sur le côté ou le dos, jambes pliées, membres relâchés.",
    fig: { H: [82, 58], S: [[72, 62], [72, 62]], E: [[80, 74], [64, 72]], W: [[88, 80], [58, 82]], P: [[46, 62], [46, 62]], K: [[30, 52], [30, 66]], A: [[12, 60], [14, 74]] } },
];
const POSE = Object.fromEntries(POSES.map(p => [p.id, p]));

/* Silhouette → 33 points au format MediaPipe ([x, y, visibilité], coordonnées 0–1 de l'image).
 * cx, top, h : place et taille sur l'image ; ar : largeur / hauteur de l'image. */
function figToLandmarks(p, { cx = 0.5, top = 0.06, h = 0.88, ar = 4 / 3 } = {}){
  const P = Array.from({ length: 33 }, () => [0, 0, 0]), f = p.fig;
  const at = (q, dx = 0, dy = 0) => [cx + ((q[0] + dx) - 50) / 100 * h / ar, top + (q[1] + dy) / 100 * h, 1];
  // de face, la gauche de l'image est le côté DROIT de la personne (sauf de dos)
  const [L, Rr] = p.back ? [0, 1] : [1, 0];
  const pair = (k, iLeft, iRight) => { if (!f[k]) return; P[iLeft] = at(f[k][L]); P[iRight] = at(f[k][Rr]); };
  P[0] = at(f.H); P[2] = at(f.H, p.back ? -2 : 2, -2); P[5] = at(f.H, p.back ? 2 : -2, -2); P[7] = at(f.H, p.back ? -4 : 4, -1); P[8] = at(f.H, p.back ? 4 : -4, -1);
  if (p.back) for (const i of [0, 2, 5]) P[i][2] = 0;            // de dos : visage invisible
  pair("S", 11, 12); pair("E", 13, 14); pair("W", 15, 16); pair("P", 23, 24); pair("K", 25, 26); pair("A", 27, 28);
  for (const k of p.hidden || []) for (const i of { W: [15, 16], E: [13, 14], A: [27, 28], K: [25, 26] }[k] || []) P[i][2] = 0;
  return P;
}
