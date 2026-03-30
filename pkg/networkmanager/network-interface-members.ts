/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import 'cockpit-components-table.ts';
import { modelContext } from './model-context.ts';

import {
    connection_settings,
    device_state_text,
    free_member_connection,
    is_interesting_interface,
    set_member,
    show_unexpected_error,
    syn_click,
    with_checkpoint,
    is_managed,
} from './interfaces.js';
import { fmt_to_html } from 'utils.ts';

const _ = cockpit.gettext;

@customElement('network-interface-members')
export class NetworkInterfaceMembers extends LitElement {
    @property({ attribute: false }) accessor members: any[] = [];
    @property({ attribute: false }) accessor memberIfaces: Record<string, boolean> = {};
    @property({ attribute: false }) accessor interfaces: any[] = [];
    @property({ attribute: false }) accessor iface: any = null;
    @property({ attribute: false }) accessor usage_monitor: any = null;
    @property({ type: Boolean }) accessor privileged = false;

    @consume({ context: modelContext, subscribe: true })
    accessor model: any;

    @state() accessor #isOpen = false;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        if (this.usage_monitor?.grid) {
            this.usage_monitor.grid.addEventListener("notify", () => this.requestUpdate());
        }
    }

    #renderMemberRows() {
        const rows: any[] = [];

        this.members.forEach(iface => {
            const member_con = iface.MainConnection;
            const dev = iface.Device;
            const isActive = (dev && dev.State == 100 && dev.Carrier === true);

            const row: any = {
                columns: [
                    {
                        title: (!dev || is_managed(dev))
                            ? html`<pf-v6-button variant="link" inline @click=${() => cockpit.location.go([iface.Name])}>${iface.Name}</pf-v6-button>`
                            : iface.Name
                    },
                    // Will add traffic info right after
                    {
                        title: html`
                            <div class="btn-group">
                                <pf-v6-switch
                                    aria-label=${cockpit.format(_("Switch off $0"), iface.Name)}
                                    ?disabled=${!this.privileged}
                                    ?checked=${!!(dev && dev.ActiveConnection)}
                                    @change=${(e: Event) => {
                                        const val = (e.target as any).checked;
                                        if (val) {
                                            with_checkpoint(
                                                this.model,
                                                () => member_con.activate(dev).catch(show_unexpected_error),
                                                {
                                                    devices: dev ? [dev] : [],
                                                    fail_text: fmt_to_html(_("Switching on $0 will break the connection to the server, and will make the administration UI unavailable."), html`<b>${iface.Name}</b>`),
                                                    anyway_text: cockpit.format(_("Switch on $0"), iface.Name)
                                                });
                                        } else if (dev) {
                                            with_checkpoint(
                                                this.model,
                                                () => dev.disconnect().catch(show_unexpected_error),
                                                {
                                                    devices: [dev],
                                                    fail_text: fmt_to_html(_("Switching off $0 will break the connection to the server, and will make the administration UI unavailable."), html`<b>${iface.Name}</b>`),
                                                    anyway_text: cockpit.format(_("Switch off $0"), iface.Name)
                                                });
                                        }
                                    }}>
                                </pf-v6-switch>
                                ${this.privileged
                                    ? html`<pf-v6-button variant="secondary" size="sm"
                                        @click=${syn_click(this.model, () => {
                                            with_checkpoint(
                                                this.model,
                                                () => free_member_connection(member_con).catch(show_unexpected_error),
                                                {
                                                    devices: dev ? [dev] : [],
                                                    fail_text: fmt_to_html(_("Removing $0 will break the connection to the server, and will make the administration UI unavailable."), html`<b>${iface.Name}</b>`),
                                                    anyway_text: cockpit.format(_("Remove $0"), iface.Name),
                                                    hack_does_add_or_remove: true
                                                });
                                            return false;
                                        })}>
                                        <pf-v6-icon icon="minus" set="fas"></pf-v6-icon>
                                    </pf-v6-button>`
                                    : ''}
                            </div>`,
                        props: { className: "pf-v6-c-table__action" }
                    },
                ],
                props: {
                    key: iface.Name,
                    "data-interface": encodeURIComponent(iface.Name),
                    "data-sample-id": isActive ? encodeURIComponent(iface.Name) : null,
                    "data-row-id": iface.Name,
                }
            };

            if (isActive) {
                const samples = this.usage_monitor.samples[iface.Name];
                row.columns.splice(1, 0, { title: samples ? cockpit.format_bits_per_sec(samples[1][0] * 8) : "" });
                row.columns.splice(2, 0, { title: samples ? cockpit.format_bits_per_sec(samples[0][0] * 8) : "" });
            } else {
                row.columns.splice(1, 0, { title: device_state_text() });
                row.columns.splice(1, 0, { title: "" });
            }

            rows.push(row);
        });
        return rows;
    }

    override render() {
        const main_connection = this.iface.MainConnection;
        const cs = this.iface.MainConnection && connection_settings(this.iface.MainConnection);

        const dropdownItems = this.interfaces
            .filter((i: any) => is_interesting_interface(i) && !this.memberIfaces[i.Name] && i != this.iface)
            .map((iface: any) => {
                const onClick = () => {
                    with_checkpoint(
                        this.model,
                        () => set_member(this.model, main_connection, main_connection.Settings,
                            cs.type, iface.Name, true)
                            .catch(show_unexpected_error),
                        {
                            devices: iface.Device ? [iface.Device] : [],
                            fail_text: fmt_to_html(_("Adding $0 will break the connection to the server, and will make the administration UI unavailable."), html`<b>${iface.Name}</b>`),
                            anyway_text: cockpit.format(_("Add $0"), iface.Name),
                            hack_does_add_or_remove: true
                        }
                    );
                };

                return html`
                    <pf-v6-menu-item @click=${syn_click(this.model, onClick)}>
                        ${iface.Name}
                    </pf-v6-menu-item>`;
            });

        const add_btn = html`
            <pf-v6-dropdown
                ?open=${this.#isOpen}
                @toggle=${() => { this.#isOpen = !this.#isOpen }}
                @select=${() => { this.#isOpen = false }}>
                <pf-v6-button slot="trigger" id="add-member"
                    @click=${() => { this.#isOpen = !this.#isOpen }}>
                    ${_("Add member")}
                </pf-v6-button>
                ${dropdownItems}
            </pf-v6-dropdown>`;

        return html`
            <pf-v6-card plain id="network-interface-members" class="network-interface-members">
                <div slot="header" class="pf-v6-l-flex" style="justify-content: space-between; align-items: center;">
                    <h2>${_("Interface members")}</h2>
                    ${add_btn}
                </div>
                <cockpit-listing-table aria-label=${_("Interface members")}
                    class="networking-interface-members"
                    variant="compact"
                    .columns=${[
                        { title: (cs && cs.type == "bond") ? _("Interfaces") : _("Ports"), props: { width: 25 } },
                        { title: _("Sending"), props: { width: 25 } },
                        { title: _("Receiving"), props: { width: 25 } },
                        { title: "" },
                    ]}
                    .rows=${this.#renderMemberRows()}>
                </cockpit-listing-table>
            </pf-v6-card>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'network-interface-members': NetworkInterfaceMembers;
    }
}
