/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { html } from 'lit';

import { has_errors } from "./dialog-utils.ts";
import { show_modal_dialog, apply_modal_dialog } from "cockpit-components-dialog.ts";

const _ = cockpit.gettext;

export function account_shell_dialog(account: { name: string; shell: string }, shells: string[]) {
    let dlg: ReturnType<typeof show_modal_dialog> | null = null;

    const state = {
        shell: account.shell,
    };

    let errors: Record<string, string | undefined> = {};

    function change(field: string, value: string) {
        (state as Record<string, string>)[field] = value;
        update();
    }

    function validate() {
        errors = {};
        return !has_errors(errors);
    }

    function update() {
        const props = {
            id: "shell-dialog",
            title: _("Change shell"),
            body: html`
                <form class="shell-modal pf-v6-c-form" @submit=${apply_modal_dialog}>
                    <div class="pf-v6-c-form__group">
                        <div class="pf-v6-c-form__group-control">
                            <select class="pf-v6-c-form-control"
                                id="edit-user-shell"
                                data-selected=${state.shell}
                                .value=${state.shell}
                                @change=${(e: Event) => change("shell", (e.target as HTMLSelectElement).value)}>
                                ${shells.map(shell_path => html`
                                    <option value=${shell_path} ?selected=${shell_path === state.shell}>${shell_path}</option>
                                `)}
                            </select>
                        </div>
                    </div>
                </form>`,
            variant: "small"
        };

        const footer = {
            actions: [
                {
                    caption: _("Change"),
                    style: "primary",
                    clicked: () => {
                        if (validate()) {
                            return cockpit.spawn(["usermod", "--shell", state.shell, account.name],
                                { superuser: "require", err: "message" });
                        } else {
                            update();
                            return Promise.reject();
                        }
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
