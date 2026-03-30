/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, nothing, type TemplateResult } from 'lit';
import client from "../client";

import "cockpit-components-install-dialog.ts";
import { install_dialog } from "cockpit-components-install-dialog.ts";

import { StoragePlots } from "../plot.js";
import { StorageMenuItem, StorageBarMenu } from "../storage-controls.js";
import { dialog_open } from "../dialog.js";
import { StorageLogsPanel } from "../logs-panel.js";

import { create_mdraid } from "../mdraid/create-dialog.js";
import { create_vgroup } from "../lvm2/create-dialog.js";
import { create_stratis_pool } from "../stratis/create-dialog.js";
import { iscsi_change_name, iscsi_discover } from "../iscsi/create-dialog.js";
import { get_other_devices } from "../utils.js";

import { new_page, new_card, StorageCard, ChildrenTable } from "../pages.js";
import { make_drive_page } from "../drive/drive.js";
import { make_lvm2_volume_group_page } from "../lvm2/volume-group.js";
import { make_mdraid_page } from "../mdraid/mdraid.js";
import { make_stratis_pool_page } from "../stratis/pool.js";
import { make_stratis_stopped_pool_page } from "../stratis/stopped-pool.js";
import { make_nfs_page, nfs_fstab_dialog } from "../nfs/nfs.js";
import { make_iscsi_session_page } from "../iscsi/session.js";
import { make_other_page } from "../block/other.js";
import { make_btrfs_volume_page } from "../btrfs/volume.js";

const _ = cockpit.gettext;

export function make_overview_page() {
    const overview_card = new_card({
        title: _("Storage"),
        page_location: [],
        page_name: _("Storage"),
        component: OverviewCard
    });

    const overview_page = new_page(null, overview_card);

    Object.keys(client.iscsi_sessions).forEach((p: string) => make_iscsi_session_page(overview_page, client.iscsi_sessions[p]));
    Object.keys(client.drives).forEach((p: string) => {
        if (!client.drives_iscsi_session[p])
            make_drive_page(overview_page, client.drives[p]);
    });
    Object.keys(client.vgroups).forEach((p: string) => make_lvm2_volume_group_page(overview_page, client.vgroups[p]));
    Object.keys(client.mdraids).forEach((p: string) => make_mdraid_page(overview_page, client.mdraids[p]));
    Object.keys(client.stratis_pools).map((p: string) => make_stratis_pool_page(overview_page, client.stratis_pools[p]));
    Object.keys(client.stratis_manager.StoppedPools).map((uuid: string) => make_stratis_stopped_pool_page(overview_page, uuid));
    client.nfs.entries.forEach((e: any) => make_nfs_page(overview_page, e));
    get_other_devices(client).map((p: string) => make_other_page(overview_page, client.blocks[p]));
    Object.keys(client.uuids_btrfs_volume).forEach((uuid: string) => make_btrfs_volume_page(overview_page, uuid));
}

function OverviewCard({ card, plot_state }: any): TemplateResult {
    function menu_item(feature: any, title: string, action: () => void) {
        const feature_enabled = !feature || feature.is_enabled();
        const required_package = feature && feature.package;

        if (!feature_enabled && !(required_package && client.features.packagekit))
            return null;

        function install_then_action() {
            if (!feature_enabled) {
                install_dialog(required_package, feature.dialog_options).then(
                    () => {
                        feature.enable()
                                .then(action)
                                .catch((error: any) => {
                                    dialog_open({
                                        Title: _("Error"),
                                        Body: error.toString()
                                    });
                                });
                    },
                    () => null /* ignore cancel */);
            } else {
                action();
            }
        }

        return StorageMenuItem({ onClick: install_then_action, children: title });
    }

    const lvm2_feature = {
        is_enabled: () => client.features.lvm2
    };

    const stratis_feature = {
        is_enabled: () => client.features.stratis,
        package: client.get_config("stratis_package", false),
        enable: () => {
            return cockpit.spawn(["systemctl", "start", "stratisd"], { superuser: "require" })
                    .then(() => client.stratis_start());
        },

        dialog_options: {
            title: _("Install Stratis support"),
            text: _("The $0 package must be installed to create Stratis pools.")
        }
    };

    const nfs_feature = {
        is_enabled: () => client.features.nfs,
        package: client.get_config("nfs_client_package", false),
        enable: () => {
            client.features.nfs = true;
            client.nfs.start();
            return Promise.resolve();
        },

        dialog_options: {
            title: _("Install NFS support")
        }
    };

    const iscsi_feature = {
        is_enabled: () => client.features.iscsi,
    };

    const local_menu_items = [
        menu_item(null, _("Create MDRAID device"), () => create_mdraid()),
        menu_item(lvm2_feature, _("Create LVM2 volume group"), () => create_vgroup()),
        menu_item(stratis_feature, _("Create Stratis pool"), () => create_stratis_pool()),
    ].filter(item => !!item);

    const net_menu_items = [
        !client.in_anaconda_mode() && menu_item(nfs_feature, _("New NFS mount"), () => nfs_fstab_dialog(null, null)),
        menu_item(iscsi_feature, _("Change iSCSI initiator name"), () => iscsi_change_name()),
        menu_item(iscsi_feature, _("Add iSCSI portal"), () => iscsi_discover()),
    ].filter(item => !!item);

    const local_group = local_menu_items.length > 0
        ? html`<div class="pf-v6-c-dropdown__group">
            <div class="pf-v6-c-dropdown__group-title">${_("Local storage")}</div>
            <ul class="pf-v6-c-dropdown__list">${local_menu_items}</ul>
        </div>`
        : nothing;

    const net_group = net_menu_items.length > 0
        ? html`<div class="pf-v6-c-dropdown__group">
            <div class="pf-v6-c-dropdown__group-title">${_("Networked storage")}</div>
            <ul class="pf-v6-c-dropdown__list">${net_menu_items}</ul>
        </div>`
        : nothing;

    const groups = [local_group, net_group].filter(g => g !== nothing);

    const actions = StorageBarMenu({ label: _("Create storage device"), menuItems: groups });

    return html`
        <div class="pf-v6-l-stack pf-m-gutter">
            ${!client.in_anaconda_mode()
                ? html`<div class="pf-v6-l-stack__item">
                    <div class="pf-v6-c-card pf-m-plain">
                        <div class="pf-v6-c-card__body">
                            ${StoragePlots({ plot_state })}
                        </div>
                    </div>
                </div>`
                : nothing}
            <div class="pf-v6-l-stack__item">
                ${StorageCard({ card, actions, children: html`
                    ${ChildrenTable({
                        emptyCaption: _("No storage found"),
                        aria_label: _("Storage"),
                        show_icons: true,
                        page: card.page,
                    })}
                ` })}
            </div>
            ${!client.in_anaconda_mode()
                ? html`<div class="pf-v6-l-stack__item">
                    ${StorageLogsPanel()}
                </div>`
                : nothing}
        </div>
    `;
}
