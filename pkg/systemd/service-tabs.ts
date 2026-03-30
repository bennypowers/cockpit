/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

const _ = cockpit.gettext;

export const service_tabs_suffixes = ["service", "target", "socket", "timer", "path"];

@customElement('service-tabs')
export class ServiceTabs extends LitElement {
    @property({ attribute: false }) accessor tabErrors: Record<string, boolean> = {};
    @property() accessor activeTab = 'service';

    @state() accessor #activeItem = '';

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#activeItem = this.activeTab;
    }

    override render() {
        const service_tabs: Record<string, string> = {
            service: _("Services"),
            target: _("Targets"),
            socket: _("Sockets"),
            timer: _("Timers"),
            path: _("Paths")
        };

        return html`
            <nav class="pf-v6-c-nav pf-m-horizontal-subnav" id="services-filter">
                <ul class="pf-v6-c-nav__list">
                    ${Object.keys(service_tabs).map(key => html`
                        <li class="pf-v6-c-nav__item ${this.#activeItem == key ? 'pf-m-current' : ''}">
                            <a class="pf-v6-c-nav__link" href="#"
                               @click=${(ev: Event) => {
                                   ev.preventDefault();
                                   this.#activeItem = key;
                                   this.dispatchEvent(new CustomEvent('tab-change', {
                                       detail: { tab: key },
                                       bubbles: true, composed: true
                                   }));
                               }}>
                                ${service_tabs[key]}
                                ${this.tabErrors[key]
                                    ? html`<pf-v6-icon icon="exclamation-circle" set="fas" status="danger" class="ct-exclamation-circle"></pf-v6-icon>`
                                    : ''}
                            </a>
                        </li>`)}
                </ul>
            </nav>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'service-tabs': ServiceTabs;
    }
}
