# Tely's NPC Programmer — v1.0.2

Build programmable D&D5e NPCs with action sequences, conditional effects, imported features, D&D defenses, Star Rail weaknesses, and private GM reminders.

Designed for **Foundry VTT v14 and D&D5e 5.3.3–6.x** (including 6.0.6). Midi-QOL is required for completed action sequences, after-use rules, and conditional outgoing damage. Tely's Star Rail Ultimates is optional and handles toughness/break mechanics. No AI service or API key is needed.

## Installation

1. On Foundry's Setup screen, choose **Add-on Modules → Install Module**.
2. Paste this manifest URL and click Install:

   ```text
   https://raw.githubusercontent.com/Telynor/telys-npc-programmer/main/module.json
   ```

3. Open your D&D5e world and enable **Tely's NPC Programmer** in Manage Modules. Enable Midi-QOL for action automation.
4. Open **Game Settings → Configure Settings → Tely's NPC Programmer → Open NPC Programmer**. You can also use the Actor directory's NPC Programmer button or an NPC sheet's header menu.

For manual installation, create `Data/modules/telys-npc-programmer` and extract the release ZIP contents there. `module.json` must be directly inside that folder. Restart Foundry afterward.

Optional script macro:

```js
game.modules.get("telys-npc-programmer").api.open();
```

## Actor folders and NPCs

Choose an existing NPC or enter a name and click Create NPC. **Output folder** lists your Actor folders, including their parent paths. New NPCs are created there immediately. When editing an existing world NPC, choosing a different folder moves that NPC when you save. Scene-token editing changes the synthetic actor rather than the world NPC.

Imports and NPC creation are immediate. Sequences, rules, stats, folder moves and weakness edits require Save NPC. Unsaved builder changes are lost if you close the builder. Switching NPCs asks before discarding unsaved changes.

Saving unrelated rules does not restore the HP or current toughness the creature had when you opened the builder. HP and toughness values are written only when those fields are edited.

## Weapons, spells and features

Use Features & Compendiums to search available Item compendiums or drop an Item directly from a compendium, directory, or sheet. A full Item copy becomes owned by this NPC, retaining activities, effects, uses, descriptions and compatible module flags. Importing the same source UUID again reuses its existing copy. Edit or remove owned items through the normal actor sheet.

Internal references to the imported item's UUID are rebound to its new owned UUID. Hardcoded references to other actors, external macros, linked resources, or unavailable dependencies may require editing. Importing a text-only trait does not invent an automated implementation. Existing automation continues to depend on its original modules.

**Avoid duplicating automation:** a feature that already has working automation usually only needs a reminder, not another rule that applies the same effect.

## Actions and multiattack

Create a sequence and add weapon, spell or feature steps. Each step selects an owned item, an optional activity, and a repeat count. Use multiple steps for combinations such as two sword attacks followed by one spell.

The sentence field accepts these forms:

```text
[name ref] makes 3 attacks with their Longsword
Zombie makes 2 attacks with their Slam
self casts Fireball
self uses Frightful Presence
```

The named item must already be on this NPC. This compiler accepts these specific sentence templates; use the IF/THEN controls for conditions rather than writing arbitrary prose. Duplicate item names require selection in the step editor.

Saving now creates a native monster action feature for every sequence, using the sequence name (for example Multiattack). It appears under Actions on the NPC sheet and opens in the normal item sheet. Its description uses D&D5e inline links to the actual owned weapons, spells and selected activities. The actor name is resolved dynamically. These links use owned item IDs, so copying the NPC preserves its own dependencies instead of pointing back to the original actor.

Saving again updates the generated feature in place. Deleting a sequence removes only its module-generated feature; manually added features are left alone. Existing saved sequences are upgraded automatically when an active GM opens the world, including synthetic actors when their scene loads. If a referenced item is missing, repair the sequence in the builder and save it.

Save, target token(s), then click Run in the builder or use the generated action from the normal NPC sheet. The generated utility activity hands execution to the sequence; it does not roll a second placeholder attack. Generated sequence actions cannot be nested inside other sequences.

 All steps use the initially selected targets. Each Midi-QOL workflow completes before the next use. Normal dialogs, resources, spell slots, ammunition and system restrictions remain in effect. A cancelled/aborted use stops the sequence. Stop waits for the current action to finish. Maximum 20 repeats per step, 40 item uses per sequence.

Resources and action economy are governed by the item/system configuration; the module does not decide whether a custom combination is legal under D&D rules.

## IF/THEN rules

Each rule has an event, a condition, and an effect. Rules execute in their displayed order. There is one condition per rule; this version does not provide nested AND/OR expressions or custom JavaScript.

| Events | Conditions | Effects |
| --- | --- | --- |
| Attack/spell deals damage, after item use | Always, HP below maximum, HP zero | Reminder, extra typed damage, double damage |
| NPC takes damage, reaches 0 HP, HP changes | Has selected status, incoming damage includes selected type | Temporary ability score loss |
| NPC turn starts, gains a status | Direct sunlight (manual toggle) | Use another owned item |

For damage and after-use events, optionally filter the source item. Incoming HP/status/turn events watch the NPC itself. “Target / affected creature” means the damaged/targeted actor for outgoing events and this NPC for incoming events.

Examples:

* **Poison finisher:** When a dagger deals damage → target has Poisoned → add `2d6` poison damage to target.
* **Wounded rage:** When this NPC deals damage → this NPC's HP is below maximum → double damage to target.
* **Strength drain:** When an attack deals damage → always → target loses 2 Strength for 60 game seconds.
* **Fire retaliation:** When this NPC takes damage → damage includes fire → extra `1d6` necrotic damage to this NPC. For retaliation against a specific attacker, use the NPC's normal reaction manually; incoming HP events do not infer an attacker token.

The damage event processes each damaged target separately after saves and defenses. It does not fire extra damage on a miss or a zero-damage immune target. A successful save can still produce damage. Double damage affects the current target's positive damage parts. Extra damage to that target is calculated using its damage defenses and included before HP application. Rules for ability loss or a follow-up item are independent of an additional saving throw; configure or adjudicate that save yourself.

Temporary ability losses use Active Effects and stack on repeated triggers. Effects expire when game time advances past their duration or their combat-round duration expires; they are also checked when the world becomes ready. Delete the effect on the actor to end it early. An ability reaching zero does not automatically kill the creature. Module-generated direct extra damage does not recursively trigger the same incoming-damage reactions.

## Private GM reminders

Automatic reminders are enabled by default for NPCs and can be turned off per NPC. Rule whispers have their own toggle. Messages go to **GM accounts only**.

* **Undead Fortitude:** an owned feature with this name produces a reminder when the NPC drops from positive HP to 0. It does not automatically roll a save or restore 1 HP. When incoming typed damage is available, the reminder includes the incoming amount and typical DC; radiant and critical-hit exceptions remain for the GM to check.
* **Sunlight features:** owned items with “sunlight” in their name remind you at turn start while the NPC's direct-sunlight toggle is enabled. The module cannot infer direct sunlight from scene lighting.
* **Other actively used features:** owned `feat` items produce an after-use reminder with Midi-QOL. For passive or custom features, add a reminder rule for the actual trigger.
* **Vulnerability:** after actual HP/temp HP loss, a reminder identifies typed damage whose vulnerability multiplier was applied. D&D5e already applied the extra damage; the reminder never applies it again. A raw manual HP edit has no damage type and cannot identify a fire vulnerability.
* **Toughness:** actual toughness reductions and weakness breaks from the Star Rail module produce reminders.

“Add reminder” on an owned item creates an editable reminder rule. Undead Fortitude and sunlight names get tailored presets; other features default to after-use. Configured presets avoid the corresponding automatic duplicate reminder. Disabled or differently named custom rules may require adjusting the automatic reminder toggle.

Reminder text supports `[damage]` for the incoming damage amount (when known) and `[dc]` for 5 + that amount. HP loss can be capped by remaining HP; if incoming damage metadata is unavailable, determine the DC from the attack's actual total.

Passive reminders run on Foundry's elected active GM to avoid duplicates. Damage metadata is passed through Midi-QOL to the GM applying HP changes. Outgoing rules and sequence execution run on the GM using the item. Keep a GM connected for passive automation. Undoing HP changes does not undo independent ability effects or follow-up item uses.

## Weaknesses and defenses

D&D immunities, resistances and vulnerabilities use the actor's normal traits. Existing custom trait text and bypass settings are preserved.

Star Rail settings use `flags.telys-star-rail-ultimates.toughness`, matching the current public Tely's Star Rail Ultimates v2 source. With that module active, the selector reads your configured elements and edits its normal toughness fields. Without it, settings can still be stored, but this module does not independently implement toughness bars or break damage.

## Reuse and API

Save the completed NPC into your Actor compendium to reuse its items and program flags. The output selector chooses world Actor folders, not compendium packs.

```js
const api = game.modules.get("telys-npc-programmer").api;
api.open(game.actors.getName("Zombie"));
const actor = game.actors.getName("Zombie");
const program = api.getProgram(actor);
await api.runSequence(actor, program.sequences[0].id);
```

## Validation and limits

Version 1.0.2 passed 23 automated logic and integration tests using Foundry/Midi-QOL stubs, including target-specific damage, missed attacks, defense-aware bonus damage, private reminders, sequence cancellation, effect expiry metadata, imported item references, folder persistence, and protection against stale HP saves. A browser smoke test was skipped because a browser binary was unavailable. This package has **not been run inside a live Foundry world**. Verify with a test NPC before using it in a session. Hooks and the actor/item APIs were checked against D&D5e release-5.3.3, release-6.0.6, Midi-QOL v14.0.8, and its dnd6 branch. Live-world validation remains outstanding.

No licensed compendium content is bundled. The module reads compendiums already available in your world.

## v1.0.1

Fixed the system-version ceiling that prevented activation on D&D5e 6.0.6. The supported range now includes D&D5e 5.3.3 through 6.x. Reviewed damage hooks, activity use, owned-item data and ability-effect handling against the 6.0.6 system source and current Midi-QOL dnd6 integration. No world data migration is required.

## v1.0.2

Saving a sequence creates or updates a native NPC action feature with an ordinary item sheet, generated attack/spell description, and links to its owned dependencies. The generated action can run its dependent sequence from the NPC sheet. Existing saved sequences are upgraded on world/scene load. Repeated saves keep the same embedded item, and removing a sequence only removes its generated action.
