/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import { LitElement, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import "cockpit-components-table.ts";
import * as timeformat from "timeformat";

import cockpit from "cockpit";

const _ = cockpit.gettext;

function formatPkgs(pkgs: Record<string, string>) {
    const names = Object.keys(pkgs);
    names.sort();
    return names.map(n => html`
        <li>
            <pf-v6-popover body=${n + " " + pkgs[n]}>
                <span>${n}</span>
            </pf-v6-popover>
        </li>`
    );
}

@customElement('pk-package-list')
export class PackageList extends LitElement {
    @property({ attribute: false }) accessor packages: Record<string, string> | null = null;

    override createRenderRoot() { return this; }

    override render() {
        if (!this.packages) return nothing;
        return html`<ul class="flow-list">${formatPkgs(this.packages)}</ul>`;
    }
}

@customElement('pk-history')
export class History extends LitElement {
    @property({ attribute: false }) accessor packagekit: { timestamp: number, packages: Record<string, string> }[] = [];

    override createRenderRoot() { return this; }

    #mergeHistory() {
        const history: { time: number, packages: Record<string, string>, num_packages: number }[] = [];
        let prevTime: number | undefined;
        let prevPackages: string[] | undefined;

        for (let i = 0; i < this.packagekit.length; ++i) {
            const packages = Object.keys(this.packagekit[i].packages);
            const time = this.packagekit[i].timestamp;
            packages.sort();

            if (prevTime && (time - prevTime) <= 600000 &&
                prevPackages!.toString() == packages.toString())
                history.pop();

            history.push({ time, packages: this.packagekit[i].packages, num_packages: packages.length });

            if (history.length === 3)
                break;

            prevPackages = packages;
            prevTime = time;
        }

        return history;
    }

    override render() {
        const history = this.#mergeHistory();
        if (history.length === 0) return nothing;

        const rows = history.map((update, index) => ({
            props: { key: update.time },
            columns: [
                { title: timeformat.dateTime(update.time), props: { className: "history-time" } },
                {
                    title: html`<div class="list-view-pf-additional-info-item">
                        <svg fill="currentColor" height="1em" width="1em" viewBox="0 0 512 512"><path d="M480 160H320l-36-40H68a36 36 0 00-36 36v296a36 36 0 0036 36h412a36 36 0 0036-36V196a36 36 0 00-36-36z"/></svg>
                        ${cockpit.format(cockpit.ngettext("$0 package", "$0 packages", update.num_packages), update.num_packages)}
                    </div>`,
                    props: { className: "history-pkgcount" },
                },
            ],
            initiallyExpanded: index == 0,
            hasPadding: true,
            expandedContent: html`<pk-package-list .packages=${update.packages}></pk-package-list>`,
        }));

        return html`
            <cockpit-listing-table aria-label=${_("Updates history")}
                .showHeader=${false}
                class="updates-history"
                .columns=${[_("Time"), _("History package count")]}
                .rows=${rows}>
            </cockpit-listing-table>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'pk-package-list': PackageList;
        'pk-history': History;
    }
}
