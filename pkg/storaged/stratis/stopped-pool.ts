/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, type TemplateResult } from 'lit';
import client from "../client";

import { VolumeIcon } from "../icons/gnome-icons.js";
import {
    StorageCard, StorageDescription, PageTable,
    new_page, new_card, PAGE_CATEGORY_VIRTUAL,
    get_crossrefs
} from "../pages.js";
import { dialog_open, PassInput } from "../dialog.js";
import { std_reply, with_stored_passphrase } from "./utils.js";
import { get_stored_keydescs } from "./pool.js";

import * as python from "python.js";
import stratis3_start_pool_py from "./stratis3-start-pool.py";

const _ = cockpit.gettext;

function is_v1_pool(uuid: string) {
    if (client.stratis_interface_revision < 8)
        return true;

    const stopped_info = client.stratis_manager.StoppedPools[uuid];
    return !stopped_info.metadata_version.v[0] || stopped_info.metadata_version.v[1] == 1;
}

function stratis_r8_manager_start_pool(uuid: string, slot: string, passphrase: string | null) {
    const p = python.spawn(
        stratis3_start_pool_py,
        [uuid, slot, passphrase ? "0" : "-"],
        { superuser: "require" });
    if (passphrase)
        p.input(passphrase);
    return p;
}

function get_v1_keydesc(uuid: string) {
    const stopped_info = client.stratis_manager.StoppedPools[uuid];
    const kd = stopped_info.key_description;
    return kd.v[1].v[1];
}

async function manager_start_pool(uuid: string, unlock_method: string | null, passphrase: string | null) {
    if (client.stratis_interface_revision < 8) {
        const start = () => {
            return client.stratis_manager.StartPool(
                uuid, "uuid",
                unlock_method ? [true, unlock_method] : [false, ""])
                    .then(std_reply);
        };
        if (passphrase) {
            const keydesc = get_v1_keydesc(uuid);
            return with_stored_passphrase(client, keydesc, passphrase, start);
        } else {
            return start();
        }
    } else {
        return await stratis_r8_manager_start_pool(uuid, unlock_method ? "any" : "-", passphrase);
    }
}

function start_pool(uuid: string, show_devs: boolean) {
    const stopped_info = client.stratis_manager.StoppedPools[uuid];
    const devs = stopped_info.devs.v.map((d: any) => d.devnode).sort();

    async function prompt_for_passphrase() {
        if (client.stratis_interface_revision < 8) {
            const key_desc = get_v1_keydesc(uuid);
            const stored_keydescs = await get_stored_keydescs();
            if (stored_keydescs.includes(key_desc))
                return await client.stratis_manager.StartPool(uuid, "uuid", [true, "keyring"]).then(std_reply);
        }

        dialog_open({
            Title: _("Unlock encrypted Stratis pool"),
            Body: (show_devs &&
                html`
                    <p>${_("Provide the passphrase for the pool on these block devices:")}</p>
                    <ul class="pf-v6-c-list">${devs.map((d: string) => html`<li>${d}</li>`)}</ul>
                    <br />
                `),
            Fields: [
                PassInput("passphrase", _("Passphrase"), { })
            ],
            Action: {
                Title: _("Unlock"),
                action: function(vals: any) {
                    return manager_start_pool(uuid, "keyring", vals.passphrase);
                }
            }
        });
    }

    let have_passphrase;
    let have_clevis;

    if (is_v1_pool(uuid)) {
        const kd = stopped_info.key_description;
        have_passphrase = kd && kd.v[0] && kd.v[1].v[0];
        const ci = stopped_info.clevis_info;
        have_clevis = ci && ci.v[0] && ci.v[1].v[0];
    } else {
        const features = stopped_info.features.v[0] ? stopped_info.features.v[1] : { };
        const encrypted = features.encryption;
        have_passphrase = features.key_description_present;
        have_clevis = features.clevis_present;

        // stratisd 3.8.0 never sets the "key_description_present"
        // or "clevis_present" flags, so we have to try everything
        // when the pool is encrypted. (stratisd 3.8.1 and younger
        // will set at least one of them for encrypted pools.)
        //
        if (encrypted && !have_passphrase && !have_clevis)
            have_passphrase = have_clevis = true;
    }

    if (!have_passphrase && !have_clevis) {
        // Not an encrypted pool, just start it
        return manager_start_pool(uuid, null, null);
    } else if (have_passphrase && have_clevis) {
        return manager_start_pool(uuid, "clevis", null).catch(prompt_for_passphrase);
    } else if (!have_passphrase && have_clevis) {
        return manager_start_pool(uuid, "clevis", null);
    } else if (have_passphrase && !have_clevis) {
        return prompt_for_passphrase();
    }
}

export function make_stratis_stopped_pool_page(parent: any, uuid: string) {
    if (client.in_anaconda_mode())
        return;

    const pool_card = new_card({
        title: _("Stratis pool"),
        type_extra: _("stopped"),
        next: null,
        page_location: ["pool", uuid],
        page_name: client.stratis_manager.StoppedPools[uuid]?.name?.v || uuid,
        page_icon: VolumeIcon,
        page_category: PAGE_CATEGORY_VIRTUAL,
        component: StoppedStratisPoolCard,
        props: { uuid },
        actions: [
            { title: _("Start"), action: (from_menu: boolean) => start_pool(uuid, from_menu), spinner: true },
        ],
    });

    new_page(parent, pool_card);
}

function StoppedStratisPoolCard({ card, uuid }: { card: any, uuid: string }): TemplateResult {
    return StorageCard({ card, children: html`
        <div class="pf-v6-c-card__body">
            <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                ${StorageDescription({ title: _("UUID"), value: uuid })}
            </dl>
        </div>
        <div class="pf-v6-c-card__header"><strong>${_("Block devices")}</strong></div>
        ${PageTable({
            emptyCaption: _("No block devices found"),
            aria_label: _("Stratis block devices"),
            crossrefs: get_crossrefs(uuid),
        })}
    ` });
}
