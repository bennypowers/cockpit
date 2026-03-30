/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { journal } from "journal";
import * as timeformat from "timeformat";

import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import '../lib/cockpit-components-empty-state.js';

const _ = cockpit.gettext;

@customElement('log-entry-page')
export class LogEntry extends LitElement {
    @state() accessor #error = '';
    @state() accessor #entry: any = null;
    @state() accessor #loading = true;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        const cursor = cockpit.location.path[0];
        journal.journalctl({ cursor, count: 1, follow: false })
            .then((entries: any[]) => {
                if (entries.length >= 1 && entries[0].__CURSOR == cursor)
                    this.#entry = entries[0];
                else
                    this.#error = _("Journal entry not found");
                this.#loading = false;
            })
            .catch((error: any) => { this.#error = error; this.#loading = false });
    }

    #goHome(ev: Event) {
        ev.preventDefault();
        let parent_options: any = {};
        if ((cockpit.location.options as any).parent_options)
            parent_options = JSON.parse((cockpit.location.options as any).parent_options);
        cockpit.location.go('/', parent_options);
    }

    override render() {
        let breadcrumb = _("Journal entry");
        let content;

        if (this.#error)
            content = html`<cockpit-empty-state icon="exclamation-circle" title=${this.#error}></cockpit-empty-state>`;
        else if (this.#loading)
            content = html`<cockpit-empty-state loading title=${_("Loading...")}></cockpit-empty-state>`;
        else if (this.#entry) {
            const entry = this.#entry;
            const date = timeformat.dateTimeSeconds(entry.__REALTIME_TIMESTAMP / 1000);
            breadcrumb = cockpit.format(_("Entry at $0"), date);
            content = this.#renderLogDetails(entry);
        }

        return html`
            <div class="pf-v6-c-page pf-m-no-sidebar log-details" id="log-details">
                <nav class="pf-v6-c-breadcrumb" aria-label="breadcrumb"
                     style="position:sticky;top:0;z-index:100;background:var(--pf-v6-global--BackgroundColor--100);padding:var(--pf-v6-global--spacer--md)">
                    <ol class="pf-v6-c-breadcrumb__list">
                        <li class="pf-v6-c-breadcrumb__item">
                            <a class="pf-v6-c-breadcrumb__link" href="#" @click=${(ev: Event) => this.#goHome(ev)}>${_("Logs")}</a>
                        </li>
                        <li class="pf-v6-c-breadcrumb__item">
                            <span class="pf-v6-c-breadcrumb__link pf-m-current">${breadcrumb}</span>
                        </li>
                    </ol>
                </nav>
                <section class="pf-v6-c-page__main-section">
                    <div class="pf-v6-l-gallery pf-m-gutter">
                        ${content}
                    </div>
                </section>
            </div>`;
    }

    #renderLogDetails(entry: any) {
        const general = Object.keys(entry).filter(k => k !== 'MESSAGE');
        general.sort();

        const id = entry.UNIT || entry.SYSLOG_IDENTIFIER || "";
        let service = entry.USER_UNIT || entry.COREDUMP_USER_UNIT || entry._SYSTEMD_USER_UNIT || "";
        const is_user = !!service;
        service = service || entry.UNIT || entry.COREDUMP_UNIT || entry._SYSTEMD_UNIT || "";

        if (["service", "target", "socket", "timer", "path"].indexOf(service.split(".").slice(-1)[0]) === -1)
            service = undefined;

        const actions = service
            ? html`<a href="#" class="pf-v6-c-button pf-m-link"
                @click=${(ev: Event) => { ev.preventDefault(); cockpit.jump("/system/services#/" + service + (is_user ? "?owner=user" : "")) }}>
                ${cockpit.format(_("Go to $0"), service)}
            </a>`
            : nothing;

        return html`
            <div class="pf-v6-c-card pf-m-plain">
                <div class="pf-v6-c-card__header">
                    <h2 id="entry-heading">${id}</h2>
                    <div class="pf-v6-c-card__actions">${actions}</div>
                </div>
                <div class="pf-v6-c-card__title">${journal.printable(entry.MESSAGE, "MESSAGE")}</div>
                <div class="pf-v6-c-card__body">
                    <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                        ${general.map(key => html`
                            <div class="pf-v6-c-description-list__group">
                                <dt class="pf-v6-c-description-list__term">${key}</dt>
                                <dd class="pf-v6-c-description-list__description" data-label=${key}>${journal.printable(entry[key], key)}</dd>
                            </div>`)}
                    </dl>
                </div>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'log-entry-page': LogEntry;
    }
}
