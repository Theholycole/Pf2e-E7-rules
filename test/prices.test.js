// Second suite review (12-21): the Feat prices setting — what can't be used keeps its default, and the GM is told.
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PRICES, featPrice, readPrices, warnPrices } from "../scripts/prices.js";

test("good prices are used, whole or in part; an empty setting is the defaults", () => {
    assert.deepEqual(readPrices(""), { prices: DEFAULT_PRICES, problems: [] });
    assert.deepEqual(readPrices('{"skill": 100, "general": "250", "ancestry": 0}'), { prices: { ...DEFAULT_PRICES, skill: 100, general: 250, ancestry: 0 }, problems: [] });
});
test("a typo, a wrong name, text, a negative or an empty price keeps the default and says so", () => {
    for (const [text, says] of [["{skill: 100}", /valid JSON/], ["[1]", /names and prices/], ["5", /names and prices/], ['{"skil": 100}', /"skil" isn't a price/], ['{"skill": "free"}', /"skill" must be a number.*200/], ['{"skill": -50}', /"skill" must be/], ['{"skill": null}', /"skill" must be/], ['{"toString": 5}', /"toString" isn't a price/]]) {
        const { prices, problems } = readPrices(text);
        assert.deepEqual(prices, DEFAULT_PRICES, text);
        assert.equal(problems.length, 1, text);
        assert.match(problems[0], says);
    }
    assert.equal(readPrices('{"skill": 100, "skil": 5}').prices.skill, 100);
});
test("the GM is warned, a player isn't, and a feat never costs NaN", () => {
    const notes = [];
    const before = { game: globalThis.game, ui: globalThis.ui };
    globalThis.ui = { notifications: { warn: (message) => notes.push(message) } };
    globalThis.game = { user: { isGM: true }, settings: { get: (_, key) => ({ capLevel: 7, prices: '{"skill": "free"}', strongList: "" })[key] } };
    warnPrices();
    warnPrices('{"skill": 100}');
    game.user.isGM = false;
    warnPrices();
    assert.equal(notes.length, 1);
    assert.match(notes[0], /Feat prices: "skill"/);
    assert.equal(featPrice({ category: "skill", level: 2, slug: "x" }), 200);
    Object.assign(globalThis, before);
});
