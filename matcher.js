"use strict";

const RedirectMatcher = (() => {
    function normalizeHostname(hostname) {
        return String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
    }

    function normalizeHostSource(source) {
        let value = String(source || "").trim().toLowerCase();
        if (!value) return "";
        if (value.includes("://")) {
            try { value = new URL(value).hostname; } catch { return ""; }
        }
        value = value.split("/")[0].split("?")[0].split("#")[0].replace(/\.$/, "");
        return toAsciiHost(value);
    }

    // Browsers report international hostnames in punycode.
    function toAsciiHost(value) {
        if (!/[^\x00-\x7f]/.test(value)) return value;
        const wildcard = value.startsWith("*.");
        try {
            const host = new URL(`http://${wildcard ? value.slice(2) : value}`).hostname;
            return wildcard ? `*.${host}` : host;
        } catch {
            return "";
        }
    }

    function hostMatches(hostname, source) {
        const host = normalizeHostname(hostname);
        const pattern = normalizeHostSource(source);
        if (!host || !pattern) return false;
        if (pattern.startsWith("*.")) {
            const base = pattern.slice(2);
            return host !== base && host.endsWith(`.${base}`);
        }
        return host === pattern;
    }

    function normalizedExactUrl(value, options = {}) {
        const url = new URL(value);
        url.hostname = url.hostname.toLowerCase();
        if (options.ignoreQueryString) url.search = "";
        if (options.ignoreFragment) url.hash = "";
        return url.href;
    }

    function exactUrlMatches(current, source, options) {
        try {
            return normalizedExactUrl(current, options) === normalizedExactUrl(source, options);
        } catch {
            return false;
        }
    }

    function matchSource(urlValue, rule) {
        let url;
        try { url = new URL(urlValue); } catch { return null; }
        for (const source of rule.sources || []) {
            const matched = rule.matchType === "exact"
                ? exactUrlMatches(url.href, source, rule.options || {})
                : hostMatches(url.hostname, source);
            if (matched) return source;
        }
        return null;
    }

    function isNewTabDestination(destination) {
        return String(destination || "").trim().toLowerCase() === "about:newtab";
    }

    // Edge loads its new tab page from this address. Sending it to about:newtab
    // would only open the same page again, endlessly.
    function isEdgeNewTabPage(urlValue) {
        try {
            const url = new URL(urlValue);
            return url.hostname === "ntp.msn.com" && /^\/edge\/ntp(?:\/|$)/.test(url.pathname);
        } catch {
            return false;
        }
    }

    function matchRule(urlValue, rule, context = {}) {
        if (!rule?.enabled) return null;
        if (rule.options?.topLevelOnly !== false && Number.isInteger(context.frameId) && context.frameId !== 0) return null;
        if (isNewTabDestination(rule.destination) && isEdgeNewTabPage(urlValue)) return null;
        const matchedSource = matchSource(urlValue, rule);
        return matchedSource ? { rule, matchedSource, destination: rule.destination } : null;
    }

    function findFirstMatch(urlValue, rules, context = {}) {
        for (const rule of rules || []) {
            const match = matchRule(urlValue, rule, context);
            if (match) return match;
        }
        return null;
    }

    function destinationMatchesRule(rule) {
        return Boolean(rule?.destination && matchSource(rule.destination, { ...rule, enabled: true }));
    }

    // Follows a rule's destination through the enabled rules. Returns the names
    // of the rules involved if the redirects would never end, otherwise null.
    function findCycle(rule, rules) {
        if (!rule?.enabled) return null;
        const all = (rules || []).some(item => item.id === rule.id)
            ? rules.map(item => item.id === rule.id ? rule : item)
            : [...(rules || []), rule];
        const visited = new Set([rule.id]);
        const names = [rule.name];
        let current = rule;
        while (true) {
            const next = findFirstMatch(current.destination, all, { frameId: 0 })?.rule;
            if (!next) return null;
            names.push(next.name);
            if (visited.has(next.id)) return names;
            visited.add(next.id);
            current = next;
        }
    }

    return {
        normalizeHostname,
        normalizeHostSource,
        hostMatches,
        normalizedExactUrl,
        exactUrlMatches,
        matchSource,
        matchRule,
        findFirstMatch,
        findCycle,
        destinationMatchesRule
    };
})();
