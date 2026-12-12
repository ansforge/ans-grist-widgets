'use strict';
// Widget Grist « Export CSV » : export d'une table, ou de plusieurs tables jointes, en fichier CSV téléchargé.
// Le widget ne modifie pas les données exportées : il n'écrit que dans la table des modèles d'export (Modeles_export),
// et mémorise ses derniers choix dans ses options.

// ── Sécurité : construction du HTML ───────────────────────
// Tout HTML est construit avec le gabarit html`…` : chaque ${valeur} y est échappée
// automatiquement, sauf ce qui a déjà été produit par html`…` ou js().
//   - tableau de html`…`  → concaténé (ne pas faire .join(), qui produirait du texte échappé)
//   - null / undefined / false → rien
//   - argument de gestionnaire inline (onclick="f(${…})") → toujours js(valeur)
//   - insertion dans la page → setHtml(element, html`…`) ; jamais .innerHTML directement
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
function js(v){return new SafeHtml(escHtml(JSON.stringify(v??null)));}
function setHtml(el,h){
  if(!(h instanceof SafeHtml))throw new TypeError(`setHtml attend un gabarit html\`…\``);
  el.innerHTML=h.s;
}
const $=id=>document.getElementById(id);

// ── État ──────────────────────────────────────────────────
// META.cols[table] = [{id, label, type, display}] dans l'ordre des colonnes de Grist
//   display : colonne d'aide de Grist qui contient la valeur affichée d'une référence (gristHelper_Display…)
const META={tables:[],cols:{},hasModelTable:false};
// joins : [{table, left:'Table.colonne', right:'colonne'}] ; chaque table jointe se rattache à une table déjà choisie
// cols  : {table: [colonnes]} colonnes exportées ; table absente = toutes les colonnes
const ST={base:``,joins:[],cols:{},joinType:`left`,format:`excel`,safe:true};
// Modèles d'export : une ligne par modèle dans la table MODEL_TABLE (créée au premier enregistrement)
const MODEL_TABLE=`Modeles_export`;
const MODEL_COLS=[`nom`,`tables`,`jointures`,`colonnes`,`options`];
let MODELS=[];             // [{id, nom, tables, jointures, colonnes, options}] (textes bruts de la table)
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
  const tableOf={};
  (t.id||[]).forEach((id,i)=>{tableOf[id]=String(t.tableId[i]);});
  const colIdOf={};
  (c.id||[]).forEach((id,i)=>{colIdOf[id]=String(c.colId[i]);});
  const cols={};
  (c.id||[]).forEach((_,i)=>{
    const table=tableOf[c.parentId[i]];if(!table)return;
    const id=String(c.colId[i]);
    if(id===`manualSort`||id.startsWith(`gristHelper_`))return;
    (cols[table]||(cols[table]=[])).push({
      id,label:String(c.label?.[i]||id),type:String(c.type?.[i]||`Any`),
      display:c.displayCol?.[i]?colIdOf[c.displayCol[i]]||null:null,
      pos:Number(c.parentPos?.[i]??i),
    });
  });
  for(const list of Object.values(cols))list.sort((a,b)=>a.pos-b.pos);
  META.cols=cols;
  META.hasModelTable=Object.values(tableOf).includes(MODEL_TABLE);
  META.tables=Object.values(tableOf)
    .filter(id=>!id.startsWith(`_grist`)&&!id.startsWith(`GristHidden`)&&id!==MODEL_TABLE)
    .sort((a,b)=>a.localeCompare(b,`fr`));
}
const colsOf=table=>META.cols[table]||[];
const colInfo=(table,id)=>colsOf(table).find(c=>c.id===id)||null;
const colLabel=(table,id)=>id===`id`?`id (identifiant de ligne)`:(colInfo(table,id)?.label||id);
const refTarget=type=>/^Ref:/.test(type)?type.slice(4):null;

// ── Jointures proposées par défaut ────────────────────────
// 1. la table jointe a une référence vers une table déjà choisie  → choisie.id = jointe.référence
// 2. une table déjà choisie a une référence vers la table jointe  → choisie.référence = jointe.id
// 3. colonne de même identifiant des deux côtés
function suggestJoin(table,earlier){
  for(const c of colsOf(table)){const t=refTarget(c.type);if(t&&earlier.includes(t))return{left:`${t}.id`,right:c.id};}
  for(const e of earlier)for(const c of colsOf(e))if(refTarget(c.type)===table)return{left:`${e}.${c.id}`,right:`id`};
  for(const e of earlier)for(const c of colsOf(table))if(colInfo(e,c.id))return{left:`${e}.${c.id}`,right:c.id};
  return{left:``,right:``};
}
const chosenTables=()=>[ST.base,...ST.joins.map(j=>j.table)].filter(Boolean);

// ── Interface ─────────────────────────────────────────────
function optionsHtml(list,current,placeholder){
  return html`${placeholder&&html`<option value="">${placeholder}</option>`}${list.map(o=>html`<option value="${o.value}" ${o.value===current&&'selected'}>${o.label}</option>`)}`;
}
// Colonnes exportées d'une table (toutes si aucune sélection)
const selectedCols=t=>ST.cols[t]?colsOf(t).filter(c=>ST.cols[t].includes(c.id)):colsOf(t);
// Sélecteur de colonnes d'une table (repliable)
function colPicker(t){
  const all=colsOf(t),sel=selectedCols(t),open=openCols.has(t);
  return html`<div class="cpick">
    <button class="clink" onclick="toggleColList(${js(t)})">${open?'▾':'▸'} Colonnes : ${sel.length}/${all.length}</button>
    ${open&&html`<span class="cact"><button class="clink" onclick="setAllCols(${js(t)},true)">toutes</button> · <button class="clink" onclick="setAllCols(${js(t)},false)">aucune</button></span>
    <div class="clist">${all.map(c=>html`<label class="citem"><input type="checkbox" ${sel.includes(c)&&'checked'} onchange="toggleCol(${js(t)},${js(c.id)},this.checked)">${c.label}${c.label!==c.id&&html` <span class="muted">(${c.id})</span>`}</label>`)}</div>`}
  </div>`;
}
function render(){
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
        <select onchange="setJoin(${js(k)},'table',this.value)">${optionsHtml(META.tables.filter(t=>t!==ST.base).map(t=>({value:t,label:t})),j.table,`— table à joindre —`)}</select>
        <button class="del" title="Retirer cette table" onclick="removeJoin(${js(k)})">✕</button>
      </div>
      ${j.table&&html`<div class="jrow on">
        <span class="jlab">où</span>
        <select onchange="setJoin(${js(k)},'left',this.value)">${optionsHtml(leftOpts,j.left,`— colonne —`)}</select>
        <span class="jeq">=</span>
        <select onchange="setJoin(${js(k)},'right',this.value)">${optionsHtml(rightOpts,j.right,`— colonne —`)}</select>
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
function toggleColList(t){if(openCols.has(t))openCols.delete(t);else openCols.add(t);render();}
function toggleCol(t,id,on){
  const cur=new Set(selectedCols(t).map(c=>c.id));
  if(on)cur.add(id);else cur.delete(id);
  ST.cols[t]=cur.size===colsOf(t).length?null:colsOf(t).map(c=>c.id).filter(c=>cur.has(c));
  if(!ST.cols[t])delete ST.cols[t];
  render();
}
function setAllCols(t,on){if(on)delete ST.cols[t];else ST.cols[t]=[];render();}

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
function serializeModel(){
  const tables=chosenTables();
  return{
    tables:tables.join(`, `),
    jointures:ST.joins.map(j=>`${j.table}: ${j.left} = ${j.right}`).join(`; `),
    colonnes:tables.map(t=>`${t}: ${ST.cols[t]?ST.cols[t].join(`, `):`*`}`).join(`; `),
    options:`jointure=${ST.joinType===`inner`?`interne`:`gauche`}; format=${ST.format}; neutraliser=${ST.safe?`oui`:`non`}`,
  };
}
// Lit un modèle ; renvoie la configuration et la liste de ce qui a été ignoré (table ou colonne disparue…)
function parseModel(m){
  const ignored=[];
  const tables=splitList(m.tables,`,`).filter(t=>{if(META.tables.includes(t))return true;ignored.push(`table ${t}`);return false;});
  const cfg={base:tables[0]||``,joins:[],cols:{},joinType:`left`,format:`excel`,safe:true};
  const joinOf={};
  for(const part of splitList(m.jointures,`;`)){
    const r=/^([^:]+?)\s*:\s*([^=]+?)\s*=\s*(.+)$/.exec(part);
    if(r)joinOf[r[1]]={left:r[2],right:r[3]};else ignored.push(`jointure « ${part} »`);
  }
  tables.slice(1).forEach((t,k)=>{
    const earlier=tables.slice(0,k+1),j=joinOf[t];
    const [lt,lc]=j?[j.left.slice(0,j.left.indexOf(`.`)),j.left.slice(j.left.indexOf(`.`)+1)]:[``,``];
    const ok=j&&earlier.includes(lt)&&(lc===`id`||colInfo(lt,lc))&&(j.right===`id`||colInfo(t,j.right));
    if(!ok)ignored.push(`jointure de ${t} (proposée à nouveau)`);
    cfg.joins.push({table:t,...(ok?{left:j.left,right:j.right}:suggestJoin(t,earlier))});
  });
  for(const part of splitList(m.colonnes,`;`)){
    const r=/^([^:]+?)\s*:\s*(.*)$/.exec(part);
    if(!r||!tables.includes(r[1]))continue;
    const list=splitList(r[2],`,`);
    if(list.includes(`*`))continue;
    cfg.cols[r[1]]=list.filter(c=>{if(colInfo(r[1],c))return true;ignored.push(`colonne ${r[1]}.${c}`);return false;});
  }
  for(const part of splitList(m.options,`;`)){
    const [k,v]=part.split(`=`).map(x=>x.trim().toLowerCase());
    if(k===`jointure`)cfg.joinType=v===`interne`?`inner`:`left`;
    if(k===`format`&&(v===`excel`||v===`standard`))cfg.format=v;
    if(k===`neutraliser`)cfg.safe=v!==`non`;
  }
  return{cfg,ignored};
}
async function loadModels(){
  MODELS=[];modelCols=[];
  if(!META.hasModelTable)return;
  const t=await grist.docApi.fetchTable(MODEL_TABLE);
  modelCols=Object.keys(t);
  MODELS=(t.id||[]).map((id,i)=>({id,...Object.fromEntries(MODEL_COLS.map(c=>[c,t[c]?.[i]??``]))}))
    .filter(m=>String(m.nom).trim())
    .sort((a,b)=>String(a.nom).localeCompare(String(b.nom),`fr`));
  if(currentModelId!==null&&!MODELS.some(m=>m.id===currentModelId))currentModelId=null;
}
function renderModels(){
  setHtml($(`model`),optionsHtml(MODELS.map(m=>({value:String(m.id),label:String(m.nom)})),currentModelId===null?``:String(currentModelId),MODELS.length?`— aucun (configuration libre) —`:`— aucun modèle enregistré —`));
  $(`model-del`).disabled=currentModelId===null;
  resetDelete();
}
function applyModel(v){
  catMsg(``);
  if(!v){currentModelId=null;$(`model-name`).value=``;render();return;}
  const m=MODELS.find(x=>String(x.id)===v);if(!m)return;
  const{cfg,ignored}=parseModel(m);
  Object.assign(ST,cfg);
  currentModelId=m.id;
  $(`model-name`).value=String(m.nom);
  openCols.clear();
  render();
  if(!cfg.base)catMsg(`Le modèle « ${m.nom} » ne désigne aucune table existante.`,`err`);
  else if(ignored.length)catMsg(`Modèle chargé ; éléments introuvables ignorés : ${ignored.join(`, `)}.`,`err`);
}
// Enregistre la configuration sous le nom saisi : met à jour le modèle de même nom, sinon en crée un
async function saveModel(){
  const nom=$(`model-name`).value.trim();
  if(!nom){catMsg(`Saisissez un nom de modèle.`,`err`);return;}
  const err=configError();if(err){catMsg(err,`err`);return;}
  const fields={nom,...serializeModel()};
  const actions=[];
  if(!META.hasModelTable)actions.push([`AddTable`,MODEL_TABLE,MODEL_COLS.map(id=>({id,type:`Text`}))]);
  else for(const c of MODEL_COLS)if(!modelCols.includes(c))actions.push([`AddColumn`,MODEL_TABLE,c,{type:`Text`}]);
  const same=MODELS.find(m=>String(m.nom).trim().toLowerCase()===nom.toLowerCase());
  if(same)actions.push([`UpdateRecord`,MODEL_TABLE,same.id,fields]);
  else actions.push([`AddRecord`,MODEL_TABLE,null,fields]);
  let res;
  try{res=await grist.docApi.applyUserActions(actions);}
  catch(e){catMsg(`Enregistrement impossible : ${e.message}`,`err`);return;}
  META.hasModelTable=true;
  currentModelId=same?same.id:res?.retValues?.[actions.length-1]??null;
  await loadModels();
  renderModels();
  catMsg(same?`Modèle « ${nom} » mis à jour.`:`Modèle « ${nom} » créé dans la table ${MODEL_TABLE}.`,`ok`);
}
// Suppression en deux clics (les fenêtres de confirmation peuvent être bloquées dans Grist)
let deleteArmed=null;
function resetDelete(){clearTimeout(deleteArmed);deleteArmed=null;$(`model-del`).textContent=`🗑 Supprimer`;}
async function deleteModel(){
  const m=MODELS.find(x=>x.id===currentModelId);if(!m)return;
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
function catMsg(text,kind){const m=$(`model-msg`);m.textContent=text;m.className=`msg ${kind||``}`;m.style.display=text?`block`:`none`;}

// ── Valeurs ───────────────────────────────────────────────
// Date Grist : secondes depuis le 01/01/1970 (minuit UTC pour une date seule)
function fmtDate(sec){const d=new Date(sec*1000);return isNaN(d)?``:d.toISOString().slice(0,10);}
function fmtDateTime(sec,tz){
  const d=new Date(sec*1000);if(isNaN(d))return ``;
  try{return d.toLocaleString(`sv-SE`,{timeZone:tz||`UTC`});}catch(_){return d.toISOString().replace(`T`,` `).slice(0,19);}
}
// Texte d'une cellule. Les valeurs encodées par Grist sont des tableaux : ['L', …] liste, ['E', …] erreur…
function cellText(v,type,excel){
  if(v===null||v===undefined)return ``;
  if(Array.isArray(v)){
    switch(v[0]){
      case `L`:return v.slice(1).map(x=>cellText(x,`Any`,excel)).join(`, `);
      case `E`:return `#ERREUR`;
      case `D`:return fmtDateTime(v[1],v[2]);
      case `d`:return fmtDate(v[1]);
      case `R`:return String(v[2]??``);
      case `P`:case `U`:return ``;
      default:return JSON.stringify(v);
    }
  }
  if(typeof v===`boolean`)return excel?(v?`VRAI`:`FAUX`):(v?`true`:`false`);
  if(typeof v===`number`){
    if(type===`Date`)return fmtDate(v);
    if(type.startsWith(`DateTime`))return fmtDateTime(v,type.split(`:`)[1]);
    if(/^Ref(List)?:/.test(type)&&v===0)return ``;
    const s=String(v);
    return excel?s.replace(`.`,`,`):s;
  }
  return String(v);
}
// Clé de jointure : valeur brute (identifiant pour une référence), texte sans espaces autour
function joinKey(data,colId,i,type){
  const v=colId===`id`?data.id[i]:data[colId]?.[i];
  if(v===null||v===undefined||v===``)return null;
  if(/^Ref:/.test(type||``)&&v===0)return null;
  if(Array.isArray(v))return JSON.stringify(v);
  return String(v).trim()||null;
}

// ── Calcul de l'export ────────────────────────────────────
// Lignes = combinaisons d'indices de lignes, une position par table choisie (null = pas de correspondance).
// Jointure gauche : toutes les lignes sont gardées ; interne : seulement celles qui ont une correspondance.
// Plusieurs correspondances : une ligne par correspondance (comme en SQL).
async function buildExport(){
  const tables=chosenTables();
  const data={};
  for(const t of tables)data[t]=await grist.docApi.fetchTable(t);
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
  return /["\r\n]/.test(s)||s.includes(sep)?`"${s.replace(/"/g,`""`)}"`:s;
}
function toCsv(exp){
  const sep=ST.format===`excel`?`;`:`,`;
  const lines=[exp.headers.map(h=>csvCell(h,true,sep)).join(sep),...exp.cells.map(r=>r.map(c=>csvCell(c.text,c.isText,sep)).join(sep))];
  return `﻿`+lines.join(`\r\n`)+`\r\n`;   // BOM : accents reconnus par Excel
}
function fileName(tables){
  const d=new Date(),p=n=>String(n).padStart(2,`0`);
  const base=tables.join(`+`).replace(/[^\w+\-]+/g,`_`).slice(0,80)||`export`;
  return `${base}_${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}.csv`;
}

// ── Aperçu ────────────────────────────────────────────────
function schedulePreview(){clearTimeout(previewTimer);previewTimer=setTimeout(updatePreview,250);}
async function updatePreview(){
  const seq=++previewSeq;
  const err=configError();
  lastExport=null;
  $(`dl`).disabled=true;
  if(err){setHtml($(`summary`),html`<span class="warn">${err}</span>`);$(`preview`).replaceChildren();return;}
  setHtml($(`summary`),html`<span class="muted">Calcul de l'aperçu…</span>`);
  let exp;
  try{exp=await buildExport();}
  catch(e){if(seq===previewSeq)setHtml($(`summary`),html`<span class="warn">Lecture impossible : ${e.message}</span>`);return;}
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
    saveOptions();
  }catch(e){showMsg(`Export impossible : ${e.message}`,`err`);}
  finally{btn.disabled=false;}
}
function showMsg(text,kind){const m=$(`msg`);m.textContent=text;m.className=`msg ${kind}`;m.style.display=`block`;}

// ── Options mémorisées dans le widget (choix des tables, jointures, format) ──
async function saveOptions(){
  try{await grist.setOptions({base:ST.base,joins:ST.joins,cols:ST.cols,joinType:ST.joinType,format:ST.format,safe:ST.safe,model:currentModelId});}
  catch(_){/* lecture seule pour cet utilisateur : les choix ne sont pas mémorisés */}
}
function loadOptions(o){
  if(!o)return;
  if(typeof o.base===`string`&&META.tables.includes(o.base))ST.base=o.base;
  if(Array.isArray(o.joins))ST.joins=o.joins
    .filter(j=>j&&META.tables.includes(j.table)&&j.table!==ST.base)
    .map(j=>({table:String(j.table),left:String(j.left||``),right:String(j.right||``)}));
  if(o.cols&&typeof o.cols===`object`)for(const[t,list]of Object.entries(o.cols))
    if(META.tables.includes(t)&&Array.isArray(list))ST.cols[t]=list.map(String).filter(c=>colInfo(t,c));
  if(Number.isInteger(o.model)&&MODELS.some(m=>m.id===o.model)){
    currentModelId=o.model;$(`model-name`).value=String(MODELS.find(m=>m.id===o.model).nom);
  }
  if(o.joinType===`left`||o.joinType===`inner`)ST.joinType=o.joinType;
  if(o.format===`excel`||o.format===`standard`)ST.format=o.format;
  if(typeof o.safe===`boolean`)ST.safe=o.safe;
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
}
window.addEventListener(`DOMContentLoaded`,boot);
