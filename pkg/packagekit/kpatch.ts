/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import cockpit from "cockpit";
import { proxy as serviceProxy } from "service";
import { install_dialog } from "cockpit-components-install-dialog.ts";
import { getPackageManager } from "packagemanager";

const _ = cockpit.gettext;

@customElement('pk-kpatch-settings')
export class KpatchSettings extends LitElement {
    @property({ type: Boolean }) accessor privileged = false;

    @state() accessor #loaded = false;
    @state() accessor #auto: boolean | null = null;
    @state() accessor #enabled: boolean | null = null;
    @state() accessor #missing: string[] = [];
    @state() accessor #unavailable: string[] = [];
    @state() accessor #error = "";
    @state() accessor #updating = false;
    @state() accessor #showModal = false;
    @state() accessor #applyCheckbox = false;
    @state() accessor #justCurrent: boolean | null = null;
    @state() accessor #kernelName = "";
    @state() accessor #patchName: string | null = null;
    @state() accessor #patchInstalled: boolean | null = null;
    @state() accessor #patchUnavailable: boolean | null = null;
    @state() accessor #packageManager: any = null;

    #kpatchService: any;

    override createRenderRoot() { return this; }

    #current(enabled: boolean | null, installed: boolean | null, unavailable: boolean | null) {
        return enabled && (installed || unavailable);
    }

    override async connectedCallback() {
        super.connectedCallback();
        this.#kpatchService = serviceProxy("kpatch");
        this.#kpatchService.addEventListener('changed', () => {
            const current = this.#current(this.#kpatchService.enabled, this.#patchInstalled, this.#patchUnavailable);
            this.#enabled = this.#kpatchService.enabled;
            this.#justCurrent = current && !this.#auto;
            this.#applyCheckbox = !!current;
        });

        const packageManager = await getPackageManager();
        this.#packageManager = packageManager;
        try {
            const d = await packageManager.check_missing_packages(["kpatch", "kpatch-dnf"]);
            await this.#checkSetup();
            this.#loaded = true;
            this.#unavailable = d.unavailable_names || [];
            this.#missing = d.missing_names || [];
        } catch (e) {
            console.log("Could not determine kpatch availability:", JSON.stringify(e));
        }
    }

    async #checkSetup() {
        const kpatch_promise = cockpit.file("/etc/dnf/plugins/kpatch.conf").read()
            .then((data: string | null) => {
                if (data) {
                    const auto = /autoupdate\s*=\s*True/i.test(data);
                    const current = this.#current(this.#enabled, this.#patchInstalled, this.#patchUnavailable);
                    this.#auto = !!auto;
                    this.#justCurrent = current && !auto;
                    this.#applyCheckbox = !!current;
                }
            })
            .catch(() => true);

        const uname_promise = cockpit.spawn(["uname", "-r"])
            .then(async (data: string) => {
                const fields = data.split("-");
                if (!fields[1]) return;
                const kpp_kernel_version = fields[0].replaceAll(".", "_");
                let release = fields[1].split(".");
                release = release.slice(0, release.length - 2);
                const kpp_kernel_release = release.join("_");
                const patch_name = ["kpatch-patch", kpp_kernel_version, kpp_kernel_release].join("-");
                const d = await this.#packageManager.check_missing_packages([patch_name]);
                const installed = (d.unavailable_names || []).length === 0 && (d.missing_names || []).length === 0;
                const unavailable = (d.unavailable_names || []).length > 0;
                const current = this.#current(this.#enabled, installed, unavailable);
                this.#kernelName = data;
                this.#patchName = patch_name;
                this.#patchInstalled = installed;
                this.#patchUnavailable = unavailable;
                this.#justCurrent = current && !this.#auto;
                this.#applyCheckbox = !!current;
            })
            .catch((err: any) => console.error("Could not determine kpatch packages:", JSON.stringify(err)));

        return Promise.allSettled([kpatch_promise, uname_promise]);
    }

    #handleInstall() {
        this.#updating = true;
        install_dialog(this.#missing)
            .then(() => { this.#missing = []; this.#updating = false; })
            .catch(() => { this.#updating = false; });
    }

    #onClose() {
        const current = this.#current(this.#enabled, this.#patchInstalled, this.#patchUnavailable);
        this.#justCurrent = current && !this.#auto;
        this.#applyCheckbox = !!current;
        this.#showModal = false;
        this.#error = "";
    }

    #handleChange() {
        this.#updating = true;

        if (this.#applyCheckbox) {
            let install: Promise<any>;
            if (this.#justCurrent) {
                install = new Promise((resolve, reject) => {
                    cockpit.spawn(["dnf", "-y", "kpatch", "manual"], { superuser: "require", err: "message" })
                        .then(() => {
                            if (!this.#patchUnavailable && !this.#patchInstalled)
                                cockpit.spawn(["dnf", "-y", "install", this.#patchName!], { superuser: "require", err: "message" }).then(resolve).catch(reject);
                            else
                                resolve(undefined);
                        })
                        .catch(reject);
                });
            } else {
                install = cockpit.spawn(["dnf", "-y", "kpatch", "auto"], { superuser: "require", err: "message" });
            }
            install
                .then(() => this.#kpatchService.enable().then(() => this.#kpatchService.start().then(() => { this.#showModal = false; this.#error = ""; })))
                .catch((e: any) => { this.#error = e.toString(); })
                .finally(() => this.#checkSetup().then(() => { this.#updating = false; }));
        } else {
            cockpit.spawn(["dnf", "-y", "kpatch", "manual"], { superuser: "require", err: "message" })
                .then(() => this.#kpatchService.disable().then(() => this.#kpatchService.stop().then(() => { this.#showModal = false; this.#error = ""; })))
                .catch((e: any) => { this.#error = e.toString(); })
                .finally(() => this.#checkSetup().then(() => { this.#updating = false; }));
        }
    }

    override render() {
        let stateText;
        let actionText = _("Edit");
        let action = () => { this.#showModal = true; };

        if (this.#loaded === false || this.#patchName === null) {
            stateText = html`<pf-v6-spinner size="md"></pf-v6-spinner>`;
        } else if (this.#unavailable.length > 0) {
            stateText = html`
                <pf-v6-popover body=${this.#unavailable.join(", ")}>
                    <span>${_("Not available")} &nbsp;
                        <svg class="ct-info-circle pf-v6-svg" fill="currentColor" height="1em" width="1em" viewBox="0 0 512 512"><path d="M256 8C119.043 8 8 119.083 8 256c0 136.997 111.043 248 248 248s248-111.003 248-248C504 119.083 392.957 8 256 8zm0 110c23.196 0 42 18.804 42 42s-18.804 42-42 42-42-18.804-42-42 18.804-42 42-42zm56 254c0 6.627-5.373 12-12 12h-88c-6.627 0-12-5.373-12-12v-24c0-6.627 5.373-12 12-12h12v-64h-12c-6.627 0-12-5.373-12-12v-24c0-6.627 5.373-12 12-12h64c6.627 0 12 5.373 12 12v100h12c6.627 0 12 5.373 12 12v24z"/></svg>
                    </span>
                </pf-v6-popover>`;
        } else if (this.#missing.length > 0) {
            stateText = _("Not installed");
            actionText = _("Install");
            action = () => this.#handleInstall();
        } else if (!this.#enabled) {
            stateText = _("Disabled");
            actionText = _("Enable");
        } else {
            stateText = _("Enabled");
        }

        const kernel_name = this.#kernelName ? " (" + this.#kernelName + ")" : "";

        return html`
            <div id="kpatch-settings">
                <div class="pf-v6-l-flex" style="align-items: center">
                    <div class="pf-v6-l-flex pf-m-grow" style="align-items: baseline">
                        <b>${_("Kernel live patching")}</b>
                        <span>${stateText}</span>
                    </div>
                    <pf-v6-button variant="secondary" size="sm"
                                  ?disabled=${!this.privileged || this.#updating || !this.#loaded || this.#unavailable.length > 0}
                                  @click=${action}>
                        ${actionText}
                    </pf-v6-button>
                </div>
            </div>
            ${this.#showModal ? html`
                <pf-v6-modal position="top" variant="small" id="kpatch-setup" open
                             @close=${() => this.#onClose()}>
                    <span slot="header">${_("Kernel live patch settings")}</span>
                    ${this.#error ? html`<pf-v6-alert variant="danger" inline><span slot="header">${this.#error}</span></pf-v6-alert>` : nothing}
                    <form class="pf-v6-c-form">
                        <div class="pf-v6-c-check">
                            <input class="pf-v6-c-check__input" type="checkbox" id="apply-kpatch"
                                   .checked=${this.#applyCheckbox}
                                   @change=${(e: any) => { this.#applyCheckbox = e.target.checked; }}>
                            <label class="pf-v6-c-check__label" for="apply-kpatch">${_("Apply kernel live patches")}</label>
                            <div class="pf-v6-c-check__body">
                                <div class="pf-v6-c-radio">
                                    <input class="pf-v6-c-radio__input" type="radio" id="current-future"
                                           name="kpatch-scope" ?disabled=${!this.#applyCheckbox}
                                           .checked=${!this.#justCurrent}
                                           @change=${() => { this.#justCurrent = false; }}>
                                    <label class="pf-v6-c-radio__label" for="current-future">${_("for current and future kernels")}</label>
                                </div>
                                <div class="pf-v6-c-radio">
                                    <input class="pf-v6-c-radio__input" type="radio" id="current-only"
                                           name="kpatch-scope" ?disabled=${!this.#applyCheckbox}
                                           .checked=${this.#justCurrent}
                                           @change=${() => { this.#justCurrent = true; }}>
                                    <label class="pf-v6-c-radio__label" for="current-only">${_("for current kernel only")}${kernel_name}</label>
                                </div>
                            </div>
                        </div>
                    </form>
                    <pf-v6-button slot="footer" variant="primary"
                                  ?disabled=${this.#updating}
                                  @click=${() => this.#handleChange()}>
                        ${this.#updating ? html`<pf-v6-spinner size="md" class="pf-m-inline"></pf-v6-spinner>` : nothing}
                        ${_("Save")}
                    </pf-v6-button>
                    <pf-v6-button slot="footer" variant="link"
                                  ?disabled=${this.#updating}
                                  @click=${() => this.#onClose()}>
                        ${_("Cancel")}
                    </pf-v6-button>
                </pf-v6-modal>` : nothing}`;
    }
}

@customElement('pk-kpatch-status')
export class KpatchStatus extends LitElement {
    @state() accessor #loaded: string[] = [];
    @state() accessor #installed: string[] = [];

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        cockpit.spawn(["kpatch", "list"], { superuser: "try", err: "ignore", environ: ["LC_MESSAGES=C"] })
            .then((m: string) => {
                const parts = m.trim().split("\n\n");
                if (parts.length !== 2 || !parts[0].startsWith("Loaded patch modules:") || !parts[1].startsWith("Installed patch modules:")) {
                    console.warn("Unexpected output from `kpatch list`", m);
                    return;
                }
                this.#loaded = parts[0].split("\n").slice(1).map((i: string) => i.split(" ")[0]);
                this.#installed = parts[1].split("\n").slice(1).map((i: string) => i.split(" ")[0]);
            })
            .catch(() => true);
    }

    override render() {
        let text = this.#loaded.map(i => html`<p>${cockpit.format(_("Kernel live patch $0 is active"), i)}</p>`);
        if (text.length === 0)
            text = this.#installed.map(i => html`<p>${cockpit.format(_("Kernel live patch $0 is installed"), i)}</p>`);

        if (text.length > 0) {
            return html`
                <div class="pf-v6-l-split pf-m-gutter">
                    <div class="pf-v6-l-split__item">
                        <svg fill="currentColor" height="1em" width="1em" viewBox="0 0 512 512"><path d="M256 8C119.043 8 8 119.083 8 256c0 136.997 111.043 248 248 248s248-111.003 248-248C504 119.083 392.957 8 256 8zm0 110c23.196 0 42 18.804 42 42s-18.804 42-42 42-42-18.804-42-42 18.804-42 42-42zm56 254c0 6.627-5.373 12-12 12h-88c-6.627 0-12-5.373-12-12v-24c0-6.627 5.373-12 12-12h12v-64h-12c-6.627 0-12-5.373-12-12v-24c0-6.627 5.373-12 12-12h64c6.627 0 12 5.373 12 12v100h12c6.627 0 12 5.373 12 12v24z"/></svg>
                    </div>
                    <div class="pf-v6-l-split__item pf-m-fill">
                        <div class="pf-v6-l-stack">${text}</div>
                    </div>
                </div>`;
        }

        return nothing;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'pk-kpatch-settings': KpatchSettings;
        'pk-kpatch-status': KpatchStatus;
    }
}
