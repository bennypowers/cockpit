/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, type TemplateResult } from 'lit';
import client from "../client";

import { StorageCard, StorageDescription, new_card, register_crossref } from "../pages.js";
import { StorageUsageBar } from "../storage-controls.js";
import { std_lock_action } from "../crypto/actions.js";
import { std_format_action } from "../block/actions.js";
import { btrfs_device_usage } from "./utils.js";

const _ = cockpit.gettext;

export function make_btrfs_device_card(next: any, backing_block: any, content_block: any, block_btrfs: any) {
    const label = block_btrfs && block_btrfs.data.label;
    const uuid = block_btrfs && block_btrfs.data.uuid;
    const use = btrfs_device_usage(client, uuid, block_btrfs.path);

    const btrfs_card = new_card({
        title: _("btrfs device"),
        location: {
            label: label || uuid,
            to: ["btrfs-volume", uuid],
        },
        next,
        component: BtrfsDeviceCard,
        props: { backing_block, content_block },
        actions: btrfs_device_actions(backing_block, content_block),
    });

    register_crossref({
        key: uuid,
        card: btrfs_card,
        size: StorageUsageBar({ stats: use, short: true }),
    });

    return btrfs_card;
}

function BtrfsDeviceCard({ card, content_block }: any): TemplateResult {
    const block_btrfs = client.blocks_fsys_btrfs[content_block.path];
    const uuid = block_btrfs && block_btrfs.data.uuid;
    const label = block_btrfs && block_btrfs.data.label;
    const use = btrfs_device_usage(client, uuid, block_btrfs.path);

    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                ${StorageDescription({ title: _("btrfs volume"), children: uuid
                    ? html`<pf-v6-button variant="link" inline
                                @click=${() => cockpit.location.go(["btrfs-volume", uuid])}>
                                ${label || uuid}
                           </pf-v6-button>`
                    : html`-`
                })}
                ${StorageDescription({ title: _("UUID"), value: content_block.IdUUID })}
                ${block_btrfs
                    ? StorageDescription({ title: _("Usage"), children: StorageUsageBar({ stats: use }) })
                    : ''}
            </dl>
        </div>
    ` });
}

export function btrfs_device_actions(backing_block: any, content_block: any) {
    if (backing_block && content_block)
        return [
            std_lock_action(backing_block, content_block),
            std_format_action(backing_block, content_block),
        ];
    else
        return [];
}
