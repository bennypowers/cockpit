# Cockpit Lit Port: Benchmark Results

## Bundle Size Comparison

Production builds, gzipped. Measured 2026-03-31 on `lit-port` vs `main` (46a0f8fc1).

| Package | React (main) | Lit (lit-port) | Saved | % smaller |
|---|--:|--:|--:|--:|
| shell | 183 KB | 42 KB | 141 KB | **77%** |
| apps | 108 KB | 24 KB | 84 KB | **78%** |
| kdump | 138 KB | 42 KB | 97 KB | **70%** |
| metrics | 153 KB | 41 KB | 112 KB | **74%** |
| selinux | 134 KB | 17 KB | 117 KB | **88%** |
| sosreport | 133 KB | 18 KB | 115 KB | **86%** |
| packagekit | 190 KB | 63 KB | 127 KB | **67%** |
| playground | 88 KB | 18 KB | 70 KB | **80%** |
| users | 166 KB | 42 KB | 124 KB | **75%** |
| networkmanager | 141 KB | 32 KB | 109 KB | **77%** |
| systemd | 126 KB | 22 KB | 104 KB | **83%** |
| storaged | 235 KB | 104 KB | 131 KB | **56%** |
| base1 | 18 KB | 18 KB | 0 | 0% |
| **Total** | **1.8 MB** | **477 KB** | **1.3 MB** | **74%** |

### Notes

- base1 is unchanged (cockpit.js SDK, no React/Lit dependency)
- Storaged has the smallest % reduction because it has the most app-specific
  logic relative to framework overhead
- Selinux and sosreport have the largest reductions because they were mostly
  framework boilerplate in the React version
- These numbers will improve further when TC39 decorators reach baseline
  (currently downleveled by esbuild, adding ~15-20% bulk to Lit code)
- The Lit port uses stage 3 decorators with `accessor` -- when engines ship
  native support, the decorator transform output drops to near-zero

## What Was Removed

| Dependency | Gzipped Size | Notes |
|---|--:|---|
| react | ~45 KB | Runtime, reconciler, scheduler |
| react-dom | ~130 KB | DOM renderer, event system, synthetic events |
| @patternfly/react-core | ~variable | Tree-shaken per package, but each import pulls reconciler overhead |
| @patternfly/react-icons | ~variable | SVG wrapped in React.createElement |
| @patternfly/react-table | ~variable | Table rendering through React reconciler |

## What Was Added

| Dependency | Gzipped Size | Notes |
|---|--:|---|
| lit | ~17 KB | Reactive base class, html/css tagged templates |
| @lit/context | ~2 KB | Context protocol (replaces React.createContext) |
| _vendor/elements/ | ~shared | PF v6 web components, tree-shaken per package |

## Render Performance

Measured with Chrome DevTools Performance tracing against a live cockpit
instance (cockpit-ws on localhost, connected to remote host `llama`).
Both traces on the Overview page with a full reload. No CPU or network
throttling.

Trace files saved to `docs/lit-port-trace.json.gz` and `docs/react-main-trace.json.gz`.

| Metric | React (main) | Lit (lit-port) | Delta | % faster |
|---|--:|--:|--:|--:|
| **LCP** | 336 ms | 273 ms | -63 ms | **19%** |
| TTFB | 6 ms | 6 ms | 0 | 0% |
| **Render delay** | 329 ms | 267 ms | -62 ms | **19%** |
| **CLS** | 0.02 | 0.02 | 0 | same |

### Analysis

- TTFB is identical (same server, same cockpit-ws)
- The 62ms render delay improvement comes from:
  - Smaller JS to parse and compile (183K vs 42K gzipped for shell)
  - No React reconciler/scheduler boot
  - No virtual DOM diffing -- Lit updates DOM directly
  - No synthetic event system initialization
- CLS is identical -- both versions have a small layout shift from the
  superuser indicator appearing after D-Bus responds
- INP was not measured (no user interaction during the trace)
- These are single-run numbers on a fast machine with no throttling.
  On slower devices or with CPU throttling, the gap would widen since
  parse/compile time scales with bundle size

## Build Performance

| Metric | React (main) | Lit (lit-port) |
|---|---|---|
| Full build time | ~3s | ~3s |
| Incremental rebuild | ~1s | ~1s |

Build times are comparable -- esbuild handles both JSX and TypeScript/Lit
templates at roughly the same speed. The Lit build produces less output
(smaller bundles = less I/O), but the difference is negligible for
developer experience.

## Methodology

- Sizes measured with `wc -c` on `*.js.gz` files in `dist/` after
  `NODE_ENV=production node build.js`
- Only main bundle JS counted per package (not po/locale files)
- Both branches built with the same esbuild version (0.27.4)
- Same machine, same Node.js version (24.14.0)
