/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import "cockpit-components-table.ts";
import * as timeformat from "timeformat";

const _ = cockpit.gettext;

interface LoginEntry {
    started: Date;
    ended: Date;
    from: string;
}

@customElement('cockpit-account-logs')
export class AccountLogs extends LitElement {
    @property() accessor name = '';

    @state() accessor #logins: LoginEntry[] = [];

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#fetchLogins();
    }

    #fetchLogins() {
        cockpit.spawn(["last", "--time-format", "iso", "-n25", "--fullnames", this.name], { environ: ["LC_ALL=C"] })
            .then(data => {
                let logins: LoginEntry[] = [];
                data.split('\n').forEach(line => {
                    if (!line.includes(this.name) || line.includes('still')) {
                        return;
                    }
                    if (line.includes('tmux') || line.includes('screen')) {
                        return;
                    }

                    const lines = line.split(/ +/);
                    const ended = new Date(lines[lines.length - 2]);
                    const started = new Date(lines[lines.length - 4]);
                    const from = lines[lines.length - 5];
                    if (isNaN(started.getTime()) || isNaN(ended.getTime())) {
                        return;
                    }

                    logins.push({ started, ended, from });
                });

                logins = logins.slice(0, 15);
                this.#logins = logins;
            })
            .catch(ex => console.error("Failed to call last:", ex));
    }

    override render() {
        const columns = [
            { title: _("Started") },
            { title: _("Ended") },
            { title: _("From") },
        ];

        const rows = this.#logins.map((line, index) => ({
            props: { key: index },
            columns: [
                timeformat.dateTime(line.started),
                timeformat.dateTime(line.ended),
                line.from
            ]
        }));

        return html`
            <div class="pf-v6-c-card pf-m-plain" id="account-logs">
                <div class="pf-v6-c-card__title">
                    <h2 class="pf-v6-c-card__title-text">${_("Login history")}</h2>
                </div>
                <div class="pf-v6-c-card__body contains-list">
                    <cockpit-listing-table
                        .variant=${"compact"}
                        aria-label=${_("Login history list")}
                        .columns=${columns}
                        .rows=${rows}>
                    </cockpit-listing-table>
                </div>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-account-logs': AccountLogs;
    }
}
