/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, nothing, type TemplateResult } from 'lit';
import client from "../client";

import { StorageCard, StorageDescription, new_card } from "../pages.js";
import { std_format_action } from "../block/actions.js";
import {
    fmt_size, decode_filename, encode_filename,
    parse_options, unparse_options, extract_option,
} from "../utils.js";
import { std_lock_action } from "../crypto/actions.js";

const _ = cockpit.gettext;

async function set_swap_noauto(block: any, noauto: boolean) {
    for (const conf of block.Configuration) {
        if (conf[0] == "fstab") {
            const options = parse_options(decode_filename(conf[1].opts.v));
            extract_option(options, "defaults");
            extract_option(options, "noauto");
            if (noauto) options.push("noauto");
            if (options.length == 0) options.push("defaults");
            const new_conf = [
                "fstab",
                Object.assign({}, conf[1], {
                    opts: { t: 'ay', v: encode_filename(unparse_options(options)) }
                })
            ];
            await block.UpdateConfigurationItem(conf, new_conf, {});
            return;
        }
    }

    await block.AddConfigurationItem(
        ["fstab", {
            dir: { t: 'ay', v: encode_filename("none") },
            type: { t: 'ay', v: encode_filename("swap") },
            opts: { t: 'ay', v: encode_filename(noauto ? "noauto" : "defaults") },
            freq: { t: 'i', v: 0 },
            passno: { t: 'i', v: 0 },
            "track-parents": { t: 'b', v: true }
        }], {});
}

export function make_swap_card(next: any, backing_block: any, content_block: any) {
    const block_swap = client.blocks_swap[content_block.path];

    async function start() {
        await block_swap.Start({});
        await set_swap_noauto(content_block, false);
    }

    async function stop() {
        await block_swap.Stop({});
        await set_swap_noauto(content_block, true);
    }

    return new_card({
        title: _("Swap"),
        next,
        component: SwapCard,
        props: { block: content_block, block_swap },
        actions: [
            std_lock_action(backing_block, content_block),
            (block_swap && block_swap.Active ? { title: _("Stop"), action: stop } : null),
            (block_swap && !block_swap.Active ? { title: _("Start"), action: start } : null),
            std_format_action(backing_block, content_block),
        ]
    });
}

function SwapCard({ card, block, block_swap }: { card: any, block: any, block_swap: any }): TemplateResult {
    const is_active = block_swap && block_swap.Active;
    let used: string;

    if (is_active) {
        const samples = client.swap_sizes.data[decode_filename(block.Device)];
        used = samples ? fmt_size(samples[0] - samples[1]) : _("Unknown");
    } else {
        used = "-";
    }

    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                ${StorageDescription({ title: _("Used"), value: used })}
            </dl>
        </div>
    ` });
}
