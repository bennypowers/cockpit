/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { html } from 'lit';

import { apply_modal_dialog, show_modal_dialog } from "cockpit-components-dialog.ts";

const _ = cockpit.gettext;

export function rename_group_dialog(group: string) {
    let dlg: ReturnType<typeof show_modal_dialog> | null = null;

    const state = {
        name: group
    };

    function change(field: string, value: string) {
        (state as Record<string, string>)[field] = value;
        update();
    }

    function update() {
        const props = {
            id: "group-confirm-rename-dialog",
            title: cockpit.format(_("Rename group $0"), group),
            body: html`
                <form class="pf-v6-c-form pf-m-horizontal" @submit=${apply_modal_dialog}>
                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="group-name">
                            <span class="pf-v6-c-form__label-text">${_("New name")}</span>
                        </label>
                        <div class="pf-v6-c-form__group-control">
                            <pf-v6-text-input id="group-name"
                                .value=${state.name}
                                @input=${(e: Event) => change("name", (e.target as HTMLInputElement).value)}>
                            </pf-v6-text-input>
                        </div>
                    </div>
                    <div class="pf-v6-c-helper-text">
                        <div class="pf-v6-c-helper-text__item pf-m-warning">
                            <span class="pf-v6-c-helper-text__item-text">${_("Renaming a group may affect sudo and similar rules")}</span>
                        </div>
                    </div>
                </form>`,
            variant: 'small',
        };

        const footer = {
            actions: [
                {
                    caption: _("Rename"),
                    style: "primary",
                    clicked: () => cockpit.spawn(["groupmod", group, "--new-name", state.name], { superuser: "require", err: "message" }).then(() => dlg?.close())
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
