/*
 * Copyright (C) 2022 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { html, nothing } from 'lit';

import { show_modal_dialog } from "cockpit-components-dialog.ts";

const _ = cockpit.gettext;

interface GroupInfo {
    name: string;
    userlistPrimary: string[];
}

export function delete_group_dialog(group: GroupInfo) {
    const props = {
        id: "group-confirm-delete-dialog",
        title: cockpit.format(_("Permanently delete $0 group?"), group.name),
        body: group.userlistPrimary.length > 0
            ? html`
                <div class="pf-v6-l-stack pf-m-gutter">
                    <p>${_("This group is the primary group for the following users:")}</p>
                    <ul class="pf-v6-c-list">
                        ${group.userlistPrimary.map(account => html`<li class="list-item">${account}</li>`)}
                    </ul>
                </div>`
            : nothing
    };

    const footer = {
        actions: [
            {
                caption: group.userlistPrimary.length > 0 ? _("Force delete") : _("Delete"),
                style: "danger",
                clicked: () => {
                    const prog = ["groupdel"];
                    if (group.userlistPrimary.length > 0)
                        prog.push("-f");
                    prog.push(group.name);

                    return cockpit.spawn(prog, { superuser: "require", err: "message" });
                }
            }
        ]
    };

    show_modal_dialog(props, footer);
}
