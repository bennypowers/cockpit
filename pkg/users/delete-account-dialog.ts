/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { html } from 'lit';

import { show_modal_dialog } from "cockpit-components-dialog.ts";

const _ = cockpit.gettext;

export function delete_account_dialog(account: { name: string }) {
    let dlg: ReturnType<typeof show_modal_dialog> | null = null;

    const state = {
        delete_files: false
    };

    function change(field: string, value: boolean) {
        (state as Record<string, boolean>)[field] = value;
        update();
    }

    function update() {
        const props = {
            id: "account-confirm-delete-dialog",
            title: cockpit.format(_("Delete $0"), account.name),
            body: html`
                <label>
                    <input type="checkbox" id="account-confirm-delete-files"
                        .checked=${state.delete_files}
                        @change=${(e: Event) => change("delete_files", (e.target as HTMLInputElement).checked)} />
                    ${_("Delete files")}
                </label>`
        };

        const footer = {
            actions: [
                {
                    caption: _("Delete"),
                    style: "danger",
                    clicked: () => {
                        const prog = ["/usr/sbin/userdel"];
                        if (state.delete_files)
                            prog.push("-r");
                        prog.push(account.name);

                        return cockpit.spawn(prog, { superuser: "require", err: "message" })
                            .then(function () {
                                cockpit.location.go("/");
                            });
                    }
                }
            ]
        };

        if (!dlg)
            dlg = show_modal_dialog(props, footer);
        else {
            dlg.setProps(props);
            dlg.setFooterProps(footer);
        }
    }

    update();
}
