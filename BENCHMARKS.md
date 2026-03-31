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

Not yet measured. Requires a running cockpit instance with Chrome DevTools
Performance tracing or Lighthouse. Expected improvements:

- No virtual DOM diffing (Lit updates only changed DOM nodes directly)
- No synthetic event system overhead
- No React reconciler scheduling
- Web components use native browser custom element lifecycle
- Shadow DOM isolation prevents style recalculation cascades (for elements
  that use shadow DOM; PoC uses light DOM for most elements)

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
