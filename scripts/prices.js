// XP prices for feats under the E7 rules ("E7 XP Costs — Draft v2"). The GM can change every number in the module settings.
export const MODULE_ID = "pf2e-e7-rules";

export const DEFAULT_PRICES = {
    skill: 200,
    general: 300,
    ancestry: 300,
    classUpToCap: 500,
    veteran: 400, // class feats 8th–10th, with Veteran Hero
    exceptional: 500, // 12th–15th, with Exceptional Hero
    legendary: 750, // 16th+, with a Legendary Hero selection each
    strongSurcharge: 300,
    max: 1000
};

// Feats the simulator measured at half a level of power or more on a 7th-level party (Draft v2's strong list).
export const DEFAULT_STRONG = [
    "sky-master-mask",
    "coordinated-distraction",
    "haft-beatdown",
    "certain-strike",
    "nimble-strike",
    "rock-the-boat",
    "two-weapon-flurry",
    "brutal-finish",
    "quickened-casting",
    "twin-riposte"
];

export const cap = () => game.settings.get(MODULE_ID, "capLevel");
export const prices = () => readPrices(game.settings.get(MODULE_ID, "prices")).prices;
export const strongList = () =>
    new Set(
        String(game.settings.get(MODULE_ID, "strongList"))
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
    );

// The setting's text read: { prices, problems }. A price that can't be used keeps its default, and the problem says so.
export function readPrices(text) {
    const prices = { ...DEFAULT_PRICES };
    const problems = [];
    if (!String(text ?? "").trim()) return { prices, problems };
    let given;
    try {
        given = JSON.parse(text);
    } catch {
        return { prices, problems: ['it isn\'t valid JSON, so every price is the default. Write it like {"skill": 100, "general": 250}'] };
    }
    if (!given || typeof given !== "object" || Array.isArray(given)) return { prices, problems: ['it isn\'t a list of names and prices, so every price is the default. Write it like {"skill": 100, "general": 250}'] };
    for (const [key, value] of Object.entries(given)) {
        if (!Object.hasOwn(DEFAULT_PRICES, key)) {
            problems.push(`"${key}" isn't a price (use ${Object.keys(DEFAULT_PRICES).join(", ")})`);
            continue;
        }
        const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
        if (Number.isFinite(number) && number >= 0) prices[key] = number;
        else problems.push(`"${key}" must be a number, 0 or more, so it stays ${DEFAULT_PRICES[key]}`);
    }
    return { prices, problems };
}

// Tells a GM what's wrong with the setting (as it's saved, and at the start).
export function warnPrices(text = game.settings.get(MODULE_ID, "prices")) {
    const { problems } = readPrices(text);
    if (problems.length && game.user?.isGM) ui.notifications.warn(`E7 Rules, Feat prices: ${problems.join("; ")}.`);
}

// The access band a feat of this level needs (null at or below the cap).
export function accessBand(level) {
    const c = cap();
    if (level <= c) return null;
    if (level <= 10) return "veteran";
    if (level <= 15) return "exceptional";
    return "legendary";
}

// The XP price of a feat that isn't an E7 feat: by category and level; null if it can't be bought with XP (class features, boons …).
export function featPrice({ category, level, slug }) {
    const p = prices();
    let base;
    if (category === "skill") base = p.skill;
    else if (category === "general") base = p.general;
    else if (category === "ancestry") base = p.ancestry;
    else if (category === "class") base = level <= cap() ? p.classUpToCap : p[accessBand(level)];
    else return null;
    // Skill, general and ancestry feats above the cap cost at least their band's price.
    if (category !== "class" && level > cap()) base = Math.max(base, p[accessBand(level)]);
    if (strongList().has(slug)) base += p.strongSurcharge;
    return Math.min(base, p.max);
}

// What the result list shows in its price column.
export function xpLabel(xp) {
    return { value: xp, toString: () => `${xp} XP` };
}
