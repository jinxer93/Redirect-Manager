"use strict";

// Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SYNC_ITEM_LIMIT = 8192;

function createArea(limit = Infinity) {
    const data = {};
    const runtime = {};
    const later = (callback, value, error) => setTimeout(() => {
        runtime.lastError = error;
        callback(value);
        runtime.lastError = undefined;
    }, 1);
    return {
        data,
        runtime,
        get: (key, callback) => later(callback, structuredClone({ [key]: data[key] })),
        set: (values, callback) => {
            for (const [key, value] of Object.entries(values)) {
                if (Buffer.byteLength(key + JSON.stringify(value)) > limit) {
                    return later(callback, undefined, { message: "Resource::kQuotaBytesPerItem quota exceeded" });
                }
            }
            Object.assign(data, JSON.parse(JSON.stringify(values)));
            later(callback);
        },
        remove: (key, callback) => { delete data[key]; later(callback); }
    };
}

function createLocks() {
    const tails = new Map();
    return {
        request(name, task) {
            const run = (tails.get(name) || Promise.resolve()).then(task);
            tails.set(name, run.catch(() => {}));
            return run;
        }
    };
}

function load() {
    const sync = createArea(SYNC_ITEM_LIMIT);
    const local = createArea();
    const runtime = { get lastError() { return sync.runtime.lastError || local.runtime.lastError; } };
    const context = vm.createContext({
        URL, console, crypto: globalThis.crypto,
        navigator: { locks: createLocks() },
        chrome: { runtime, storage: { sync, local } }
    });
    const source = ["storage.js", "matcher.js", "validator.js"]
        .map(file => fs.readFileSync(path.join(__dirname, "..", file), "utf8")).join("\n");
    vm.runInContext(`${source}
        this.api = { Storage: RedirectStorage, Matcher: RedirectMatcher, Validator: RedirectValidator };`, context);
    return { ...context.api, sync, local };
}

// Values made inside the vm have other prototypes, so compare plain copies.
const plain = value => JSON.parse(JSON.stringify(value));
const host = (Storage, id, source, destination, extra = {}) =>
    Storage.normalizeRule({ id, name: id, sources: [source], destination, ...extra });

test("oversized saves give a readable error and keep the stored rules", async () => {
    const { Storage, sync } = load();
    await Storage.loadRules();
    const before = plain(sync.data);
    const sources = Array.from({ length: 600 }, (_, n) => `some-host-${n}.com`);
    await assert.rejects(Storage.updateRules(rules => [...rules, { name: "big", sources, destination: "https://d.com" }]), /8 KB sync limit/);
    assert.deepEqual(plain(sync.data), before);
});

test("concurrent rule changes are all kept", async () => {
    const { Storage } = load();
    await Promise.all(["a", "b", "c"].map(id => Storage.updateRules(rules => [...rules, { id, name: id }])));
    await Storage.setRuleEnabled("b", false);
    const rules = await Storage.loadRules();
    assert.deepEqual(plain(rules.map(rule => [rule.id, rule.enabled])), [["msn-bing-skip", true], ["a", true], ["b", false], ["c", true]]);
    await assert.rejects(Storage.setRuleEnabled("missing", true), /no longer exists/);
});

test("concurrent log entries are all kept, without secrets", async () => {
    const { Storage } = load();
    await Promise.all([1, 2, 3, 4, 5].map(n => Storage.addLog({
        source: `https://user:pw@a.com/${n}?token=secret#frag`, destination: "about:newtab"
    })));
    const logs = await Storage.loadLogs();
    assert.equal(logs.length, 5);
    assert.ok(logs.every(log => /^https:\/\/a\.com\/\d$/.test(log.source)));
    assert.equal(logs[0].destination, "about:newtab");
});

test("full URLs logged by 1.0.0 are trimmed", async () => {
    const { Storage, local } = load();
    local.data.redirectLogs = [{ id: "x", source: "https://a.com/p?token=1", destination: "https://b.com/" }];
    await Storage.trimStoredLogs();
    assert.equal(local.data.redirectLogs[0].source, "https://a.com/p");
});

test("malformed rules are tolerated and duplicate IDs separated", () => {
    const { Storage } = load();
    const rules = Storage.normalizeRules([null, { id: "x", options: null }, { id: "x" }, "text", { id: "x-2" }]);
    const ids = plain(rules.map(rule => rule.id));
    assert.equal(ids.length, 3);
    assert.equal(new Set(ids).size, 3);
});

test("exact sources differing in path case are kept; hosts are not", () => {
    const { Storage } = load();
    assert.equal(Storage.cleanSources(["https://x.com/A", "https://x.com/a", "https://X.com/a"], "exact").length, 2);
    assert.equal(Storage.cleanSources(["X.com", "x.com"], "host").length, 1);
});

test("redirect cycles are refused, chains and disabled rules are not", () => {
    const { Storage, Validator } = load();
    const a = host(Storage, "a", "a.com", "https://b.com/");
    const b = host(Storage, "b", "b.com", "https://c.com/");
    const c = host(Storage, "c", "c.com", "https://a.com/");
    assert.equal(Validator.validateRule(b, [a, b]).valid, true);
    const result = Validator.validateRule(c, [a, b]);
    assert.equal(result.valid, false);
    assert.match(result.errors[0], /c → a → b → c/);
    assert.equal(Validator.validateRule({ ...c, enabled: false }, [a, b]).valid, true);
    assert.equal(Validator.validateRule(c, [a, { ...b, enabled: false }]).valid, true);
});

test("a rule leading into an existing loop is refused, not followed forever", () => {
    const { Storage, Matcher } = load();
    const loop = [host(Storage, "b", "b.com", "https://c.com/"), host(Storage, "c", "c.com", "https://b.com/")];
    assert.ok(Matcher.findCycle(host(Storage, "a", "a.com", "https://b.com/"), loop));
});

test("missing schemes and ports are normalised", () => {
    const { Validator } = load();
    const cases = {
        "example.com": "https://example.com",
        "localhost:3000": "https://localhost:3000",
        "example.com:8080/x": "https://example.com:8080/x",
        "http://a.com": "http://a.com",
        "about:newtab": "about:newtab",
        "javascript:alert(1)": "javascript:alert(1)",
        "": ""
    };
    for (const [input, expected] of Object.entries(cases)) assert.equal(Validator.normalizeHttpUrl(input), expected);
    assert.equal(Validator.isValidDestination("javascript:alert(1)"), false);
});

test("host validation", () => {
    const { Validator } = load();
    for (const value of ["bing.com", "*.bing.com", "localhost", "intranet", "my_host.example.com", "münchen.de", "*.münchen.de", "192.168.1.1"]) {
        assert.equal(Validator.validateHostSource(value), "", value);
    }
    for (const value of ["", "*.com", "*", "*.", "a b.com", "https://a.com", "a.com:80", "-a.com"]) {
        assert.notEqual(Validator.validateHostSource(value), "", value);
    }
});

test("host matching", () => {
    const { Matcher } = load();
    assert.equal(Matcher.hostMatches("www.a.com", "*.a.com"), true);
    assert.equal(Matcher.hostMatches("a.com", "*.a.com"), false);
    assert.equal(Matcher.hostMatches("nota.com", "*.a.com"), false);
    assert.equal(Matcher.hostMatches(new URL("https://www.münchen.de").hostname, "*.münchen.de"), true);
});

test("Edge's own new tab page is not redirected to a new tab page", () => {
    const { Storage, Matcher } = load();
    const ntp = "https://ntp.msn.com/edge/ntp?locale=en-GB";
    const sample = Storage.normalizeRules(Storage.DEFAULT_RULES);
    assert.equal(Matcher.findFirstMatch(ntp, sample, { frameId: 0 }), null);
    assert.ok(Matcher.findFirstMatch("https://www.msn.com/", sample, { frameId: 0 }));
    assert.ok(Matcher.findFirstMatch(ntp, [host(Storage, "mail", "*.msn.com", "https://mail.example.com/")], { frameId: 0 }));
});
