# Review log

## 12-20: Buy with XP (Astra, suite review batch 1)
- **Found:** the buy flow took the XP before adding the feat, and from the value read before the dialog. A refused or empty feat creation lost the XP (and an empty one still posted a receipt). XP awarded while the dialog was open was overwritten. Two dialogs bought two feats for one price.
- **Fix:** scripts/purchase.js settles each confirmed purchase on the active GM (socket; the sender id is the buyer), one at a time per character. It re-reads the character, re-checks the price and every rule, adds the feat first and takes the XP from the fresh value. If the XP write fails, it removes the feat again. The card is posted only after both writes, and it names any GM override. A GM override covers only the problems the dialog showed.
- **Lesson:** a purchase needs fresh state at the moment of writing, a single writer, and write order chosen so a failure leaves nothing half-done. Tests have to cover refused writes and overlap, not just the happy path.

## 12-20: Buy with XP, review 2 (Astra)
- **Found:** XP that changed while the feat was being added (a choice prompt can wait) was overwritten: 500 − 300 always ended at 200. A rollback that another module cancelled still said "nothing was added". With no GM logged in, two owners on two clients each settled on their own.
- **Fix:** the XP is read again just before it's taken. An award in the meantime is kept. If the purchase can no longer be paid for, the feat is taken off, and its removal is verified by id. If it can't be removed, the message says so and asks for removal by hand. With no GM logged in and another owner online, the purchase is refused. GM overrides compare stable problem codes, not their wording.
- **Lesson:** the "fresh read" has to be immediately before the write it guards, not before the earlier async steps. And verify an undo by checking the result, not by trusting the call.

## 12-20: batch 2 review (Astra)
- **Found:** settle trusted a truthy actor.update() result. An update that returned the actor without changing XP still granted the feat for free (500 → 500, or 600 after an award).
- **Fix:** the sheet's balance is read after the write. If it's unchanged when a change was due, the feat is unwound (and the removal verified) and no card is posted. If it lands on another number, the feat stays and the GMs get a whisper with the expected and observed balance. A GM override at 0 XP (0 → 0) still stands.
- **Lesson:** verify the document's state, never the call's return value.

## 12-20: whole-module pass (suite review, E7 first)
- **Found:** access bands gate every priced category, but a Legendary Hero selection was used up only by 16th+ class feats, so one selection opened any number of 16th+ skill, general or ancestry feats. A receipt that failed to post left a completed purchase looking like a plain success (or failure, to the buyer). A reload between adding the feat and taking its XP left a free feat with no trace.
- **Fix:** every non-E7 feat of 16th level or higher in a gated category uses a selection. A purchase whose receipt can't be posted still returns ok, with receipt false, and the buyer gets a warning that it stands. Each bought feat carries its purchase: "settling" while being paid, then "paid" with the before and after XP, or "check" when the sheet showed another number. At the active GM's start, a feat still settling after a minute is whispered to the GMs once and marked reported.
- **Lesson:** a gate and the count that consumes it have to read the same set. Record a multi-step write on the document itself, so a crash between the steps can be found later.

## 12-20: E7 closeout (Astra)
- **Found:** a vetoed or thrown write of the "paid" record left the purchase marked settling, and the later alert told the GM to take the XP, which would charge twice. A vetoed alert still marked the purchase reported. A vetoed reconcile whisper ("check") was never sent again. A reload inside the purchase's first minute was never looked at again. Under caps of 16 or 17, an ordinary 16th-level feat that needed no selection still used one. An ordinary feat copied with only a purchase record counted as an E7 feat and skipped its checks. An override receipt said the full price was spent.
- **Fix:** record writes are read back. A paid purchase whose record didn't save says so, and the alert says payment is uncertain, with the starting and current XP: check before charging. Only a delivered alert marks a purchase reported (the old state is kept as `was`). An undelivered check alert is kept with `alerted: false`, and the next start resends it. A failed reported mark says the notice may recur. Fresh settling purchases are rescanned after their minute, rechecking the active GM and the state. A selection is used only where accessBand says legendary. An E7 feat is one with its own XP price. Receipts show what was taken, with the price beside it.
- **Lesson:** a recovery record is itself a write that can fail, so read it back, and word recovery advice for the case where you don't know.
