/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, type TemplateResult } from 'lit';
import client from "../client";

import { get_partitions, register_available_free_space } from "../utils.js";
import { StorageCard, ChildrenTable, new_page, new_card } from "../pages.js";
import { format_dialog } from "../block/format-dialog.js";
import { make_block_page } from "../block/create-pages.js";

import { make_partition_card, delete_partition } from "./partition.js";

const _ = cockpit.gettext;

function make_partition_pages(parent: any, block: any) {
    const block_ptable = client.blocks_ptable[block.path];
    let counter = 0;

    function make_free_space_page(parent: any, start: number, size: number, enable_dos_extended: boolean) {
        counter++;
        const card = new_card({
            page_name: _("Free space"),
            page_key: "free-space-" + counter,
            page_size: size,
            actions: [
                {
                    title: _("Create partition"),
                    action: () => format_dialog(client, block.path, start, size, enable_dos_extended),
                }
            ],
        });
        new_page(parent, card);
    }

    function make_extended_partition_page(parent: any, partition: any) {
        const card = new_card({
            page_name: _("Extended partition"),
            page_size: partition.size,
            actions: [
                { title: _("Delete"), action: () => delete_partition(partition.block, card), danger: true },
            ]
        });
        const page = new_page(parent, card);
        process_partitions(page, partition.partitions, false);
    }

    function process_partitions(parent: any, partitions: any[], enable_dos_extended: boolean) {
        for (const p of partitions) {
            if (p.type == 'free') {
                register_available_free_space(client, block, p);
                make_free_space_page(parent, p.start, p.size, enable_dos_extended);
            } else if (p.type == 'container') {
                make_extended_partition_page(parent, p);
            } else {
                const card = make_partition_card(null, p.block);
                make_block_page(parent, p.block, card);
            }
        }
    }

    process_partitions(parent, get_partitions(client, block), block_ptable.Type == 'dos');
}

export function make_partition_table_page(parent: any, block: any, next_card: any, partitionable: boolean) {
    const block_ptable = client.blocks_ptable[block.path];

    const parts_card = new_card({
        title: (block_ptable.Type
            ? cockpit.format(_("$0 partitions"), block_ptable.Type.toLocaleUpperCase())
            : _("Partitions")),
        next: next_card,
        component: partitionable ? PartitionsCard : UnexpectedPartitionsCard,
        props: {},
    });

    const p = new_page(parent, parts_card, { sorted: false });
    if (partitionable)
        make_partition_pages(p, block);
}

function PartitionsCard({ card }: any): TemplateResult {
    return StorageCard({ card, children: html`
        ${ChildrenTable({ emptyCaption: _("No partitions found"), aria_label: _("Partitions"), page: card.page })}
    ` });
}

function UnexpectedPartitionsCard({ card }: any): TemplateResult {
    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <pf-v6-alert variant="info" inline>
                <span slot="header">${_("Unexpected partitions")}</span>
                <p>${_("Partitions are not supported on this block device. If it is used as a disk for a virtual machine, the partitions must be managed by the operating system inside the virtual machine.")}</p>
            </pf-v6-alert>
        </div>
    ` });
}
