# PF2e E7 Rules

Cole's E7 home rule for Pathfinder 2e: characters stop leveling at 7th level, and XP past the cap is spent like currency on feats.

- **E7 Feats compendium:** Veteran, Exceptional and Legendary Hero; Something of an Expert; Ability Training and Advancement; Expanded Spell Knowledge and Caster Stamina; the Expert, Master and Apex Spellcasting line; Veteran Class Feature; Legendary Training.
- **E7 Feats tab** in the compendium browser (off until the GM turns on "Show the E7 Feats tab" in the module settings): every feat a capped character can buy, priced in XP. Filter to E7 feats, sort by XP, and buy with each feat's **Buy with XP** button.
- **Buy with XP** takes the XP from the selected character (or your assigned one), adds the feat, and posts a chat card. It checks the XP, the level cap, the access feats (Veteran Hero to 10th, Exceptional Hero to 15th, a Legendary Hero selection per feat of 16th level or higher above the cap) and how many times a feat can be taken. A GM can override.
- **Purchases are settled by the GM.** After you confirm, the active GM's client checks the character again (XP, price, the rules) and adds the feat before taking the XP. If anything changed or a step fails, nothing is spent and no card is posted. Purchases for one character go one at a time, so two people can't spend the same XP. With no GM logged in, the buyer's own client settles it the same way. A GM override covers only what the dialog showed. If a purchase is interrupted after the feat is added (a reload or a closed client), the GMs are told privately which feat to check — at the next start, or once a minute has passed — with what the XP was, so they can check before charging. An alert that can't be posted is tried again at the next start. A purchase whose chat receipt can't be posted still stands, and the buyer is told.

Prices follow *E7 XP Costs — Draft v2*. The GM can change them in the module settings (JSON) along with the strong-feat list.

Build the compendium before using a git checkout in Foundry: `npm install && npm run build` (packs/e7-feats is built, not tracked, so Foundry rewriting it never blocks a pull). Releases build it themselves.
