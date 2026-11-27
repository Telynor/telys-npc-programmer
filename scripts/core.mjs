export const ID = "telys-npc-programmer";
export const HSR = "telys-star-rail-ultimates";
export const EVENTS = {beforeDamage:"Attack/spell deals damage (Midi-QOL)", afterUse:"After using a weapon, spell or feature (Midi-QOL)", damaged:"This NPC takes damage", zero:"This NPC drops to 0 HP", hpChanged:"This NPC's HP changes", turnStart:"This NPC's turn starts", statusApplied:"This NPC gains a status"};
export const CONDITIONS = {always:"Always", notMax:"HP is below maximum", zero:"HP is zero", status:"Has status", damageType:"Damage includes type", sunlight:"In direct sunlight (GM toggle)"};
export const ACTIONS = {notify:"Reminder only", extraDamage:"Extra damage", doubleDamage:"Double this damage", abilityLoss:"Temporary ability score loss", useItem:"Use another weapon/spell/feature"};
export function defaultProgram() { return {version:1, enabled:true, sunlight:false, reminders:true, sequences:[], rules:[]}; }
export function matches(rule, context) {
  if (!rule.enabled || rule.event !== context.event) return false;
  if (rule.itemId && rule.itemId !== context.itemId) return false;
  const actor = rule.subject === "target" ? context.target : context.actor;
  if (!actor) return false;
  const hp = actor.system?.attributes?.hp ?? {};
  switch (rule.condition) {
    case "always": return true;
    case "notMax": return Number(hp.value) < Number(hp.max);
    case "zero": return Number(hp.value) === 0;
    case "status": return (actor.statuses?.has(rule.status) ?? false) && (context.event!=="statusApplied" || context.gainedStatuses?.includes(rule.status));
    case "damageType": return context.damageTypes?.includes(rule.conditionDamageType??rule.damageType) ?? false;
    case "sunlight": return Boolean(rule.subject==="target"?context.targetSunlight:context.sunlight);
    default: return false;
  }
}
export function validateProgram(program, itemIds) {
  const errors = [];
  if (!program || !Array.isArray(program.sequences) || !Array.isArray(program.rules)) return ["Invalid program structure."];
  if (program.sequences.length > 50 || program.rules.length > 100) errors.push("Limit: 50 sequences and 100 rules per NPC.");
  for (const sequence of program.sequences) {
    if (!sequence.name?.trim()) errors.push("Give every sequence a name.");
    if (!sequence.steps?.length) errors.push(`${sequence.name}: add at least one action.`);
    let count = 0;
    for (const step of sequence.steps ?? []) {
      if (!itemIds.has(step.itemId)) errors.push(`${sequence.name}: a referenced item is missing.`);
      if (!Number.isInteger(step.count) || step.count < 1 || step.count > 20) errors.push("Each step must repeat 1–20 times.");
      count += step.count;
    }
    if (count > 40) errors.push(`${sequence.name}: maximum 40 item uses per sequence.`);
  }
  for (const rule of program.rules) {
    if (!EVENTS[rule.event] || !CONDITIONS[rule.condition] || !ACTIONS[rule.action]) errors.push("Unknown rule type.");
    if (rule.itemId && !itemIds.has(rule.itemId)) errors.push(`${rule.name}: source item is missing.`);
    if (rule.action === "useItem" && !itemIds.has(rule.useItemId)) errors.push(`${rule.name}: follow-up item is missing.`);
    if (rule.action === "doubleDamage" && rule.event !== "beforeDamage") errors.push("Double damage requires the damage event.");
    if (rule.action === "doubleDamage" && rule.recipient !== "target") errors.push("Double damage must affect the damaged target.");
    if (rule.action === "extraDamage" && !rule.formula?.trim()) errors.push(`${rule.name}: add a damage formula.`);
    if (rule.action === "abilityLoss" && (!['str','dex','con','int','wis','cha'].includes(rule.ability) || !Number.isInteger(rule.amount) || rule.amount < 1 || rule.amount > 30 || !Number.isInteger(rule.seconds) || rule.seconds < 1 || rule.seconds > 604800)) errors.push(`${rule.name}: choose an ability, loss of 1–30 and duration of 1–604800 seconds.`);
    if (rule.condition === "status" && !rule.status) errors.push(`${rule.name}: choose a status.`);
  }
  return [...new Set(errors)];
}
// Deliberately restricted sentence compiler; no eval, macros or remote AI.
export function parseSentence(input, actorName, items) {
  const text = input.trim().replace(/\.$/, "");
  const match = text.match(/^(.+?)\s+(?:makes|make)\s+(\d+)\s+attacks?\s+with\s+(?:their|its|his|her)\s+(.+)$/i)
    ?? text.match(/^(.+?)\s+(?:casts|cast|uses|use)\s+(.+)$/i);
  if (!match) throw new Error('Use “[name] makes 3 attacks with their Longsword” or “[name] casts Fireball”. Build IF/THEN rules with the controls below.');
  const ref = match[1].trim().replace(/^\[|\]$/g, "");
  if (![actorName.toLowerCase(),"name ref","name","self","npc"].includes(ref.toLowerCase())) throw new Error(`Name reference must be ${actorName}, [name ref], or self.`);
  const repeated = match.length === 4;
  const count = repeated ? Number(match[2]) : 1;
  if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error("Choose 1–20 attacks.");
  const name = match[repeated ? 3 : 2].replace(/^[{\[]|[}\]]$/g, "").trim();
  const found = items.filter(i => i.name.toLowerCase() === name.toLowerCase());
  if (found.length !== 1) throw new Error(found.length ? `More than one item is named ${name}; select it in the step editor.` : `Import or create “${name}” on this NPC first.`);
  return {itemId:found[0].id, count, activityId:""};
}
export function newRule(id) { return {id, name:"New rule", enabled:true, event:"beforeDamage", itemId:"", subject:"target", condition:"always", status:"", conditionDamageType:"fire", damageType:"fire", action:"notify", recipient:"target", formula:"1d6", ability:"str", amount:1, seconds:60, useItemId:"", message:"", whisper:true}; }
export function featurePreset(item, id) {
  const rule = newRule(id);
  rule.name = item.name; rule.subject = "self"; rule.recipient = "self";
  rule.action = "notify"; rule.itemId = "";
  if (/undead fortitude/i.test(item.name)) {
    rule.event = "zero";
    rule.message = "Undead Fortitude: check the feature. Typical 2014 version: CON save DC 5 + damage taken; success leaves 1 HP. Radiant damage or a critical hit prevents it. Resolve the save manually.";
  } else if (/sunlight/i.test(item.name)) {
    rule.event = "turnStart"; rule.condition = "sunlight";
    rule.message = `${item.name}: direct sunlight is marked for this NPC. Check its feature description for disadvantage or damage.`;
  } else {
    rule.event = "afterUse"; rule.itemId = item.id;
    rule.message = `${item.name} was used. Check its feature description.`;
  }
  return rule;
}
export function remapReferences(value, from, to) {
  if (typeof value === "string") return value.split(from).join(to);
  if (Array.isArray(value)) return value.map(v => remapReferences(v, from, to));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,remapReferences(v,from,to)]));
  return value;
}
export function damageLoss(before, after) {
  return Math.max(0, Number(before.value ?? 0)-Number(after.value ?? 0)) + Math.max(0, Number(before.temp ?? 0)-Number(after.temp ?? 0));
}
