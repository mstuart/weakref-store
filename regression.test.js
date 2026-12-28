// biome-ignore-all lint/style/noExcessiveClassesPerFile: The shared registry fixtures model two distinct registry behaviors.
import test from "ava";
import WeakCache from "./index.js";

function withRegistryFixture(run) {
  const OriginalRegistry = globalThis.FinalizationRegistry;
  const OriginalWeakRef = globalThis.WeakRef;
  let registry;
  const references = [];
  class RegistryFixture {
    registrations = [];
    constructor(callback) {
      this.callback = callback;
      registry = this;
    }
    register(_target, held, token) {
      this.registrations.push({ held, token });
    }
    unregister(token) {
      const previous = this.registrations.length;
      this.registrations = this.registrations.filter(
        (entry) => entry.token !== token
      );
      return this.registrations.length !== previous;
    }
  }
  class WeakRefFixture {
    constructor(value) {
      this.value = value;
      references.push(this);
    }
    deref() {
      return this.value;
    }
  }
  globalThis.FinalizationRegistry = RegistryFixture;
  globalThis.WeakRef = WeakRefFixture;
  try {
    run(() => registry, references);
  } finally {
    globalThis.FinalizationRegistry = OriginalRegistry;
    globalThis.WeakRef = OriginalWeakRef;
  }
}

test.serial(
  "a collected old value cannot evict a newer entry with the same key",
  (t) => {
    withRegistryFixture((getRegistry, references) => {
      const evicted = [];
      const cache = new WeakCache({ onEvict: (key) => evicted.push(key) });
      cache.set("key", { old: true });
      const registry = getRegistry();
      const oldHeld = registry.registrations[0].held;
      references[0].value = undefined;
      const fresh = { fresh: true };
      cache.set("key", fresh);
      registry.callback(oldHeld);
      t.is(cache.get("key"), fresh);
      t.deepEqual(evicted, []);
    });
  }
);

test.serial(
  "deleting one alias keeps another alias registered for eviction",
  (t) => {
    withRegistryFixture((getRegistry) => {
      const evicted = [];
      const cache = new WeakCache({ onEvict: (key) => evicted.push(key) });
      const shared = {};
      cache.set("first", shared);
      cache.set("second", shared);
      cache.delete("first");
      const registry = getRegistry();
      t.is(registry.registrations.length, 1);
      registry.callback(registry.registrations[0].held);
      t.is(cache.size, 0);
      t.deepEqual(evicted, ["second"]);
    });
  }
);

for (const method of ["get", "has"]) {
  test.serial(`${method} reports collected entries exactly once`, (t) => {
    withRegistryFixture((getRegistry, references) => {
      const evicted = [];
      const cache = new WeakCache({ onEvict: (key) => evicted.push(key) });
      cache.set("collected", {});
      const registry = getRegistry();
      const { held } = registry.registrations[0];
      references[0].value = undefined;
      cache[method]("collected");
      t.deepEqual(evicted, []);
      registry.callback(held);
      t.is(cache.size, 0);
      registry.callback(held);
      cache[method]("collected");
      t.deepEqual(evicted, ["collected"]);
    });
  });
}

test.serial(
  "an invalid replacement preserves the existing eviction registration",
  (t) => {
    withRegistryFixture((getRegistry, references) => {
      const evicted = [];
      const cache = new WeakCache({ onEvict: (key) => evicted.push(key) });
      const value = { original: true };
      cache.set("key", value);
      const registry = getRegistry();
      const [registration] = registry.registrations;

      t.throws(() => cache.set("key", null), { instanceOf: TypeError });
      t.throws(() => cache.set("key", 42), { instanceOf: TypeError });
      t.is(cache.get("key"), value);
      t.deepEqual(registry.registrations, [registration]);
      references[0].value = undefined;
      registry.callback(registration.held);
      t.is(cache.size, 0);
      t.deepEqual(evicted, ["key"]);
    });
  }
);

test.serial(
  "explicit deletion of a collected entry suppresses eviction",
  (t) => {
    withRegistryFixture((getRegistry, references) => {
      const evicted = [];
      const cache = new WeakCache({ onEvict: (key) => evicted.push(key) });
      cache.set("collected", {});
      const registry = getRegistry();
      const { held } = registry.registrations[0];
      references[0].value = undefined;
      t.false(cache.has("collected"));
      t.is(cache.size, 1);
      t.true(cache.delete("collected"));
      t.false(cache.delete("collected"));
      t.is(cache.size, 0);
      registry.callback(held);
      t.deepEqual(evicted, []);
    });
  }
);

test.serial("onEvict can repopulate the key after removal", (t) => {
  withRegistryFixture((getRegistry, references) => {
    const replacement = { fresh: true };
    const cache = new WeakCache({
      onEvict(key) {
        t.is(key, "key");
        t.false(cache.has(key));
        t.is(cache.size, 0);
        cache.set(key, replacement);
      },
    });
    cache.set("key", {});
    const registry = getRegistry();
    const { held } = registry.registrations[0];
    references[0].value = undefined;
    registry.callback(held);

    t.is(cache.get("key"), replacement);
    t.is(cache.size, 1);
  });
});

test("rejects a non-callable eviction callback during construction", (t) => {
  t.throws(() => new WeakCache({ onEvict: "log" }), {
    instanceOf: TypeError,
    message: "Expected onEvict to be a function",
  });
});
