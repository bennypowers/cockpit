/*
 * Copyright (C) 2017 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, nothing, type TemplateResult } from 'lit';
import { show_modal_dialog } from "cockpit-components-dialog.js";

const _ = cockpit.gettext;

export function debug(...args: unknown[]) {
    if (window.debugging == "all" || window.debugging?.includes("apps")) {
        console.debug("apps:", ...args);
    }
}

export function icon_url(path_or_url: string): string {
    if (!path_or_url)
        return "default.png";

    if (path_or_url[0] != '/')
        return path_or_url;

    const queryobj: any = {
        payload: "fsread1",
        binary: "raw",
        path: path_or_url,
    };

    if (path_or_url.endsWith(".svg")) {
        queryobj.external = { "content-type": "image/svg+xml" };
    }

    const prefix = (new URL(cockpit.transport.uri("channel/" + cockpit.transport.csrf_token))).pathname;
    const query = window.btoa(JSON.stringify(queryobj));
    return prefix + '?' + query;
}

export interface JobProgress {
    percentage: number;
    waiting: boolean;
    cancel: (() => void) | null;
}

export function renderProgressBar(data: JobProgress, opts?: { size?: string, id?: string, ariaLabelledBy?: string }): TemplateResult {
    if (data.waiting) {
        return html`
            <div class="pf-v6-l-split">
                <div class="pf-v6-l-split__item pf-m-fill progress-title">
                    ${_("Waiting for other programs to finish using the package manager...")}
                </div>
                <div class="pf-v6-l-split__item">
                    <span class="pf-v6-c-spinner pf-m-md" role="progressbar"></span>
                </div>
            </div>`;
    }
    return html`
        <div class="pf-v6-c-progress ${opts?.size === 'sm' ? 'pf-m-sm' : ''} progress-bar"
             id=${opts?.id || nothing}
             role="progressbar"
             aria-valuenow=${data.percentage}
             aria-valuemin="0" aria-valuemax="100"
             aria-labelledby=${opts?.ariaLabelledBy || nothing}>
            <div class="pf-v6-c-progress__bar" style="width: ${data.percentage}%">
                <span class="pf-v6-c-progress__measure">${Math.round(data.percentage)}%</span>
            </div>
        </div>`;
}

export function renderCancelButton(data: JobProgress): TemplateResult {
    return html`
        <pf-v6-button variant="secondary" ?disabled=${!data.cancel}
            @click=${() => data.cancel?.()}>
            ${_("Cancel")}
        </pf-v6-button>`;
}

export class ProgressReporter {
    base: number;
    range: number;
    percentage: number;
    callback: (data: JobProgress) => void;

    constructor(base: number, range: number, callback: (data: JobProgress) => void) {
        this.base = base;
        this.range = range;
        this.callback = callback;
        this.percentage = 0;
        this.progress_reporter = this.progress_reporter.bind(this);
    }

    progress_reporter(data: JobProgress) {
        if (data.percentage >= 0) {
            const newPercentage = this.base + data.percentage / 100 * this.range;
            if (this.percentage == undefined || newPercentage >= this.percentage)
                this.percentage = newPercentage;
        }
        this.callback({ ...data, percentage: this.percentage });
    }
}

export const show_error = (ex: any) => {
    if (ex.code == "cancelled")
        return;

    if (ex.code == "not-found")
        ex.detail = _("No installation package found for this application.");

    show_modal_dialog(
        {
            title: _("Error"),
            body: html`<p>${typeof ex == 'string' ? ex : (ex.detail || ex.message)}</p>`,
        },
        {
            cancel_button: { text: _("Close"), variant: "secondary" },
            actions: [],
        });
};

export interface Launchable {
    type: string;
    name: string;
}

export interface Component {
    id: string;
    pkgname: string;
    name: string;
    summary: string;
    description: any;
    icon: string;
    file?: string;
    screenshots: { full: string }[];
    launchables: Launchable[];
    urls: { type: string, link: string }[];
    installed?: boolean;
}

export const launch = (comp: Component) => {
    for (const l of comp.launchables) {
        if (l.type == "cockpit-manifest") {
            debug("launching", l.name, "in component", JSON.stringify(comp));
            cockpit.jump([l.name]);
            return;
        }
    }
};

export function reload_bridge_packages() {
    return cockpit.dbus(null, { bus: "internal" }).call("/packages", "cockpit.Packages", "Reload", []);
}
