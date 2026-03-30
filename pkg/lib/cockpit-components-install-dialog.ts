/*
 * Copyright (C) 2018 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, nothing, type TemplateResult } from 'lit';

import { show_modal_dialog } from "cockpit-components-dialog.ts";
import { getPackageManager, InstallProgressType } from "packagemanager";

import "cockpit-components-install-dialog.css";

const _ = cockpit.gettext;

interface InstallDialogOptions {
    title?: string;
    text?: string;
}

function fmt_to_html(format: string, ...args: (TemplateResult | string)[]): TemplateResult {
    const parts = format.split(/(\$[0-9]+)/g);
    const mapped = parts.map(part => {
        if (part[0] === "$") {
            return args[parseInt(part.slice(1))];
        }
        return part;
    });
    return html`${mapped}`;
}

/* Calling install_dialog will open a dialog that lets the user
 * install the given package.
 *
 * The install_dialog function returns a promise that is fulfilled when the dialog closes after
 * a successful installation.  The promise is rejected when the user cancels the dialog.
 *
 * If the package is already installed before the dialog opens, we still go
 * through all the motions and the dialog closes successfully without doing
 * anything when the user hits "Install".
 *
 * You shouldn't call install_dialog unless you know that PackageKit is available.
 * (If you do anyway, the resulting D-Bus errors will be shown to the user.)
 */
export async function install_dialog(pkg: string | string[], options?: InstallDialogOptions) {
    let data: any = null;
    let error_message: string | null = null;
    let progress_message: string | null = null;
    let cancel: (() => void) | null = null;
    let done: (f: boolean) => void = () => {};

    if (!Array.isArray(pkg))
        pkg = [pkg];

    options = options || {};

    const package_manager = await getPackageManager();
    const prom = new Promise<void>((resolve, reject) => {
        done = f => { if (f) resolve(); else reject(); };
    });

    let dialog: ReturnType<typeof show_modal_dialog> | null = null;

    function update() {
        let extra_details: TemplateResult | typeof nothing = nothing;
        let remove_details: TemplateResult | typeof nothing = nothing;
        let footer_message: TemplateResult | string | undefined;

        const missing_name = html`<strong>${pkg.join(", ")}</strong>`;

        if (data && data.extra_names.length > 0) {
            extra_details = html`
                <div class="scale-up-ct">
                    ${_("Additional packages:")}
                    <ul class="package-list-ct">
                        ${(data.extra_names as string[]).map((id: string) => html`<li>${id}</li>`)}
                    </ul>
                </div>`;
        }

        if (data && data.remove_names.length > 0) {
            remove_details = html`
                <div class="scale-up-ct">
                    <pf-v6-icon icon="exclamation-triangle" set="fas"></pf-v6-icon> ${_("Removals:")}
                    <ul class="package-list">
                        ${(data.remove_names as string[]).map((id: string) => html`<li>${id}</li>`)}
                    </ul>
                </div>`;
        }

        if (progress_message) {
            footer_message = html`
                <div class="pf-v6-l-flex pf-m-space-items-sm pf-m-align-items-center">
                    <span>${progress_message}</span>
                    <pf-v6-spinner size="sm"></pf-v6-spinner>
                </div>`;
        } else if (data?.download_size) {
            footer_message = html`
                <div>
                    ${fmt_to_html(_("Total size: $0"), html`<strong>${cockpit.format_bytes(data.download_size)}</strong>`)}
                </div>`;
        }

        const body = {
            id: "dialog",
            title: options!.title || _("Install software"),
            body: html`
                <div class="scroll">
                    <p>${fmt_to_html(options!.text || _("$0 will be installed."), missing_name)}</p>
                    ${remove_details}
                    ${extra_details}
                </div>`,
            static_error: error_message || undefined,
        };

        const footer = {
            actions: [
                {
                    caption: _("Install"),
                    style: "primary",
                    clicked: install_missing,
                    disabled: data == null
                }
            ],
            idle_message: footer_message,
            dialog_done: (f: boolean) => { if (!f && cancel) cancel(); done(f); }
        };

        if (dialog) {
            dialog.setProps(body);
            dialog.setFooterProps(footer);
        } else {
            dialog = show_modal_dialog(body, footer);
        }
    }

    function check_missing() {
        package_manager.check_missing_packages(pkg as string[],
            (p: any) => {
                cancel = p.cancel;
                let pm = null;
                if (p.waiting)
                    pm = _("Waiting for other software management operations to finish");
                else
                    pm = _("Checking installed software");
                if (pm !== progress_message) {
                    progress_message = pm;
                    update();
                }
            })
            .then((d: any) => {
                if (d.unavailable_names.length > 0)
                    error_message = cockpit.format(_("$0 is not available from any repository."),
                        d.unavailable_names[0]);
                else
                    data = d;
                progress_message = null;
                cancel = null;
                update();
            })
            .catch((e: any) => {
                progress_message = null;
                cancel = null;
                error_message = e.toString();
                update();
            });
    }

    function install_missing(progress_cb: (msg: string | TemplateResult, cancel?: (() => void) | null) => void) {
        return package_manager.install_missing_packages(data,
            (p: any) => {
                let text: TemplateResult | string | null = null;
                if (p.waiting) {
                    text = _("Waiting for other software management operations to finish");
                } else if (p.package) {
                    let fmt;
                    if (p.info === InstallProgressType.DOWNLOADING)
                        fmt = _("Downloading $0");
                    else if (p.info === InstallProgressType.REMOVING)
                        fmt = _("Removing $0");
                    else
                        fmt = _("Installing $0");
                    text = fmt_to_html(fmt, html`<strong>${p.package}</strong>`);
                }
                progress_cb(text!, p.cancel);
            });
    }

    update();
    check_missing();
    return prom;
}
