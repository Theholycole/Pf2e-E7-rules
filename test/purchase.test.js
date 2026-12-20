// Buy with XP: fault and overlap tests for the purchase flow (scripts/purchase.js), with Foundry mocked.
import test from "node:test";
import assert from "node:assert/strict";

const MOD = "pf2e-e7-rules";
let sockets = [];
globalThis.Hooks = { on() {}, once() {} };
globalThis.CONFIG = { PF2E: { classTraits: {} } };
globalThis.canvas = { tokens: { controlled: [] } };
const notes = [];
globalThis.ui = { notifications: { warn: (m) => notes.push(["warn", m]), error: (m) => notes.push(["error", m]), info: (m) => notes.push(["info", m]) } };
let ids = 0;
globalThis.foundry = { utils: { randomID: () => `r${++ids}`, escapeHTML: (s) => s }, applications: { api: { DialogV2: { confirm: async () => true } } } };
const { buy, settle, serial, registerPurchases } = await import("../scripts/purchase.js");

function world({ xp = 500, price = 300, gm = false, create, update, remove, others = [] } = {}) {
    const feats = [];
    const cards = [];
    const state = { xp };
    const actor = {
        uuid: "Actor.buyer", type: "character", name: "Buyer", img: "", level: 7, isOwner: true, class: { slug: "fighter" },
        system: { details: { xp: { get value() { return state.xp; } } } },
        itemTypes: { feat: feats },
        testUserPermission: () => true,
        async createEmbeddedDocuments(_, rows) {
            if (create) { const r = await create(rows); if (r !== undefined) return r; }
            const made = rows.map((r, i) => ({ ...r, id: `i${feats.length + i}` }));
            feats.push(...made);
            return made;
        },
        async update(change) {
            if (update) { const r = await update(change); if (r !== undefined) return r; }
            state.xp = change["system.details.xp.value"];
            return actor;
        },
        async deleteEmbeddedDocuments(_, gone) {
            if (remove) { const r = await remove(gone); if (r !== undefined) return r; }
            for (const id of gone) feats.splice(feats.findIndex((f) => f.id === id), 1);
            return gone;
        }
    };
    const user = { id: "u1", name: gm ? "GM" : "Player", isGM: gm, character: actor, isSelf: true };
    const feat = (slug) => ({ name: slug, slug, system: { level: { value: 1 } }, flags: { [MOD]: { xp: price } }, toObject: () => ({ name: slug, slug, system: {} }) });
    globalThis.game = {
        user, users: Object.assign([user, ...others], { get: (id) => [user, ...others].find((u) => u.id === id) ?? null, activeGM: gm ? user : null }),
        settings: { get: (_, k) => ({ showTab: true, requireCap: true, capLevel: 7 })[k] },
        packs: [], socket: { emit: (c, d) => sockets.push(d), on() {} }
    };
    globalThis.fromUuid = async (id) => (id === actor.uuid ? actor : feat(id));
    globalThis.ChatMessage = { getSpeaker: () => ({}), create: async (m) => cards.push(m), getWhisperRecipients: () => [{ id: "gm" }] };
    return { actor, state, feats, cards, user };
}

test("a plain purchase adds the feat, then takes the XP, with one card", async () => {
    const w = world();
    const r = await buy("power-attack");
    assert.equal(r.ok, true);
    assert.equal(w.state.xp, 200);
    assert.equal(w.feats.length, 1);
    assert.equal(w.cards.length, 1);
    assert.match(w.cards[0].content, /500 → 200/);
});

test("a refused or empty feat creation spends nothing and posts no card", async () => {
    for (const create of [async () => { throw new Error("refused"); }, async () => []]) {
        const w = world({ create });
        const r = await buy("a");
        assert.equal(r.ok, false);
        assert.equal(w.state.xp, 500);
        assert.equal(w.feats.length, 0);
        assert.equal(w.cards.length, 0);
        assert.match(r.message, /Nothing was spent/);
    }
});

test("a refused XP change removes the feat again", async () => {
    for (const update of [async () => { throw new Error("locked"); }, async () => null]) {
        const w = world({ update });
        const r = await buy("a");
        assert.equal(r.ok, false);
        assert.equal(w.state.xp, 500);
        assert.equal(w.feats.length, 0);
        assert.equal(w.cards.length, 0);
    }
});

test("XP awarded while the dialog is open is kept", async () => {
    const w = world();
    foundry.applications.api.DialogV2.confirm = async () => { w.state.xp += 100; return true; };
    const r = await buy("a");
    foundry.applications.api.DialogV2.confirm = async () => true;
    assert.equal(r.ok, true);
    assert.equal(w.state.xp, 300);
});

test("two dialogs for one character on one client: the second is refused before it opens", async () => {
    const w = world();
    const [a, b] = await Promise.all([buy("a"), buy("b")]);
    assert.equal(a.ok, true);
    assert.notEqual(b?.ok, true);
    assert.ok(notes.some(([, m]) => /already open/.test(m)));
    assert.equal(w.state.xp, 200);
    assert.equal(w.feats.length, 1);
});

test("two confirmed buyers (two clients) settled in turn: the second can't spend the same XP", async () => {
    const w = world({ gm: true });
    const one = { actorUuid: w.actor.uuid, uuid: "a", xp: 300, allowed: [], userId: "u1" };
    const two = { ...one, uuid: "b" };
    const [a, b] = await Promise.all([serial(w.actor.uuid, () => settle(one)), serial(w.actor.uuid, () => settle(two))]);
    assert.equal(a.ok, true);
    assert.equal(b.ok, false);
    assert.match(b.message, /has 200 XP, needs 300/);
    assert.equal(w.state.xp, 200);
    assert.equal(w.feats.length, 1);
    assert.equal(w.cards.length, 1);
});

test("the same feat confirmed twice is granted once", async () => {
    const w = world({ xp: 1000, gm: true });
    const req = { actorUuid: w.actor.uuid, uuid: "a", xp: 300, allowed: [], userId: "u1" };
    const [a, b] = await Promise.all([serial(w.actor.uuid, () => settle(req)), serial(w.actor.uuid, () => settle(req))]);
    assert.deepEqual([a.ok, b.ok], [true, false]);
    assert.match(b.message, /already has a/);
    assert.equal(w.state.xp, 700);
    assert.equal(w.feats.length, 1);
});

test("a GM override covers only what the GM saw; anything new refuses", async () => {
    const w = world({ xp: 100, gm: true });
    const saw = ["xp"];
    const ok = await settle({ actorUuid: w.actor.uuid, uuid: "a", xp: 300, allowed: saw, userId: "u1" });
    assert.equal(ok.ok, true);
    assert.equal(w.state.xp, 0);
    assert.match(w.cards[0].content, /GM override/);
    const again = await settle({ actorUuid: w.actor.uuid, uuid: "a", xp: 300, allowed: saw, userId: "u1" });
    assert.equal(again.ok, false);
    assert.match(again.message, /already has a/);
    assert.equal(w.feats.length, 1);
    // (The same shortfall at a new total is the same override: codes, not words.)
    const w2 = world({ xp: 100, gm: true });
    foundry.applications.api.DialogV2.confirm = async () => { w2.state.xp = 150; return true; };
    const r = await buy("b");
    foundry.applications.api.DialogV2.confirm = async () => true;
    assert.equal(r.ok, true);
    assert.equal(w2.state.xp, 0);
});

test("a changed price refuses", async () => {
    const w = world();
    const r = await settle({ actorUuid: w.actor.uuid, uuid: "a", xp: 250, allowed: [], userId: "u1" });
    assert.equal(r.ok, false);
    assert.match(r.message, /now costs 300 XP/);
    assert.equal(w.state.xp, 500);
});

test("XP that changes while the feat is being added: an award is kept, a spend that leaves too little undoes the grant", async () => {
    for (const [change, ok, xp, feats] of [[100, true, 300, 1], [-250, false, 250, 0]]) {
        const w = world({ create: async (rows) => { w.state.xp += change; } });
        const r = await settle({ actorUuid: w.actor.uuid, uuid: "a", xp: 300, allowed: [], userId: "u1" });
        assert.deepEqual([r.ok, w.state.xp, w.feats.length], [ok, xp, feats], String(change));
        if (ok) assert.match(w.cards[0].content, /600 → 300 \(it was 500/);
        else assert.match(r.message, /taken off again; nothing was spent/);
    }
});

test("an undo that another module stops says so: the feat stays, no XP spent, remove it by hand", async () => {
    const w = world({ update: async () => { throw new Error("locked"); }, remove: async () => [] });
    const r = await settle({ actorUuid: w.actor.uuid, uuid: "a", xp: 300, allowed: [], userId: "u1" });
    assert.equal(r.ok, false);
    assert.equal(w.state.xp, 500);
    assert.equal(w.feats.length, 1);
    assert.match(r.message, /couldn't be taken off again: remove it from Buyer's sheet by hand\. No XP was spent/);
    assert.equal(w.cards.length, 0);
});

test("no GM logged in and another owner online: refused, nothing spent; alone, it settles here", async () => {
    const other = { id: "u2", name: "Second", isGM: false, active: true };
    const w = world({ others: [other] });
    const r = await buy("a");
    assert.equal(r.ok, false);
    assert.match(r.message, /No GM is logged in, and Second also owns Buyer/);
    assert.equal(w.state.xp, 500);
    other.active = false;
    assert.equal((await buy("a")).ok, true);
});

test("a player with a GM logged in asks the GM over the socket, and takes the GM's answer", async () => {
    const w = world();
    let handler;
    game.socket.on = (_, fn) => { handler = fn; };
    registerPurchases();
    game.users.activeGM = { id: "gm", name: "GM", isSelf: false };
    sockets = [];
    const pending = buy("a");
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(sockets.length, 1);
    assert.deepEqual([sockets[0].type, sockets[0].userId, w.state.xp], ["buy", "u1", 500]);
    handler({ type: "result", id: sockets[0].id, to: "u1", ok: true, message: "done" }, "gm");
    assert.deepEqual(await pending, { type: "result", id: sockets[0].id, to: "u1", ok: true, message: "done" });
});

test("an XP write that returns the actor but doesn't change the sheet (batch-2 review): undone, no success card, nothing spent", async () => {
    for (const award of [0, 100]) {
        const w = world({ create: async () => { w.state.xp += award; }, update: async () => w.actor });
        const r = await settle({ actorUuid: w.actor.uuid, uuid: "a", xp: 300, allowed: [], userId: "u1" });
        assert.deepEqual([r.ok, w.state.xp, w.feats.length, w.cards.length], [false, 500 + award, 0, 0], String(award));
        assert.match(r.message, /the change didn't happen.*taken off again; nothing was spent/);
    }
});

test("an XP write that lands on another number: the feat stays, the GMs are told what the sheet shows", async () => {
    const w = world({ update: async () => { w.state.xp = 350; return w.actor; } });
    const r = await settle({ actorUuid: w.actor.uuid, uuid: "a", xp: 300, allowed: [], userId: "u1" });
    assert.deepEqual([r.ok, r.kept, w.feats.length, w.state.xp], [false, true, 1, 350]);
    assert.match(r.message, /should be 200 .*500 − 300.*shows 350/);
    assert.equal(w.cards.length, 1);
    assert.deepEqual(w.cards[0].whisper, ["gm"]);
});

test("a GM's override buying at 0 XP: the balance rightly stays 0, and the purchase stands", async () => {
    const w = world({ xp: 0, gm: true });
    const r = await settle({ actorUuid: w.actor.uuid, uuid: "a", xp: 300, allowed: ["xp"], userId: "u1" });
    assert.deepEqual([r.ok, w.state.xp, w.feats.length], [true, 0, 1]);
    assert.match(w.cards[0].content, /0 → 0/);
});

test("an XP write that throws after it wrote (batch-3 review): judged by what the sheet shows", async () => {
    for (const [paid, ok, feats, xp] of [[0, false, 0, 500], [150, false, 1, 350], [300, true, 1, 200]]) {
        const w = world({ update: async () => { w.state.xp -= paid; throw new Error("after write"); } });
        const r = await settle({ actorUuid: w.actor.uuid, uuid: "a", xp: 300, allowed: [], userId: "u1" });
        assert.deepEqual([r.ok, w.feats.length, w.state.xp], [ok, feats, xp], String(paid));
        if (paid === 0) assert.match(r.message, /after write.*nothing was spent/);
        if (paid === 150) assert.equal(r.kept, true);
        if (paid === 300) assert.match(w.cards.at(-1).content, /500 → 200/);
    }
});
