# Review log

## 12-20: Buy with XP (Astra, suite review batch 1)
- **Found:** the buy flow took the XP before adding the feat, and from the value read before the dialog. A refused or empty feat creation lost the XP (and an empty one still posted a receipt). XP awarded while the dialog was open was overwritten. Two dialogs bought two feats for one price.
- **Fix:** scripts/purchase.js settles each confirmed purchase on the active GM (socket; the sender id is the buyer), one at a time per character. It re-reads the character, re-checks the price and every rule, adds the feat first and takes the XP from the fresh value. If the XP write fails, it removes the feat again. The card is posted only after both writes, and it names any GM override. A GM override covers only the problems the dialog showed.
- **Lesson:** a purchase needs fresh state at the moment of writing, a single writer, and write order chosen so a failure leaves nothing half-done. Tests have to cover refused writes and overlap, not just the happy path.

## 12-20: Buy with XP, review 2 (Astra)
- **Found:** XP that changed while the feat was being added (a choice prompt can wait) was overwritten: 500 − 300 always ended at 200. A rollback that another module cancelled still said "nothing was added". With no GM logged in, two owners on two clients each settled on their own.
- **Fix:** the XP is read again just before it's taken. An award in the meantime is kept. If the purchase can no longer be paid for, the feat is taken off, and its removal is verified by id. If it can't be removed, the message says so and asks for removal by hand. With no GM logged in and another owner online, the purchase is refused. GM overrides compare stable problem codes, not their wording.
- **Lesson:** the "fresh read" has to be immediately before the write it guards, not before the earlier async steps. And verify an undo by checking the result, not by trusting the call.
