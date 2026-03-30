/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { superuser } from "superuser";
import * as timeformat from "timeformat";

import { apply_modal_dialog } from "cockpit-components-dialog.ts";
import { type MultiTypeaheadAddEvent, type MultiTypeaheadRemoveEvent } from "cockpit-components-multi-typeahead-select.ts";

import { show_unexpected_error } from "./dialog-utils.ts";
import { delete_account_dialog } from "./delete-account-dialog.ts";
import { account_expiration_dialog, password_expiration_dialog } from "./expiration-dialogs.ts";
import { account_shell_dialog } from "./shell-dialog.ts";
import { set_password_dialog, reset_password_dialog } from "./password-dialogs.ts";
import "./account-logs-panel.ts";
import "./authorized-keys-panel.ts";
import { get_locked } from "./utils.ts";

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
}

interface GroupInfo {
    name: string;
    gid: number;
    userlist: string[];
    userlistPrimary: string[];
    isAdmin: boolean;
}

interface ExpirationInfo {
    account_text: string;
    account_date: Date | null;
    password_text: string;
    password_days: string | null;
}

function get_expire(name: string): Promise<ExpirationInfo> {
    function parse_expire(data: string): ExpirationInfo {
        let account_expiration = '';
        let account_date: Date | null = null;
        let password_expiration = '';
        let password_days: string | null = null;

        data.split('\n').forEach(line => {
            const fields = line.split(': ');
            if (fields[0] && fields[0].indexOf("Password expires") === 0) {
                if (fields[1].indexOf("never") === 0) {
                    password_expiration = _("Never expire password");
                } else if (fields[1].indexOf("password must be changed") === 0) {
                    password_expiration = _("Password must be changed");
                } else {
                    password_expiration = cockpit.format(_("Require password change on $0"), timeformat.date(new Date(fields[1])));
                }
            } else if (fields[0] && fields[0].indexOf("Account expires") === 0) {
                if (fields[1].indexOf("never") === 0) {
                    account_expiration = _("Never expire account");
                } else {
                    account_date = new Date(fields[1] + " 12:00:00 UTC");
                    account_expiration = cockpit.format(_("Expire account on $0"), timeformat.date(new Date(fields[1])));
                }
            } else if (fields[0] && fields[0].indexOf("Maximum number of days between password change") === 0) {
                password_days = fields[1];
            }
        });

        return {
            account_text: account_expiration,
            account_date,
            password_text: password_expiration,
            password_days
        };
    }

    return cockpit.spawn(["chage", "-l", name],
        { environ: ["LC_ALL=C"], err: "message", superuser: "try" })
        .catch(() => "")
        .then(parse_expire);
}

@customElement('cockpit-account-not-found')
export class AccountNotFound extends LitElement {
    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <div class="pf-v6-c-empty-state pf-m-sm" id="account-failure">
                <div class="pf-v6-c-empty-state__content">
                    <div class="pf-v6-c-empty-state__icon">
                        <pf-v6-icon icon="exclamation-circle" set="fas" size="lg"></pf-v6-icon>
                    </div>
                    <div class="pf-v6-c-empty-state__title">
                        <h1 class="pf-v6-c-empty-state__title-text">${_("Account not available or cannot be edited.")}</h1>
                    </div>
                    <div class="pf-v6-c-empty-state__actions">
                        <nav class="pf-v6-c-breadcrumb">
                            <ol class="pf-v6-c-breadcrumb__list">
                                <li class="pf-v6-c-breadcrumb__item">
                                    <a class="pf-v6-c-breadcrumb__link" href="#/">${_("Back to accounts")}</a>
                                </li>
                            </ol>
                        </nav>
                    </div>
                </div>
            </div>`;
    }
}

@customElement('cockpit-account-groups-select')
export class AccountGroupsSelect extends LitElement {
    @property() accessor name = '';
    @property({ type: Boolean }) accessor loggedIn = false;
    @property({ attribute: false }) accessor groups: GroupInfo[] = [];

    @state() accessor #selected: string[] = [];
    @state() accessor #primaryGroupName = '';
    @state() accessor #loading = true;
    @state() accessor #modifyingGroup = false;
    @state() accessor #history: Array<{ type: string; name: string }> = [];

    override createRenderRoot() {
        return this;
    }

    override willUpdate(changedProperties: Map<string, unknown>) {
        if (changedProperties.has('groups') || changedProperties.has('name')) {
            const usedGroups = this.groups.filter(group => group.userlist.includes(this.name));
            const primaryGroup = this.groups.find(group => group.userlistPrimary.includes(this.name));
            const primaryGroupName = primaryGroup?.name || '';
            const selected = usedGroups.map(group => group.name);
            if (primaryGroup)
                selected.push(primaryGroupName);

            this.#selected = selected;
            this.#loading = false;
            this.#primaryGroupName = primaryGroupName;
        }
    }

    #undoGroupChanges() {
        const undoItem = this.#history[this.#history.length - 1];
        if (undoItem.type === 'added') {
            this.#removeGroup(undoItem.name, true).then(() => {
                this.#history = this.#history.slice(0, -1);
            });
        } else if (undoItem.type === 'removed') {
            this.#addGroup(undoItem.name, true).then(() => {
                this.#history = this.#history.slice(0, -1);
            });
        }
    }

    #removeGroup(group: string, isUndo?: boolean): Promise<void> {
        if (!isUndo)
            this.#history = [...this.#history, { type: 'removed', name: group }];

        this.#modifyingGroup = true;
        return cockpit.spawn(["gpasswd", "-d", this.name, group], { superuser: "require", err: "message" })
            .then(() => {
                this.#modifyingGroup = false;
            }, show_unexpected_error);
    }

    #addGroup(group: string, isUndo?: boolean): Promise<void> {
        if (!isUndo)
            this.#history = [...this.#history, { type: 'added', name: group }];

        this.#modifyingGroup = true;
        return cockpit.spawn(["gpasswd", "-a", this.name, group], { superuser: "require", err: "message" })
            .then(() => {
                this.#modifyingGroup = false;
            }, show_unexpected_error);
    }

    override render() {
        const chipGroup = html`
            <div class="pf-v6-c-label-group">
                ${(this.#selected || []).map(currentLabel => {
                    const group = this.groups.find(g => g.name === currentLabel);
                    const color = group?.isAdmin ? "yellow" : "blue";
                    return html`<pf-v6-label color=${color}>${currentLabel}</pf-v6-label>`;
                })}
            </div>`;

        const options = this.groups.map(option => ({
            value: option.name,
            content: option.name,
            color: option.isAdmin ? "yellow" : "blue",
            isDisabled: option.name == this.#primaryGroupName,
        }));

        return html`
            <div class="pf-v6-c-form__group" id="account-groups-form-group"
                data-validated=${this.#history.length > 0 ? "warning" : "default"}>
                <label class="pf-v6-c-form__label" for="account-groups">
                    <span class="pf-v6-c-form__label-text">${_("Groups")}</span>
                </label>
                <div class="pf-v6-c-form__group-control">
                    ${superuser.allowed
                        ? html`<cockpit-multi-typeahead-select
                            ?disabled=${this.#loading || this.#modifyingGroup}
                            .options=${options}
                            .selected=${this.#selected || []}
                            @add=${(e: MultiTypeaheadAddEvent) => this.#addGroup(String(e.value))}
                            @remove=${(e: MultiTypeaheadRemoveEvent) => this.#removeGroup(String(e.value))}
                            id="account-groups">
                        </cockpit-multi-typeahead-select>`
                        : chipGroup}
                    ${this.#history.length > 0
                        ? html`
                            <div class="pf-v6-c-form__helper-text">
                                <div class="pf-v6-l-flex">
                                    ${this.loggedIn ? html`
                                        <div class="pf-v6-c-helper-text__item pf-m-warning" id="account-groups-helper">
                                            <span class="pf-v6-c-helper-text__item-text">${_("The user must log out and log back in for the new configuration to take effect.")}</span>
                                        </div>
                                    ` : nothing}
                                    ${this.#history.length > 0 ? html`
                                        <pf-v6-button variant="link" id="group-undo-btn" plain
                                            @click=${() => this.#undoGroupChanges()}>
                                            <pf-v6-icon icon="undo" set="fas"></pf-v6-icon>
                                            ${_("Undo")}
                                        </pf-v6-button>
                                    ` : nothing}
                                </div>
                            </div>`
                        : nothing}
                </div>
            </div>`;
    }
}

@customElement('cockpit-account-details')
export class AccountDetails extends LitElement {
    @property({ attribute: false }) accessor account!: AccountInfo;
    @property({ type: Boolean }) accessor isLoading = false;
    @property({ attribute: false }) accessor groups: GroupInfo[] = [];
    @property() accessor current_user = '';
    @property({ attribute: false }) accessor shells: string[] = [];

    @state() accessor #expiration: ExpirationInfo | null = null;
    @state() accessor #isLocked: boolean | undefined;
    @state() accessor #editedRealName: string | null = null;
    @state() accessor #committingRealName = false;
    @state() accessor #disableLockedEdit = false;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#fetchExpiration();
    }

    override willUpdate(changedProperties: Map<string, unknown>) {
        if (changedProperties.has('account')) {
            this.#fetchExpiration();
        }
    }

    #fetchExpiration() {
        get_expire(this.account.name).then(exp => {
            this.#expiration = exp;
        });
        // Sync isLocked from account
        this.#isLocked = this.account.isLocked;
    }

    #changeRealName() {
        if (this.#editedRealName === null || this.#editedRealName === undefined)
            return;

        this.#committingRealName = true;

        cockpit.spawn(["/usr/sbin/usermod", this.account.name, "--comment", this.#editedRealName],
            { superuser: "try", err: "message" })
            .then(() => {
                this.#editedRealName = null;
                this.#committingRealName = false;
            })
            .catch(error => {
                this.#editedRealName = null;
                this.#committingRealName = false;
                show_unexpected_error(error);
            });
    }

    #changeLocked(value: boolean, dont_retry_if_stuck?: boolean) {
        this.#isLocked = value;
        this.#disableLockedEdit = true;

        cockpit.spawn(["/usr/sbin/usermod", this.account.name, value ? "--lock" : "--unlock"],
            { superuser: "require", err: "message" })
            .then(() => {
                get_locked(this.account.name)
                    .then(locked => {
                        if (locked != value && !dont_retry_if_stuck) {
                            console.log("Account locked state doesn't match desired value, trying again.");
                            this.#changeLocked(value, true);
                        }
                    });
            })
            .catch(error => {
                show_unexpected_error(error);
                this.#isLocked = !value;
            })
            .finally(() => {
                this.#disableLockedEdit = false;
            });
    }

    #logoutAccount() {
        cockpit.spawn(["loginctl", "terminate-user", this.account.name],
            { superuser: "try", err: "message" })
            .then(() => {
                get_expire(this.account.name).then(exp => { this.#expiration = exp });
            })
            .catch(show_unexpected_error);
    }

    override render() {
        if (this.isLoading) {
            return html`
                <div class="pf-v6-c-empty-state pf-m-sm">
                    <div class="pf-v6-c-empty-state__content">
                        <div class="pf-v6-c-empty-state__title">
                            <h1 class="pf-v6-c-empty-state__title-text">${_("Loading...")}</h1>
                        </div>
                        <div class="pf-v6-c-empty-state__body">
                            <span class="pf-v6-c-spinner pf-m-xl" role="progressbar">
                                <span class="pf-v6-c-spinner__clipper"></span>
                                <span class="pf-v6-c-spinner__lead-ball"></span>
                                <span class="pf-v6-c-spinner__tail-ball"></span>
                            </span>
                        </div>
                    </div>
                </div>`;
        }

        if (!this.#expiration)
            return nothing;

        const user = this.account.name;
        const self_mod_allowed = (user == this.current_user || !!superuser.allowed);

        let title_name = this.account.gecos;
        if (title_name)
            title_name = title_name.split(',')[0];
        else
            title_name = this.account.name;

        let last_login;
        if (this.account.loggedIn)
            last_login = _("Logged in");
        else if (!this.account.lastLogin)
            last_login = _("Never");
        else
            last_login = timeformat.dateTime(new Date(this.account.lastLogin));

        return html`
            <section class="pf-v6-c-page__main-section" id="account">
                <div class="pf-v6-c-page__main-breadcrumb" style="position: sticky; top: 0; z-index: 1;">
                    <nav class="pf-v6-c-breadcrumb">
                        <ol class="pf-v6-c-breadcrumb__list">
                            <li class="pf-v6-c-breadcrumb__item">
                                <a class="pf-v6-c-breadcrumb__link" href="#/">${_("Accounts")}</a>
                            </li>
                            <li class="pf-v6-c-breadcrumb__item">
                                <span class="pf-v6-c-breadcrumb__link pf-m-current">${title_name}</span>
                            </li>
                        </ol>
                    </nav>
                </div>
                <div class="pf-v6-l-gallery pf-m-gutter">
                    <div class="pf-v6-c-card pf-m-plain account-details" id="account-details">
                        <div class="pf-v6-c-card__header">
                            <div class="pf-v6-c-card__header-main">
                                <div class="pf-v6-c-card__title">
                                    <h2 class="pf-v6-c-card__title-text" id="account-title">${title_name}</h2>
                                </div>
                            </div>
                            ${superuser.allowed ? html`
                                <div class="pf-v6-c-card__actions">
                                    <pf-v6-button variant="secondary" id="account-logout"
                                        ?disabled=${!this.account.loggedIn || this.account.uid == 0 || user === this.current_user}
                                        @click=${() => this.#logoutAccount()}>
                                        ${_("Terminate session")}
                                    </pf-v6-button>
                                    ${" "}
                                    <pf-v6-button variant="danger" id="account-delete"
                                        ?disabled=${this.account.uid == 0 || user === this.current_user}
                                        @click=${() => delete_account_dialog(this.account)}>
                                        ${_("Delete")}
                                    </pf-v6-button>
                                </div>
                            ` : nothing}
                        </div>
                        <div class="pf-v6-c-card__body">
                            <form class="pf-v6-c-form pf-m-horizontal" @submit=${apply_modal_dialog}>
                                <div class="pf-v6-c-form__group">
                                    <label class="pf-v6-c-form__label" for="account-real-name">
                                        <span class="pf-v6-c-form__label-text">${_("Full name")}</span>
                                    </label>
                                    <div class="pf-v6-c-form__group-control">
                                        ${superuser.allowed
                                            ? html`<pf-v6-text-input id="account-real-name"
                                                ?disabled=${this.#committingRealName || this.account.uid == 0}
                                                .value=${this.#editedRealName !== null ? this.#editedRealName : this.account.gecos}
                                                @keydown=${(event: KeyboardEvent) => {
                                                    if (event.key == "Enter") {
                                                        (event.target as HTMLElement).blur();
                                                    }
                                                }}
                                                @input=${(e: Event) => { this.#editedRealName = (e.target as HTMLInputElement).value }}
                                                @blur=${() => this.#changeRealName()}>
                                            </pf-v6-text-input>`
                                            : html`<output id="account-real-name">${this.account.gecos}</output>`}
                                    </div>
                                </div>
                                <div class="pf-v6-c-form__group">
                                    <label class="pf-v6-c-form__label">
                                        <span class="pf-v6-c-form__label-text">${_("User name")}</span>
                                    </label>
                                    <div class="pf-v6-c-form__group-control">
                                        <output id="account-user-name">${this.account.name}</output>
                                    </div>
                                </div>
                                <cockpit-account-groups-select
                                    .name=${this.account.name}
                                    .loggedIn=${!!this.account.loggedIn}
                                    .groups=${this.groups}>
                                </cockpit-account-groups-select>
                                <div class="pf-v6-c-form__group">
                                    <label class="pf-v6-c-form__label">
                                        <span class="pf-v6-c-form__label-text">${_("Last login")}</span>
                                    </label>
                                    <div class="pf-v6-c-form__group-control">
                                        <output id="account-last-login">${last_login}</output>
                                    </div>
                                </div>
                                <div class="pf-v6-c-form__group">
                                    <label class="pf-v6-c-form__label">
                                        <span class="pf-v6-c-form__label-text">${_("Options")}</span>
                                    </label>
                                    <div class="pf-v6-c-form__group-control">
                                        <span class="pf-v6-l-flex pf-m-space-items-sm pf-m-align-items-center">
                                            <label>
                                                <input type="checkbox" id="account-locked"
                                                    ?disabled=${!superuser.allowed || this.#disableLockedEdit || user == this.current_user || this.#isLocked == null}
                                                    .checked=${!!this.#isLocked}
                                                    @change=${(e: Event) => this.#changeLocked((e.target as HTMLInputElement).checked)} />
                                                ${_("Disallow interactive password")}
                                            </label>
                                            <pf-v6-popover>
                                                <pf-v6-button slot="trigger" variant="plain">
                                                    <pf-v6-icon icon="question-circle" set="fas"></pf-v6-icon>
                                                </pf-v6-button>
                                                ${_("Other authentication methods are still available even when interactive password authentication is not allowed.")}
                                            </pf-v6-popover>
                                            <span id="account-expiration-text">
                                                ${this.#expiration.account_text}
                                            </span>
                                            <pf-v6-button variant="link" plain
                                                ?disabled=${!superuser.allowed}
                                                id="account-expiration-button"
                                                @click=${() => account_expiration_dialog(this.account, this.#expiration!.account_date)}>
                                                ${_("edit")}
                                            </pf-v6-button>
                                        </span>
                                    </div>
                                </div>
                                ${self_mod_allowed ? html`
                                    <div class="pf-v6-c-form__group">
                                        <label class="pf-v6-c-form__label">
                                            <span class="pf-v6-c-form__label-text">${_("Password")}</span>
                                        </label>
                                        <div class="pf-v6-c-form__group-control">
                                            <div class="account-column-one">
                                                ${self_mod_allowed ? html`
                                                    <pf-v6-button variant="secondary" id="account-set-password"
                                                        @click=${() => set_password_dialog(this.account, this.current_user)}>
                                                        ${_("Set password")}
                                                    </pf-v6-button>
                                                ` : nothing}
                                                ${" "}
                                                ${superuser.allowed ? html`
                                                    <pf-v6-button variant="secondary" id="password-reset-button"
                                                        @click=${() => reset_password_dialog(this.account)}>
                                                        ${_("Force change")}
                                                    </pf-v6-button>
                                                ` : nothing}
                                            </div>
                                            <span class="pf-v6-l-flex pf-m-inline-flex">
                                                <span id="password-expiration-text">
                                                    ${this.#expiration.password_text}
                                                </span>
                                                <pf-v6-button variant="link" plain
                                                    ?disabled=${!superuser.allowed}
                                                    id="password-expiration-button"
                                                    @click=${() => password_expiration_dialog(this.account, this.#expiration!.password_days)}>
                                                    ${_("edit")}
                                                </pf-v6-button>
                                            </span>
                                        </div>
                                    </div>
                                ` : nothing}
                                ${this.account.home ? html`
                                    <div class="pf-v6-c-form__group">
                                        <label class="pf-v6-c-form__label">
                                            <span class="pf-v6-c-form__label-text">${_("Home directory")}</span>
                                        </label>
                                        <div class="pf-v6-c-form__group-control">
                                            <output id="account-home-dir">${this.account.home}</output>
                                        </div>
                                    </div>
                                ` : nothing}
                                ${this.account.shell ? html`
                                    <div class="pf-v6-c-form__group">
                                        <label class="pf-v6-c-form__label">
                                            <span class="pf-v6-c-form__label-text">${_("Shell")}</span>
                                        </label>
                                        <div class="pf-v6-c-form__group-control">
                                            <span class="pf-v6-l-flex pf-m-inline-flex">
                                                <output id="account-shell">${this.account.shell}</output>
                                                <pf-v6-button variant="link" plain
                                                    ?disabled=${!superuser.allowed}
                                                    id="change-shell-button"
                                                    @click=${() => account_shell_dialog(this.account, this.shells)}>
                                                    ${_("change")}
                                                </pf-v6-button>
                                            </span>
                                        </div>
                                    </div>
                                ` : nothing}
                            </form>
                        </div>
                    </div>
                    <cockpit-authorized-keys
                        .name=${this.account.name}
                        .home=${this.account.home}
                        .allow_mods=${self_mod_allowed}>
                    </cockpit-authorized-keys>
                    <cockpit-account-logs .name=${this.account.name}></cockpit-account-logs>
                </div>
            </section>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-account-not-found': AccountNotFound;
        'cockpit-account-groups-select': AccountGroupsSelect;
        'cockpit-account-details': AccountDetails;
    }
}
