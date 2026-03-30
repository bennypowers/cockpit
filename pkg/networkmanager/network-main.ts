/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import './firewall-switch.ts';
import 'cockpit-components-table.ts';
import './dialogs-common.ts';
import 'cockpit-components-logs-panel.ts';
import './plots.ts';

import firewall from './firewall-client.js';
import {
    device_state_text,
    is_managed,
    render_active_connection,
} from './interfaces.js';

const _ = cockpit.gettext;

@customElement('network-page')
export class NetworkPage extends LitElement {
    @property({ type: Boolean }) accessor privileged = false;
    @property({ type: Boolean }) accessor operationInProgress = false;
    @property({ attribute: false }) accessor usage_monitor: any = null;
    @property({ attribute: false }) accessor plot_state: any = null;
    @property({ attribute: false }) accessor interfaces: any[] = [];

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        firewall.addEventListener("changed", () => this.requestUpdate());
        if (this.usage_monitor?.grid) {
            this.usage_monitor.grid.addEventListener("notify", () => this.requestUpdate());
        }
    }

    override render() {
        const managed: any[] = [];
        const unmanaged: any[] = [];
        const plot_ifaces: string[] = [];
        let hasDetails = false;

        this.interfaces.forEach(iface => {
            function hasGroup(iface: any) {
                return ((iface.Device &&
                    iface.Device.ActiveConnection &&
                    iface.Device.ActiveConnection.Group &&
                    iface.Device.ActiveConnection.Group.Members.length > 0) ||
                    (iface.MainConnection &&
                        iface.MainConnection.Groups.length > 0));
            }

            if (iface.Name == "lo" || (iface.Device && iface.Device.DeviceType == 'loopback'))
                return;
            if (hasGroup(iface))
                return;

            const dev = iface.Device;
            const show_traffic = (dev && (dev.State == 100 || dev.State == 10) && dev.Carrier === true);

            plot_ifaces.push(iface.Name);
            this.usage_monitor.add(iface.Name);

            const activeConnection = render_active_connection(dev, false, true);
            const row: any = {
                columns: [
                    {
                        title: (!dev || is_managed(dev))
                            ? html`<pf-v6-button variant="link" inline @click=${() => cockpit.location.go([iface.Name])}>${iface.Name}</pf-v6-button>`
                            : iface.Name
                    },
                    { title: activeConnection },
                ],
                props: {
                    key: iface.Name,
                    "data-interface": encodeURIComponent(iface.Name),
                    "data-sample-id": show_traffic ? encodeURIComponent(iface.Name) : null,
                    "data-row-id": iface.Name,
                }
            };

            if (show_traffic) {
                const samples = this.usage_monitor.samples[iface.Name];
                row.columns.push({ title: samples ? cockpit.format_bits_per_sec(samples[1][0] * 8) : "" });
                row.columns.push({ title: samples ? cockpit.format_bits_per_sec(samples[0][0] * 8) : "" });
            } else {
                row.columns.push({ title: device_state_text(dev), props: { colSpan: 2 } });
            }

            let detailsColumn = null;
            if (dev?.DeviceType === '802-11-wireless') {
                const networkCount = dev.visibleSsids.length;
                if (networkCount > 0 || dev.ActiveAccessPoint?.Ssid) {
                    hasDetails = true;
                    detailsColumn = html`
                        <div class="pf-v6-l-flex" style="column-gap: var(--pf-v6-global--spacer--sm);">
                            ${networkCount > 0
                                ? html`<span><pf-v6-label status="info">${cockpit.format(cockpit.ngettext("$0 network", "$0 networks", networkCount), networkCount)}</pf-v6-label></span>`
                                : nothing}
                            ${dev.ActiveAccessPoint?.Ssid
                                ? html`<span><pf-v6-label status="success"><pf-v6-icon icon="plug" set="fas" slot="icon"></pf-v6-icon>${dev.ActiveAccessPoint?.Ssid}</pf-v6-label></span>`
                                : nothing}
                        </div>`;
                }
            }
            row.columns.push({ title: detailsColumn });

            if (!dev || is_managed(dev)) {
                managed.push(row);
            } else {
                unmanaged.push(row);
            }
        });

        const rx_plot_data = {
            direct: "network.interface.in.bytes",
            internal: "network.interface.rx",
            units: "bytes",
            derive: "rate",
            threshold: 200,
            factor: 8
        };
        const tx_plot_data = {
            direct: "network.interface.out.bytes",
            internal: "network.interface.tx",
            units: "bytes",
            derive: "rate",
            threshold: 200,
            factor: 8
        };

        this.plot_state.plot_instances('rx', rx_plot_data, plot_ifaces);
        this.plot_state.plot_instances('tx', tx_plot_data, plot_ifaces);

        const match = [
            "_SYSTEMD_UNIT=NetworkManager.service", "+",
            "_SYSTEMD_UNIT=firewalld.service"
        ];
        const search_options = {
            prio: "debug",
            _SYSTEMD_UNIT: "NetworkManager.service,firewalld.service"
        };
        const url = "/system/logs/#/?prio=debug&_SYSTEMD_UNIT=NetworkManager.service,firewalld.service";

        const actions = this.privileged
            ? html`
                <network-action buttonText=${_("Add VPN")} type="wg"></network-action>
                <network-action buttonText=${_("Add bond")} type="bond"></network-action>
                <network-action buttonText=${_("Add team")} type="team"></network-action>
                <network-action buttonText=${_("Add bridge")} type="bridge"></network-action>
                <network-action buttonText=${_("Add VLAN")} type="vlan"></network-action>`
            : nothing;

        return html`
            <div class="pf-v6-c-page pf-m-no-sidebar" data-test-wait=${this.operationInProgress || nothing} id="networking">
                <section class="pf-v6-c-page__main-section" id="networking-graphs">
                    <network-plots .plot_state=${this.plot_state}></network-plots>
                </section>
                <section class="pf-v6-c-page__main-section">
                    <div class="pf-v6-l-gallery pf-m-gutter">
                        ${firewall.installed
                            ? html`
                                <pf-v6-card plain id="networking-firewall-summary">
                                    <div slot="header" class="pf-v6-l-flex" style="justify-content: space-between; align-items: center;">
                                        <div class="pf-v6-l-flex" style="gap: var(--pf-v6-global--spacer--md); align-items: center;">
                                            <h2>${_("Firewall")}</h2>
                                            <firewall-switch .firewall=${firewall}></firewall-switch>
                                        </div>
                                        <pf-v6-button variant="secondary" id="networking-firewall-link"
                                            @click=${() => cockpit.jump("/network/firewall", cockpit.transport.host)}>
                                            ${_("Edit rules and zones")}
                                        </pf-v6-button>
                                    </div>
                                    <div>
                                        <pf-v6-button variant="link" inline
                                            @click=${() => cockpit.jump("/network/firewall", cockpit.transport.host)}>
                                            ${cockpit.format(cockpit.ngettext("$0 active zone", "$0 active zones", firewall.activeZones.size), firewall.activeZones.size)}
                                        </pf-v6-button>
                                    </div>
                                </pf-v6-card>`
                            : nothing}
                        <pf-v6-card plain id="networking-interfaces">
                            <div slot="header" class="pf-v6-l-flex" style="justify-content: space-between; align-items: center;">
                                <h2>${_("Interfaces")}</h2>
                                <div>${actions}</div>
                            </div>
                            <cockpit-listing-table aria-label=${_("Managed interfaces")}
                                variant="compact"
                                .columns=${[
                                    { title: _("Name"), header: true, props: { width: hasDetails ? 15 : 25 } },
                                    { title: _("IP address"), props: { width: hasDetails ? 35 : 25 } },
                                    { title: _("Sending"), props: { width: hasDetails ? 15 : 25 } },
                                    { title: _("Receiving"), props: { width: hasDetails ? 15 : 25 } },
                                    ...(hasDetails ? [{ title: _("Details"), props: { width: 20 } }] : []),
                                ]}
                                .rows=${managed}>
                            </cockpit-listing-table>
                        </pf-v6-card>
                        ${unmanaged.length > 0
                            ? html`
                                <pf-v6-card plain id="networking-unmanaged-interfaces">
                                    <h2 slot="header">${_("Unmanaged interfaces")}</h2>
                                    <cockpit-listing-table aria-label=${_("Unmanaged interfaces")}
                                        variant="compact"
                                        .columns=${[
                                            { title: _("Name"), header: true, props: { width: hasDetails ? 15 : 25 } },
                                            { title: _("IP address"), props: { width: hasDetails ? 35 : 25 } },
                                            { title: _("Sending"), props: { width: hasDetails ? 15 : 25 } },
                                            { title: _("Receiving"), props: { width: hasDetails ? 15 : 25 } },
                                            ...(hasDetails ? [{ title: _("Details"), props: { width: 20 } }] : []),
                                        ]}
                                        .rows=${unmanaged}>
                                    </cockpit-listing-table>
                                </pf-v6-card>`
                            : nothing}
                        <cockpit-logs-panel title=${_("Network logs")}
                            .match=${match}
                            max="10"
                            .search_options=${search_options}
                            goto_url=${url}
                            class="contains-list">
                        </cockpit-logs-panel>
                    </div>
                </section>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'network-page': NetworkPage;
    }
}
