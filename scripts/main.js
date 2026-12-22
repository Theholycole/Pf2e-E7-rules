// E7 rules: an "E7 Feats" tab in the PF2e compendium browser that lists every feat a capped character can buy, priced in XP, with a
// Buy with XP button on each row (like the equipment tab's Buy). The PF2e browser has no API for new tabs, so the tab is a subclass of
// its Feats tab added to the browser after it's built; if a system update changes the browser, the tab isn't added and a warning says so.
import { MODULE_ID, DEFAULT_PRICES, DEFAULT_STRONG, cap, featPrice, warnPrices, xpLabel } from "./prices.js";
import { buy, checkUnsettled, priceOf, registerPurchases, sluggify } from "./purchase.js";

const TAB = "e7";

// The cap's recommendations: the standard party against on-level foes (a level+2 boss, or four level−2 foes) at every level in the
// combat simulator (lower damage taken = stronger), with the class ratings' spikes (how many of 25 classes are above their own average).
// Strongest: 5, 3, 13, 7, 17. Weakest: 8–10, 12, 14, 16.
const CAP_NOTES = {
    3: "★ strong spike (early)",
    5: "★ strongest spike: party and most classes at their best",
    7: "★ strong spike, the E7 default (just before the 8th–10th dip)",
    8: "▼ dip",
    9: "▼ dip",
    10: "▼ dip",
    12: "▼ dip",
    13: "★ strong spike (high level)",
    14: "▼ dip",
    16: "▼ dip",
    17: "★ strong spike (very high level)"
};
const CAP_CHOICES = Object.fromEntries(Array.from({ length: 19 }, (_, i) => i + 2).map((level) => [level, CAP_NOTES[level] ? `${level} — ${CAP_NOTES[level]}` : String(level)]));
const E7_PACK = `${MODULE_ID}.e7-feats`;

Hooks.once("init", () => {
    const setting = (key, data) => game.settings.register(MODULE_ID, key, { scope: "world", config: true, ...data });
    setting("capLevel", {
        name: "Level cap",
        hint: "Characters can't level past this; XP past the cap is spent on feats. ★ marks the levels where the simulator found the party strongest against on-level foes (and most classes at their best); ▼ marks a dip, where foes catch up.",
        type: Number,
        choices: CAP_CHOICES,
        default: 7
    });
    setting("showTab", {
        name: "Show the E7 Feats tab",
        hint: "Shows the E7 Feats tab (and Buy with XP) in the compendium browser for everyone. Off until your campaign reaches the cap.",
        type: Boolean,
        default: false,
        onChange: (value) => showTab(value)
    });
    setting("gmCanExceed", { name: "GM can level past the cap", hint: "Lets a GM raise a character's level past the cap (for NPC allies or tests).", type: Boolean, default: true });
    setting("requireCap", { name: "Only capped characters can spend XP", hint: "Characters below the cap level up with XP as normal.", type: Boolean, default: true });
    setting("prices", {
        name: "Feat prices (JSON)",
        hint: `Override any of: ${Object.keys(DEFAULT_PRICES).join(", ")}. E7 feats keep their own prices.`,
        type: String,
        default: "",
        onChange: (value) => warnPrices(value)
    });
    setting("strongList", { name: "Strong feats (surcharge)", hint: "Comma-separated feat slugs that pay the strong-feat surcharge.", type: String, default: DEFAULT_STRONG.join(",") });
});

Hooks.once("ready", () => {
    registerPurchases();
    warnPrices();
    checkUnsettled().catch((error) => console.error(`${MODULE_ID} | checking purchases`, error));
    try {
        installTab();
    } catch (error) {
        console.error(`${MODULE_ID} | couldn't add the E7 Feats tab`, error);
        if (game.user.isGM) ui.notifications.warn("E7 Rules: couldn't add the E7 Feats tab to the compendium browser (has the PF2e system changed it?).");
    }
});

// --- The level cap: a character's level can't be raised past it ----------------------------------------------------------------

Hooks.on("preUpdateActor", (actor, changes) => {
    if (actor.type !== "character") return;
    const level = foundry.utils.getProperty(changes, "system.details.level.value");
    if (level == null || level <= cap() || level <= (actor.level ?? 0)) return;
    if (game.user.isGM && game.settings.get(MODULE_ID, "gmCanExceed")) return;
    foundry.utils.setProperty(changes, "system.details.level.value", Math.max(actor.level ?? 1, cap()));
    ui.notifications.warn(`${actor.name} can't level past the E7 level cap (${cap()}). Spend XP on feats in the compendium browser's E7 Feats tab instead.`);
});

// --- The tab -----------------------------------------------------------------------------------------------------------------

function installTab() {
    const browser = game.pf2e?.compendiumBrowser;
    if (!browser?.tabs?.feat) throw new Error("no compendium browser feat tab");
    const FeatTab = browser.tabs.feat.constructor;

    class E7FeatTab extends FeatTab {
        tabName = TAB;
        tabLabel = "E7 Feats";
        storeFields = ["name", "originalName", "img", "uuid", "level", "rarity", "options", "price", "priceInCopper"];

        prepareFilterData() {
            const data = super.prepareFilterData();
            data.checkboxes.e7 = { isExpanded: true, label: "E7", options: {}, optionPrefix: "e7", selected: [] };
            data.order.options.price = { label: "XP", type: "numeric" };
            return data;
        }

        async loadData() {
            await super.loadData();
            const e7 = new Map();
            const pack = game.packs.get(E7_PACK);
            if (pack) for (const entry of await pack.getIndex({ fields: [`flags.${MODULE_ID}`] })) e7.set(entry.uuid, entry.flags?.[MODULE_ID] ?? {});
            this.indexData = this.indexData.flatMap((entry) => {
                const category = [...entry.options].find((o) => o.startsWith("category:"))?.slice("category:".length);
                const own = e7.get(entry.uuid);
                const xp = own ? own.xp : featPrice({ category, level: entry.level, slug: sluggify(entry.name) });
                if (xp == null) return [];
                entry.options.add(own ? "e7:e7" : "e7:other");
                entry.price = xpLabel(xp);
                entry.priceInCopper = xp;
                return [entry];
            });
            this.filterData.checkboxes.e7.options = {
                e7: { label: "E7 feats", selected: false },
                other: { label: "Other feats", selected: false }
            };
        }
    }

    const tab = new E7FeatTab(browser);
    browser.tabs[TAB] = tab;
    if (browser.settings && !browser.settings[TAB]) browser.settings[TAB] = {};
    game.modules.get(MODULE_ID).api = { tab, buy, priceOf };
    showTab(game.settings.get(MODULE_ID, "showTab"));
}

// The GM's toggle: the tab is in the browser's tab list (right after Feats) only while it's on. The browser reads its tab list when it
// renders, so an open browser is closed to pick up the change.
function showTab(show) {
    const browser = game.pf2e?.compendiumBrowser;
    const tab = browser?.tabs?.[TAB];
    if (!tab) return;
    const listed = browser.tabsArray.includes(tab);
    if (show && !listed) {
        const at = browser.tabsArray.indexOf(browser.tabs.feat);
        browser.tabsArray.splice(at >= 0 ? at + 1 : browser.tabsArray.length, 0, tab);
        browser.dataTabsList = [...browser.dataTabsList, TAB];
    } else if (!show && listed) {
        browser.tabsArray.splice(browser.tabsArray.indexOf(tab), 1);
        browser.dataTabsList = browser.dataTabsList.filter((name) => name !== TAB);
        if (browser.activeTabName === TAB) browser.activeTab = browser.tabs.feat;
    } else return;
    if (browser.rendered) browser.close();
}

// Each row of the E7 tab gets a Buy with XP button. The rows are Svelte's, keyed by the feat, so a row keeps its feat while the list
// is re-sorted or filtered; a row is matched to its feat by its place in the tab's results when it first appears.
Hooks.on("renderCompendiumBrowser", (app) => {
    const root = app.element;
    if (!root || root.dataset.e7Observed) return;
    root.dataset.e7Observed = "1";
    const decorate = () => {
        if (app.activeTabName !== TAB) return;
        const list = root.querySelector("ul.result-list");
        if (!list) return;
        const results = app.tabs[TAB].results;
        [...list.children].forEach((li, index) => {
            if (li.querySelector(".e7-buy")) return;
            const entry = results[index];
            if (!entry) return;
            const button = document.createElement("button");
            button.type = "button";
            button.className = "e7-buy";
            button.dataset.tooltip = `Buy with XP (${entry.priceInCopper} XP)`;
            button.textContent = "Buy with XP";
            // (Re-review 12-22: the name starts with the words on the button, for voice control.)
            button.setAttribute("aria-label", `Buy with XP: ${entry.name}, ${entry.priceInCopper} XP`);
            button.style.flex = "0 0 auto";
            button.style.width = "auto";
            button.addEventListener("click", (event) => {
                event.preventDefault();
                event.stopPropagation();
                buy(entry.uuid);
            });
            li.append(button);
        });
    };
    new MutationObserver(decorate).observe(root, { childList: true, subtree: true });
    decorate();
});
