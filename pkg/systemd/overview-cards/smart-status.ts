/*
 * Copyright (C) 2025 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

@customElement('smart-overview-status')
export class SmartOverviewStatus extends LitElement {
    @state() accessor #failingDisks = 0;
    @state() accessor #initDone = false;

    #drives_ata: any = null;
    #nvme_controller: any = null;

    override createRenderRoot() { return this; }

    override async connectedCallback() {
        super.connectedCallback();
        const udisksdbus = cockpit.dbus("org.freedesktop.UDisks2");
        this.#drives_ata = udisksdbus.proxies("org.freedesktop.UDisks2.Drive.Ata", "/org/freedesktop/UDisks2");
        this.#nvme_controller = udisksdbus.proxies("org.freedesktop.UDisks2.NVMe.Controller", "/org/freedesktop/UDisks2");

        this.#drives_ata.addEventListener("changed", () => this.#update());
        this.#nvme_controller.addEventListener("changed", () => this.#update());

        await Promise.all([this.#drives_ata.wait(), this.#nvme_controller.wait()]);
        this.#initDone = true;
        this.#update();
    }

    #update() {
        if (!this.#initDone) return;
        let count = 0;
        for (const drive of Object.keys(this.#drives_ata))
            if (this.#drives_ata[drive].SmartFailing) count++;
        for (const drive of Object.keys(this.#nvme_controller))
            if (this.#nvme_controller[drive].SmartCriticalWarning.length > 0) count++;
        this.#failingDisks = count;
    }

    override render() {
        if (!this.#initDone || this.#failingDisks === 0) return nothing;
        return html`
            <li id="smart-status">
                <div class="pf-v6-l-flex pf-m-space-items-sm">
                    <pf-v6-icon icon="exclamation-circle" set="fas" status="danger"></pf-v6-icon>
                    <a href="#" class="pf-v6-c-button pf-m-link pf-m-inline"
                       @click=${(ev: Event) => { ev.preventDefault(); cockpit.jump("/storage") }}>
                        ${cockpit.format(cockpit.ngettext("$0 disk is failing", "$0 disks are failing", this.#failingDisks), this.#failingDisks)}
                    </a>
                </div>
            </li>`;
    }
}

declare global { interface HTMLElementTagNameMap { 'smart-overview-status': SmartOverviewStatus; } }
