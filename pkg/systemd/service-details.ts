/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import s_bus from "./busnames.js";
import { systemd_client, MAX_UINT64 } from "./services.js";
import * as timeformat from "timeformat";
import { dialogsContext, type Dialogs } from "dialogs.js";

import './service-details.scss';

import { from_boot_usec, from_on_calendar } from "./timer-dialog-helpers.js";

const _ = cockpit.gettext;
const METRICS_POLL_DELAY = 30000;

export const CockpitManagedMarker = "# Managed by Cockpit.\n";

@customElement('service-confirm-dialog')
export class ServiceConfirmDialog extends LitElement {
    @property() accessor dialogId = '';
    @property() accessor dialogTitle = '';
    @property() accessor message: string | TemplateResult = '';
    @property() accessor confirmText = '';
    @property({ attribute: false }) accessor confirmAction: (() => void) | null = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    override createRenderRoot() { return this; }

    override render() {
        return html`
            <pf-v6-modal id=${this.dialogId} variant="medium" position="top" ?open=${true}
                @close=${() => this.dialogs.close()}>
                <span slot="header">${this.dialogTitle}</span>
                <div>${this.message}</div>
                ${this.confirmText && this.confirmAction
                    ? html`<pf-v6-button slot="footer" variant="danger" @click=${this.confirmAction}>${this.confirmText}</pf-v6-button>`
                    : nothing}
                <pf-v6-button slot="footer" variant="link" class="btn-cancel" @click=${() => this.dialogs.close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

@customElement('service-details-element')
export class ServiceDetails extends LitElement {
    @property({ attribute: false }) accessor unit: any = {};
    @property() accessor owner = 'system';
    @property({ type: Boolean }) accessor permitted = false;
    @property({ type: Boolean }) accessor loadingUnits = false;
    @property({ attribute: false }) accessor isValid: (id: string) => boolean = () => false;
    @property({ attribute: false }) accessor pinnedUnits: string[] = [];

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #waitsAction = false;
    @state() accessor #waitsFileAction = false;
    @state() accessor #unit_properties: Record<string, any> = {};
    @state() accessor #showDeleteDialog = false;
    @state() accessor #unitPaths: string[] = [];
    @state() accessor #cockpitManaged = false;
    @state() accessor #isPinned = false;

    #interval: ReturnType<typeof setInterval> | null = null;
    #unitType = '';
    #unitTypeCapitalized = '';

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#isPinned = this.pinnedUnits.includes(this.unit.Id);
        this.#unitType = this.unit.Id.split('.').slice(-1)[0];
        this.#unitTypeCapitalized = this.#unitType.charAt(0).toUpperCase() + this.#unitType.slice(1);

        if (this.unit.ActiveState == "active") {
            this.#doMemoryCurrentPolling();
            this.#interval = setInterval(() => this.#doMemoryCurrentPolling(), METRICS_POLL_DELAY);
        }

        if (this.unit.FragmentPath?.startsWith("/etc/systemd")) {
            cockpit.file(this.unit.FragmentPath).read()
                .then((content: string | null) => {
                    if (content?.startsWith(CockpitManagedMarker))
                        this.#cockpitManaged = true;
                });
        }
    }

    override updated(changedProperties: Map<string, unknown>) {
        if (changedProperties.has('unit')) {
            if (this.unit.ActiveState === 'active' && !this.#interval) {
                this.#doMemoryCurrentPolling();
                this.#interval = setInterval(() => this.#doMemoryCurrentPolling(), METRICS_POLL_DELAY);
            }
            if (this.unit.ActiveState === 'inactive' && this.#interval) {
                this.#doMemoryCurrentPolling();
                clearInterval(this.#interval);
                this.#interval = null;
            }
        }
        if (changedProperties.has('loadingUnits')) {
            this.#waitsAction = this.loadingUnits;
            this.#waitsFileAction = this.loadingUnits;
        }
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        if (this.#interval) clearInterval(this.#interval);
    }

    #doMemoryCurrentPolling() {
        systemd_client[this.owner].call(this.unit.path,
            "org.freedesktop.DBus.Properties", "Get",
            ["org.freedesktop.systemd1." + this.#unitTypeCapitalized, 'MemoryCurrent'])
            .then((result: any) => {
                const val = result[0] && result[0].v > 0 && result[0].v < MAX_UINT64 ? result[0].v : null;
                if (val !== this.#unit_properties.MemoryCurrent) {
                    this.#unit_properties = { ...this.#unit_properties, MemoryCurrent: val };
                }
            }, (ex: any) => console.log(ex.message));
    }

    #showNote(note: string) {
        this.dialogs.show(html`<service-confirm-dialog .dialogTitle=${_("Note")} .message=${note}></service-confirm-dialog>`);
    }

    #showError(error: string) {
        this.dialogs.show(html`<service-confirm-dialog .dialogTitle=${_("Error")} .message=${error}></service-confirm-dialog>`);
    }

    #onOnOffSwitch() {
        if (this.unit.UnitFileState === "enabled") {
            let promise;
            if (this.unit.ActiveState === "active" || this.unit.ActiveState === "activating")
                promise = this.#unitAction("StopUnit");
            else if (this.unit.ActiveState === "failed")
                promise = this.#unitAction("ResetFailedUnit", []);
            else
                promise = Promise.resolve();
            promise.then(() => this.#unitFileAction("DisableUnitFiles", undefined));
        } else {
            this.#unitFileAction("EnableUnitFiles", false)
                .then(() => {
                    if (this.unit.ActiveState !== "active" && this.unit.ActiveState !== "activating")
                        this.#unitAction("StartUnit");
                });
        }
    }

    #unitAction(method: string, extra_args?: any[], catchExc = true) {
        if (extra_args === undefined) extra_args = ["fail"];
        this.#waitsAction = true;
        const promise = systemd_client[this.owner].call(s_bus.O_MANAGER, s_bus.I_MANAGER, method, [this.unit.Names[0]].concat(extra_args));
        if (catchExc) {
            return promise.catch((error: any) => {
                this.#showError(error.toString());
                this.#waitsAction = false;
            });
        }
        return promise;
    }

    #pinUnit() {
        const newPinned = this.#isPinned
            ? this.pinnedUnits.filter((unitId: string) => unitId != this.unit.Id)
            : [...this.pinnedUnits, this.unit.Id];
        localStorage.setItem('systemd:pinnedUnits', JSON.stringify(newPinned));
        this.#isPinned = !this.#isPinned;
        dispatchEvent(new Event('storage'));
    }

    #unitFileAction(method: string, force: any, catchExc = true): any {
        this.#waitsFileAction = true;
        const args = [[this.unit.Names[0]], false] as any[];
        if (force !== undefined) args.push(force == "true");
        const promise = systemd_client[this.owner].call(s_bus.O_MANAGER, s_bus.I_MANAGER, method, args)
            .then(([results]: any) => {
                if (results.length == 2 && !results[0])
                    this.#showNote(_("This unit is not designed to be enabled explicitly."));
                return systemd_client[this.owner].call(s_bus.O_MANAGER, s_bus.I_MANAGER, "Reload", null);
            });
        if (catchExc) {
            return promise.catch((error: any) => {
                this.#showError(error.toString());
                this.#waitsFileAction = false;
            });
        }
        return promise;
    }

    #editTimerAction() {
        const timerName = this.unit.Id.slice(0, this.unit.Id.lastIndexOf("."));
        const serviceUnitName = timerName + ".service";
        const timerSettings = { name: timerName, description: this.unit.Description };

        let conditions: any = null;
        if (this.unit.TimersMonotonic.length > 0)
            conditions = from_boot_usec(this.unit.TimersMonotonic[0][1]);
        else if (this.unit.TimersCalendar.length > 0)
            conditions = from_on_calendar(this.unit.TimersCalendar.map((item: any) => item[1]));

        const getCommand = async (bus: any, svcName: string) => {
            const svcPath = await bus.call(s_bus.O_MANAGER, s_bus.I_MANAGER, "LoadUnit", [svcName]);
            const svcProps = await bus.call(svcPath[0], s_bus.I_PROPS, "GetAll", [s_bus.I_SERVICE]);
            const exec = svcProps[0].ExecStart.v;
            if (exec.length !== 1) return null;
            const [cmd, args] = exec[0];
            if (cmd !== "/bin/sh" || args.length !== 3 || args[1] != "-c") return null;
            return args[2];
        };

        getCommand(systemd_client[this.owner], serviceUnitName).then((command: string | null) => {
            const timer = { ...timerSettings, ...conditions, command };
            this.dialogs.show(html`<timer-dialog-element .owner=${this.owner} .timer=${timer}></timer-dialog-element>`);
        });
    }

    #deleteAction() {
        this.#getUnitPaths().then(unitPaths => {
            this.#unitPaths = unitPaths;
            this.#showDeleteDialog = true;
        });
    }

    async #getUnitPaths() {
        const paths = [this.unit.FragmentPath];
        await Promise.all(this.unit.Triggers.map(async (trigger: string) => {
            const unitPath = await cockpit.spawn(["systemctl", "show", "--value", "--property", "FragmentPath", trigger]);
            paths.push(unitPath.trim());
        })).catch((err: any) => console.error("failed to look up unit details:", err.toString()));
        return paths;
    }

    #deleteTimer() {
        if (this.#interval) { clearInterval(this.#interval); this.#interval = null; }
        const promises: Promise<any>[] = [];
        if (this.unit.ActiveState === "active" || this.unit.ActiveState === "activating")
            promises.push(this.#unitAction("StopUnit", undefined, false));
        if (this.unit.ActiveState === "failed")
            promises.push(this.#unitAction("ResetFailedUnit", undefined, false));
        if (this.unit.UnitFileState === "enabled")
            promises.push(this.#unitFileAction("DisableUnitFiles", undefined, false));
        return Promise.all(promises).then(() => {
            const deletions = this.#unitPaths.filter(path => path.startsWith("/etc/systemd/system"))
                .map(path => cockpit.file(path, { superuser: "required" }).replace(null));
            return Promise.all(deletions).then(() =>
                systemd_client[this.owner].call(s_bus.O_MANAGER, s_bus.I_MANAGER, "Reload", null)
                    .then(() => cockpit.jump("/system/services#/?type=timer"))
            );
        });
    }

    override render() {
        const active = this.unit.ActiveState === "active" || this.unit.ActiveState === "activating";
        const enabled = this.unit.UnitFileState === "enabled";
        const isStatic = this.unit.UnitFileState !== "disabled" && !enabled;
        const failed = this.unit.ActiveState === "failed";
        const masked = this.unit.LoadState === "masked";
        const unit = this.#unit_properties;
        const showAction = this.permitted || this.owner == "user";
        const isCustom = this.unit.FragmentPath.startsWith("/etc/systemd/system") && !masked;
        const isTimer = (this.#unitType === "timer");
        const isQuadlet = this.unit.SourcePath?.includes("/containers/systemd/");

        const hasLoadError = this.unit.LoadState !== "loaded" && this.unit.LoadState !== "masked";
        if (hasLoadError) {
            const path = "/system/services" + (this.owner === "user" ? "#/?owner=user" : "");
            const loadError = this.unit.LoadError ? this.unit.LoadError[1] : null;
            const title = loadError || _("Failed to load unit");
            return html`
                <cockpit-empty-state icon="exclamation-circle" title=${title}>
                    ${this.unit.Id}
                    <span slot="actions">
                        <a href="#" class="pf-v6-c-button pf-m-link" @click=${(ev: Event) => { ev.preventDefault(); cockpit.jump(path, cockpit.transport.host) }}>
                            ${_("View all services")}
                        </a>
                    </span>
                </cockpit-empty-state>`;
        }

        let statusItems: TemplateResult[] = [];

        if (masked) {
            statusItems.push(html`
                <div class="status-masked">
                    <pf-v6-icon icon="ban" set="fas" class="status-icon"></pf-v6-icon>
                    <span class="status">${_("Masked")}</span>
                    <span class="side-note font-xs">${_("Forbidden from running")}</span>
                </div>`);
        }

        if (!enabled && !active && !masked && !isStatic) {
            statusItems.push(html`
                <div class="status-disabled">
                    <pf-v6-icon icon="power-off" set="fas" class="status-icon"></pf-v6-icon>
                    <span class="status">${_("Disabled")}</span>
                </div>`);
        }

        if (failed) {
            statusItems.push(html`
                <div class="status-failed">
                    <pf-v6-icon icon="times-circle" set="fas" status="danger" class="status-icon"></pf-v6-icon>
                    <span class="status">${_("Failed to start")}</span>
                    ${showAction
                        ? html`<pf-v6-button variant="secondary" class="action-button"
                            @click=${() => this.#unitAction("StartUnit")}>${_("Start service")}</pf-v6-button>`
                        : nothing}
                </div>`);
        }

        if (!statusItems.length) {
            if (active) {
                statusItems.push(html`
                    <div class="status-running">
                        <pf-v6-icon icon="play" set="fas" status="success" class="status-icon"></pf-v6-icon>
                        <span class="status">${_("Running")}</span>
                        <span class="side-note font-xs">${_("Active since ") + timeformat.dateTime(this.unit.ActiveEnterTimestamp / 1000)}</span>
                    </div>`);
            } else {
                statusItems.push(html`
                    <div class="status-stopped">
                        <pf-v6-icon icon="power-off" set="fas" class="status-icon"></pf-v6-icon>
                        <span class="status">${_("Not running")}</span>
                    </div>`);
            }
        }

        if (isStatic && !masked) {
            statusItems.unshift(html`
                <div class="status-static">
                    <pf-v6-icon icon="moon" set="fas" class="status-icon"></pf-v6-icon>
                    <span class="status">${_("Static")}</span>
                    ${this.unit.WantedBy && this.unit.WantedBy.length > 0
                        ? html`
                            <span class="side-note font-xs">${_("Required by ")}</span>
                            <ul class="comma-list">
                                ${this.unit.WantedBy.map((u: string) => html`<li class="font-xs"><a href=${"#/" + u}>${u}</a></li>`)}
                            </ul>`
                        : nothing}
                </div>`);
        }

        if (!showAction && this.owner !== 'user') {
            statusItems.unshift(html`
                <div class="status-readonly">
                    <pf-v6-icon icon="user" set="fas" class="status-icon"></pf-v6-icon>
                    <span class="status">${_("Read-only")}</span>
                    <span class="side-note font-xs">${_("Requires administration access to edit")}</span>
                </div>`);
        }

        if (enabled) {
            statusItems.push(html`
                <div class="status-enabled">
                    <pf-v6-icon icon="check" set="fas" status="success" class="status-icon"></pf-v6-icon>
                    <span class="status">${_("Automatically starts")}</span>
                </div>`);
        }

        if (this.unit.NextRunTime || this.unit.LastTriggerTime) {
            statusItems.push(html`
                <div class="service-unit-triggers">
                    ${this.unit.NextRunTime ? html`<div class="service-unit-next-trigger">${cockpit.format("Next run: $0", this.unit.NextRunTime)}</div>` : nothing}
                    ${this.unit.LastTriggerTime ? html`<div class="service-unit-last-trigger">${cockpit.format("Last trigger: $0", this.unit.LastTriggerTime)}</div>` : nothing}
                </div>`);
        }

        if (this.#waitsAction || this.#waitsFileAction) {
            statusItems = [html`
                <div class="status-updating">
                    <span class="pf-v6-c-spinner pf-m-md status-icon" role="progressbar">
                        <span class="pf-v6-c-spinner__clipper"></span>
                        <span class="pf-v6-c-spinner__lead-ball"></span>
                        <span class="pf-v6-c-spinner__tail-ball"></span>
                    </span>
                    <span class="status">${_("Updating status...")}</span>
                </div>`];
        }

        const tooltipMessage = enabled ? _("Stop and disable") : _("Start and enable");

        const triggerRelationships = [
            { Name: _("Triggers"), Units: this.unit.Triggers },
            { Name: _("Triggered by"), Units: this.unit.TriggeredBy },
        ];

        const relationships = [
            { Name: _("Requires"), Units: this.unit.Requires },
            { Name: _("Requisite"), Units: this.unit.Requisite },
            { Name: _("Wants"), Units: this.unit.Wants },
            { Name: _("Binds to"), Units: this.unit.BindsTo },
            { Name: _("Part of"), Units: this.unit.PartOf },
            { Name: _("Required by"), Units: this.unit.RequiredBy },
            { Name: _("Requisite of"), Units: this.unit.RequisiteOf },
            { Name: _("Wanted by"), Units: this.unit.WantedBy },
            { Name: _("Bound by"), Units: this.unit.BoundBy },
            { Name: _("Consists of"), Units: this.unit.ConsistsOf },
            { Name: _("Conflicts"), Units: this.unit.Conflicts },
            { Name: _("Conflicted by"), Units: this.unit.ConflictedBy },
            { Name: _("Before"), Units: this.unit.Before },
            { Name: _("After"), Units: this.unit.After },
            { Name: _("On failure"), Units: this.unit.OnFailure },
            { Name: _("Propagates reload to"), Units: this.unit.PropagatesReloadTo },
            { Name: _("Reload propagated from"), Units: this.unit.ReloadPropagatedFrom },
            { Name: _("Joins namespace of"), Units: this.unit.JoinsNamespaceOf }
        ];

        const renderRelList = (rels: any[]) => rels
            .filter(rel => rel.Units && rel.Units.length > 0)
            .map(rel => html`
                <div class="pf-v6-c-description-list__group">
                    <dt class="pf-v6-c-description-list__term">${rel.Name}</dt>
                    <dd class="pf-v6-c-description-list__description" id=${rel.Name.split(" ").join("")}>
                        <ul class="comma-list">
                            ${rel.Units.map((u: string) => html`
                                <li><a href=${"#/" + u + (this.owner === "user" ? "?owner=user" : "")}
                                       class="pf-v6-c-button pf-m-link pf-m-inline ${!this.isValid(u) ? 'pf-m-disabled' : ''}">${u}</a></li>`)}
                        </ul>
                    </dd>
                </div>`);

        const triggerRelationshipsList = renderRelList(triggerRelationships);
        const extraRelationshipsList = renderRelList(relationships);

        const conditions = this.unit.Conditions;
        const notMetConditions: string[] = [];
        if (conditions)
            conditions.forEach((condition: any) => {
                if (condition[4] < 0)
                    notMetConditions.push(cockpit.format(_("Condition $0=$1 was not met"), condition[0], condition[3]));
            });

        // Kebab dropdown actions
        const kebabActions = this.#renderKebabActions(active, failed, enabled, masked, isStatic, isCustom, isTimer);

        return html`
            ${this.#showDeleteDialog
                ? html`<delete-modal-element
                    .name=${this.unit.Description}
                    .unitPaths=${this.#unitPaths}
                    @cancel=${() => { this.#showDeleteDialog = false }}
                    @delete=${() => this.#deleteTimer()}>
                </delete-modal-element>`
                : nothing}

            <div class="pf-v6-c-card pf-m-plain ct-card" id="service-details-unit">
                <div class="pf-v6-c-card__header">
                    <div class="pf-v6-l-flex service-top-panel pf-m-space-items-md pf-m-align-items-center">
                        <h2 class="pf-v6-c-card__title-text service-name">${this.unit.Description}</h2>
                        ${this.#isPinned
                            ? html`<span title=${_("Pinned unit")}>
                                <pf-v6-icon icon="thumbtack" set="fas" class="service-thumbtack-icon"></pf-v6-icon>
                            </span>`
                            : nothing}
                        ${showAction
                            ? html`
                                ${!masked && !isStatic
                                    ? html`<span title=${tooltipMessage}>
                                        <pf-v6-switch
                                            ?checked=${enabled}
                                            ?disabled=${this.#waitsAction || this.#waitsFileAction}
                                            aria-label=${tooltipMessage}
                                            @change=${() => this.#onOnOffSwitch()}>
                                        </pf-v6-switch>
                                    </span>`
                                    : nothing}
                                ${kebabActions}`
                            : nothing}
                    </div>
                </div>
                <div class="pf-v6-c-card__body">
                    <div class="pf-v6-l-stack pf-m-gutter">
                        <dl class="pf-v6-c-description-list pf-m-horizontal">
                            <div class="pf-v6-c-description-list__group">
                                <dt class="pf-v6-c-description-list__term">${_("Status")}</dt>
                                <dd class="pf-v6-c-description-list__description" id="statuses">${statusItems}</dd>
                            </div>
                            <div class="pf-v6-c-description-list__group">
                                <dt class="pf-v6-c-description-list__term">${_("Path")}</dt>
                                <dd class="pf-v6-c-description-list__description" id="path">${this.unit.FragmentPath}</dd>
                            </div>
                            ${unit.MemoryCurrent
                                ? html`<div class="pf-v6-c-description-list__group">
                                    <dt class="pf-v6-c-description-list__term">${_("Memory")}</dt>
                                    <dd class="pf-v6-c-description-list__description" id="memory">${cockpit.format_bytes(unit.MemoryCurrent)}</dd>
                                </div>`
                                : nothing}
                            ${this.unit.Listen && this.unit.Listen.length
                                ? html`<div class="pf-v6-c-description-list__group">
                                    <dt class="pf-v6-c-description-list__term">${_("Listen")}</dt>
                                    <dd class="pf-v6-c-description-list__description" id="listen">
                                        ${cockpit.format("$0 ($1)", this.unit.Listen[0][1], this.unit.Listen[0][0])}
                                    </dd>
                                </div>`
                                : nothing}
                            ${isQuadlet && cockpit.manifests?.podman?.capabilities?.includes("service-filtering")
                                ? html`<div class="pf-v6-c-description-list__group">
                                    <dt class="pf-v6-c-description-list__term">${_("Container")}</dt>
                                    <dd class="pf-v6-c-description-list__description" id="container">
                                        <a href="#" class="pf-v6-c-button pf-m-link pf-m-inline"
                                           @click=${(ev: Event) => { ev.preventDefault(); cockpit.jump(`/podman#/?service=${this.unit.Id}`) }}>
                                            ${_("View Podman container")}
                                        </a>
                                    </dd>
                                </div>`
                                : nothing}
                            ${notMetConditions.length > 0
                                ? html`<div class="pf-v6-c-description-list__group">
                                    <dt class="pf-v6-c-description-list__term failed">${_("Condition failed")}</dt>
                                    <dd class="pf-v6-c-description-list__description" id="condition">
                                        ${notMetConditions.map(cond => html`<div>${cond}</div>`)}
                                    </dd>
                                </div>`
                                : nothing}
                            ${triggerRelationshipsList}
                        </dl>
                        ${extraRelationshipsList.length
                            ? html`<pf-v6-expandable-section id="service-details-show-relationships"
                                toggleText=${triggerRelationshipsList.length ? _("Show more relationships") : _("Show relationships")}>
                                <dl class="pf-v6-c-description-list pf-m-horizontal">
                                    ${extraRelationshipsList}
                                </dl>
                            </pf-v6-expandable-section>`
                            : nothing}
                    </div>
                </div>
            </div>`;
    }

    #renderKebabActions(active: boolean, failed: boolean, enabled: boolean, masked: boolean, isStatic: boolean, isCustom: boolean, isTimer: boolean) {
        const disabled = this.#waitsAction || this.#waitsFileAction;

        const items: TemplateResult[] = [];

        if (masked) {
            items.push(html`<pf-v6-menu-item @click=${() => this.#unitFileAction("UnmaskUnitFiles", undefined)}>${_("Allow running (unmask)")}</pf-v6-menu-item>`);
        } else {
            if (active) {
                if (this.unit.CanReload)
                    items.push(html`<pf-v6-menu-item @click=${() => this.#unitAction("ReloadUnit")}>${_("Reload")}</pf-v6-menu-item>`);
                items.push(html`<pf-v6-menu-item @click=${() => this.#unitAction("RestartUnit")}>${_("Restart")}</pf-v6-menu-item>`);
                items.push(html`<pf-v6-menu-item @click=${() => this.#unitAction("StopUnit")}>${_("Stop")}</pf-v6-menu-item>`);
            } else {
                items.push(html`<pf-v6-menu-item @click=${() => this.#unitAction("StartUnit")}>${_("Start")}</pf-v6-menu-item>`);
            }

            if (isCustom && isTimer && this.#cockpitManaged) {
                items.push(html`<hr class="pf-v6-c-divider" />`);
                items.push(html`<pf-v6-menu-item @click=${() => this.#editTimerAction()}>${_("Edit")}</pf-v6-menu-item>`);
            }
            if (isCustom && isTimer) {
                if (!(isCustom && isTimer && this.#cockpitManaged))
                    items.push(html`<hr class="pf-v6-c-divider" />`);
                items.push(html`<pf-v6-menu-item class="pf-m-danger" @click=${() => this.#deleteAction()}>${_("Delete")}</pf-v6-menu-item>`);
            }

            if (items.length > 0)
                items.push(html`<hr class="pf-v6-c-divider" />`);

            if (failed)
                items.push(html`<pf-v6-menu-item @click=${() => this.#unitAction("ResetFailedUnit", [])}>${_("Clear 'Failed to start'")}</pf-v6-menu-item>`);

            items.push(html`<pf-v6-menu-item @click=${() => {
                this.dialogs.show(html`
                    <service-confirm-dialog dialogId="mask-service"
                        .dialogTitle=${_("Mask service")}
                        .message=${_("Masking service prevents all dependent units from running. This can have bigger impact than anticipated. Please confirm that you want to mask this unit.")}
                        .confirmText=${_("Mask service")}
                        .confirmAction=${() => {
                            this.#unitFileAction("MaskUnitFiles", false);
                            if (failed) this.#unitAction("ResetFailedUnit", []);
                            this.dialogs.close();
                        }}>
                    </service-confirm-dialog>`);
            }}>${_("Disallow running (mask)")}</pf-v6-menu-item>`);

            items.push(html`<hr class="pf-v6-c-divider" />`);
            items.push(html`<pf-v6-menu-item @click=${() => this.#pinUnit()}>${this.#isPinned ? _("Unpin unit") : _("Pin unit")}</pf-v6-menu-item>`);
        }

        return html`
            <cockpit-kebab-dropdown id="service-actions" ?disabled=${disabled} title=${_("Additional actions")}>
                ${items}
            </cockpit-kebab-dropdown>`;
    }
}

@customElement('delete-modal-element')
export class DeleteModal extends LitElement {
    @property() accessor name = '';
    @property({ attribute: false }) accessor unitPaths: string[] = [];

    @state() accessor #inProgress = false;
    @state() accessor #dialogError: string | undefined = undefined;

    override createRenderRoot() { return this; }

    override render() {
        return html`
            <pf-v6-modal variant="medium" position="top" ?open=${true}
                @close=${() => this.dispatchEvent(new CustomEvent('cancel'))}>
                <span slot="header">
                    <pf-v6-icon icon="exclamation-triangle" set="fas" status="warning"></pf-v6-icon>
                    ${cockpit.format(_("Confirm deletion of $0"), this.name)}
                </span>
                <div class="pf-v6-l-stack pf-m-gutter">
                    ${this.#dialogError
                        ? html`<cockpit-modal-error .dialogError=${_("Timer deletion failed")} .dialogErrorDetail=${this.#dialogError}></cockpit-modal-error>`
                        : nothing}
                    <div class="pf-v6-l-flex" style="flex-direction:column">
                        <p>${_("Deletion will remove the following files:")}</p>
                        <ul class="pf-v6-c-list">
                            ${this.unitPaths.map(item => html`<li>${item}</li>`)}
                        </ul>
                    </div>
                </div>
                <pf-v6-button slot="footer" id="delete-timer-modal-btn" variant="danger"
                    ?disabled=${this.#inProgress} ?loading=${this.#inProgress}
                    @click=${() => {
                        this.#inProgress = true;
                        this.dispatchEvent(new CustomEvent('delete'));
                    }}>
                    ${_("Delete")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" ?disabled=${this.#inProgress}
                    @click=${() => this.dispatchEvent(new CustomEvent('cancel'))}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'service-confirm-dialog': ServiceConfirmDialog;
        'service-details-element': ServiceDetails;
        'delete-modal-element': DeleteModal;
    }
}
