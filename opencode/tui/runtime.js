/**
 * Runtime loader for the TUI plugin.
 *
 * Inside OpenCode, `solid-js` and `@opentui/solid/jsx-runtime` resolve to the
 * host's bundled runtime modules. In plain Node (unit tests and the fake TUI
 * host drive) those host modules are absent, so a minimal compatible subset is
 * used instead. The plugin still calls the real host slot, keymap, router, and
 * panel APIs; only the reactive/JSX primitives are shimmed when not hosted.
 */

export function createFallbackSolid() {
  let activeEffect = null;

  function createSignal(initial) {
    let value = initial;
    const subscribers = new Set();
    const get = () => {
      if (activeEffect) {
        subscribers.add(activeEffect);
        activeEffect.deps.add(subscribers);
      }
      return value;
    };
    const set = (next) => {
      const nextValue = typeof next === "function" ? next(value) : next;
      if (Object.is(nextValue, value)) return;
      value = nextValue;
      for (const effect of [...subscribers]) effect.run();
    };
    return [get, set];
  }

  function createEffect(fn) {
    const effect = {
      deps: new Set(),
      cleanups: [],
      disposed: false,
      running: false,
      run() {
        if (this.disposed || this.running) return;
        this.running = true;
        for (const cleanup of this.cleanups.splice(0)) {
          try {
            cleanup();
          } catch {}
        }
        for (const dependency of this.deps) dependency.delete(this);
        this.deps.clear();
        const previous = activeEffect;
        activeEffect = this;
        try {
          fn();
        } finally {
          activeEffect = previous;
          this.running = false;
        }
      },
      dispose() {
        if (this.disposed) return;
        this.disposed = true;
        for (const cleanup of this.cleanups.splice(0)) {
          try {
            cleanup();
          } catch {}
        }
        for (const dependency of this.deps) dependency.delete(this);
        this.deps.clear();
      },
    };
    effect.run();
    return () => effect.dispose();
  }

  function onCleanup(fn) {
    if (activeEffect) activeEffect.cleanups.push(fn);
  }

  return { createSignal, createEffect, onCleanup };
}

export function createFallbackJsx() {
  const jsx = (type, props = {}) => {
    if (typeof type === "function") return type(props);
    return { type, props };
  };
  return {
    jsx,
    jsxs: jsx,
    jsxDEV: jsx,
    Fragment: (props) => props.children ?? null,
  };
}

export const fallbackRuntime = {
  solid: createFallbackSolid(),
  jsx: createFallbackJsx(),
};

let hostRuntimePromise;

function normalizeSolidModule(module) {
  if (typeof module?.createSignal === "function") return module;
  if (typeof module?.default?.createSignal === "function") return module.default;
  return null;
}

function normalizeJsxModule(module) {
  if (typeof module?.jsx === "function") return module;
  if (typeof module?.default?.jsx === "function") return module.default;
  return null;
}

async function loadHostRuntime() {
  if (!hostRuntimePromise) {
    hostRuntimePromise = (async () => {
      let solid = null;
      let jsx = null;
      try {
        solid = normalizeSolidModule(await import("solid-js"));
      } catch {}
      try {
        jsx = normalizeJsxModule(await import("@opentui/solid/jsx-runtime"));
      } catch {}
      return {
        solid: solid ?? fallbackRuntime.solid,
        jsx: jsx ?? fallbackRuntime.jsx,
      };
    })();
  }
  return hostRuntimePromise;
}

export async function loadTuiRuntime(overrides = {}) {
  if (overrides && overrides.solid && overrides.jsx) {
    return { solid: overrides.solid, jsx: overrides.jsx };
  }
  const host = await loadHostRuntime();
  return {
    solid: overrides?.solid ?? host.solid,
    jsx: overrides?.jsx ?? host.jsx,
  };
}
