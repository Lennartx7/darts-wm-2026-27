const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

test("activation deletes only stale caches owned by the Darts WM app", async () => {
  const source = fs.readFileSync(path.join(__dirname, "../../site/sw.js"), "utf8");
  assert.doesNotMatch(source, /caches\.match\(/, "all cache reads must be scoped to the app's named cache");
  assert.match(source, /caches\.open\(CACHE\)/, "the Darts WM cache namespace must be used for reads");
  const listeners = {};
  const deleted = [];
  const cacheNames = [
    "darts-wm-app-v5",
    "darts-wm-app-v6",
    "darts-wm-app-dev",
    "analyse-tool-cache",
    "another-pwa-cache"
  ];

  const fakeSelf = {
    addEventListener(type, listener) {
      listeners[type] = listener;
    },
    clients: { claim: async () => undefined },
    skipWaiting: async () => undefined
  };
  const fakeCaches = {
    keys: async () => [...cacheNames],
    delete: async name => {
      deleted.push(name);
      return true;
    }
  };

  vm.runInNewContext(source, {
    self: fakeSelf,
    caches: fakeCaches,
    Promise,
    URL,
    Request,
    Response,
    Headers,
    fetch: async () => { throw new Error("Unexpected fetch in activation test"); }
  }, { filename: "sw.js" });

  assert.equal(typeof listeners.activate, "function");
  let activation;
  listeners.activate({ waitUntil(promise) { activation = promise; } });
  await activation;

  assert.deepEqual(deleted, ["darts-wm-app-v5", "darts-wm-app-v6"]);
  assert.ok(cacheNames.includes("analyse-tool-cache"));
  assert.ok(cacheNames.includes("another-pwa-cache"));
});
