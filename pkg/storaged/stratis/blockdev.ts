/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, type TemplateResult } from 'lit';
import client from "../client";

import { StorageCard, StorageDescription, new_card, register_crossref } from "../pages.js";
import { std_format_action } from "../block/actions.js";
import { fmt_size } from "../utils.js";
import { std_lock_action } from "../crypto/actions.js";

const _ = cockpit.gettext;

export function make_stratis_blockdev_card(next: any, backing_block: any, content_block: any) {
    const blockdev = client.blocks_stratis_blockdev[content_block.path];
    const pool = blockdev && client.stratis_pools[blockdev.Pool];
    const uuid = client.blocks_stratis_stopped_pool[content_block.path];

    const blockdev_card = new_card({
        title: _("Stratis block device"),
        location: {
            label: pool ? pool.Name : client.stratis_manager.StoppedPools[uuid]?.name?.v || uuid,
            to: ["pool", pool ? pool.Uuid : uuid],
        },
        next,
        component: StratisBlockdevCard,
        props: { backing_block, content_block, pool, stopped_pool: uuid },
        actions: [
            std_lock_action(backing_block, content_block),
            std_format_action(backing_block, content_block),
        ]
    });

    if (pool || uuid) {
        let extra;
        if (blockdev && blockdev.Tier == 0) extra = _("data");
        else if (blockdev && blockdev.Tier == 1) extra = _("cache");
        else extra = null;

        register_crossref({
            key: pool || uuid,
            card: blockdev_card,
            actions: [],
            size: blockdev ? fmt_size(Number(blockdev.TotalPhysicalSize)) : fmt_size(content_block.Size),
            extra,
        });
    }

    return blockdev_card;
}

function StratisBlockdevCard({ card, pool, stopped_pool }: any): TemplateResult {
    const pool_name = pool ? pool.Name : stopped_pool;
    const pool_uuid = pool ? pool.Uuid : stopped_pool;

    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                ${StorageDescription({ title: _("Stratis pool"), children: (pool || stopped_pool)
                    ? html`<pf-v6-button variant="link" inline
                                @click=${() => cockpit.location.go(["pool", pool_uuid])}>
                                ${pool_name}
                           </pf-v6-button>`
                    : html`-`
                })}
            </dl>
        </div>
    ` });
}
