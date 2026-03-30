/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { superuser } from "superuser";

import { admins } from './users.ts';
import { PageLocationController } from "hooks.ts";

import "cockpit-components-empty-state.ts";
import "cockpit-components-table.ts";
import "cockpit-components-dropdown.ts";
import "./group-actions.ts";

import { account_create_dialog } from "./account-create-dialog.ts";
import { delete_account_dialog } from "./delete-account-dialog.ts";
import { group_create_dialog } from "./group-create-dialog.ts";
import { lockAccountDialog } from "./lock-account-dialog.ts";
import { logoutAccountDialog } from "./logout-account-dialog.ts";

import * as timeformat from "timeformat";

const _ = cockpit.gettext;

interface AccountInfo {
    name: string;
    uid: number;
    gid: number;
    gecos: string;
    home: string;
    shell: string;
    loggedIn?: boolean;
    lastLogin?: number;
    isLocked?: boolean;
    groups?: string[];
}

interface GroupInfo {
    name: string;
    gid: number;
    userlist: string[];
    userlistPrimary: string[];
    members: number;
    isAdmin: boolean;
    isUserCreatedGroup: boolean;
}

function userActionsTemplate(account: AccountInfo, current: boolean): TemplateResult {
    return html`
        <cockpit-kebab-dropdown toggleButtonId="accounts-actions">
            <pf-v6-menu-item @click=${(ev: Event) => { ev.preventDefault(); cockpit.location.go(account.name) }}>
                ${_("Edit user")}
            </pf-v6-menu-item>
            ${superuser.allowed ? html`
                <hr />
                <pf-v6-menu-item
                    ?disabled=${account.uid === 0 || !account.loggedIn || current}
                    @click=${() => logoutAccountDialog(account)}>
                    ${_("Log user out")}
                </pf-v6-menu-item>
                <hr />
                <pf-v6-menu-item
                    ?disabled=${account.isLocked}
                    @click=${() => lockAccountDialog(account)}>
                    ${_("Lock account")}
                </pf-v6-menu-item>
                <pf-v6-menu-item
                    ?disabled=${account.uid === 0 || current}
                    class=${account.uid === 0 || current ? "" : "delete-resource-red"}
                    @click=${() => delete_account_dialog(account)}>
                    ${_("Delete account")}
                </pf-v6-menu-item>
            ` : nothing}
        </cockpit-kebab-dropdown>`;
}

function getGroupRow(group: GroupInfo, accounts: AccountInfo[]) {
    let groupColorClass;
    if (group.isAdmin)
        groupColorClass = "group-yellow";
    else if (group.members > 0)
        groupColorClass = "group-blue";
    else
        groupColorClass = "group-grey";

    const accountNames = accounts.map(a => a.name);
    const memberLinks = (group.userlistPrimary.concat(group.userlist))
        .map(account => {
            if (accountNames.includes(account))
                return html`<a href=${"#" + account}>${account}</a>`;
            else
                return account;
        })
        .reduce<(TemplateResult | string)[]>((acc, curr) => [...acc, ", ", curr], [])
        .slice(1);

    const columns: Array<{ title: TemplateResult | string | number; sortKey?: string | number; props?: Record<string, unknown> }> = [
        {
            sortKey: group.name,
            title: html`
                <span class="pf-v6-l-flex pf-m-align-items-center">
                    <span class=${"dot " + groupColorClass}></span>
                    <span>${group.name}</span>
                </span>`,
            props: { width: 20 },
        },
        {
            title: group.gid,
            props: { width: 10 },
        },
        {
            title: group.members,
            props: { width: 20 },
        },
        {
            title: html`<p>${memberLinks}</p>`,
            props: { width: 50 },
        },
    ];

    if (superuser.allowed) {
        columns.push({
            title: html`<cockpit-group-actions .group=${group}></cockpit-group-actions>`,
            props: { className: "pf-v6-c-table__action" }
        });
    }

    return { columns, props: { "data-row-id": group.name, key: group.name } };
}

function getAccountRow(account: AccountInfo, current: boolean, groups: GroupInfo[]) {
    const userGroups = groups.filter(group => group.gid === account.gid || group.userlist.find(accountName => accountName === account.name));
    const userGroupLabels = userGroups.map(group => {
        const color = group.isAdmin ? "yellow" : "blue";
        return html`<pf-v6-label variant="filled" color=${color}>
            ${!group.isAdmin ? group.name : ("admin" + " (" + group.name + ")")}
        </pf-v6-label>`;
    });

    let loginText = "";
    let loginSortKey: string | Date | null = null;
    if (account.loggedIn) {
        loginText = _("Logged in");
        loginSortKey = "logged in";
    } else if (!account.lastLogin) {
        loginText = _("Never logged in");
        loginSortKey = "never";
    } else {
        loginSortKey = new Date(account.lastLogin);
        loginText = timeformat.dateTime(loginSortKey);
    }

    const columns = [
        {
            title: html`
                <span>
                    <a href=${"#/" + account.name}>${account.name}</a>
                    ${current ? html`<pf-v6-badge id="current-account-badge">${_("Your account")}</pf-v6-badge>` : nothing}
                </span>`,
            sortKey: account.name,
            props: { width: 25 },
        },
        {
            title: account.gecos.split(',')[0],
            props: { width: 20 },
        },
        {
            title: account.uid,
            props: { width: 10 },
        },
        {
            title: loginText,
            sortKey: loginSortKey,
            props: { width: 25 },
        },
        {
            title: html`<span class="pf-v6-l-flex pf-m-space-items-sm">${userGroupLabels}</span>`,
            props: { width: 20 },
        },
        {
            title: userActionsTemplate(account, current),
            props: { className: "pf-v6-c-table__action" }
        },
    ];

    return { columns, props: { "data-row-id": account.name, key: account.name } };
}

function mapGroupsToAccount(accounts: AccountInfo[], groups: GroupInfo[]) {
    return accounts.map(account => {
        const accountGroups: string[] = [];
        groups.forEach(group => {
            if (group.userlist.find(accountName => accountName === account.name))
                accountGroups.push(group.name);
        });
        account.groups = accountGroups;
        return account;
    });
}

@customElement('cockpit-groups-list')
export class GroupsList extends LitElement {
    @property({ attribute: false }) accessor groups: GroupInfo[] = [];
    @property({ attribute: false }) accessor accounts: AccountInfo[] = [];
    @property({ type: Boolean }) accessor isExpanded = false;
    @property({ attribute: false }) accessor setIsExpanded!: (expanded: boolean) => void;
    @property({ type: Number }) accessor min_gid = 500;
    @property({ type: Number }) accessor max_gid = 60000;

    #location = new PageLocationController(this);

    override createRenderRoot() {
        return this;
    }

    get #currentTextFilter(): string {
        const options = this.#location.value.options;
        return typeof options.group == "string" ? options.group : '';
    }

    #setCurrentTextFilter(val: string) {
        const newOptions = { ...cockpit.location.options };
        if (val)
            newOptions.group = val;
        else
            delete newOptions.group;
        cockpit.location.replace(cockpit.location.path, newOptions);
    }

    override render() {
        const currentTextFilter = this.#currentTextFilter;
        const filtered_groups = this.groups.filter(group => {
            if (currentTextFilter !== "" &&
                (group.name.toLowerCase().indexOf(currentTextFilter.toLowerCase()) === -1) &&
                (group.gid.toString().indexOf(currentTextFilter.toLowerCase()) === -1))
                return false;
            return true;
        });

        const columns = [
            { title: _("Group name"), sortable: true },
            { title: _("ID"), sortable: true },
            { title: _("# of users"), sortable: true },
            { title: _("Accounts") },
        ];

        const sortRows = (rows: any[], direction: 'asc' | 'desc', idx: number) => {
            const isNumeric = idx == 1 || idx == 2;
            const sortedRows = rows.sort((a: any, b: any) => {
                const aitem = a.columns[idx].sortKey || a.columns[idx].title;
                const bitem = b.columns[idx].sortKey || b.columns[idx].title;
                const aname = a.columns[0].sortKey;
                const bname = b.columns[0].sortKey;

                if (admins.includes(aname))
                    return direction === 'asc' ? -1 : 1;
                if (admins.includes(bname))
                    return direction === 'asc' ? 1 : -1;

                if (isNumeric)
                    return bitem - aitem;
                else
                    return String(aitem).localeCompare(String(bitem));
            });
            return direction === 'asc' ? sortedRows : sortedRows.reverse();
        };

        const groupLabels = !this.isExpanded && filtered_groups.length > 0
            ? filtered_groups.slice(0, 3).map(group => {
                const color = group.isAdmin ? "yellow" : "blue";
                return html`<pf-v6-label variant="filled" color=${color}>
                    ${group.name + ": " + (group.userlistPrimary.length + group.userlist.length)}
                </pf-v6-label>`;
            })
            : nothing;

        const moreBtn = !this.isExpanded && filtered_groups.length > 3
            ? html`<pf-v6-button class="group-more-btn" variant="link" plain
                @click=${() => this.setIsExpanded(!this.isExpanded)}>
                ${cockpit.format(_("$0 more..."), filtered_groups.length - 3)}
            </pf-v6-button>`
            : nothing;

        const loadingText = !this.isExpanded && !this.groups.length
            ? html`<span class="pf-v6-c-helper-text__item pf-m-indeterminate">
                <span class="pf-v6-c-helper-text__item-text">${_("Loading...")}</span>
            </span>`
            : nothing;

        return html`
            <div class="pf-v6-c-card ct-card card-groups ${this.isExpanded ? 'pf-m-expanded' : ''}">
                <div class="pf-v6-c-card__header ct-card-expandable-header">
                    <div class="pf-v6-c-card__header-main">
                        <button class="pf-v6-c-card__header-toggle"
                            id="groups-view-toggle"
                            aria-label=${_("Groups")}
                            aria-expanded=${this.isExpanded}
                            @click=${() => this.setIsExpanded(!this.isExpanded)}>
                            <span class="pf-v6-c-card__header-toggle-icon">
                                <pf-v6-icon icon="angle-right" set="fas"></pf-v6-icon>
                            </span>
                        </button>
                        <div class="pf-v6-c-card__title pf-v6-l-flex pf-m-align-items-center pf-m-space-items-md">
                            <h2>${_("Groups")}</h2>
                            ${loadingText}
                            ${groupLabels}
                            ${moreBtn}
                        </div>
                    </div>
                    <div class="pf-v6-c-card__actions">
                        <div class="pf-v6-c-toolbar">
                            <div class="pf-v6-c-toolbar__content groups-toolbar-header">
                                ${this.isExpanded ? html`
                                    <div class="pf-v6-c-toolbar__item">
                                        <div class="pf-v6-c-search-input">
                                            <div class="pf-v6-c-search-input__bar">
                                                <span class="pf-v6-c-search-input__icon">
                                                    <pf-v6-icon icon="search" set="fas"></pf-v6-icon>
                                                </span>
                                                <input class="pf-v6-c-search-input__text-input"
                                                    id="groups-filter"
                                                    type="search"
                                                    placeholder=${_("Search for name or ID")}
                                                    .value=${currentTextFilter}
                                                    @input=${(e: Event) => this.#setCurrentTextFilter((e.target as HTMLInputElement).value)} />
                                                ${currentTextFilter ? html`
                                                    <span class="pf-v6-c-search-input__utilities">
                                                        <button class="pf-v6-c-button pf-m-plain"
                                                            aria-label=${_("Clear")}
                                                            @click=${() => this.#setCurrentTextFilter('')}>
                                                            <pf-v6-icon icon="times" set="fas"></pf-v6-icon>
                                                        </button>
                                                    </span>
                                                ` : nothing}
                                            </div>
                                        </div>
                                    </div>
                                ` : nothing}
                                ${superuser.allowed ? html`
                                    ${this.isExpanded ? html`<div class="pf-v6-c-toolbar__item pf-m-separator"></div>` : nothing}
                                    <div class="pf-v6-c-toolbar__item pf-m-align-end">
                                        <pf-v6-button variant="secondary" id="groups-create"
                                            @click=${() => group_create_dialog(this.groups, this.setIsExpanded, this.min_gid, this.max_gid)}>
                                            ${_("Create new group")}
                                        </pf-v6-button>
                                    </div>
                                ` : nothing}
                            </div>
                        </div>
                    </div>
                </div>
                ${this.isExpanded ? html`
                    <div class="pf-v6-c-card__expandable-content">
                        <cockpit-listing-table
                            .columns=${columns}
                            id="groups-list"
                            .rows=${filtered_groups.map(a => getGroupRow(a, this.accounts))}
                            .loading=${this.groups.length && this.accounts.length ? '' : _("Loading...")}
                            .sortMethod=${sortRows}
                            .variant=${"compact"}
                            .sortIndex=${2}
                            .sortDirection=${"asc"}>
                        </cockpit-listing-table>
                    </div>
                ` : nothing}
            </div>`;
    }
}

@customElement('cockpit-accounts-list')
export class AccountsList extends LitElement {
    @property({ attribute: false }) accessor accounts: AccountInfo[] = [];
    @property() accessor current_user = '';
    @property({ attribute: false }) accessor groups: GroupInfo[] = [];
    @property({ type: Number }) accessor min_uid = 500;
    @property({ type: Number }) accessor max_uid = 60000;
    @property({ attribute: false }) accessor shells: string[] = [];

    #location = new PageLocationController(this);

    override createRenderRoot() {
        return this;
    }

    get #currentTextFilter(): string {
        const options = this.#location.value.options;
        return typeof options.user == "string" ? options.user : '';
    }

    #setCurrentTextFilter(val: string) {
        const newOptions = { ...cockpit.location.options };
        if (val)
            newOptions.user = val;
        else
            delete newOptions.user;
        cockpit.location.replace(cockpit.location.path, newOptions);
    }

    override render() {
        const currentTextFilter = this.#currentTextFilter;
        const filtered_accounts = this.accounts.filter(account => {
            if (currentTextFilter !== "" &&
                (account.name.toLowerCase().indexOf(currentTextFilter.toLowerCase()) === -1) &&
                (account.gecos.toLowerCase().indexOf(currentTextFilter.toLowerCase()) === -1) &&
                (account.uid.toString().indexOf(currentTextFilter.toLowerCase()) === -1) &&
                (!account.groups?.find(group => group.toLowerCase().indexOf(currentTextFilter.toLowerCase()) !== -1)))
                return false;
            return true;
        });

        const columns = [
            { title: _("Username"), sortable: true },
            { title: _("Full name"), sortable: true },
            { title: _("ID"), sortable: true },
            { title: _("Last active"), sortable: true },
            { title: _("Group") },
            { title: "", sortable: false, props: { screenReaderText: _("Actions") } },
        ];

        const sortRows = (rows: any[], direction: 'asc' | 'desc', idx: number) => {
            const sortedRows = rows.sort((a: any, b: any) => {
                const aitem = a.columns[idx];
                const bitem = b.columns[idx];
                const aname = a.columns[0];
                const bname = b.columns[0];

                if (aname.sortKey === this.current_user)
                    return direction === 'asc' ? -1 : 1;
                if (bname.sortKey === this.current_user)
                    return direction === 'asc' ? 1 : -1;
                if (idx === 3) {
                    if (aitem.sortKey === "logged in")
                        return -1;
                    if (bitem.sortKey === "logged in")
                        return 1;
                    if (aitem.sortKey === "never")
                        return 1;
                    if (bitem.sortKey === "never")
                        return -1;
                    return bitem.sortKey - aitem.sortKey;
                }

                if (idx == 2)
                    return bitem.title - aitem.title;
                return ((typeof aitem == 'string' ? aitem : (aitem.sortKey || aitem.title)).localeCompare(typeof bitem == 'string' ? bitem : (bitem.sortKey || bitem.title)));
            });
            return direction === 'asc' ? sortedRows : sortedRows.reverse();
        };

        return html`
            <div class="pf-v6-c-card pf-m-plain ct-card">
                <div class="pf-v6-c-card__header">
                    <div class="pf-v6-c-card__header-main">
                        <div class="pf-v6-c-card__title">
                            <h2 class="pf-v6-c-card__title-text">${_("Accounts")}</h2>
                        </div>
                    </div>
                    <div class="pf-v6-c-card__actions">
                        <div class="pf-v6-c-toolbar">
                            <div class="pf-v6-c-toolbar__content accounts-toolbar-header">
                                <div class="pf-v6-c-toolbar__item">
                                    <div class="pf-v6-c-search-input">
                                        <div class="pf-v6-c-search-input__bar">
                                            <span class="pf-v6-c-search-input__icon">
                                                <pf-v6-icon icon="search" set="fas"></pf-v6-icon>
                                            </span>
                                            <input class="pf-v6-c-search-input__text-input"
                                                id="accounts-filter"
                                                type="search"
                                                placeholder=${_("Search for name, group or ID")}
                                                .value=${currentTextFilter}
                                                @input=${(e: Event) => this.#setCurrentTextFilter((e.target as HTMLInputElement).value)} />
                                            ${currentTextFilter ? html`
                                                <span class="pf-v6-c-search-input__utilities">
                                                    <button class="pf-v6-c-button pf-m-plain"
                                                        aria-label=${_("Clear")}
                                                        @click=${() => this.#setCurrentTextFilter('')}>
                                                        <pf-v6-icon icon="times" set="fas"></pf-v6-icon>
                                                    </button>
                                                </span>
                                            ` : nothing}
                                        </div>
                                    </div>
                                </div>
                                ${superuser.allowed ? html`
                                    <div class="pf-v6-c-toolbar__item pf-m-separator"></div>
                                    <div class="pf-v6-c-toolbar__item pf-m-align-end">
                                        <pf-v6-button id="accounts-create"
                                            @click=${() => account_create_dialog(this.accounts, this.min_uid, this.max_uid, this.shells)}>
                                            ${_("Create new account")}
                                        </pf-v6-button>
                                    </div>
                                ` : nothing}
                            </div>
                        </div>
                    </div>
                </div>
                <cockpit-listing-table
                    .columns=${columns}
                    id="accounts-list"
                    .rows=${filtered_accounts.map(a => getAccountRow(a, this.current_user === a.name, this.groups))}
                    .loading=${this.accounts.length ? '' : _("Loading...")}
                    .sortMethod=${sortRows}
                    .variant=${"compact"}
                    .sortIndex=${0}
                    .sortDirection=${"asc"}>
                </cockpit-listing-table>
            </div>`;
    }
}

@customElement('cockpit-accounts-main')
export class AccountsMain extends LitElement {
    @property({ attribute: false }) accessor accountsInfo: AccountInfo[] = [];
    @property() accessor current_user = '';
    @property({ attribute: false }) accessor groups: GroupInfo[] = [];
    @property({ type: Boolean }) accessor isGroupsExpanded = false;
    @property({ attribute: false }) accessor setIsGroupsExpanded!: (expanded: boolean) => void;
    @property({ type: Number }) accessor min_gid = 500;
    @property({ type: Number }) accessor max_gid = 60000;
    @property({ type: Number }) accessor min_uid = 500;
    @property({ type: Number }) accessor max_uid = 60000;
    @property({ attribute: false }) accessor shells: string[] = [];

    override createRenderRoot() {
        return this;
    }

    override render() {
        const accounts = mapGroupsToAccount(this.accountsInfo, this.groups).filter(account => {
            if ((account.uid < 1000 && account.uid !== 0) ||
                account.shell.match(/^(\/usr)?\/sbin\/nologin/) ||
                account.shell === '/bin/false')
                return false;
            return true;
        });

        return html`
            <section class="pf-v6-c-page__main-section" id="accounts">
                <div class="pf-v6-l-stack pf-m-gutter">
                    <cockpit-groups-list
                        .accounts=${accounts}
                        .groups=${this.groups}
                        .isExpanded=${this.isGroupsExpanded}
                        .setIsExpanded=${this.setIsGroupsExpanded}
                        .min_gid=${this.min_gid}
                        .max_gid=${this.max_gid}>
                    </cockpit-groups-list>
                    <cockpit-accounts-list
                        .accounts=${accounts}
                        .current_user=${this.current_user}
                        .groups=${this.groups}
                        .shells=${this.shells}
                        .min_uid=${this.min_uid}
                        .max_uid=${this.max_uid}>
                    </cockpit-accounts-list>
                </div>
            </section>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-groups-list': GroupsList;
        'cockpit-accounts-list': AccountsList;
        'cockpit-accounts-main': AccountsMain;
    }
}
