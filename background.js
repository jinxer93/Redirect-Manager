"use strict";

importScripts("storage.js", "matcher.js", "validator.js");

const LOOP_LIMIT = 5;
const LOOP_WINDOW_MS = 10000;

let cachedRules = [];
let rulesLoaded = false;
let pendingLoad = null;

const recentRedirects = new Map(); // tabId -> timestamps of recent redirects
const pendingTabs = new Set(); // replacement tabs still being created

function refreshRules() {
    pendingLoad ??= (async () => {
        try {
            cachedRules = await RedirectStorage.loadRules();
            rulesLoaded = true;
        } catch (error) {
            // Keep any earlier rules. The next navigation tries again.
            console.error("Unable to load redirect rules:", error);
        } finally {
            pendingLoad = null;
        }
    })();
    return pendingLoad;
}

function allowRedirect(tabId) {
    const now = Date.now();
    const recent = (recentRedirects.get(tabId) || []).filter(time => now - time < LOOP_WINDOW_MS);
    const allowed = recent.length < LOOP_LIMIT;
    if (allowed) recent.push(now);
    recentRedirects.set(tabId, recent);
    return allowed;
}

async function getTab(tabId) {
    try { return await chrome.tabs.get(tabId); } catch { return null; }
}

async function openReplacementTab(sourceTabId, tab, destination) {
    const created = await chrome.tabs.create({
        url: destination,
        active: tab?.active ?? true,
        ...(tab ? { windowId: tab.windowId, index: tab.index + 1, pinned: tab.pinned } : {})
    });
    // The replacement tab inherits the count, so loops across tabs also stop.
    recentRedirects.set(created.id, [...(recentRedirects.get(sourceTabId) || [])]);
}

async function executeRedirect(details, match) {
    const { rule, destination } = match;
    let tab = null;

    if (rule.options.redirectMethod === "newTab") {
        tab = await getTab(details.tabId);
        const opening = openReplacementTab(details.tabId, tab, destination);
        const settled = opening.catch(() => {});
        pendingTabs.add(settled);
        try { await opening; } finally { pendingTabs.delete(settled); }
        try { await chrome.tabs.remove(details.tabId); } catch (error) { console.warn("Could not close source tab:", error); }
    } else {
        // Redirect before anything else, so the original page has less time to load.
        await chrome.tabs.update(details.tabId, { url: destination });
        if (rule.options.loggingEnabled) tab = await getTab(details.tabId);
    }

    // Never keep a record of private browsing.
    if (rule.options.loggingEnabled && tab && !tab.incognito) {
        await RedirectStorage.addLog({
            source: details.url,
            destination,
            ruleId: rule.id,
            ruleName: rule.name
        });
    }
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
    await refreshRules();
    if (reason !== "update") return;
    try { await RedirectStorage.trimStoredLogs(); } catch (error) { console.error("Unable to trim old logs:", error); }
});
chrome.runtime.onStartup.addListener(refreshRules);

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "sync" && changes[RedirectStorage.RULES_KEY]) {
        cachedRules = RedirectStorage.normalizeRules(changes[RedirectStorage.RULES_KEY].newValue);
        rulesLoaded = true;
    }
});

chrome.tabs.onRemoved.addListener(tabId => recentRedirects.delete(tabId));

chrome.webNavigation.onBeforeNavigate.addListener(async (details) => {
    try {
        if (!rulesLoaded) await refreshRules();
        const match = RedirectMatcher.findFirstMatch(details.url, cachedRules, { frameId: details.frameId });
        if (!match) return;
        if (!RedirectValidator.isValidDestination(match.destination)) {
            console.warn(`Rule "${match.rule.name}" has an invalid destination and was ignored.`);
            return;
        }
        // A replacement tab can start navigating before its count is copied.
        await Promise.all(pendingTabs);
        if (!allowRedirect(details.tabId)) {
            console.warn(`Stopped a possible redirect loop at rule "${match.rule.name}".`);
            return;
        }
        await executeRedirect(details, match);
    } catch (error) {
        console.error("Redirect execution failed:", error);
    }
}, { url: [{ schemes: ["http", "https"] }] });

refreshRules();
