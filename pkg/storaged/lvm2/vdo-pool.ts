/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, type TemplateResult } from 'lit';
import client from "../client";

import { StorageOnOff } from "../storage-controls.js";
import { grow_dialog } from "../block/resize.js";
import { StorageCard, StorageDescription, new_card } from "../pages.js";
import { fmt_size } from "../utils.js";

const _ = cockpit.gettext;

export function make_vdo_pool_card(next: any, vgroup: any, lvol: any) {
    const vdo_iface = client.vdo_vols[lvol.path];
    const vdo_pool_vol = client.lvols[vdo_iface.VDOPool];

    if (!vdo_pool_vol) return null;

    return new_card({
        title: _("LVM2 VDO pool"),
        next,
        component: LVM2VDOPoolCard,
        props: { vgroup, lvol, vdo_iface, vdo_pool_vol },
        actions: [
            { title: _("Grow"), action: () => grow_dialog(client, vdo_pool_vol, {}) },
        ],
    });
}

function LVM2VDOPoolCard({ card, lvol, vdo_iface, vdo_pool_vol }: any): TemplateResult {
    function toggle_compression() {
        const new_state = !vdo_iface.Compression;
        return vdo_iface.EnableCompression(new_state, {})
            .then(() => client.wait_for(() => vdo_iface.Compression === new_state));
    }

    function toggle_deduplication() {
        const new_state = !vdo_iface.Deduplication;
        return vdo_iface.EnableDeduplication(new_state, {})
            .then(() => client.wait_for(() => vdo_iface.Deduplication === new_state));
    }

    function perc(ratio: number) {
        return (ratio * 100).toFixed(0) + "%";
    }

    const used_pct = perc(vdo_iface.UsedSize / vdo_pool_vol.Size);

    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                ${StorageDescription({ title: _("Name"), value: vdo_pool_vol.Name })}
                ${StorageDescription({ title: _("Size"), value: fmt_size(vdo_pool_vol.Size) })}
                ${StorageDescription({ title: _("Data used"), children: html`${fmt_size(vdo_iface.UsedSize)} (${used_pct})` })}
                ${StorageDescription({ title: _("Metadata used"), value: perc(lvol.MetadataAllocatedRatio) })}
                ${StorageDescription({ title: _("Compression"), children: StorageOnOff({ state: vdo_iface.Compression, "aria-label": _("Use compression"), onChange: toggle_compression }) })}
                ${StorageDescription({ title: _("Deduplication"), children: StorageOnOff({ state: vdo_iface.Deduplication, "aria-label": _("Use deduplication"), onChange: toggle_deduplication }) })}
            </dl>
        </div>
    ` });
}
