/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, type TemplateResult } from 'lit';
import client from "../client";

import { NetworkIcon } from "../icons/gnome-icons.js";
import { new_page, new_card, PAGE_CATEGORY_NETWORK, StorageDescription, ChildrenTable, StorageCard } from "../pages.js";
import { make_drive_page } from "../drive/drive.js";

const _ = cockpit.gettext;

async function disconnect(session: any, goto_page: any) {
    const loc = cockpit.location;
    await session.Logout({ 'node.startup': { t: 's', v: "manual" } });
    loc.go(goto_page.location);
}

export function make_iscsi_session_page(parent: any, session: any) {
    const session_card = new_card({
        title: _("iSCSI portal"),
        next: null,
        page_location: ["iscsi", session.data.target_name],
        page_name: session.data.target_name,
        page_icon: NetworkIcon,
        page_category: PAGE_CATEGORY_NETWORK,
        component: ISCSISessionCard,
        props: { session },
        actions: [
            { title: _("Disconnect"), action: () => disconnect(session, parent), danger: true },
        ]
    });

    const drives_card = new_card({
        title: _("iSCSI drives"),
        next: session_card,
        component: ISCSIDrivesCard,
        props: { session },
    });

    const p = new_page(parent, drives_card);

    if (client.iscsi_sessions_drives[session.path])
        client.iscsi_sessions_drives[session.path].forEach((d: any) => make_drive_page(p, d));
}

function ISCSIDrivesCard({ card }: any): TemplateResult {
    return StorageCard({ card, children: html`
        ${ChildrenTable({ emptyCaption: _("No drives found"), aria_label: _("iSCSI drives"), page: card.page })}
    ` });
}

function ISCSISessionCard({ card, session }: any): TemplateResult {
    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                ${StorageDescription({ title: _("Address"), value: session.data.address })}
                ${StorageDescription({ title: _("Target"), value: session.data.target_name })}
            </dl>
        </div>
    ` });
}
