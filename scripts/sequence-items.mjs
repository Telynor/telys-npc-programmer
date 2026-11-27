import {ID} from "./core.mjs";

export const SEQUENCE_ACTIVITY_ID="npcSequence00001";
export const isSequenceItem=item=>Boolean(item?.getFlag?.(ID,"generatedSequence"));
const esc=value=>String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const words=["zero","one","two","three","four","five","six","seven","eight","nine","ten"];
const number=value=>words[value]??String(value);
function join(parts){return parts.length<2?parts[0]??"":parts.length===2?`${parts[0]} and ${parts[1]}`:`${parts.slice(0,-1).join(", ")}, and ${parts.at(-1)}`;}

export function sequenceDescription(actor,sequence) {
  const clauses=sequence.steps.map(step=>{
    const item=actor.items.get(step.itemId);
    if(!item)throw new Error(`${sequence.name}: a referenced item is missing.`);
    if(isSequenceItem(item))throw new Error("A sequence cannot contain another generated sequence action.");
    const activity=step.activityId?item.system.activities?.get(step.activityId):null;
    const label=esc(item.name).replaceAll("{","&#123;").replaceAll("}","&#125;");
    // Item IDs are resolved on the owning actor by D&D5e's native item enricher.
    // This keeps links attached to the right dependencies when the NPC is copied.
    const link=`[[/item ${item.id}${step.activityId?` activity=${step.activityId}`:""}]]{${label}}`;
    if(item.type==="spell")return `casts ${link}${step.count>1?` ${step.count===2?"twice":`${number(step.count)} times`}`:""}`;
    if(activity?.type==="attack"||item.type==="weapon")return `makes ${number(step.count)} ${step.count===1?"attack":"attacks"} using ${link}`;
    return `uses ${link}${step.count>1?` ${number(step.count)} times`:""}`;
  });
  return `<p>[[lookup @name]] ${join(clauses)}.</p>`;
}

export function sequenceItemData(actor,sequence) {
  const description=sequenceDescription(actor,sequence);
  return {
    name:sequence.name,type:"feat",img:"icons/skills/melee/blade-tips-triple-orange.webp",
    system:{type:{value:"monster",subtype:""},description:{value:description,chat:description},
      activities:{[SEQUENCE_ACTIVITY_ID]:{_id:SEQUENCE_ACTIVITY_ID,type:"utility",name:sequence.name,
        activation:{type:"action",value:1,override:false},
        consumption:{targets:[],spellSlot:false},
        target:{affects:{type:"self"},prompt:false},range:{units:"self"},
        roll:{formula:"",prompt:false,visible:false}}}},
    flags:{[ID]:{generatedSequence:true,sequenceId:sequence.id,dependencyIds:[...new Set(sequence.steps.map(s=>s.itemId))]}}
  };
}

const syncing=new Map();
export function syncSequenceItems(actor,program) {
  const previous=syncing.get(actor.uuid)??Promise.resolve();
  const task=previous.catch(()=>{}).then(async()=>{
    const sequences=program.sequences??[];
    // Build everything before writing anything, so invalid references leave owned items intact.
    const desired=sequences.map(sequence=>({sequence,data:sequenceItemData(actor,sequence)}));
    const existing=actor.items.filter(isSequenceItem);
    const used=new Set(),create=[],update=[];
    for(const {sequence,data} of desired){
      const item=existing.find(i=>i.getFlag(ID,"sequenceId")===sequence.id&&!used.has(i.id));
      if(item){
        used.add(item.id);
        const patch={_id:item.id,name:data.name,"system.description.value":data.system.description.value,"system.description.chat":data.system.description.chat,
          "system.type.value":"monster",[`system.activities.${SEQUENCE_ACTIVITY_ID}`]:data.system.activities[SEQUENCE_ACTIVITY_ID],
          [`flags.${ID}.dependencyIds`]:data.flags[ID].dependencyIds};
        // Avoid document updates on every world/scene load when the generated data is unchanged.
        const changed=item.name!==data.name||item.system.description?.value!==data.system.description.value||item.system.description?.chat!==data.system.description.chat||!item.system.activities?.get(SEQUENCE_ACTIVITY_ID);
        if(changed)update.push(patch);
      }else create.push(data);
    }
    if(create.length)await actor.createEmbeddedDocuments("Item",create);
    if(update.length)await actor.updateEmbeddedDocuments("Item",update);
    const remove=existing.filter(i=>!used.has(i.id)).map(i=>i.id);
    if(remove.length)await actor.deleteEmbeddedDocuments("Item",remove);
  });
  syncing.set(actor.uuid,task);
  task.finally(()=>{if(syncing.get(actor.uuid)===task)syncing.delete(actor.uuid);}).catch(()=>{});
  return task;
}

export async function migrateSavedSequenceItems(actors) {
  if(!game.user.isGM||game.users.activeGM?.id!==game.user.id)return;
  for(const actor of actors){
    const program=actor.type==="npc"&&actor.getFlag(ID,"program");
    if(!program?.sequences?.length)continue;
    try{await syncSequenceItems(actor,program);}catch(error){console.error(ID,actor.name,error);ui.notifications.warn(`${actor.name}: could not generate sequence actions. Open NPC Programmer and check the referenced items.`);}
  }
}
