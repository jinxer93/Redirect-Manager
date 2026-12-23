"use strict";

const RedirectStorage = (() => {
    const RULES_KEY = "redirectRules";
    const LOGS_KEY = "redirectLogs";
    const MAX_LOG_ENTRIES = 100;

    const DEFAULT_RULES = [
        {
            id: "msn-bing-skip",
            name: "MSN / Bing skip",
            enabled: true,
            matchType: "host",
            sources: ["msn.com", "*.msn.com", "bing.com", "*.bing.com"],
            destination: "about:newtab",
            options: {
                topLevelOnly: true,
                ignoreQueryString: false,
                ignoreFragment: true,
                redirectMethod: "replace",
                loggingEnabled: false
            }
        }
    ];

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function getFrom(area, key) {
        return new Promise((resolve, reject) => {
            area.get(key, (result) => {
                const error = chrome.runtime.lastError;
                if (error) return reject(new Error(error.message));
                resolve(result[key]);
            });
        });
    }

    function readableStorageError(message) {
        const text = String(message || "Unknown storage error.");
        if (/quota|MAX_WRITE/i.test(text)) {
            return /write/i.test(text)
                ? "The browser is limiting how often rules can be saved. Wait a minute and try again."
                : "Not saved: all rules together must fit in the browser's 8 KB sync limit. Remove some rules or sources and try again.";
        }
        return text;
    }

    function setIn(area, values) {
        return new Promise((resolve, reject) => {
            area.set(values, () => {
                const error = chrome.runtime.lastError;
                if (error) return reject(new Error(readableStorageError(error.message)));
                resolve();
            });
        });
    }

    function removeFrom(area, key) {
        return new Promise((resolve, reject) => {
            area.remove(key, () => {
                const error = chrome.runtime.lastError;
                if (error) return reject(new Error(error.message));
                resolve();
            });
        });
    }

    // Web Locks are shared by the service worker and all extension pages, so
    // read-modify-write updates cannot overwrite each other.
    function withLock(name, task) {
        return navigator.locks.request(`redirect-manager:${name}`, task);
    }

    function createId() {
        if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
        return `rule-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }

    function isObject(value) {
        return Boolean(value) && typeof value === "object" && !Array.isArray(value);
    }

    // Hostnames are case-insensitive, but URL paths and queries are not.
    function sourceKey(source, matchType) {
        if (matchType !== "exact") return source.toLowerCase();
        try { return new URL(source).href; } catch { return source; }
    }

    function cleanSources(sources, matchType) {
        const cleaned = [];
        const seen = new Set();
        for (const source of Array.isArray(sources) ? sources : []) {
            if (typeof source !== "string") continue;
            const value = source.trim();
            const key = sourceKey(value, matchType);
            if (!value || seen.has(key)) continue;
            seen.add(key);
            cleaned.push(value);
        }
        return cleaned;
    }

    function normalizeOptions(value) {
        const options = isObject(value) ? value : {};
        return {
            topLevelOnly: options.topLevelOnly !== false,
            ignoreQueryString: options.ignoreQueryString === true,
            ignoreFragment: options.ignoreFragment !== false,
            redirectMethod: options.redirectMethod === "newTab" ? "newTab" : "replace",
            loggingEnabled: options.loggingEnabled === true
        };
    }

    function normalizeRule(value, index = 0) {
        const rule = isObject(value) ? value : {};
        const matchType = rule.matchType === "exact" ? "exact" : "host";

        return {
            id: typeof rule.id === "string" && rule.id.trim() ? rule.id.trim() : createId(),
            name: typeof rule.name === "string" && rule.name.trim() ? rule.name.trim() : `Rule ${index + 1}`,
            enabled: rule.enabled !== false,
            matchType,
            sources: cleanSources(rule.sources, matchType),
            destination: typeof rule.destination === "string" ? rule.destination.trim() : "",
            options: normalizeOptions(rule.options)
        };
    }

    function normalizeRules(rules) {
        if (!Array.isArray(rules)) return [];
        const ids = new Set();
        return rules.filter(isObject).map((value, index) => {
            const rule = normalizeRule(value, index);
            // Deterministic suffixes keep IDs stable between separate loads.
            const baseId = rule.id;
            for (let n = 2; ids.has(rule.id); n += 1) rule.id = `${baseId}-${n}`;
            ids.add(rule.id);
            return rule;
        });
    }

    function createBlankRule() {
        return normalizeRule({
            id: createId(),
            name: "",
            enabled: true,
            matchType: "host",
            sources: [],
            destination: "",
            options: {
                topLevelOnly: true,
                ignoreQueryString: false,
                ignoreFragment: true,
                redirectMethod: "replace",
                loggingEnabled: false
            }
        });
    }

    async function loadRules() {
        const stored = await getFrom(chrome.storage.sync, RULES_KEY);
        if (!Array.isArray(stored)) {
            const defaults = clone(DEFAULT_RULES);
            await saveRules(defaults);
            return defaults;
        }
        return normalizeRules(stored);
    }

    async function saveRules(rules) {
        const normalized = normalizeRules(rules);
        await setIn(chrome.storage.sync, { [RULES_KEY]: normalized });
        return normalized;
    }

    // Applies a change to the latest stored rules rather than to a page's copy.
    function updateRules(change) {
        return withLock("rules", async () => saveRules(change(await loadRules())));
    }

    function setRuleEnabled(id, enabled) {
        return updateRules(rules => {
            const rule = rules.find(item => item.id === id);
            if (!rule) throw new Error("This rule no longer exists.");
            rule.enabled = enabled;
            return rules;
        });
    }

    // Query strings, fragments and credentials can hold secrets, so never log them.
    function urlForLog(value) {
        try {
            const url = new URL(value);
            return /^https?:$/.test(url.protocol) ? `${url.origin}${url.pathname}` : url.href;
        } catch {
            return "";
        }
    }

    async function loadLogs() {
        const logs = await getFrom(chrome.storage.local, LOGS_KEY);
        return Array.isArray(logs) ? logs.filter(isObject) : [];
    }

    function addLog(entry) {
        return withLock("logs", () => writeLog(entry));
    }

    async function writeLog(entry) {
        const logs = await loadLogs();
        logs.unshift({
            id: createId(),
            timestamp: new Date().toISOString(),
            source: urlForLog(entry.source),
            destination: urlForLog(entry.destination),
            ruleId: String(entry.ruleId || ""),
            ruleName: String(entry.ruleName || "")
        });
        const trimmed = logs.slice(0, MAX_LOG_ENTRIES);
        await setIn(chrome.storage.local, { [LOGS_KEY]: trimmed });
        return trimmed;
    }

    function clearLogs() {
        return withLock("logs", () => removeFrom(chrome.storage.local, LOGS_KEY));
    }

    // Version 1.0.0 logged full URLs. Trim any that are still stored.
    function trimStoredLogs() {
        return withLock("logs", async () => {
            const logs = await loadLogs();
            if (!logs.length) return;
            await setIn(chrome.storage.local, {
                [LOGS_KEY]: logs.map(log => ({
                    ...log,
                    source: urlForLog(log.source),
                    destination: urlForLog(log.destination)
                }))
            });
        });
    }

    return {
        RULES_KEY,
        LOGS_KEY,
        DEFAULT_RULES,
        createId,
        createBlankRule,
        isObject,
        cleanSources,
        normalizeRule,
        normalizeRules,
        loadRules,
        updateRules,
        setRuleEnabled,
        loadLogs,
        addLog,
        clearLogs,
        trimStoredLogs
    };
})();
