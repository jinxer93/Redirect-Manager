"use strict";

const RedirectValidator = (() => {
    function isHttpUrl(value) {
        try {
            const url = new URL(value);
            return url.protocol === "http:" || url.protocol === "https:";
        } catch {
            return false;
        }
    }

    // Browser-like convenience: assume HTTPS when no scheme is supplied.
    // "localhost:3000" is a host and port, not a "localhost:" scheme.
    function normalizeHttpUrl(value) {
        const input = String(value || "").trim();
        if (!input) return "";
        const hasPort = /^[^/:?#\s]+:\d+(?:[/?#]|$)/.test(input);
        const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(input);
        return hasScheme && !hasPort ? input : `https://${input}`;
    }

    function isValidDestination(value) {
        const input = String(value || "").trim().toLowerCase();

        return (
            input === "about:blank" ||
            input === "about:newtab" ||
            isHttpUrl(input)
        );
    }

    function validateHostSource(source) {
        const value = String(source || "").trim().toLowerCase();
        if (!value) return "Source host is empty.";
        if (value.includes("/") || value.includes("?") || value.includes("#")) {
            return "Host rules must contain only a hostname.";
        }
        if (/:\d+$/.test(value)) return "Host rules match every port, so leave the port out.";
        const wildcard = value.startsWith("*.");
        const ascii = RedirectMatcher.normalizeHostSource(value);
        const host = wildcard ? ascii.slice(2) : ascii;
        // A wildcard needs a dot in its base, so "*.com" is refused.
        if (wildcard && !host.includes(".")) return "Wildcards need a full domain, such as *.example.com.";
        const label = "[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?";
        const hostnamePattern = new RegExp(`^(?=.{1,253}$)${label}(?:\\.${label})*$`);
        return hostnamePattern.test(host) ? "" : "Enter a valid hostname such as bing.com or *.bing.com.";
    }

    function validateExactSource(source) {
        return isHttpUrl(source) ? "" : "Exact URL sources must begin with http:// or https://.";
    }

    function validateRule(rule, otherRules = []) {
        const errors = [];
        const warnings = [];
        if (!rule.name?.trim()) errors.push("Enter a rule name.");
        if (!Array.isArray(rule.sources) || rule.sources.length === 0) errors.push("Add at least one source.");
        if (!isValidDestination(rule.destination)) errors.push("Destination must be a valid HTTP/HTTPS URL, about:blank, or about:newtab.");

        for (const source of rule.sources || []) {
            const error = rule.matchType === "exact" ? validateExactSource(source) : validateHostSource(source);
            if (error) errors.push(`${source || "Empty source"}: ${error}`);
        }

        if (RedirectMatcher.destinationMatchesRule({ ...rule, enabled: true })) {
            errors.push("The destination matches this rule's source and would create a redirect loop.");
        } else {
            const cycle = RedirectMatcher.findCycle(rule, otherRules);
            if (cycle) errors.push(`These rules would redirect in an endless loop: ${cycle.join(" → ")}.`);
        }

        if (otherRules.some((item) => item.id !== rule.id && item.name.trim().toLowerCase() === rule.name.trim().toLowerCase())) {
            warnings.push(`Another rule is already named "${rule.name}".`);
        }

        return { valid: errors.length === 0, errors, warnings };
    }

    return { isHttpUrl, normalizeHttpUrl, isValidDestination, validateHostSource, validateExactSource, validateRule };
})();
