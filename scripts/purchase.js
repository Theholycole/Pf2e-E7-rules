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

// A feat's price and what's in the way of buying it, for this actor.
export function priceOf(item, actor) {
    const flags = item.flags?.[MODULE_ID] ?? null;
    const level = item.system.level?.value ?? 0;
    const slug = item.slug ?? sluggify(item.name);
    const xp = flags?.xp ?? featPrice({ category: item.system.category, level, slug });
    const problems = [];
    if (xp == null) return { xp, problems: ["this feat can't be bought with XP"] };
    if (!actor) return { xp, problems };
    const feats = actor.itemTypes.feat;
    const owns = (s) => feats.filter((f) => f.slug === s).length;
    const have = actor.system.details.xp.value;
    if (game.settings.get(MODULE_ID, "requireCap") && actor.level < cap()) problems.push(`${actor.name} is below the level cap (${cap()})`);
    if (have < xp) problems.push(`${actor.name} has ${have} XP, needs ${xp}`);
    const max = item.system.maxTakable ?? 1;
    if (owns(slug) >= max) problems.push(max === 1 ? `${actor.name} already has ${item.name}` : `${actor.name} already has ${item.name} ${max} times`);
    for (const required of flags?.requires ?? []) if (!owns(required)) problems.push(`needs ${required.replace(/-/g, " ")}`);
    // E7 balance rule (2026-11-12): a character benefits from only one Resiliency archetype feat (their HP-per-level limits are waived).
    if (/-resiliency$/.test(slug)) {
        const other = feats.find((f) => /-resiliency$/.test(f.slug ?? ""));
        if (other) problems.push(`${actor.name} already has a Resiliency feat (${other.name}); E7 allows only one`);
    }
    // A class feat is for its class (an archetype feat for anyone with the dedication, which its prerequisites name).
    const traits = item.system.traits?.value ?? [];
    const classTraits = traits.filter((t) => t in (CONFIG.PF2E.classTraits ?? {}));
    if (!flags && item.system.category === "class" && !traits.includes("archetype") && classTraits.length && !classTraits.includes(actor.class?.slug)) {
        problems.push(`${item.name} is a ${classTraits.join("/")} feat`);
    }
    // Prerequisites that name a feat: the character must have it.
    for (const { value } of item.system.prerequisites?.value ?? []) {
        const name = String(value ?? "").trim();
        if (flags || !name || !knownFeatNames().has(name.toLowerCase())) continue;
        if (!feats.some((f) => f.name.toLowerCase() === name.toLowerCase())) problems.push(`needs ${name}`);
    }
    // Access feats: Veteran Hero to 10th, Exceptional Hero to 15th, a Legendary Hero selection for each feat of 16th level or higher.
    const band = flags ? (flags.legendary ? "legendary" : null) : accessBand(level);
    if (band === "veteran" && !owns("veteran-hero")) problems.push("needs Veteran Hero");
    if (band === "exceptional" && !owns("exceptional-hero")) problems.push("needs Exceptional Hero");
    if (band === "legendary") {
        const used = feats.filter((f) => f.flags?.[MODULE_ID]?.legendary || (!f.flags?.[MODULE_ID] && (f.system.level?.value ?? 0) >= 16 && f.system.category === "class")).length;
        if (owns("legendary-hero") <= used) problems.push("needs an unused Legendary Hero selection");
    }
    return { xp, problems };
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

// Settle a confirmed purchase against the character as it is now. `allowed` lists the problems a GM saw and overrode in the dialog;
// anything new since then (more XP needed, the feat already taken, a changed price) stops the purchase, and nothing is spent.
export async function settle({ actorUuid, uuid, xp, allowed = [], userId }) {
    const user = game.users.get(userId);
    if (!user) return refused("E7 Rules: unknown buyer.");
    if (!user.isGM && !game.settings.get(MODULE_ID, "showTab")) return refused("The GM hasn't turned on E7 XP spending.");
    const actor = await fromUuid(actorUuid);
    if (actor?.type !== "character") return refused("E7 Rules: couldn't find that character.");
    if (!actor.testUserPermission(user, "OWNER")) return refused(`${user.name} doesn't own ${actor.name}.`);
    const item = await fromUuid(uuid);
    if (!item) return refused("E7 Rules: couldn't find that feat.");
    const fresh = priceOf(item, actor);
    if (fresh.xp == null) return refused(`${item.name} can't be bought with XP.`);
    if (fresh.xp !== xp) return refused(`${item.name} now costs ${fresh.xp} XP, not ${xp}. Nothing was spent; try again.`);
    const unseen = user.isGM ? fresh.problems.filter((p) => !allowed.includes(p)) : fresh.problems;
    if (unseen.length) return refused(`Can't buy ${item.name}: ${unseen.join("; ")}. Nothing was spent.`);

    const before = actor.system.details.xp.value;
    const after = Math.max(0, before - xp);
    const source = item.toObject();
    source._stats = { ...(source._stats ?? {}), compendiumSource: uuid };
    let created;
    try {
        created = await actor.createEmbeddedDocuments("Item", [source]);
    } catch (error) {
        return refused(`Couldn't add ${item.name} to ${actor.name} (${error.message}). Nothing was spent.`);
    }
    if (!created?.length) return refused(`Couldn't add ${item.name} to ${actor.name} (another module stopped it). Nothing was spent.`);
    let failure = null;
    try {
        await actor.update({ "system.details.xp.value": after });
    } catch (error) {
        failure = error.message;
    }
    if (failure || actor.system.details.xp.value !== after) {
        try {
            await actor.deleteEmbeddedDocuments("Item", created.map((i) => i.id));
        } catch (error) {
            return refused(`Couldn't take ${actor.name}'s XP (${failure ?? "the change was stopped"}), and couldn't remove ${item.name} again (${error.message}). Remove it from the sheet by hand.`);
        }
        return refused(`Couldn't take ${actor.name}'s XP (${failure ?? "the change was stopped"}). ${item.name} was not added; nothing was spent.`);
    }
    const override = fresh.problems.length ? `<p><em>GM override:</em> ${esc(fresh.problems.join("; "))}.</p>` : "";
    try {
        await ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor }),
            content: `<p><strong>${esc(actor.name)}</strong> spent <strong>${xp} XP</strong> on @UUID[${uuid}]{${esc(item.name)}}.</p><p>XP: ${before} → ${after}</p>${override}`
        });
    } catch (error) {
        console.error(`${MODULE_ID} | purchase card`, error);
    }
    return { ok: true, message: `${actor.name} bought ${item.name} for ${xp} XP (${before} → ${after}).` };
}

// Settle here when this client is the active GM, or no GM is logged in; otherwise ask the active GM and wait for the answer.
const waiting = new Map();
async function request(data) {
    const gm = game.users.activeGM;
    if (!gm || gm.isSelf || gm.id === game.user.id) return serial(data.actorUuid, () => settle(data));
    const id = foundry.utils.randomID();
    const answer = new Promise((resolve) => {
        const timer = setTimeout(() => {
            waiting.delete(id);
            resolve(refused(`No answer from ${gm.name} in ${ANSWER_MS / 1000} seconds. Check ${data.actorName}'s XP and feats before trying again.`));
        }, ANSWER_MS);
        waiting.set(id, (result) => {
            clearTimeout(timer);
            waiting.delete(id);
            resolve(result);
        });
    });
    game.socket.emit(CHANNEL, { type: "buy", id, ...data });
    return answer;
}

export function registerPurchases() {
    game.socket?.on(CHANNEL, async (data, senderId) => {
        if (data?.type === "result") return data.to === game.user.id && waiting.get(data.id)?.(data);
        if (data?.type !== "buy" || game.users.activeGM?.id !== game.user.id) return;
        // The sender is the buyer: a request can't buy for another user's character.
        const userId = senderId ?? data.userId;
        const result = senderId && data.userId !== senderId
            ? refused("E7 Rules: that request didn't come from its buyer.")
            : await serial(data.actorUuid, () => settle({ ...data, userId })).catch((error) => refused(`E7 Rules: ${error.message}. Check the character before trying again.`));
        game.socket.emit(CHANNEL, { type: "result", id: data.id, to: userId, ok: result.ok, message: result.message });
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
    const { xp, problems } = priceOf(item, actor);
    if (xp == null) return ui.notifications.warn(`${item.name} can't be bought with XP.`);
    if (problems.length && !game.user.isGM) return ui.notifications.warn(`Can't buy ${item.name}: ${problems.join("; ")}.`);
    if (open.has(actor.uuid)) return ui.notifications.warn(`A purchase for ${actor.name} is already open.`);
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
        const result = await request({ actorUuid: actor.uuid, actorName: actor.name, uuid, xp, allowed: problems, userId: game.user.id });
        ui.notifications[result.ok ? "info" : "warn"](result.message);
        return result;
    } finally {
        open.delete(actor.uuid);
    }
}
