/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { html } from 'lit';

import { show_modal_dialog, apply_modal_dialog } from "cockpit-components-dialog.ts";
import { has_errors, is_valid_char_name } from "./dialog-utils.ts";

import "cockpit-components-form-helper.ts";

const _ = cockpit.gettext;

interface GroupInfo {
    name: string;
    gid: number;
}

function validate_name(name: string, groups: GroupInfo[]) {
    if (!name)
        return _("No group name specified");

    for (let i = 0; i < name.length; i++) {
        if (!is_valid_char_name(name[i]))
            return _("The group name can only consist of letters from a-z, digits, dots, dashes and underscores");
    }

    for (let k = 0; k < groups.length; k++) {
        if (groups[k].name == name)
            return _("A group with this name already exists");
    }

    return null;
}

function validate_group(id: string, _groups: GroupInfo[]) {
    if (!id)
        return _("No ID specified");

    const id_num = parseInt(id);
    if (id_num.toString() !== id || id_num < 0)
        return _("The group ID must be positive integer");

    return null;
}

export function group_create_dialog(groups: GroupInfo[], setGroupsCardExpanded: (expanded: boolean) => void, min_gid: number, max_gid: number) {
    let dlg: ReturnType<typeof show_modal_dialog> | null = null;
    const state = {
        name: "",
        id: "",
    };
    let errors: Record<string, string | null | undefined> = {};

    const gids = groups
        .filter(g => g.name !== 'nobody')
        .map(group => group.gid);

    change("id", (Math.max(min_gid, Math.max(...gids.filter(id => id < max_gid)) + 1) + 1).toString());

    function change(field: string, value: string) {
        (state as Record<string, string>)[field] = value;
        errors = {};
        update();
    }

    function validate(name: string, id: string) {
        const errs: Record<string, string | null | undefined> = {};

        errs.name = validate_name(name, groups);
        errs.id = validate_group(id, groups);
        errors = errs;

        return !has_errors(errs);
    }

    function create(name: string, id: string) {
        const valid = validate(name, id);
        if (valid) {
            const group_add_cmd = ["groupadd", name, "-g", id];
            return cockpit.spawn(group_add_cmd, { superuser: "require", err: "message" });
        } else {
            update();
            return Promise.reject();
        }
    }

    function update() {
        const props = {
            id: "groups-create-dialog",
            title: _("Create new group"),
            body: html`
                <form class="pf-v6-c-form pf-m-horizontal" @submit=${apply_modal_dialog}>
                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="groups-create-name">
                            <span class="pf-v6-c-form__label-text">${_("Name")}</span>
                        </label>
                        <div class="pf-v6-c-form__group-control">
                            <pf-v6-text-input id="groups-create-name"
                                data-validated=${errors?.name ? "error" : "default"}
                                .value=${state.name}
                                @input=${(e: Event) => change("name", (e.target as HTMLInputElement).value)}>
                            </pf-v6-text-input>
                            <cockpit-form-helper .helperTextInvalid=${errors?.name || ''}></cockpit-form-helper>
                        </div>
                    </div>

                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="groups-create-id">
                            <span class="pf-v6-c-form__label-text">${_("ID")}</span>
                        </label>
                        <div class="pf-v6-c-form__group-control">
                            <pf-v6-text-input id="groups-create-id"
                                data-validated=${errors?.id ? "error" : "default"}
                                .value=${state.id}
                                @input=${(e: Event) => change("id", (e.target as HTMLInputElement).value)}>
                            </pf-v6-text-input>
                            <cockpit-form-helper .helperTextInvalid=${errors?.id || ''}></cockpit-form-helper>
                        </div>
                    </div>
                </form>`
        };

        const footer = {
            actions: [
                {
                    caption: _("Create"),
                    style: "primary",
                    clicked: () => create(state.name, state.id).then(() => setGroupsCardExpanded(true))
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
