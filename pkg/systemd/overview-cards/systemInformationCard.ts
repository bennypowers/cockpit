/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import * as machine_info from "machine-info.js";
import * as timeformat from "timeformat";

import "./systemInformationCard.scss";

const _ = cockpit.gettext;

@customElement('system-information-card')
export class SystemInformationCard extends LitElement {
    @state() accessor #machineID: string | null = null;
    @state() accessor #model: string | null = null;
    @state() accessor #assetTag: string | null = null;
    @state() accessor #systemUptime: string | null = null;

    #uptimeTimer: any = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#getDMIInfo();
        this.#getMachineId();
        this.#getSystemUptime();
        this.#uptimeTimer = setInterval(() => this.#getSystemUptime(), 60000);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        clearInterval(this.#uptimeTimer);
    }

    #getMachineId() {
        const machine_id = cockpit.file("/etc/machine-id");
        machine_id.read()
            .then((machineID: string) => { this.#machineID = machineID })
            .catch((ex: any) => console.error("Error reading machine id", ex.toString()))
            .finally(machine_id.close);
    }

    #getDMIInfo() {
        machine_info.dmi_info().then((fields: any) => {
            let vendor = fields.sys_vendor;
            let name = fields.product_name;
            if (!vendor || !name) { vendor = fields.board_vendor; name = fields.board_name; }
            this.#model = (vendor && name) ? vendor + " " + name : null;
            this.#assetTag = fields.product_serial || fields.chassis_serial;
        }).catch(() => {
            machine_info.devicetree_info()
                .then((fields: any) => { this.#assetTag = fields.serial; this.#model = fields.model; })
                .catch(() => { this.#assetTag = null; this.#model = null; });
        });
    }

    #getSystemUptime() {
        cockpit.file("/proc/uptime").read()
            .then((content: string) => {
                const uptime = parseFloat(content.split(' ')[0]);
                const bootTime = new Date().valueOf() - uptime * 1000;
                this.#systemUptime = timeformat.distanceToNow(bootTime);
            })
            .catch((ex: any) => console.error("Error reading system uptime", ex.toString()));
    }

    override render() {
        return html`
            <div class="pf-v6-c-card system-information">
                <div class="pf-v6-c-card__title">${_("System information")}</div>
                <div class="pf-v6-c-card__body">
                    <pf-v6-table compact grid-breakpoint="grid-md">
                        <tbody class="pf-v6-c-table__tbody">
                            ${this.#model ? html`<pf-v6-tr class="pf-v6-c-table__tr"><pf-v6-th class="pf-v6-c-table__th" scope="row">${_("Model")}</pf-v6-th><pf-v6-td class="pf-v6-c-table__td"><div id="system_information_hardware_text">${this.#model}</div></pf-v6-td></pf-v6-tr>` : nothing}
                            ${this.#assetTag ? html`<pf-v6-tr class="pf-v6-c-table__tr"><pf-v6-th class="pf-v6-c-table__th" scope="row">${_("Asset tag")}</pf-v6-th><pf-v6-td class="pf-v6-c-table__td"><div id="system_information_asset_tag_text">${this.#assetTag}</div></pf-v6-td></pf-v6-tr>` : nothing}
                            <pf-v6-tr class="pf-v6-c-table__tr"><pf-v6-th class="pf-v6-c-table__th system-information-machine-id" scope="row">${_("Machine ID")}</pf-v6-th><pf-v6-td class="pf-v6-c-table__td"><div id="system_machine_id">${this.#machineID}</div></pf-v6-td></pf-v6-tr>
                            <pf-v6-tr class="pf-v6-c-table__tr"><pf-v6-th class="pf-v6-c-table__th system-information-uptime" scope="row">${_("Up since")}</pf-v6-th><pf-v6-td class="pf-v6-c-table__td"><div id="system_uptime">${this.#systemUptime}</div></pf-v6-td></pf-v6-tr>
                        </pf-v6-tbody>
                    </pf-v6-table>
                </div>
                <div class="pf-v6-c-card__footer">
                    <a href="#" class="pf-v6-c-button pf-m-link pf-m-inline"
                       @click=${(ev: Event) => { ev.preventDefault(); cockpit.jump("/system/hwinfo", cockpit.transport.host) }}>
                        ${_("View hardware details")}
                    </a>
                </div>
            </div>`;
    }
}

declare global { interface HTMLElementTagNameMap { 'system-information-card': SystemInformationCard; } }
