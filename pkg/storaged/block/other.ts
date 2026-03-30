/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, type TemplateResult } from 'lit';
import client from "../client.js";

import { StorageCard, StorageDescription, new_card } from "../pages.js";
import { block_name, should_ignore } from "../utils.js";
import { partitionable_block_actions } from "../partitions/actions.js";
import { OtherIcon } from "../icons/gnome-icons.js";

import { make_block_page } from "../block/create-pages.js";

const _ = cockpit.gettext;

export function make_other_page(parent: any, block: any) {
    if (should_ignore(client, block.path))
        return;

    const other_card = new_card({
        title: _("Block device"),
        next: null,
        page_block: block,
        page_icon: OtherIcon,
        for_summary: true,
        job_path: block.path,
        component: OtherCard,
        props: { block },
        actions: partitionable_block_actions(block),
    });

    make_block_page(parent, block, other_card, { partitionable: true });
}

function OtherCard({ card, block }: { card: any, block: any }): TemplateResult {
    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                ${StorageDescription({ title: _("Device number"), value: (block.DeviceNumber >> 8) + ":" + (block.DeviceNumber & 0xFF) })}
                ${StorageDescription({ title: _("Device file"), value: block_name(block) })}
            </dl>
        </div>
    ` });
}
