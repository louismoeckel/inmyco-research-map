/* =======================================================================
   STATIC BACKEND

   The map page was written against a Python sync server (/api/*). On GitHub
   Pages there is no server, so this file answers those same calls inside the
   browser. index.html is unchanged apart from loading this first.

   Where the data lives:
     data/inmyco.json   the committed snapshot: what everyone gets
     IndexedDB          your working copy, autosaved on every edit
   "Save" downloads the working copy as inmyco.json. Commit that file over
   data/inmyco.json and the edit is published. Nothing reaches the repo
   any other way, so two people editing at once will overwrite each other
   on commit: edit one at a time, pull before you start.

   OpenAlex is called straight from the browser. Your key, if you set one,
   stays in this browser's localStorage and is never written to the snapshot.
   ======================================================================= */
(function(){
"use strict";

const LAYERS=["control","observe","outcome","setup","data"];
const DB_NAME="inmyco-map", STORE="state", KEY="working";
const OA="https://api.openalex.org/works";
const SELECT=["id","doi","display_name","publication_year","cited_by_count","type",
  "primary_location","open_access","authorships","keywords","topics",
  "abstract_inverted_index","referenced_works","language"].join(",");

let S=null;            // {org, topics, questions, parameters, nodes, pins, records, exported, base}
let REC={};            // id -> record
let LEX=null;
const B = window.BACKEND = {
  dirty:false, base:"", ready:null,
  key(){ try{ return localStorage.getItem("inmyco_openalex_key")||""; }catch(e){ return ""; } },
  setKey(k){ try{ k?localStorage.setItem("inmyco_openalex_key",k):localStorage.removeItem("inmyco_openalex_key"); }catch(e){} },
  download, resetToRepo, loadFile,
};

/* ---------------- persistence ---------------- */
function idb(){
  return new Promise((res,rej)=>{
    const r=indexedDB.open(DB_NAME,1);
    r.onupgradeneeded=()=>r.result.createObjectStore(STORE);
    r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error);
  });
}
async function idbGet(){
  try{ const db=await idb();
    return await new Promise(res=>{ const t=db.transaction(STORE).objectStore(STORE).get(KEY);
      t.onsuccess=()=>res(t.result||null); t.onerror=()=>res(null); });
  }catch(e){ return null; }
}
async function idbPut(v){
  try{ const db=await idb();
    await new Promise(res=>{ const t=db.transaction(STORE,"readwrite"); t.objectStore(STORE).put(v,KEY);
      t.oncomplete=res; t.onerror=res; });
  }catch(e){}
}
async function idbClear(){
  try{ const db=await idb();
    await new Promise(res=>{ const t=db.transaction(STORE,"readwrite"); t.objectStore(STORE).delete(KEY);
      t.oncomplete=res; t.onerror=res; });
  }catch(e){}
}
let saveT=null;
function persist(){
  B.dirty=true; S.dirty=true;
  clearTimeout(saveT);
  saveT=setTimeout(()=>idbPut(S), 400);
}

function adopt(d){
  S={org:d.org||"InMyco", topics:d.topics||[], questions:d.questions||[],
     parameters:d.parameters||[], nodes:d.nodes||[], pins:d.pins||[],
     records:d.records||[], exported:d.exported||"", base:d.base||d.exported||"",
     dirty:!!d.dirty};
  REC=Object.fromEntries(S.records.map(r=>[r.id,r]));
  B.dirty=S.dirty; B.base=S.base;
}

async function fetchRepo(){
  const r=await fetch("data/inmyco.json",{cache:"no-cache"});
  if(!r.ok) throw new Error("data/inmyco.json: HTTP "+r.status);
  return r.json();
}

B.ready=(async()=>{
  const [repo, local, lex]=await Promise.all([
    fetchRepo(), idbGet(),
    fetch("lexicon.json").then(r=>r.ok?r.json():null).catch(()=>null)]);
  LEX=lex;
  if(local && local.dirty){
    if(local.base!==repo.exported){
      // the repo moved on while you had unsaved local edits
      const keep=confirm(
        "You have unsaved edits in this browser, based on the snapshot of "+(local.base||"?")+
        ".\nThe repository now holds a newer snapshot ("+repo.exported+").\n\n"+
        "OK = keep my local edits (download them first, then merge by hand)\n"+
        "Cancel = discard them and load the repository version");
      if(keep) adopt(local); else { await idbClear(); adopt(repo); }
    } else adopt(local);
  } else adopt(repo);
})();

/* ---------------- shaping ---------------- */
function recOut(r, withAbstract){
  const d={...r};
  if(withAbstract) return d;
  delete d.abstract; d.has_abstract=!!r.abstract; return d;
}
function pinsOf(id){ return S.pins.filter(p=>p.record_id===id).map(p=>p.target); }
function liveRecordIds(){ return new Set(S.pins.map(p=>p.record_id)); }

function snapshotOut(){
  return {format:"inmyco-map/1", exported:new Date().toISOString().slice(0,19),
    org:S.org, topics:S.topics, questions:S.questions, parameters:S.parameters,
    nodes:S.nodes, pins:S.pins, records:S.records};
}
/* same one-row-per-line layout as tools/export_snapshot.py, so git diffs stay readable */
function serialise(o){
  const parts=Object.keys(o).map(k=>{
    const v=o[k];
    if(Array.isArray(v)) return v.length
      ? ` ${JSON.stringify(k)}: [\n${v.map(x=>"  "+JSON.stringify(x)).join(",\n")}\n ]`
      : ` ${JSON.stringify(k)}: []`;
    return ` ${JSON.stringify(k)}: ${JSON.stringify(v)}`;
  });
  return "{\n"+parts.join(",\n")+"\n}\n";
}
function download(){
  const snap=snapshotOut();
  const blob=new Blob([serialise(snap)],{type:"application/json"});
  const a=document.createElement("a");
  a.href=URL.createObjectURL(blob); a.download="inmyco.json"; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  // downloaded is not committed, so keep the working copy, but stop nagging
  S.dirty=false; B.dirty=false; S.base=snap.exported; B.base=snap.exported;
  idbPut(S);
}
async function resetToRepo(){
  await idbClear(); location.reload();
}
async function loadFile(file){
  const d=JSON.parse(await file.text());
  if(!d.nodes||!d.records) throw new Error("not an InMyco snapshot");
  adopt({...d, base:d.exported, dirty:true}); await idbPut(S); location.reload();
}

/* ---------------- Citavi export ----------------
   Same output as tools/make_citavi.py (inmyco-pinned.ris), built from the
   working copy, so unsaved edits and fresh pins are included. */
const LAYER_NAME={control:"Control",observe:"Observe",outcome:"Outcome",setup:"Setup",data:"Data"};
const RIS_TY={"article":"JOUR","review":"JOUR","book":"BOOK","book-chapter":"CHAP",
  "proceedings-article":"CPAPER","dissertation":"THES","preprint":"JOUR","dataset":"DATA","report":"RPRT"};
const clean=s=>String(s??"").replace(/\s+/g," ").trim();
const shorten=(s,n=60)=>{ s=clean(s); return s.length<=n?s:s.slice(0,n-1).trimEnd()+"…"; };
function citaviRIS(){
  const topics=Object.fromEntries(S.topics.map(t=>[t.id,t.label]));
  const qs=Object.fromEntries(S.questions.map(q=>[q.id,q]));
  const ps=Object.fromEntries(S.parameters.map(p=>[p.id,p]));
  const ns=Object.fromEntries(S.nodes.map(n=>[n.id,n]));
  const locate=target=>{
    const kind=target[0], id=target.slice(2); let pid, layer=null; const path=[];
    if(kind==="n"){
      const n=ns[id]; if(!n) return null;
      pid=n.parameter_id; layer=n.layer;
      for(let cur=n; cur; cur=cur.parent_id?ns[cur.parent_id]:null) path.unshift(clean(cur.label));
    } else pid=id;
    const p=ps[pid]; if(!p) return null;
    const q=qs[p.question_id]||{};
    return {topic:topics[q.topic_id]||"", question:clean(q.question), parameter:clean(p.label),
      layer:layer?(LAYER_NAME[layer]||""):"", path};
  };
  const pins={};
  S.pins.forEach(pin=>{ const l=locate(pin.target); if(l) (pins[pin.record_id]=pins[pin.record_id]||[]).push(l); });
  const pinned=S.records.filter(r=>pins[r.id]);
  const cmp=(x,y)=>x<y?-1:x>y?1:0;   // code-point order, as Python sorts
  pinned.sort((a,b)=>cmp(pins[a.id][0].parameter,pins[b.id][0].parameter)||(b.cited||0)-(a.cited||0));
  const one=r=>{
    const locs=pins[r.id], out=[`TY  - ${RIS_TY[r.type||""]||"JOUR"}`, `TI  - ${clean(r.title)}`];
    (r.authors||[]).forEach(a=>{ if(clean(a)) out.push(`AU  - ${clean(a)}`); });
    if(r.year) out.push(`PY  - ${r.year}`);
    if(r.source) out.push(`T2  - ${clean(r.source)}`);
    if(r.doi){ out.push(`DO  - ${clean(r.doi)}`); out.push(`UR  - https://doi.org/${clean(r.doi)}`); }
    else if(r.openalex) out.push(`UR  - ${r.openalex}`);
    if(r.abstract) out.push(`AB  - ${clean(r.abstract)}`);
    const kws=[]; (r.keywords||[]).forEach(k=>{ k=clean(k); if(k&&!kws.includes(k)) kws.push(k); });
    const notes=[];
    locs.forEach(l=>{
      const tags=[l.topic?`InMyco T: ${l.topic}`:null, `InMyco Q: ${shorten(l.question)}`, `InMyco P: ${l.parameter}`];
      if(l.path.length) tags.push(`InMyco N: ${l.parameter} / ${l.layer} / ${l.path.join(" / ")}`);
      tags.forEach(t=>{ if(t&&!kws.includes(t)) kws.unshift(t); });
      notes.push([l.topic,l.question,l.parameter,l.layer,...l.path].filter(Boolean).join(" > "));
    });
    kws.forEach(k=>out.push(`KW  - ${k}`));
    if(notes.length) out.push("N1  - InMyco map location(s): "+notes.join(" || "));
    out.push(`N1  - cited by ${r.cited||0}${r.found_by?`; found via ${r.found_by}`:""}; source in tool: ${clean(r.origin)}`);
    out.push("ER  - ");
    return out.join("\n");
  };
  return {text:pinned.map(one).join("\n\n")+"\n", count:pinned.length};
}
B.exportCitavi=()=>{
  const {text,count}=citaviRIS();
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([text],{type:"application/x-research-info-systems"}));
  a.download=`inmyco-pinned-${new Date().toISOString().slice(0,10)}.ris`; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  return count;
};
B._citaviText=()=>citaviRIS().text;

/* ---------------- endpoints ---------------- */
function bootstrap(){
  const ids=liveRecordIds();
  return {cursor:0, org:S.org, topics:S.topics, questions:S.questions,
    parameters:S.parameters, nodes:S.nodes, pins:S.pins,
    records:[...ids].map(id=>REC[id]).filter(Boolean).map(r=>recOut(r,false)),
    counts:{records:S.records.length, pinned:ids.size},
    users:[], me:me(), hasKey:!!B.key()};
}
function me(){
  let n="local"; try{ n=localStorage.getItem("inmyco_name")||"local"; }catch(e){}
  return {id:"local", name:n};
}

function searchRecords(q, scope, limit, offset, exclude){
  const pinned=liveRecordIds();
  const terms=(q||"").toLowerCase().split(/\s+/).filter(Boolean);
  let rows=S.records.filter(r=>{
    if(scope==="unpinned" && pinned.has(r.id)) return false;
    if(exclude && S.pins.some(p=>p.record_id===r.id&&p.target===exclude)) return false;
    if(terms.length){
      const hay=(r.title+" "+(r.keywords||[]).join(" ")+" "+(r.abstract||"")).toLowerCase();
      return terms.every(t=>hay.includes(t));
    }
    return true;
  });
  rows.sort((a,b)=>(b.cited||0)-(a.cited||0)||(b.year||0)-(a.year||0));
  return {total:rows.length, limit, offset,
    records:rows.slice(offset,offset+limit).map(r=>({...recOut(r,false), pins:pinsOf(r.id)}))};
}

const TABLE={topic:"topics",question:"questions",parameter:"parameters",node:"nodes"};
const FIELDS={
  topic:["label","pos"],
  question:["question","created","pos","topic_id"],
  parameter:["label","rank","gap","note","warn","kw","rel","scope","provenance","pos","question_id"],
  node:["label","desc","kw","gap","provenance","origin","pos","layer","parent_id","parameter_id"]};

function softDelete(table,id){
  S[table]=S[table].filter(r=>r.id!==id);
  if(table==="parameters") S.nodes.filter(n=>n.parameter_id===id).map(n=>n.id).forEach(k=>softDelete("nodes",k));
  if(table==="questions") S.parameters.filter(p=>p.question_id===id).map(p=>p.id).forEach(k=>softDelete("parameters",k));
  if(table==="nodes") S.nodes.filter(n=>n.parent_id===id).map(n=>n.id).forEach(k=>softDelete("nodes",k));
}
function upsertRecord(r){
  const id=(r.doi||"").toLowerCase().trim()||r.id; if(!id) return;
  const old=REC[id];
  if(old){
    if(r.title) old.title=r.title;
    if(r.abstract) old.abstract=r.abstract;
    old.cited=Math.max(old.cited||0, r.cited||0);
    return;
  }
  const rec={id, doi:r.doi||"", title:r.title||"", year:r.year??null, cited:r.cited||0,
    source:r.source||"", authors:r.authors||[], abstract:r.abstract||"",
    keywords:r.keywords||[], topics:r.topics||[], openalex:r.openalex||"", oa:r.oa||"",
    type:r.type||"", origin:r.origin||"openalex", found_by:r.found_by||""};
  S.records.push(rec); REC[id]=rec;
}
function applyOps(ops){
  for(const op of ops){
    const [kind,verb]=String(op.op).split(".");
    if(TABLE[kind]){
      const t=TABLE[kind];
      if(verb==="delete"){ softDelete(t,op.id); continue; }
      let row=S[t].find(r=>r.id===op.id);
      if(!row){
        row={id:op.id};
        if(kind==="question") row.topic_id=op.topic_id||"";
        if(kind==="parameter") row.question_id=op.question_id||"";
        if(kind==="node"){ row.parameter_id=op.parameter_id||""; row.layer=op.layer||"control"; }
        S[t].push(row);
      }
      for(const [k,v] of Object.entries(op.set||{})) if(FIELDS[kind].includes(k)) row[k]=v;
    }
    else if(op.op==="pin.add"){
      if(!S.pins.some(p=>p.record_id===op.record_id&&p.target===op.target))
        S.pins.push({record_id:op.record_id, target:op.target, pinned_at:Math.floor(Date.now()/1000)});
    }
    else if(op.op==="pin.remove") S.pins=S.pins.filter(p=>!(p.record_id===op.record_id&&p.target===op.target));
    else if(op.op==="record.upsert") upsertRecord(op.record);
    else if(op.op==="setting.set"){ if(op.key==="org" && op.value!==S.org) S.org=op.value; else continue; }
    else throw new Error("unknown op "+op.op);
  }
  if(ops.length) persist();
  return {rev:0, applied:ops.length};
}

/* ---- CSV import (Scopus / WoS exports) ---- */
const ALIASES={
  title:["title","documenttitle","articletitle","titel"],
  authors:["authors","authorfullnames","author","autoren"],
  year:["year","publicationyear","coverdate","jahr"],
  doi:["doi"], abstract:["abstract","zusammenfassung"],
  source:["sourcetitle","journal","publicationname"],
  cited:["citedby","citedbycount","citations","timescited"],
  kw_auth:["authorkeywords"], kw_index:["indexkeywords"], kw_any:["keywords"]};
const norm=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");
function parseCSV(text){
  const first=text.slice(0,text.indexOf("\n")>0?text.indexOf("\n"):text.length);
  const delim=[",",";","\t"].sort((a,b)=>first.split(b).length-first.split(a).length)[0];
  const rows=[]; let row=[], f="", q=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(q){ if(c==='"'){ if(text[i+1]==='"'){ f+='"'; i++; } else q=false; } else f+=c; }
    else if(c==='"') q=true;
    else if(c===delim){ row.push(f); f=""; }
    else if(c==="\n"||c==="\r"){ if(c==="\r"&&text[i+1]==="\n") i++; row.push(f); rows.push(row); row=[]; f=""; }
    else f+=c;
  }
  if(f||row.length){ row.push(f); rows.push(row); }
  return rows;
}
function importCSV(name, text){
  text=text.replace(/^﻿/,"");
  const rows=parseCSV(text); if(!rows.length) return {added:0,seen:0};
  const head=rows[0], m={};
  const normed=Object.fromEntries(head.map((h,i)=>[norm(h),i]));
  for(const [f,names] of Object.entries(ALIASES)) for(const n of names) if(n in normed){ m[f]=normed[n]; break; }
  if(!("title" in m)) return {added:0,seen:0};
  const get=(r,f)=>f in m ? (r[m[f]]||"").trim() : "";
  let added=0, seen=0;
  for(const r of rows.slice(1)){
    const title=get(r,"title"); if(!title) continue; seen++;
    const doi=get(r,"doi"); const id=doi.toLowerCase()||norm(title).slice(0,90);
    if(REC[id]) continue;
    let kws=[]; ["kw_auth","kw_index","kw_any"].forEach(k=>kws.push(...get(r,k).split(/[;|]/)));
    kws=kws.map(k=>k.trim()).filter(Boolean);
    const yr=(get(r,"year").match(/(19|20)\d{2}/)||[])[0];
    const rec={id, doi, title, year:yr?+yr:null, cited:+(get(r,"cited").replace(/\D/g,"")||0),
      source:get(r,"source"), authors:get(r,"authors").split(";").map(a=>a.trim()).filter(Boolean).slice(0,12),
      abstract:get(r,"abstract"), keywords:kws, topics:[], openalex:"", oa:"", type:"",
      origin:"csv:"+name, found_by:"csv import"};
    S.records.push(rec); REC[id]=rec; added++;
  }
  if(added) persist();
  return {added, seen, total:S.records.length};
}

/* ---- OpenAlex ---- */
function reconstruct(inv){
  if(!inv) return ""; const slots=[];
  for(const [w,ps] of Object.entries(inv)) ps.forEach(p=>slots[p]=w);
  return slots.filter(x=>x!==undefined).join(" ");
}
function slim(w){
  const loc=w.primary_location||{}, src=loc.source||{};
  const refs=(w.referenced_works||[]).map(x=>x.split("/").pop());
  return {id:(w.id||"").split("/").pop(), openalex:w.id||"",
    doi:(w.doi||"").replace("https://doi.org/",""), title:w.display_name||"",
    year:w.publication_year, cited:w.cited_by_count||0, source:src.display_name||"",
    type:w.type||"", oa:(w.open_access||{}).oa_status||"",
    authors:(w.authorships||[]).map(a=>(a.author||{}).display_name||"").slice(0,12),
    keywords:(w.keywords||[]).map(k=>k.display_name).filter(Boolean),
    topics:(w.topics||[]).map(t=>t.display_name).filter(Boolean),
    abstract:reconstruct(w.abstract_inverted_index), referenced_works:refs, refs:refs.length};
}
const memo=new Map();
async function oa(url){
  const k=B.key(); if(k) url+=(url.includes("?")?"&":"?")+"api_key="+encodeURIComponent(k);
  if(memo.has(url)) return {...memo.get(url), _cache:{hit:true,fetched:"this session"}};
  const r=await fetch(url);
  if(!r.ok){
    const detail=(await r.text().catch(()=>"")).slice(0,400);
    const hint = r.status===429 ? "OpenAlex budget spent. Set your own key with the Key button."
               : (r.status===401||r.status===403) ? "OpenAlex rejected the key. Check it with the Key button." : "";
    throw Object.assign(new Error("HTTP "+r.status),{detail:{error:"HTTP "+r.status,detail,hint}});
  }
  const d=await r.json(); memo.set(url,d);
  return {...d, _cache:{hit:false, fetched:new Date().toISOString().slice(0,10)}};
}
function markPins(recs){ recs.forEach(r=>r.pins=pinsOf((r.doi||"").toLowerCase()||r.id)); return recs; }

function classify(records){
  const lex=LEX||{terms:[],patterns:[],stop:[],genera:[],binomial:""};
  const stop=new Set((lex.stop||[]).map(x=>x.toLowerCase()));
  const genera=new Set((lex.genera||[]).map(x=>x.toLowerCase()));
  const binom=lex.binomial?new RegExp(lex.binomial):null;
  const pats=(lex.patterns||[]).map(x=>[new RegExp(x.re,"i"),x.layer]);
  const counts=new Map(), organisms={}, unclassified={};
  for(const r of records){
    const seen=new Set();
    for(const phrase of [...(r.keywords||[]),...(r.topics||[])]){
      const ph=(phrase||"").trim(), low=ph.toLowerCase();
      if(!ph||stop.has(low)||seen.has(low)) continue; seen.add(low);
      const first=low.split(/\s+/)[0]||"";
      if(genera.has(first)||(binom&&binom.test(ph))){
        const o=organisms[ph]=organisms[ph]||{term:ph,n:0,papers:[]}; o.n++; o.papers.push(r.id); continue;
      }
      let layer=null,label=null;
      for(const t of lex.terms||[]) if(low.includes(t.t)){ layer=t.layer; label=t.label||ph; break; }
      if(!layer) for(const [rx,la] of pats) if(rx.test(low)){ layer=la; label=ph; break; }
      if(!layer){ const u=unclassified[low]=unclassified[low]||{term:ph,n:0,papers:[]}; u.n++; u.papers.push(r.id); continue; }
      const key=layer+"|"+label;
      const c=counts.get(key)||{layer,label,n:0,terms:new Set(),papers:[]};
      c.n++; c.terms.add(ph); c.papers.push(r.id); counts.set(key,c);
    }
  }
  const byLayer=Object.fromEntries(LAYERS.map(l=>[l,[]]));
  for(const c of counts.values()) (byLayer[c.layer]||(byLayer[c.layer]=[])).push({...c,terms:[...c.terms].sort()});
  for(const l in byLayer) byLayer[l].sort((a,b)=>b.n-a.n);
  return {byLayer,
    organisms:Object.values(organisms).sort((a,b)=>b.n-a.n).slice(0,25),
    unclassified:Object.values(unclassified).sort((a,b)=>b.n-a.n).slice(0,40),
    corpus:records.length};
}

async function oaSearch(qs){
  const term=(qs.get("q")||"").trim();
  if(!term) return [400,{error:"empty query"}];
  const p=new URLSearchParams({search:term, "per-page":String(Math.min(+(qs.get("per")||50),200)),
    select:SELECT, sort:"relevance_score:desc"});
  const yr=qs.get("from_year"); if(/^\d+$/.test(yr||"")) p.set("filter","publication_year:>"+(+yr-1));
  try{
    const d=await oa(OA+"?"+p);
    const recs=markPins((d.results||[]).map(slim));
    return [200,{query:term, total:(d.meta||{}).count||0, returned:recs.length,
      records:recs, suggest:classify(recs), cache:d._cache}];
  }catch(e){ return [502, e.detail||{error:e.message,hint:"No connection to api.openalex.org."}]; }
}
async function oaRefs(qs){
  const wid=(qs.get("id")||"").trim(); if(!wid) return [400,{error:"no id"}];
  let seed;
  try{ seed=await oa(`${OA}/${encodeURIComponent(wid)}?select=${SELECT}`); }
  catch(e){ return [502,{error:"could not fetch work",hint:"Check the OpenAlex id."}]; }
  const ids=(seed.referenced_works||[]).map(x=>x.split("/").pop()).slice(0,60);
  const recs=[];
  // singleton lookups, six at a time: cheap against the OpenAlex budget
  for(let i=0;i<ids.length;i+=6){
    const got=await Promise.all(ids.slice(i,i+6).map(id=>
      oa(`${OA}/${id}?select=${SELECT}`).then(slim).catch(()=>null)));
    recs.push(...got.filter(Boolean));
  }
  recs.sort((a,b)=>(b.cited||0)-(a.cited||0)); markPins(recs);
  return [200,{records:recs, mode:"references", total:ids.length, returned:recs.length,
    seed:slim(seed), suggest:classify(recs), query:"references",
    note:"Reference list of the seed paper, fetched one work at a time."}];
}

/* ---------------- router ---------------- */
async function route(url, init){
  await B.ready;
  const u=new URL(url, location.href), p=u.pathname.replace(/^.*\/api\//,"/api/"), qs=u.searchParams;
  const body=async()=>{ try{ return JSON.parse(init?.body||"{}"); }catch(e){ return {}; } };
  switch(p){
    case "/api/whoami":    return [200,{signed_in:true,user:me(),needs_password:false}];
    case "/api/login":     return [200,{ok:true,user:me(),token:"local"}];
    case "/api/bootstrap": return [200,bootstrap()];
    case "/api/changes":   return [200,{cursor:0,empty:true,present:[]}];
    case "/api/records":   return [200,searchRecords(qs.get("q"),qs.get("scope")||"unpinned",
                              Math.min(+(qs.get("limit")||60),200),+(qs.get("offset")||0),qs.get("exclude")||null)];
    case "/api/record": {
      const r=REC[qs.get("id")]; if(!r) return [404,{error:"no such record"}];
      return [200,{...recOut(r,true),pins:pinsOf(r.id)}];
    }
    case "/api/mutate":
      try{ return [200,applyOps((await body()).ops||[])]; }catch(e){ return [400,{error:e.message}]; }
    case "/api/import_csv": {
      const ct=(init?.headers||{})["Content-Type"]||"";
      const name=(ct.match(/filename="([^"]+)"/)||[])[1]||"upload.csv";
      const buf=init.body; const text=typeof buf==="string"?buf:new TextDecoder().decode(buf);
      return [200,importCSV(name,text)];
    }
    case "/api/search": return oaSearch(qs);
    case "/api/refs":   return oaRefs(qs);
    case "/api/export": return [200,snapshotOut()];
  }
  return [404,{error:"not found"}];
}

const realFetch=window.fetch.bind(window);
window.fetch=async(input, init)=>{
  const url=typeof input==="string"?input:(input instanceof URL?input.href:input.url);
  const path=new URL(url, location.href).pathname;
  if(!/\/api\//.test(path) || new URL(url,location.href).origin!==location.origin) return realFetch(input, init);
  const [status,data]=await route(url, init);
  return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});
};

window.addEventListener("beforeunload",e=>{
  if(B.dirty){ e.preventDefault(); e.returnValue=""; }
});
})();
