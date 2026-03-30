/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import "cockpit-components-dropdown.ts";

import { delete_group_dialog } from "./delete-group-dialog.ts";
import { rename_group_dialog } from "./rename-group-dialog.ts";

const _ = cockpit.gettext;

interface GroupInfo {
    name: string;
    isUserCreatedGroup: boolean;
    userlistPrimary: string[];
}

@customElement('cockpit-group-actions')
export class GroupActions extends LitElement {
    @property({ attribute: false }) accessor group!: GroupInfo;

    override createRenderRoot() {
        return this;
    }

    override render() {
        if (!this.group?.isUserCreatedGroup)
            return nothing;

        return html`
            <cockpit-kebab-dropdown>
                <pf-v6-menu-item @click=${() => rename_group_dialog(this.group.name)}>
                    ${_("Rename group")}
                </pf-v6-menu-item>
                <hr />
                <pf-v6-menu-item class="delete-resource-red"
                    @click=${() => delete_group_dialog(this.group)}>
                    ${_("Delete group")}
                </pf-v6-menu-item>
            </cockpit-kebab-dropdown>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-group-actions': GroupActions;
    }
}
