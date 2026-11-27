import {ID,HSR,EVENTS,CONDITIONS,ACTIONS,defaultProgram,newRule,featurePreset,parseSentence,validateProgram,remapReferences} from "./core.mjs";
import {programOf,runSequence} from "./runtime.mjs";
import {isSequenceItem,syncSequenceItems} from "./sequence-items.mjs";
const {ApplicationV2,HandlebarsApplicationMixin}=foundry.applications.api;
const esc = s=>foundry.utils.escapeHTML(String(s??""));
const uid=()=>foundry.utils.randomID();
const labelOf=v=>game.i18n.localize(typeof v==="string"?v:v.label??v.name??"");
const input=(path,value,type="text",extra="")=>`<input type="${type}" data-path="${path}" value="${esc(value)}" ${extra}>`;
const select=(path,value,entries,empty)=>`<select data-path="${path}">${empty!==undefined?`<option value="">${esc(empty)}</option>`:""}${Object.entries(entries).map(([id,label])=>`<option value="${esc(id)}" ${id===String(value)?"selected":""}>${esc(label)}</option>`).join("")}</select>`;
const check=(path,value,label)=>`<label class="tnp-check"><input type="checkbox" data-path="${path}" ${value?"checked":""}>${esc(label)}</label>`;
const button=(cmd,label,extra="")=>`<button type="button" data-cmd="${cmd}" ${extra}>${label}</button>`;
function put(object,path,value) {const parts=path.split(".");const last=parts.pop();let at=object;for(const p of parts) at=at[p];at[last]=value;}
export class NPCBuilder extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS={id:"tely-npc-builder",tag:"div",classes:["tnp-builder"],window:{title:"Tely's NPC Programmer",resizable:true},position:{width:1100,height:820}};
  static PARTS={main:{template:`modules/${ID}/templates/builder.hbs`}};
  constructor(actor) {super();this.tab="sequences";this.results=[];this.query="";this.packId="";this.busy=false;this.cancelRun=false;this.loadActor((actor?.documentName==="Actor"?actor:null)??canvas.tokens?.controlled?.find(t=>t.actor?.type==="npc")?.actor??game.actors.find(a=>a.type==="npc"));}
  loadActor(actor) {
    this.actor=actor; this.model={program:actor?programOf(actor):defaultProgram(),stats:{name:actor?.name??"",hp:actor?.system.attributes.hp.value??10,max:actor?.system.attributes.hp.max??10,ac:actor?.system.attributes.ac.flat??actor?.system.attributes.ac.value??10},traits:{},toughness:{enabled:true,current:100,max:100,weaknesses:[]}};
    for(const type of ["di","dr","dv"]) this.model.traits[type]=[...actor?.system.traits?.[type]?.value??[]];
    if(actor) this.model.toughness=foundry.utils.mergeObject(this.model.toughness,actor.getFlag(HSR,"toughness")??{}, {inplace:false});
    this.initialStats=foundry.utils.deepClone(this.model.stats);this.initialToughness=foundry.utils.deepClone(this.model.toughness);
    this.folderId=actor?.folder?.id??"";this.folderEdited=false;this.acEdited=false;this.dirty=false;
  }
  get items(){return Object.fromEntries((this.actor?.items.contents??[]).filter(i=>!isSequenceItem(i)).map(i=>[i.id,i.name]));}
  elements() {
    if(game.modules.get(HSR)?.active) {try{return game.settings.get(HSR,"elements")??[];}catch{}}
    return ["physical","fire","ice","lightning","wind","quantum","imaginary"].map(id=>({id,name:id[0].toUpperCase()+id.slice(1)}));
  }
  async _prepareContext() {return {body:this.body()};}
  body() {
    const actors=Object.fromEntries(game.actors.filter(a=>a.type==="npc").sort((a,b)=>a.name.localeCompare(b.name)).map(a=>[a.id,a.name]));
    const p=this.model.program;
    const folders=game.folders.filter(f=>f.type==="Actor").map(f=>{const parts=[f.name];let parent=f.folder;const seen=new Set([f.id]);while(parent&&!seen.has(parent.id)){seen.add(parent.id);parts.unshift(parent.name);parent=parent.folder;}return {id:f.id,name:parts.join(" / ")};}).sort((a,b)=>a.name.localeCompare(b.name));
    const tabs={sequences:"Actions & multiattack",rules:"IF / THEN rules",features:"Features & compendiums",traits:"Stats & weaknesses",help:"Guide"};
    return `<header class="tnp-top"><div><h2>NPC Programmer</h2><p>Build what this creature does, and when.</p></div><div class="tnp-select">${select("actor",this.actor?.isToken?"":this.actor?.id,actors,this.actor?.isToken?`Scene token: ${this.actor.name}`:"Choose an NPC")}</div>${button("save",this.dirty?"Save NPC •":"Save NPC",this.busy?"disabled":"")}</header>
      <div class="tnp-create"><input class="tnp-new-name" placeholder="New NPC name">${button("create","Create NPC")}<label class="tnp-folder-label">Output folder<select class="tnp-folder"><option value="">Actor directory (root)</option>${folders.map(f=>`<option value="${esc(f.id)}" ${f.id===this.folderId?"selected":""}>${esc(f.name)}</option>`).join("")}</select></label>${check("program.enabled",p.enabled,"Program enabled")}${check("program.reminders",p.reminders,"Automatic feature / vulnerability whispers")}</div>
      ${!game.modules.get("midi-qol")?.active?'<div class="tnp-notice">Enable Midi-QOL for action sequences and damage rules. Imports, traits, HP reminders, and manual item use remain available.</div>':""}
      <nav>${Object.entries(tabs).map(([id,name])=>button("tab",name,`data-tab="${id}" class="${this.tab===id?"active":""}"`)).join("")}</nav>
      <main>${!this.actor?'<div class="tnp-empty">Create an NPC or choose one above to start.</div>':this.tab==="sequences"?this.sequenceHTML():this.tab==="rules"?this.ruleHTML():this.tab==="features"?this.featureHTML():this.tab==="traits"?this.traitHTML():this.helpHTML()}</main>
      <footer>${this.actor?`Editing <strong>${esc(this.actor.name)}</strong>${this.actor.isToken?" · Scene token (changes apply only to this token)":" · World NPC"}`:"No NPC selected"}<span>${this.busy?"Running…":this.dirty?"Unsaved builder changes":"Builder saved"}</span></footer>`;
  }
  sequenceHTML() {
    const sequences=this.model.program.sequences;
    return `<section class="tnp-notice">Saving creates a normal action feature on this NPC's sheet for each sequence, with linked weapons and spells in its description. Target creatures, then run from the sheet or here. Each use finishes before the next begins; normal resources and Midi-QOL settings apply.</section>
      <div class="tnp-toolbar">${button("addSequence","<i class='fas fa-plus'></i> New sequence")}${button("stop","Stop after current action",this.busy?"":"disabled")}</div>
      ${sequences.map((s,n)=>`<article class="tnp-card"><div class="tnp-row">${input(`program.sequences.${n}.name`,s.name)}${button("run","<i class='fas fa-play'></i> Run",`data-index="${n}" ${this.busy?"disabled":""}`)}${button("removeSequence","Delete",`data-index="${n}"`)}</div>
      <div class="tnp-sentence"><input data-sentence="${n}" placeholder="[name ref] makes 3 attacks with their Longsword">${button("sentence","Add sentence",`data-index="${n}"`)}</div>
      ${s.steps.map((step,k)=>{const item=this.actor.items.get(step.itemId);const acts=Object.fromEntries((item?.system.activities?.contents??[]).map(a=>[a.id,a.name]));return `<div class="tnp-step" data-drop-sequence="${n}" data-drop-step="${k}"><b>${k+1}.</b><span>${esc(this.actor.name)} uses</span>${select(`program.sequences.${n}.steps.${k}.itemId`,step.itemId,this.items,"Drop / select item")}${select(`program.sequences.${n}.steps.${k}.activityId`,step.activityId,acts,"Choose activity on use")}${input(`program.sequences.${n}.steps.${k}.count`,step.count,"number",'min="1" max="20"')}<span>time(s)</span>${button("moveStep","↑",`data-index="${n}" data-step="${k}"`)}${button("removeStep","×",`data-index="${n}" data-step="${k}"`)}</div>`;}).join("")}
      ${button("addStep","+ Attack, spell or feature",`data-index="${n}"`)}<p class="tnp-muted">Drop a weapon or spell on a step to import it and select it.</p></article>`).join("")||'<div class="tnp-empty">Add a sequence, then choose weapons, spells, and repeat counts.</div>'}`;
  }
  ruleHTML() {
    const statuses=Object.fromEntries(CONFIG.statusEffects.filter(s=>s.id).map(s=>[s.id,labelOf(s.name??s.label??s.id)]));
    const damageTypes=Object.fromEntries(Object.entries(CONFIG.DND5E.damageTypes).map(([id,v])=>[id,labelOf(v)]));
    return `<div class="tnp-toolbar">${button("addRule","+ IF / THEN rule")}</div><p class="tnp-muted">Rules run in order. The damage event runs once per damaged target; a successful save may still deal damage. Conditions are checked when the event fires. Temporary ability losses stack.</p>
      ${this.model.program.rules.map((r,n)=>{const path=`program.rules.${n}`;return `<article class="tnp-card"><div class="tnp-row">${check(`${path}.enabled`,r.enabled,"")}${input(`${path}.name`,r.name)}${button("removeRule","Delete",`data-index="${n}"`)}</div>
      <div class="tnp-rule-grid"><label>WHEN${select(`${path}.event`,r.event,EVENTS)}</label>${["beforeDamage","afterUse"].includes(r.event)?`<label>Source action${select(`${path}.itemId`,r.itemId,this.items,"Any action / no action filter")}</label>`:'<p class="tnp-muted">This event watches changes to this NPC.</p>'}
      <label>IF subject${select(`${path}.subject`,r.subject,{self:"This NPC",target:"Target / affected creature"})}</label><label>Condition${select(`${path}.condition`,r.condition,CONDITIONS)}</label>
      ${r.condition==="status"?`<label>Status${select(`${path}.status`,r.status,statuses,"Select status")}</label>`:""}
      ${r.condition==="damageType"?`<label>Incoming type${select(`${path}.conditionDamageType`,r.conditionDamageType??r.damageType,damageTypes)}</label>`:""}
      <label>THEN${select(`${path}.action`,r.action,ACTIONS)}</label><label>Effect recipient${select(`${path}.recipient`,r.recipient,{self:"This NPC",target:"Target / affected creature"})}</label>
      ${r.action==="extraDamage"?`<label>Damage formula${input(`${path}.formula`,r.formula)}</label><label>Damage type${select(`${path}.damageType`,r.damageType,damageTypes)}</label>`:""}
      ${r.action==="abilityLoss"?`<label>Ability${select(`${path}.ability`,r.ability,{str:"Strength",dex:"Dexterity",con:"Constitution",int:"Intelligence",wis:"Wisdom",cha:"Charisma"})}</label><label>Points lost${input(`${path}.amount`,r.amount,"number",'min="1" max="30"')}</label><label>Duration (game seconds)${input(`${path}.seconds`,r.seconds,"number",'min="1" max="604800"')}</label>`:""}
      ${r.action==="useItem"?`<label>Follow-up item${select(`${path}.useItemId`,r.useItemId,this.items,"Choose owned item")}</label>`:""}</div>
      <label class="tnp-message">GM reminder text${input(`${path}.message`,r.message)}</label>${check(`${path}.whisper`,r.whisper,"Whisper to GMs when this rule fires")}
      ${r.event==="beforeDamage"?'<p class="tnp-muted">Extra/double damage modifies the current target’s typed damage before it is applied. Choose the target as recipient for this behavior.</p>':""}</article>`;}).join("")||'<div class="tnp-empty">Example: WHEN a spell deals damage, IF target has Poisoned, THEN add 2d6 necrotic damage.</div>'}`;
  }
  featureHTML() {
    const packs=Object.fromEntries(game.packs.filter(p=>p.documentName==="Item" && p.visible).map(p=>[p.collection,p.metadata.label]));
    return `<div class="tnp-drop" data-drop-import="true"><i class="fas fa-file-import"></i><strong> Drop a spell, weapon or feature here</strong><p>A full copy is added to this NPC immediately, including activities, effects, uses and module flags.</p></div>
      <div class="tnp-toolbar"><select class="tnp-pack"><option value="">All available Item compendiums</option>${Object.entries(packs).map(([id,name])=>`<option value="${esc(id)}" ${id===this.packId?"selected":""}>${esc(name)}</option>`).join("")}</select><input class="tnp-query" value="${esc(this.query)}" placeholder="Undead Fortitude, Sunlight…">${button("search","Search")}</div>
      <div class="tnp-results">${this.results.map((r,n)=>`<div class="tnp-result"><span><b>${esc(r.name)}</b><small>${esc(r.pack)}</small></span>${button("importResult","Import",`data-index="${n}"`)}</div>`).join("")}</div>
      <h3>NPC's weapons, spells and features</h3><p class="tnp-muted">Undead Fortitude is recognized automatically for 0 HP reminders. “Add reminder” creates an editable rule; sunlight presets check the direct-sunlight toggle at turn start.</p>
      ${this.actor.items.map(i=>`<div class="tnp-result"><span><b>${esc(i.name)}</b><small>${esc(i.type)} · ${(i.system.activities?.size??0)} activities · ${i.effects.size} effects</small></span>${button("openItem","Open",`data-id="${i.id}"`)}${button("featureRule","Add reminder",`data-id="${i.id}"`)}</div>`).join("")}`;
  }
  traitHTML() {
    const m=this.model;
    const damageTypes=Object.fromEntries(Object.entries(CONFIG.DND5E.damageTypes).map(([id,v])=>[id,labelOf(v)]));
    return `<article class="tnp-card"><h3>NPC basics</h3><div class="tnp-rule-grid"><label>Name${input("stats.name",m.stats.name)}</label><label>Current HP${input("stats.hp",m.stats.hp,"number",'min="0"')}</label><label>Maximum HP${input("stats.max",m.stats.max,"number",'min="1"')}</label><label>Flat AC${input("stats.ac",m.stats.ac,"number",'min="0"')}</label></div><p class="tnp-muted">AC is changed to flat only if you edit the AC field. Use the actor sheet for the rest of the stat block.</p></article>
      <article class="tnp-card"><h3>D&D defenses</h3>${[["di","Damage immunities"],["dr","Damage resistances"],["dv","Damage vulnerabilities"]].map(([id,name])=>`<h4>${name}</h4><div class="tnp-checks">${Object.entries(damageTypes).map(([key,label])=>`<label><input type="checkbox" data-set="traits.${id}" value="${esc(key)}" ${m.traits[id].includes(key)?"checked":""}> ${esc(label)}</label>`).join("")}</div>`).join("")}<p class="tnp-muted">D&D5e applies these defenses. The module reminds you about applied vulnerability damage; it does not add a second vulnerability multiplier.</p></article>
      <article class="tnp-card"><h3>Star Rail toughness</h3>${check("toughness.enabled",m.toughness.enabled,"Toughness enabled")}<div class="tnp-rule-grid"><label>Current${input("toughness.current",m.toughness.current,"number",'min="0"')}</label><label>Maximum${input("toughness.max",m.toughness.max,"number",'min="1"')}</label></div><h4>Elemental weaknesses</h4><div class="tnp-checks">${this.elements().map(e=>`<label><input type="checkbox" data-set="toughness.weaknesses" value="${esc(e.id)}" ${m.toughness.weaknesses.includes(e.id)?"checked":""}> ${esc(e.name)}</label>`).join("")}</div><p class="tnp-muted">${game.modules.get(HSR)?.active?"Uses your Star Rail module’s configured elements and toughness fields; that module handles break mechanics.":"Settings are stored for Tely’s Star Rail Ultimates. Enable it for toughness bars and break mechanics."}</p></article>
      <article class="tnp-card"><h3>Environment</h3>${check("program.sunlight",m.program.sunlight,"This NPC is in direct sunlight")}<p class="tnp-muted">Set this yourself when the scene changes. Foundry lighting does not identify direct sunlight.</p></article>`;
  }
  helpHTML() {return `<article class="tnp-card"><h3>Quick start</h3><ol><li>Create or choose an NPC.</li><li>Import weapons, spells and features from the Features tab or drag them from a compendium.</li><li>Add a sequence with one or more actions. Choose the activity or leave the choice dialog enabled.</li><li>Add IF/THEN rules, choose their event and condition, then save.</li><li>Target tokens and click Run. Stop ends the sequence after its current action finishes.</li></ol><h3>Examples</h3><p><b>Multiattack:</b> “[name ref] makes 3 attacks with their Longsword”. The item must already exist on the NPC; the sentence adds one step. Spell example: “self casts Fireball”. This is a constrained sentence builder; arbitrary prose is not interpreted.</p><p><b>Poison finisher:</b> damage event → source Dagger → target has Poisoned → extra 2d6 poison to target.</p><p><b>Wounded rage:</b> damage event → this NPC's HP is below maximum → double damage to target.</p><p><b>Strength drain:</b> damage event → target, always → temporary Strength loss, 2 points, 60 seconds. This fires on damage processing; use a notification rule instead if you want to adjudicate a saving throw first.</p><h3>Features and reminders</h3><p>Imported items become owned by this actor. Normal system activities and compatible module automation are retained. Text-only features remain text until you configure a rule. External dependencies, hardcoded actor IDs and macros may need adjustment. This module does not infer custom saves from prose.</p><p>Undead Fortitude gives a private 0 HP reminder, not an automatic survival save. Sunlight uses a manual environment toggle. Reminder-only rules never change damage or stats. Existing compendium automation may already implement a feature: avoid adding a second effect rule for it.</p><p>Automatic vulnerability reminders require typed damage from D&D5e or Midi-QOL. A manual HP edit has no damage type. Reminders are sent to all GM accounts, never players. Multiple GMs: outgoing rules run on the GM executing the workflow; HP and turn reminders run on the elected active GM. Typed-damage context is local to the client that processes the damage.</p><p>Temporary losses are Active Effects, removed after their game-time duration or combat-round duration. Repeated triggers stack. Remove an effect on the actor to end it early. They do not automatically kill a creature at ability score zero.</p><p>Imports and newly created NPCs take effect immediately. Sequences, rules and trait edits apply when you save. Save an NPC with these flags in a compendium to reuse its program.</p></article>`;}
  _onRender(context,options) {
    super._onRender(context,options);
    this.listeners?.abort();this.listeners=new AbortController();const signal=this.listeners.signal;
    this.element.addEventListener("change",event=>this.changed(event),{signal});
    this.element.addEventListener("input",event=>{if(event.target.dataset.path && event.target.tagName==="INPUT")this.changed(event,false);},{signal});
    this.element.addEventListener("click",event=>{const b=event.target.closest("[data-cmd]");if(!b)return;event.preventDefault();this.command(b).catch(e=>{console.error(ID,e);ui.notifications.error(e.message);});},{signal});
    this.element.addEventListener("dragover",event=>{if(event.target.closest("[data-drop-import],[data-drop-sequence]"))event.preventDefault();},{signal});
    this.element.addEventListener("drop",event=>{const zone=event.target.closest("[data-drop-import],[data-drop-sequence]");if(!zone)return;event.preventDefault();this.drop(event,zone).catch(e=>ui.notifications.error(e.message));},{signal});
  }
  async changed(event,rerender=true) {
    const el=event.target,path=el.dataset.path;
    if(el.classList.contains("tnp-folder")){this.folderId=el.value;this.folderEdited=true;this.dirty=Boolean(this.actor)||this.dirty;}
    if(path==="actor") {
      if(this.dirty && !await foundry.applications.api.DialogV2.confirm({window:{title:"Unsaved NPC changes"},content:"<p>Discard unsaved builder changes and switch NPC?</p>"})) {el.value=this.actor?.id??"";return;}
      this.loadActor(game.actors.get(el.value));this.render();return;
    }
    if(path) {put(this.model,path,el.type==="checkbox"?el.checked:el.type==="number"?Number(el.value):el.value);this.dirty=true;if(path==="stats.ac")this.acEdited=true;}
    if(el.dataset.set) {const key=el.dataset.set;const values=[...this.element.querySelectorAll(`[data-set="${key}"]:checked`)].map(x=>x.value);put(this.model,key,values);this.dirty=true;}
    if(path?.endsWith(".itemId") && path.startsWith("program.sequences"))put(this.model,path.replace(/itemId$/,"activityId"),"");
    if(path?.endsWith(".event") && !["beforeDamage","afterUse"].includes(el.value))put(this.model,path.replace(/event$/,"itemId"),"");
    if(rerender && path && /\.(action|condition|event|itemId)$/.test(path))this.render();
    const save=this.element.querySelector('[data-cmd="save"]');if(save)save.textContent=this.dirty?"Save NPC •":"Save NPC";
  }
  async save() {
    if(!this.actor)throw new Error("Choose an NPC first.");
    const errors=validateProgram(this.model.program,new Set(this.actor.items.filter(i=>!isSequenceItem(i)).map(i=>i.id)));
    if(errors.length)throw new Error(errors.join(" "));
    for(const r of this.model.program.rules)if(r.action==="extraDamage"&&!Roll.validate(r.formula))throw new Error(`${r.name}: invalid damage formula.`);
    const {stats,traits,toughness,program}=this.model;
    if(!stats.name.trim()||!Number.isFinite(stats.max)||stats.max<1||!Number.isFinite(stats.hp)||stats.hp<0||stats.hp>stats.max)throw new Error("NPC needs a name and HP between 0 and its maximum.");
    if(!Number.isFinite(toughness.max)||toughness.max<1||!Number.isFinite(toughness.current)||toughness.current<0||toughness.current>toughness.max)throw new Error("Toughness must be between 0 and its maximum.");
    const updates={name:stats.name,[`flags.${ID}.program`]:program};
    if(this.folderEdited)updates.folder=this.folderId||null;
    // Only write edited HP fields. Saving a rule must not rewind combat damage since the builder opened.
    const initial=this.initialStats??{};
    if(stats.hp!==initial.hp)updates["system.attributes.hp.value"]=stats.hp;
    if(stats.max!==initial.max)updates["system.attributes.hp.max"]=stats.max;
    if(this.acEdited){updates["system.attributes.ac.calc"]="flat";updates["system.attributes.ac.flat"]=stats.ac;}
    for(const type of ["di","dr","dv"]) updates[`system.traits.${type}.value`]=traits[type];
    const original=this.initialToughness??{};
    for(const key of ["enabled","current","max","weaknesses"])if(JSON.stringify(toughness[key])!==JSON.stringify(original[key]))updates[`flags.${HSR}.toughness.${key}`]=toughness[key];
    await this.actor.update(updates,{[ID]:true});
    await syncSequenceItems(this.actor,program);
    this.loadActor(this.actor);this.acEdited=false;this.render();ui.notifications.info("NPC program saved.");
  }
  async importItem(document) {
    if(!this.actor)throw new Error("Choose an NPC before importing.");
    if(document?.documentName!=="Item")throw new Error("Drop an Item: weapon, spell or feature.");
    if(document.parent?.uuid===this.actor.uuid)return document;
    const existing=this.actor.items.find(i=>i.getFlag(ID,"importSource")===document.uuid);
    if(existing)return existing;
    const id=uid();let data=document.toObject();data._id=id;delete data.folder;delete data.ownership;delete data._stats;
    data=remapReferences(data,document.uuid,`${this.actor.uuid}.Item.${id}`);
    foundry.utils.setProperty(data,`flags.${ID}.importSource`,document.uuid);
    const [created]=await this.actor.createEmbeddedDocuments("Item",[data],{keepId:true});
    ui.notifications.info(`${created.name} imported onto ${this.actor.name}.`);return created;
  }
  async drop(event,zone) {
    const data=foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if(data.type!=="Item"||!data.uuid)throw new Error("Drag an Item from a sheet or compendium.");
    const item=await this.importItem(await fromUuid(data.uuid));
    if(zone.dataset.dropSequence!==undefined){const seq=this.model.program.sequences[Number(zone.dataset.dropSequence)];seq.steps[Number(zone.dataset.dropStep)].itemId=item.id;seq.steps[Number(zone.dataset.dropStep)].activityId="";this.dirty=true;}
    this.render();
  }
  async command(b) {
    const p=this.model.program,n=Number(b.dataset.index),k=Number(b.dataset.step);
    switch(b.dataset.cmd) {
      case "tab":this.tab=b.dataset.tab;break;
      case "save":await this.save();return;
      case "create":{
        const name=this.element.querySelector(".tnp-new-name").value.trim();if(!name)throw new Error("Enter the new NPC's name.");
        if(this.dirty&&!await foundry.applications.api.DialogV2.confirm({window:{title:"Unsaved changes"},content:"<p>Discard unsaved builder changes and create a new NPC?</p>"}))return;
        const actor=await Actor.create({name,type:"npc",folder:this.folderId||null,system:{attributes:{hp:{value:10,max:10},ac:{calc:"flat",flat:10}}}});this.loadActor(actor);break;
      }
      case "addSequence":p.sequences.push({id:uid(),name:"Multiattack",steps:[]});this.dirty=true;break;
      case "removeSequence":p.sequences.splice(n,1);this.dirty=true;break;
      case "addStep":p.sequences[n].steps.push({itemId:"",activityId:"",count:1});this.dirty=true;break;
      case "removeStep":p.sequences[n].steps.splice(k,1);this.dirty=true;break;
      case "moveStep":if(k>0)[p.sequences[n].steps[k-1],p.sequences[n].steps[k]]=[p.sequences[n].steps[k],p.sequences[n].steps[k-1]];this.dirty=true;break;
      case "sentence":{const el=this.element.querySelector(`[data-sentence="${n}"]`);p.sequences[n].steps.push(parseSentence(el.value,this.actor.name,this.actor.items.contents.filter(i=>!isSequenceItem(i))));this.dirty=true;break;}
      case "addRule":p.rules.push(newRule(uid()));this.dirty=true;break;
      case "removeRule":p.rules.splice(n,1);this.dirty=true;break;
      case "featureRule":p.rules.push(featurePreset(this.actor.items.get(b.dataset.id),uid()));this.tab="rules";this.dirty=true;break;
      case "openItem":this.actor.items.get(b.dataset.id)?.sheet.render(true);return;
      case "search":{
        this.query=this.element.querySelector(".tnp-query").value.trim();this.packId=this.element.querySelector(".tnp-pack").value;if(this.query.length<2)throw new Error("Enter at least two search characters.");
        b.disabled=true;this.results=[];let failures=0;
        const packs=game.packs.filter(p=>p.documentName==="Item"&&p.visible&&(!this.packId||p.collection===this.packId));
        for(const pack of packs){try{const index=await pack.getIndex({fields:["type"]});for(const entry of index)if(entry.name.toLowerCase().includes(this.query.toLowerCase()))this.results.push({name:entry.name,uuid:`Compendium.${pack.collection}.Item.${entry._id}`,pack:pack.metadata.label});}catch{failures++;}}
        const count=this.results.length;this.results=this.results.slice(0,100);ui.notifications.info(`${count} matches${count>100?"; showing first 100 — refine your search":""}${failures?`; ${failures} packs could not be read`:""}.`);break;
      }
      case "importResult":await this.importItem(await fromUuid(this.results[n].uuid));break;
      case "stop":this.cancelRun=true;return;
      case "run":{
        if(this.dirty)await this.save();this.busy=true;this.cancelRun=false;this.render();
        try{await runSequence(this.actor,p.sequences[n].id,{cancelled:()=>this.cancelRun});}finally{this.busy=false;this.render();}return;
      }
    }
    this.render();
  }
}
