/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { consume } from '@lit/context';
import * as service from "service";
import { superuser } from 'superuser';
import { dialogsContext, type Dialogs } from "dialogs.js";

import './profiles-menu-dialog-body.js';
import '../../lib/cockpit-components-empty-state.js';
import '../../lib/cockpit-components-inline-notification.js';

const _ = cockpit.gettext;

function poll_tuned_state(tuned: any, tunedService: any) {
    return Promise.all([
        tuned.call('/Tuned', 'com.redhat.tuned.control', 'is_running', []),
        tuned.call('/Tuned', 'com.redhat.tuned.control', 'active_profile', []),
        tuned.call('/Tuned', 'com.redhat.tuned.control', 'recommend_profile', [])
    ]).then(([[is_running], [active_result], [recommended]]: any) => {
        const active = is_running ? active_result : "none";
        return { state: "running", active, recommended };
    }).catch(() => {
        if (!tunedService.exists) return { state: "not-installed" };
        else if (tunedService.state != "running") return { state: "not-running" };
        else return Promise.reject("tuned error");
    });
}

@customElement('tuned-performance-profile')
export class TunedPerformanceProfile extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #btnText: string | undefined;
    @state() accessor #state: string | undefined;
    @state() accessor #status: string | undefined;

    #tunedService: any = null;
    #oldServiceState: string | null = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#tunedService = service.proxy("tuned.service");
        superuser.addEventListener("reconnect", () => this.#update());
        this.#tunedService.addEventListener("changed", () => {
            if (this.#oldServiceState !== this.#tunedService.state) {
                this.#oldServiceState = this.#tunedService.state;
                this.#update();
            }
        });
    }

    async #update() {
        const tuned = cockpit.dbus("com.redhat.tuned", { superuser: "try" });
        try {
            const { state, active, recommended } = await poll_tuned_state(tuned, this.#tunedService);
            let status;
            if (state == "not-installed") status = _("Tuned is not available");
            else if (state == "not-running") status = _("Tuned is not running");
            else if (active == "none") status = _("Tuned is off");
            else if (active == recommended) status = _("This system is using the recommended profile");
            else status = _("This system is using a custom profile");
            this.#btnText = state == "running" ? active : _("none");
            this.#state = state;
            this.#status = status;
        } catch {
            this.#btnText = "error";
            this.#status = _("Communication with tuned has failed");
        }
        tuned.close();
    }

    async #showDialog() {
        await this.dialogs.run((dialogResult) => html`
            <tuned-dialog-element .tunedService=${this.#tunedService} .dialogResult=${dialogResult}></tuned-dialog-element>`);
        await this.#update();
    }

    override render() {
        return html`
            <span title=${this.#status || ''}>
                <pf-v6-button id="tuned-status-button" variant="link"
                    ?disabled=${this.#btnText == "error" || this.#state == "not-installed" || !superuser.allowed}
                    @click=${() => this.#showDialog()}>
                    ${this.#btnText}
                </pf-v6-button>
            </span>`;
    }
}

@customElement('tuned-dialog-element')
export class TunedDialogElement extends LitElement {
    accessor tunedService: any = null;
    accessor dialogResult: any = null;

    @state() accessor #tunedDbus: any = null;
    @state() accessor #activeProfile: string | undefined;
    @state() accessor #loading = true;
    @state() accessor #error: any;
    @state() accessor #profiles: any[] = [];
    @state() accessor #selected: string | undefined;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();

        let tuned: any = null;
        this.tunedService.start()
            .then(() => {
                tuned = cockpit.dbus("com.redhat.tuned", { superuser: "try" });
                this.#tunedDbus = tuned;
                return poll_tuned_state(tuned, this.tunedService);
            })
            .then((res: any) => {
                if (res.state != "running") { this.#error = _("Tuned has failed to start"); return; }
                return tuned.call('/Tuned', 'com.redhat.tuned.control', 'profiles2', [])
                    .then((result: any) => result[0])
                    .catch(() => tuned.call('/Tuned', 'com.redhat.tuned.control', 'profiles', []).then((r: any) => r[0]))
                    .then((profiles: any) => {
                        const model: any[] = [];
                        profiles.forEach((p: any) => {
                            const [name, desc] = typeof p === "string" ? [p, ""] : [p[0], p[1]];
                            if (name != "none")
                                model.push({ name, title: name, description: desc, active: name == res.active, recommended: name == res.recommended });
                        });
                        model.unshift({ name: "none", title: _("None"), description: _("Disable tuned"), active: res.active == "none", recommended: res.recommended == "none" });
                        this.#profiles = model;
                        this.#activeProfile = res.active;
                        this.#selected = res.active;
                    });
            })
            .catch((ex: any) => { this.#error = ex })
            .finally(() => { this.#loading = false });
    }

    #setProfile() {
        const setService = () => {
            const enable = (this.#selected != "none");
            const action = enable ? "start" : "stop";
            return this.#tunedDbus.call('/Tuned', 'com.redhat.tuned.control', action, [])
                .then((results: any) => {
                    if (!results[0]) return Promise.reject(results[1] || (enable ? _("Failed to enable tuned") : _("Failed to disable tuned")));
                    if (enable && !this.tunedService.enabled) return this.tunedService.enable();
                    else if (!enable && this.tunedService.enabled) return this.tunedService.disable();
                    return null;
                });
        };

        let promise;
        if (this.#selected == "none") {
            promise = this.#tunedDbus.call("/Tuned", 'com.redhat.tuned.control', 'disable', [])
                .then((results: any) => { if (!results[0]) return Promise.reject(_("Failed to disable tuned profile")); });
        } else {
            promise = this.#tunedDbus.call('/Tuned', 'com.redhat.tuned.control', 'switch_profile', [this.#selected])
                .then((results: any) => { if (!results[0][0]) return Promise.reject(results[0][1] || _("Failed to switch profile")); });
        }
        promise.then(setService).then(() => this.dialogResult.resolve()).catch((e: any) => { this.#error = e });
    }

    override render() {
        return html`
            <pf-v6-modal position="top" variant="medium" class="ct-m-stretch-body" ?open=${true}
                @close=${() => this.dialogResult.resolve()}>
                <span slot="header">${_("Change performance profile")}</span>
                ${this.#error ? html`<cockpit-modal-error .dialogError=${typeof this.#error == 'string' ? this.#error : this.#error.message}></cockpit-modal-error>` : nothing}
                ${this.#loading ? html`<cockpit-empty-state loading></cockpit-empty-state>` : nothing}
                ${this.#activeProfile
                    ? html`<profiles-menu-dialog-body
                        .active_profile=${this.#activeProfile}
                        .profiles=${this.#profiles}
                        @profile-select=${(e: CustomEvent) => { this.#selected = e.detail.name }}>
                    </profiles-menu-dialog-body>`
                    : nothing}
                <pf-v6-button slot="footer" variant="primary" ?disabled=${!this.#selected} @click=${() => this.#setProfile()}>${_("Change profile")}</pf-v6-button>
                <pf-v6-button slot="footer" variant="link" @click=${() => this.dialogResult.resolve()}>${_("Cancel")}</pf-v6-button>
            </pf-v6-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'tuned-performance-profile': TunedPerformanceProfile;
        'tuned-dialog-element': TunedDialogElement;
    }
}
