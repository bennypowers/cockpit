/*
 * Copyright (C) 2018 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import '../lib/patternfly/patternfly-6-cockpit.scss';
import 'cockpit-dark-theme';
import cockpit from "cockpit";
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import firewall from "./firewall-client.js";
import 'cockpit-components-form-helper.ts';
import 'cockpit-components-table.ts';
import 'cockpit-components-inline-notification.ts';
import 'cockpit-components-empty-state.ts';
import './firewall-switch.ts';
import 'cockpit-components-dropdown.ts';
import 'dialogs.ts';
import { dialogsContext, type Dialogs } from "dialogs.ts";

import { superuser } from "superuser";

import "./networking.scss";

const _ = cockpit.gettext;

superuser.reload_page_on_change();

const upperCaseFirstLetter = (text: string) => text[0].toUpperCase() + text.slice(1);

/* DeleteDropdown */
@customElement('firewall-delete-dropdown')
class DeleteDropdown extends LitElement {
    @property({ attribute: false }) accessor items: any[] = [];

    override createRenderRoot() { return this; }

    override render() {
        return html`
            <cockpit-kebab-dropdown>
                ${this.items.map((item: any) => html`
                    <pf-v6-menu-item
                        class=${item.danger ? "pf-m-danger" : ""}
                        aria-label=${item.ariaLabel || ''}
                        @click=${item.handleClick}>
                        ${item.text}
                    </pf-v6-menu-item>`)}
            </cockpit-kebab-dropdown>`;
    }
}

/* Service filter search input */
@customElement('firewall-search-input')
class FirewallSearchInput extends LitElement {
    @property() accessor value = '';
    #timer: any = null;

    override createRenderRoot() { return this; }

    #onValueChanged(value: string) {
        this.value = value;
        if (this.#timer) window.clearTimeout(this.#timer);
        this.#timer = window.setTimeout(() => {
            this.dispatchEvent(new CustomEvent('filter-change', { detail: value }));
            this.#timer = null;
        }, 300);
    }

    override render() {
        return html`
            <div class="pf-v6-c-toolbar">
                <div class="pf-v6-c-toolbar__content">
                    <div class="pf-v6-c-toolbar__item" style="margin-right: var(--pf-v6-global--spacer--sm);">
                        ${_("Filter services")}
                    </div>
                    <div class="pf-v6-c-toolbar__item">
                        <pf-v6-text-input type="search" id="filter-services-input"
                            .value=${this.value}
                            @change=${(e: Event) => this.#onValueChanged((e.target as any).value)}>
                        </pf-v6-text-input>
                    </div>
                </div>
            </div>`;
    }
}

const renderPorts = (svc: any) => {
    const tcpPorts: string[] = [];
    const udpPorts: string[] = [];
    function addPorts(ports: any[]) {
        for (const port of ports) {
            if (port.protocol === "tcp") tcpPorts.push(port.port);
            else udpPorts.push(port.port);
        }
    }
    addPorts(svc.ports);
    for (const s of svc.includes) addPorts(firewall.services[s].ports);

    return html`
        <div class="service-list-item-text">
            ${tcpPorts.length > 0 ? html`<span class="service-ports tcp"><strong>TCP: </strong>${tcpPorts.join(', ')}</span>` : nothing}
            ${udpPorts.length > 0 ? html`<span class="service-ports udp"><strong>UDP: </strong>${udpPorts.join(', ')}</span>` : nothing}
        </div>`;
};

function serviceRow(props: any) {
    let tcp = props.service.ports.filter((p: any) => p.protocol.toUpperCase() == 'TCP');
    let udp = props.service.ports.filter((p: any) => p.protocol.toUpperCase() == 'UDP');
    for (const s of props.service.includes) {
        if (firewall.services[s]) {
            tcp = tcp.concat(firewall.services[s].ports.filter((p: any) => p.protocol.toUpperCase() == 'TCP'));
            udp = udp.concat(firewall.services[s].ports.filter((p: any) => p.protocol.toUpperCase() == 'UDP'));
        }
    }

    const columns: any[] = [
        { title: props.service.id, header: true },
        { title: html`<div>${tcp.map((p: any) => p.port).join(', ')}</div>` },
        { title: html`<div>${udp.map((p: any) => p.port).join(', ')}</div>` },
    ];

    if (!props.readonly) {
        const items: any[] = [];
        if (!props.service.name)
            items.push({ text: _("Edit"), ariaLabel: cockpit.format(_("Edit service $0"), props.service.id), handleClick: (e: Event) => { props.onEditService(props.service.id); e.stopPropagation(); } });
        items.push({ text: _("Delete"), danger: true, ariaLabel: cockpit.format(_("Remove service $0"), props.service.id), handleClick: (e: Event) => { props.onRemoveService(props.service.id); e.stopPropagation(); } });
        columns.push({ title: html`<firewall-delete-dropdown .items=${items}></firewall-delete-dropdown>` });
    }

    let description = nothing;
    let includes = nothing;
    if (props.service.description) description = html`<p>${props.service.description}</p>`;
    if (props.service.includes.length > 0) {
        includes = html`
            <h5>Included Services</h5>
            <ul>${props.service.includes.map((s: string) => {
                const svc = firewall.services[s];
                return svc?.description ? html`<li><strong>${svc.id}</strong>: ${svc.description}</li>` : nothing;
            })}</ul>`;
    }

    return {
        props: { key: props.service.id, 'data-row-id': props.service.id },
        columns,
        hasPadding: true,
        expandedContent: html`${description}${includes}`,
    };
}

function portRow(props: any) {
    const columns: any[] = [
        { title: html`<i>${_("Additional port")}</i>` },
        { title: props.port.protocol === "tcp" ? props.port.port : "" },
        { title: props.port.protocol === "udp" ? props.port.port : "" },
        { title: html`<firewall-delete-dropdown .items=${[{ text: _("Delete"), danger: true, ariaLabel: "Remove additional port", handleClick: (e: Event) => { props.onRemovePort(props.port); e.stopPropagation(); } }]}></firewall-delete-dropdown>` }
    ];
    return {
        props: { key: props.key + "-port", 'data-row-id': props.key + "-port" },
        columns
    };
}

/* Zone Section */
@customElement('firewall-zone-section')
class ZoneSection extends LitElement {
    @property({ attribute: false }) accessor zone: any = null;
    @property({ type: Boolean }) accessor readonly = false;

    override createRenderRoot() { return this; }

    override render() {
        const z = this.zone;

        const listingTableColumns = [
            { title: _("Service"), props: { width: 40 } },
            { title: _("TCP"), props: { width: 30 } },
            { title: _("UDP"), props: { width: 30 } },
            { title: "", props: { width: 10, screenReaderText: _("Actions") } }
        ];

        const deleteButton = html`<firewall-delete-dropdown .items=${[{
            text: _("Delete"), danger: true,
            ariaLabel: cockpit.format(_("Remove zone $0"), z.id),
            handleClick: (e: Event) => { e.stopPropagation(); this.dispatchEvent(new CustomEvent('remove-zone', { detail: z.id })); }
        }]}></firewall-delete-dropdown>`;

        const addServiceAction = html`
            <pf-v6-button variant="primary"
                class="add-services-button"
                aria-label=${cockpit.format(_("Add services to zone $0"), z.id)}
                @click=${() => this.dispatchEvent(new CustomEvent('open-services', { detail: { zoneId: z.id, zoneName: z.id } }))}>
                ${_("Add services")}
            </pf-v6-button>`;

        const actions = !this.readonly
            ? html`<div class="zone-section-buttons">${addServiceAction}${deleteButton}</div>`
            : nothing;

        const rows = z.services.map((s: string) => {
            if (s in firewall.services) {
                return serviceRow({
                    key: firewall.services[s].id,
                    service: firewall.services[s],
                    onRemoveService: (service: string) => this.dispatchEvent(new CustomEvent('remove-service', { detail: { zone: z.id, service } })),
                    onEditService: (service: string) => this.dispatchEvent(new CustomEvent('edit-service', { detail: { zone: z, service: firewall.services[service] } })),
                    readonly: this.readonly,
                });
            }
            return null;
        }).concat(
            z.ports.length > 0
                ? z.ports.map((p: any) => portRow({
                    key: `${z.id}-${p.port}-${p.protocol}`,
                    zone: z,
                    port: p,
                    onRemovePort: (port: any) => this.dispatchEvent(new CustomEvent('remove-port', { detail: { zone: z.id, port: port.port, protocol: port.protocol } })),
                    readonly: this.readonly
                }))
                : []
        ).filter(Boolean);

        return html`
            <pf-v6-card plain class="zone-section" data-id=${z.id}>
                <div slot="header" class="zone-section-heading pf-v6-l-flex" style="justify-content: space-between; align-items: baseline;">
                    <div class="pf-v6-l-flex" style="align-items: baseline; gap: var(--pf-v6-global--spacer--xl);">
                        <h2>${cockpit.format(_("$0 zone"), upperCaseFirstLetter(z.name || z.id))}</h2>
                        <div class="pf-v6-l-flex">
                            ${z.interfaces.length > 0
                                ? html`<span><strong>${cockpit.ngettext("Interface", "Interfaces", z.interfaces.length)}</strong> ${z.interfaces.join(", ")}</span>`
                                : nothing}
                            <span><strong>${_("Allowed addresses")}</strong> ${z.source.length ? z.source.join(", ") : _("Entire subnet")}</span>
                        </div>
                    </div>
                    ${actions}
                </div>
                ${(z.services.length > 0 || z.ports.length > 0)
                    ? html`
                        <div class="contains-list">
                            <cockpit-listing-table
                                tableId=${z.id}
                                aria-label=${z.id}
                                variant="compact"
                                emptyCaption=${_("There are no active services in this zone")}
                                .columns=${listingTableColumns}
                                .rows=${rows}>
                            </cockpit-listing-table>
                        </div>`
                    : nothing}
            </pf-v6-card>`;
    }
}

/* Add/Edit Services Modal */
@customElement('firewall-add-services-modal')
class AddEditServicesModal extends LitElement {
    @property() accessor zoneId = '';
    @property() accessor zoneName = '';
    @property() accessor custom_id = '';
    @property() accessor custom_description = '';
    @property({ attribute: false }) accessor custom_tcp_ports: string[] = [];
    @property({ attribute: false }) accessor custom_udp_ports: string[] = [];
    @property() accessor custom_tcp_value = '';
    @property() accessor custom_udp_value = '';

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #services: any[] | null = null;
    @state() accessor #selected = new Set<string>();
    @state() accessor #filter = '';
    @state() accessor #custom = false;
    @state() accessor #generate_custom_id = true;
    @state() accessor #tcp_error = '';
    @state() accessor #udp_error = '';
    @state() accessor #avail_services: any = null;
    @state() accessor #customId = '';
    @state() accessor #customDescription = '';
    @state() accessor #customTcpPorts: string[] = [];
    @state() accessor #customUdpPorts: string[] = [];
    @state() accessor #customTcpValue = '';
    @state() accessor #customUdpValue = '';
    @state() accessor #dialogError: string | null = null;
    @state() accessor #dialogErrorDetail: string | null = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#custom = !!this.custom_id;
        this.#generate_custom_id = !this.custom_id;
        this.#customId = this.custom_id || '';
        this.#customDescription = this.custom_description || '';
        this.#customTcpPorts = this.custom_tcp_ports || [];
        this.#customUdpPorts = this.custom_udp_ports || [];
        this.#customTcpValue = this.custom_tcp_value || '';
        this.#customUdpValue = this.custom_udp_value || '';

        firewall.getAvailableServices().then((services: any[]) => { this.#services = services; this.requestUpdate(); });
        cockpit.file('/etc/services').read().then((content: string) => {
            this.#avail_services = this.#parseServices(content);
            this.requestUpdate();
        });
    }

    #parseServices(content: string) {
        if (!content) return [];
        const ret: any = {};
        content.split('\n').forEach(line => {
            if (!line || line.startsWith("#")) return;
            const m = line.match(/^(\S+)\s+(\d+)\/(\S+).*?(#(.*))?$/);
            if (!m) return;
            const new_port: any = { name: m[1], port: m[2], type: [m[3]] };
            if (m.length > 5 && m[5]) new_port.description = m[5].trim();
            if (ret[m[1]]) ret[m[1]].type.push(new_port.type[0]);
            else ret[m[1]] = new_port;
            if (ret[m[2]]) ret[m[2]].type.push(new_port.type[0]);
            else ret[m[2]] = new_port;
        });
        return ret;
    }

    #createPorts() {
        const ret: [string, string][] = [];
        this.#customTcpPorts.forEach(port => ret.push([port, 'tcp']));
        this.#customUdpPorts.forEach(port => ret.push([port, 'udp']));
        return ret;
    }

    #getCustomId() {
        const getName = (port: string, type: string) => {
            const known = this.#avail_services?.[port];
            return (known && known.type.includes(type)) ? known.name : port;
        };
        return "custom--" + (
            this.#customTcpPorts.map(port => getName(port, "tcp"))
                .concat(this.#customUdpPorts.map(port => getName(port, "udp")))
                .join('-')
        );
    }

    #save() {
        let p;
        if (this.#custom) {
            const custom_id = this.#customId === "" ? this.#getCustomId() : this.#customId;
            p = firewall.createService(custom_id, this.#createPorts(), this.zoneId, this.#customDescription);
        } else {
            p = firewall.addServices(this.zoneId, [...this.#selected]);
        }
        p.then(() => this.dialogs.close())
            .catch((error: any) => {
                this.#dialogError = this.#custom ? _("Failed to add port") : _("Failed to add service");
                this.#dialogErrorDetail = error.name + ": " + error.message;
            });
    }

    #edit() {
        firewall.editService(this.custom_id, this.#createPorts(), this.#customDescription)
            .then(() => this.dialogs.close())
            .catch((error: any) => {
                this.#dialogError = _("Failed to edit service");
                this.#dialogErrorDetail = error.name + ": " + error.message;
            });
    }

    #getPortNumber(port: string, type: string, avail: any) {
        if (!avail) {
            const num_p = Number(port);
            if (isNaN(num_p)) return [0, _("Unknown service name")];
            else if (num_p <= 0 || num_p > 65535) return [0, _("Invalid port number")];
            else return [port, ""];
        }
        return [avail.port, ""];
    }

    #validate(isUdp: boolean, value: string) {
        let error = "";
        const type = isUdp ? 'udp' : 'tcp';
        const new_ports: string[] = [];

        const ports = value.split(',');
        ports.forEach(port => {
            port = port.trim();
            if (!port) return;
            let pp;
            if (port.indexOf("-") > -1) {
                pp = port.split("-");
                if (pp.length != 2) { error = _("Invalid range"); return; }
                [pp[0], error] = this.#getPortNumber(pp[0], type, this.#avail_services?.[pp[0]]);
                if (!error) {
                    [pp[1], error] = this.#getPortNumber(pp[1], type, this.#avail_services?.[pp[1]]);
                    if (!error) {
                        if (Number(pp[0]) >= Number(pp[1])) error = _("Range must be strictly ordered");
                        else new_ports.push(pp[0] + "-" + pp[1]);
                    }
                }
            } else {
                [pp, error] = this.#getPortNumber(port, type, this.#avail_services?.[port]);
                if (!error) new_ports.push(pp);
            }
        });

        if (isUdp) {
            this.#customUdpPorts = new_ports;
            this.#udp_error = error;
            this.#customUdpValue = value;
        } else {
            this.#customTcpPorts = new_ports;
            this.#tcp_error = error;
            this.#customTcpValue = value;
        }

        if (this.#generate_custom_id) {
            const getName = (p: string, t: string) => {
                const known = this.#avail_services?.[p];
                return (known && known.type.includes(t)) ? known.name : p;
            };
            const all_ports = (isUdp ? this.#customTcpPorts : new_ports).map(p => getName(p, "tcp"))
                .concat((isUdp ? new_ports : this.#customUdpPorts).map(p => getName(p, "udp")));
            this.#customId = all_ports.length > 0 ? "custom--" + all_ports.join('-') : "";
        }
    }

    override render() {
        let services = this.#services;
        if (this.#filter && services && !isNaN(Number(this.#filter)))
            services = services.filter((s: any) => s.ports.some((p: any) => p.port === this.#filter));
        else if (this.#filter && services)
            services = services.filter((s: any) => s.id.indexOf(this.#filter) > -1);
        if (services)
            services = services.filter((s: any) => firewall.zones[this.zoneId].services.indexOf(s.id) === -1);

        let addText = "";
        let titleText = "";
        if (this.custom_id) {
            addText = _("Edit service");
            titleText = cockpit.format(_("Edit custom service in $0 zone"), this.zoneName);
        } else {
            addText = this.#custom ? _("Add ports") : _("Add services");
            titleText = this.#custom ? cockpit.format(_("Add ports to $0 zone"), this.zoneName) : cockpit.format(_("Add services to $0 zone"), this.zoneName);
        }

        return html`
            <pf-v6-modal id="add-services-dialog" open position="top" variant="medium"
                @close=${() => this.dialogs.close()}>
                <span slot="header">${titleText}</span>
                <pf-v6-form horizontal @submit=${(e: Event) => { e.preventDefault(); this.custom_id ? this.#edit() : this.#save(); }}>
                    ${this.#dialogError ? html`<cockpit-modal-error dialogError=${this.#dialogError} dialogErrorDetail=${this.#dialogErrorDetail || ''}></cockpit-modal-error>` : nothing}
                    ${!this.custom_id
                        ? html`
                            <pf-v6-form-group class="add-services-dialog-type">
                                <input type="radio" name="type" id="add-services-dialog--services"
                                    value="services" ?checked=${!this.#custom}
                                    @change=${() => { this.#custom = false }}>
                                <label for="add-services-dialog--services">${_("Services")}</label>
                                <input type="radio" name="type" id="add-services-dialog--ports"
                                    value="ports" ?checked=${this.#custom}
                                    ?disabled=${this.#avail_services == null}
                                    @change=${() => { this.#custom = true }}>
                                <label for="add-services-dialog--ports">${_("Custom ports")}</label>
                            </pf-v6-form-group>`
                        : nothing}
                    ${!this.#custom
                        ? html`
                            <div>
                                ${services
                                    ? html`
                                        <firewall-search-input id="filter-services-input"
                                            .value=${this.#filter}
                                            @filter-change=${(e: CustomEvent) => { this.#filter = e.detail }}>
                                        </firewall-search-input>
                                        <div class="pf-v6-c-data-list pf-m-compact service-list">
                                            ${services.map((s: any) => html`
                                                <div class="pf-v6-c-data-list__item" aria-labelledby=${s.id}>
                                                    <div class="pf-v6-c-data-list__item-row">
                                                        <div class="pf-v6-c-data-list__check">
                                                            <input type="checkbox"
                                                                aria-labelledby=${s.id}
                                                                .checked=${this.#selected.has(s.id)}
                                                                id=${"firewall-service-" + s.id}
                                                                @change=${(e: Event) => {
                                                                    const checked = (e.target as HTMLInputElement).checked;
                                                                    const sel = new Set(this.#selected);
                                                                    if (checked) sel.add(s.id); else sel.delete(s.id);
                                                                    this.#selected = sel;
                                                                }}>
                                                        </div>
                                                        <div class="pf-v6-c-data-list__cell">
                                                            <label for=${"firewall-service-" + s.id} class="service-list-iteam-heading">${s.id}</label>
                                                            ${renderPorts(s)}
                                                        </div>
                                                    </div>
                                                </div>`)}
                                        </div>`
                                    : html`<cockpit-empty-state loading></cockpit-empty-state>`}
                            </div>`
                        : html`
                            <pf-v6-form-group>
                                <label slot="label">TCP</label>
                                <pf-v6-text-input id="tcp-ports" type="text"
                                    ?disabled=${this.#avail_services == null}
                                    .value=${this.#customTcpValue}
                                    placeholder=${_("Example: 22,ssh,8080,5900-5910")}
                                    @change=${(e: Event) => this.#validate(false, (e.target as any).value)}>
                                </pf-v6-text-input>
                                <cockpit-form-helper
                                    .helperTextInvalid=${this.#tcp_error}
                                    helperText=${_("Comma-separated ports, ranges, and services are accepted")}>
                                </cockpit-form-helper>
                            </pf-v6-form-group>
                            <pf-v6-form-group>
                                <label slot="label">UDP</label>
                                <pf-v6-text-input id="udp-ports" type="text"
                                    ?disabled=${this.#avail_services == null}
                                    .value=${this.#customUdpValue}
                                    placeholder=${_("Example: 88,2019,nfs,rsync")}
                                    @change=${(e: Event) => this.#validate(true, (e.target as any).value)}>
                                </pf-v6-text-input>
                                <cockpit-form-helper
                                    .helperTextInvalid=${this.#udp_error}
                                    helperText=${_("Comma-separated ports, ranges, and services are accepted")}>
                                </cockpit-form-helper>
                            </pf-v6-form-group>
                            <pf-v6-form-group>
                                <label slot="label">${_("ID")}</label>
                                <pf-v6-text-input id="service-name"
                                    ?disabled=${!!this.custom_id || this.#avail_services == null}
                                    .value=${this.#customId}
                                    @change=${(e: Event) => {
                                        const v = (e.target as any).value;
                                        this.#customId = v;
                                        this.#generate_custom_id = v.length === 0;
                                    }}>
                                </pf-v6-text-input>
                                <cockpit-form-helper helperText=${_("If left empty, ID will be generated based on associated port services and port numbers")}></cockpit-form-helper>
                            </pf-v6-form-group>
                            <pf-v6-form-group>
                                <label slot="label">${_("Description")}</label>
                                <pf-v6-text-input id="service-description"
                                    ?disabled=${this.#avail_services == null}
                                    .value=${this.#customDescription}
                                    @change=${(e: Event) => { this.#customDescription = (e.target as any).value }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>`}
                </pf-v6-form>
                ${this.#custom
                    ? html`<pf-v6-alert slot="footer" variant="warning" inline>
                        <span slot="header">${_("Adding custom ports will reload firewalld. A reload will result in the loss of any runtime-only configuration!")}</span>
                    </pf-v6-alert>`
                    : nothing}
                <pf-v6-button slot="footer" variant="primary"
                    ?disabled=${(this.#custom && !this.#customTcpValue && !this.#customUdpValue) || (!this.#custom && !this.#selected.size)}
                    aria-label=${titleText}
                    @click=${() => this.custom_id ? this.#edit() : this.#save()}>
                    ${addText}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" class="btn-cancel"
                    @click=${() => this.dialogs.close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

/* Activate Zone Modal */
@customElement('firewall-activate-zone-modal')
class ActivateZoneModal extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #ipRange = 'ip-entire-subnet';
    @state() accessor #ipRangeValue: string | null = null;
    @state() accessor #zone: string | null = null;
    @state() accessor #interfaces = new Set<string>();
    @state() accessor #dialogError: string | null = null;
    @state() accessor #dialogErrorDetail: string | null = null;

    #onFirewallChanged = () => this.requestUpdate();

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        firewall.addEventListener("changed", this.#onFirewallChanged);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        firewall.removeEventListener("changed", this.#onFirewallChanged);
    }

    #save() {
        let p: Promise<any>;
        if (firewall.zones[this.#zone!].services.indexOf("cockpit") === -1)
            p = firewall.addService(this.#zone!, "cockpit");
        else
            p = Promise.resolve();

        const sources = this.#ipRange === "ip-range" ? this.#ipRangeValue!.split(",").map((ip: string) => ip.trim()) : [];
        p.then(() =>
            firewall.activateZone(this.#zone!, [...this.#interfaces], sources)
                .then(() => this.dialogs.close())
                .catch((error: any) => {
                    this.#dialogError = _("Failed to add zone");
                    this.#dialogErrorDetail = error.name + ": " + error.message;
                }));
    }

    override render() {
        const zones = Object.keys(firewall.zones).filter(z => firewall.zones[z].target === "default" && !firewall.activeZones.has(z));
        const customZones = zones.filter(z => firewall.predefinedZones.indexOf(z) === -1);
        const interfaces = firewall.availableInterfaces.filter((i: any) => {
            let inZone = false;
            firewall.activeZones.forEach((z: string) => { inZone = inZone || firewall.zones[z].interfaces.indexOf(i.device) !== -1; });
            return !inZone;
        });
        const NM_DEVICE_CAP_IS_SOFTWARE = 4;
        const virtualDevices = interfaces.filter((i: any) => (i.capabilities & NM_DEVICE_CAP_IS_SOFTWARE) !== 0 && i.device !== "lo").sort((a: any, b: any) => a.device.localeCompare(b.device));
        const physicalDevices = interfaces.filter((i: any) => ((i.capabilities & NM_DEVICE_CAP_IS_SOFTWARE) === 0) && i.device !== "lo").sort((a: any, b: any) => a.device.localeCompare(b.device));

        return html`
            <pf-v6-modal id="add-zone-dialog" open position="top" variant="medium"
                @close=${() => this.dialogs.close()}>
                <span slot="header">${_("Add zone")}</span>
                <pf-v6-form horizontal @submit=${(e: Event) => { e.preventDefault(); this.#save(); }}>
                    ${this.#dialogError ? html`<cockpit-modal-error dialogError=${this.#dialogError} dialogErrorDetail=${this.#dialogErrorDetail || ''}></cockpit-modal-error>` : nothing}
                    <pf-v6-form-group class="add-zone-zones">
                        <label slot="label">${_("Trust level")}</label>
                        <div class="pf-v6-l-flex">
                            <div class="add-zone-zones-firewalld">
                                <legend>${_("Sorted from least to most trusted")}</legend>
                                ${zones.filter(z => firewall.predefinedZones.indexOf(z) !== -1)
                                    .sort((a, b) => firewall.predefinedZones.indexOf(a) - firewall.predefinedZones.indexOf(b))
                                    .map(z => html`
                                        <div>
                                            <input type="radio" name="zone" id=${z} value=${z}
                                                ?checked=${this.#zone == z}
                                                @change=${(e: Event) => { this.#zone = (e.target as HTMLInputElement).value }}>
                                            <label for=${z}>${firewall.zones[z].id}</label>
                                        </div>`)}
                            </div>
                            <div class="add-zone-zones-custom">
                                ${customZones.length > 0 ? html`<legend>${_("Custom zones")}</legend>` : nothing}
                                ${customZones.map(z => html`
                                    <div>
                                        <input type="radio" name="zone" id=${z} value=${z}
                                            ?checked=${this.#zone == z}
                                            @change=${(e: Event) => { this.#zone = (e.target as HTMLInputElement).value }}>
                                        <label for=${z}>${firewall.zones[z].id}</label>
                                    </div>`)}
                            </div>
                        </div>
                    </pf-v6-form-group>
                    <pf-v6-form-group>
                        <label slot="label">${_("Description")}</label>
                        <p id="add-zone-description-readonly">
                            ${(this.#zone && firewall.zones[this.#zone].description) || _("No description available")}
                        </p>
                    </pf-v6-form-group>
                    <pf-v6-form-group>
                        <label slot="label">${_("Included services")}</label>
                        <div id="add-zone-services-readonly">
                            ${(this.#zone && firewall.zones[this.#zone].services.join(", ")) || _("None")}
                        </div>
                        <cockpit-form-helper helperText=${_("The cockpit service is automatically included")}></cockpit-form-helper>
                    </pf-v6-form-group>
                    <pf-v6-form-group>
                        <label slot="label">${_("Interfaces")}</label>
                        ${physicalDevices.map((i: any) => html`
                            <input type="checkbox" id=${i.device} value=${i.device}
                                .checked=${this.#interfaces.has(i.device)}
                                @change=${(e: Event) => {
                                    const s = new Set(this.#interfaces);
                                    (e.target as HTMLInputElement).checked ? s.add(i.device) : s.delete(i.device);
                                    this.#interfaces = s;
                                }}>
                            <label for=${i.device}>${i.device}</label>
                        `)}
                        ${virtualDevices.map((i: any) => html`
                            <input type="checkbox" id=${i.device} value=${i.device}
                                .checked=${this.#interfaces.has(i.device)}
                                @change=${(e: Event) => {
                                    const s = new Set(this.#interfaces);
                                    (e.target as HTMLInputElement).checked ? s.add(i.device) : s.delete(i.device);
                                    this.#interfaces = s;
                                }}>
                            <label for=${i.device}>${i.device}</label>
                        `)}
                    </pf-v6-form-group>
                    <pf-v6-form-group>
                        <label slot="label">${_("Allowed addresses")}</label>
                        <div>
                            <input type="radio" name="add-zone-ip" id="ip-entire-subnet" value="ip-entire-subnet"
                                ?checked=${this.#ipRange == "ip-entire-subnet"}
                                @change=${(e: Event) => { this.#ipRange = (e.target as HTMLInputElement).value }}>
                            <label for="ip-entire-subnet">${_("Entire subnet")}</label>
                        </div>
                        <div>
                            <input type="radio" name="add-zone-ip" id="ip-range" value="ip-range"
                                ?checked=${this.#ipRange == "ip-range"}
                                @change=${(e: Event) => { this.#ipRange = (e.target as HTMLInputElement).value }}>
                            <label for="ip-range">${_("Range")}</label>
                        </div>
                        ${this.#ipRange === "ip-range"
                            ? html`
                                <pf-v6-text-input id="add-zone-ip"
                                    @change=${(e: Event) => { this.#ipRangeValue = (e.target as any).value }}>
                                </pf-v6-text-input>
                                <p>${_("IP address with routing prefix. Separate multiple values with a comma. Example: 192.0.2.0/24, 2001:db8::/32")}</p>`
                            : nothing}
                    </pf-v6-form-group>
                </pf-v6-form>
                <pf-v6-button slot="footer" variant="primary"
                    ?disabled=${this.#zone === null || (this.#interfaces.size === 0 && this.#ipRange === "ip-entire-subnet") || (this.#ipRange === "ip-range" && !this.#ipRangeValue)}
                    @click=${() => this.#save()}>
                    ${_("Add zone")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" class="btn-cancel"
                    @click=${() => this.dialogs.close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

/* Delete Confirmation Modal */
@customElement('firewall-delete-confirmation')
class DeleteConfirmationModal extends LitElement {
    @property() accessor title = '';
    @property() accessor body = '';
    @property() accessor target = '';

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    override createRenderRoot() { return this; }

    override render() {
        return html`
            <pf-v6-modal id="delete-confirmation-dialog" open position="top" variant="medium"
                @close=${() => this.dialogs.close()}>
                <span slot="header">${this.title}</span>
                ${this.body
                    ? html`<pf-v6-alert variant="warning" inline><span slot="header">${this.body}</span></pf-v6-alert>`
                    : nothing}
                <pf-v6-button slot="footer" variant="danger"
                    aria-label=${cockpit.format(_("Confirm removal of $0"), this.target)}
                    @click=${() => this.dispatchEvent(new Event('delete'))}>
                    ${_("Delete")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" class="btn-cancel"
                    @click=${() => this.dialogs.close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

/* Main Firewall component */
@customElement('firewall-page')
class FirewallPage extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #pendingTarget: boolean | null = null;
    @state() accessor #ready = false;

    #onFirewallChanged = () => {
        if (this.#pendingTarget === firewall.enabled) this.#pendingTarget = null;
        this.requestUpdate();
    };

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        firewall.addEventListener("changed", this.#onFirewallChanged);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        firewall.removeEventListener("changed", this.#onFirewallChanged);
    }

    #onRemoveZone(zone: string) {
        let body;
        if (firewall.zones[zone].services.indexOf("cockpit") !== -1)
            body = _("This zone contains the cockpit service. Make sure that this zone does not apply to your current web console connection.");
        else
            body = _("Removing the zone will remove all services within it.");
        this.dialogs.show(html`
            <firewall-delete-confirmation
                title=${cockpit.format(_("Remove zone $0"), zone)}
                body=${body}
                target=${zone}
                @delete=${() => { firewall.deactiveateZone(zone); this.dialogs.close(); }}>
            </firewall-delete-confirmation>`);
    }

    #onRemoveService(zone: string, service: string) {
        if (service === 'cockpit') {
            const body = _("Removing the cockpit service might result in the web console becoming unreachable. Make sure that this zone does not apply to your current web console connection.");
            this.dialogs.show(html`
                <firewall-delete-confirmation
                    title=${cockpit.format(_("Remove $0 service from $1 zone"), service, zone)}
                    body=${body}
                    target=${service}
                    @delete=${() => { firewall.removeService(zone, service); this.dialogs.close(); }}>
                </firewall-delete-confirmation>`);
        } else {
            firewall.removeService(zone, service);
        }
    }

    #onEditService(zone: any, service: any) {
        const tcp_ports: string[] = [];
        const udp_ports: string[] = [];
        service.ports.forEach((port: any) => {
            if (port.protocol === "tcp") tcp_ports.push(port.port);
            else udp_ports.push(port.port);
        });
        const zone_name = zone.name ? zone.name : upperCaseFirstLetter(zone.id);
        this.dialogs.show(html`
            <firewall-add-services-modal zoneId=${zone.id} zoneName=${zone_name}
                custom_id=${service.id}
                .custom_tcp_ports=${tcp_ports} .custom_udp_ports=${udp_ports}
                custom_description=${service.description || ''}
                custom_tcp_value=${tcp_ports.join(", ")} custom_udp_value=${udp_ports.join(", ")}>
            </firewall-add-services-modal>`);
    }

    #openServicesDialog(zoneId: string, zoneName: string) {
        this.dialogs.show(html`<firewall-add-services-modal zoneId=${zoneId} zoneName=${zoneName}></firewall-add-services-modal>`);
    }

    #openAddZoneDialog() {
        this.dialogs.show(html`<firewall-activate-zone-modal></firewall-activate-zone-modal>`);
    }

    override render() {
        if (!firewall.installed) {
            return html`<cockpit-empty-state
                title=${_("Firewall is not available")}
                icon="exclamation-circle">
                <p>${cockpit.format(_("Please install the $0 package"), "firewalld")}</p>
            </cockpit-empty-state>`;
        }

        if (!firewall.ready) return html`<cockpit-empty-state loading></cockpit-empty-state>`;

        const zones = [...firewall.activeZones].sort((z1: string, z2: string) =>
            z1 === firewall.defaultZone ? -1 : z2 === firewall.defaultZone ? 1 : 0
        ).map((id: string) => firewall.zones[id]);

        const enabled = firewall.enabled;

        return html`
            <div class="pf-v6-c-page pf-m-no-sidebar">
                <div class="pf-v6-c-page__main-breadcrumb" style="position: sticky; top: 0; z-index: 1;">
                    <nav class="pf-v6-c-breadcrumb">
                        <ol class="pf-v6-c-breadcrumb__list">
                            <li class="pf-v6-c-breadcrumb__item">
                                <a class="pf-v6-c-breadcrumb__link" @click=${() => cockpit.jump("/network", cockpit.transport.host)}>${_("Networking")}</a>
                            </li>
                            <li class="pf-v6-c-breadcrumb__item">
                                <span class="pf-v6-c-breadcrumb__link pf-m-current">${_("Firewall")}</span>
                            </li>
                        </ol>
                    </nav>
                </div>
                <section class="pf-v6-c-page__main-section firewall-heading" id="firewall-heading">
                    <div class="pf-v6-l-flex" style="justify-content: space-between; align-items: center;">
                        <div class="pf-v6-l-flex" style="align-items: center; gap: var(--pf-v6-global--spacer--md);" id="firewall-heading-title-group">
                            <h2 class="pf-v6-c-title pf-m-3xl">${_("Firewall")}</h2>
                            <firewall-switch .firewall=${firewall}></firewall-switch>
                            <p>${_("Incoming requests are blocked by default. Outgoing requests are not blocked.")}</p>
                        </div>
                        ${enabled && !firewall.readonly
                            ? html`<span class="btn-group">
                                <pf-v6-button variant="primary" id="add-zone-button"
                                    aria-label=${_("Add a new zone")}
                                    @click=${() => this.#openAddZoneDialog()}>
                                    ${_("Add new zone")}
                                </pf-v6-button>
                            </span>`
                            : nothing}
                    </div>
                </section>
                <section class="pf-v6-c-page__main-section" id="zones-listing">
                    ${enabled
                        ? html`
                            <div class="pf-v6-l-stack pf-m-gutter">
                                ${zones.map((z: any) => html`
                                    <firewall-zone-section .zone=${z}
                                        ?readonly=${firewall.readonly}
                                        @remove-zone=${(e: CustomEvent) => this.#onRemoveZone(e.detail)}
                                        @remove-service=${(e: CustomEvent) => this.#onRemoveService(e.detail.zone, e.detail.service)}
                                        @remove-port=${(e: CustomEvent) => firewall.removePort(e.detail.zone, e.detail.port, e.detail.protocol)}
                                        @edit-service=${(e: CustomEvent) => this.#onEditService(e.detail.zone, e.detail.service)}
                                        @open-services=${(e: CustomEvent) => this.#openServicesDialog(e.detail.zoneId, e.detail.zoneName)}>
                                    </firewall-zone-section>`)}
                            </div>`
                        : nothing}
                </section>
            </div>`;
    }
}

document.addEventListener("DOMContentLoaded", () => {
    document.title = cockpit.gettext(document.title);
    const container = document.getElementById("firewall")!;
    container.innerHTML = '';
    const dialogs = document.createElement('cockpit-dialogs');
    const page = document.createElement('firewall-page');
    dialogs.appendChild(page);
    container.appendChild(dialogs);
});
