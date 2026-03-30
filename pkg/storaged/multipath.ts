/*
 * Copyright (C) 2018 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import { get_multipathd_service } from "./utils.js";
import { dialog_open } from "./dialog.js";

const _ = cockpit.gettext;

@customElement('storaged-multipath-alert')
export class MultipathAlertElement extends LitElement {
    @state() accessor #serviceState: string | null = null;

    #service = get_multipathd_service();
    #onChange = () => {
        this.#serviceState = this.#service.state;
    };

    // client is passed as a property from pages.ts
    client: any = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#service.addEventListener("changed", this.#onChange);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.#service.removeEventListener("changed", this.#onChange);
    }

    override render() {
        if (!this.client) return nothing;

        const multipathd_running = !this.#service.state || this.#service.state === "running";
        const multipath_broken = this.client.broken_multipath_present === true;

        if (multipath_broken && !multipathd_running) {
            return html`
                <pf-v6-alert variant="danger" inline>
                    <span slot="header">${_("There are devices with multiple paths on the system, but the multipath service is not running.")}</span>
                    <pf-v6-button variant="secondary" @click=${() => {
                        cockpit.spawn(["mpathconf", "--enable", "--with_multipathd", "y"],
                                      { superuser: "try" })
                            .catch((error: any) => {
                                dialog_open({ Title: _("Error"), Body: error.toString() });
                            });
                    }}>${_("Start multipath")}</pf-v6-button>
                </pf-v6-alert>`;
        }
        return nothing;
    }
}

// Convenience function for use in templates (called from pages.ts)
export function MultipathAlert({ client }: { client: any }) {
    return html`<storaged-multipath-alert .client=${client}></storaged-multipath-alert>`;
}

declare global {
    interface HTMLElementTagNameMap {
        'storaged-multipath-alert': MultipathAlertElement;
    }
}
