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
    assert.deepEqual({ ...w.feats[0].flags[MOD].purchase, at: 0 }, { state: "paid", xp: 500, by: "p", at: 0, before: 600, after: 100 });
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
    assert.deepEqual(await checkUnsettled({ actors: [w.actor], now: 120000 }), []);
    game.user = gm;
    game.users.activeGM = gm;
    const before = cards.length;
    const found = await checkUnsettled({ actors: [w.actor], now: 120000 });
    assert.deepEqual(found.map((each) => each.feat.name), ["Swing"]);
    assert.equal(cards.length, before + 1);
    assert.deepEqual(cards.at(-1).whisper, ["gm"]);
    assert.match(cards.at(-1).content, /Hero: Swing is on the sheet, but its purchase \(500 XP\) was interrupted/);
    assert.equal(stuck.flags[MOD].purchase.state, "reported");
    assert.deepEqual(await checkUnsettled({ actors: [w.actor], now: 120000 }), []);
    game.user = player;
    game.users.activeGM = null;
});
