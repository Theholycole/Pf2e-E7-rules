# Review log

## 12-20: Buy with XP (Astra, suite review batch 1)
- **Found:** the buy flow took the XP before adding the feat, and from the value read before the dialog. A refused or empty feat creation lost the XP (and an empty one still posted a receipt). XP awarded while the dialog was open was overwritten. Two dialogs bought two feats for one price.
- **Fix:** scripts/purchase.js settles each confirmed purchase on the active GM (socket; the sender id is the buyer), one at a time per character. It re-reads the character, re-checks the price and every rule, adds the feat first and takes the XP from the fresh value. If the XP write fails, it removes the feat again. The card is posted only after both writes, and it names any GM override. A GM override covers only the problems the dialog showed.
- **Lesson:** a purchase needs fresh state at the moment of writing, a single writer, and write order chosen so a failure leaves nothing half-done. Tests have to cover refused writes and overlap, not just the happy path.
