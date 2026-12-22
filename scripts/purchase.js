// Buying feats with XP. The Buy with XP button asks the player to confirm, then the purchase is settled in one place: by the active GM
// (asked over the module's socket), or by the buyer's own client when no GM is logged in. Settling reads the character again, checks
// the price and every rule against what it finds then, adds the feat, and only then takes the XP; if either step fails, nothing is
// spent and no chat card is posted. Purchases for one character are settled one at a time, so two buyers can't spend the same XP.
import { MODULE_ID, accessBand, cap, featPrice } from "./prices.js";

export const sluggify = (name) => game.pf2e?.system?.sluggify?.(name) ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const esc = (text) => foundry.utils?.escapeHTML?.(String(text)) ?? String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CHANNEL = `module.${MODULE_ID}`;
const ANSWER_MS = 20000;

// The buyer: a selected token's character, else the user's own character.
function buyer() {
    const selected = canvas?.tokens?.controlled?.map((t) => t.actor).filter((a) => a?.type === "character") ?? [];
    return selected[0] ?? (game.user.character?.type === "character" ? game.user.character : null);
}

// Every feat name in the loaded compendiums (from the browser's packs), lower-case: to tell a prerequisite that names a feat.
let featNames = null;
function knownFeatNames() {
    if (featNames) return featNames;
    featNames = new Set();
    for (const pack of game.packs.filter((p) => p.documentName === "Item")) for (const e of pack.index) if (e.type === "feat") featNames.add(e.name.toLowerCase());
    return featNames;
}

// The categories the access bands gate (featPrice prices these; class features and the rest aren't bought).
const GATED = new Set(["class", "skill", "general", "ancestry"]);

const e7Definition = (item) => (item?.flags?.[MODULE_ID]?.xp != null ? item.flags[MODULE_ID] : null);

// A feat's price and what's in the way of buying it, for this actor.
export function priceOf(item, actor) {
    // (E7 closeout: an E7 feat is one with its own XP price; a purchase record alone — an ordinary feat copied from a sheet — isn't.)
    const flags = e7Definition(item);
    const level = item.system.level?.value ?? 0;
    const slug = item.slug ?? sluggify(item.name);
    const xp = flags?.xp ?? featPrice({ category: item.system.category, level, slug });
    // (Each problem has a stable code beside its words: a GM override is checked against the codes, so a wording change or a new XP total
    // for the same shortfall doesn't refuse it.)
    const problems = [];
    const codes = [];
    const problem = (code, words) => { codes.push(code); problems.push(words); };
    if (xp == null) return { xp, problems: ["this feat can't be bought with XP"], codes: ["no-price"] };
    if (!actor) return { xp, problems, codes };
    const feats = actor.itemTypes.feat;
    const owns = (s) => feats.filter((f) => f.slug === s).length;
    const have = actor.system.details.xp.value;
    if (game.settings.get(MODULE_ID, "requireCap") && actor.level < cap()) problem("below-cap", `${actor.name} is below the level cap (${cap()})`);
    if (have < xp) problem("xp", `${actor.name} has ${have} XP, needs ${xp}`);
    const max = item.system.maxTakable ?? 1;
    if (owns(slug) >= max) problem("owned", max === 1 ? `${actor.name} already has ${item.name}` : `${actor.name} already has ${item.name} ${max} times`);
    for (const required of flags?.requires ?? []) if (!owns(required)) problem(`requires:${required}`, `needs ${required.replace(/-/g, " ")}`);
    // E7 balance rule (2026-11-12): a character benefits from only one Resiliency archetype feat (their HP-per-level limits are waived).
    if (/-resiliency$/.test(slug)) {
        const other = feats.find((f) => /-resiliency$/.test(f.slug ?? ""));
        if (other) problem("resiliency", `${actor.name} already has a Resiliency feat (${other.name}); E7 allows only one`);
    }
    // A class feat is for its class (an archetype feat for anyone with the dedication, which its prerequisites name).
    const traits = item.system.traits?.value ?? [];
    const classTraits = traits.filter((t) => t in (CONFIG.PF2E.classTraits ?? {}));
    if (!flags && item.system.category === "class" && !traits.includes("archetype") && classTraits.length && !classTraits.includes(actor.class?.slug)) {
        problem("class", `${item.name} is a ${classTraits.join("/")} feat`);
    }
    // (Re-review 12-22: an ancestry feat is for its ancestry, or a heritage that grants its trait — a versatile heritage, a half-elf's elf feats;
    // the GM can override it.)
    const ancestryTraits = traits.filter((t) => t in (CONFIG.PF2E.ancestryTraits ?? {}));
    if (!flags && item.system.category === "ancestry" && ancestryTraits.length) {
        const own = new Set([...(actor.system?.traits?.value ?? []), actor.ancestry?.slug, actor.heritage?.slug, ...(actor.ancestry?.system?.traits?.value ?? []), ...(actor.heritage?.system?.traits?.value ?? [])].filter(Boolean));
        if (!ancestryTraits.some((t) => own.has(t))) problem("ancestry", `${item.name} is a ${ancestryTraits.join("/")} feat`);
    }
    // (Re-review 12-22: a feat at or below the cap is bought at its level or higher, as one gained by levelling; the access feats open the rest.)
    if (!flags && level <= cap() && level > (actor.level ?? 0)) problem("level", `${item.name} is a ${level}th-level feat and ${actor.name} is level ${actor.level}`);
    // Prerequisites that name a feat: the character must have it.
    for (const { value } of item.system.prerequisites?.value ?? []) {
        const name = String(value ?? "").trim();
        if (flags || !name || !knownFeatNames().has(name.toLowerCase())) continue;
        if (!feats.some((f) => f.name.toLowerCase() === name.toLowerCase())) problem(`prerequisite:${name.toLowerCase()}`, `needs ${name}`);
    }
    // Access feats: Veteran Hero to 10th, Exceptional Hero to 15th, a Legendary Hero selection for each feat of 16th level or higher.
    const band = flags ? (flags.legendary ? "legendary" : null) : accessBand(level);
    if (band === "veteran" && !owns("veteran-hero")) problem("veteran", "needs Veteran Hero");
    if (band === "exceptional" && !owns("exceptional-hero")) problem("exceptional", "needs Exceptional Hero");
    if (band === "legendary") {
        // (Suite review 12-20: every feat the gate asked a selection for uses one — a 16th-level skill, general or ancestry feat too, as the
        // gate below applies to them — so one selection can't open a second 16+ feat of another category.)
        // (E7 closeout: only what the gate itself asked a selection for — an ordinary feat at or below the cap, 16th or 17th under a high cap,
        // uses none.)
        const used = feats.filter((f) => (e7Definition(f) ? Boolean(e7Definition(f).legendary) : GATED.has(f.system.category) && accessBand(f.system.level?.value ?? 0) === "legendary")).length;
        if (owns("legendary-hero") <= used) problem("legendary", "needs an unused Legendary Hero selection");
    }
    return { xp, problems, codes };
}

// One purchase at a time per character, on the client that settles them.
const queues = new Map();
export function serial(key, task) {
    const run = (queues.get(key) ?? Promise.resolve()).then(task);
    const tail = run.catch(() => {});
    queues.set(key, tail);
    tail.then(() => queues.get(key) === tail && queues.delete(key));
    return run;
}

const refused = (message) => ({ ok: false, message });

// Settle a confirmed purchase against the character as it is now. `allowed` lists the problem codes a GM saw and overrode in the dialog;
// anything new since then (another problem, the feat already taken, a changed price) stops the purchase, and nothing is spent.
const featOn = (actor, id) => Boolean(actor.items?.get?.(id) ?? actor.itemTypes?.feat?.some((feat) => feat.id === id));
async function unwind(actor, created) {
    const ids = created.map((item) => item.id);
    try {
        await actor.deleteEmbeddedDocuments("Item", ids);
    } catch (error) {
        console.error(`${MODULE_ID} | removing an unpaid feat`, error);
    }
    return ids.every((id) => !featOn(actor, id));
}
export async function settle({ actorUuid, uuid, xp, allowed = [], userId }) {
    const user = game.users.get(userId);
    if (!user) return refused("E7 Rules: unknown buyer.");
    if (!user.isGM && !game.settings.get(MODULE_ID, "showTab")) return refused("The GM hasn't turned on E7 XP spending.");
    const actor = await fromUuid(actorUuid);
    if (actor?.type !== "character") return refused("E7 Rules: couldn't find that character.");
    if (!actor.testUserPermission(user, "OWNER")) return refused(`${user.name} doesn't own ${actor.name}.`);
    // (Re-review 12-22: only a compendium's feat is bought — not one a player made in the world or on a sheet.)
    if (typeof uuid !== "string" || /^(?:Actor|Item|Scene|Token)\./.test(uuid)) return refused("E7 Rules: only a compendium's feat can be bought with XP.");
    const item = await fromUuid(uuid);
    if (!item) return refused("E7 Rules: couldn't find that feat.");
    const fresh = priceOf(item, actor);
    if (fresh.xp == null) return refused(`${item.name} can't be bought with XP.`);
    if (fresh.xp !== xp) return refused(`${item.name} now costs ${fresh.xp} XP, not ${xp}. Nothing was spent; try again.`);
    const unseen = fresh.problems.filter((_, index) => !user.isGM || !allowed.includes(fresh.codes[index]));
    if (unseen.length) return refused(`Can't buy ${item.name}: ${unseen.join("; ")}. Nothing was spent.`);
    const overridden = fresh.problems.length > 0;

    const before = actor.system.details.xp.value;
    const source = item.toObject();
    source._stats = { ...(source._stats ?? {}), compendiumSource: uuid };
    // (Suite review 12-20, reload: the feat carries its purchase while it's being paid for — "settling" until the XP is taken — so a feat left
    // half-bought by a reload or a closed client is found and named to the GMs at the next start.)
    const mark = { state: "settling", xp, by: user.id, at: Date.now(), start: before };
    source.flags = { ...(source.flags ?? {}), [MODULE_ID]: { ...(source.flags?.[MODULE_ID] ?? {}), purchase: mark } };
    let created;
    try {
        created = await actor.createEmbeddedDocuments("Item", [source]);
    } catch (error) {
        return refused(`Couldn't add ${item.name} to ${actor.name} (${error.message}). Nothing was spent.`);
    }
    if (!created?.length) return refused(`Couldn't add ${item.name} to ${actor.name} (another module stopped it). Nothing was spent.`);
    const removed = (why) => `${why} ${item.name} was taken off again; nothing was spent.`;
    const stuck = (why) => `${why} ${item.name} couldn't be taken off again: remove it from ${actor.name}'s sheet by hand. No XP was spent.`;
    // (Adding a feat can wait on its own prompts, a choice of skill: the XP is read again just before it's taken, so an award or a spend
    // in the meantime is kept, and a purchase it can no longer pay for is undone.)
    const have = actor.system.details.xp.value;
    if (have < xp && !(user.isGM && allowed.includes("xp"))) {
        const why = `${actor.name}'s XP changed to ${have} while ${item.name} was being added, and it costs ${xp}.`;
        return refused((await unwind(actor, created)) ? removed(why) : stuck(why));
    }
    const after = Math.max(0, have - xp);
    let failure = null;
    try {
        await actor.update({ "system.details.xp.value": after });
    } catch (error) {
        failure = error.message;
    }
    // (What the sheet says now, not what update() returned or whether it threw: another module can stop or change the write and still return
    // the actor, or throw after the write landed (Astra's batch-3 review). Unpaid: undone. Paid in full: bought. Anything between: kept, and
    // the GMs told. A GM's override to 0 from 0 is a balance that rightly didn't move.)
    const now = actor.system.details.xp.value;
    if (failure) console.error(`${MODULE_ID} | XP write for ${item.name}: ${failure}; the sheet shows ${now}`);
    if (now === have && after !== have) {
        const why = `Couldn't take ${actor.name}'s XP (${failure ?? "the change didn't happen"}).`;
        return refused((await unwind(actor, created)) ? removed(why) : stuck(why));
    }
    if (now !== after) {
        // (It moved, but not to what was asked: keep the feat, and tell the GMs what the sheet shows so they can set it right.)
        const note = `${actor.name}'s XP should be ${after} after buying ${item.name} (${have} − ${xp}), but the sheet shows ${now}. Check it and set it right.`;
        let alerted = false;
        try {
            alerted = Boolean(await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), whisper: ChatMessage.getWhisperRecipients("GM").map((gm) => gm.id), content: `<p><strong>E7 Rules:</strong> ${esc(note)}</p>` }));
        } catch (error) {
            console.error(`${MODULE_ID} | reconcile card`, error);
        }
        // (E7 closeout: an alert that didn't reach the GMs is kept to send at the next start.)
        await markPurchase(created, { ...mark, state: "check", before: have, after, shown: now, alerted });
        return { ok: false, kept: true, message: `${item.name} was added, but ${note}${alerted ? "" : " The GMs couldn't be told yet; they will be at the next start."}` };
    }
    const recorded = await markPurchase(created, { ...mark, state: "paid", before: have, after });
    const moved = have !== before ? ` (it was ${before} when the purchase began)` : "";
    const override = overridden ? `<p><em>GM override:</em> ${esc(fresh.problems.join("; "))}.</p>` : "";
    // (E7 closeout: what was taken, and the price beside it when a GM's override took less.)
    const taken = have - after;
    const priced = taken !== xp ? ` (price ${xp} XP)` : "";
    // (Suite review 12-20: a receipt that can't be posted doesn't undo a purchase that's done — the buyer is told the purchase stands.)
    let receipt = true;
    try {
        receipt = Boolean(await ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor }),
            content: `<p><strong>${esc(actor.name)}</strong> spent <strong>${taken} XP</strong> on @UUID[${uuid}]{${esc(item.name)}}${priced}.</p><p>XP: ${have} → ${after}${moved}</p>${override}`
        }));
    } catch (error) {
        console.error(`${MODULE_ID} | purchase card`, error);
        receipt = false;
    }
    const record = recorded ? "" : ` Its purchase record couldn't be saved, so the GMs may be asked about it at the next start — it is paid.`;
    if (!recorded) console.warn(`${MODULE_ID} | ${item.name}: paid ${have} → ${after}, but its purchase record still says settling`);
    return { ok: true, receipt, recorded, message: `${actor.name} bought ${item.name} for ${taken} XP${priced} (${have} → ${after}).${receipt ? "" : " The purchase stands, but its chat receipt couldn't be posted."}${record}` };
}

// (E7 closeout: true only when each feat shows the new record afterwards — a veto or a throw leaves the old one, and the caller says so.)
async function markPurchase(created, purchase) {
    try {
        for (const feat of created) await feat.update?.({ [`flags.${MODULE_ID}.purchase`]: purchase });
    } catch (error) {
        console.error(`${MODULE_ID} | marking a purchase ${purchase.state}`, error);
    }
    return created.every((feat) => feat.flags?.[MODULE_ID]?.purchase?.state === purchase.state);
}

// (Suite review 12-20 and E7 closeout, reload: at the active GM's start, each feat whose purchase is still "settling" a minute after it began —
// a reload or closed client between adding it and taking its XP, an undo that couldn't remove it, or a paid purchase whose record couldn't
// be saved — and each "check" whose alert didn't reach the GMs, named to the GMs privately. Only a delivered alert marks them reported; a
// purchase still inside its minute is looked at again once the minute is up.)
const GRACE = 60000;
let rescan = null;
let rescanDue = 0;
export async function checkUnsettled({ actors = game.actors ?? [], now = Date.now(), schedule = setTimeout } = {}) {
    if (!(game.users?.activeGM?.isSelf || game.users?.activeGM?.id === game.user?.id)) return [];
    const found = [];
    let soonest = null;
    for (const actor of actors) {
        if (actor?.type !== "character") continue;
        for (const feat of actor.itemTypes?.feat ?? []) {
            const purchase = feat.flags?.[MODULE_ID]?.purchase;
            if (purchase?.state === "check" && purchase.alerted === false) found.push({ actor, feat, purchase });
            else if (purchase?.state === "settling") {
                const due = (purchase.at ?? 0) + GRACE;
                if (now >= due) found.push({ actor, feat, purchase });
                else soonest = Math.min(soonest ?? due, due);
            }
        }
    }
    if (soonest != null && (!rescan || rescanDue < now)) {
        rescanDue = soonest + 1000;
        rescan = schedule(() => { rescan = null; checkUnsettled({ schedule }).catch((error) => console.error(`${MODULE_ID} | checking purchases`, error)); }, soonest - now + 1000);
    }
    if (!found.length) return found;
    const lines = found.map(({ actor, feat, purchase }) => {
        const who = `${esc(actor.name)}: ${esc(feat.name)}`;
        if (purchase.state === "check") return `${who} — its XP should have gone ${purchase.before} → ${purchase.after} (price ${purchase.xp}), but the sheet showed ${purchase.shown}. Check it and set it right.`;
        const shows = actor.system?.details?.xp?.value;
        return `${who} is on the sheet, but its ${purchase.xp} XP purchase didn't finish recording — it may or may not be paid (XP was ${purchase.start ?? "?"} when it began, ${shows ?? "?"} now). Check the XP and look for its receipt before taking XP or removing the feat.`;
    });
    let delivered = false;
    try {
        delivered = Boolean(await ChatMessage.create({ speaker: { alias: "E7 Rules" }, whisper: ChatMessage.getWhisperRecipients("GM").map((gm) => gm.id), content: `<p><strong>E7 Rules:</strong> purchases to check:</p><ul>${lines.map((line) => `<li>${line}</li>`).join("")}</ul>` }));
    } catch (error) {
        console.error(`${MODULE_ID} | unsettled purchases`, error);
    }
    if (!delivered) return found;
    const unsaved = [];
    // (E7 verify: the feat as it is now — a purchase that finished (paid) or changed (check) while the alert was on its way keeps its newer record.)
    for (const { actor, feat, purchase } of found) {
        const current = typeof actor.items?.get === "function" ? actor.items.get(feat.id) : feat;
        const now = current?.flags?.[MODULE_ID]?.purchase;
        if (now?.state !== purchase.state || now?.at !== purchase.at || (now.state === "check" && now.alerted !== false)) continue;
        if (!(await markPurchase([current], { ...now, state: "reported", was: now.state }))) unsaved.push(feat.name);
    }
    if (unsaved.length) {
        try {
            await ChatMessage.create({ speaker: { alias: "E7 Rules" }, whisper: ChatMessage.getWhisperRecipients("GM").map((gm) => gm.id), content: `<p><strong>E7 Rules:</strong> couldn't record ${esc(unsaved.join(", "))} as checked — this notice may come again at the next start.</p>` });
        } catch (error) {
            console.error(`${MODULE_ID} | unsettled purchases`, error);
        }
    }
    return found;
}

// Settle here when this client is the active GM, or no GM is logged in; otherwise ask the active GM and wait for the answer.
const waiting = new Map();
// (Re-review 12-22: a request still unanswered when the buyer stops waiting keeps that character locked here until its answer comes — or 5
// minutes —, so a second click can't buy a multi-take feat twice while the GM's client is slow.)
const LATE_MS = 300000;
export const unanswered = new Map();
async function request(data) {
    const gm = game.users.activeGM;
    if (gm?.isSelf || gm?.id === game.user.id) return serial(data.actorUuid, () => settle(data));
    if (!gm) {
        // (No GM: this client settles it, which is safe only while no other owner of the character is logged in to buy at the same time.)
        const actor = await fromUuid(data.actorUuid);
        const others = game.users.filter((user) => user.active && user.id !== game.user.id && !user.isGM && actor?.testUserPermission(user, "OWNER"));
        if (others.length) return refused(`No GM is logged in, and ${others.map((user) => user.name).join(", ")} also own${others.length === 1 ? "s" : ""} ${data.actorName}. Ask a GM to log in to buy feats with XP. Nothing was spent.`);
        return serial(data.actorUuid, () => settle(data));
    }
    const id = foundry.utils.randomID();
    const answer = new Promise((resolve) => {
        let late = false;
        const release = () => {
            waiting.delete(id);
            if (unanswered.get(data.actorUuid)?.id === id) unanswered.delete(data.actorUuid);
        };
        const timer = setTimeout(() => {
            late = true;
            unanswered.set(data.actorUuid, { id, name: data.actorName });
            setTimeout(release, LATE_MS);
            resolve(refused(`No answer from ${gm.name} in ${ANSWER_MS / 1000} seconds. ${data.actorName}'s purchase is still waiting for it; check ${data.actorName}'s XP and feats when it comes.`));
        }, ANSWER_MS);
        waiting.set(id, (result) => {
            clearTimeout(timer);
            release();
            if (late) ui.notifications?.[result.ok ? "info" : "warn"]?.(`E7 Rules (the late answer): ${result.message}`);
            else resolve(result);
        });
    });
    game.socket.emit(CHANNEL, { type: "buy", id, ...data });
    return answer;
}

export function registerPurchases() {
    game.socket?.on(CHANNEL, async (data, senderId) => {
        if (data?.type === "result") return data.to === game.user.id && waiting.get(data.id)?.(data);
        if (data?.type !== "buy" || game.users.activeGM?.id !== game.user.id) return;
        // The sender is the buyer: a request can't buy for another user's character. (Re-review 12-22: Foundry always names the sender; a
        // request without one is refused.)
        if (!senderId) return;
        const userId = senderId;
        const result = data.userId !== senderId
            ? refused("E7 Rules: that request didn't come from its buyer.")
            : await serial(data.actorUuid, () => settle({ ...data, userId })).catch((error) => refused(`E7 Rules: ${error.message}. Check the character before trying again.`));
        game.socket.emit(CHANNEL, { type: "result", id: data.id, to: userId, ok: result.ok, receipt: result.receipt, recorded: result.recorded, message: result.message });
    });
}

const open = new Set();
export async function buy(uuid) {
    if (!game.settings.get(MODULE_ID, "showTab")) return ui.notifications.warn("The GM hasn't turned on E7 XP spending yet.");
    const actor = buyer();
    if (!actor) return ui.notifications.warn("Select your character's token, or assign a character to your user, to buy feats with XP.");
    if (!actor.isOwner) return ui.notifications.warn(`You don't own ${actor.name}.`);
    const item = await fromUuid(uuid);
    if (!item) return ui.notifications.error("E7 Rules: couldn't find that feat.");
    const { xp, problems, codes } = priceOf(item, actor);
    if (xp == null) return ui.notifications.warn(`${item.name} can't be bought with XP.`);
    if (problems.length && !game.user.isGM) return ui.notifications.warn(`Can't buy ${item.name}: ${problems.join("; ")}.`);
    if (open.has(actor.uuid)) return ui.notifications.warn(`A purchase for ${actor.name} is already open.`);
    if (unanswered.has(actor.uuid)) return ui.notifications.warn(`${actor.name}'s last purchase is still waiting for the GM's answer. Try again once it comes.`);
    open.add(actor.uuid);
    try {
        const have = actor.system.details.xp.value;
        const prereqs = (item.system.prerequisites?.value ?? []).map((p) => p.value).filter(Boolean);
        const reminder = prereqs.length ? `<p><em>Prerequisites:</em> ${esc(prereqs.join("; "))}</p>` : "";
        const warning = problems.length ? `<p><strong>As GM, you're overriding:</strong> ${esc(problems.join("; "))}.</p>` : "";
        const ok = await foundry.applications.api.DialogV2.confirm({
            window: { title: `Buy with XP: ${actor.name}` },
            content: `<p class="e7-buyer"><img src="${esc(actor.img)}" alt="" style="height:2.5em;vertical-align:middle;border:none"> Buying for <strong>${esc(actor.name)}</strong></p><p>Spend <strong>${xp} XP</strong> on <strong>${esc(item.name)}</strong> for ${esc(actor.name)}?</p><p>${esc(actor.name)} has ${have} XP; ${Math.max(0, have - xp)} left after.</p>${reminder}${warning}`
        });
        if (!ok) return;
        const result = await request({ actorUuid: actor.uuid, actorName: actor.name, uuid, xp, allowed: codes, userId: game.user.id });
        ui.notifications[result.ok && result.receipt !== false && result.recorded !== false ? "info" : "warn"](result.message);
        return result;
    } finally {
        open.delete(actor.uuid);
    }
}
