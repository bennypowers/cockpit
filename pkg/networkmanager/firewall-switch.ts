/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

const _ = cockpit.gettext;

@customElement('firewall-switch')
export class FirewallSwitch extends LitElement {
    @property({ attribute: false }) accessor firewall: any = null;

    @state() accessor #pendingTarget: boolean | null = null;

    override createRenderRoot() {
        return this;
    }

    override willUpdate() {
        if (this.firewall && this.firewall.enabled === this.#pendingTarget) {
            this.#pendingTarget = null;
        }
    }

    #onSwitchChanged(value: boolean) {
        this.#pendingTarget = value;
        if (value)
            this.firewall.enable();
        else
            this.firewall.disable();
    }

    override render() {
        if (!this.firewall) return html``;

        const enabled = this.#pendingTarget !== null ? this.#pendingTarget : this.firewall.enabled;

        if (this.firewall.readonly) {
            return html`
                <span title=${_("You are not authorized to modify the firewall.")}>
                    <pf-v6-switch id="networking-firewall-switch"
                        class="networking-firewall-switch"
                        ?checked=${enabled}
                        disabled
                        label=${enabled ? _("Enabled") : _("Disabled")}
                        aria-label=${enabled ? _("Not authorized to disable the firewall") : _("Not authorized to enable the firewall")}
                        @change=${(e: Event) => this.#onSwitchChanged((e.target as any).checked)}>
                    </pf-v6-switch>
                </span>`;
        }

        return html`
            <pf-v6-switch id="networking-firewall-switch"
                class="networking-firewall-switch"
                ?checked=${enabled}
                ?disabled=${!!this.#pendingTarget}
                label=${enabled ? _("Enabled") : _("Disabled")}
                aria-label=${enabled ? _("Disable the firewall") : _("Enable the firewall")}
                @change=${(e: Event) => this.#onSwitchChanged((e.target as any).checked)}>
            </pf-v6-switch>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'firewall-switch': FirewallSwitch;
    }
}
