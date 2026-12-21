'use strict';

// ── Couleurs ──────────────────────────────────────────────
const NAMED={bleu:'#2980b9',rouge:'#e74c3c',vert:'#27ae60',jaune:'#f1c40f',orange:'#e67e22',violet:'#8e44ad',rose:'#e91e8c',marron:'#795548',gris:'#7f8c8d',noir:'#2c3e50',blanc:'#ecf0f1',cyan:'#00bcd4',turquoise:'#1abc9c',emeraude:'#2ecc71',brique:'#c0392b'};
const COL_ALIASES={orage:'orange',indigo:'violet',corail:'rouge',ocre:'orange',bordeaux:'brique',saumon:'rose',lilas:'violet',ecru:'blanc',kaki:'marron',sable:'jaune',azur:'cyan',carmin:'rouge',incarnat:'rose',ecarlate:'rouge',grenat:'brique'};
const NAMED_COLORS=Object.entries(NAMED).map(([k,v])=>({k,v}));

function col(raw){
  if(!raw)return null;
  const k=String(raw).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
  const hex=String(raw).trim();
  return NAMED[COL_ALIASES[k]||k]||(/^#[0-9a-f]{3,8}$/i.test(hex)?hex:null);
}

// ── Catégories emoji ──────────────────────────────────────
// Une catégorie dont la colonne `emoji` est renseignée ne colore pas le fond :
// elle est représentée par son emoji sous le numéro du département.
function isEmoCat(c){return !!c.emoji&&!isValCat(c);}

// ── Catégories à valeurs ──────────────────────────────────
// Colonne `valeurs` de la table des catégories : une entrée par valeur, séparées par « ; » ou un retour à la ligne,
//   valeur=couleur libellé      ex. « 1=#ffffb2 Faible; 2=#fecc5c; 3=orange Moyen; 4=#f03b20; 5=#bd0026 Fort »
// La valeur d'un département pour la catégorie est dans la colonne `valeur` de la table des affiliations.
// Une catégorie à valeurs active s'affiche seule (pas de cumul avec d'autres catégories).
const UNKNOWN_VAL_COLOR='#9e9e9e';   // valeur absente ou hors échelle
const DEFAULT_SCALE=[[`1`,`#ffffb2`],[`2`,`#fecc5c`],[`3`,`#fd8d3c`],[`4`,`#f03b20`],[`5`,`#bd0026`]];
// Clé de comparaison : « 3 », « 3.0 » et 3 sont la même valeur ; texte comparé sans casse
function valKey(v){
  const s=String(v??``).trim();if(!s)return ``;
  const n=Number(s.replace(`,`,`.`));
  return Number.isFinite(n)?String(n):s.toLowerCase();
}
// Éléments d'une liste Grist (['L', …] ou tableau simple) ; null si la valeur n'est pas une liste
function listItems(raw){
  if(!Array.isArray(raw))return null;
  return raw[0]===`L`?raw.slice(1):raw;
}
function parseScale(raw){
  const out=[],seen=new Set();
  // Liste de choix Grist : chaque choix est une entrée
  const items=listItems(raw);
  const text=items?items.join(`;`):String(raw??``);
  for(const part of text.split(/[;\n]/)){
    // « valeur = couleur libellé » : découpage au premier « = » puis au premier blanc
    // (pas de regex à quantificateurs voisins, coûteuse en retour arrière sur une saisie longue)
    const eq=part.indexOf(`=`);if(eq<0)continue;
    const value=part.slice(0,eq).trim(),rest=part.slice(eq+1).trim();if(!value||!rest)continue;
    const sp=rest.search(/\s/),couleur=sp<0?rest:rest.slice(0,sp),label=sp<0?``:rest.slice(sp).trim();
    const key=valKey(value);
    if(!key||seen.has(key))continue;
    seen.add(key);
    out.push({value,key,couleur,color:col(couleur),label});
  }
  return out;
}
function serializeScale(scale){return scale.map(s=>`${s.value}=${s.couleur}`+(s.label?' '+s.label:'')).join('; ');}
function isValCat(c){return (c.scale||[]).length>0;}
// Niveau d'échelle correspondant à une valeur :
//  - correspondance exacte d'abord (valeurs texte ou numériques) ;
//  - sinon, pour une valeur numérique, le premier niveau numérique supérieur ou égal :
//    chaque niveau couvre ]niveau précédent ; niveau] (ex. 2,4 → 3 ; 0,5 → 1) ;
//  - au-delà du dernier niveau : hors échelle (null).
function scaleLevel(scale,raw){
  const key=valKey(raw);if(!key)return null;
  const exact=scale.find(s=>s.key===key);if(exact)return exact;
  const v=Number(key);if(!Number.isFinite(v))return null;
  let best=null;
  for(const s of scale){const n=Number(s.key);if(Number.isFinite(n)&&n>=v&&(!best||n<Number(best.key)))best=s;}
  return best;
}
// Intervalle couvert par un niveau numérique (légende) : « X ≤ 1 », « 1 < X ≤ 2 »…
// Un niveau texte est affiché tel quel.
function levelRange(scale,s){
  const n=Number(s.key);if(!Number.isFinite(n))return s.value;
  let prev=null;
  for(const o of scale){const m=Number(o.key);if(Number.isFinite(m)&&m<n&&(prev===null||m>prev))prev=m;}
  return prev===null?`X ≤ ${fmtVal(n)}`:`${fmtVal(prev)} < X ≤ ${fmtVal(n)}`;
}
// Valeur affichée (format français pour les nombres : 2,4)
function fmtVal(raw){return typeof raw===`number`?raw.toLocaleString(`fr-FR`,{maximumFractionDigits:6}):String(raw??``);}
// Entrée d'échelle d'un département pour une catégorie à valeurs : null si non affecté.
// exact = la valeur saisie est exactement un niveau (sinon elle a été rattachée au niveau supérieur)
function deptScaleEntry(d,cat){
  if(!d?.catIds.includes(cat._id))return null;
  const raw=d.catVals[cat._id],key=valKey(raw),entry=scaleLevel(cat.scale,raw);
  return{key:entry?entry.key:key,raw,entry,exact:!!entry&&entry.key===key};
}

// Catégories réellement affichées : une catégorie à valeurs active s'affiche seule
function shownCats(){const act=APP.cats.filter(c=>c.active);const v=act.find(isValCat);return v?[v]:act;}
function activeValCat(){return shownCats().find(isValCat)||null;}
function activeColorCats(){return shownCats().filter(c=>!isEmoCat(c)&&!isValCat(c));}
function activeEmoCats(){return shownCats().filter(isEmoCat);}
// ── Sécurité : construction du HTML ───────────────────────
// Tout HTML est construit avec le gabarit html`…` : chaque ${valeur} y est échappée
// automatiquement, sauf ce qui a déjà été produit par html`…`.
//   - tableau de html`…`  → concaténé (ne pas faire .join(), qui produirait du texte échappé)
//   - null / undefined / false → rien
//   - insertion dans la page → setHtml(element, html`…`) ; jamais .innerHTML directement
//   - aucun gestionnaire inline (onclick="…") : la CSP de la page les bloque (pas de 'unsafe-inline'
//     dans script-src) ; utiliser data-click / data-change… (voir « Actions de l'interface »)
// Règles vérifiées automatiquement : node tools/check-html.mjs (voir tools/README.md).
class SafeHtml{constructor(s){this.s=s;}toString(){return this.s;}}
function escHtml(s){return String(s).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));}
function htmlPart(v){
  if(v instanceof SafeHtml)return v.s;
  if(Array.isArray(v))return v.map(htmlPart).join('');
  if(v===null||v===undefined||v===false)return '';
  return escHtml(v);
}
function html(strings,...vals){
  let out=strings[0];
  for(let i=0;i<vals.length;i++)out+=htmlPart(vals[i])+strings[i+1];
  return new SafeHtml(out);
}
function setHtml(el,h){
  if(!(h instanceof SafeHtml))throw new TypeError(`setHtml attend un gabarit html\`…\``);
  el.innerHTML=h.s;
}

// ── Actions de l'interface ────────────────────────────────
// Les éléments désignent l'action à exécuter, sans code JavaScript dans la page :
//   <button data-click="setMode" data-args='["unique"]'>   → setMode("unique")
//   <select data-change="setBase" data-arg="value">         → setBase(valeur de la liste)
//   data-args : arguments fixes (tableau JSON) ; dans un gabarit : data-args="${args(a, b)}"
//   data-arg  : ajoute en dernier argument "value" (valeur), "checked" (case cochée) ou "el" (l'élément)
//   data-keydown : déclenché par la touche Entrée
// Seules les fonctions de la liste blanche ACTIONS (en fin de fichier) peuvent être appelées.
function args(...v){return JSON.stringify(v);}
// Promesse lancée sans attendre son résultat (action, rafraîchissement…) : ses erreurs sont
// journalisées au lieu de finir en rejet non géré. Accepte aussi une valeur non-promesse.
function runAsync(p){Promise.resolve(p).catch(e=>console.error(e));}
function bindActions(actions){
  for(const type of [`click`,`change`,`input`,`keydown`]){
    document.addEventListener(type,e=>{
      const el=e.target instanceof Element?e.target.closest(`[data-${type}]`):null;
      if(!el||(type===`keydown`&&e.key!==`Enter`))return;
      const name=el.getAttribute(`data-${type}`);
      const fn=Object.hasOwn(actions,name)?actions[name]:null;
      if(typeof fn!==`function`){console.warn(`Action inconnue : ${name}`);return;}
      let list;
      try{list=el.dataset.args?JSON.parse(el.dataset.args):[];}catch(_){console.warn(`data-args invalide :`,el.dataset.args);return;}
      if(!Array.isArray(list))return;
      const a=el.dataset.arg;
      if(a===`value`)list.push(el.value);else if(a===`checked`)list.push(el.checked);else if(a===`el`)list.push(el);
      runAsync(fn(...list));
    });
  }
}
// Emojis à afficher pour un département (catégories emoji actives auxquelles il appartient)
function deptEmojis(code){
  const d=deptAt(code);if(!d?.visible)return [];
  return activeEmoCats().filter(c=>d.catIds.includes(c._id)).map(c=>c.emoji);
}

// ── DOM-TOM ───────────────────────────────────────────────
const DT={'971':{el:'m971'},'972':{el:'m972'},'973':{el:'m973'},'974':{el:'m974'},'976':{el:'m976'}};
// GeoJSON embarqué (évite les requêtes réseau vers github)
const DT_GEOJSON={"971":{"type":"Feature","properties":{"code":"971"},"geometry":{"type":"MultiPolygon","coordinates":[[[[-61.63356,15.83977],[-61.65092,15.84865],[-61.63513,15.87096],[-61.61436,15.85533],[-61.63356,15.83977]]],[[[-61.11993,16.16716],[-61.13124,16.17236],[-61.10722,16.17219],[-61.11993,16.16716]]],[[[-61.00982,16.34998],[-61.00528,16.33151],[-61.09724,16.29052],[-61.09063,16.31183],[-61.00982,16.34998]]],[[[-61.59328,15.85253],[-61.60665,15.85713],[-61.57159,15.88257],[-61.56645,15.87097],[-61.59328,15.85253]]],[[[-61.32312,15.94961],[-61.31902,15.97592],[-61.27569,16.00729],[-61.23309,15.98571],[-61.19587,15.92129],[-61.23449,15.87904],[-61.27918,15.86653],[-61.33102,15.89811],[-61.33706,15.94149],[-61.32312,15.94961]]],[[[-61.80606,16.268],[-61.78744,16.33574],[-61.74328,16.36201],[-61.6712,16.31787],[-61.60233,16.30341],[-61.62691,16.28053],[-61.61353,16.26765],[-61.59864,16.2817],[-61.5974,16.26605],[-61.57612,16.28512],[-61.5495,16.27757],[-61.54455,16.22534],[-61.57992,16.23688],[-61.59043,16.19325],[-61.5777,16.14286],[-61.56086,16.13114],[-61.57038,16.11394],[-61.55534,16.05324],[-61.61918,15.97173],[-61.70767,15.94891],[-61.71514,15.98258],[-61.76954,16.05873],[-61.78233,16.2144],[-61.80606,16.268]]],[[[-61.53048,16.21784],[-61.55448,16.28813],[-61.54113,16.28962],[-61.52963,16.33921],[-61.49371,16.35409],[-61.49504,16.37674],[-61.52575,16.39467],[-61.54148,16.43762],[-61.46475,16.51429],[-61.41005,16.46739],[-61.40538,16.38453],[-61.37951,16.34371],[-61.29705,16.32779],[-61.2595,16.3043],[-61.24326,16.27317],[-61.17373,16.2448],[-61.25567,16.25601],[-61.46419,16.19676],[-61.53048,16.21784]]]]}},"972":{"type":"Feature","properties":{"code":"972"},"geometry":{"type":"MultiPolygon","coordinates":[[[[-61.11754,14.62759],[-61.15676,14.65651],[-61.18484,14.70852],[-61.17725,14.74619],[-61.22716,14.80256],[-61.20656,14.86166],[-61.13884,14.87777],[-61.02916,14.83036],[-60.95805,14.73656],[-60.93463,14.76183],[-60.87463,14.77476],[-60.87271,14.7582],[-60.8968,14.76124],[-60.89555,14.73347],[-60.92586,14.75076],[-60.94313,14.74335],[-60.94473,14.72283],[-60.92541,14.72149],[-60.93311,14.70768],[-60.91394,14.7162],[-60.90072,14.69878],[-60.94304,14.66928],[-60.92899,14.65294],[-60.88296,14.66549],[-60.90603,14.64819],[-60.88859,14.64131],[-60.89906,14.62145],[-60.87018,14.61953],[-60.87246,14.59631],[-60.85186,14.59473],[-60.8453,14.55941],[-60.82547,14.56838],[-60.83687,14.51169],[-60.82353,14.51307],[-60.8106,14.47978],[-60.82372,14.47184],[-60.80949,14.46019],[-60.83466,14.42287],[-60.84891,14.42711],[-60.83871,14.41063],[-60.86881,14.39456],[-60.89318,14.41918],[-60.86608,14.47046],[-60.89902,14.44767],[-60.9101,14.46892],[-60.97449,14.46803],[-60.98039,14.48205],[-60.99157,14.46633],[-61.03251,14.47708],[-61.05612,14.45394],[-61.07989,14.46872],[-61.08541,14.50529],[-61.10117,14.50817],[-61.08771,14.53411],[-61.0522,14.56242],[-61.02747,14.53497],[-60.98976,14.55024],[-61.02427,14.5848],[-61.01895,14.6117],[-61.03974,14.60647],[-61.03688,14.59263],[-61.09042,14.59864],[-61.11754,14.62759]]],[[[-60.88901,14.68959],[-60.89875,14.69637],[-60.87923,14.69258],[-60.88901,14.68959]]]]}},"973":{"type":"Feature","properties":{"code":"973"},"geometry":{"type":"Polygon","coordinates":[[[-53.46939,5.56526],[-53.28022,5.54305],[-53.25077,5.52123],[-53.30056,5.5529],[-53.27474,5.56324],[-53.13142,5.50816],[-53.07247,5.46828],[-53.02008,5.45805],[-52.99557,5.43198],[-52.99695,5.45973],[-52.94077,5.4497],[-52.8551,5.37761],[-52.83165,5.33329],[-52.66638,5.20027],[-52.6277,5.14633],[-52.55644,5.10698],[-52.55225,5.08784],[-52.41635,4.98177],[-52.36473,4.92075],[-52.30229,4.95135],[-52.18595,4.82164],[-52.14575,4.79091],[-52.11003,4.78476],[-52.00623,4.70183],[-51.91607,4.66885],[-51.86183,4.67209],[-51.83605,4.65428],[-51.7897,4.5907],[-51.75238,4.41825],[-51.71188,4.38806],[-51.69226,4.39508],[-51.71922,4.35284],[-51.71047,4.31221],[-51.66093,4.22659],[-51.61907,4.20109],[-51.6477,4.0795],[-51.67572,4.03606],[-51.77577,3.97647],[-51.79865,3.88696],[-51.874,3.80317],[-51.92125,3.77839],[-51.9217,3.72428],[-51.9726,3.70546],[-51.98827,3.62773],[-52.07315,3.51557],[-52.19084,3.29674],[-52.23361,3.24068],[-52.25976,3.2531],[-52.29251,3.22642],[-52.30272,3.1729],[-52.32958,3.17188],[-52.33142,3.1385],[-52.35286,3.12796],[-52.32594,3.07781],[-52.39339,2.94462],[-52.37931,2.91299],[-52.42264,2.89034],[-52.52934,2.65161],[-52.55524,2.64031],[-52.52768,2.58105],[-52.53692,2.55864],[-52.56121,2.55029],[-52.5517,2.52086],[-52.59379,2.47793],[-52.61798,2.47524],[-52.61029,2.45247],[-52.64637,2.43212],[-52.66058,2.37398],[-52.8559,2.28163],[-52.9045,2.18672],[-52.93461,2.19434],[-52.94116,2.17861],[-52.98784,2.16808],[-53.05191,2.18985],[-53.07969,2.22221],[-53.13062,2.22548],[-53.22419,2.20113],[-53.24475,2.21113],[-53.2742,2.19034],[-53.27893,2.2187],[-53.22685,2.26403],[-53.30091,2.30706],[-53.31921,2.34505],[-53.33191,2.33409],[-53.34009,2.35197],[-53.35638,2.34789],[-53.37214,2.31304],[-53.43082,2.28861],[-53.46108,2.25353],[-53.54676,2.25253],[-53.60446,2.28073],[-53.65692,2.27948],[-53.65188,2.29612],[-53.66549,2.30208],[-53.68284,2.2928],[-53.69896,2.31118],[-53.73963,2.30581],[-53.74771,2.31984],[-53.72084,2.34995],[-53.75089,2.35803],[-53.7361,2.37245],[-53.76604,2.37557],[-53.83464,2.33232],[-53.81326,2.31142],[-53.88277,2.30883],[-53.88524,2.27513],[-53.90545,2.26069],[-53.9344,2.28111],[-53.94433,2.21536],[-53.99041,2.20914],[-54.02353,2.18137],[-54.0656,2.19679],[-54.10138,2.11176],[-54.1686,2.12948],[-54.18718,2.17891],[-54.22414,2.14983],[-54.34188,2.15183],[-54.33916,2.16931],[-54.36307,2.17967],[-54.36228,2.21178],[-54.41565,2.19483],[-54.42675,2.21456],[-54.4489,2.20353],[-54.47724,2.21331],[-54.49589,2.24863],[-54.54821,2.26951],[-54.51391,2.28084],[-54.53371,2.29254],[-54.53912,2.32474],[-54.58765,2.32163],[-54.60155,2.33666],[-54.56974,2.35418],[-54.53363,2.33363],[-54.50642,2.33807],[-54.50502,2.39113],[-54.47616,2.43541],[-54.41956,2.43688],[-54.3871,2.47037],[-54.34863,2.52474],[-54.31842,2.63001],[-54.26642,2.68884],[-54.26477,2.72319],[-54.20821,2.77775],[-54.19792,2.80436],[-54.20784,2.83126],[-54.18596,2.83786],[-54.17945,2.85855],[-54.19521,2.88498],[-54.19114,2.92529],[-54.16072,2.9686],[-54.18145,2.98374],[-54.16961,3.0156],[-54.19464,3.06535],[-54.17431,3.07257],[-54.17445,3.10932],[-54.19178,3.13499],[-54.21139,3.12774],[-54.20119,3.14196],[-54.21389,3.15021],[-54.18909,3.20636],[-54.17529,3.20611],[-54.13635,3.26604],[-54.06429,3.31269],[-54.05851,3.38547],[-54.01218,3.42707],[-54.00931,3.53556],[-53.98063,3.60836],[-54.00669,3.64855],[-54.04637,3.63315],[-54.08289,3.67444],[-54.0791,3.71359],[-54.12195,3.79271],[-54.19776,3.80551],[-54.1919,3.84741],[-54.23694,3.8605],[-54.24924,3.90887],[-54.29002,3.9358],[-54.31789,4.01481],[-54.35762,4.05018],[-54.32309,4.14444],[-54.39123,4.18717],[-54.38729,4.35405],[-54.41365,4.37546],[-54.44195,4.37081],[-54.43219,4.46316],[-54.45008,4.52592],[-54.42474,4.55499],[-54.41529,4.6065],[-54.43796,4.6426],[-54.42372,4.66549],[-54.42729,4.71498],[-54.46631,4.73988],[-54.47873,4.90356],[-54.44355,4.94013],[-54.41555,5.08471],[-54.37539,5.1079],[-54.27901,5.26252],[-54.1842,5.32338],[-54.01886,5.52147],[-54.0037,5.5731],[-54.01488,5.65248],[-53.96839,5.74519],[-53.79928,5.72392],[-53.5926,5.6083],[-53.46939,5.56526]]]}},"974":{"type":"Feature","properties":{"code":"974"},"geometry":{"type":"Polygon","coordinates":[[[55.25415,-21.10974],[55.2209,-21.07737],[55.2167,-21.03785],[55.27653,-21.00109],[55.28719,-20.92377],[55.32478,-20.93543],[55.39505,-20.88184],[55.45117,-20.87174],[55.64773,-20.91561],[55.69683,-20.96581],[55.70282,-21.01805],[55.73874,-21.07151],[55.83498,-21.16044],[55.80159,-21.25972],[55.80729,-21.33676],[55.77525,-21.36552],[55.64681,-21.38936],[55.4841,-21.35238],[55.39069,-21.29216],[55.33535,-21.27776],[55.29297,-21.22979],[55.2869,-21.16087],[55.25415,-21.10974]]]}},"976":{"type":"Feature","properties":{"code":"976"},"geometry":{"type":"MultiPolygon","coordinates":[[[[45.09984,-12.80194],[45.11262,-12.79396],[45.09389,-12.78454],[45.10248,-12.76653],[45.05164,-12.75623],[45.04258,-12.74402],[45.05777,-12.72699],[45.03981,-12.72219],[45.10501,-12.65074],[45.08825,-12.67017],[45.13052,-12.70045],[45.12544,-12.72734],[45.15483,-12.73668],[45.1662,-12.71753],[45.2142,-12.73244],[45.23979,-12.76123],[45.22564,-12.77427],[45.23791,-12.78482],[45.18407,-12.84207],[45.22206,-12.8719],[45.19246,-12.90576],[45.205,-12.92014],[45.18645,-12.91703],[45.16936,-12.94303],[45.17692,-12.96537],[45.20436,-12.97456],[45.17818,-12.99497],[45.16048,-12.97259],[45.14914,-12.99977],[45.12634,-12.99567],[45.12504,-12.97991],[45.10881,-12.99389],[45.10828,-12.95724],[45.07887,-12.96253],[45.1043,-12.93282],[45.08713,-12.92989],[45.07115,-12.89932],[45.09917,-12.89861],[45.10568,-12.92321],[45.13704,-12.93814],[45.15497,-12.92356],[45.09294,-12.8531],[45.12126,-12.83966],[45.10096,-12.83416],[45.09984,-12.80194]]],[[[45.27135,-12.79331],[45.25451,-12.78111],[45.26808,-12.78945],[45.28464,-12.75883],[45.29999,-12.78423],[45.28765,-12.81726],[45.27135,-12.79331]]]]}}}

// ── Départements découpés (comme la Corse 2A/2B) ──────────
// Contours issus des arrondissements :
//   64A = arrondissement de Bayonne ; 64B = arrondissements de Pau et d'Oloron-Sainte-Marie
//   76A = arrondissements de Rouen et de Dieppe ; 76B = arrondissement du Havre
// Affichés automatiquement si la table des départements contient 64A/64B ou 76A/76B ;
// sinon le département entier (64 ou 76) est affiché.
const SPLIT_GEOJSON={"64A":{"type":"Feature","properties":{"code":"64A","parent":"64"},"geometry":{"type":"Polygon","coordinates":[[[-1.78897,43.37406],[-1.78713,43.35137],[-1.75771,43.34401],[-1.72975,43.29568],[-1.69415,43.31228],[-1.66714,43.31446],[-1.6226,43.30062],[-1.63037,43.28445],[-1.60867,43.25191],[-1.5777,43.25064],[-1.55815,43.27693],[-1.56472,43.28791],[-1.50532,43.29278],[-1.49542,43.28273],[-1.43885,43.26652],[-1.41321,43.27342],[-1.38266,43.25303],[-1.38449,43.19125],[-1.40202,43.17787],[-1.40344,43.15976],[-1.41602,43.14974],[-1.41549,43.12746],[-1.47087,43.09171],[-1.47174,43.08109],[-1.44122,43.04631],[-1.35475,43.02847],[-1.34092,43.08017],[-1.34617,43.09115],[-1.32202,43.11234],[-1.28022,43.11822],[-1.29867,43.09328],[-1.30855,43.06868],[-1.28353,43.06129],[-1.26429,43.04457],[-1.24719,43.04242],[-1.22867,43.05516],[-1.18072,43.03253],[-1.1669,43.03558],[-1.13345,43.01037],[-1.11303,43.02238],[-1.08306,43.00168],[-1.08357,43.01088],[-1.07828,43.0289],[-1.06016,43.03287],[-1.02983,43.0727],[-1.04462,43.11518],[-1.0232,43.13028],[-1.01936,43.15166],[-1.02934,43.17177],[-1.02322,43.19893],[-0.97204,43.21293],[-0.97682,43.23075],[-0.96962,43.25264],[-0.94022,43.26219],[-0.89863,43.31186],[-0.89913,43.33571],[-0.94039,43.35557],[-0.92834,43.37432],[-1.00569,43.40102],[-1.0176,43.42291],[-1.04023,43.43171],[-1.04256,43.45222],[-1.06351,43.46645],[-1.05645,43.48464],[-1.069,43.50845],[-1.04446,43.50948],[-1.0736,43.51939],[-1.10925,43.51413],[-1.1196,43.50151],[-1.16257,43.49154],[-1.16399,43.50839],[-1.13157,43.5107],[-1.17082,43.54561],[-1.19562,43.5461],[-1.21732,43.53074],[-1.28887,43.49873],[-1.3275,43.50492],[-1.36791,43.4949],[-1.41539,43.49717],[-1.43112,43.51461],[-1.46411,43.51978],[-1.4766,43.53935],[-1.50141,43.52695],[-1.52487,43.5297],[-1.54807,43.49597],[-1.563,43.48473],[-1.60145,43.43329],[-1.63911,43.40836],[-1.76202,43.37589],[-1.78897,43.37406]]]}},"64B":{"type":"Feature","properties":{"code":"64B","parent":"64"},"geometry":{"type":"Polygon","coordinates":[[[-1.08357,43.01088],[-1.08306,43.00168],[-1.00644,42.98899],[-1.00051,42.97795],[-0.94645,42.95406],[-0.89973,42.96194],[-0.86503,42.95078],[-0.81002,42.95143],[-0.78781,42.96422],[-0.75164,42.96694],[-0.72507,42.92303],[-0.73499,42.91218],[-0.7253,42.89132],[-0.69899,42.87966],[-0.67865,42.88435],[-0.64886,42.8552],[-0.60363,42.83262],[-0.59274,42.80323],[-0.56886,42.80682],[-0.5706,42.78291],[-0.5512,42.77752],[-0.54381,42.79316],[-0.52288,42.79905],[-0.52482,42.8117],[-0.50965,42.82539],[-0.44431,42.79644],[-0.40924,42.80775],[-0.3926,42.79956],[-0.36798,42.81384],[-0.34754,42.83591],[-0.32148,42.83716],[-0.31344,42.84938],[-0.30707,42.86997],[-0.32717,42.9165],[-0.28159,42.93356],[-0.29228,42.9911],[-0.28724,43.00592],[-0.26484,43.00996],[-0.25994,43.03827],[-0.22443,43.03376],[-0.20043,43.04272],[-0.19915,43.06441],[-0.18776,43.08333],[-0.19098,43.1112],[-0.17087,43.11342],[-0.14613,43.12824],[-0.12625,43.15766],[-0.1177,43.18033],[-0.06787,43.17712],[-0.07253,43.22439],[-0.04587,43.23214],[-0.01701,43.27045],[-0.04439,43.28528],[-0.04612,43.30086],[-0.02487,43.3295],[0.01032,43.32532],[0.0295,43.34615],[-0.00525,43.37376],[-0.00393,43.39347],[0.00966,43.4222],[-0.01653,43.44395],[-0.03371,43.43247],[-0.04275,43.41043],[-0.0696,43.43297],[-0.06575,43.46348],[-0.03396,43.47488],[-0.04932,43.49247],[-0.04013,43.51261],[-0.0644,43.54515],[-0.08894,43.5572],[-0.09678,43.58241],[-0.1216,43.58624],[-0.16045,43.58057],[-0.17293,43.59364],[-0.20474,43.5836],[-0.21061,43.59324],[-0.24284,43.58498],[-0.2764,43.58476],[-0.30369,43.56028],[-0.33596,43.55085],[-0.3536,43.56178],[-0.40604,43.56823],[-0.45204,43.55044],[-0.46344,43.56659],[-0.43347,43.58034],[-0.44993,43.5957],[-0.50766,43.56923],[-0.51059,43.56321],[-0.55717,43.5428],[-0.56707,43.55822],[-0.60084,43.5382],[-0.67081,43.56672],[-0.70097,43.56096],[-0.7181,43.54064],[-0.76828,43.57948],[-0.78178,43.56417],[-0.84267,43.55356],[-0.85564,43.54191],[-0.89669,43.55049],[-0.95091,43.53212],[-0.97583,43.53928],[-0.98987,43.53346],[-0.99339,43.50539],[-1.02651,43.50337],[-1.0736,43.51939],[-1.04446,43.50948],[-1.069,43.50845],[-1.05645,43.48464],[-1.06351,43.46645],[-1.04256,43.45222],[-1.04023,43.43171],[-1.0176,43.42291],[-1.00569,43.40102],[-0.92834,43.37432],[-0.94039,43.35557],[-0.89913,43.33571],[-0.89863,43.31186],[-0.94022,43.26219],[-0.96962,43.25264],[-0.97682,43.23075],[-0.97204,43.21293],[-1.02322,43.19893],[-1.02934,43.17177],[-1.01936,43.15166],[-1.0232,43.13028],[-1.04462,43.11518],[-1.02983,43.0727],[-1.06016,43.03287],[-1.07828,43.0289],[-1.08357,43.01088]],[[-0.14062,43.27194],[-0.13735,43.28574],[-0.11186,43.3104],[-0.09203,43.30047],[-0.09618,43.28548],[-0.07984,43.26237],[-0.10308,43.24282],[-0.12194,43.24335],[-0.14062,43.27194]],[[-0.11552,43.33238],[-0.08727,43.33384],[-0.09014,43.35886],[-0.10333,43.35858],[-0.08317,43.37135],[-0.0625,43.34671],[-0.07504,43.30714],[-0.11031,43.31299],[-0.11552,43.33238]]]}},"76A":{"type":"Feature","properties":{"code":"76A","parent":"76"},"geometry":{"type":"Polygon","coordinates":[[[0.52433,49.82532],[0.53897,49.81075],[0.5696,49.81702],[0.57811,49.78148],[0.55573,49.77809],[0.58431,49.74615],[0.56764,49.73519],[0.59006,49.71416],[0.56416,49.69324],[0.57028,49.67668],[0.633,49.67343],[0.66049,49.68606],[0.67888,49.68579],[0.692,49.65832],[0.6429,49.62779],[0.65498,49.61092],[0.62883,49.58464],[0.6148,49.58038],[0.60015,49.55871],[0.63138,49.52162],[0.62897,49.499],[0.6505,49.50157],[0.66738,49.48584],[0.66218,49.45686],[0.64254,49.44425],[0.6194,49.43167],[0.60081,49.42998],[0.60626,49.4287],[0.63412,49.43446],[0.65978,49.41618],[0.66529,49.402],[0.77366,49.41808],[0.80353,49.41665],[0.82656,49.39504],[0.86085,49.39535],[0.88532,49.38352],[0.91812,49.38546],[0.9214,49.33855],[0.88759,49.34592],[0.86623,49.34231],[0.86228,49.32742],[0.89153,49.31656],[0.8925,49.30306],[0.93662,49.3217],[0.95949,49.28613],[1.01332,49.25226],[1.05407,49.26811],[1.06442,49.28193],[1.04824,49.29667],[1.09292,49.30997],[1.13399,49.30984],[1.13596,49.32511],[1.16026,49.34199],[1.19903,49.35081],[1.27214,49.34629],[1.28602,49.36318],[1.29319,49.39499],[1.30807,49.39536],[1.30963,49.42873],[1.3354,49.43372],[1.34523,49.44806],[1.3785,49.45743],[1.47719,49.45133],[1.50355,49.43807],[1.52832,49.44199],[1.57614,49.43974],[1.60696,49.41085],[1.62107,49.41438],[1.6593,49.39899],[1.71394,49.40922],[1.723,49.43392],[1.74743,49.45945],[1.77586,49.47133],[1.77411,49.48629],[1.79022,49.50347],[1.77186,49.51285],[1.75081,49.4953],[1.71923,49.50822],[1.74789,49.53773],[1.72718,49.54163],[1.72983,49.56129],[1.71478,49.57641],[1.70575,49.60621],[1.72161,49.62199],[1.70883,49.64638],[1.7252,49.67263],[1.75218,49.68096],[1.73395,49.69921],[1.70451,49.68093],[1.68958,49.69479],[1.71547,49.7086],[1.71969,49.73047],[1.74546,49.73856],[1.74163,49.75163],[1.78384,49.75831],[1.75794,49.7808],[1.73739,49.80821],[1.71022,49.88931],[1.69329,49.8956],[1.67845,49.91813],[1.59401,49.94905],[1.57389,49.97392],[1.52695,49.99658],[1.51659,50.01162],[1.49331,50.01774],[1.45219,50.04023],[1.45915,50.0625],[1.4236,50.07085],[1.40926,50.05707],[1.38155,50.06577],[1.33242,50.04712],[1.24646,49.99528],[1.20589,49.9735],[1.10614,49.93675],[1.02005,49.91611],[0.96319,49.91986],[0.92979,49.90673],[0.87466,49.89468],[0.83257,49.88961],[0.79097,49.87575],[0.71777,49.86977],[0.70613,49.87234],[0.64204,49.86419],[0.57294,49.84972],[0.52433,49.82532]]]}},"76B":{"type":"Feature","properties":{"code":"76B","parent":"76"},"geometry":{"type":"Polygon","coordinates":[[[0.06955,49.5064],[0.08692,49.50143],[0.09027,49.48238],[0.12125,49.46319],[0.19246,49.45146],[0.2177,49.45296],[0.2568,49.44633],[0.27314,49.45341],[0.33932,49.44987],[0.33898,49.44093],[0.3688,49.44397],[0.43153,49.45896],[0.49008,49.48361],[0.52494,49.47787],[0.57906,49.43507],[0.60081,49.42998],[0.6194,49.43167],[0.64254,49.44425],[0.66218,49.45686],[0.66738,49.48584],[0.6505,49.50157],[0.62897,49.499],[0.63138,49.52162],[0.60015,49.55871],[0.6148,49.58038],[0.62883,49.58464],[0.65498,49.61092],[0.6429,49.62779],[0.692,49.65832],[0.67888,49.68579],[0.66049,49.68606],[0.633,49.67343],[0.57028,49.67668],[0.56416,49.69324],[0.59006,49.71416],[0.56764,49.73519],[0.58431,49.74615],[0.55573,49.77809],[0.57811,49.78148],[0.5696,49.81702],[0.53897,49.81075],[0.52433,49.82532],[0.52276,49.82453],[0.43343,49.78812],[0.36531,49.76575],[0.35492,49.75501],[0.32042,49.74145],[0.28326,49.73658],[0.2507,49.72314],[0.1916,49.70634],[0.16423,49.68646],[0.15453,49.64864],[0.13587,49.6186],[0.10674,49.5835],[0.07493,49.53633],[0.06955,49.5064]]]}}};
const SPLIT_PARENTS=[`64`,`76`];

// Le département "parent" est-il découpé dans la table Grist ? (présence de 64A/64B…)
function isSplit(parent){return !!(deptAt(`${parent}A`)||deptAt(`${parent}B`));}
function splitKey(){return SPLIT_PARENTS.filter(isSplit).join(`,`);}
// Remplace le contour entier par les deux moitiés quand le département est découpé
function applySplits(feats){
  const out=[];
  for(const f of feats){
    const code=String(f.properties?.code||``);
    if(SPLIT_PARENTS.includes(code)&&isSplit(code)){
      for(const half of [`${code}A`,`${code}B`]){
        const h=structuredClone(SPLIT_GEOJSON[half]);
        const d=deptAt(half);
        h.properties.nom=d?.members.length===1?d.nom:half;   // dans un regroupement : nom du groupe dans l'infobulle
        out.push(h);
      }
    }else out.push(f);
  }
  return out;
}

// ── Contours sans trous ni enclaves ───────────────────────
// Choix d'affichage, volontairement différent des données officielles (fichiers GeoJSON inchangés) :
//  - les trous sont bouchés : plans d'eau (étang de Berre) et enclave étrangère (Llívia, Espagne)
//    prennent la couleur du département qui les entoure ;
//  - une partie de département entièrement à l'intérieur d'un autre département est supprimée,
//    la zone prend la couleur du département qui l'entoure : Hautes-Pyrénées dans le 64 (64B),
//    Enclave des papes (Vaucluse) dans la Drôme, enclave du Nord dans le Pas-de-Calais.
// Même traitement pour les contours des régions.
function geoParts(g){
  if(g?.type===`Polygon`)return[g.coordinates];
  if(g?.type===`MultiPolygon`)return g.coordinates;
  return[];
}
function ringBox(r){
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(const[x,y]of r){
    x0=Math.min(x0,x);x1=Math.max(x1,x);
    y0=Math.min(y0,y);y1=Math.max(y1,y);
  }
  return[x0,y0,x1,y1];
}
function pointInRing([px,py],r){
  let c=false;
  for(let i=0,j=r.length-1;i<r.length;j=i++){
    const[xi,yi]=r[i],[xj,yj]=r[j];
    if((yi>py)!==(yj>py)&&px<(xj-xi)*(py-yi)/(yj-yi)+xi)c=!c;
  }
  return c;
}
// Anneau entièrement contenu dans un autre (tous ses sommets à l'intérieur)
function ringInside(inner,innerBox,outer,outerBox){
  if(innerBox[0]<outerBox[0]||innerBox[1]<outerBox[1]||innerBox[2]>outerBox[2]||innerBox[3]>outerBox[3])return false;
  return inner.every(p=>pointInRing(p,outer));
}
function withoutEnclaves(feats){
  const outers=feats.map(f=>geoParts(f.geometry).map(p=>({ring:p[0],box:ringBox(p[0])})));
  return feats.map((f,i)=>{
    const parts=geoParts(f.geometry);
    if(!parts.length)return f;
    const kept=outers[i]
      .filter(o=>!outers.some((others,j)=>j!==i&&others.some(h=>ringInside(o.ring,o.box,h.ring,h.box))))
      .map(o=>[o.ring]);                       // contour extérieur seul : trous supprimés
    const coords=kept.length?kept:parts.map(p=>[p[0]]);   // jamais de département vide
    return{...f,geometry:coords.length===1?{type:`Polygon`,coordinates:coords[0]}:{type:`MultiPolygon`,coordinates:coords}};
  });
}

// ── Config ────────────────────────────────────────────────
// format : 'rows' = table Affiliations (une ligne par couple département/catégorie)
//          'cols' = table dédiée en colonnes (une ligne par département, une colonne par catégorie), lecture seule
let CFG={depts:'Departements',cats:'Categories',dc:'Departement_categories',colDept:'dept',colCat:'categorie',colVal:'',format:'rows',wide:'',colWideDept:''};
function isColsFormat(){return CFG.format===`cols`;}
function loadConfig(opts){
  if(opts?.format===`rows`||opts?.format===`cols`)CFG.format=opts.format;
  if(typeof opts?.tableWide===`string`)CFG.wide=opts.tableWide;
  if(typeof opts?.colWideDept===`string`)CFG.colWideDept=opts.colWideDept;
  if(opts?.tableDepts)CFG.depts=opts.tableDepts;
  if(opts?.tableCats) CFG.cats=opts.tableCats;
  if(opts?.tableDc)   CFG.dc=opts.tableDc;
  if(opts?.colDept)   CFG.colDept=opts.colDept;
  if(opts?.colCat)    CFG.colCat=opts.colCat;
  if(typeof opts?.colVal===`string`)CFG.colVal=opts.colVal;
  if(typeof opts?.showCodes===`boolean`)setCodesVisible(opts.showCodes);
}

// ── Config modal ──────────────────────────────────────────
let ALL_TABLES=[], TABLE_COLS={};
function makeOpts(sel,list,current){
  setHtml(sel,html`<option value="">— choisir —</option>`);
  for(const{id,label}of list){
    const o=document.createElement('option');
    o.value=id;o.textContent=label;o.selected=id===current;
    sel.appendChild(o);
  }
}
async function loadTableCols(tableId){
  if(!tableId||TABLE_COLS[tableId])return;
  try{const t=await grist.docApi.fetchTable(tableId);TABLE_COLS[tableId]=Object.keys(t).filter(k=>k!=='id'&&k!=='manualSort');}
  catch(e){
    // Table illisible : aucune colonne proposée (les appelants lisent TABLE_COLS[id]||[]).
    // Rien n'est mémorisé, pour réessayer à la prochaine ouverture de la configuration.
    console.warn(`Colonnes de la table ${tableId} :`,e.message);
  }
}
async function onCfgTableChange(){
  const dcId=document.getElementById('cfg-dc').value;
  if(dcId){
    await loadTableCols(dcId);
    const cols=(TABLE_COLS[dcId]||[]).map(c=>({id:c,label:c}));
    makeOpts(document.getElementById('cfg-col-dept'),cols,CFG.colDept);
    makeOpts(document.getElementById('cfg-col-cat'),cols,CFG.colCat);
    makeOpts(document.getElementById('cfg-col-val'),cols,CFG.colVal);
    document.getElementById('cfg-cols').style.display='block';
  }else document.getElementById('cfg-cols').style.display='none';
}
function onCfgFormatChange(){
  const cols=document.getElementById('cfg-format').value===`cols`;
  document.getElementById('cfg-wide').style.display=cols?'block':'none';
  document.getElementById('cfg-rows').style.display=cols?'none':'block';
}
async function onCfgWideChange(){
  const id=document.getElementById('cfg-wide-table').value;
  await loadTableCols(id);
  makeOpts(document.getElementById('cfg-wide-dept'),(TABLE_COLS[id]||[]).map(c=>({id:c,label:c})),CFG.colWideDept);
}
async function showConfig(){
  document.getElementById('cfg-modal').classList.remove('gone');
  document.getElementById('cfg-loading').style.display='block';
  document.getElementById('cfg-form').style.display='none';
  const msg=document.getElementById('cfg-msg');msg.className='';msg.style.display='none';
  try{
    const meta=await grist.docApi.fetchTable('_grist_Tables');
    // Identifiant vide : table inaccessible à l'utilisateur (règles d'accès), masquée par Grist
    ALL_TABLES=(meta.tableId||[]).map(id=>String(id??'')).filter(id=>id&&!id.startsWith('_')).map(id=>({id,label:id}));
    if(!ALL_TABLES.length)throw new Error('Aucune table trouvée');
    makeOpts(document.getElementById('cfg-depts'),ALL_TABLES,CFG.depts);
    makeOpts(document.getElementById('cfg-cats'),ALL_TABLES,CFG.cats);
    makeOpts(document.getElementById('cfg-dc'),ALL_TABLES,CFG.dc);
    if(CFG.dc){await onCfgTableChange();}
    makeOpts(document.getElementById('cfg-wide-table'),ALL_TABLES,CFG.wide);
    await onCfgWideChange();
    document.getElementById('cfg-format').value=CFG.format;
    onCfgFormatChange();
    document.getElementById('cfg-loading').style.display='none';
    document.getElementById('cfg-form').style.display='block';
  }catch(e){
    document.getElementById('cfg-loading').style.display='none';
    const msg=document.getElementById('cfg-msg');msg.className='err';msg.style.display='block';
    setHtml(msg,html`❌ Impossible de lire les tables : <b>${e.message}</b><br>👉 Paramètres du widget → <b>Accès complet au document</b>`);
  }
}
async function saveConfig(){
  const c={depts:document.getElementById('cfg-depts').value,cats:document.getElementById('cfg-cats').value,dc:document.getElementById('cfg-dc').value,colDept:document.getElementById('cfg-col-dept').value||CFG.colDept,colCat:document.getElementById('cfg-col-cat').value||CFG.colCat,colVal:document.getElementById('cfg-col-val').value,
    format:document.getElementById('cfg-format').value,wide:document.getElementById('cfg-wide-table').value,colWideDept:document.getElementById('cfg-wide-dept').value};
  const msg=document.getElementById('cfg-msg');
  if(!c.depts||!c.cats){msg.className='err';msg.style.display='block';msg.textContent='⚠️ Sélectionnez au minimum les tables Départements et Catégories.';return;}
  if(c.format===`cols`&&!c.wide){msg.className='err';msg.style.display='block';msg.textContent='⚠️ Format en colonnes : sélectionnez la table des données en colonnes.';return;}
  Object.assign(CFG,c);
  try{await grist.setOptions({tableDepts:CFG.depts,tableCats:CFG.cats,tableDc:CFG.dc,colDept:CFG.colDept,colCat:CFG.colCat,colVal:CFG.colVal,format:CFG.format,tableWide:CFG.wide,colWideDept:CFG.colWideDept,showCodes:APP.showCodes});msg.className='ok';msg.style.display='block';msg.textContent='✅ Configuration sauvegardée !';setTimeout(()=>{closeModal('cfg-modal');runAsync(fetchAllTables());},700);}
  catch(e){msg.className='err';msg.style.display='block';msg.textContent='❌ Erreur : '+e.message;}
}
function showGuide(){document.getElementById('guide-modal').classList.remove('gone');}
function closeModal(id){document.getElementById(id).classList.add('gone');}

// ── État ──────────────────────────────────────────────────
const APP={mode:'categorie',uniqueColor:'#e74c3c',cumulColor:'#f39c12',useCumul:true,choroLow:'#ffffb2',choroHigh:'#d7191c',showCodes:false,colNom:null,colCol:null,colEmoji:null,colScale:null,colAct:null,colDcVal:null,colSrc:null,wideCols:[],wideDeptCol:null,cats:[],depts:{},dcRows:{},deptRowId:{},geoDept:{}};
// depts   : lignes de la table des départements, par code (« 75 » ou regroupement « 75/92/93/94 »)
// geoDept : département de la carte (« 92 ») → sa ligne dans depts
let deptFilter='all';
let editingCatId=null; // catégorie en cours d'édition

// ── Maps ──────────────────────────────────────────────────
let mainMap,geoLayer;
const mMaps={},mLayers={};
// Préférence « réduire les animations » du système : zoom et fondus de Leaflet désactivés (changement immédiat)
const REDUCED_MOTION=globalThis.matchMedia?.(`(prefers-reduced-motion: reduce)`).matches===true;
const MOTION_OPT=REDUCED_MOTION?{zoomAnimation:false,fadeAnimation:false,markerZoomAnimation:false}:{};
const MAP_OPT={zoomControl:false,dragging:false,scrollWheelZoom:false,doubleClickZoom:false,touchZoom:false,attributionControl:false,...MOTION_OPT};

function initMaps(){
  mainMap=L.map('map',{zoomControl:true,attributionControl:false,...MOTION_OPT}).setView([46.5,2.5],6);
  for(const[code,cfg]of Object.entries(DT))
    mMaps[code]=L.map(cfg.el,MAP_OPT);
  // Calque dédié au contour de région : au-dessus des départements, sous les numéros, sans capter la souris
  for(const m of [mainMap,...Object.values(mMaps)]){
    const p=m.createPane(`regionPane`);p.style.zIndex=450;p.style.pointerEvents=`none`;
  }
  mainMap.on(`zoomend`,updateLabelVisibility);
}

// ── Étiquettes de département (numéro + emojis) ───────────
let mainLabels=null;          // groupe d'étiquettes sur la carte principale
let mainLabelItems=[];        // [{code,marker,bounds,html}] pour masquer les trop petits
const miniLabels={};          // groupes d'étiquettes des encarts DOM-TOM
const miniLabelItems={};      // code → [{code,marker,html}]
const LABEL_MIN_PX=22;        // taille minimale (pixels) d'un département pour afficher son étiquette
let renderedLabelKey=``;      // regroupements pris en compte dans les étiquettes actuelles
// Signature des regroupements : les étiquettes sont reconstruites quand elle change
function labelKey(){return Object.values(APP.depts).filter(d=>d.members.length>1).map(d=>d.code).join(`|`);}

// Aire (signée, ×2) et moments du contour extérieur d'un polygone
function ringMoments(p){
  const ring=p?.[0]||[];let a=0,cx=0,cy=0;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const[x0,y0]=ring[j],[x1,y1]=ring[i];const f=x0*y1-x1*y0;
    a+=f;cx+=(x0+x1)*f;cy+=(y0+y1)*f;
  }
  return{a,cx,cy};
}
// Point d'ancrage : centre de gravité du plus grand morceau du département
function labelPoint(geom){
  let best=null,bestA=0;
  for(const p of geoParts(geom)){
    const{a,cx,cy}=ringMoments(p);
    if(a!==0&&Math.abs(a)>bestA){bestA=Math.abs(a);best=L.latLng(cy/(3*a),cx/(3*a));}
  }
  return best;
}
// Point d'ancrage d'un regroupement : centre de gravité de l'ensemble de ses départements (pondéré par la surface)
function groupLabelPoint(geoms){
  let A=0,X=0,Y=0;
  for(const p of geoms.flatMap(geoParts)){
    const{a,cx,cy}=ringMoments(p);
    // Orientation des contours variable selon la source : chaque morceau compte positivement
    const s=Math.sign(a);A+=a*s;X+=cx*s;Y+=cy*s;
  }
  return A?L.latLng(Y/(3*A),X/(3*A)):null;
}
// Contenu de l'étiquette : numéro (si activé) puis, sur une ligne en dessous, les emojis.
// code : département de la carte (emojis de sa ligne) ; text : numéro affiché (celui du regroupement le cas échéant)
function labelHtml(code,text){
  const emos=deptEmojis(code);
  if(!APP.showCodes&&!emos.length)return ``;
  // Emojis séparés par un espace : la jointure se fait sur le texte brut, échappé ensuite par html`…`
  return String(html`<span>${APP.showCodes&&html`<span>${text}</span>`}${emos.length>0&&html`<span class="demo">${emos.join(' ')}</span>`}</span>`);
}
// Numéro affiché pour un département : celui de son regroupement s'il en fait partie
function labelText(code){
  const d=deptAt(code);
  return d?.members.length>1?d.code:code;
}
function makeLabelItem(latlng,code,mini){
  const marker=L.marker(latlng,{icon:L.divIcon({className:mini?`dlabel mini`:`dlabel`,html:``,iconSize:null}),interactive:false,keyboard:false});
  return{code,text:labelText(code),marker,html:``,mini};
}
// Met à jour le contenu d'une étiquette ; renvoie true si elle a quelque chose à afficher
function syncLabel(it){
  const markup=labelHtml(it.code,it.text);
  if(markup!==it.html){it.html=markup;it.marker.setIcon(L.divIcon({className:it.mini?`dlabel mini`:`dlabel`,html:markup,iconSize:null}));}
  return markup!==``;
}
function buildLabels(){
  if(mainLabels){mainMap.removeLayer(mainLabels);}
  mainLabels=L.layerGroup().addTo(mainMap);mainLabelItems=[];
  renderedLabelKey=labelKey();
  // Départements d'un même regroupement : une seule étiquette, au centre de l'ensemble
  const groups=new Map();
  if(geoLayer)geoLayer.eachLayer(l=>{
    const code=String(l.feature?.properties?.code||``);if(!code)return;
    const d=deptAt(code);
    if(d?.members.length>1){
      const g=groups.get(d)||{code,layers:[]};
      g.layers.push(l);groups.set(d,g);
      return;
    }
    const pt=labelPoint(l.feature.geometry)||l.getBounds().getCenter();
    mainLabelItems.push({...makeLabelItem(pt,code,false),bounds:l.getBounds()});
  });
  for(const{code,layers}of groups.values()){
    const bounds=L.latLngBounds([]);
    for(const l of layers)bounds.extend(l.getBounds());
    const pt=groupLabelPoint(layers.map(l=>l.feature.geometry))||bounds.getCenter();
    mainLabelItems.push({...makeLabelItem(pt,code,false),bounds});
  }
  for(const[code,m]of Object.entries(mMaps)){
    if(miniLabels[code]){m.removeLayer(miniLabels[code]);delete miniLabels[code];}
    miniLabelItems[code]=[];
    const layer=mLayers[code];if(!layer)continue;
    const g=L.layerGroup().addTo(m);
    layer.eachLayer(l=>{const pt=labelPoint(l.feature.geometry)||l.getBounds().getCenter();miniLabelItems[code].push(makeLabelItem(pt,code,true));});
    miniLabels[code]=g;
  }
  updateLabels();
}
// Affiche les étiquettes qui ont un contenu, en masquant celles des départements trop petits au zoom actuel
function updateLabelVisibility(){
  if(!mainLabels)return;
  for(const it of mainLabelItems){
    const a=mainMap.latLngToLayerPoint(it.bounds.getNorthWest()),b=mainMap.latLngToLayerPoint(it.bounds.getSouthEast());
    const big=Math.abs(b.x-a.x)>=LABEL_MIN_PX&&Math.abs(b.y-a.y)>=LABEL_MIN_PX;
    const show=big&&it.html!==``;
    if(show&&!mainLabels.hasLayer(it.marker))mainLabels.addLayer(it.marker);
    if(!show&&mainLabels.hasLayer(it.marker))mainLabels.removeLayer(it.marker);
  }
}
function updateLabels(){
  for(const it of mainLabelItems)syncLabel(it);
  updateLabelVisibility();
  for(const[code,items]of Object.entries(miniLabelItems)){
    const g=miniLabels[code];if(!g)continue;
    for(const it of items){
      const show=syncLabel(it);
      if(show&&!g.hasLayer(it.marker))g.addLayer(it.marker);
      if(!show&&g.hasLayer(it.marker))g.removeLayer(it.marker);
    }
  }
}
function applyCodesVisibility(){updateLabels();}
function setCodesVisible(on){
  APP.showCodes=!!on;
  const btn=document.getElementById(`btn-codes`);if(btn)btn.classList.toggle(`on`,APP.showCodes);
  applyCodesVisibility();
}
async function toggleCodes(){
  setCodesVisible(!APP.showCodes);
  try{await grist.setOption(`showCodes`,APP.showCodes);}  // mémorise le choix dans le widget
  catch(e){console.warn(`toggleCodes:`,e.message);}
}

// ── GeoJSON ───────────────────────────────────────────────
// Empreintes des données embarquées : un fichier modifié est rejeté par le navigateur (voir assets/README.md)
const ASSET_SRI={
  [`assets/departements.geojson`]:`sha384-wzDd9aaofk6VT76R0uTrjWNBPTosneRhdRrUGEhEojhwcPsZt4qlh5MFZ3F8vhXB`,
  [`assets/regions.geojson`]:`sha384-afA6lOnPQTIhLnUH8EuXdhZqB6nMIz3io4n0ikDeP8jHq46Uv5ZWgxjByDAL2VwH`,
};
async function fetchJson(url){
  const integrity=ASSET_SRI[url];
  if(!integrity)throw new Error(`Ressource sans empreinte refusée : ${url}`);
  const r=await fetch(url,{integrity});
  if(!r.ok)throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function loadGeoJSON(){
  // 1. Charger métropole (contours simplifiés france-geojson, copie locale dans assets/)
  let metroFeats=[];
  try{const g=await fetchJson(`assets/departements.geojson`);metroFeats=g.features||[];}catch(e){console.warn(`Contours des départements :`,e.message);}

  // Exclure les DOM-TOM de la liste métro (utiliser les données embarquées)
  const dtSet=new Set(Object.keys(DT));
  const pureMet=metroFeats.filter(f=>!dtSet.has(String(f.properties?.code||'')));

  // 2. Utiliser les GeoJSON DOM-TOM embarqués (aucune requête réseau)
  const domtomFeats=Object.entries(DT_GEOJSON).map(([code,feat])=>{
    const f=structuredClone(feat);
    if(!f.properties)f.properties={};
    f.properties.code=code;
    const d=deptAt(code);
    f.properties.nom=d?.members.length===1?d.nom:code;
    return f;
  });

  return{type:'FeatureCollection',features:[...pureMet,...domtomFeats]};
}

// ── Style ─────────────────────────────────────────────────
function deptColor(code){
  const d=deptAt(code);if(!d)return null;
  if(APP.mode==='unique')return APP.uniqueColor;
  if(APP.mode==='choropleth'){
    const vals=Object.values(APP.depts).map(x=>x.valeur).filter(v=>Number.isFinite(v));
    if(!vals.length)return null;
    const mn=Math.min(...vals),mx=Math.max(...vals);
    if(mn===mx)return APP.choroHigh;
    return chroma.scale([APP.choroLow,APP.choroHigh]).mode('lab')((d.valeur-mn)/(mx-mn)).hex();
  }
  const vc=activeValCat();
  if(vc){const r=deptScaleEntry(d,vc);return r?(r.entry?.color||UNKNOWN_VAL_COLOR):null;}
  const active=activeColorCats();
  const matched=active.filter(c=>d.catIds.includes(c._id));
  if(!matched.length)return null;
  if(matched.length===1)return col(matched[0].couleur)||NAMED.bleu;
  if(!APP.useCumul)return col(matched[0].couleur)||NAMED.bleu;
  return APP.cumulColor;
}

function getStyle(f){
  const code=String(f.properties?.code||'');
  const d=deptAt(code);
  const vis=d?d.visible:true;
  if(!vis)return{color:'#aaa',weight:0.5,fillColor:'#cccccc',fillOpacity:0.6,opacity:0.6};
  const c=deptColor(code);
  return{color:'#555',weight:0.7,fillColor:c||'#c8d6e5',fillOpacity:c?0.82:0.3,opacity:1};
}

function makeOnEach(){
  return function(feat,layer){
    const code=String(feat.properties?.code||''),nom=feat.properties?.nom||deptAt(code)?.nom||code;
    layer.bindTooltip(String(html`<b>${nom}</b> (${code})`),{sticky:true,opacity:0.9});
    layer.on({
      mouseover(e){
        e.target.setStyle({weight:2,color:'#111'});e.target.bringToFront();
        // Liste en texte brut (échappée ensuite par html`…`)
        const d=deptAt(code);
        const group=d?.members.length>1?d:null;   // département d'un regroupement : le groupe est indiqué
        const catText=c=>{
          if(!isValCat(c))return (isEmoCat(c)?c.emoji+' ':'')+c.nom;
          const r=deptScaleEntry(d,c);
          if(!r.entry)return `${c.nom} : ${fmtVal(r.raw)||'non renseignée'} (hors échelle)`;
          const from=r.exact?'':fmtVal(r.raw)+' → ';                    // valeur brute si rattachée par intervalle
          const label=r.entry.label?' ('+r.entry.label+')':'';
          return `${c.nom} : ${from}${r.entry.value}${label}`;
        };
        const cats=d?shownCats().filter(c=>d.catIds.includes(c._id)).map(catText).join(', '):'';
        const tip=document.getElementById('tip');
        setHtml(tip,html`<b>${nom}</b> (${code})${group&&html`<br><span style="font-size:10px">Regroupement : ${group.nom} (${group.code})</span>`}${cats&&html`<br><span style="font-size:10px;color:#666">${cats}</span>`}`);
        tip.classList.add('show');
      },
      mouseout(e){
        e.target.setStyle(getStyle(feat));
        document.getElementById('tip').classList.remove('show');
      },
      click(){mainMap.fitBounds(layer.getBounds(),{padding:[30,30]});}
    });
  };
}

let GEO=null;            // contours chargés au démarrage (réutilisés si le découpage 64/76 change)
let renderedSplitKey=``; // découpage actuellement dessiné
function renderMap(geojson){
  GEO=geojson;renderedSplitKey=splitKey();
  if(geoLayer){mainMap.removeLayer(geoLayer);geoLayer=null;}
  for(const c of Object.keys(DT)){if(mLayers[c]){mMaps[c].removeLayer(mLayers[c]);delete mLayers[c];}}

  const dtSet=new Set(Object.keys(DT));
  const feats=withoutEnclaves(applySplits(geojson?.features||[]));
  const metroFeats=feats.filter(f=>!dtSet.has(String(f.properties?.code||'')));
  const dtF={};
  for(const f of feats){const c=String(f.properties?.code||'');if(dtSet.has(c))dtF[c]=f;}

  geoLayer=L.geoJSON({type:'FeatureCollection',features:metroFeats},{style:f=>getStyle(f),onEachFeature:makeOnEach()}).addTo(mainMap);

  for(const[code,feat]of Object.entries(dtF)){
    if(!mMaps[code])continue;
    const layer=L.geoJSON({type:'FeatureCollection',features:[feat]},{style:f=>getStyle(f),onEachFeature:makeOnEach()}).addTo(mMaps[code]);
    mLayers[code]=layer;
    // Auto-zoom sur le département
    try{mMaps[code].fitBounds(layer.getBounds(),{padding:[4,4]});}
    catch(_){/* contour absent du GeoJSON : emprise invalide, l'encart garde sa vue par défaut */}
    mMaps[code].invalidateSize();
  }
  buildLabels();
  renderLegend();
}

function refresh(){
  if(geoLayer)geoLayer.eachLayer(l=>l.setStyle(getStyle(l.feature)));
  for(const layer of Object.values(mLayers))layer.eachLayer(l=>l.setStyle(getStyle(l.feature)));
  updateLabels();
  renderLegend();
}

// ── Légende ───────────────────────────────────────────────
function renderLegend(){
  const depts=Object.values(APP.depts);
  // Les catégories emoji sont indépendantes du mode de coloration : toujours listées
  const emoLegend=activeEmoCats().map(c=>html`<div class="lr"><div class="ld emo">${c.emoji}</div>${legendCount(deptCount(depts,c))}${c.nom}</div>`);
  setHtml(document.getElementById('li'),legendBody(depts,emoLegend));
}
const legendCount=n=>html`<span class="lc">${n}</span>`;
// Nombre de départements affectés à une catégorie
const deptCount=(depts,c)=>depts.filter(d=>d.catIds.includes(c._id)).length;
// Contenu de la légende selon le mode de coloration
function legendBody(depts,emoLegend){
  if(APP.mode==='unique')return html`<div class="lr"><div class="ld" style="background:${APP.uniqueColor}"></div>Tous visibles</div>${emoLegend}`;
  if(APP.mode==='choropleth')return html`<div style="height:10px;width:110px;border-radius:3px;background:linear-gradient(to right,${APP.choroLow},${APP.choroHigh});margin-bottom:3px"></div><div style="display:flex;justify-content:space-between;font-size:9px;color:#888"><span>min</span><span>max</span></div>${emoLegend}`;
  const vc=activeValCat();
  return vc?valueLegend(vc,depts):colorLegend(depts,emoLegend);
}
// Catégorie à valeurs : une ligne par valeur de l'échelle, affichée seule
function valueLegend(vc,depts){
  const{counts,unknown}=scaleCounts(vc,depts);
  const rows=vc.scale.map(s=>html`<div class="lr"><div class="ld" style="background:${s.color||UNKNOWN_VAL_COLOR}"></div>${legendCount(counts.get(s.key)||0)}${levelRange(vc.scale,s)}${s.label&&html`<span class="lv">– ${s.label}</span>`}</div>`);
  if(unknown)rows.push(html`<div class="lr"><div class="ld" style="background:${UNKNOWN_VAL_COLOR}"></div>${legendCount(unknown)}<i>Hors échelle</i></div>`);
  const hidden=APP.cats.filter(c=>c.active).length-1;
  return html`<div class="lt">${vc.nom}</div>${rows}${hidden>0&&html`<div class="lnote">${hidden} autre(s) catégorie(s) cochée(s) masquée(s)</div>`}`;
}
// Départements par niveau de l'échelle (clé du niveau → nombre) et hors échelle
function scaleCounts(vc,depts){
  const counts=new Map();let unknown=0;
  for(const d of depts){
    const r=deptScaleEntry(d,vc);
    if(!r)continue;
    if(r.entry){counts.set(r.key,(counts.get(r.key)||0)+1);}else{unknown++;}
  }
  return{counts,unknown};
}
// Catégories couleur actives, avec la ligne « Cumul » s'il y en a plusieurs
function colorLegend(depts,emoLegend){
  const active=activeColorCats();
  if(!active.length&&!emoLegend.length)return html`<span style="color:#aaa;font-size:10px">Aucune catégorie active</span>`;
  const rows=active.map(c=>html`<div class="lr"><div class="ld" style="background:${col(c.couleur)||NAMED.bleu}"></div>${legendCount(deptCount(depts,c))}${c.nom}</div>`);
  if(active.length>1&&APP.useCumul){
    // Cumul : départements présents dans au moins deux catégories couleur actives
    const nCumul=depts.filter(d=>active.filter(c=>d.catIds.includes(c._id)).length>1).length;
    rows.push(html`<div class="lr"><div class="ld" style="background:${APP.cumulColor};border-style:dashed"></div>${legendCount(nCumul)}<i>Cumul</i></div>`);
  }
  return html`${rows}${emoLegend}`;
}

// ── Catégories : rendu + édition ──────────────────────────
function colorChips(selectedHex){
  return NAMED_COLORS.map(({k,v})=>html`<div class="col-chip${selectedHex===v&&' sel'}" style="background:${v}" title="${k}" data-click="pickColor" data-args="${args(v,k)}"></div>`);
}
// Code HEX saisi à la main : aucune pastille n'est plus sélectionnée
function clearChipSelection(){document.querySelectorAll('.col-chip').forEach(c=>c.classList.remove('sel'));}
function removeScaleRow(btn){btn.parentElement.remove();}
function pickColor(hex,name){
  // Comparaison par nom : le navigateur normalise style.background en rgb(...), jamais égal au code HEX
  document.querySelectorAll('.col-chip').forEach(c=>c.classList.toggle('sel',c.title===name));
  const hx=document.getElementById('edit-hex');if(hx){hx.value=hex;}
}

// Pastille d'une catégorie : dégradé (à valeurs), emoji, ou couleur (co : couleur reconnue, coD : couleur affichée)
function catSwatch(cat,co,coD){
  if(isValCat(cat))return html`<div class="csw" style="background:${scaleGradient(cat.scale)}" title="Catégorie à valeurs : ${serializeScale(cat.scale)}"></div>`;
  if(isEmoCat(cat))return html`<div class="csw emo" title="Catégorie emoji">${cat.emoji}</div>`;
  return html`<div class="csw" style="background:${coD}" title="${cat.couleur||''}${!co&&' (couleur non reconnue)'}"></div>`;
}
function renderCats(){
  const el=document.getElementById('cl');
  document.getElementById('cbadge').textContent=APP.cats.length?`(${APP.cats.length})`:'';
  if(!APP.cats.length){setHtml(el,html`<div class="nc">Aucune catégorie dans Grist.</div>`);return;}
  // Formulaire d'édition en cours : conservé tel quel lors d'un rafraîchissement (saisie non perdue)
  const keep=editingCatId===null?null:[...el.querySelectorAll('.cat-edit-row')].find(n=>n.dataset.cat===String(editingCatId))||null;
  el.replaceChildren();
  const warn=valCatWarning();
  if(warn)el.appendChild(warn);
  for(const cat of APP.cats){
    if(editingCatId!==cat._id)el.appendChild(catRow(cat));
    else if(keep)el.appendChild(keep);
    else appendCatEditRow(el,cat);
  }
}
// Plusieurs catégories cochées dans Grist dont une à valeurs : seule celle-ci est affichée
function valCatWarning(){
  const vc=activeValCat();
  if(!vc||APP.cats.filter(c=>c.active).length<=1)return null;
  const warn=document.createElement('div');warn.className='cwarn';
  setHtml(warn,html`⚠️ « ${vc.nom} » est une catégorie à valeurs : elle est affichée seule, les autres catégories cochées sont masquées.`);
  return warn;
}
// Ligne d'une catégorie : case à cocher, pastille, nom, indicateurs, bouton d'édition
function catRow(cat){
  const co=col(cat.couleur);
  const row=document.createElement('div');
  row.className='cr'+(cat.active?' on':'');
  setHtml(row,html`
    <input type="checkbox" class="cchk" ${cat.active&&'checked'} aria-label="Afficher la catégorie ${cat.nom}" data-change="toggleCat" data-args="${args(cat._id)}" data-arg="checked">
    ${catSwatch(cat,co,co||'#bbb')}
    <span class="cn" title="${cat.nom}">${cat.nom}</span>
    ${isValCat(cat)&&html`<span class="cvb" title="Catégorie à valeurs : affichée seule">${cat.scale.length} val.</span>`}
    ${!co&&!isEmoCat(cat)&&!isValCat(cat)&&html`<span style="font-size:9px;color:#e74c3c" title="Couleur non reconnue: ${cat.couleur}. Cliquez ✏️ pour corriger.">⚠️</span>`}
    ${isColsFormat()&&!cat.srcCol&&html`<span style="font-size:9px;color:#e67e22" title="${srcWarning(cat)} Cliquez ✏️ pour choisir la colonne source.">⚠️</span>`}
    <button class="cedit" data-click="startEditCat" data-args="${args(cat._id)}" title="Éditer nom/couleur/emoji/valeurs">✏️</button>`);
  return row;
}
// Formulaire d'édition inline d'une catégorie (ajouté à el, puis rempli avec l'échelle de valeurs)
function appendCatEditRow(el,cat){
  const co=col(cat.couleur);
  const div=document.createElement('div');
  div.className='cat-edit-row';
  div.dataset.cat=String(cat._id);
  setHtml(div,html`
    <input type="text" id="edit-cat-name" value="${cat.nom}" placeholder="Nom de la catégorie" aria-label="Nom de la catégorie">
    <div class="col-row">${colorChips(co||'')}</div>
    <div style="display:flex;align-items:center;gap:5px;font-size:10px;color:#666">
      <label for="edit-hex">HEX :</label> <input type="text" class="col-hex" id="edit-hex" value="${co||cat.couleur||''}" placeholder="#3498db" data-input="clearChipSelection">
    </div>
    <div style="display:flex;align-items:center;gap:5px;font-size:10px;color:#666">
      <label for="edit-emoji">Emoji :</label> <input type="text" class="col-hex" id="edit-emoji" style="width:52px;font-size:13px;font-family:inherit" value="${cat.emoji||''}" placeholder="🐄">
      <span>si renseigné, remplace la couleur</span>
    </div>
    ${isColsFormat()&&srcColSelect(cat)}
    <div class="sv-box">
      <div class="sv-hd">Valeurs <span>si renseignées : une couleur par valeur, catégorie affichée seule</span></div>
      <div id="edit-scale"></div>
      <div class="sv-btns">
        <button class="btn-sm" data-click="addScaleRow">+ Valeur</button>
        <button class="btn-sm" data-click="fillDefaultScale" title="Remplace par une échelle 1 à 5 du jaune au rouge">Échelle 1–5</button>
      </div>
    </div>
    <div class="cat-edit-btns">
      <button class="btn-sm" data-click="cancelEdit">Annuler</button>
      <button class="btn-sm ok" data-click="saveCatEdit" data-args="${args(cat._id)}">✓ Enregistrer</button>
    </div>`);
  el.appendChild(div);
  // Lignes de l'échelle ajoutées une fois le formulaire dans la page (#edit-scale)
  for(const s of cat.scale)addScaleRow(s.value,s.color||UNKNOWN_VAL_COLOR,s.label);
}
// Format en colonnes : choix de la colonne source de la catégorie
function srcColSelect(cat){
  return html`<div style="display:flex;align-items:center;gap:5px;font-size:10px;color:#666">
      <label for="edit-src">Colonne source :</label> <select id="edit-src" style="flex:1;min-width:0;font-size:11px">
        <option value="">— aucune —</option>
        ${cat.colonne&&!cat.srcCol&&html`<option value="${cat.colonne}" selected>${cat.colonne} (introuvable)</option>`}
        ${APP.wideCols.filter(c=>c.id!==APP.wideDeptCol).map(c=>html`<option value="${c.id}" ${c.id===cat.srcCol&&'selected'}>${c.label}${c.label!==c.id&&' ('+c.id+')'}</option>`)}
      </select>
    </div>`;
}
// Pastille d'une catégorie à valeurs : bandes des couleurs de l'échelle
function scaleGradient(scale){
  const n=scale.length;
  const stops=scale.map((s,i)=>(s.color||UNKNOWN_VAL_COLOR)+' '+(i*100/n)+'% '+((i+1)*100/n)+'%');
  return `linear-gradient(to right,${stops.join(',')})`;
}
// Éditeur d'échelle (formulaire d'édition d'une catégorie)
// (couleur saisie illisible par chroma : couleur des valeurs inconnues)
function toHex6(c){try{return chroma(c).hex(`rgb`);}catch(_){return UNKNOWN_VAL_COLOR;}}
// Couleur de texte lisible sur un fond donné (fond illisible par chroma : texte foncé)
function textOn(bg){try{return chroma(bg).luminance()<0.35?`#fff`:`#222`;}catch(_){return `#222`;}}
function addScaleRow(value=``,color=``,label=``){
  const box=document.getElementById(`edit-scale`);if(!box)return;
  if(!color){const last=box.querySelector(`.sv-row:last-child .sv-col`);color=last?toHex6(chroma(last.value).darken(0.6)):DEFAULT_SCALE[0][1];}
  const row=document.createElement(`div`);row.className=`sv-row`;
  setHtml(row,html`<input type="text" class="sv-val" value="${value}" placeholder="Valeur" aria-label="Valeur"><input type="color" class="sv-col" value="${toHex6(color)}" aria-label="Couleur de la valeur"><input type="text" class="sv-lab" value="${label}" placeholder="Libellé (optionnel)" aria-label="Libellé de la valeur (optionnel)"><button class="sv-del" title="Supprimer cette valeur" data-click="removeScaleRow" data-arg="el">✕</button>`);
  box.appendChild(row);
}
function fillDefaultScale(){
  const box=document.getElementById(`edit-scale`);if(!box)return;
  // Pas de confirm() (bloqué dans l'iframe Grist) : rien n'est écrit avant « Enregistrer », « Annuler » rétablit l'échelle
  box.replaceChildren();
  for(const[v,c]of DEFAULT_SCALE)addScaleRow(v,c,``);
}
function readScaleEditor(){
  const out=[],seen=new Set();
  for(const row of document.querySelectorAll(`#edit-scale .sv-row`)){
    const value=row.querySelector(`.sv-val`).value.trim().replace(/[;=\n]/g,``);
    if(!value)continue;
    const key=valKey(value);
    if(seen.has(key))throw new Error(`La valeur « ${value} » est en double.`);
    seen.add(key);
    const couleur=row.querySelector(`.sv-col`).value;
    out.push({value,key,couleur,color:couleur,label:row.querySelector(`.sv-lab`).value.trim().replace(/[;\n]/g,` `)});
  }
  return out;
}

// Format en colonnes : motif de l'absence de colonne source d'une catégorie
function srcWarning(cat){
  return cat.colonne?`Colonne « ${cat.colonne} » introuvable dans ${CFG.wide}.`:`Colonne source non renseignée (colonne « colonne » de ${CFG.cats}).`;
}
function startEditCat(catId){editingCatId=catId;renderCats();}
function cancelEdit(){editingCatId=null;renderCats();}

// « rgb(r, g, b) » (couleur lue dans le style d'une pastille) → « #rrggbb » ; autre texte renvoyé tel quel
function rgbToHex(rgb){
  const m=rgb.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  if(!m)return rgb;
  return'#'+[m[1],m[2],m[3]].map(x=>Number.parseInt(x,10).toString(16).padStart(2,'0')).join('');
}
async function saveCatEdit(catId){
  const name=document.getElementById('edit-cat-name').value.trim();
  const emoji=document.getElementById('edit-emoji').value.trim();
  catMsg('');
  if(!name){catMsg('Le nom ne peut pas être vide.');return;}
  let scale;
  try{scale=readScaleEditor();}catch(e){catMsg(e.message);return;}
  const scaleText=serializeScale(scale);
  // Colonnes réelles de la table des catégories (nom, Nom, name… / couleur, color…), créées si absentes
  const updates={},actions=[];
  catField(updates,actions,APP.colNom,'nom',name);
  const colName=editedColorName();
  if(colName)catField(updates,actions,APP.colCol,'couleur',colName);
  catField(updates,actions,APP.colEmoji,'emoji',emoji);
  catField(updates,actions,APP.colScale,'valeurs',scaleText);
  // Format en colonnes : colonne source de la catégorie
  const srcSel=document.getElementById('edit-src');
  if(srcSel)catField(updates,actions,APP.colSrc,'colonne',srcSel.value);
  actions.push(['UpdateRecord',CFG.cats,catId,updates]);
  try{await grist.docApi.applyUserActions(actions);}
  catch(e){console.warn('saveCatEdit:',e.message);catMsg(`Enregistrement impossible : ${e.message}`);return;}
  editingCatId=null;
  await fetchAllTables();
  // Devenue catégorie à valeurs alors qu'elle est cochée : elle s'affiche seule (sélection de l'affichage,
  // la sélection par défaut de la table n'est pas modifiée)
  if(scaleText&&APP.cats.find(c=>c._id===catId)?.active)toggleCat(catId,true);
  checkSavedScale(catId,scaleText);
}
// Valeur d'un champ de la catégorie : écrite dans sa colonne si elle existe (même vide),
// sinon la colonne (nom par défaut) est créée à la volée, seulement s'il y a une valeur à y mettre
function catField(updates,actions,col,defaultCol,value){
  if(col){updates[col]=value;return;}
  if(!value)return;
  actions.push(['AddColumn',CFG.cats,defaultCol,{type:'Text'}]);
  updates[defaultCol]=value;
}
// Couleur choisie dans le formulaire (pastille sélectionnée, sinon code HEX saisi) : son nom s'il en a un, sinon le code
function editedColorName(){
  const selChip=document.querySelector('.col-chip.sel');
  const chosenHex=selChip?selChip.style.backgroundColor:(document.getElementById('edit-hex').value.trim()||null);
  const finalColor=chosenHex?.startsWith('rgb')?rgbToHex(chosenHex):(chosenHex||null);
  return Object.entries(NAMED).find(([,v])=>v===finalColor)?.[0]||finalColor||'';
}
// Contrôle : l'échelle relue dans Grist doit être celle saisie (ex. colonne formule ou de type non texte)
function checkSavedScale(catId,scaleText){
  const saved=APP.cats.find(c=>c._id===catId);
  if(saved&&serializeScale(saved.scale)!==scaleText)
    catMsg(`Les valeurs n'ont pas été enregistrées dans la colonne « ${APP.colScale||'valeurs'} » de ${CFG.cats} : vérifiez qu'il s'agit d'une colonne de données de type Texte (pas une formule).`);
}
// Message affiché sous la liste des catégories ('' = masquer) ; alert() peut être bloqué dans l'iframe Grist
function catMsg(text){
  const m=document.getElementById('cat-msg');if(!m)return;
  m.textContent=text?`⚠️ ${text}`:'';
  m.style.display=text?'block':'none';
}

async function addCat(){
  const name=document.getElementById('new-cat-name').value.trim();
  if(!name)return;
  // Colonnes réelles de la table des catégories (nom/Nom/name, couleur/color, active/selectionnee…)
  const actions=[];
  const fields={};
  if(APP.colNom)fields[APP.colNom]=name;
  else{actions.push(['AddColumn',CFG.cats,'nom',{type:'Text'}]);fields.nom=name;}
  if(APP.colCol)fields[APP.colCol]='bleu';
  else{actions.push(['AddColumn',CFG.cats,'couleur',{type:'Text'}]);fields.couleur='bleu';}
  if(APP.colAct)fields[APP.colAct]=false;
  actions.push(['AddRecord',CFG.cats,null,fields]);
  let newId=null;
  try{const res=await grist.docApi.applyUserActions(actions);newId=res?.retValues?.[actions.length-1]??null;}
  catch(e){console.warn('addCat:',e.message);catMsg(`Ajout impossible : ${e.message}`);return;}
  catMsg('');
  document.getElementById('new-cat-name').value='';
  // Ouvre directement le formulaire d'édition (couleurs, emoji, valeurs) de la nouvelle catégorie
  if(Number.isInteger(newId))editingCatId=newId;
  await fetchAllTables();
}

// ── Régions ───────────────────────────────────────────────
function buildRegionFilter(){
  const regions=new Map();
  for(const d of Object.values(APP.depts)){
    if(d.nom_region&&!regions.has(d.nom_region))regions.set(d.nom_region,d.code_region||'');
  }
  const sel=document.getElementById('reg-filter');
  const current=sel.value;
  setHtml(sel,html`<option value="">— Toutes les régions —</option>`);
  [...regions.entries()].sort((a,b)=>a[0].localeCompare(b[0])).forEach(([nom])=>{
    const o=document.createElement('option');
    o.value=nom;o.textContent=nom;o.selected=nom===current;
    sel.appendChild(o);
  });
}

// Contour en gras de la région sélectionnée dans le filtre
const REGIONS_URL=`assets/regions.geojson`;
const REGION_STYLE={pane:`regionPane`,interactive:false,style:{color:`#111`,weight:3.5,opacity:1,fill:false}};
let regionFeats=null;      // contours des régions métropolitaines (chargés au premier usage)
let regionLayers=[];       // [{map,layer}] actuellement dessinés
let drawnRegion=``;        // région actuellement dessinée
const normTxt=s=>String(s||``).trim().toLowerCase().normalize(`NFD`).replace(/[̀-ͯ]/g,``);
async function loadRegionFeats(){
  if(!regionFeats){try{regionFeats=withoutEnclaves((await fetchJson(REGIONS_URL)).features||[]);}catch(e){console.warn(`Contours des régions :`,e.message);regionFeats=[];}}
  return regionFeats;
}
function clearRegionOutline(){
  for(const{map,layer}of regionLayers)map.removeLayer(layer);
  regionLayers=[];
}
async function highlightRegion(){
  const name=document.getElementById(`reg-filter`).value;
  if(name===drawnRegion)return;
  drawnRegion=name;
  clearRegionOutline();
  if(!name)return;
  const depts=Object.values(APP.depts).filter(d=>d.nom_region===name);
  // Outre-mer : la région = le département, on entoure son encart
  for(const m of depts.flatMap(d=>d.members)){
    if(!mLayers[m])continue;
    const layer=L.geoJSON(mLayers[m].toGeoJSON(),REGION_STYLE).addTo(mMaps[m]);
    regionLayers.push({map:mMaps[m],layer});
  }
  // Métropole : contour officiel de la région, trouvé par son code puis par son nom
  const rawCode=depts.find(d=>d.code_region)?.code_region;
  const code=rawCode?String(rawCode).padStart(2,`0`):``;
  const feats=await loadRegionFeats();
  if(drawnRegion!==name)return;   // la sélection a changé pendant le chargement
  const f=feats.find(x=>code&&String(x.properties?.code)===code)||feats.find(x=>normTxt(x.properties?.nom)===normTxt(name));
  if(f)regionLayers.push({map:mainMap,layer:L.geoJSON(f,REGION_STYLE).addTo(mainMap)});
}

// Contour en gras du département recherché (champ de recherche)
// - sans filtre de région : même épaisseur que la région
// - avec filtre de région : moitié moins épais, et seulement s'il appartient à la région
let deptLayers=[];         // [{map,layer}] actuellement dessinés
// Département désigné par la recherche : correspondance exacte (code ou nom), sinon résultat unique
function searchedDept(){
  const q=normTxt(document.getElementById(`dsearch`).value);
  if(!q)return null;
  const all=Object.values(APP.depts);
  const exact=all.find(d=>normTxt(d.code)===q||normTxt(d.nom)===q);
  if(exact)return exact;
  const hits=all.filter(d=>normTxt(d.nom).includes(q)||normTxt(d.code).includes(q));
  return hits.length===1?hits[0]:null;
}
function highlightDept(){
  for(const{map,layer}of deptLayers)map.removeLayer(layer);
  deptLayers=[];
  const d=searchedDept();if(!d)return;
  const region=document.getElementById(`reg-filter`).value;
  if(region&&d.nom_region!==region)return;   // hors de la région filtrée : incohérent, pas de contour
  const weight=REGION_STYLE.style.weight/(region?2:1);
  const opts={...REGION_STYLE,style:{...REGION_STYLE.style,weight}};
  const draw=(map,l)=>deptLayers.push({map,layer:L.geoJSON(l.toGeoJSON(),opts).addTo(map)});
  // Regroupement : chacun de ses départements est entouré
  for(const m of d.members)if(mLayers[m])draw(mMaps[m],mLayers[m]);
  if(geoLayer)geoLayer.eachLayer(l=>{if(d.members.includes(String(l.feature?.properties?.code||``)))draw(mainMap,l);});
}

// ── Liste départements ────────────────────────────────────
const SPLIT_RANK={A:0.1,B:0.2};   // ordre des départements scindés : 64A, 64B après 64
function sk(c){
  if(c===`2A`)return 20.1;
  if(c===`2B`)return 20.2;
  const n=Number.parseInt(c,10);if(Number.isNaN(n))return 999;
  const s=String(c).slice(-1).toUpperCase();      // 64A → 64.1, 64B → 64.2
  return n+(SPLIT_RANK[s]||0);
}
function setF(f,btn){deptFilter=f;document.querySelectorAll('.fb').forEach(b=>b.classList.remove('on'));btn.classList.add('on');renderDepts();}

function getFilteredList(){
  const search=document.getElementById('dsearch').value.toLowerCase();
  const region=document.getElementById('reg-filter').value;
  let list=Object.values(APP.depts).sort((a,b)=>sk(a.code)-sk(b.code));
  if(search)list=list.filter(d=>d.nom.toLowerCase().includes(search)||d.code.toLowerCase().includes(search));
  if(region)list=list.filter(d=>d.nom_region===region);
  if(deptFilter==='sel')list=list.filter(d=>d.catIds.length>0);
  if(deptFilter==='vis')list=list.filter(d=>d.visible);
  if(deptFilter==='hid')list=list.filter(d=>!d.visible);
  return list;
}

function renderDepts(){
  const wrap=document.getElementById('dw');
  const list=getFilteredList();
  document.getElementById('dbadge').textContent=`(${list.length}/${Object.keys(APP.depts).length})`;
  const activeCats=shownCats();
  const ro=isColsFormat();   // format en colonnes : lecture seule (saisie dans la table source)
  const roTip=ro?` – à modifier dans la table ${CFG.wide}`:'';
  wrap.replaceChildren();
  for(const d of list){
    const row=document.createElement('div');
    row.className='dr'+(d.visible?'':' gray');
    const dots=activeCats.map(cat=>deptCatCell(d,cat,ro,roTip));
    setHtml(row,html`<input type="checkbox" class="dvis" ${d.visible&&'checked'} title="Visible/grisé" aria-label="Visible : ${d.nom}" data-change="toggleVis" data-args="${args(d.code)}" data-arg="checked"><span class="dc${d.members.length>1&&' grp'}">${d.code}</span><span class="dn">${d.nom}</span><div class="dcs">${dots.length?dots:html`<span style="font-size:10px;color:#bbb">—</span>`}</div>`);
    wrap.appendChild(row);
  }
}
// Case d'un département pour une catégorie affichée : liste de valeurs, emoji ou pastille de couleur
function deptCatCell(d,cat,ro,roTip){
  if(isValCat(cat))return deptValSelect(d,cat,ro,roTip);
  const on=d.catIds.includes(cat._id);
  if(isEmoCat(cat)){
    if(ro)return html`<div class="cdot emo ro${on&&' on'}" title="${cat.nom}${roTip}">${cat.emoji}</div>`;
    return html`<div class="cdot emo${on&&' on'}" title="${cat.nom}" data-click="toggleDeptCat" data-args="${args(d.code,cat._id)}">${cat.emoji}</div>`;
  }
  const co=col(cat.couleur)||NAMED.bleu;
  const bg=on?co:'#ddd',border=on?co:'#bbb';
  if(ro)return html`<div class="cdot ro" title="${cat.nom}${roTip}" style="background:${bg};border-color:${border}"></div>`;
  return html`<div class="cdot" title="${cat.nom}" style="background:${bg};border-color:${border}" data-click="toggleDeptCat" data-args="${args(d.code,cat._id)}"></div>`;
}
// Catégorie à valeurs : liste de choix de la valeur (— = département non affecté)
function deptValSelect(d,cat,ro,roTip){
  const r=deptScaleEntry(d,cat);
  const bg=r?(r.entry?.color||UNKNOWN_VAL_COLOR):'#fff';
  return html`<select class="cval" ${ro&&'disabled'} aria-label="${cat.nom} – ${d.nom}" title="${cat.nom}${roTip}" style="background:${bg};color:${textOn(bg)}" data-change="setDeptValue" data-args="${args(d.code,cat._id)}" data-arg="value">
          <option value="">—</option>
          ${r&&!r.entry&&html`<option disabled selected>${fmtVal(r.raw)||'?'} – hors échelle</option>`}
          ${r?.entry&&!r.exact&&html`<option disabled selected>${fmtVal(r.raw)} → ${r.entry.value}</option>`}
          ${cat.scale.map(s=>html`<option value="${s.value}" ${r?.exact&&r.entry===s&&'selected'}>${s.value}${s.label&&' – '+s.label}</option>`)}
        </select>`;
}

// ── Actions groupées ──────────────────────────────────────
async function bulkVis(val){
  const list=getFilteredList();
  const actions=list.map(d=>['UpdateRecord',CFG.depts,d._id,{visible:val}]);
  if(!actions.length)return;
  // Un seul envoi : tout ou rien, et un seul « Annuler » dans Grist
  try{await grist.docApi.applyUserActions(actions);}
  catch(e){console.warn('bulkVis:',e.message);}
  await fetchAllTables();
}

// ── Interactions → Grist ──────────────────────────────────
// ── Catégories affichées ──────────────────────────────────
// La colonne active/selectionnee de la table des catégories est la sélection PAR DÉFAUT, à l'ouverture de la carte.
// Cocher ou décocher une catégorie dans le widget ne change que l'affichage de l'utilisateur, quel que soit son rôle,
// et n'écrit rien dans Grist ; la sélection par défaut se modifie dans la table.
// selection : catId → coché, choisi par l'utilisateur (null tant qu'il n'a rien changé : sélection par défaut).
// Conservée à chaque relecture de la table, jusqu'au rechargement du widget.
let selection=null;
function applySelection(){
  if(!selection)return;
  for(const c of APP.cats)if(selection.has(c._id))c.active=selection.get(c._id);   // nouvelle catégorie : défaut
}
// Coche ou décoche une catégorie dans la sélection de l'utilisateur.
// Une catégorie à valeurs s'affiche seule, et cocher une autre catégorie retire la catégorie à valeurs.
function selectCat(catId,val){
  const cat=APP.cats.find(c=>c._id===catId);
  selection=new Map(APP.cats.map(c=>[c._id,c.active]));
  selection.set(catId,val);
  if(val&&cat)for(const c of APP.cats)if(c._id!==catId&&(isValCat(cat)||isValCat(c)))selection.set(c._id,false);
  applySelection();
}
function toggleCat(catId,val){
  selectCat(catId,val);
  renderCats();renderDepts();refresh();
}
// Valeur d'un département pour une catégorie à valeurs ('' = retirer le département de la catégorie)
async function setDeptValue(code,catId,value){
  if(isColsFormat())return;   // format en colonnes : lecture seule
  const deptRowId=APP.deptRowId[code];if(!deptRowId)return;
  const cat=APP.cats.find(c=>c._id===catId);if(!cat)return;
  const existing=Object.entries(APP.dcRows).find(([,v])=>v.dept_id===deptRowId&&v.cat_id===catId);
  const existingId=existing?Number.parseInt(existing[0],10):null;
  const actions=value===''?removeValueActions(existingId):storeValueActions(deptRowId,cat,value,existingId);
  if(!actions.length)return;
  try{await grist.docApi.applyUserActions(actions);}
  catch(e){console.warn('setDeptValue:',e.message);}
  await fetchAllTables();
}
// Retrait du département de la catégorie : suppression de son affiliation, s'il en a une
function removeValueActions(existingId){
  return existingId===null?[]:[['RemoveRecord',CFG.dc,existingId]];
}
// Enregistrement de la valeur : mise à jour de l'affiliation existante, sinon création
function storeValueActions(deptRowId,cat,value,existingId){
  const actions=[];
  let colV=APP.colDcVal;
  if(!colV){
    // Colonne absente : création dans la table des affiliations (numérique si toutes les valeurs le sont)
    colV='valeur';
    const numeric=cat.scale.every(s=>Number.isFinite(Number(s.value.replace(',','.'))));
    actions.push(['AddColumn',CFG.dc,colV,{type:numeric?'Numeric':'Text'}]);
  }
  const n=Number(String(value).replace(',','.'));
  const stored=Number.isFinite(n)?n:value;
  if(existingId===null)actions.push(['AddRecord',CFG.dc,null,{[CFG.colDept]:deptRowId,[CFG.colCat]:cat._id,[colV]:stored}]);
  else actions.push(['UpdateRecord',CFG.dc,existingId,{[colV]:stored}]);
  return actions;
}
async function toggleVis(code,val){
  const rowId=APP.deptRowId[code];if(!rowId)return;
  try{await grist.docApi.applyUserActions([['UpdateRecord',CFG.depts,rowId,{visible:val}]]);}
  catch(e){console.warn('toggleVis:',e.message);}
  await fetchAllTables();
}
async function toggleDeptCat(code,catId){
  if(isColsFormat())return;   // format en colonnes : lecture seule
  const deptRowId=APP.deptRowId[code];if(!deptRowId)return;
  const existing=Object.entries(APP.dcRows).find(([,v])=>v.dept_id===deptRowId&&v.cat_id===catId);
  try{
    if(existing){await grist.docApi.applyUserActions([['RemoveRecord',CFG.dc,Number.parseInt(existing[0],10)]]);}
    else{const rec={};rec[CFG.colDept]=deptRowId;rec[CFG.colCat]=catId;await grist.docApi.applyUserActions([['AddRecord',CFG.dc,null,rec]]);}
  }catch(e){console.warn('toggleDeptCat:',e.message);}
  await fetchAllTables();
}

// ── Mode / UI ─────────────────────────────────────────────
function setMode(m,redraw=true){
  APP.mode=m;
  for(const k of MODES)document.getElementById(`mode-${k}`).classList.toggle('on',k===m);
  document.getElementById('uc-wrap').classList.toggle('show',m==='unique');
  document.getElementById('ch-wrap').classList.toggle('show',m==='choropleth');
  if(redraw){renderDepts();refresh();}
}
// Modes de coloration proposés seulement s'ils ont un sens pour les données chargées :
//  - Catégorie : au moins une catégorie ;
//  - Unique : au moins un département grisé (sinon toute la carte serait d'une seule couleur) ;
//  - Choroplèthe : une colonne valeur numérique renseignée dans la table des départements.
// Un seul mode possible : les boutons sont masqués. Mode courant devenu sans objet : retour au premier mode disponible.
const MODES=['categorie','unique','choropleth'];
function availableModes(){
  const depts=Object.values(APP.depts);
  const ok={
    categorie:APP.cats.length>0,
    unique:depts.some(d=>!d.visible)&&depts.some(d=>d.visible),
    choropleth:depts.some(d=>typeof d.valeur==='number'&&Number.isFinite(d.valeur)),
  };
  return MODES.filter(k=>ok[k]);
}
function updateModeButtons(){
  const avail=availableModes();
  for(const k of MODES)document.getElementById(`mode-${k}`).style.display=avail.includes(k)?'':'none';
  document.getElementById('mode-btns').style.display=avail.length>1?'flex':'none';
  if(!avail.includes(APP.mode))setMode(avail[0]||'categorie',false);
}
// Réglages de la barre d'outils et des panneaux (anciens gestionnaires inline de la page)
function setUniqueColor(v){APP.uniqueColor=v;refresh();}
function setChoroLow(v){APP.choroLow=v;refresh();}
function setChoroHigh(v){APP.choroHigh=v;refresh();}
function setUseCumul(on){APP.useCumul=on;document.getElementById('cumsw').style.opacity=on?'1':'0.3';refresh();}
function setCumulColor(v){APP.cumulColor=v;document.getElementById('cumsw').style.background=v;refresh();}
function onSearch(){renderDepts();highlightDept();}
function onRegionChange(){renderDepts();runAsync(highlightRegion());highlightDept();}
function tog(h){const b=h.nextElementSibling,a=h.querySelector('.arr');b.classList.toggle('closed');a.textContent=b.classList.contains('closed')?'▸':'▾';}

// ── Fetch tables Grist ────────────────────────────────────
// Première colonne de la table t parmi les noms candidats cs ; null si aucune
function findCol(t,...cs){
  for(const c of cs){
    if(t[c]!==undefined)return c;
  }
  return null;
}
// ── Format en colonnes (lecture seule) ────────────────────
// Une ligne par département, une colonne par catégorie. Chaque catégorie indique sa colonne source
// dans sa colonne « colonne » (identifiant Grist ou libellé de la colonne).
// Catégorie simple : cellule non vide = département dans la catégorie. Catégorie à valeurs : la cellule est la valeur.

// Métadonnées Grist : type et libellé de chaque colonne, par table
async function loadColumnsMeta(){
  try{
    const t=await grist.docApi.fetchTable(`_grist_Tables`),c=await grist.docApi.fetchTable(`_grist_Tables_column`);
    const tableOf={};(t.id||[]).forEach((id,i)=>{tableOf[id]=String(t.tableId[i]);});
    const meta={};
    (c.id||[]).forEach((_,i)=>{
      const tb=tableOf[c.parentId[i]];if(!tb)return;
      (meta[tb]||(meta[tb]={}))[String(c.colId[i])]={type:String(c.type?.[i]||``),label:String(c.label?.[i]||``)};
    });
    return meta;
  }catch(e){console.warn(`Métadonnées Grist :`,e.message);return {};}
}
// Nom de colonne comparé sans accents, espaces, ponctuation ni casse (« Niveau équipement » = « Niveau_equipement »)
const normColName=s=>normTxt(s).replace(/[^a-z0-9]/g,``);
// Code de département normalisé : 1 / "1" → "01", "2a" → "2A"
function deptCodeKey(v){
  const s=String(v??``).trim().toUpperCase();
  return /^\d$/.test(s)?`0${s}`:s;
}
// Regroupement de départements : code de la forme « 75/92/93/94 » ou « 01-03 » (tout séparateur non alphanumérique).
// Renvoie les codes des départements de la carte, normalisés (« 1 » → « 01 ») ; un seul code pour une ligne simple.
function groupMembers(code){
  return [...new Set(String(code??``).split(/[^0-9A-Za-z]+/).filter(Boolean).map(deptCodeKey))];
}
// Clé de jointure d'un code (simple ou groupe) : indépendante du séparateur et de l'ordre (« 92-75 » = « 75/92 »)
function groupKey(code){return groupMembers(code).sort((a,b)=>a.localeCompare(b)).join(`/`);}
// Cellule « remplie » : case cochée, nombre (≠ 0 pour une catégorie simple), texte non vide, liste non vide
function cellFilled(v,valued){
  if(v===null||v===undefined)return false;
  if(Array.isArray(v))return v[0]===`L`?v.length>1:v.length>0;
  if(typeof v===`string`)return v.trim()!==``;
  if(typeof v===`boolean`)return v;
  if(typeof v===`number`)return valued?Number.isFinite(v):v!==0;
  return true;
}
// Colonne source d'une catégorie (format en colonnes) : identifiant exact, sinon nom ou libellé approchant
function resolveSrcCol(name,colIds,lookup){
  if(!name)return null;
  if(colIds.includes(name))return name;
  return lookup.get(normColName(name))||null;
}
function loadWideData(w,meta){
  const colsMeta=meta[CFG.wide]||{};
  const colIds=Object.keys(w).filter(k=>k!==`id`&&k!==`manualSort`&&!k.startsWith(`gristHelper_`));
  APP.wideCols=colIds.map(id=>({id,label:colsMeta[id]?.label||id}));
  const refType=`Ref:${CFG.depts}`;
  const deptCol=wideDeptCol(w,colIds,colsMeta,refType);
  APP.wideDeptCol=deptCol||null;
  // Colonne source de chaque catégorie (identifiant exact, sinon identifiant ou libellé rapproché)
  const lookup=colNameLookup(colIds,colsMeta);
  for(const cat of APP.cats){
    const src=resolveSrcCol(cat.colonne,colIds,lookup);
    cat.srcCol=src&&src!==deptCol?src:null;
  }
  if(deptCol)fillWideDepts(w,deptCol,colsMeta[deptCol]?.type===refType);
}
// Colonne département : configurée, sinon première référence vers la table des départements, sinon nom usuel
function wideDeptCol(w,colIds,colsMeta,refType){
  if(CFG.colWideDept&&colIds.includes(CFG.colWideDept))return CFG.colWideDept;
  return colIds.find(c=>colsMeta[c]?.type===refType)
    ||findCol(w,`dept`,`Dept`,`departement`,`Departement`,`code_dept`,`code`,`Code`);
}
// Nom normalisé → identifiant de colonne ; l'identifiant puis le libellé de chaque colonne, le premier arrivé l'emporte
function colNameLookup(colIds,colsMeta){
  const lookup=new Map();
  const add=(name,c)=>{const k=normColName(name);if(!lookup.has(k))lookup.set(k,c);};
  for(const c of colIds){
    add(c,c);
    const lab=colsMeta[c]?.label;
    if(lab)add(lab,c);
  }
  return lookup;
}
// Affectation des départements : une ligne de la table large par département, une colonne par catégorie
function fillWideDepts(w,deptCol,isRef){
  const byId=new Map(Object.values(APP.depts).map(d=>[d._id,d]));
  const byCode=new Map(Object.values(APP.depts).map(d=>[groupKey(d.code),d]));
  const srcCats=APP.cats.filter(c=>c.srcCol);
  const ids=w.id||[];
  for(let i=0;i<ids.length;i++){
    const dv=w[deptCol][i];
    const d=isRef?byId.get(dv):byCode.get(groupKey(dv));
    if(d)for(const cat of srcCats)setWideCell(d,cat,w[cat.srcCol][i]);
  }
}
// Cellule remplie → département affecté à la catégorie, avec sa valeur
function setWideCell(d,cat,raw){
  if(!cellFilled(raw,isValCat(cat)))return;
  if(!d.catIds.includes(cat._id))d.catIds.push(cat._id);
  // Liste de choix (['L', ...]) : valeurs jointes
  const items=listItems(raw);
  d.catVals[cat._id]=items?items.join(`, `):raw;
}

async function fetchAllTables(){
  const dTable=await tryFetchTable(CFG.depts);
  const cTable=await tryFetchTable(CFG.cats);
  // Affiliations : table large (format en colonnes) ou table de liaison (format en lignes)
  const linkName=isColsFormat()?CFG.wide:CFG.dc;
  const linkTable=linkName?await tryFetchTable(linkName):null;

  const missing=[];
  if(!loadDepts(dTable))missing.push(`Départements (${CFG.depts})`);
  if(!loadCats(cTable))missing.push(`Catégories (${CFG.cats})`);
  missing.push(...await loadLinks(linkTable));
  showConfigBanner(missing);

  updateModeButtons();
  buildRegionFilter();
  runAsync(highlightRegion());   // contours chargés en arrière-plan : ne retarde pas la liste
  renderCats();
  renderDepts();
  // Redessine les contours si la table passe de 64 à 64A/64B (ou inversement), idem pour 76
  if(GEO&&splitKey()!==renderedSplitKey)renderMap(GEO);
  // Regroupements ajoutés, modifiés ou retirés : une étiquette par groupe, à replacer
  else if(geoLayer&&labelKey()!==renderedLabelKey)buildLabels();
  highlightDept();
  refresh();
}
// Lecture d'une table Grist ; null si elle est introuvable ou illisible
async function tryFetchTable(name){
  try{return await grist.docApi.fetchTable(name);}
  catch(_){return null;}   // signalé à l'utilisateur par la bannière « Configuration à vérifier »
}
// Valeur de la colonne col à la ligne i ; dflt si la colonne n'existe pas
function cellOr(table,col,i,dflt){return col?table[col][i]:dflt;}
// Départements ; false si la table est absente
function loadDepts(t){
  APP.depts={};APP.deptRowId={};APP.geoDept={};
  if(!t)return false;
  const cols={
    code:findCol(t,'code_dept','code','Code','num_dep'),
    nom:findCol(t,'nom_dept','nom','name','Nom','Name'),
    vis:findCol(t,'visible','Visible','actif'),
    val:findCol(t,'valeur','Valeur','value','Value'),
    reg:findCol(t,'nom_region','region','Region','nom_reg','r_gion'),
    regCode:findCol(t,'code_region','code_reg'),
  };
  const ids=t.id||[];
  for(let i=0;i<ids.length;i++){
    const d=deptRecord(t,cols,i);
    if(!d)continue;
    APP.depts[d.code]=d;
    APP.deptRowId[d.code]=d._id;
    mapMembers(d);
  }
  return true;
}
// Départements de la carte représentés par la ligne d ; un département déjà représenté garde sa première ligne
function mapMembers(d){
  for(const m of d.members){
    const prev=APP.geoDept[m];
    if(prev)console.warn(`Département ${m} présent dans « ${prev.code} » et « ${d.code} » : « ${prev.code} » est retenu.`);
    else APP.geoDept[m]=d;
  }
}
// Ligne de la table des départements qui représente le département code de la carte (seul ou dans un regroupement)
function deptAt(code){return APP.geoDept[code]||null;}
// Ligne i de la table des départements ; null sans code
function deptRecord(t,cols,i){
  const code=String(cellOr(t,cols.code,i,'')||'').trim();
  if(!code)return null;
  const rawVis=cellOr(t,cols.vis,i,true);
  return{
    _id:t.id[i],code,
    members:groupMembers(code),   // départements de la carte (plusieurs pour un regroupement)
    nom:String(cellOr(t,cols.nom,i,code)||code),
    visible:rawVis===true||rawVis===1,
    valeur:cellOr(t,cols.val,i,null)??null,
    catIds:[],catVals:{},
    nom_region:String(cellOr(t,cols.reg,i,'')||''),
    code_region:String(cellOr(t,cols.regCode,i,'')||''),
  };
}
// Catégories ; false si la table est absente
function loadCats(t){
  APP.cats=[];
  const cols=t?{
    nom:findCol(t,'nom','name','Nom','Name','label'),
    col:findCol(t,'couleur','color','Color','Couleur'),
    act:findCol(t,'active','Active','selectionnee','S_lection','s_lection','selection','Selection','selected','actif','Actif','visible','Visible'),
    emo:findCol(t,'emoji','Emoji','icone','Icone','ic_ne','Ic_ne','icon','Icon'),
    src:findCol(t,'colonne','Colonne','column','Column','source','Source'),
    scale:findCol(t,'valeurs','Valeurs','echelle','Echelle','_chelle','niveaux','Niveaux'),
  }:{nom:null,col:null,act:null,emo:null,src:null,scale:null};
  Object.assign(APP,{colEmoji:cols.emo,colScale:cols.scale,colAct:cols.act,colSrc:cols.src,colNom:cols.nom,colCol:cols.col});
  if(!t)return false;
  const ids=t.id||[];
  for(let i=0;i<ids.length;i++)APP.cats.push(catRecord(t,cols,i));
  applySelection();
  return true;
}
// Ligne i de la table des catégories
function catRecord(t,cols,i){
  const id=t.id[i];
  const rawAct=cellOr(t,cols.act,i,false);
  return{
    _id:Math.trunc(Number(id))||0,
    nom:cols.nom?String(t[cols.nom][i]||`Cat${id}`):String(id),
    couleur:String(cellOr(t,cols.col,i,'bleu')||'bleu'),
    active:rawAct===true||rawAct===1,
    emoji:String(cellOr(t,cols.emo,i,'')??'').trim(),
    scale:cols.scale?parseScale(t[cols.scale][i]):[],
    colonne:String(cellOr(t,cols.src,i,'')??'').trim(),
    srcCol:null,
  };
}
// Affiliations département ↔ catégorie ; renvoie les éléments de configuration manquants
async function loadLinks(linkTable){
  APP.dcRows={};APP.wideCols=[];APP.wideDeptCol=null;APP.colDcVal=null;
  if(!isColsFormat()){
    if(linkTable)loadDcLinks(linkTable);
    return [];
  }
  if(!linkTable)return [`Données en colonnes (${CFG.wide||'table non configurée'})`];
  loadWideData(linkTable,await loadColumnsMeta());
  return APP.wideDeptCol?[]:[`colonne département introuvable dans ${CFG.wide}`];
}
// Format en lignes : une ligne de la table de liaison par affiliation (valeur facultative)
function loadDcLinks(t){
  const colD=findCol(t,CFG.colDept,'dept','Dept','departement','Departement');
  const colC=findCol(t,CFG.colCat,'categorie','Categorie','cat','Categories');
  const colV=findCol(t,...(CFG.colVal?[CFG.colVal]:[]),'valeur','Valeur','value','Value','niveau','Niveau','note','Note');
  APP.colDcVal=colV;
  const ids=t.id||[];
  for(let i=0;i<ids.length;i++){
    const deptId=cellOr(t,colD,i,null),catId=cellOr(t,colC,i,null);
    if(deptId&&catId)addDcLink(ids[i],deptId,catId,cellOr(t,colV,i,null)??null);
  }
}
function addDcLink(rowId,deptId,catId,valeur){
  APP.dcRows[rowId]={dept_id:deptId,cat_id:catId,valeur};
  const entry=Object.values(APP.depts).find(d=>d._id===deptId);
  if(entry&&!entry.catIds.includes(catId)){entry.catIds.push(catId);entry.catVals[catId]=valeur;}
}
// Bannière « Configuration à vérifier » : affichée tant qu'il manque une table ou une colonne
function showConfigBanner(missing){
  const banner=document.getElementById('cfg-banner');
  if(missing.length)document.getElementById('cfg-banner-msg').textContent='Configuration à vérifier : '+missing.join(', ');
  banner.classList.toggle('show',missing.length>0);
}

// ── Boot ──────────────────────────────────────────────────
async function boot(){
  initMaps();
  document.getElementById('cumsw').style.background=APP.cumulColor;

  document.getElementById('ldg').classList.remove('gone');
  document.getElementById('ldg-msg').textContent='Chargement de la carte…';
  let geo;
  try{geo=await loadGeoJSON();renderMap(geo);}
  catch(e){document.getElementById('ldg-msg').textContent='Erreur carte: '+e.message;}
  document.getElementById('ldg').classList.add('gone');

  grist.ready({requiredAccess:'full'});

  let optionsLoaded=false;
  // Rappels synchrones : Grist n'attend pas de promesse, les erreurs passent par runAsync
  grist.onOptions(opts=>{
    if(opts&&Object.keys(opts).length>0)loadConfig(opts);
    optionsLoaded=true;
    runAsync(fetchAllTables());
  });
  setTimeout(()=>{if(!optionsLoaded){optionsLoaded=true;runAsync(fetchAllTables());}},2000);

  grist.onRecords(()=>runAsync(fetchAllTables()));
  grist.onRecord(()=>runAsync(fetchAllTables()));

  setTimeout(()=>{mainMap.invalidateSize();for(const m of Object.values(mMaps))m.invalidateSize();},400);
}

new ResizeObserver(()=>{
  if(mainMap)mainMap.invalidateSize();
  for(const m of Object.values(mMaps))m.invalidateSize();
}).observe(document.getElementById('mp'));
// Liste blanche des actions déclenchables depuis la page (data-click, data-change, data-input, data-keydown)
const ACTIONS={
  addCat,addScaleRow,bulkVis,cancelEdit,clearChipSelection,closeModal,fillDefaultScale,
  onCfgFormatChange,onCfgTableChange,onCfgWideChange,onRegionChange,onSearch,pickColor,removeScaleRow,
  saveCatEdit,saveConfig,setChoroHigh,setChoroLow,setCumulColor,setDeptValue,setF,setMode,setUniqueColor,
  setUseCumul,showConfig,showGuide,startEditCat,tog,toggleCat,toggleCodes,toggleDeptCat,toggleVis,
};
bindActions(ACTIONS);
window.addEventListener('DOMContentLoaded',()=>runAsync(boot()));
