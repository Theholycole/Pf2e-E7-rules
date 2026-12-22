// E7 rules (suite review 12-20): the level cap, access bands and Legendary Hero selections, eligibility, GM overrides, receipts and the reload
// check — with Foundry mocked.
import test from "node:test";
import assert from "node:assert/strict";

const MOD = "pf2e-e7-rules";
const hooks = {};
const settings = { showTab: true, requireCap: true, capLevel: 7, gmCanExceed: true, prices: "", strongList: "certain-strike" };
const notes = [];
const getProperty = (object, path) => path.split(".").reduce((at, key) => at?.[key], object);
const setProperty = (object, path, value) => { const keys = path.split("."); keys.slice(0, -1).reduce((at, key) => (at[key] ??= {}), object)[keys.at(-1)] = value; };
globalThis.Hooks = { on: (name, fn) => (hooks[name] = fn), once: (name, fn) => (hooks[`once:${name}`] = fn) };
globalThis.CONFIG = { PF2E: { classTraits: { fighter: "Fighter", wizard: "Wizard" } } };
globalThis.canvas = { tokens: { controlled: [] } };
globalThis.ui = { notifications: { warn: (m) => notes.push(["warn", m]), error: (m) => notes.push(["error", m]), info: (m) => notes.push(["info", m]) } };
globalThis.foundry = { utils: { getProperty, setProperty, randomID: () => "r", escapeHTML: (s) => s }, applications: { api: { DialogV2: { confirm: async () => true } } } };
const gm = { id: "gm", name: "GM", isGM: true, isSelf: true, active: true };
const player = { id: "p", name: "Player", isGM: false, isSelf: true, active: true };
globalThis.game = { user: player, users: Object.assign([gm, player], { get: (id) => [gm, player].find((u) => u.id === id), activeGM: null }), settings: { get: (_, key) => settings[key] }, packs: [{ documentName: "Item", index: [{ type: "feat", name: "Power Attack" }] }], socket: { emit() {}, on() {} } };
const cards = [];
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async (m) => { cards.push(m); return m; }, getWhisperRecipients: () => [gm] };
await import("../scripts/main.js");
const { priceOf, settle, checkUnsettled, buy } = await import("../scripts/purchase.js");

const feat = (name, { level = 1, category = "class", traits = [], xp, legendary, requires, prerequisites = [], max } = {}) => {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const flags = xp != null ? { [MOD]: { xp, ...(legendary ? { legendary: true } : {}), ...(requires ? { requires } : {}) } } : {};
    return { name, slug, flags, system: { level: { value: level }, category, traits: { value: traits }, prerequisites: { value: prerequisites.map((value) => ({ value })) }, maxTakable: max }, toObject() { return structuredClone({ name, slug, flags, system: this.system }); } };
};
function hero({ xp = 5000, level = 7, cls = "fighter", owned = [] } = {}) {
    const feats = owned.map((f, i) => ({ ...f, id: `o${i}` }));
    const state = { xp, level };
    const actor = {
        uuid: "Actor.hero", type: "character", name: "Hero", img: "", isOwner: true, class: { slug: cls }, itemTypes: { feat: feats },
        get level() { return state.level; },
        system: { details: { xp: { get value() { return state.xp; } } } },
        testUserPermission: () => true,
        async createEmbeddedDocuments(_, rows) { const made = rows.map((r, i) => ({ ...r, id: `n${feats.length + i}`, async update(change) { for (const [k, v] of Object.entries(change)) setProperty(this, k, v); } })); feats.push(...made); return made; },
        async update(change) { state.xp = change["system.details.xp.value"]; return actor; },
        async deleteEmbeddedDocuments(_, ids) { for (const id of ids) feats.splice(feats.findIndex((f) => f.id === id), 1); return ids; }
    };
    return { actor, state, feats };
}
const codes = (item, actor) => priceOf(item, actor).codes;

test("level cap: a player can't raise a character past the cap; lowering, at the cap, and a GM (when allowed) can", () => {
    const pre = hooks.preUpdateActor;
    const actor = { type: "character", name: "Hero", level: 7 };
    for (const [user, exceed, from, to, expected] of [[player, true, 7, 8, 7], [player, true, 5, 9, 7], [gm, true, 7, 9, 9], [gm, false, 7, 9, 7], [player, true, 7, 6, 6], [player, true, 6, 7, 7], [player, true, 9, 10, 9]]) {
        game.user = user;
        settings.gmCanExceed = exceed;
        actor.level = from;
        const changes = { system: { details: { level: { value: to } } } };
        pre(actor, changes);
        assert.equal(changes.system.details.level.value, expected, `${user.name} ${from}→${to} exceed ${exceed}`);
    }
    const npc = { system: { details: { level: { value: 12 } } } };
    pre({ type: "npc", level: 7 }, npc);
    assert.equal(npc.system.details.level.value, 12);
    game.user = player;
    settings.gmCanExceed = true;
});

test("access bands: Veteran Hero to 10th, Exceptional to 15th, a Legendary Hero selection per 16th+ — class and the other priced categories alike", () => {
    const veteran = feat("Veteran Hero", { xp: 250 }), exceptional = feat("Exceptional Hero", { xp: 500 }), legendary = feat("Legendary Hero", { xp: 500, max: 99 });
    const { actor } = hero();
    assert.deepEqual(codes(feat("Big Swing", { level: 8 }), actor), ["veteran"]);
    assert.deepEqual(codes(feat("Odd Skill", { level: 9, category: "skill" }), actor), ["veteran"]);
    assert.deepEqual(codes(feat("Big Swing", { level: 12 }), hero({ owned: [veteran] }).actor), ["exceptional"]);
    assert.deepEqual(codes(feat("Huge Swing", { level: 16 }), hero({ owned: [veteran, exceptional] }).actor), ["legendary"]);
    assert.deepEqual(codes(feat("Huge Swing", { level: 16 }), hero({ owned: [veteran, exceptional, legendary] }).actor), []);
    assert.deepEqual(codes(feat("Big Swing", { level: 7 }), actor), []);
    assert.equal(priceOf(feat("Big Swing", { level: 8 }), actor).xp, 400);
    assert.equal(priceOf(feat("Odd Skill", { level: 16, category: "skill" }), actor).xp, 750);
    assert.equal(priceOf(feat("Certain Strike", { level: 10 }), actor).xp, 700);
});

test("Legendary Hero: each selection opens one 16th+ feat of any category — skill then class, class then skill; E7's own Legendary feats use one too", () => {
    const access = [feat("Veteran Hero", { xp: 250 }), feat("Exceptional Hero", { xp: 500 }), feat("Legendary Hero", { xp: 500, max: 99 })];
    const skill16 = feat("Legendary Skill", { level: 16, category: "skill" }), class16 = feat("Huge Swing", { level: 16 }), master = feat("Master Spellcasting Advancement", { xp: 450, legendary: true });
    for (const [first, second] of [[skill16, class16], [class16, skill16], [master, class16], [class16, master]]) {
        const { actor } = hero({ owned: [...access, first] });
        assert.deepEqual(codes(second, actor), ["legendary"], `${first.name} then ${second.name}`);
        assert.deepEqual(codes(second, hero({ owned: [...access, access[2], first] }).actor), [], `${first.name} then ${second.name}, two selections`);
    }
    // (A 16th-level class feature isn't a bought feat and uses none.)
    assert.deepEqual(codes(class16, hero({ owned: [...access, feat("Feature", { level: 17, category: "classfeature" })] }).actor), []);
});

test("eligibility: below the cap, another class's feat (an archetype's is anyone's), a named prerequisite, repeat caps, one Resiliency feat", () => {
    assert.deepEqual(codes(feat("Swing", { level: 2 }), hero({ level: 6 }).actor), ["below-cap"]);
    settings.requireCap = false;
    assert.deepEqual(codes(feat("Swing", { level: 2 }), hero({ level: 6 }).actor), []);
    settings.requireCap = true;
    assert.deepEqual(codes(feat("Spell Trick", { level: 2, traits: ["wizard"] }), hero().actor), ["class"]);
    assert.deepEqual(codes(feat("Spell Trick", { level: 2, traits: ["wizard", "archetype"] }), hero().actor), []);
    assert.deepEqual(codes(feat("Follow Up", { level: 2, prerequisites: ["Power Attack", "trained in Athletics"] }), hero().actor), ["prerequisite:power attack"]);
    assert.deepEqual(codes(feat("Follow Up", { level: 2, prerequisites: ["Power Attack"] }), hero({ owned: [feat("Power Attack")] }).actor), []);
    const lore = feat("Additional Lore", { category: "skill", max: Infinity });
    assert.deepEqual(codes(lore, hero({ owned: [lore, lore, lore] }).actor), []);
    const fleet = feat("Fleet", { category: "general" });
    assert.deepEqual(codes(fleet, hero({ owned: [fleet] }).actor), ["owned"]);
    const save = feat("Something of an Expert (Saving Throw)", { xp: 250, max: 3 });
    assert.deepEqual(codes(save, hero({ owned: [save, save, save] }).actor), ["owned"]);
    assert.deepEqual(codes(feat("Apex Spellcasting", { xp: 400, legendary: true, requires: ["master-spellcasting-advancement"] }), hero().actor), ["requires:master-spellcasting-advancement", "legendary"]);
    assert.deepEqual(codes(feat("Mountain Resiliency", { level: 4, category: "class", traits: ["archetype"] }), hero({ owned: [feat("Rugged Resiliency")] }).actor), ["resiliency"]);
    assert.deepEqual(codes(feat("Swing", { level: 2 }), hero({ xp: 100 }).actor), ["xp"]);
});

test("override: a GM covers only the codes the dialog showed; a player can't; a new problem refuses with nothing spent", async () => {
    const big = feat("Big Swing", { level: 8 });
    const items = new Map([["Big", big]]);
    globalThis.fromUuid = async (id) => (id === "Actor.hero" ? w.actor : items.get(id));
    let w = hero({ xp: 1000 });
    assert.equal((await settle({ actorUuid: "Actor.hero", uuid: "Big", xp: 400, allowed: ["veteran"], userId: "p" })).ok, false);
    assert.equal(w.state.xp, 1000);
    w = hero({ xp: 300 });
    const refused = await settle({ actorUuid: "Actor.hero", uuid: "Big", xp: 400, allowed: ["veteran"], userId: "gm" });
    assert.match(refused.message, /has 300 XP, needs 400/);
    assert.deepEqual([w.state.xp, w.feats.length], [300, 0]);
    const done = await settle({ actorUuid: "Actor.hero", uuid: "Big", xp: 400, allowed: ["veteran", "xp"], userId: "gm" });
    assert.deepEqual([done.ok, w.state.xp, w.feats.length], [true, 0, 1]);
    assert.match(cards.at(-1).content, /GM override:<\/em> Hero has 300 XP, needs 400; needs Veteran Hero/);
});

test("receipts: a purchase stands when its receipt can't be posted, and says so; the feat records what it was paid", async () => {
    const swing = feat("Swing", { level: 2 });
    const w = hero({ xp: 600 });
    globalThis.fromUuid = async (id) => (id === "Actor.hero" ? w.actor : swing);
    const create = ChatMessage.create;
    for (const fail of [async () => { throw new Error("chat down"); }, async () => null]) {
        ChatMessage.create = fail;
        w.feats.length = 0;
        w.state.xp = 600;
        const r = await settle({ actorUuid: "Actor.hero", uuid: "Swing", xp: 500, allowed: [], userId: "p" });
        assert.deepEqual([r.ok, r.receipt, w.state.xp, w.feats.length], [true, false, 100, 1]);
        assert.match(r.message, /The purchase stands, but its chat receipt couldn't be posted/);
    }
    ChatMessage.create = create;
    w.feats.length = 0;
    w.state.xp = 600;
    const r = await settle({ actorUuid: "Actor.hero", uuid: "Swing", xp: 500, allowed: [], userId: "p" });
    assert.deepEqual([r.ok, r.receipt], [true, true]);
    assert.deepEqual({ ...w.feats[0].flags[MOD].purchase, at: 0 }, { state: "paid", xp: 500, by: "p", at: 0, start: 600, before: 600, after: 100 });
});

test("the buyer is the character the dialog showed, even if the selection changes before it's settled", async () => {
    const swing = feat("Swing", { level: 2 });
    const one = hero({ xp: 600 });
    const other = hero({ xp: 600 });
    other.actor.uuid = "Actor.other";
    globalThis.fromUuid = async (id) => (id === "Actor.hero" ? one.actor : id === "Actor.other" ? other.actor : swing);
    game.user = { ...player, character: one.actor };
    game.users.activeGM = null;
    foundry.applications.api.DialogV2.confirm = async () => { game.user.character = other.actor; return true; };
    const r = await buy("Swing");
    foundry.applications.api.DialogV2.confirm = async () => true;
    game.user = player;
    assert.equal(r.ok, true);
    assert.deepEqual([one.state.xp, one.feats.length, other.state.xp, other.feats.length], [100, 1, 600, 0]);
});

test("reload: a feat left settling (added, XP not taken) is named to the GMs once at the active GM's start", async () => {
    const w = hero();
    const stuck = { ...feat("Swing", { level: 2 }), id: "s", async update(change) { for (const [k, v] of Object.entries(change)) setProperty(this, k, v); } };
    stuck.flags = { [MOD]: { purchase: { state: "settling", xp: 500, by: "p", at: 1000 } } };
    const fresh = { ...feat("Lunge", { level: 2 }), id: "f", flags: { [MOD]: { purchase: { state: "settling", xp: 500, by: "p", at: 100000 } } } };
    w.feats.push(stuck, fresh);
    game.users.activeGM = { id: "gm2", isSelf: false };
    assert.deepEqual(await checkUnsettled({ actors: [w.actor], now: 120000, schedule: () => 1 }), []);
    game.user = gm;
    game.users.activeGM = gm;
    const before = cards.length;
    const found = await checkUnsettled({ actors: [w.actor], now: 120000, schedule: () => 1 });
    assert.deepEqual(found.map((each) => each.feat.name), ["Swing"]);
    assert.equal(cards.length, before + 1);
    assert.deepEqual(cards.at(-1).whisper, ["gm"]);
    assert.match(cards.at(-1).content, /Hero: Swing is on the sheet, but its 500 XP purchase didn't finish recording — it may or may not be paid .*Check the XP and look for its receipt before taking XP or removing the feat/);
    assert.equal(stuck.flags[MOD].purchase.state, "reported");
    assert.deepEqual(await checkUnsettled({ actors: [w.actor], now: 120000, schedule: () => 1 }), []);
    game.user = player;
    game.users.activeGM = null;
});

// (E7 closeout) Records that match the writes, alerts that wait until delivered, a quick reload looked at again, high caps, copied feats, the
// amount an override actually took.
const asGM = () => { game.user = gm; game.users.activeGM = gm; };
const asPlayer = () => { game.user = player; game.users.activeGM = null; };
const markable = (w, veto) => { const create = w.actor.createEmbeddedDocuments; w.actor.createEmbeddedDocuments = async (...args) => { const made = await create(...args); for (const f of made) { const update = f.update; f.update = async (change) => { if (veto === "throw") throw new Error("record veto"); if (veto === "ignore") return f; return update.call(f, change); }; } return made; }; };

test("a paid purchase whose record can't be saved: it stands, says so, and the next start's alert says payment is uncertain — check before charging", async () => {
    for (const veto of ["throw", "ignore"]) {
        const swing = feat("Swing", { level: 2 });
        const w = hero({ xp: 600 });
        markable(w, veto);
        globalThis.fromUuid = async (id) => (id === "Actor.hero" ? w.actor : swing);
        const r = await settle({ actorUuid: "Actor.hero", uuid: "Swing", xp: 500, allowed: [], userId: "p" });
        assert.deepEqual([r.ok, r.recorded, w.state.xp, w.feats.length, w.feats[0].flags[MOD].purchase.state], [true, false, 100, 1, "settling"], veto);
        assert.match(r.message, /purchase record couldn't be saved.*it is paid/);
        asGM();
        const before = cards.length;
        await checkUnsettled({ actors: [w.actor], now: Date.now() + 61000, schedule: () => 1 });
        const alert = cards.slice(before).find((card) => /purchases to check/.test(card.content));
        assert.match(alert.content, /may or may not be paid \(XP was 600 when it began, 100 now\)\. Check the XP and look for its receipt before taking XP/);
        assert.doesNotMatch(alert.content, /take it or remove/);
        // (Its reported mark can't be saved either: the GMs are told the notice may come again.)
        assert.match(cards.at(-1).content, /couldn't record Swing as checked — this notice may come again/);
        assert.equal(cards.length, before + 2);
        asPlayer();
    }
});

test("alerts wait until delivered: a vetoed alert keeps settling (and a vetoed reconcile alert keeps check) for the next start, which sends one; the one after sends none", async () => {
    const swing = feat("Swing", { level: 2 });
    const w = hero({ xp: 600, owned: [] });
    w.actor.update = async () => { w.state.xp = 350; return w.actor; };
    globalThis.fromUuid = async (id) => (id === "Actor.hero" ? w.actor : swing);
    const create = ChatMessage.create;
    ChatMessage.create = async () => null;
    const r = await settle({ actorUuid: "Actor.hero", uuid: "Swing", xp: 500, allowed: [], userId: "p" });
    assert.deepEqual([r.kept, w.feats[0].flags[MOD].purchase.state, w.feats[0].flags[MOD].purchase.alerted], [true, "check", false]);
    assert.match(r.message, /The GMs couldn't be told yet/);
    const stuck = { ...feat("Lunge", { level: 2 }), id: "l", async update(change) { for (const [k, v] of Object.entries(change)) setProperty(this, k, v); } };
    stuck.flags = { [MOD]: { purchase: { state: "settling", xp: 300, by: "p", at: 0, start: 900 } } };
    w.feats.push(stuck);
    asGM();
    await checkUnsettled({ actors: [w.actor], now: 120000, schedule: () => 1 });
    assert.deepEqual(w.feats.map((f) => f.flags[MOD].purchase.state), ["check", "settling"]);
    ChatMessage.create = create;
    const before = cards.length;
    const found = await checkUnsettled({ actors: [w.actor], now: 120000, schedule: () => 1 });
    assert.equal(found.length, 2);
    assert.equal(cards.length, before + 1);
    assert.match(cards.at(-1).content, /should have gone 600 → 100 \(price 500\), but the sheet showed 350/);
    assert.deepEqual(w.feats.map((f) => [f.flags[MOD].purchase.state, f.flags[MOD].purchase.was]), [["reported", "check"], ["reported", "settling"]]);
    assert.deepEqual(await checkUnsettled({ actors: [w.actor], now: 120000, schedule: () => 1 }), []);
    assert.equal(cards.length, before + 1);
    asPlayer();
});

test("a quick reload: a purchase only seconds old is looked at again once its minute is up — reported if still settling, not if it settled", async () => {
    for (const settles of [false, true]) {
        const w = hero();
        const stuck = { ...feat("Swing", { level: 2 }), id: "s", async update(change) { for (const [k, v] of Object.entries(change)) setProperty(this, k, v); } };
        const at = Date.now() - 10000;
        stuck.flags = { [MOD]: { purchase: { state: "settling", xp: 300, by: "p", at, start: 600 } } };
        w.feats.push(stuck);
        asGM();
        let later = null, delay = null;
        const before = cards.length;
        assert.deepEqual(await checkUnsettled({ actors: [w.actor], now: at + 10000, schedule: (fn, ms) => { later = fn; delay = ms; return 1; } }), []);
        assert.equal(cards.length, before);
        assert.ok(delay > 49000 && delay <= 52000, String(delay));
        if (settles) stuck.flags[MOD].purchase.state = "paid";
        globalThis.game.actors = [w.actor];
        const realNow = Date.now;
        Date.now = () => at + 62000;
        try { later(); await new Promise((resolve) => setTimeout(resolve, 10)); } finally { Date.now = realNow; delete globalThis.game.actors; }
        assert.equal(cards.length, before + (settles ? 0 : 1), String(settles));
        assert.equal(stuck.flags[MOD].purchase.state, settles ? "paid" : "reported");
        asPlayer();
    }
});

test("a high cap: an ordinary 16th- or 17th-level feat at or below it needs no selection and uses none", () => {
    const access = [feat("Veteran Hero", { xp: 250 }), feat("Exceptional Hero", { xp: 500 }), feat("Legendary Hero", { xp: 500, max: 99 })];
    const skill16 = feat("Legendary Skill", { level: 16, category: "skill" }), class18 = feat("Huge Swing", { level: 18 });
    for (const capLevel of [16, 17]) {
        settings.capLevel = capLevel;
        const lvl = { xp: 9000, level: capLevel };
        assert.deepEqual(codes(skill16, hero(lvl).actor), [], `cap ${capLevel}`);
        assert.deepEqual(codes(class18, hero({ ...lvl, owned: [...access, skill16] }).actor), [], `cap ${capLevel}`);
    }
    settings.capLevel = 7;
    assert.deepEqual(codes(class18, hero({ owned: [...access, skill16] }).actor), ["legendary"]);
});

test("an ordinary feat copied from a sheet (only a purchase record on it) is still checked for its class, prerequisites and access", () => {
    const copied = feat("Arcane Thing", { level: 16, traits: ["wizard"], prerequisites: ["Power Attack"] });
    copied.flags = { [MOD]: { purchase: { state: "paid", xp: 750 } } };
    assert.deepEqual(codes(copied, hero().actor), ["class", "prerequisite:power attack", "legendary"]);
    assert.equal(priceOf(copied, hero().actor).xp, 750);
});

test("a GM's override that takes less than the price: the receipt and the message say what was taken, with the price beside it", async () => {
    const swing = feat("Swing", { level: 2 });
    const w = hero({ xp: 100 });
    globalThis.fromUuid = async (id) => (id === "Actor.hero" ? w.actor : swing);
    const r = await settle({ actorUuid: "Actor.hero", uuid: "Swing", xp: 500, allowed: ["xp"], userId: "gm" });
    assert.equal(r.ok, true);
    assert.match(cards.at(-1).content, /spent <strong>100 XP<\/strong> on .*\{Swing\} \(price 500 XP\)\./);
    assert.match(r.message, /bought Swing for 100 XP \(price 500 XP\) \(100 → 0\)/);
});

// (E7 verify) A purchase that finishes, is reconciled or is removed while its alert is on the way keeps what happened to it; only the same
// still-outstanding record becomes reported. A remote result carries recorded, and an unrecorded purchase warns even with its receipt.
test("the alert marks only the record it reported: a payment, a reconcile or a removal during delivery keeps its newer state, and the next scan is silent", async () => {
    for (const change of ["paid", "check", "removed", "same"]) {
        const w = hero({ xp: 600 });
        const stuck = { ...feat("Swing", { level: 2 }), id: "s", async update(c) { for (const [k, v] of Object.entries(c)) setProperty(this, k, v); } };
        stuck.flags = { [MOD]: { purchase: { state: "settling", xp: 500, by: "p", at: 0, start: 600 } } };
        w.feats.push(stuck);
        w.actor.items = { get: (id) => w.feats.find((f) => f.id === id) };
        asGM();
        const create = ChatMessage.create;
        ChatMessage.create = async (m) => {
            if (change === "paid") stuck.flags[MOD].purchase = { ...stuck.flags[MOD].purchase, state: "paid", before: 600, after: 100 };
            if (change === "check") stuck.flags[MOD].purchase = { ...stuck.flags[MOD].purchase, state: "check", before: 600, after: 100, shown: 350, alerted: true };
            if (change === "removed") w.feats.splice(w.feats.indexOf(stuck), 1);
            return create(m);
        };
        await checkUnsettled({ actors: [w.actor], now: 120000, schedule: () => 1 });
        ChatMessage.create = create;
        assert.equal(stuck.flags[MOD].purchase.state, { paid: "paid", check: "check", removed: "settling", same: "reported" }[change], change);
        const before = cards.length;
        assert.deepEqual(await checkUnsettled({ actors: [w.actor], now: 120000, schedule: () => 1 }), [], change);
        assert.equal(cards.length, before);
        asPlayer();
    }
});

test("a player's purchase answered over the socket carries recorded; an unrecorded one warns even with its receipt", async () => {
    const w = hero({ xp: 600 });
    let handler;
    const sent = [];
    game.socket = { emit: (_, data) => sent.push(data), on: (_, fn) => { handler = fn; } };
    const { registerPurchases } = await import("../scripts/purchase.js");
    registerPurchases();
    const swing = feat("Swing", { level: 2 });
    globalThis.fromUuid = async (id) => (id === "Actor.hero" ? w.actor : swing);
    game.user = { ...player, character: w.actor };
    game.users.activeGM = { id: "gm", name: "GM", isSelf: false };
    notes.length = 0;
    const pending = buy("Swing");
    await new Promise((resolve) => setTimeout(resolve, 0));
    handler({ type: "result", id: sent[0].id, to: game.user.id, ok: true, receipt: true, recorded: false, message: "bought; record unsaved" }, "gm");
    const r = await pending;
    assert.equal(r.recorded, false);
    assert.deepEqual(notes.at(-1), ["warn", "bought; record unsaved"]);
    // (The settling side forwards it.)
    game.user = gm;
    game.users.activeGM = gm;
    markable(w, "throw");
    sent.length = 0;
    await handler({ type: "buy", id: "x", actorUuid: "Actor.hero", actorName: "Hero", uuid: "Swing", xp: 500, allowed: [], userId: "p" }, "p");
    assert.deepEqual([sent[0].ok, sent[0].receipt, sent[0].recorded], [true, true, false]);
    asPlayer();
    game.socket = { emit() {}, on() {} };
});

test("E7 purchase control is a named keyboard button and only added once per feat", t => {
    const buttons = [];
    const li = { querySelector: () => buttons[0], append: button => buttons.push(button) };
    const root = { dataset: {}, querySelector: () => ({ children: [li] }) };
    const before = { document: globalThis.document, MutationObserver: globalThis.MutationObserver };
    t.after(() => Object.assign(globalThis, before));
    globalThis.document = { createElement: tag => ({ tag, style: {}, dataset: {}, setAttribute(name, value) { this[name] = value; }, addEventListener() {} }) };
    globalThis.MutationObserver = class { constructor(fn) { this.fn = fn; } observe() { this.fn(); } };
    hooks.renderCompendiumBrowser({ element: root, activeTabName: "e7", tabs: { e7: { results: [{ name: "Fleet", priceInCopper: 300 }] } } });
    assert.equal(buttons.length, 1);
    assert.equal(buttons[0].tag, "button");
    assert.equal(buttons[0].type, "button");
    assert.equal(buttons[0].textContent, "Buy with XP");
    assert.match(buttons[0]["aria-label"], /Fleet.*300 XP/);
});

// Re-review 12-22 (Claude).
test("re-review 12-22: an ancestry feat is for its ancestry or a heritage with its trait; a feat at or below the cap waits for its level", () => {
    CONFIG.PF2E.ancestryTraits = { elf: "Elf", human: "Human" };
    const elven = feat("Elven Lore", { level: 1, category: "ancestry", traits: ["elf"] });
    const h = hero();
    h.actor.ancestry = { slug: "human", system: { traits: { value: ["human", "humanoid"] } } };
    assert.ok(codes(elven, h.actor).includes("ancestry"));
    h.actor.heritage = { slug: "half-elf", system: { traits: { value: ["elf"] } } };
    assert.ok(!codes(elven, h.actor).includes("ancestry"));
    const low = hero({ level: 3 });
    low.actor.ancestry = { slug: "elf", system: { traits: { value: ["elf"] } } };
    assert.ok(codes(feat("Elf Step", { level: 5, category: "ancestry", traits: ["elf"] }), low.actor).includes("level"));
    assert.ok(!codes(feat("Elf Step", { level: 3, category: "ancestry", traits: ["elf"] }), low.actor).includes("level"));
    delete CONFIG.PF2E.ancestryTraits;
});

test("re-review 12-22: a request still unanswered at the timeout keeps the character locked until its late answer; a feat on a sheet isn't bought; a request with no sender is ignored", async (t) => {
    const w = hero({ xp: 600 });
    let handler;
    const sent = [];
    game.socket = { emit: (_, data) => sent.push(data), on: (_, fn) => { handler = fn; } };
    const { registerPurchases, unanswered } = await import("../scripts/purchase.js");
    registerPurchases();
    const swing = feat("Swing", { level: 2, max: 3 });
    globalThis.fromUuid = async (id) => (id === "Actor.hero" ? w.actor : swing);
    game.user = { ...player, character: w.actor };
    game.users.activeGM = { id: "gm", name: "GM", isSelf: false };
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const pending = buy("Swing");
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(20001);
    const first = await pending;
    assert.equal(first.ok, false);
    assert.ok(unanswered.has("Actor.hero"));
    notes.length = 0;
    await buy("Swing");
    assert.match(notes.at(-1)[1], /still waiting for the GM's answer/);
    assert.equal(sent.length, 1, "no second request sent");
    handler({ type: "result", id: sent[0].id, to: game.user.id, ok: true, receipt: true, recorded: true, message: "bought late" }, "gm");
    assert.ok(!unanswered.has("Actor.hero"));
    assert.deepEqual(notes.at(-1), ["info", "E7 Rules (the late answer): bought late"]);
    t.mock.timers.reset();
    game.user = gm;
    game.users.activeGM = gm;
    sent.length = 0;
    await handler({ type: "buy", id: "y", actorUuid: "Actor.hero", actorName: "Hero", uuid: "Swing", xp: 500, allowed: [], userId: "p" });
    assert.equal(sent.length, 0, "no sender: ignored");
    const sheet = await settle({ actorUuid: "Actor.hero", uuid: "Actor.hero.Item.abc", xp: 500, allowed: [], userId: "gm" });
    assert.match(sheet.message, /only a compendium's feat/);
    asPlayer();
    game.socket = { emit() {}, on() {} };
});
