/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";

import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import 'polyfills';
import { encode_location } from "./util.js";
import { split_connection_string, Machine } from "./machines/machines";
import { add_host, edit_host, connect_host, HostModalState } from "./hosts_dialog.js";

import { ShellState } from "./state";

const _ = cockpit.gettext;

@customElement('cockpit-current-host')
export class CockpitCurrentHost extends LitElement {
    @property({ attribute: false }) accessor currentUser = '';
    @property({ attribute: false }) accessor machine!: Machine;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <div class="ct-switcher ct-switcher-localonly pf-m-dark">
                <span id="current-username" class="username">${this.machine?.user || this.currentUser || ""}</span>
                ${(this.machine?.user || this.currentUser) ? html`<span class="at">@</span>` : nothing}
                <span class="hostname">${this.machine?.label || ""}</span>
            </div>`;
    }
}

interface HostItem extends Machine {
    keyword?: string;
}

@customElement('cockpit-hosts')
export class CockpitHosts extends LitElement {
    @property({ attribute: false }) accessor state!: ShellState;
    @property({ attribute: false }) accessor hostModalState!: ReturnType<typeof HostModalState>;
    @property() accessor selector = '';

    @state() accessor #opened = false;
    @state() accessor #editing = false;
    @state() accessor #currentUser = '';
    @state() accessor #search = '';

    #currentKey: string | undefined;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#currentKey = this.state?.current_machine?.key;
        cockpit.user().then(user => {
            this.#currentUser = user.name || "";
        }).catch(exc => console.log(exc));
    }

    override willUpdate() {
        if (this.state?.current_machine?.key !== this.#currentKey) {
            document.getElementById(this.selector)?.classList.toggle("interact", false);
            this.#currentKey = this.state?.current_machine?.key;
            this.#opened = false;
            this.#editing = false;
        }
    }

    #toggleMenu() {
        document.getElementById(this.selector)?.classList.toggle("interact", !this.#opened);
        this.#opened = !this.#opened;
        this.#editing = false;
    }

    async #onHostSwitch(machine: Machine) {
        const connection_string = await connect_host(this.hostModalState, this.state, machine);
        if (connection_string) {
            const parts = split_connection_string(connection_string);
            this.state.jump({ host: parts.address });
        }
    }

    #filterHosts(host: Machine, term: string): HostItem | null {
        if (!term) return host;
        const new_host: HostItem = Object.assign({}, host);
        term = term.toLowerCase();
        if (host.label.toLowerCase().indexOf(term) > -1)
            new_host.keyword = host.label.toLowerCase();
        const user = host.user || this.#currentUser;
        if (user.toLowerCase().indexOf(term) > -1)
            new_host.keyword = user.toLowerCase() + " @";
        return new_host.keyword ? new_host : null;
    }

    override render() {
        const { current_machine } = this.state;
        const label = current_machine?.label || "";
        const user = current_machine?.user || this.#currentUser;

        const term = this.#search.toLowerCase();
        const filtered = this.state.machines.list
            .map(m => this.#filterHosts(m, term))
            .filter(m => m != null);

        return html`
            <div class="ct-switcher">
                <div class="pf-v6-c-select pf-m-dark">
                    <button @click=${() => this.#toggleMenu()} id="host-toggle"
                            aria-expanded=${this.#opened}
                            aria-haspopup="listbox" type="button"
                            class="ct-nav-toggle pf-v6-c-select__toggle pf-v6-c-menu-toggle pf-m-plain">
                        <span class="pf-v6-c-button__text desktop_v">
                            <span class="pf-v6-c-select__toggle-wrapper">
                                <span class="pf-v6-c-select__toggle-text">
                                    <span id="current-username" class="username">${user}</span>
                                    ${user ? html`<span class="at">@</span>` : nothing}
                                    <span class="hostname">${label}</span>
                                </span>
                            </span>
                        </span>
                        <span class="pf-v6-c-select__toggle-wrapper mobile_v">${_("Host")}</span>
                    </button>
                </div>

                ${this.#opened ? html`
                    <pf-v6-page-sidebar class="sidebar-hosts ${this.#editing ? 'edit-hosts' : ''}">
                        <pf-v6-text-input placeholder=${_("Search")} .value=${this.#search}
                            @input=${(e: InputEvent) => { this.#search = (e.target as HTMLInputElement).value }}
                            class="search">
                        </pf-v6-text-input>
                        <pf-v6-navigation>
                            <section class="pf-v6-c-nav__section" aria-labelledby="section-title-hosts">
                                <h2 class="pf-v6-c-nav__section-title" id="section-title-hosts">${_("Hosts")}</h2>
                                <ul class="pf-v6-c-nav__list">
                                    ${filtered.map(m => html`
                                        <li class="pf-v6-c-nav__item nav-item ${m.state || ''}">
                                            <a class="pf-v6-c-nav__link ${m === current_machine ? 'pf-m-current' : ''}"
                                               href=${encode_location({ host: m.address })}
                                               @click=${(ev: Event) => { this.#onHostSwitch(m); ev.preventDefault() }}>
                                                <span class="pf-v6-c-nav__link-text">
                                                    <span class="nav-item-hint">${(m.user || this.#currentUser) + " @"}</span>
                                                    <span class="nav-item-name">${m.label}</span>
                                                </span>
                                                ${m.state === "failed" ? html`
                                                    <span class="nav-item-status">
                                                        <pf-v6-icon icon="exclamation-circle" set="fas" style="color: #f54f42"></pf-v6-icon>
                                                    </span>` : nothing}
                                            </a>
                                            ${this.#editing ? html`
                                                <span class="nav-item-actions nav-host-action-buttons">
                                                    <pf-v6-button variant="secondary" class="nav-action"
                                                        ?disabled=${m.address === "localhost"}
                                                        @click=${() => edit_host(this.hostModalState, this.state, m)}>
                                                        <pf-v6-icon icon="edit" set="fas"></pf-v6-icon>
                                                    </pf-v6-button>
                                                    <pf-v6-button variant="danger" class="nav-action"
                                                        ?disabled=${m.address === "localhost"}
                                                        @click=${(e: Event) => this.#onRemove(e, m)}>
                                                        <pf-v6-icon icon="minus" set="fas"></pf-v6-icon>
                                                    </pf-v6-button>
                                                </span>` : nothing}
                                        </li>
                                    `)}
                                </ul>
                            </section>
                        </pf-v6-navigation>
                        <div class="nav-hosts-actions">
                            ${this.state.machines.list.length > 1 ? html`
                                <pf-v6-button variant="secondary" @click=${() => { this.#editing = !this.#editing }}>
                                    ${this.#editing ? _("Stop editing hosts") : _("Edit hosts")}
                                </pf-v6-button>` : nothing}
                            <pf-v6-button variant="secondary" @click=${() => add_host(this.hostModalState, this.state)}>
                                ${_("Add new host")}
                            </pf-v6-button>
                        </div>
                    </pf-v6-page-sidebar>
                ` : nothing}
            </div>`;
    }

    #onRemove(event: Event, machine: Machine) {
        const { current_machine } = this.state;
        event.preventDefault();
        if (current_machine === machine)
            this.state.jump({ host: "localhost" });
        if (this.state.machines.list.length <= 2)
            this.#editing = false;
        this.state.machines.change(machine.key, { visible: false });
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-current-host': CockpitCurrentHost;
        'cockpit-hosts': CockpitHosts;
    }
}
