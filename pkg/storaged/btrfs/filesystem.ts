/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, type TemplateResult } from 'lit';
import client from "../client";

import { new_card, ChildrenTable, StorageCard, StorageDescription } from "../pages.js";
import { StorageUsageBar } from "../storage-controls.js";
import { btrfs_device_usage } from "./utils.js";
import { btrfs_device_actions } from "./device.js";
import { BtrfsLabelDescription } from "./volume.js";

const _ = cockpit.gettext;

export function make_btrfs_filesystem_card(next: any, backing_block: any, content_block: any) {
    return new_card({
        title: _("btrfs filesystem"),
        next,
        actions: btrfs_device_actions(backing_block, content_block),
        component: BtrfsFilesystemCard,
        props: { backing_block, content_block },
    });
}

function BtrfsFilesystemCard({ card, content_block }: { card: any, backing_block: any, content_block: any }): TemplateResult {
    const block_btrfs = client.blocks_fsys_btrfs[content_block.path];
    const uuid = block_btrfs && block_btrfs.data.uuid;
    const use = btrfs_device_usage(client, uuid, block_btrfs.path);

    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                ${BtrfsLabelDescription({ block_btrfs })}
                ${StorageDescription({ title: _("UUID"), value: content_block.IdUUID })}
                ${block_btrfs
                    ? StorageDescription({ title: _("Usage"), children: StorageUsageBar({ stats: use }) })
                    : ''}
            </dl>
        </div>
        ${ChildrenTable({
            emptyCaption: _("No subvolumes"),
            aria_label: _("btrfs subvolumes"),
            page: card.page,
        })}
    ` });
}
