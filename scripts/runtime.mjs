import {ID, HSR, defaultProgram, matches, validateProgram, damageLoss} from "./core.mjs";
import {isSequenceItem} from "./sequence-items.mjs";
const pending = new Map(), calculations = new WeakMap();
const sequencesRunning = new Set(), rulesRunning = new Set(), seenWorkflows = new WeakSet();
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
export const programOf = actor => foundry.utils.mergeObject({...defaultProgram(),enabled:actor?.type==="npc"}, actor?.getFlag(ID,"program") ?? {}, {inplace:false});
const primaryGM = () => game.user.isGM && game.users.activeGM?.id === game.user.id;
function safe(promise) { Promise.resolve(promise).catch(error => { console.error(ID, error); ui.notifications.error(`NPC Programmer: ${error.message}`); }); }
export async function whisper(actor, title, message) {
  const recipients = game.users.filter(u=>u.isGM).map(u=>u.id);
  if (!recipients.length) return;
  return ChatMessage.create({speaker:ChatMessage.getSpeaker({actor}), whisper:recipients,
    content:`<div class="tnp-reminder"><strong>${esc(actor.name)} · ${esc(title)}</strong><p>${esc(message)}</p></div>`, flags:{[ID]:{reminder:true}}});
}
export async function useOwnedItem(actor, itemId, activityId="", targets=[]) {
  if (!game.user.isGM) throw new Error("Only a GM can run NPC programs.");
  const item = actor.items.get(itemId);
  if (!item) throw new Error("An action references an item no longer on this NPC.");
  if(isSequenceItem(item))throw new Error("A generated sequence action cannot be used as a step or follow-up inside another sequence.");
  const activities = item.system.activities;
  const activity = activityId ? activities?.get(activityId) : null;
  if (activityId && !activity) throw new Error(`${item.name}: selected activity no longer exists.`);
  const targetUuids = targets.map(t=>t.document?.uuid ?? t.uuid);
  const midi = game.modules.get("midi-qol")?.active && globalThis.MidiQOL;
  if (midi?.completeActivityUse && activity) return midi.completeActivityUse(activity.uuid, {midiOptions:{targetUuids}}, {}, {});
  if (midi?.completeItemUse) return midi.completeItemUse(item.uuid, {midiOptions:{targetUuids}}, {}, {});
  throw new Error("Enable Midi-QOL to run completed action sequences and conditional damage. You can still build NPCs and use their items normally.");
}
export async function runSequence(actor, id, {cancelled=()=>false,targets:chosenTargets}={}) {
  const program = programOf(actor);
  if (!program.enabled) throw new Error("This NPC's program is disabled.");
  const errors = validateProgram(program, new Set(actor.items.filter(i=>!isSequenceItem(i)).map(i=>i.id)));
  if (errors.length) throw new Error(errors.join(" "));
  const sequence = program.sequences.find(s=>s.id===id);
  if (!sequence) throw new Error("Sequence not found.");
  if (sequencesRunning.has(actor.uuid)) throw new Error("A sequence is already running for this NPC.");
  const targets = [...chosenTargets??game.user.targets];
  if (!targets.length) throw new Error("Target the creature(s) first. Targets stay the same throughout the sequence.");
  sequencesRunning.add(actor.uuid);
  try {
    for (const step of sequence.steps) for (let n=0;n<step.count;n++) {
      if (cancelled()) return;
      const result = await useOwnedItem(actor, step.itemId, step.activityId, targets);
      if (!result || result.aborted) { ui.notifications.info("NPC sequence stopped: item use was cancelled or did not finish."); return; }
    }
  } finally { sequencesRunning.delete(actor.uuid); }
}
function stage(actor, data) {
  const list = (pending.get(actor.uuid) ?? []).filter(p=>Date.now()-p.time<120000);
  list.push({...data,time:Date.now()}); pending.set(actor.uuid,list.slice(-20));
}
function consume(actor, hp) {
  const list = (pending.get(actor.uuid) ?? []).filter(p=>Date.now()-p.time<120000);
  const index = list.findIndex(p=>p.hp===hp.value && p.temp===Number(hp.temp ?? 0));
  const value = index<0 ? null : list.splice(index,1)[0];
  pending.set(actor.uuid,list); return value;
}
function vulnerabilityTypes(actor, damages) {
  const vulnerabilities = new Set(actor.system.traits?.dv?.value ?? []);
  return [...new Set(damages.filter(d=>d.value>0 && vulnerabilities.has(d.type) && Number(d.active?.multiplier ?? 1)>1).map(d=>d.type))];
}
async function rollFormula(actor, formula) {
  const roll = await new Roll(formula,actor.getRollData()).evaluate();
  const value = Math.max(0,Math.floor(Number(roll.total)));
  if (!Number.isFinite(value) || value>1000000) throw new Error("Damage formula must yield a finite value at most 1,000,000.");
  return value;
}
async function expireEffects() {
  if (!primaryGM()) return;
  const actors = new Map(game.actors.map(a=>[a.uuid,a]));
  for (const token of canvas.tokens?.placeables ?? []) if(token.actor) actors.set(token.actor.uuid,token.actor);
  for (const actor of actors.values()) {
    const expired = actor.effects.filter(e=>e.getFlag(ID,"expiresAt") != null && e.getFlag(ID,"expiresAt")<=game.time.worldTime);
    if (expired.length) await actor.deleteEmbeddedDocuments("ActiveEffect",expired.map(e=>e.id));
  }
}
async function applyRule(rule, context, damageEntry) {
  const actor = context.actor, recipient = rule.recipient==="self" ? actor : context.target;
  if (!recipient) throw new Error(`${rule.name}: no recipient. Use “This NPC” for incoming damage triggers.`);
  const key = `${actor.uuid}:${rule.id}`;
  if (rulesRunning.has(key) || rulesRunning.size>=8) return;
  rulesRunning.add(key);
  try {
    let detail = (rule.message || `${rule.name} triggered.`).replaceAll("[damage]",String(context.incomingDamage??context.damage??"unknown")).replaceAll("[dc]",context.incomingDamage!=null?String(5+context.incomingDamage):"5 + incoming damage");
    if (rule.action === "extraDamage") {
      const value = await rollFormula(actor,rule.formula);
      if (damageEntry && recipient.uuid === context.target?.uuid) {
        const calculated = recipient.calculateDamage([{value,type:rule.damageType}], {[ID]:true});
        if (calculated) damageEntry.damageDetail.push(...calculated);
      } else await recipient.applyDamage([{value,type:rule.damageType}],{[ID]:true});
      detail += ` Extra ${value} ${rule.damageType} damage (before defenses) to ${recipient.name}.`;
    } else if (rule.action === "doubleDamage") {
      if (!damageEntry || recipient.uuid!==context.target?.uuid) throw new Error("Double damage can only affect the damaged target during the damage event.");
      for (const part of damageEntry.damageDetail ?? []) if (part.value>0 && part.type in CONFIG.DND5E.damageTypes) part.value *= 2;
      detail += " Doubled this target's damage after saves and defenses.";
    } else if (rule.action === "abilityLoss") {
      const combat = game.combat;
      await recipient.createEmbeddedDocuments("ActiveEffect",[{name:rule.name, img:"icons/svg/downgrade.svg", origin:actor.uuid,
        changes:[{key:`system.abilities.${rule.ability}.value`,mode:CONST.ACTIVE_EFFECT_MODES.ADD,value:String(-rule.amount),priority:20}],
        duration:{seconds:rule.seconds,startTime:game.time.worldTime, ...(combat?{rounds:Math.ceil(rule.seconds/6),startRound:combat.round,startTurn:combat.turn,combat:combat.id}:{})},
        flags:{[ID]:{expiresAt:game.time.worldTime+rule.seconds,ruleId:rule.id}}
      }]);
      detail += ` ${recipient.name} loses ${rule.amount} ${rule.ability.toUpperCase()} for ${rule.seconds} game seconds. Repeated triggers stack; effects are visible on the actor.`;
    } else if (rule.action === "useItem") {
      const tokens = recipient.getActiveTokens?.() ?? [];
      if (!tokens.length) throw new Error("A follow-up item requires its recipient's token on the active scene.");
      await useOwnedItem(actor,rule.useItemId,"",[tokens[0]]);
      detail += " Follow-up item used.";
    }
    if (rule.whisper) await whisper(actor,rule.name,detail);
  } finally { rulesRunning.delete(key); }
}
export async function dispatch(context, damageEntry) {
  const program = programOf(context.actor);
  if (!program.enabled) return;
  context.sunlight = program.sunlight;
  context.targetSunlight = programOf(context.target).sunlight;
  for (const rule of program.rules) if (matches(rule,context)) await applyRule(rule,context,damageEntry);
}
async function incoming(actor, before, after, data) {
  const program = programOf(actor);
  if (!program.enabled || data?.suppress) return;
  const loss = damageLoss(before,after);
  const context = {actor,target:actor,damage:loss,incomingDamage:data?.amount,damageTypes:data?.damageTypes ?? [], itemId:""};
  if (program.reminders && loss>0 && data?.vulnerabilities?.length) {
    await whisper(actor,"Vulnerability applied",`Took ${loss} damage to HP/temp HP. Extra damage from ${data.vulnerabilities.join(", ")} vulnerability was included by D&D5e. Do not apply it again.`);
  }
  if (loss>0) await dispatch({...context,event:"damaged"});
  if (before.value>0 && after.value===0) {
    await dispatch({...context,event:"zero"});
    if (program.reminders) {
      for (const item of actor.items) if (/undead fortitude/i.test(item.name) && !program.rules.some(r=>r.enabled && r.event==="zero" && /undead fortitude/i.test(r.name))) {
        await whisper(actor,item.name,`Dropped to 0 HP. Check ${item.name}; typical 2014 CON save DC is 5 + incoming damage. ${data?.amount ? `Incoming damage: ${data.amount}; typical DC ${5+data.amount}.` : "Incoming damage total is unavailable; HP lost may be capped by remaining HP."} Radiant damage and critical hits can prevent the feature. Resolve manually.`);
      }
    }
  }
  if (before.value!==after.value) await dispatch({...context,event:"hpChanged"});
}
export function registerRuntime() {
  const scheduled=new Set();
  const useSequenceActivity=activity=>{
    const item=activity?.item;
    if(!isSequenceItem(item))return;
    const actor=item.actor??item.parent,id=item.getFlag(ID,"sequenceId");
    if(!game.user.isGM){ui.notifications.warn("Only a GM can run NPC sequences.");return false;}
    const key=`${actor.uuid}:${id}`,targets=[...game.user.targets];
    if(!scheduled.has(key)){
      scheduled.add(key);
      // Cancel the proxy's own workflow first, then execute its real dependent items.
      setTimeout(()=>{safe(runSequence(actor,id,{targets}).finally(()=>scheduled.delete(key)));},0);
    }
    return false;
  };
  Hooks.on("midi-qol.preTargeting",context=>useSequenceActivity(context?.activity));
  Hooks.on("dnd5e.preUseActivity",useSequenceActivity);
  Hooks.on("dnd5e.calculateDamage",(actor,damages,options)=> {
    calculations.set(options,{damageTypes:[...new Set(damages.filter(d=>d.value>0).map(d=>d.type))],vulnerabilities:vulnerabilityTypes(actor,damages),amount:damages.amount,suppress:Boolean(options[ID])});
  });
  Hooks.on("dnd5e.preApplyDamage",(actor,amount,updates,options)=> {
    if (!game.user.isGM) return;
    stage(actor,{...calculations.get(options),amount,hp:updates["system.attributes.hp.value"],temp:Number(updates["system.attributes.hp.temp"]??0)});
  });
  Hooks.on("midi-qol.preTargetDamageApplication",async (token,{workflow,damageItem})=> {
    if (!token.actor || !workflow.actor || !damageItem.wasHit) return;
    const actor=token.actor;
    const context={actor:workflow.actor,target:actor,event:"beforeDamage",itemId:workflow.item?.id,damageTypes:(damageItem.damageDetail??[]).map(d=>d.type)};
    // Midi invokes this once for each damaged target. Modify final typed damage, never the shared roll.
    const positiveDamage=(damageItem.damageDetail??[]).some(d=>d.value>0 && d.type in CONFIG.DND5E.damageTypes);
    if(game.user.isGM && positiveDamage)await dispatch(context,damageItem);
    const amount=Math.max(0,Math.floor((damageItem.damageDetail??[]).reduce((n,d)=>n+(!["temphp","maximum","midi-none","vitality"].includes(d.type)?d.value:0),0)));
    const hp=actor.system.attributes.hp;
    const temp=Math.max(0,Number(hp.temp??0)-amount),newHP=Math.max(0,hp.value-Math.max(0,amount-Number(hp.temp??0)));
    // Keep compatibility with Midi's "use damage detail" setting either on or off.
    if(positiveDamage){damageItem.hpDamage=hp.value-newHP;damageItem.newHP=newHP;damageItem.tempDamage=Number(hp.temp??0)-temp;damageItem.newTempHP=temp;}
    const metadata={hp:newHP,temp,amount,damageTypes:[...new Set((damageItem.damageDetail??[]).filter(d=>d.value>0).map(d=>d.type))],vulnerabilities:vulnerabilityTypes(actor,damageItem.damageDetail??[])};
    damageItem.calcDamageOptions??={};damageItem.calcDamageOptions[`${ID}Damage`]=metadata;
  });
  Hooks.on("midi-qol.RollComplete",workflow=> {
    if (!game.user.isGM || !workflow.actor || workflow.aborted || seenWorkflows.has(workflow)) return;
    seenWorkflows.add(workflow);
    const targets=[...workflow.targets??[]].map(t=>t.actor).filter(Boolean);
    if (!targets.length) targets.push(workflow.actor);
    safe((async()=>{
      for(const target of targets) await dispatch({actor:workflow.actor,target,event:"afterUse",itemId:workflow.item?.id});
      const program=programOf(workflow.actor);
      if(program.enabled&&program.reminders&&workflow.item?.type==="feat"&&!program.rules.some(r=>r.enabled&&r.event==="afterUse"&&r.itemId===workflow.item.id))await whisper(workflow.actor,workflow.item.name,"Feature used. Check its description and any remaining manual effects.");
    })());
  });
  Hooks.on("preUpdateActor",(actor,changes,options)=> {
    if (options[ID]) return;
    const toughness=foundry.utils.getProperty(changes,`flags.${HSR}.toughness.current`)??changes[`flags.${HSR}.toughness.current`];
    if(toughness!==undefined)options[`${ID}ToughnessBefore`]=actor.getFlag(HSR,"toughness")?.current;
    const hp=foundry.utils.getProperty(changes,"system.attributes.hp") ?? {};
    const value=changes["system.attributes.hp.value"] ?? hp.value;
    const temp=changes["system.attributes.hp.temp"] ?? hp.temp;
    if(value===undefined && temp===undefined) return;
    // Options are serialized by Foundry, so the elected GM can issue exactly one reminder.
    options[`${ID}Before`]=foundry.utils.deepClone(actor.system.attributes.hp);
  });
  Hooks.on("updateActor",(actor,changes,options)=> {
    if (!primaryGM()) return;
    const toughnessBefore=options[`${ID}ToughnessBefore`],toughness=actor.getFlag(HSR,"toughness");
    if(toughnessBefore!=null&&toughness?.current<toughnessBefore&&programOf(actor).enabled&&programOf(actor).reminders)safe(whisper(actor,toughness.current===0?"Weakness break":"Toughness reduced",`Toughness ${toughnessBefore} → ${toughness.current}. ${toughness.current===0?"Weakness break triggered; check the Star Rail module's break effects.":"Toughness damage was applied by your Star Rail module."}`));
    const before=options[`${ID}Before`];
    if (!before) return;
    const after=foundry.utils.deepClone(actor.system.attributes.hp);
    safe(incoming(actor,before,after,options[`${ID}Damage`]??consume(actor,after)));
  });
  Hooks.on("updateCombat",(combat,changes)=> {
    if (!primaryGM() || !("turn" in changes || "round" in changes)) return;
    safe((async()=> {
      await expireEffects();
      // Expire combat durations even when the combat does not advance world time.
      for(const c of combat.combatants) if(c.actor) {
        const expired=c.actor.effects.filter(e=>e.getFlag(ID,"ruleId") && e.duration.combat===combat.id && e.duration.rounds && (combat.round-e.duration.startRound>e.duration.rounds || (combat.round-e.duration.startRound===e.duration.rounds && combat.turn>=e.duration.startTurn)));
        if(expired.length) await c.actor.deleteEmbeddedDocuments("ActiveEffect",expired.map(e=>e.id));
      }
      if(combat.combatant?.actor){
        const actor=combat.combatant.actor,program=programOf(actor);
        await dispatch({actor,target:actor,event:"turnStart",itemId:""});
        if(program.enabled&&program.reminders&&program.sunlight)for(const item of actor.items)if(/sunlight/i.test(item.name)&&!program.rules.some(r=>r.enabled&&r.event==="turnStart"&&r.condition==="sunlight"&&r.name===item.name))await whisper(actor,item.name,"This creature is marked in direct sunlight. Check the feature for disadvantage or damage.");
      }
    })());
  });
  Hooks.on("createActiveEffect",effect=> {
    const actor=effect.parent;
    if (!primaryGM() || actor?.documentName!=="Actor" || !effect.statuses?.size || effect.disabled || effect.isSuppressed) return;
    safe(dispatch({actor,target:actor,event:"statusApplied",itemId:"",gainedStatuses:[...effect.statuses]}));
  });
  Hooks.on("preUpdateActiveEffect",(effect,changes,options)=>{options[`${ID}StatusesBefore`]=effect.disabled?[]:[...effect.statuses??[]];});
  Hooks.on("updateActiveEffect",(effect,changes,options)=>{
    const actor=effect.parent;
    if(!primaryGM()||actor?.documentName!=="Actor"||effect.disabled||effect.isSuppressed)return;
    const previous=options[`${ID}StatusesBefore`]??[];
    const gained=[...effect.statuses??[]].filter(s=>!previous.includes(s));
    if(gained.length)safe(dispatch({actor,target:actor,event:"statusApplied",itemId:"",gainedStatuses:gained}));
  });
  Hooks.on("updateWorldTime",()=>safe(expireEffects()));
  Hooks.once("ready",()=>safe(expireEffects()));
}
