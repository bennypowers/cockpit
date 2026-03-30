/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import "./page-status.scss";

import { page_status } from "notifications";

function icon_for_type(type: string) {
    if (type == "error")
        return html`<pf-v6-icon icon="exclamation-circle" set="fas" status="danger"></pf-v6-icon>`;
    else if (type == "warning")
        return html`<pf-v6-icon icon="exclamation-triangle" set="fas" status="warning"></pf-v6-icon>`;
    else
        return html`<pf-v6-icon icon="info-circle" set="fas" status="info"></pf-v6-icon>`;
}

function get_pficon(name: string) {
    if (name == "security")
        return html`<pf-v6-icon icon="shield-alt" set="fas" data-pficon=${name}></pf-v6-icon>`;
    if (name == "enhancement")
        return html`<pf-v6-icon icon="plus-circle" set="fas" data-pficon=${name}></pf-v6-icon>`;
    if (name == "bug")
        return html`<span class="page-status-bug-icon" data-pficon=${name}><pf-v6-icon icon="bug" set="fas"></pf-v6-icon></span>`;
    if (name == "check")
        return html`<pf-v6-icon icon="check" set="fas" data-pficon=${name} style="color:green"></pf-v6-icon>`;
    if (name == "spinner")
        return html`<span class="pf-v6-c-spinner pf-m-md" role="progressbar" data-pficon=${name}>
            <span class="pf-v6-c-spinner__clipper"></span>
            <span class="pf-v6-c-spinner__lead-ball"></span>
            <span class="pf-v6-c-spinner__tail-ball"></span>
        </span>`;

    throw new Error(`get_pficon(): unknown icon name ${name}`);
}

@customElement('page-status-notifications')
export class PageStatusNotifications extends LitElement {
    @state() accessor #tick = 0;

    override createRenderRoot() {
        return this;
    }

    #onChange = () => {
        this.#tick++;
    };

    override connectedCallback() {
        super.connectedCallback();
        page_status.addEventListener("changed", this.#onChange);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        page_status.removeEventListener("changed", this.#onChange);
    }

    override render() {
        void this.#tick; // reference for reactivity
        return html`${["system/services", "updates"].map(page => {
            const status = page_status.get(page);
            if (status && (status.type || status.details) && status.title) {
                let action;
                if (status.details && status.details.link !== undefined) {
                    if (status.details.link)
                        action = html`<a href="#" class="pf-v6-c-button pf-m-link pf-m-inline"
                                         @click=${(ev: Event) => { ev.preventDefault(); cockpit.jump("/" + status.details.link) }}>${status.title}</a>`;
                    else
                        action = html`<span>${status.title}</span>`;
                } else {
                    action = html`<a href="#" class="pf-v6-c-button pf-m-link pf-m-inline"
                                     @click=${(ev: Event) => { ev.preventDefault(); cockpit.jump("/" + page) }}>${status.title}</a>`;
                }

                let icon;
                if (status.details && status.details.icon)
                    icon = html`<span class=${status.details.icon}></span>`;
                else if (status.details && status.details.pficon)
                    icon = get_pficon(status.details.pficon);
                else
                    icon = icon_for_type(status.type);

                return html`
                    <li id=${"page_status_notification_" + page.replace('/', '_')}>
                        <div class="pf-v6-l-flex pf-m-nowrap pf-m-space-items-sm pf-m-align-items-center">
                            ${icon}
                            ${action}
                        </div>
                    </li>`;
            } else {
                return nothing;
            }
        })}`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'page-status-notifications': PageStatusNotifications;
    }
}
