'use strict';
// Widget Grist « Export CSV » : export d'une table, ou de plusieurs tables jointes, en fichier CSV téléchargé.
// Le widget ne modifie pas les données exportées : il n'écrit que dans la table des modèles d'export (Modeles_export),
// et mémorise ses derniers choix dans ses options.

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
const $=id=>document.getElementById(id);

// ── État ──────────────────────────────────────────────────
// META.cols[table] = [{id, label, type, display}] dans l'ordre des colonnes de Grist
//   display : colonne d'aide de Grist qui contient la valeur affichée d'une référence (gristHelper_Display…)
// emailCol : null si la table des modèles n'a pas de colonne email, sinon {trigger} (remplie automatiquement ?)
const META={tables:[],cols:{},hasModelTable:false,emailCol:null};
// joins : [{table, left:'Table.colonne', right:'colonne'}] ; chaque table jointe se rattache à une table déjà choisie
// cols  : {table: [colonnes]} colonnes exportées ; table absente = toutes les colonnes
const ST={base:``,joins:[],cols:{},joinType:`left`,format:`excel`,safe:true};
// Modèles d'export : une ligne par modèle dans la table MODEL_TABLE (créée au premier enregistrement)
const MODEL_TABLE=`Modeles_export`;
const MODEL_COLS=[`nom`,`tables`,`jointures`,`colonnes`,`options`];
// Propriétaire du modèle : l'API des widgets ne donne pas l'e-mail de l'utilisateur, c'est Grist qui le
// renseigne à la création de la ligne (formule d'initialisation user.Email, « appliquer aux nouvelles lignes »).
// Ligne sans e-mail = modèle commun (saisi à la main, proposé à tous).
// Le filtrage « chacun ne voit que ses modèles et les modèles communs » relève des règles d'accès (voir docs/export-csv.md).
const EMAIL_COL=`email`;
const EMAIL_COL_INFO={type:`Text`,isFormula:false,formula:`user.Email`,recalcWhen:0};
let MODELS=[];             // [{id, nom, tables, jointures, colonnes, options, email}] (textes bruts de la table, nom sans espaces autour)
let currentModelId=null;   // modèle chargé (null = configuration libre)
let modelCols=[];          // colonnes présentes dans la table des modèles
const openCols=new Set();  // tables dont la liste de colonnes est dépliée
const PREVIEW_ROWS=5;
let lastExport=null;       // dernier résultat calculé (aperçu)
let previewTimer=null;
let previewSeq=0;

// ── Métadonnées du document ───────────────────────────────
async function loadMeta(){
  const t=await grist.docApi.fetchTable(`_grist_Tables`);
  const c=await grist.docApi.fetchTable(`_grist_Tables_column`);
  // Tables et colonnes inaccessibles à l'utilisateur (règles d'accès) : Grist garde la ligne de métadonnées
  // mais vide son identifiant ; elles sont ignorées (sinon : lignes vides dans les listes)
  const tableOf={};
  (t.id||[]).forEach((id,i)=>{const name=String(t.tableId[i]??``);if(name)tableOf[id]=name;});
  const colIdOf={};
  (c.id||[]).forEach((id,i)=>{colIdOf[id]=String(c.colId[i]??``);});
  const cols={};
  (c.id||[]).forEach((_,i)=>{
    const table=tableOf[c.parentId[i]];if(!table)return;
    const id=colIdOf[c.id[i]];
    if(!id||id===`manualSort`||id.startsWith(`gristHelper_`))return;
    (cols[table]||(cols[table]=[])).push({
      id,label:String(c.label?.[i]||id),type:String(c.type?.[i]||`Any`),
      display:c.displayCol?.[i]?colIdOf[c.displayCol[i]]||null:null,
      pos:Number(c.parentPos?.[i]??i),
    });
  });
  for(const list of Object.values(cols))list.sort((a,b)=>a.pos-b.pos);
  META.cols=cols;
  META.hasModelTable=Object.values(tableOf).includes(MODEL_TABLE);
  const e=(c.id||[]).findIndex((_,i)=>tableOf[c.parentId[i]]===MODEL_TABLE&&c.colId[i]===EMAIL_COL);
  META.emailCol=e<0?null:{trigger:isEmailTrigger(c,e)};
  META.tables=Object.values(tableOf)
    .filter(id=>!id.startsWith(`_grist`)&&!id.startsWith(`GristHidden`)&&id!==MODEL_TABLE)
    .sort((a,b)=>a.localeCompare(b,`fr`));
}
// Colonne email remplie par Grist à la création de la ligne seulement : colonne de données (pas une formule),
// formule d'initialisation user.Email, sans recalcul ultérieur (sinon l'e-mail changerait à chaque modification)
function isEmailTrigger(c,i){
  const deps=c.recalcDeps?.[i];
  return !c.isFormula?.[i]
    &&String(c.formula?.[i]??``).trim()===`user.Email`
    &&!c.recalcWhen?.[i]
    &&(!Array.isArray(deps)||deps.length<=1);           // null ou ['L'] : aucune dépendance
}
const colsOf=table=>META.cols[table]||[];
const colInfo=(table,id)=>colsOf(table).find(c=>c.id===id)||null;
const colLabel=(table,id)=>id===`id`?`id (identifiant de ligne)`:(colInfo(table,id)?.label||id);
// Référence simple « Ref:Table » (pas RefList) ; type absent toléré
const isRef=type=>String(type??``).startsWith(`Ref:`);
const refTarget=type=>isRef(type)?type.slice(4):null;

// ── Jointures proposées par défaut ────────────────────────
// 1. la table jointe a une référence vers une table déjà choisie  → choisie.id = jointe.référence
// 2. une table déjà choisie a une référence vers la table jointe  → choisie.référence = jointe.id
// 3. colonne de même identifiant des deux côtés
function suggestJoin(table,earlier){
  return joinByRefInJoined(table,earlier)||joinByRefInEarlier(table,earlier)||joinBySameId(table,earlier)||{left:``,right:``};
}
// Règle 1
function joinByRefInJoined(table,earlier){
  const c=colsOf(table).find(x=>{const t=refTarget(x.type);return t&&earlier.includes(t);});
  return c?{left:`${refTarget(c.type)}.id`,right:c.id}:null;
}
// Règle 2
function joinByRefInEarlier(table,earlier){
  for(const e of earlier){
    const c=colsOf(e).find(x=>refTarget(x.type)===table);
    if(c)return{left:`${e}.${c.id}`,right:`id`};
  }
  return null;
}
// Règle 3
function joinBySameId(table,earlier){
  for(const e of earlier){
    const c=colsOf(table).find(x=>colInfo(e,x.id));
    if(c)return{left:`${e}.${c.id}`,right:c.id};
  }
  return null;
}
const chosenTables=()=>[ST.base,...ST.joins.map(j=>j.table)].filter(Boolean);

// ── Interface ─────────────────────────────────────────────
function optionHtml(value,label,selected){
  return html`<option value="${value}" ${selected&&'selected'}>${label}</option>`;
}
// Options d'une liste déroulante ; « placeholder » : première option, de valeur vide
function optionsHtml(list,current,placeholder){
  const options=list.map(o=>optionHtml(o.value,o.label,o.value===current));
  if(placeholder)options.unshift(optionHtml(``,placeholder,false));
  return html`${options}`;
}
// Colonnes exportées d'une table (toutes si aucune sélection)
const selectedCols=t=>ST.cols[t]?colsOf(t).filter(c=>ST.cols[t].includes(c.id)):colsOf(t);
// Sélecteur de colonnes d'une table (repliable)
function colPicker(t){
  const all=colsOf(t),sel=selectedCols(t),open=openCols.has(t);
  return html`<div class="cpick" data-table="${t}">
    <button class="clink" data-click="toggleColList" data-args="${args(t)}">${open?'▾':'▸'} Colonnes : <span class="ccount">${sel.length}/${all.length}</span></button>
    ${open&&html`<span class="cact"><button class="clink" data-click="setAllCols" data-args="${args(t,true)}">toutes</button> · <button class="clink" data-click="setAllCols" data-args="${args(t,false)}">aucune</button></span>
    <div class="clist">${all.map(c=>html`<label class="citem"><input type="checkbox" ${sel.includes(c)&&'checked'} data-change="toggleCol" data-args="${args(t,c.id)}" data-arg="checked">${c.label}${c.label!==c.id&&html` <span class="muted">(${c.id})</span>`}</label>`)}</div>`}
  </div>`;
}
// Pickers de colonnes de la page, par table
const pickersOf=t=>[...document.querySelectorAll(`.cpick`)].filter(p=>p.dataset.table===t);
function render(){
  // Position de défilement de chaque liste de colonnes, rétablie après reconstruction
  const scrolls=new Map([...document.querySelectorAll(`.cpick`)].map(p=>[p.dataset.table,p.querySelector(`.clist`)?.scrollTop||0]));
  renderLists();
  for(const [t,top] of scrolls)for(const p of pickersOf(t)){const l=p.querySelector(`.clist`);if(l)l.scrollTop=top;}
}
function renderLists(){
  renderModels();
  setHtml($(`base`),optionsHtml(META.tables.map(t=>({value:t,label:t})),ST.base,`— choisir une table —`));
  if(ST.base)setHtml($(`base-cols`),colPicker(ST.base));else $(`base-cols`).replaceChildren();
  const box=$(`joins`);
  box.replaceChildren();
  ST.joins.forEach((j,k)=>{
    const earlier=chosenTables().slice(0,k+1);
    const leftOpts=earlier.flatMap(t=>[{value:`${t}.id`,label:`${t} · id`},...colsOf(t).map(c=>({value:`${t}.${c.id}`,label:`${t} · ${c.label}`}))]);
    const rightOpts=j.table?[{value:`id`,label:`id`},...colsOf(j.table).map(c=>({value:c.id,label:c.label}))]:[];
    const div=document.createElement(`div`);
    div.className=`join`;
    setHtml(div,html`
      <div class="jrow">
        <span class="jnum">${k+2}</span>
        <select aria-label="Table à joindre n°${k+2}" data-change="setJoin" data-args="${args(k,'table')}" data-arg="value">${optionsHtml(META.tables.filter(t=>t!==ST.base).map(t=>({value:t,label:t})),j.table,'— table à joindre —')}</select>
        <button class="del" title="Retirer cette table" data-click="removeJoin" data-args="${args(k)}">✕</button>
      </div>
      ${j.table&&html`<div class="jrow on">
        <span class="jlab">où</span>
        <select aria-label="Colonne de jointure côté tables précédentes" data-change="setJoin" data-args="${args(k,'left')}" data-arg="value">${optionsHtml(leftOpts,j.left,'— colonne —')}</select>
        <span class="jeq">=</span>
        <select aria-label="Colonne de jointure dans ${j.table||'la table jointe'}" data-change="setJoin" data-args="${args(k,'right')}" data-arg="value">${optionsHtml(rightOpts,j.right,'— colonne —')}</select>
      </div>
      <div class="jrow on">${colPicker(j.table)}</div>`}`);
    box.appendChild(div);
  });
  $(`add-join`).disabled=!ST.base;
  $(`jtype`).value=ST.joinType;
  $(`fmt`).value=ST.format;
  $(`safe`).checked=ST.safe;
  $(`join-opts`).style.display=ST.joins.length?``:`none`;
  schedulePreview();
}
function setBase(v){
  ST.base=v;
  ST.joins=ST.joins.filter(j=>j.table!==v);
  // Rattachements devenus impossibles (table qui n'est plus choisie avant) : proposés à nouveau
  ST.joins.forEach((j,k)=>{const earlier=chosenTables().slice(0,k+1);if(!earlier.includes(j.left.split(`.`)[0]))Object.assign(j,suggestJoin(j.table,earlier));});
  render();
}
function addJoin(){ST.joins.push({table:``,left:``,right:``});render();}
function removeJoin(k){ST.joins.splice(k,1);render();}
function setJoin(k,field,v){
  const j=ST.joins[k];if(!j)return;
  j[field]=v;
  if(field===`table`)Object.assign(j,v?suggestJoin(v,chosenTables().slice(0,k+1)):{left:``,right:``});
  render();
}
function setOpt(field,v){ST[field]=v;schedulePreview();}
function toggleColList(t){
  if(openCols.has(t)){openCols.delete(t);}else{openCols.add(t);}
  render();
}
function toggleCol(t,id,on){
  const cur=new Set(selectedCols(t).map(c=>c.id));
  if(on)cur.add(id);else cur.delete(id);
  ST.cols[t]=cur.size===colsOf(t).length?null:colsOf(t).map(c=>c.id).filter(c=>cur.has(c));
  if(!ST.cols[t])delete ST.cols[t];
  // La case est déjà cochée par le clic : pas de reconstruction (la liste resterait sinon en haut),
  // seuls le compteur et l'aperçu sont mis à jour
  const pickers=pickersOf(t);
  if(pickers.length>1){render();return;}   // même table jointe deux fois : les deux listes à resynchroniser
  for(const p of pickers)p.querySelector(`.ccount`).textContent=`${selectedCols(t).length}/${colsOf(t).length}`;
  schedulePreview();
}
function setAllCols(t,on){
  if(on){delete ST.cols[t];}else{ST.cols[t]=[];}   // pas d'entrée = toutes les colonnes
  render();
}

// Problème bloquant de la configuration, ou null
function configError(){
  if(!ST.base)return `Choisissez la table à exporter.`;
  const seen=new Set([ST.base]);
  for(const [k,j] of ST.joins.entries()){
    if(!j.table)return `Table n° ${k+2} : choisissez la table à joindre, ou retirez-la (✕).`;
    if(seen.has(j.table))return `La table ${j.table} est choisie plusieurs fois.`;
    seen.add(j.table);
    if(!j.left||!j.right)return `Table ${j.table} : choisissez les deux colonnes de jointure.`;
  }
  if(!chosenTables().some(t=>selectedCols(t).length))return `Sélectionnez au moins une colonne à exporter.`;
  return null;
}

// ── Modèles d'export ──────────────────────────────────────
// Format texte de la table des modèles, lisible et modifiable dans Grist (identifiants Grist des tables et colonnes) :
//   tables    : Etablissements, Departements, Contacts                 (la première est la table principale)
//   jointures : Departements: Etablissements.dept = id; Contacts: Etablissements.id = etab
//   colonnes  : Etablissements: nom, capacite; Departements: *         (* ou table absente = toutes les colonnes)
//   options   : jointure=gauche; format=excel; neutraliser=oui
const splitList=(s,sep)=>String(s??``).split(sep).map(x=>x.trim()).filter(Boolean);
// Découpe au premier séparateur : [avant, après] sans blancs autour, ou null s'il est absent.
// Linéaire, contrairement à une regex du type /^([^:]+?)\s*:\s*(.*)$/ (retour arrière quadratique).
function splitAt(s,sep){const i=s.indexOf(sep);return i<0?null:[s.slice(0,i).trim(),s.slice(i+sep.length).trim()];}
function serializeModel(){
  const tables=chosenTables();
  return{
    tables:tables.join(`, `),
    jointures:ST.joins.map(j=>`${j.table}: ${j.left} = ${j.right}`).join(`; `),
    colonnes:tables.map(t=>`${t}: ${ST.cols[t]?ST.cols[t].join(', '):'*'}`).join(`; `),
    options:`jointure=${ST.joinType==='inner'?'interne':'gauche'}; format=${ST.format}; neutraliser=${ST.safe?'oui':'non'}`,
  };
}
// Lit un modèle ; renvoie la configuration et la liste de ce qui a été ignoré (table ou colonne disparue…)
function parseModel(m){
  const ignored=[];
  const tables=keepValid(splitList(m.tables,`,`),t=>META.tables.includes(t),t=>`table ${t}`,ignored);
  const joinOf=parseJoinSpecs(m.jointures,ignored);
  const joins=tables.slice(1).map((t,k)=>resolveJoin(t,tables.slice(0,k+1),joinOf[t],ignored));
  const cols=parseColSpecs(m.colonnes,tables,ignored);
  return{cfg:{base:tables[0]||``,joins,cols,...parseOptionSpecs(m.options)},ignored};
}
// Garde les éléments valides ; les autres sont notés dans « ignored »
function keepValid(list,isValid,describe,ignored){
  return list.filter(x=>{
    if(isValid(x))return true;
    ignored.push(describe(x));
    return false;
  });
}
// « B: A.col = col; C: … » → {B:{left:'A.col',right:'col'}, …}
function parseJoinSpecs(text,ignored){
  const joinOf={};
  for(const part of splitList(text,`;`)){
    const [table,cond]=splitAt(part,`:`)||[];
    const [left,right]=(cond&&splitAt(cond,`=`))||[];
    if(table&&left&&right)joinOf[table]={left,right};else ignored.push(`jointure « ${part} »`);
  }
  return joinOf;
}
// Jointure enregistrée si ses tables et colonnes existent encore, sinon jointure proposée par défaut
function resolveJoin(t,earlier,j,ignored){
  if(j&&joinStillValid(t,earlier,j))return{table:t,left:j.left,right:j.right};
  ignored.push(`jointure de ${t} (proposée à nouveau)`);
  return{table:t,...suggestJoin(t,earlier)};
}
function joinStillValid(t,earlier,j){
  const dot=j.left.indexOf(`.`),lt=j.left.slice(0,dot),lc=j.left.slice(dot+1);
  return earlier.includes(lt)&&(lc===`id`||!!colInfo(lt,lc))&&(j.right===`id`||!!colInfo(t,j.right));
}
// « A: c1, c2; B: * » → {A:['c1','c2']} (« * » : toutes les colonnes, pas d'entrée)
function parseColSpecs(text,tables,ignored){
  const cols={};
  for(const part of splitList(text,`;`)){
    const [t,rest]=splitAt(part,`:`)||[];
    const list=splitList(rest,`,`);
    if(!tables.includes(t)||list.includes(`*`))continue;
    cols[t]=keepValid(list,c=>colInfo(t,c),c=>`colonne ${t}.${c}`,ignored);
  }
  return cols;
}
// « jointure=gauche; format=excel; neutraliser=oui »
function parseOptionSpecs(text){
  const o={joinType:`left`,format:`excel`,safe:true};
  for(const part of splitList(text,`;`)){
    const [k,v]=part.split(`=`).map(x=>x.trim().toLowerCase());
    if(k===`jointure`)o.joinType=v===`interne`?`inner`:`left`;
    else if(k===`format`&&(v===`excel`||v===`standard`))o.format=v;
    else if(k===`neutraliser`)o.safe=v!==`non`;
  }
  return o;
}
async function loadModels(){
  MODELS=[];modelCols=[];
  if(!META.hasModelTable)return;
  const t=await grist.docApi.fetchTable(MODEL_TABLE);
  modelCols=Object.keys(t);
  // Nom sans espaces autour (saisie manuelle dans la table) : affichage, tri et comparaison sur le même texte
  MODELS=(t.id||[]).map((id,i)=>({id,...Object.fromEntries([...MODEL_COLS,EMAIL_COL].map(c=>[c,t[c]?.[i]??``]))}))
    .map(m=>({...m,nom:String(m.nom).trim()}))
    .filter(m=>m.nom)
    .sort((a,b)=>a.nom.localeCompare(b.nom,`fr`));
  if(currentModelId!==null&&!MODELS.some(m=>m.id===currentModelId))currentModelId=null;
}
// Modèle commun : ligne sans e-mail, saisie à la main dans la table pour être proposée à tous.
// Il se gère dans la table : le widget le charge mais ne le modifie ni ne le supprime.
const isCommon=m=>!String(m?.email??``).trim();
function renderModels(){
  setHtml($(`model`),modelOptionsHtml());
  const cur=MODELS.find(m=>m.id===currentModelId);
  const del=$(`model-del`);
  del.disabled=!cur||isCommon(cur);
  del.title=cur&&isCommon(cur)?`Modèle commun : il se gère dans la table ${MODEL_TABLE}`:``;
  resetDelete();
  const warn=emailWarning(),w=$(`model-warn`);
  w.textContent=warn;w.style.display=warn?`block`:`none`;
}
// Liste déroulante : modèles personnels puis modèles communs
function modelOptionsHtml(){
  const cur=currentModelId===null?``:String(currentModelId);
  const option=m=>optionHtml(String(m.id),String(m.nom),String(m.id)===cur);
  const group=(label,list)=>list.length?html`<optgroup label="${label}">${list.map(option)}</optgroup>`:``;
  const first=optionHtml(``,MODELS.length?`— aucun (configuration libre) —`:`— aucun modèle enregistré —`,cur===``);
  return html`${first}${group(`Modèles personnels`,MODELS.filter(m=>!isCommon(m)))}${group(`Modèles communs`,MODELS.filter(isCommon))}`;
}
// Avertissement sur l'attribution des modèles (vide si tout est en ordre)
function emailWarning(){
  if(!META.hasModelTable)return ``;
  if(!META.emailCol)return MODELS.length?`La colonne ${EMAIL_COL} sera ajoutée à la table ${MODEL_TABLE} au prochain enregistrement : les modèles existants, sans e-mail, deviendront des modèles communs, proposés à tous.`:``;
  if(!META.emailCol.trigger)return `La colonne ${EMAIL_COL} de ${MODEL_TABLE} n'est pas remplie automatiquement : dans Grist, lui donner la formule d'initialisation user.Email, appliquée aux nouvelles lignes uniquement. Sinon, les modèles enregistrés deviennent des modèles communs.`;
  return ``;
}
function applyModel(v){
  catMsg(``);
  if(!v){currentModelId=null;$(`model-name`).value=``;render();openSections(true,true);return;}
  const m=MODELS.find(x=>String(x.id)===v);if(!m)return;
  const{cfg,ignored}=parseModel(m);
  Object.assign(ST,cfg);
  currentModelId=m.id;
  $(`model-name`).value=String(m.nom);
  openCols.clear();
  render();
  // Modèle chargé : blocs repliés, l'aperçu et le téléchargement sont directement accessibles.
  // Modèle incomplet (table introuvable, éléments ignorés) : le bloc des tables reste ouvert pour corriger.
  openSections(!cfg.base||ignored.length>0,false);
  if(!cfg.base)catMsg(`Le modèle « ${m.nom} » ne désigne aucune table existante.`,`err`);
  else if(ignored.length)catMsg(`Modèle chargé ; éléments introuvables ignorés : ${ignored.join(', ')}.`,`err`);
}
// Enregistre la configuration sous le nom saisi : met à jour le modèle de même nom, sinon en crée un
async function saveModel(){
  const nom=$(`model-name`).value.trim();
  const same=MODELS.find(m=>m.nom.toLowerCase()===nom.toLowerCase());
  const err=modelSaveError(nom,same);
  if(err){catMsg(err,`err`);return;}
  const fields={nom,...serializeModel()};
  const actions=modelTableActions();
  if(same)actions.push([`UpdateRecord`,MODEL_TABLE,same.id,fields]);
  else actions.push([`AddRecord`,MODEL_TABLE,null,fields]);
  let res;
  try{res=await grist.docApi.applyUserActions(actions);}
  catch(e){catMsg(`Enregistrement impossible : ${e.message}`,`err`);return;}
  META.hasModelTable=true;
  META.emailCol??={trigger:true};
  currentModelId=same?same.id:res?.retValues?.[actions.length-1]??null;
  await loadModels();
  renderModels();
  catMsg(same?`Modèle « ${nom} » mis à jour.`:`Modèle « ${nom} » créé dans la table ${MODEL_TABLE}.`,`ok`);
}
// Raison de refuser l'enregistrement ('' = enregistrable) : nom manquant, configuration incomplète, modèle commun
function modelSaveError(nom,same){
  if(!nom)return `Saisissez un nom de modèle.`;
  const err=configError();
  if(err)return err;
  if(same&&isCommon(same))return `« ${same.nom} » est un modèle commun : il se modifie dans la table ${MODEL_TABLE}. Choisissez un autre nom pour enregistrer un modèle personnel.`;
  return ``;
}
// Création de la table des modèles, ou des colonnes qui lui manquent
function modelTableActions(){
  const actions=META.hasModelTable
    ?MODEL_COLS.filter(c=>!modelCols.includes(c)).map(c=>[`AddColumn`,MODEL_TABLE,c,{type:`Text`}])
    :[[`AddTable`,MODEL_TABLE,MODEL_COLS.map(id=>({id,type:`Text`}))]];
  // e-mail du propriétaire : jamais écrit par le widget, Grist le renseigne à la création de la ligne
  if(!META.emailCol)actions.push([`AddColumn`,MODEL_TABLE,EMAIL_COL,EMAIL_COL_INFO]);
  return actions;
}
// Suppression en deux clics (les fenêtres de confirmation peuvent être bloquées dans Grist)
let deleteArmed=null;
function resetDelete(){clearTimeout(deleteArmed);deleteArmed=null;$(`model-del`).textContent=`🗑 Supprimer`;}
async function deleteModel(){
  const m=MODELS.find(x=>x.id===currentModelId);if(!m||isCommon(m))return;
  if(!deleteArmed){
    $(`model-del`).textContent=`Confirmer la suppression ?`;
    deleteArmed=setTimeout(resetDelete,4000);
    return;
  }
  resetDelete();
  try{await grist.docApi.applyUserActions([[`RemoveRecord`,MODEL_TABLE,m.id]]);}
  catch(e){catMsg(`Suppression impossible : ${e.message}`,`err`);return;}
  currentModelId=null;$(`model-name`).value=``;
  await loadModels();
  renderModels();
  catMsg(`Modèle « ${m.nom} » supprimé.`,`ok`);
}
function catMsg(text,kind){const m=$(`model-msg`);m.textContent=text;m.className=`msg ${kind||''}`;m.style.display=text?`block`:`none`;}

// ── Valeurs ───────────────────────────────────────────────
// Date Grist : secondes depuis le 01/01/1970 (minuit UTC pour une date seule)
// (Number.isNaN(d) serait toujours faux pour un objet Date : tester d.getTime())
function fmtDate(sec){const d=new Date(sec*1000);return Number.isNaN(d.getTime())?``:d.toISOString().slice(0,10);}
function fmtDateTime(sec,tz){
  const d=new Date(sec*1000);if(Number.isNaN(d.getTime()))return ``;
  try{return d.toLocaleString(`sv-SE`,{timeZone:tz||`UTC`});}
  catch(_){return d.toISOString().replace(`T`,` `).slice(0,19);}   // fuseau de la colonne inconnu du navigateur : heure UTC
}
// Texte d'une cellule. Les valeurs encodées par Grist sont des tableaux : ['L', …] liste, ['E', …] erreur…
function cellText(v,type,excel){
  if(v===null||v===undefined)return ``;
  if(Array.isArray(v))return encodedText(v,excel);
  if(typeof v===`boolean`)return boolText(v,excel);
  if(typeof v===`number`)return numberText(v,type,excel);
  return String(v);
}
// Valeur encodée : [code, …]
function encodedText(v,excel){
  switch(v[0]){
    case `L`:return v.slice(1).map(x=>cellText(x,`Any`,excel)).join(`, `);   // liste
    case `E`:return `#ERREUR`;                                               // erreur de formule
    case `D`:return fmtDateTime(v[1],v[2]);                                  // date et heure, fuseau
    case `d`:return fmtDate(v[1]);                                           // date
    case `R`:return String(v[2]??``);                                        // référence
    case `P`:case `U`:return ``;                                             // en attente, non chargée
    default:return JSON.stringify(v);
  }
}
const BOOL_TEXT={excel:[`FAUX`,`VRAI`],standard:[`false`,`true`]};
function boolText(v,excel){return BOOL_TEXT[excel?`excel`:`standard`][Number(v)];}
// Nombre : date (secondes) selon le type de colonne, référence vide (0), sinon virgule décimale pour Excel
function numberText(v,type,excel){
  if(type===`Date`)return fmtDate(v);
  if(type.startsWith(`DateTime`))return fmtDateTime(v,type.split(`:`)[1]);
  if(/^Ref(List)?:/.test(type)&&v===0)return ``;
  const s=String(v);
  return excel?s.replace(`.`,`,`):s;
}
// Clé de jointure : valeur brute (identifiant pour une référence), texte sans espaces autour
function joinKey(data,colId,i,type){
  const v=colId===`id`?data.id[i]:data[colId]?.[i];
  if(v===null||v===undefined||v===``)return null;
  if(isRef(type)&&v===0)return null;
  if(Array.isArray(v))return JSON.stringify(v);
  return String(v).trim()||null;
}

// ── Calcul de l'export ────────────────────────────────────
// Lignes = combinaisons d'indices de lignes, une position par table choisie (null = pas de correspondance).
// Jointure gauche : toutes les lignes sont gardées ; interne : seulement celles qui ont une correspondance.
// Plusieurs correspondances : une ligne par correspondance (comme en SQL).
async function buildExport(){
  const tables=chosenTables();
  // Tables lues en parallèle (lectures indépendantes)
  const fetched=await Promise.all(tables.map(t=>grist.docApi.fetchTable(t)));
  const data=Object.fromEntries(tables.map((t,i)=>[t,fetched[i]]));
  let rows=(data[ST.base].id||[]).map((_,i)=>[i]);
  ST.joins.forEach((j,k)=>{
    const [lt,lc]=[j.left.slice(0,j.left.indexOf(`.`)),j.left.slice(j.left.indexOf(`.`)+1)];
    const lpos=tables.indexOf(lt),rt=j.table;
    const index=new Map();
    (data[rt].id||[]).forEach((_,i)=>{
      const key=joinKey(data[rt],j.right,i,colInfo(rt,j.right)?.type);
      if(key!==null)(index.get(key)||index.set(key,[]).get(key)).push(i);
    });
    const ltype=colInfo(lt,lc)?.type;
    const next=[];
    for(const r of rows){
      const li=r[lpos];
      const matches=li===null?[]:index.get(joinKey(data[lt],lc,li,ltype))||[];
      if(matches.length)for(const m of matches)next.push([...r,m]);
      else if(ST.joinType===`left`)next.push([...r,null]);
    }
    rows=next;
  });
  const multi=tables.length>1,excel=ST.format===`excel`;
  const columns=tables.flatMap((t,pos)=>selectedCols(t).map(c=>({t,pos,c})));
  const headers=columns.map(({t,c})=>multi?`${t}.${c.label}`:c.label);
  const cells=rows.map(r=>columns.map(({t,pos,c})=>{
    const i=r[pos];if(i===null)return{text:``,isText:false};
    const raw=data[t][c.display&&data[t][c.display]?c.display:c.id]?.[i];
    return{text:cellText(raw,c.display?`Any`:c.type,excel),isText:typeof raw===`string`};
  }));
  return{tables,headers,cells};
}

// ── CSV ───────────────────────────────────────────────────
// Neutralisation des formules : un texte qui commence par = + - @ serait exécuté par le tableur à l'ouverture
function csvCell(text,isText,sep){
  let s=text;
  if(ST.safe&&isText&&/^[=+\-@\t\r]/.test(s))s=`'`+s;
  if(!/["\r\n]/.test(s)&&!s.includes(sep))return s;
  return '"'+s.replaceAll('"','""')+'"';   // entre guillemets, guillemets doublés
}
function toCsv(exp){
  const sep=ST.format===`excel`?`;`:`,`;
  const lines=[exp.headers.map(h=>csvCell(h,true,sep)).join(sep),...exp.cells.map(r=>r.map(c=>csvCell(c.text,c.isText,sep)).join(sep))];
  return `﻿`+lines.join(`\r\n`)+`\r\n`;   // BOM : accents reconnus par Excel
}
function fileName(tables){
  const d=new Date(),p=n=>String(n).padStart(2,`0`);
  const base=tables.join(`+`).replace(/[^\w+-]+/g,`_`).slice(0,80)||`export`;
  return `${base}_${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}.csv`;
}

// ── Aperçu ────────────────────────────────────────────────
function schedulePreview(){updateSectionInfo();clearTimeout(previewTimer);previewTimer=setTimeout(()=>runAsync(updatePreview()),250);}

// ── Blocs repliables « 1. Tables » et « 2. Options » ─────
function openSections(tables,opts){$(`sec-tables`).open=tables;$(`sec-opts`).open=opts;}
// Résumé affiché dans le titre d'un bloc replié
function updateSectionInfo(){
  const tables=chosenTables();
  const nCols=tables.reduce((n,t)=>n+selectedCols(t).length,0);
  $(`sec-tables-info`).textContent=tables.length?`${tables.join(` + `)} · ${nCols} colonne(s)`:`aucune table choisie`;
  const opts=[ST.format===`excel`?`Excel (France)`:`Standard`];
  if(ST.joins.length)opts.push(ST.joinType===`inner`?`jointure interne`:`jointure gauche`);
  if(ST.safe)opts.push(`formules neutralisées`);
  $(`sec-opts-info`).textContent=opts.join(` · `);
}
async function updatePreview(){
  const seq=++previewSeq;
  const err=configError();
  lastExport=null;
  $(`dl`).disabled=true;
  if(err){setHtml($(`summary`),html`<span class="warn">${err}</span>`);$(`preview`).replaceChildren();return;}
  setHtml($(`summary`),html`<span class="muted">Calcul de l'aperçu…</span>`);
  let exp;
  try{exp=await buildExport();}
  catch(e){
    if(seq===previewSeq)setHtml($(`summary`),html`<span class="warn">Lecture impossible : ${e.message}</span>`);
    return;
  }
  if(seq!==previewSeq)return;   // configuration modifiée entre-temps
  lastExport=exp;
  $(`dl`).disabled=false;
  setHtml($(`summary`),html`<b>${exp.cells.length}</b> ligne(s) × <b>${exp.headers.length}</b> colonne(s)${exp.cells.length>PREVIEW_ROWS&&html` — aperçu des ${PREVIEW_ROWS} premières`}`);
  setHtml($(`preview`),html`<table><thead><tr>${exp.headers.map(h=>html`<th>${h}</th>`)}</tr></thead><tbody>${exp.cells.slice(0,PREVIEW_ROWS).map(r=>html`<tr>${r.map(c=>html`<td>${c.text}</td>`)}</tr>`)}</tbody></table>`);
}

// ── Téléchargement ────────────────────────────────────────
async function download(){
  const err=configError();if(err){showMsg(err,`err`);return;}
  const btn=$(`dl`);btn.disabled=true;
  try{
    const exp=await buildExport();   // données relues au moment du clic
    const url=URL.createObjectURL(new Blob([toCsv(exp)],{type:`text/csv;charset=utf-8`}));
    const a=document.createElement(`a`);
    a.href=url;a.download=fileName(exp.tables);
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
    showMsg(`Fichier ${a.download} téléchargé (${exp.cells.length} ligne(s)).`,`ok`);
    await saveOptions();   // ne lève pas : un échec (lecture seule) est ignoré dans saveOptions
  }catch(e){showMsg(`Export impossible : ${e.message}`,`err`);}
  finally{btn.disabled=false;}
}
function showMsg(text,kind){const m=$(`msg`);m.textContent=text;m.className=`msg ${kind}`;m.style.display=`block`;}

// ── Options mémorisées dans le widget (choix des tables, jointures, format) ──
async function saveOptions(){
  try{await grist.setOptions({base:ST.base,joins:ST.joins,cols:ST.cols,joinType:ST.joinType,format:ST.format,safe:ST.safe,model:currentModelId});}
  catch(_){/* lecture seule pour cet utilisateur : les choix ne sont pas mémorisés */}
}
// Options relues telles quelles depuis Grist : chaque valeur est vérifiée avant d'être reprise
function loadOptions(o){
  if(!o)return;
  if(typeof o.base===`string`&&META.tables.includes(o.base))ST.base=o.base;
  if(Array.isArray(o.joins))ST.joins=savedJoins(o.joins);   // après ST.base : la table principale est exclue
  if(o.cols&&typeof o.cols===`object`)restoreCols(o.cols);
  restoreModel(o.model);
  ST.joinType=oneOf(o.joinType,[`left`,`inner`],ST.joinType);
  ST.format=oneOf(o.format,[`excel`,`standard`],ST.format);
  if(typeof o.safe===`boolean`)ST.safe=o.safe;
}
const oneOf=(v,allowed,fallback)=>allowed.includes(v)?v:fallback;
function savedJoins(list){
  return list
    .filter(j=>j&&META.tables.includes(j.table)&&j.table!==ST.base)
    .map(j=>({table:String(j.table),left:String(j.left||``),right:String(j.right||``)}));
}
function restoreCols(cols){
  for(const [t,list] of Object.entries(cols)){
    if(META.tables.includes(t)&&Array.isArray(list))ST.cols[t]=list.map(String).filter(c=>colInfo(t,c));
  }
}
function restoreModel(id){
  const m=Number.isInteger(id)&&MODELS.find(x=>x.id===id);
  if(!m)return;
  currentModelId=id;
  $(`model-name`).value=String(m.nom);
}
function toggleGuide(){$(`guide`).classList.toggle(`gone`);}

// ── Démarrage ─────────────────────────────────────────────
async function boot(){
  grist.ready({requiredAccess:`full`,allowSelectBy:false});
  let opts=null,metaReady=false;
  grist.onOptions(o=>{opts=o;if(metaReady){loadOptions(o);render();}});
  try{await loadMeta();await loadModels();}
  catch(e){showMsg(`Impossible de lire le document : ${e.message}. Paramètres du widget → Accès complet au document.`,`err`);return;}
  metaReady=true;
  loadOptions(opts);
  render();
  // Widget rouvert sur un modèle : même présentation que lors de son choix dans la liste
  if(currentModelId!==null)openSections(false,false);
}
// Liste blanche des actions déclenchables depuis la page (data-click, data-change…)
const ACTIONS={
  addJoin,applyModel,deleteModel,download,removeJoin,saveModel,setAllCols,setBase,setJoin,setOpt,
  toggleCol,toggleColList,toggleGuide,
};
bindActions(ACTIONS);
window.addEventListener(`DOMContentLoaded`,()=>runAsync(boot()));
