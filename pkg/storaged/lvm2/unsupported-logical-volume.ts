/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, type TemplateResult } from 'lit';

import { StorageCard, new_page, new_card } from "../pages.js";
import { lvol_delete } from "./block-logical-volume.js";

const _ = cockpit.gettext;

export function make_unsupported_logical_volume_page(parent: any, vgroup: any, lvol: any, next_card: any) {
    const unsupported_card = new_card({
        title: _("Unsupported logical volume"),
        next: next_card,
        page_location: ["vg", vgroup.Name, lvol.Name],
        page_name: lvol.Name,
        page_size: lvol.Size,
        component: LVM2UnsupportedLogicalVolumeCard,
        props: { vgroup, lvol },
        actions: [
            { title: _("Deactivate"), action: () => lvol.Deactivate({}) },
            { title: _("Delete"), action: () => lvol_delete(lvol, unsupported_card), danger: true },
        ]
    });

    new_page(parent, unsupported_card);
}

function LVM2UnsupportedLogicalVolumeCard({ card }: { card: any }): TemplateResult {
    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <p>${_("INTERNAL ERROR - This logical volume is marked as active and should have an associated block device. However, no such block device could be found.")}</p>
        </div>
    ` });
}
