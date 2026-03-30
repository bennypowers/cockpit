/*
 * Copyright (C) 2018 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import 'cockpit-dark-theme'; // once per page
import '../lib/patternfly/patternfly-6-cockpit.scss';
import 'polyfills'; // once per application

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import * as timeformat from 'timeformat';
import { superuser } from "superuser";
import { dialogsContext, type Dialogs } from "dialogs.js";

import detect from "./hw-detect.js";
import kernelopt_sh from "kernelopt.sh";

import '../lib/dialogs.js';
import '../lib/cockpit-components-empty-state.js';
import '../lib/cockpit-components-table.js';
import '../lib/cockpit-components-privileged.js';
import '../lib/cockpit-components-inline-notification.js';

import "./hwinfo.scss";

const _ = cockpit.gettext;

let cachedMitigations: any;

function availableMitigations() {
    if (cachedMitigations !== undefined) return Promise.resolve(cachedMitigations);
    return Promise.all([cockpit.spawn(["lscpu"], { environ: ["LC_ALL=C.UTF-8"] }), cockpit.file("/proc/cmdline").read()])
        .then(values => {
            let threads_per_core;
            try { threads_per_core = Number(values[0].split('\n').find((l: string) => l.indexOf('Thread(s) per core:') !== -1)!.split(':')[1]); }
            catch { return { available: false }; }
            const nosmt_enabled = (values[1].indexOf("nosmt") !== -1 && values[1].indexOf("nosmt=") === -1) || values[1].indexOf("nosmt=force") !== -1;
            const nosmt_available = threads_per_core > 1 && (values[1].indexOf("nosmt=") === -1 || values[1].indexOf("nosmt=force") !== -1);
            const mitigations_match = values[1].match(/\bmitigations=(\S*)\b/);
            cachedMitigations = { available: nosmt_available, nosmt_enabled, mitigations_arg: mitigations_match ? mitigations_match[1] : undefined };
            return cachedMitigations;
        });
}

@customElement('hwinfo-page')
class HardwareInfo extends LitElement {
    @consume({ context: dialogsContext, subscribe: true }) accessor dialogs!: Dialogs;
    @state() accessor #info: any = null;
    @state() accessor #mitigationsAvailable = false;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        document.title = cockpit.gettext(document.title);
        detect().then((info: any) => { this.#info = info });
        availableMitigations().then(({ available }: any) => { this.#mitigationsAvailable = available });
    }

    override render() {
        if (!this.#info)
            return html`<cockpit-empty-state loading title=${_("Loading...")}></cockpit-empty-state>`;

        const info = this.#info;
        const sys = info.system;

        if ((!sys.name || !sys.version) && sys.alt_name && sys.alt_version) {
            sys.name = sys.alt_name;
            sys.version = sys.alt_version;
        }

        const bios_date = Date.parse(sys.bios_date);

        const onSecurityClick = this.#mitigationsAvailable
            ? () => this.dialogs.show(html`<cpu-mitigations-dialog></cpu-mitigations-dialog>`)
            : undefined;

        let pci = nothing;
        if (info.pci.length > 0) {
            pci = html`<cockpit-listing-table aria-label=${_("PCI")}
                .sortBy=${{ index: 0, direction: 'asc' }}
                .columns=${[
                    { title: _("Class"), sortable: true },
                    { title: _("Model"), sortable: true },
                    { title: _("Vendor"), sortable: true },
                    { title: _("Slot"), sortable: true }
                ]}
                .rows=${info.pci.map((dev: any) => ({
                    props: { key: dev.slot },
                    columns: [dev.cls, dev.model, dev.vendor, dev.slot]
                }))}></cockpit-listing-table>`;
        }

        let memory: any = nothing;
        if (info.memory.length > 0) {
            memory = html`<cockpit-listing-table aria-label=${_("Memory")}
                .columns=${[_("ID"), _("Memory technology"), _("Type"), _("Size"), _("State"), _("Rank"), _("Speed")]}
                .rows=${info.memory.map((dimm: any) => ({
                    props: { key: dimm.locator },
                    columns: [dimm.locator, dimm.technology, dimm.type, dimm.size, dimm.state, dimm.rank, dimm.speed]
                }))}></cockpit-listing-table>`;
        } else if (!superuser.allowed) {
            memory = html`<div class="pf-v6-c-empty-state"><div class="pf-v6-c-empty-state__content">${_("Viewing memory information requires administrative access.")}</div></div>`;
        }

        return html`
            <div class="pf-v6-c-page pf-m-no-sidebar">
                <nav class="pf-v6-c-breadcrumb" style="position:sticky;top:0;z-index:100;background:var(--pf-v6-global--BackgroundColor--100);padding:var(--pf-v6-global--spacer--md)">
                    <ol class="pf-v6-c-breadcrumb__list">
                        <li class="pf-v6-c-breadcrumb__item"><a class="pf-v6-c-breadcrumb__link" @click=${() => cockpit.jump("/system", cockpit.transport.host)}>${_("Overview")}</a></li>
                        <li class="pf-v6-c-breadcrumb__item"><span class="pf-v6-c-breadcrumb__link pf-m-current">${_("Hardware information")}</span></li>
                    </ol>
                </nav>
                <section class="pf-v6-c-page__main-section">
                    <div class="pf-v6-l-gallery pf-m-gutter">
                        <div class="pf-v6-c-card pf-m-plain">
                            <div class="pf-v6-c-card__header"><h2 class="pf-v6-c-card__title-text">${_("System information")}</h2></div>
                            <div class="pf-v6-c-card__body">
                                <div class="pf-v6-l-flex" id="hwinfo-system-info-list" style="flex-direction:row">
                                    <div class="hwinfo-system-info-list-item" style="flex:1">
                                        <dl class="pf-v6-c-description-list pf-m-horizontal-on-md">
                                            ${sys.type ? html`<div class="pf-v6-c-description-list__group"><dt class="pf-v6-c-description-list__term">${_("Type")}</dt><dd class="pf-v6-c-description-list__description">${sys.type}</dd></div>` : nothing}
                                            ${sys.name ? html`<div class="pf-v6-c-description-list__group"><dt class="pf-v6-c-description-list__term">${_("Name")}</dt><dd class="pf-v6-c-description-list__description">${sys.name}</dd></div>` : nothing}
                                            ${sys.version ? html`<div class="pf-v6-c-description-list__group"><dt class="pf-v6-c-description-list__term">${_("Version")}</dt><dd class="pf-v6-c-description-list__description">${sys.version}</dd></div>` : nothing}
                                        </dl>
                                    </div>
                                    <div class="hwinfo-system-info-list-item" style="flex:1">
                                        <dl class="pf-v6-c-description-list pf-m-horizontal-on-md">
                                            ${sys.bios_vendor ? html`
                                                <div class="pf-v6-c-description-list__group"><dt class="pf-v6-c-description-list__term">${_("BIOS")}</dt><dd class="pf-v6-c-description-list__description">${sys.bios_vendor}</dd></div>
                                                <div class="pf-v6-c-description-list__group"><dt class="pf-v6-c-description-list__term">${_("BIOS version")}</dt><dd class="pf-v6-c-description-list__description">${sys.bios_version}</dd></div>
                                                <div class="pf-v6-c-description-list__group"><dt class="pf-v6-c-description-list__term">${_("BIOS date")}</dt><dd class="pf-v6-c-description-list__description">${bios_date ? timeformat.date(bios_date) : sys.bios_date}</dd></div>
                                            ` : nothing}
                                            ${sys.nproc !== undefined ? html`
                                                <div class="pf-v6-c-description-list__group"><dt class="pf-v6-c-description-list__term">${_("CPU")}</dt><dd class="pf-v6-c-description-list__description">${sys.nproc > 1 ? `${sys.nproc}x ${sys.cpu_model}` : sys.cpu_model}</dd></div>
                                                ${onSecurityClick !== undefined ? html`
                                                    <div class="pf-v6-c-description-list__group"><dt class="pf-v6-c-description-list__term">${_("CPU security")}</dt><dd class="pf-v6-c-description-list__description">
                                                        <cockpit-privileged-button buttonId="cpu_mitigations" excuse=${_("The user $0 is not permitted to change cpu security mitigations")} variant="link"
                                                            @click=${onSecurityClick}>${_("Mitigations")}</cockpit-privileged-button>
                                                    </dd></div>` : nothing}
                                            ` : nothing}
                                        </dl>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div class="pf-v6-c-card pf-m-plain" id="pci-listing">
                            <div class="pf-v6-c-card__header"><h2 class="pf-v6-c-card__title-text">${_("PCI")}</h2></div>
                            <div class="pf-v6-c-card__body contains-list">${pci}</div>
                        </div>
                        <div class="pf-v6-c-card pf-m-plain" id="memory-listing">
                            <div class="pf-v6-c-card__header"><h2 class="pf-v6-c-card__title-text">${_("Memory")}</h2></div>
                            <div class="pf-v6-c-card__body contains-list">${memory}</div>
                        </div>
                    </div>
                </section>
            </div>`;
    }
}

@customElement('cpu-mitigations-dialog')
class CPUSecurityMitigationsDialog extends LitElement {
    @consume({ context: dialogsContext, subscribe: true }) accessor dialogs!: Dialogs;
    @state() accessor #nosmt: boolean | undefined = undefined;
    @state() accessor #alert: string | undefined = undefined;
    @state() accessor #rebooting = false;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        availableMitigations().then(({ nosmt_enabled }: any) => { this.#nosmt = nosmt_enabled });
    }

    #saveAndReboot() {
        let options: string[] = [];
        if (this.#nosmt) { options = ['set', 'nosmt']; }
        else {
            const ma = cachedMitigations.mitigations_arg;
            if (ma && ma.indexOf("nosmt") >= 0) {
                const new_args = ma.split(',').filter((opt: string) => opt != 'nosmt');
                options = ['set', 'mitigations=' + new_args.join(',')];
            } else {
                options = ['remove', 'nosmt'];
            }
        }
        cockpit.script(kernelopt_sh, options, { superuser: "require", err: "message" })
            .then(() => {
                cockpit.spawn(["shutdown", "--reboot", "now"], { superuser: "require", err: "message" })
                    .catch((error: any) => { this.#rebooting = false; this.#alert = error.message });
            })
            .catch((error: any) => { this.#rebooting = false; this.#alert = error.message });
        this.#rebooting = true;
    }

    override render() {
        return html`
            <pf-v6-modal id="cpu-mitigations-dialog" ?open=${true} position="top" variant="medium"
                @close=${() => this.dialogs.close()}>
                <span slot="header">${_("CPU security toggles")}</span>
                <p class="cpu-mitigations-dialog-info">${_("Software-based workarounds help prevent CPU security issues. These mitigations have the side effect of reducing performance. Change these settings at your own risk.")}</p>
                ${this.#nosmt !== undefined ? html`
                    <div class="pf-v6-c-data-list" role="list">
                        <div class="pf-v6-c-data-list__item" role="listitem">
                            <div class="pf-v6-c-data-list__item-row">
                                <div class="pf-v6-c-data-list__item-content">
                                    <div class="nosmt-heading">${_("Disable simultaneous multithreading")} (nosmt)</div>
                                    <small class="nosmt-read-more-link"><a href="https://access.redhat.com/security/vulnerabilities/L1TF" target="_blank" rel="noopener noreferrer"><pf-v6-icon icon="external-link-alt" set="fas"></pf-v6-icon> ${_("Read more...")}</a></small>
                                </div>
                                <div class="pf-v6-c-data-list__item-action" id="nosmt-switch">
                                    <label><input type="checkbox" role="switch" ?checked=${this.#nosmt} ?disabled=${this.#rebooting}
                                        @change=${(e: Event) => { this.#nosmt = (e.target as HTMLInputElement).checked }} /> </label>
                                </div>
                            </div>
                        </div>
                    </div>
                ` : nothing}
                ${this.#alert !== undefined ? html`<pf-v6-alert variant="danger"><span slot="header">${this.#alert}</span></pf-v6-alert>` : nothing}
                <pf-v6-button slot="footer" variant="danger" ?disabled=${this.#rebooting || this.#nosmt === undefined}
                    @click=${() => this.#saveAndReboot()}>${_("Save and reboot")}</pf-v6-button>
                <pf-v6-button slot="footer" variant="link" class="btn-cancel" ?disabled=${this.#rebooting}
                    @click=${() => this.dialogs.close()}>${_("Cancel")}</pf-v6-button>
            </pf-v6-modal>`;
    }
}

declare global { interface HTMLElementTagNameMap { 'hwinfo-page': HardwareInfo; 'cpu-mitigations-dialog': CPUSecurityMitigationsDialog; } }
