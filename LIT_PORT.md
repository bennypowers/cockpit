# Cockpit Lit Port

Tracking the migration of cockpit from React + PatternFly React to Lit + PF v6 web components.

## Goal

Produce concrete performance numbers (bundle size delta, render performance) demonstrating
the value of a web-components-as-core approach with optional framework wrappers.

## Key Decisions

### Component Source
- PF v6 web components sourced from `@../cem/serve/elements/`
- Vendored locally into `_vendor/elements/` with node import mapping
- PFE v6 is pre-release; ports are app-specific for now

### Icons
- Copy PFE 4's `pf-icon` element wholesale
- Maintain icon SVG library from `@patternfly/icons` (v6)

### Table (pf-v6-table)
Prior art: PFE4 `pf-table` in `@../patternfly/patternfly-elements/elements/pf-table/`
CSS from PF v6 (`@patternfly/patternfly`), verifiable at patternfly.org/components/table/

**Features needed (based on cockpit usage audit):**

| Feature | PFE4 has it? | Cockpit callers | Priority |
|---|---|---|---|
| Column sorting (click header, asc/desc) | Yes | 4 | High |
| Row expansion (toggle, expansion slot) | Yes | 7 | High |
| Empty state (message when no rows) | No | All | High |
| Compact variant | No (CSS) | Several | High |
| Hide header | No | 4 | Medium |
| Grid breakpoint (card layout on narrow) | No | 2 | Medium |
| Row selection (checkboxes) | No | 0 active | Low |
| New-item highlighting | No | 2 | Low |
| Custom sort methods | No | 1 | Low |

Not needed: compound expansion, sticky header, draggable rows, nested/tree tables

**Elements:** pf-v6-table, pf-v6-thead, pf-v6-tbody, pf-v6-tr, pf-v6-th, pf-v6-td, pf-v6-caption

**PoC note:** Current implementation uses light DOM for expedience (cockpit loads PF
CSS globally). Real PFE6 release should use shadow DOM with adopted stylesheets,
`::part` exports, and proper CSS encapsulation like the other CEM elements.

**Direct `<table>` usage** (metrics, selinux, storaged dialogs, credentials, sosreport)
uses raw `<table class="pf-v6-c-table">` for simple static tables -- no WC needed.

### Layout Components
- Flex, Stack, Grid, Split, Gallery, Bullseye are NOT web components
- These are a React-ism; ship as a stylesheet with `.pf-v6-l-*` CSS utility classes
- The eventual unified React package may wrap these as components, but not our concern here

### Form Strategy
- **FACE / ElementInternals / ariaIDL**
- Non-component-provided styling customizations (beyond CSS custom properties)
  must be catalogued and addressed one-by-one with `::part` or by adding
  CSS custom properties to the elements
- Clear developer guidance needed for devs used to React form patterns

### Build & Decorators
- Keep esbuild (`build.js`) as-is
- Use stage 3 decorators with `accessor` despite bulky downlevel output
- Selling point: "even smaller when decorators reach baseline"

### State Management
- Lit context for cross-component state where it makes sense
- Signals for app-level components (plugin pages, etc.)

### Table
- Build on PFE v4's incomplete `pf-table` implementation
- Needs: Table, Thead, Tbody, Tr, Th, Td, ExpandableRowContent, SortByDirection,
  TableText, TableVariant, TableGridBreakpoint

### Shared lib Components (`pkg/lib/cockpit-components-*.tsx`)
- Replace with Lit web components
- No fundamental React lock-in found -- all concepts are transparently portable
- See "Shared Component Migration Analysis" section below for full breakdown

### Routing & Architecture
- Keep the iframe-based plugin architecture as-is
- Web components are a natural fit for the "plugins are iframes" model
- This is partly why the cockpit team was keen on web components ~2 years ago,
  but was blocked by PFE v4 lacking needed elements and the PF v6 React requirement

### Plugin Page Structure (per upstream maintainer feedback)
- HTML files are the primary composition root, not a JS mount point
- Page-level structure (pf-v6-page, pf-v6-page-main, headings, cockpit-dialogs wrapper)
  lives in the HTML file using web components declaratively
- The JS module defines custom elements and wires cockpit SDK for state/interactivity
- No `DOMContentLoaded` bootstrapping, no `<div id="app">`, no wrapper element
  whose only job is to create other elements
- The `<script type="module">` at the bottom of the HTML loads the element definitions
- This replaces the React pattern of "HTML file exists to hold div#root"

### Scope
- Full removal of React, not a hybrid approach
- React 18.3.1 lacks proper web component interop (events, properties, booleans),
  so a piecemeal migration is not feasible -- it's all-or-nothing
- Target: cockpit core (shell + lib) and all built-in plugins

---

## Port Progress

### Scaffolding (complete)
- [x] `lit-port` branch
- [x] 41 pf-v6 web components vendored into `_vendor/elements/`
- [x] `pf-v6-icon` ported from PFE4 with Logger vendored into `_vendor/core/`
- [x] `package.json`: React/PF-React removed, Lit + @lit/context + esbuild-plugin-lit-css added
- [x] `tsconfig.json`: no JSX, moduleResolution: "bundler"
- [x] `build.js`: litCssPlugin for _vendor/ CSS, _vendor in node paths

### Foundation (complete, zero React imports in pkg/lib/)
- [x] `hooks.ts` -- React hooks -> Lit reactive controllers
- [x] `dialogs.ts` -- React Context -> @lit/context + `<cockpit-dialogs>`
- [x] All 19 cockpit-components-* ported
- [x] cockpit/dialog.ts -- plumbing preserved, porcelain rewritten
- [x] cockpit-connect-ssh.ts, serverTime.ts, utils.ts, superuser-dialogs.ts

### Shell (complete, 13 .ts files, builds clean)
- [x] shell.ts, frames.ts, idle.ts, failures.ts, nav.ts, hosts.ts, topnav.ts
- [x] shell-modals.ts, active-pages-modal.ts, credentials.ts, hosts_dialog.ts
- [x] router.jsx, state.tsx, util.tsx -- no React imports, kept as-is

### Plugins (10 of 11 complete)

| Plugin | Files | Status | Notes |
|--------|-------|--------|-------|
| sosreport | 1 | [x] complete | HTML-first |
| selinux | 1 | [x] complete | HTML-first, combined into single file |
| kdump | 1 | [x] complete | HTML-first, combined into single file |
| apps | 2 | [x] complete | HTML-first |
| metrics | 2 | [x] complete | HTML-first |
| packagekit | 5 | [x] complete | HTML-first |
| playground | 13 | [x] complete | HTML-first |
| users | 18 | [x] complete | HTML-first |
| networkmanager | 19 | [x] complete | HTML-first, 1 fix to interfaces.js |
| systemd | 28 | [x] complete | HTML-first, 1 syntax fix (terminal.ts) |
| **storaged** | **62** | [x] complete | **All 62 files ported, 0 React imports** |

### Storaged (remaining work)

62 JSX files, ~14K LOC. The largest and most interconnected plugin.

**Architecture:** Three hub files are imported by nearly everything:
- `pages.jsx` (866 LOC, 35 importers) -- page/card/table rendering system
- `dialog.jsx` (1527 LOC, 35 importers) -- dialog field/validation framework
- `storage-controls.jsx` (256 LOC, 24 importers) -- StorageButton, StorageBarMenu, etc.

**Approach: leaves first.** Previous attempts to port from the hub down failed
(agents produced broken code). Instead, port leaf files first -- they import the
hubs but are not imported by others. Once all leaves are ported, the hubs can be
ported last since their consumers are already Lit.

**Leaf files (0-1 importers, port first):**
- icons/gnome-icons.jsx
- drive/smart-details.jsx, drive/drive.jsx
- swap/swap.jsx
- iscsi/create-dialog.jsx, iscsi/session.jsx
- mdraid/create-dialog.jsx, mdraid/mdraid-disk.jsx, mdraid/mdraid.jsx
- btrfs/device.jsx, btrfs/utils.jsx, btrfs/filesystem.jsx, btrfs/subvolume.jsx, btrfs/volume.jsx
- crypto/tang.jsx, crypto/encryption.jsx, crypto/locked-encrypted-data.jsx, crypto/actions.jsx, crypto/keyslots.jsx
- filesystem/utils.jsx, filesystem/mismounting.jsx, filesystem/filesystem.jsx, filesystem/mounting-dialog.jsx
- lvm2/utils.jsx, lvm2/*.jsx (7 files)
- stratis/utils.jsx, stratis/*.jsx (5 files)
- block/*.jsx (7 files)
- nfs/nfs.jsx
- partitions/*.jsx (4 files)
- legacy-vdo/legacy-vdo.jsx
- overview/overview.jsx

**Mid-level files (port second):**
- anaconda.jsx, jobs-panel.jsx, logs-panel.jsx, multipath.jsx, plot.jsx

**Hub files (port last):**
- storage-controls.jsx (256 LOC)
- pages.jsx (866 LOC)
- dialog.jsx (1527 LOC)

**Entry point (port very last):**
- storaged.jsx + index.html

**Pure JS (no port needed):**
- client.js, utils.js, test-util.js

---

## PatternFly React Components in Use

### Core (`pkg/shell/`, `pkg/lib/`)

#### @patternfly/react-core (98 unique)

**Layout**
- [ ] Flex, FlexItem
- [ ] Grid, GridItem
- [ ] Stack, StackItem
- [ ] Split, SplitItem

**Page & Navigation**
- [ ] Page, PageSection, PageSidebar -- ported
- [ ] Masthead, MastheadContent -- ported
- [ ] Nav -- ported
- [ ] SkipToContent -- ported
- [ ] Toolbar, ToolbarContent, ToolbarItem, ToolbarGroup -- ported

**Modal & Overlay**
- [ ] Modal, ModalBody, ModalFooter, ModalHeader -- ported
- [ ] AboutModal
- [ ] Popover -- ported
- [ ] Tooltip, TooltipPosition

**Form & Input**
- [ ] Form, FormGroup, ActionGroup -- ported
- [ ] FormHelperText
- [ ] TextInput -- ported
- [ ] TextArea
- [ ] TextInputGroup, TextInputGroupMain, TextInputGroupUtilities -- ported
- [ ] Checkbox
- [ ] Radio
- [ ] HelperText, HelperTextItem
- [ ] FormSelect, FormSelectOption
- [ ] InputGroup, InputGroupItem
- [ ] Switch -- ported
- [ ] DatePicker
- [ ] TimePicker
- [ ] SearchInput
- [ ] Progress, ProgressMeasureLocation, ProgressSize

**Dropdown, Menu & Select**
- [ ] Dropdown, DropdownItem, DropdownList, DropdownGroup -- ported
- [ ] MenuToggle, MenuToggleElement, MenuToggleProps
- [ ] Menu, MenuContent, MenuItem, MenuList, MenuSearch, MenuSearchInput, MenuFooter -- ported
- [ ] Select, SelectOption, SelectList -- ported

**Content & Display**
- [ ] Button -- ported
- [ ] Alert, AlertActionCloseButton, AlertActionLink -- ported
- [ ] Badge -- ported
- [ ] Card, CardBody, CardHeader, CardTitle -- ported
- [ ] Content, ContentVariants
- [ ] ClipboardCopy, ClipboardCopyVariant
- [ ] Divider
- [ ] Icon
- [ ] Label, LabelGroup -- ported
- [ ] Spinner
- [ ] EmptyState, EmptyStateBody, EmptyStateFooter, EmptyStateActions
- [ ] ExpandableSection -- ported
- [ ] Tab, Tabs, TabTitleText -- ported
- [ ] ToggleGroup, ToggleGroupItem -- ported
- [ ] DataList, DataListCell, DataListItem, DataListItemCells, DataListItemRow
- [ ] DescriptionList, DescriptionListDescription, DescriptionListGroup, DescriptionListTerm

#### @patternfly/react-icons (25 unique)

- [ ] AngleLeftIcon, AngleRightIcon
- [ ] CheckIcon, CopyIcon
- [ ] CloseIcon
- [ ] CogIcon
- [ ] ContainerNodeIcon
- [ ] EllipsisVIcon
- [ ] ExclamationCircleIcon
- [ ] ExclamationTriangleIcon
- [ ] ExternalLinkAltIcon
- [ ] EyeIcon, EyeSlashIcon
- [ ] HelpIcon
- [ ] InfoCircleIcon
- [ ] LockIcon
- [ ] OutlinedQuestionCircleIcon
- [ ] PlusIcon
- [ ] SearchIcon
- [ ] SearchMinusIcon
- [ ] TimesIcon
- [ ] WarningTriangleIcon

#### @patternfly/react-table (8 unique)

All in `cockpit-components-table.tsx`:
- [ ] Table, Thead, Tbody, Tr, Th, Td, ExpandableRowContent, SortByDirection

---

### Plugins (additional components not in core)

#### @patternfly/react-core (additional to core list)

- [ ] Bullseye -- playground, storaged, users
- [ ] Gallery, GalleryItem -- metrics, networkmanager, packagekit, playground, systemd, users
- [ ] PageBreadcrumb -- apps, metrics, networkmanager, storaged, systemd, users
- [ ] PageGroup -- metrics
- [ ] Breadcrumb, BreadcrumbItem -- apps, metrics, networkmanager, storaged, systemd, users
- [ ] FormAlert -- systemd
- [ ] FormFieldGroup, FormFieldGroupHeader -- networkmanager (ported)
- [ ] FormSection -- kdump
- [ ] NumberInput -- systemd
- [ ] Slider -- storaged
- [ ] Truncate -- packagekit
- [ ] Title -- kdump, networkmanager
- [ ] CodeBlock, CodeBlockCode -- kdump, packagekit, selinux, sosreport, systemd
- [ ] AlertGroup -- selinux, storaged (ported)
- [ ] CardExpandableContent -- users
- [ ] CardFooter -- playground, systemd
- [ ] DataListAction -- apps, systemd
- [ ] DataListCheck -- networkmanager, storaged
- [ ] Nav, NavItem, NavList -- systemd (ported)
- [ ] OverflowMenu, OverflowMenuContent, OverflowMenuControl, OverflowMenuDropdownItem, OverflowMenuGroup, OverflowMenuItem -- users
- [ ] ToolbarFilter, ToolbarToggleGroup -- systemd
- [ ] ProgressVariant -- metrics, systemd
- [ ] List, ListItem -- storaged, systemd, users
- [ ] MenuToggleAction -- networkmanager, storaged, systemd
- [ ] EmptyStateVariant -- users

#### @patternfly/react-icons (additional to core)

- [ ] BarsIcon, BundleIcon, ConnectedIcon, EditIcon
- [ ] ExternalLinkSquareAltIcon, FilterIcon
- [ ] InProgressIcon, InfoIcon
- [ ] MinusIcon, PowerOffIcon, RebootingIcon, RedoIcon
- [ ] ThumbtackIcon, TrashIcon, UndoIcon, UploadIcon, UserIcon

#### @patternfly/react-table (additional to core)

- [ ] TableGridBreakpoint, TableText, TableVariant -- metrics, packagekit

---

## Port Status by CEM Element

Elements available in `@../cem/serve/elements/`:

| CEM Element | Covers PF React Component(s) | Vendored? |
|---|---|---|
| pf-v6-alert | Alert, AlertActionCloseButton, AlertActionLink | |
| pf-v6-alert-group | AlertGroup | |
| pf-v6-badge | Badge | |
| pf-v6-button | Button | |
| pf-v6-card | Card, CardBody, CardHeader, CardTitle, CardFooter, CardExpandableContent | |
| pf-v6-drawer | Drawer (not used by cockpit React, but may replace sidebar patterns) | |
| pf-v6-dropdown | Dropdown, DropdownItem, DropdownList, DropdownGroup | |
| pf-v6-expandable-section | ExpandableSection | |
| pf-v6-form | Form, ActionGroup | |
| pf-v6-form-field-group | FormFieldGroup, FormFieldGroupHeader | |
| pf-v6-form-group | FormGroup | |
| pf-v6-form-label | FormLabel | |
| pf-v6-label | Label, LabelGroup | |
| pf-v6-masthead | Masthead, MastheadContent | |
| pf-v6-menu | Menu, MenuContent, MenuList, MenuSearch, MenuSearchInput, MenuFooter | |
| pf-v6-menu-item | MenuItem | |
| pf-v6-modal | Modal, ModalBody, ModalFooter, ModalHeader | |
| pf-v6-navigation | Nav | |
| pf-v6-nav-group | NavGroup | |
| pf-v6-nav-item | NavItem | |
| pf-v6-nav-link | NavLink | |
| pf-v6-nav-list | NavList | |
| pf-v6-page | Page | |
| pf-v6-page-main | PageSection | |
| pf-v6-page-sidebar | PageSidebar | |
| pf-v6-popover | Popover | |
| pf-v6-select | Select, SelectOption, SelectList | |
| pf-v6-skip-to-content | SkipToContent | |
| pf-v6-switch | Switch | |
| pf-v6-tab | Tab, TabTitleText | |
| pf-v6-tabs | Tabs | |
| pf-v6-text-input | TextInput | |
| pf-v6-text-input-group | TextInputGroup, TextInputGroupMain, TextInputGroupUtilities | |
| pf-v6-toggle-group | ToggleGroup | |
| pf-v6-toggle-group-item | ToggleGroupItem | |
| pf-v6-toolbar | Toolbar, ToolbarContent | |
| pf-v6-toolbar-group | ToolbarGroup | |
| pf-v6-toolbar-item | ToolbarItem | |
| pf-v6-tree-item | TreeItem (not used by cockpit React) | |
| pf-v6-tree-view | TreeView (not used by cockpit React) | |

## Cleanup Tasks

### ~~Stale import paths~~ (fixed)
All 71 `.jsx` import references in storaged and shell have been updated to `.js`.

### node_modules workaround
Cockpit manages `node_modules` as a git submodule with a hash check.
Since `package.json` changed, the check fails. Workaround:
1. `tools/node-modules checkout --force`
2. `npm install`
3. The `tools/node-modules` call in `build.js` is commented out

### Cosmetic file extensions
3 shell files retain old extensions but contain no React:
- `pkg/shell/router.jsx`, `pkg/shell/state.tsx`, `pkg/shell/util.tsx`

---

## Missing Web Components (to revisit when WC ports exist)

Components that don't have pf-v6-* web component equivalents yet. These are
rendered using native HTML elements with PF v6 CSS classes, or native form
controls. When WC ports become available, these should be swapped in.

### Form Controls (no WC ports)

| Native Element | Replaces | Files Using |
|---|---|---|
| `<input type="checkbox">` | PF Checkbox | 27 |
| `<input type="radio">` | PF Radio | 11 |
| `<select>` | PF FormSelect | 27 |
| `<input type="range">` | PF Slider | 1 (storaged size-slider) |
| `<input type="text">` (some) | PF TextArea | handful |

### Data Display (CSS-only, no WC ports)

| CSS Class | Replaces | Files Using |
|---|---|---|
| `pf-v6-c-description-list` | PF DescriptionList | 37 (heaviest: storaged 27) |
| `pf-v6-c-table` | PF Table / react-table | 17 |
| `pf-v6-c-data-list` | PF DataList | 6 |
| `pf-v6-c-breadcrumb` | PF Breadcrumb | 9 |
| `pf-v6-c-empty-state` | PF EmptyState (used directly, not via `<cockpit-empty-state>`) | 8 |

### Feedback & Status (CSS-only, no WC ports)

| CSS Class / Element | Replaces | Files Using |
|---|---|---|
| `pf-v6-c-spinner` (span) | PF Spinner | 15 |
| `pf-v6-c-progress` (div) | PF Progress | 7 |
| `<hr>` | PF Divider | 15 |
| `title` attribute | PF Tooltip | several (lightweight usage) |
| `<pre><code>` | PF CodeBlock | 2 |

### Input Grouping (CSS-only)

| CSS Class | Replaces | Files Using |
|---|---|---|
| `pf-v6-c-input-group` | PF InputGroup | 6 |

### Heaviest users by plugin

| Plugin | checkbox | radio | select | table | desclist | spinner |
|---|---|---|---|---|---|---|
| storaged | 2 | 1 | 2 | 4 | **27** | 3 |
| networkmanager | 6 | 3 | **10** | 1 | 1 | 1 |
| systemd | 1 | 1 | **8** | 4 | 4 | 2 |
| users | 3 | 2 | 2 | 2 | 0 | 2 |
| packagekit | 2 | 2 | 1 | 1 | 1 | 1 |
| playground | 5 | 0 | 0 | 0 | 1 | 1 |
| lib | 3 | 2 | 3 | 1 | 0 | 1 |
| kdump | 1 | 0 | 1 | 0 | 1 | 1 |
| selinux | 1 | 0 | 0 | 1 | 0 | 1 |
| metrics | 1 | 0 | 0 | 1 | 1 | 0 |
| sosreport | 1 | 0 | 0 | 1 | 0 | 0 |
| apps | 0 | 0 | 0 | 0 | 0 | 1 |
| shell | 1 | 0 | 0 | 1 | 1 | 1 |
