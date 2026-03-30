/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import '../lib/patternfly/patternfly-6-cockpit.scss';
import 'polyfills'; // once per application
import 'cockpit-dark-theme'; // once per page

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import { dialogsContext, type Dialogs } from "dialogs.js";
import { page_status } from "notifications";
import * as python from "python";
import * as timeformat from "timeformat";
import { superuser } from 'superuser';
import { PageLocationController } from "hooks";

import { service_tabs_suffixes } from "./service-tabs.js";

import s_bus from "./busnames.js";
import "./services.scss";

// side-effect imports: register custom elements
import '../lib/dialogs.js';
import '../lib/cockpit-components-empty-state.js';
import '../lib/cockpit-components-checkbox-select.js';
import '../lib/cockpit-components-table.js';
import '../lib/cockpit-components-dropdown.js';
import '../lib/cockpit-components-inline-notification.js';
import './service-tabs.js';
import './services-list.js';
import './service.js';
import './timer-dialog.js';

const _ = cockpit.gettext;

superuser.reload_page_on_change();

export const systemd_client: Record<string, any> = {
    system: cockpit.dbus(s_bus.BUS_NAME, { bus: "system", superuser: "try" }),
    user: cockpit.dbus(s_bus.BUS_NAME, { bus: "session" }),
};
const timedate_client = cockpit.dbus('org.freedesktop.timedate1');
export let clock_realtime_now = 0;
let monotonic_timer_base: number | null = null;

export const MAX_UINT64 = 2 ** 64 - 1;

function debug(...args: any[]) {
    if ((window as any).debugging == "all" || (window as any).debugging?.includes("services"))
        console.debug.apply(console, args);
}

export function updateTime() {
    python.spawn("import time; print(int(time.clock_gettime(time.CLOCK_REALTIME) * 1000000), int(time.clock_gettime(time.CLOCK_MONOTONIC) * 1000000))",
                 null, { err: "message" })
        .then((output: string) => {
            const [realtime_us, monotonic_us] = output.split(' ').map((t: string) => parseInt(t));
            clock_realtime_now = realtime_us / 1000;
            monotonic_timer_base = realtime_us - monotonic_us;
            debug("Read clocks with Python; realtime", clock_realtime_now, "monotonic base", monotonic_timer_base);
        })
        .catch((ex: any) => {
            console.log("Failed to read clocks with Python, using fallback:", ex.toString());
            Promise.allSettled([
                cockpit.spawn(["date", "+%s"]),
                cockpit.file("/proc/timer_list", { superuser: "try" }).read(),
            ]).then(([date_result, timer_list_result]: any) => {
                if (date_result.status === "fulfilled")
                    clock_realtime_now = parseInt(date_result.value) * 1000;
                else
                    return;

                if (timer_list_result.status === "fulfilled") {
                    const match = /now at (\d+) nsecs/.exec(timer_list_result.value);
                    if (match)
                        monotonic_timer_base = clock_realtime_now * 1000 - parseInt(match[1]) / 1000;
                    debug("Read clocks with fallback; realtime", clock_realtime_now, "monotonic base", monotonic_timer_base);
                }
            });
        });
}

/* ---- Services Page Body ---- */

@customElement('services-page-body')
class ServicesPageBody extends LitElement {
    @property() accessor owner = 'system';
    @property() accessor activeTab = 'service';
    @property({ type: Boolean }) accessor isLoading = false;

    @state() accessor #isFullyLoaded = false;
    @state() accessor #error: string | null = null;
    @state() accessor #pinnedUnits: string[] = [];
    @state() accessor #tick = 0; // force re-render

    #location = new PageLocationController(this);

    // data storage (not state - we force update manually)
    #units: Record<string, any> = {};
    #knownIds = new Set<string>();
    #timers: Record<string, any> | null = null;
    #unit_files: Record<string, any> = {};
    #seenActiveStates = new Set<string>();
    #seenUnitFileStates = new Set<string>();
    #reloading = false;

    #loadState: Record<string, string> = {};
    #activeState: Record<string, string> = {};
    #unitFileState: Record<string, string> = {};

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();

        this.#loadState = {
            stub: _("Stub"), loaded: "", "not-found": _("Not found"),
            "bad-setting": _("Bad setting"), error: _("Error"), merged: _("Merged"), masked: "",
        };
        this.#activeState = {
            active: _("Running"), reloading: _("Reloading"), inactive: _("Not running"),
            failed: _("Failed to start"), activating: _("Running"), deactivating: _("Not running"),
            maintenance: _("Maintenance"),
        };
        this.#unitFileState = {
            enabled: _("Enabled"), "enabled-runtime": _("Enabled"), disabled: _("Disabled"),
            linked: _("Linked"), "linked-runtime": _("Linked"), alias: _("Alias"),
            masked: _("Masked"), "masked-runtime": _("Masked"), static: _("Static"),
            invalid: _("Invalid"), indirect: _("Indirect"), generated: _("Generated"),
            transient: _("Transient"), bad: _("Bad"),
        };

        systemd_client[this.owner].wait(() => {
            systemd_client[this.owner].call(s_bus.O_MANAGER, s_bus.I_MANAGER, "Subscribe", null)
                .finally(() => this.#listUnits())
                .catch((error: any) => {
                    if (error.name != "org.freedesktop.systemd1.AlreadySubscribed" &&
                        error.name != "org.freedesktop.DBus.Error.FileExists")
                        this.#error = cockpit.format(_("Subscribing to systemd signals failed: $0"), error.toString());
                });
        }).catch((ex: any) => { this.#error = cockpit.format(_("Connecting to dbus failed: $0"), ex.toString()) });

        cockpit.addEventListener("visibilitychange", () => {
            if (!cockpit.hidden) {
                if (!this.#isFullyLoaded) this.#listUnits();
                else this.#tick++;
            }
        });

        systemd_client[this.owner].subscribe({
            interface: s_bus.I_PROPS, member: "PropertiesChanged"
        }, async (path: string, _iface: string, _signal: string, [iface, props]: [string, any]) => {
            if (this.isLoading || this.#reloading) return;
            if (!this.#isUnitHandled(path)) return;

            if (iface === s_bus.I_TIMER && this.#timers !== null) {
                if (!this.#timers[path]) this.#timers[path] = {};
                this.#addTimerProperties(props, this.#timers[path]);
                return;
            }
            if (iface !== s_bus.I_UNIT) return;

            let unit = this.#units[path];
            if (!unit) {
                try {
                    [props] = await systemd_client[this.owner].call(path, s_bus.I_PROPS, "GetAll", [s_bus.I_UNIT]);
                } catch { return; }
                unit = {};
                this.#units[path] = unit;
            }

            for (const prop of ["ActiveState", "LoadState", "Description", "Id", "UnitFileState"]) {
                if (props[prop]) unit[prop] = props[prop].v;
            }
            this.#knownIds.add(unit.Id);
            this.#processFailedUnits();
            this.#tick++;
        });

        systemd_client[this.owner].subscribe({ interface: s_bus.I_MANAGER, member: "UnitRemoved" },
            (_path: string, _iface: string, _signal: string, [_id, objpath]: [string, string]) => {
                if (this.#reloading) return;
                if (this.#units[objpath]?.UnitFileState === 'transient') {
                    this.#knownIds.delete(this.#units[objpath]?.Id);
                    delete this.#units[objpath];
                    this.#processFailedUnits();
                    this.#tick++;
                }
            });

        systemd_client[this.owner].subscribe({ interface: s_bus.I_MANAGER, member: "Reloading" },
            (_path: string, _iface: string, _signal: string, [reloading]: [boolean]) => {
                this.#reloading = reloading;
                if (!reloading && !this.isLoading) this.#listUnits();
            });

        addEventListener('storage', () => this.#loadPinnedUnits());
        this.#loadPinnedUnits();

        timedate_client.subscribe({
            path_namespace: "/org/freedesktop/timedate1",
            interface: s_bus.I_PROPS, member: "PropertiesChanged"
        }, updateTime);
        updateTime();
    }

    #loadPinnedUnits() {
        try {
            this.#pinnedUnits = JSON.parse(localStorage.getItem('systemd:pinnedUnits') || '[]') || [];
        } catch {
            this.#pinnedUnits = [];
        }
    }

    #isUnitHandled(name: string) {
        return service_tabs_suffixes.some(suffix => name.endsWith(suffix));
    }

    #isTemplate(id: string) {
        const tp = id.indexOf("@");
        const sp = id.lastIndexOf(".");
        return (tp != -1 && (tp + 1 == sp || tp + 1 == id.length));
    }

    #listFailedUnits() {
        return systemd_client[this.owner].call(s_bus.O_MANAGER, s_bus.I_MANAGER, "ListUnitsFiltered", [["failed"]])
            .then(([failed]: any) => {
                const units: Record<string, any> = {};
                failed.forEach(([Id, Description, LoadState, ActiveState, _s, _f, ObjectPath]: any) => {
                    if (!this.#isUnitHandled(Id)) return;
                    units[ObjectPath] = { Id, Description, LoadState, ActiveState };
                });
                this.#units = units;
                this.#processFailedUnits();
            })
            .catch((ex: any) => console.warn('ListUnitsFiltered failed: ', ex.toString()));
    }

    #listUnits() {
        if (cockpit.hidden) return this.#listFailedUnits();

        this.dispatchEvent(new CustomEvent('loading-change', { detail: { isLoading: true }, bubbles: true, composed: true }));

        const dbus = systemd_client[this.owner];
        const units: Record<string, any> = {};

        Promise.all([
            dbus.call(s_bus.O_MANAGER, s_bus.I_MANAGER, "ListUnits", null),
            dbus.call(s_bus.O_MANAGER, s_bus.I_MANAGER, "ListUnitFiles", null)
        ]).then(([[unitsResults], [unitFilesResults]]: any) => {
            this.#knownIds = new Set();

            unitsResults.forEach(([Id, Description, LoadState, ActiveState, _s, _f, ObjectPath]: any) => {
                if (!this.#isUnitHandled(Id)) return;
                if (LoadState !== 'not-found') this.#seenActiveStates.add(ActiveState);
                units[ObjectPath] = { Id, Description, LoadState, ActiveState };
                this.#knownIds.add(Id);
            });

            const unit_files: Record<string, any> = {};
            unitFilesResults.forEach(([UnitFilePath, UnitFileState]: any) => {
                const Id = UnitFilePath.split('/').pop();
                if (!this.#isUnitHandled(Id) || this.#isTemplate(Id)) return;
                this.#seenUnitFileStates.add(UnitFileState);
                const ActiveState = (UnitFileState === "alias") ? undefined : "inactive";
                unit_files[Id] = { Id, UnitFileState, ActiveState };
            });

            this.#units = units;
            this.#unit_files = unit_files;
            this.#processFailedUnits();
            this.#isFullyLoaded = true;
        })
            .catch((ex: any) => { this.#error = cockpit.format(_("Listing units failed: $0"), ex.toString()) })
            .finally(() => this.dispatchEvent(new CustomEvent('loading-change', { detail: { isLoading: false }, bubbles: true, composed: true })));
    }

    #loadTimers() {
        const dbus = systemd_client[this.owner];
        const promises: Promise<any>[] = [];
        this.#timers = {};

        Object.entries(this.#units).forEach(([path, unit]) => {
            if (unit.Id.endsWith(".timer")) {
                promises.push(dbus.call(path, s_bus.I_PROPS, "GetAll", [s_bus.I_TIMER])
                    .then(([props]: any) => {
                        this.#timers![path] = {};
                        this.#addTimerPropertiesFull(props, this.#timers![path]);
                    })
                    .catch((ex: any) => console.warn("Loading timer info for", path, "failed:", ex.toString())));
            }
        });
        Promise.allSettled(promises).then(() => { this.#tick++ });
    }

    #addTimerProperties(timer_props: any, unit: any) {
        const last_trigger_usec = timer_props.LastTriggerUSec.v;
        if (last_trigger_usec > 0 && last_trigger_usec < MAX_UINT64)
            unit.LastTriggerTime = timeformat.dateTime(last_trigger_usec / 1000);
        else
            unit.LastTriggerTime = _("unknown");

        const next_realtime = timer_props.NextElapseUSecRealtime?.v;
        const next_monotonic = timer_props.NextElapseUSecMonotonic?.v;
        let next_run_time = null;
        if (next_realtime > 0 && next_realtime < MAX_UINT64)
            next_run_time = next_realtime;
        else if (next_monotonic > 0 && next_monotonic < MAX_UINT64 && monotonic_timer_base !== null)
            next_run_time = next_monotonic + monotonic_timer_base;

        unit.NextRunTime = next_run_time ? timeformat.dateTime(next_run_time / 1000) : _("unknown");
    }

    #addTimerPropertiesFull(timer_props: any, unit: any) {
        this.#addTimerProperties(timer_props, unit);
        unit.TimersCalendar = timer_props.TimersCalendar.v;
        unit.TimersMonotonic = timer_props.TimersMonotonic.v;
    }

    #updateComputedProperties(unit: any) {
        unit.HasFailed = unit.ActiveState == "failed" || (
            unit.LoadState && unit.LoadState !== "loaded" && unit.LoadState !== "masked");
        unit.CombinedState = this.#activeState[unit.ActiveState] || unit.ActiveState;
        if (unit.LoadState && unit.LoadState !== "loaded" && unit.LoadState !== "masked")
            unit.CombinedState = cockpit.format("$0 ($1)", unit.CombinedState, this.#loadState[unit.LoadState]);
        unit.AutomaticStartup = this.#unitFileState[unit.UnitFileState] || unit.UnitFileState;
        unit.IsPinned = this.#pinnedUnits.includes(unit.Id);
    }

    #compareUnits(unit_a_t: [string, any], unit_b_t: [string, any]) {
        const unit_a = unit_a_t[1];
        const unit_b = unit_b_t[1];
        const failed_a = unit_a.HasFailed ? 1 : 0;
        const failed_b = unit_b.HasFailed ? 1 : 0;
        const pinned_a = this.#pinnedUnits.includes(unit_a.Id) ? 1 : 0;
        const pinned_b = this.#pinnedUnits.includes(unit_b.Id) ? 1 : 0;

        if (failed_a != failed_b) return failed_b - failed_a;
        else if (pinned_a != pinned_b) return pinned_b - pinned_a;
        else return unit_a_t[0].localeCompare(unit_b_t[0]);
    }

    #processFailedUnits() {
        const failed = new Set<string>();
        const tabErrors: Record<string, boolean> = {};

        Object.values(this.#units).forEach((u: any) => {
            if (u.ActiveState == "failed" && u.LoadState != "not-found") {
                const suffix = u.Id.substring(u.Id.lastIndexOf('.') + 1);
                if (service_tabs_suffixes.includes(suffix)) {
                    tabErrors[suffix] = true;
                    failed.add(u.Id);
                }
            }
        });
        this.dispatchEvent(new CustomEvent('tab-errors-change', { detail: { tabErrors }, bubbles: true, composed: true }));

        if (failed.size > 0) {
            page_status.set_own({
                type: "error",
                title: cockpit.format(cockpit.ngettext("$0 service has failed", "$0 services have failed", failed.size), failed.size),
                details: [...failed]
            });
        } else {
            page_status.set_own(null);
        }
    }

    #computeSelectedUnits() {
        void this.#tick; // reference for reactivity
        const unitType = '.' + this.activeTab;
        const options = cockpit.location.options;
        const currentTextFilter = decodeURIComponent((options as any).name || '').toLowerCase();
        const filters = {
            activeState: JSON.parse((options as any).activestate || '[]'),
            fileState: JSON.parse((options as any).filestate || '[]')
        };
        const selectedUnits: [string, any][] = [];
        const ids = new Set<string>();

        [...Object.entries(this.#units), ...Object.entries(this.#unit_files)].forEach(([idx, unit]) => {
            if (!unit.Id?.endsWith(unitType)) return;
            if (unit.LoadState === "not-found") return;
            if (ids.has(unit.Id)) return;
            ids.add(unit.Id);

            const UnitFileState = unit.UnitFileState ?? this.#unit_files[unit.Id]?.UnitFileState;

            if (currentTextFilter && !((unit.Description && unit.Description.toLowerCase().includes(currentTextFilter)) ||
                unit.Id.toLowerCase().includes(currentTextFilter)))
                return;

            if (filters.fileState.length && this.#unitFileState[UnitFileState] &&
                !filters.fileState.includes(this.#unitFileState[UnitFileState]))
                return;

            if (filters.activeState.length && this.#activeState[unit.ActiveState] &&
                !filters.activeState.includes(this.#activeState[unit.ActiveState]))
                return;

            const augmentedUnit = { ...unit, UnitFileState, ...this.#timers?.[idx] };
            this.#updateComputedProperties(augmentedUnit);
            selectedUnits.push([unit.Id, augmentedUnit]);
        });

        selectedUnits.sort((a, b) => this.#compareUnits(a, b));

        if (this.activeTab === 'timer' && this.#timers === null)
            this.#loadTimers();

        return selectedUnits;
    }

    #onOptionsChanged(options: Record<string, string>) {
        const currentOptions = { ...cockpit.location.options, ...options };
        if (!currentOptions.activestate || options.activestate == "[]")
            delete currentOptions.activestate;
        if (!currentOptions.filestate || options.filestate == "[]")
            delete currentOptions.filestate;
        if (!currentOptions.name)
            delete currentOptions.name;
        cockpit.location.replace(cockpit.location.path, currentOptions);
    }

    override render() {
        if (this.#error)
            return html`<cockpit-empty-state icon="exclamation-circle" title=${_("Loading of units failed")}>${this.#error}</cockpit-empty-state>`;

        const path = cockpit.location.path;
        if (path.length == 1) {
            const unit_id = path[0];
            return html`<service-page
                .unitIsValid=${(unitId: string) => this.#unit_files[unitId] || this.#knownIds.has(unitId)}
                .owner=${this.owner}
                .unitId=${unit_id}
                .dbusClient=${systemd_client[this.owner]}
                .addTimerProperties=${(props: any, unit: any) => this.#addTimerPropertiesFull(props, unit)}
                .pinnedUnits=${this.#pinnedUnits}>
            </service-page>`;
        }

        if (!this.#isFullyLoaded)
            return html`<cockpit-empty-state loading title=${_("Loading...")}>${_("Listing units")}</cockpit-empty-state>`;

        const fileStateDropdownOptions = [
            { value: 'enabled', label: _("Enabled") },
            { value: 'disabled', label: _("Disabled") },
            { value: 'static', label: _("Static") },
        ];
        this.#seenUnitFileStates.forEach(ufs => {
            if (!['enabled', 'disabled', 'static'].includes(ufs.split('-runtime')[0]))
                fileStateDropdownOptions.push({ value: ufs, label: this.#unitFileState[ufs] });
        });

        const activeStateDropdownOptions = [
            { value: 'active', label: _("Running") },
            { value: 'inactive', label: _("Not running") },
        ];
        this.#seenActiveStates.forEach(as_ => {
            if (!['active', 'activating', 'inactive', 'deactivating'].includes(as_))
                activeStateDropdownOptions.push({ value: as_, label: this.#activeState[as_] });
        });

        const options = cockpit.location.options as any;
        const currentTextFilter = decodeURIComponent(options.name || '');
        const filters = {
            activeState: JSON.parse(options.activestate || '[]'),
            fileState: JSON.parse(options.filestate || '[]'),
        };

        const selectedUnits = this.#computeSelectedUnits();

        return html`
            <section class="pf-v6-c-page__main-section">
                <div class="pf-v6-c-card pf-m-plain pf-m-compact">
                    <div class="pf-v6-c-card__header" id="services-card-header">
                        <div class="pf-v6-c-toolbar pf-m-sticky-top ct-compact services-toolbar" id="services-toolbar"
                             data-loading=${this.isLoading || nothing}>
                            <div class="pf-v6-c-toolbar__content">
                                <div class="pf-v6-c-toolbar__group pf-m-filter-group">
                                    <div class="pf-v6-c-toolbar__item">
                                        <input type="search" class="pf-v6-c-form-control services-text-filter" id="services-text-filter"
                                            placeholder=${_("Filter by name or description")}
                                            .value=${currentTextFilter}
                                            @input=${(e: Event) => this.#onOptionsChanged({ name: encodeURIComponent((e.target as HTMLInputElement).value) })} />
                                    </div>
                                    <div class="pf-v6-c-toolbar__item">
                                        <cockpit-checkbox-select
                                            .toggleContent=${_("Active state")}
                                            .selected=${filters.activeState.map((s: string) => s)}
                                            .options=${activeStateDropdownOptions.map((o: any) => ({ value: o.label, content: o.label }))}
                                            @select=${(e: CustomEvent) => {
                                                const { value, checked } = e.detail;
                                                const newState = checked
                                                    ? [...filters.activeState, value]
                                                    : filters.activeState.filter((v: string) => v !== value);
                                                this.#onOptionsChanged({
                                                    activestate: JSON.stringify(newState),
                                                    filestate: JSON.stringify(filters.fileState),
                                                });
                                            }}>
                                        </cockpit-checkbox-select>
                                    </div>
                                    <div class="pf-v6-c-toolbar__item">
                                        <cockpit-checkbox-select
                                            .toggleContent=${_("File state")}
                                            .selected=${filters.fileState.map((s: string) => s)}
                                            .options=${fileStateDropdownOptions.map((o: any) => ({ value: o.label, content: o.label }))}
                                            @select=${(e: CustomEvent) => {
                                                const { value, checked } = e.detail;
                                                const newState = checked
                                                    ? [...filters.fileState, value]
                                                    : filters.fileState.filter((v: string) => v !== value);
                                                this.#onOptionsChanged({
                                                    activestate: JSON.stringify(filters.activeState),
                                                    filestate: JSON.stringify(newState),
                                                });
                                            }}>
                                        </cockpit-checkbox-select>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <services-list
                        .units=${selectedUnits}
                        .isTimer=${this.activeTab == 'timer'}
                        @clear-all-filters=${() => this.#onOptionsChanged({ name: '', activestate: '[]', filestate: '[]' })}>
                    </services-list>
                </div>
            </section>`;
    }
}

/* ---- Top-level Services Page ---- */

@customElement('services-page')
class ServicesPage extends LitElement {
    @state() accessor #tabErrors: Record<string, boolean> = {};
    @state() accessor #loggedUser: string | null = null;
    @state() accessor #isLoading = false;

    #location = new PageLocationController(this);

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        cockpit.user().then((user: any) => { this.#loggedUser = user.name }).catch((ex: any) => console.warn(ex.message));
        superuser.addEventListener("changed", () => this.requestUpdate());
    }

    override render() {
        const options = cockpit.location.options as any;
        const activeTab = options.type || 'service';
        const owner = options.owner || 'system';
        const setOwner = (o: string) => cockpit.location.go(cockpit.location.path, { ...cockpit.location.options, owner: o });

        if (owner !== 'system' && owner !== 'user') {
            console.warn("not a valid location: " + JSON.stringify(cockpit.location));
            cockpit.location.go('');
            return;
        }

        return html`
            <cockpit-dialogs>
                <div class="pf-v6-c-page pf-m-no-sidebar">
                    ${cockpit.location.path.length == 0
                        ? html`
                            <section class="pf-v6-c-page__main-section services-header">
                                <div class="pf-v6-l-flex">
                                    <service-tabs .activeTab=${activeTab} .tabErrors=${this.#tabErrors}
                                        @tab-change=${(e: CustomEvent) => {
                                            cockpit.location.go(cockpit.location.path, { ...cockpit.location.options, type: e.detail.tab });
                                        }}>
                                    </service-tabs>
                                    <div class="pf-v6-l-flex__item pf-m-align-right">
                                        ${this.#loggedUser && this.#loggedUser !== 'root'
                                            ? html`<pf-v6-toggle-group>
                                                <pf-v6-toggle-group-item text=${_("System")} button-id="system"
                                                    ?selected=${owner == "system"} @click=${() => setOwner("system")}></pf-v6-toggle-group-item>
                                                <pf-v6-toggle-group-item text=${_("User")} button-id="user"
                                                    ?selected=${owner == "user"} @click=${() => setOwner("user")}></pf-v6-toggle-group-item>
                                            </pf-v6-toggle-group>`
                                            : nothing}
                                    </div>
                                    ${activeTab == "timer" && owner == "system" && superuser.allowed
                                        ? html`<create-timer-dialog-button .isLoading=${this.#isLoading} .owner=${owner}></create-timer-dialog-button>`
                                        : nothing}
                                </div>
                            </section>`
                        : nothing}
                    <services-page-body
                        .activeTab=${activeTab}
                        .owner=${owner}
                        .isLoading=${this.#isLoading}
                        @tab-errors-change=${(e: CustomEvent) => { this.#tabErrors = e.detail.tabErrors }}
                        @loading-change=${(e: CustomEvent) => { this.#isLoading = e.detail.isLoading }}>
                    </services-page-body>
                </div>
            </cockpit-dialogs>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'services-page-body': ServicesPageBody;
        'services-page': ServicesPage;
    }
}
