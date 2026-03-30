/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, type TemplateResult } from 'lit';

import { StorageCard, StorageDescription, new_card } from "../pages.js";
import { std_format_action } from "./actions.js";
import { std_lock_action } from "../crypto/actions.js";

const _ = cockpit.gettext;

export function make_unrecognized_data_card(next: any, backing_block: any, content_block: any) {
    return new_card({
        title: _("Unrecognized data"),
        next,
        component: UnrecognizedDataCard,
        props: { backing_block, content_block },
        actions: [
            std_lock_action(backing_block, content_block),
            std_format_action(backing_block, content_block),
        ]
    });
}

function UnrecognizedDataCard({ card, content_block }: { card: any, backing_block: any, content_block: any }): TemplateResult {
    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                ${StorageDescription({ title: _("Usage"), value: content_block.IdUsage || "-" })}
                ${StorageDescription({ title: _("Type"), value: content_block.IdType || "-" })}
            </dl>
        </div>
    ` });
}
