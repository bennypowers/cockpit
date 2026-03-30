/*
 * Copyright (C) 2025 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

const _ = cockpit.gettext;

@customElement('unclean-shutdown-status')
export class UncleanShutdownStatus extends LitElement {
    @state() accessor #uncleanShutdownId: string | null = null;
    @state() accessor #visible = false;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        cockpit.spawn(
            ["last", "--system", "--limit=2", "--time-format=iso", "shutdown", "reboot"],
            { environ: ["LC_ALL=C"], err: "message" }
        ).then((data: string) => {
            const previous_boot = data.split("\n")[1];
            if (previous_boot === undefined) return;
            if (!previous_boot.includes("crash") && !previous_boot.includes("still running")) return;
            const lines = previous_boot.split(/ +/);
            const started = new Date(lines[4]);
            if (isNaN(started.getTime())) {
                console.warn("cannot parse start date of last line", previous_boot);
            } else {
                const epoch = started.getTime().toString();
                this.#uncleanShutdownId = epoch;
                this.#visible = epoch != cockpit.sessionStorage.getItem("dismissed-unclean-shutdown-id");
            }
        });
    }

    override render() {
        if (!this.#uncleanShutdownId || !this.#visible) return nothing;

        return html`
            <li id="unclean-shutdown-status">
                <div class="pf-v6-l-flex pf-m-nowrap">
                    <div><pf-v6-icon icon="exclamation-triangle" set="fas" status="danger"></pf-v6-icon></div>
                    <div>
                        <div class="pf-v6-u-text-break-word pf-v6-u-text-color-status-danger">${_("Unclean shutdown")}</div>
                        <div class="pf-v6-l-flex">
                            <a href="#" class="pf-v6-c-button pf-m-link pf-m-inline pf-v6-u-font-size-sm"
                               @click=${(ev: Event) => { ev.preventDefault(); cockpit.jump("/system/logs#/?boot=-1") }}>${_("View logs")}</a>
                            <a href="#" class="pf-v6-c-button pf-m-link pf-m-inline pf-v6-u-font-size-sm" id="unclean-shutdown-status-dismiss"
                               @click=${(ev: Event) => { ev.preventDefault(); this.#visible = false; cockpit.sessionStorage.setItem('dismissed-unclean-shutdown-id', this.#uncleanShutdownId!) }}>
                                ${_("Dismiss")}
                            </a>
                        </div>
                    </div>
                </div>
            </li>`;
    }
}

declare global { interface HTMLElementTagNameMap { 'unclean-shutdown-status': UncleanShutdownStatus; } }
