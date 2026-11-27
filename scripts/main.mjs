import {ID} from "./core.mjs";
import {NPCBuilder} from "./builder.mjs";
import {registerRuntime,runSequence,programOf} from "./runtime.mjs";
import {migrateSavedSequenceItems} from "./sequence-items.mjs";
let builder;
function open(actor) {
  if(!game.user.isGM)return ui.notifications.warn("Only GMs can program NPCs.");
  if(typeof actor==="string")actor=game.actors.get(actor);
  if(actor&&actor.type!=="npc")return ui.notifications.warn("Choose an NPC actor.");
  if(builder?.rendered && (!actor || builder.actor?.uuid===actor.uuid)){builder.bringToFront();return builder;}
  builder=new NPCBuilder(actor);builder.render(true);return builder;
}
Hooks.once("init",()=> {
  game.settings.registerMenu(ID,"builder",{name:"NPC Programmer",label:"Open NPC Programmer",hint:"Build multiattacks, conditional effects, features and weaknesses.",icon:"fas fa-code-branch",type:NPCBuilder,restricted:true});
});
Hooks.once("ready",async()=> {
  game.modules.get(ID).api={open,runSequence,getProgram:programOf};
  if(game.system.id!=="dnd5e")ui.notifications.error("Tely's NPC Programmer requires the D&D5e system.");
  await migrateSavedSequenceItems(game.actors);
});
Hooks.on("canvasReady",()=>migrateSavedSequenceItems((canvas.tokens?.placeables??[]).map(t=>t.actor).filter(a=>a?.isToken)));
Hooks.on("getHeaderControlsApplicationV2",(application,controls)=> {
  const actor=application.document??application.actor;
  if(!game.user.isGM||actor?.documentName!=="Actor"||actor.type!=="npc")return;
  controls.push({icon:"fas fa-code-branch",label:"NPC Programmer",action:"telyNpcProgrammer",onClick:()=>open(actor)});
});
Hooks.on("getActorSheetHeaderButtons",(sheet,buttons)=> {
  if(game.user.isGM&&sheet.actor?.type==="npc")buttons.unshift({label:"Program",class:"tely-npc-programmer",icon:"fas fa-code-branch",onclick:()=>open(sheet.actor)});
});
Hooks.on("renderActorDirectory",(application,html)=> {
  if(!game.user.isGM)return;
  const root=html instanceof HTMLElement?html:html?.[0];
  const header=root?.querySelector(".directory-header");if(!header||header.querySelector(".tnp-open"))return;
  const button=document.createElement("button");button.type="button";button.className="tnp-open";button.innerHTML='<i class="fas fa-code-branch"></i> NPC Programmer';button.addEventListener("click",()=>open());header.append(button);
});
registerRuntime();
