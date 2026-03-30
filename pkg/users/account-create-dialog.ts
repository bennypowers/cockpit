/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { html, nothing } from 'lit';

import { has_errors, is_valid_char_name } from "./dialog-utils.ts";
import { passwd_change } from "./password-dialogs.ts";
import { password_quality } from "cockpit-components-password.ts";
import { show_modal_dialog, apply_modal_dialog } from "cockpit-components-dialog.ts";

import "cockpit-components-password.ts";
import "cockpit-components-form-helper.ts";

const _ = cockpit.gettext;

interface AccountInfo {
    name: string;
    uid: number;
}

function get_default_home_dir(base_home_dir: string | null, user_name: string) {
    return base_home_dir && user_name
        ? base_home_dir + '/' + user_name
        : "";
}

function validate_username(username: string, accounts: AccountInfo[]) {
    if (!username)
        return _("No user name specified");

    for (let i = 0; i < username.length; i++) {
        if (!is_valid_char_name(username[i]))
            return _("The user name can only consist of letters from a-z, digits, dots, dashes and underscores.");
    }

    for (let k = 0; k < accounts.length; k++) {
        if (accounts[k].name == username)
            return _("This user name already exists");
    }

    return null;
}

function validate_real_name(real_name: string) {
    if (!real_name)
        return _("No real name specified");

    const real_name_chars = Array.from(real_name);
    if (real_name_chars.includes(':'))
        return _("The full name must not contain colons.");
}

function validate_uid(uid: string, accounts: AccountInfo[], min_uid: number, max_uid: number, change: (field: string, value: unknown) => void) {
    if (!uid)
        return undefined;

    const uid_number = Number(uid);
    if (!Number.isInteger(uid_number) || uid_number < 0)
        return _("User ID must be a positive integer");

    if (min_uid && uid_number < min_uid)
        return cockpit.format(_("User ID must not be lower than $0"), min_uid);

    if (max_uid && uid_number > max_uid)
        return cockpit.format(_("User ID must not be higher than $0"), max_uid);

    if (accounts.some(account => account.uid === uid_number)) {
        change("uid_exists", true);
        return _("User ID is already used by another user");
    }
}

function validate_home_dir(dir: string, directoryExpected: boolean) {
    return cockpit.spawn(["test", "!", directoryExpected ? "-d" : "-f", dir], { superuser: "require" });
}

function validate_password(password: string) {
    if (!password)
        return _("Empty password");

    return null;
}

function validate_password_confirm(password_confirm: string, password: string) {
    if (password_confirm !== password)
        return _("The passwords do not match");

    return null;
}

function suggest_username(realname: string) {
    function remove_diacritics(str: string) {
        const translate_table: Record<string, string> = {
            a: '[àáâãäå]',
            ae: 'æ',
            c: '[čç]',
            d: 'ď',
            e: '[èéêë]',
            i: '[íìïî]',
            l: '[ĺľ]',
            n: '[ňñ]',
            o: '[òóôõö]',
            oe: 'œ',
            r: '[ŕř]',
            s: 'š',
            t: 'ť',
            u: '[ùúůûűü]',
            y: '[ýÿ]',
            z: 'ž',
        };
        for (const i in translate_table)
            str = str.replace(new RegExp(translate_table[i], 'g'), i);

        for (let k = 0; k < str.length;) {
            if (!is_valid_char_name(str[k]))
                str = str.substring(0, k) + str.substring(k + 1);
            else
                k++;
        }

        return str;
    }

    let result = "";
    const name = realname.split(' ');

    if (name.length === 1)
        result = name[0].toLowerCase();
    else if (name.length > 1)
        result = name[0][0].toLowerCase() + name[name.length - 1].toLowerCase();

    return remove_diacritics(result);
}

export function account_create_dialog(accounts: AccountInfo[], min_uid: number, max_uid: number, shells: string[]) {
    let dlg: ReturnType<typeof show_modal_dialog> | null = null;

    const used_ids = accounts.map(a => a.uid);
    const uid = Math.max(min_uid, Math.max(...used_ids.filter(id => id < max_uid)) + 1);

    const state: Record<string, unknown> = {
        dialogLoading: true,
        real_name: "",
        user_name: "",
        password: "",
        password_confirm: "",
        password_confirm_dirty: false,
        locked: false,
        confirm_weak: false,
        change_passw_force: false,
        base_home_dir: null,
        shell: "",
        uid,
        uid_exists: false,
        min_uid,
        max_uid,
        home_dir: "",
        home_dir_dirty: false,
        home_dir_exists: false,
        home_dir_is_file: false,
    };
    let errors: Record<string, string | undefined> = {};

    let old_password: string | null = null;
    let user_name_dirty = false;

    function get_defaults() {
        return cockpit.spawn(["useradd", "-D"], { superuser: "require", err: "message" })
            .then(defaults => {
                let shell = "";
                let base_home_dir: string | null = null;
                defaults.split("\n").forEach(item => {
                    if (item.indexOf("SHELL=") === 0) {
                        shell = item.split("=")[1] || "/bin/bash";
                    } else if (item.indexOf("HOME=") === 0) {
                        base_home_dir = item.split("=")[1] || "";
                    }
                });
                change("shell", shell);
                change("base_home_dir", base_home_dir);
            })
            .catch(e => console.warn("Could not get useradd defaults: ", (e as Error).message))
            .finally(() => change("dialogLoading", false));
    }

    function change(field: string, value: unknown) {
        state[field] = value;
        errors = {};

        if (field == "user_name") {
            user_name_dirty = true;
            if (!state.home_dir_dirty)
                state.home_dir = get_default_home_dir(state.base_home_dir as string | null, value as string);
        }

        if (!user_name_dirty && field == "real_name") {
            const suggested_username = suggest_username(state.real_name as string);
            state.user_name = suggested_username;
            if (!state.home_dir_dirty)
                state.home_dir = get_default_home_dir(state.base_home_dir as string | null, suggested_username);
        }

        if (state.password != old_password) {
            state.confirm_weak = false;
            old_password = state.password as string;
        }

        if (field == "change_passw_force")
            state.locked = false;

        if (field == "password_confirm" && (value as string).length >= (state.password as string).length)
            state.password_confirm_dirty = true;

        if (field == "locked")
            state.change_passw_force = false;

        if (field == "uid")
            state.uid_exists = false;

        if (field == "home_dir") {
            state.home_dir_dirty = true;
            state.home_dir_exists = false;
            state.home_dir_is_file = false;
        }

        update();
    }

    function handlePasswordChange(e: CustomEvent) {
        change(e.detail.field, e.detail.value);
    }

    function validate(force_weak: boolean, force_home: boolean, force_uid: boolean, real_name: string, user_name: string, password: string, password_confirm: string, uid: string, accts: AccountInfo[], _min_uid: number, _max_uid: number, chg: typeof change) {
        const errs: Record<string, string | undefined> = {};

        errs.real_name = validate_real_name(real_name);
        errs.password = validate_password(password) ?? undefined;
        errs.password_confirm = validate_password_confirm(password_confirm, password) ?? undefined;

        if (password.length > 256)
            errs.password = _("Password is longer than 256 characters");

        errs.user_name = validate_username(user_name, accts) ?? undefined;

        const promises: Promise<void>[] = [];
        if (!errs.password) {
            promises.push(
                password_quality(password, force_weak)
                    .catch(ex => {
                        errs.password = ((ex as Error).message || String(ex)).replaceAll("\n", " ");
                    })
                    .then(() => {})
            );
        }
        if (!force_uid)
            errs.uid = validate_uid(uid, accts, _min_uid, _max_uid, chg) ?? undefined;

        promises.push(
            validate_home_dir(state.home_dir as string, false)
                .catch(() => {
                    errs.home_dir = cockpit.format(_("$0 is an existing file"), state.home_dir);
                    state.home_dir_is_file = true;
                })
                .then(() => {})
        );

        if (!force_home) {
            promises.push(
                validate_home_dir(state.home_dir as string, true)
                    .catch(() => {
                        errs.home_dir = cockpit.format(_("The home directory $0 already exists. Its ownership will be changed to the new user."), state.home_dir);
                        state.home_dir_exists = true;
                    })
                    .then(() => {})
            );
        }

        return Promise.all(promises)
            .then(() => {
                errors = errs;
                return !has_errors(errs);
            });
    }

    function create(real_name: string, user_name: string, password: string, locked: boolean, uid: string, force_change: boolean, home_dir: string, force_home: boolean, force_uid: boolean) {
        const prog = ["useradd", "--create-home", "-s", state.shell as string];
        if (real_name) {
            prog.push('-c');
            prog.push(real_name);
        }

        if (uid) {
            prog.push('-u');
            prog.push(uid);
        }

        if (force_uid)
            prog.push('-o');

        if (home_dir) {
            prog.push('-d');
            prog.push(home_dir);
        }

        prog.push(user_name);
        return cockpit.spawn(prog, { superuser: "require", err: "message" })
            .then(() => passwd_change(user_name, password))
            .then(() => {
                if (locked)
                    return cockpit.spawn([
                        "usermod",
                        user_name,
                        "--lock"
                    ], { superuser: "require", err: "message" });
                if (force_change)
                    return cockpit.spawn([
                        "passwd",
                        "-e",
                        user_name
                    ], { superuser: "require", err: "message" });
            })
            .then(() => {
                if (force_home) {
                    return cockpit.spawn(["id", user_name, "--group"], { superuser: "require", err: "message" })
                        .then(gid => cockpit.spawn(["chown", "-hR", `${user_name}:${gid.trim()}`, home_dir], { superuser: "require", err: "message" }));
                }
            });
    }

    function passwd_check(force_weak: boolean, force_home: boolean, force_uid: boolean, real_name: string, user_name: string, password: string, password_confirm: string, locked: boolean, home_dir: string, force_passwd_change: boolean, uid: string, accts: AccountInfo[], _min_uid: number, _max_uid: number, chg: typeof change) {
        return validate(force_weak, force_home, force_uid, real_name, user_name, password, password_confirm, uid, accts, _min_uid, _max_uid, chg).then(valid => {
            if (valid)
                return create(real_name, user_name, password, locked, uid, force_passwd_change, home_dir, force_home, force_uid);
            else {
                if (!errors.real_name && !errors.user_name && !errors.home_dir && !errors.uid && !errors.password_confirm && (state.password as string).length <= 256)
                    state.confirm_weak = true;

                if (errors.password_confirm)
                    state.password_confirm_dirty = true;

                update();
                return Promise.reject();
            }
        });
    }

    function update() {
        const dynamic_password_confirm_error = state.password_confirm_dirty
            ? validate_password_confirm(state.password_confirm as string, state.password as string)
            : undefined;

        const props: Record<string, unknown> = {
            id: "accounts-create-dialog",
            title: _("Create new account"),
        };

        if (state.dialogLoading) {
            props.body = html`
                <div class="pf-v6-l-bullseye">
                    <span class="pf-v6-c-spinner" role="progressbar">
                        <span class="pf-v6-c-spinner__clipper"></span>
                        <span class="pf-v6-c-spinner__lead-ball"></span>
                        <span class="pf-v6-c-spinner__tail-ball"></span>
                    </span>
                </div>`;
        } else {
            props.body = html`
                <form class="pf-v6-c-form pf-m-horizontal" @submit=${apply_modal_dialog}>
                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="accounts-create-real-name">
                            <span class="pf-v6-c-form__label-text">${_("Full name")}</span>
                        </label>
                        <div class="pf-v6-c-form__group-control">
                            <pf-v6-text-input id="accounts-create-real-name"
                                data-validated=${errors?.real_name ? "error" : "default"}
                                .value=${state.real_name as string}
                                @input=${(e: Event) => change("real_name", (e.target as HTMLInputElement).value)}>
                            </pf-v6-text-input>
                            <cockpit-form-helper .helperTextInvalid=${errors?.real_name || ''}></cockpit-form-helper>
                        </div>
                    </div>

                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="accounts-create-user-name">
                            <span class="pf-v6-c-form__label-text">${_("User name")}</span>
                        </label>
                        <div class="pf-v6-c-form__group-control">
                            <pf-v6-text-input id="accounts-create-user-name"
                                data-validated=${errors?.user_name ? "error" : "default"}
                                .value=${state.user_name as string}
                                @input=${(e: Event) => change("user_name", (e.target as HTMLInputElement).value)}>
                            </pf-v6-text-input>
                            <cockpit-form-helper .helperTextInvalid=${errors?.user_name || ''}></cockpit-form-helper>
                        </div>
                    </div>

                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="accounts-create-user-home-dir">
                            <span class="pf-v6-c-form__label-text">${_("Home directory")}</span>
                        </label>
                        <div class="pf-v6-c-form__group-control">
                            <pf-v6-text-input id="accounts-create-user-home-dir"
                                placeholder=${_("Path to directory")}
                                .value=${state.home_dir as string}
                                @input=${(e: Event) => change("home_dir", (e.target as HTMLInputElement).value)}>
                            </pf-v6-text-input>
                            <cockpit-form-helper .helperTextInvalid=${errors?.home_dir || ''}></cockpit-form-helper>
                        </div>
                    </div>

                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="accounts-create-user-shell">
                            <span class="pf-v6-c-form__label-text">${_("Shell")}</span>
                        </label>
                        <div class="pf-v6-c-form__group-control">
                            <select class="pf-v6-c-form-control"
                                id="accounts-create-user-shell"
                                data-selected=${state.shell as string}
                                .value=${state.shell as string}
                                @change=${(e: Event) => change("shell", (e.target as HTMLSelectElement).value)}>
                                ${(shells || []).map(shell_path => html`
                                    <option value=${shell_path} ?selected=${shell_path === state.shell}>${shell_path}</option>
                                `)}
                            </select>
                        </div>
                    </div>

                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="accounts-create-user-uid">
                            <span class="pf-v6-c-form__label-text">${_("User ID")}</span>
                        </label>
                        <div class="pf-v6-c-form__group-control">
                            <pf-v6-text-input id="accounts-create-user-uid"
                                .value=${String(state.uid)}
                                @input=${(e: Event) => change("uid", (e.target as HTMLInputElement).value)}>
                            </pf-v6-text-input>
                            <cockpit-form-helper .helperTextInvalid=${errors?.uid || ''}></cockpit-form-helper>
                        </div>
                    </div>

                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label">
                            <span class="pf-v6-c-form__label-text">${_("Authentication")}</span>
                        </label>
                        <div class="pf-v6-c-form__group-control pf-m-stack">
                            <label>
                                <input type="radio" id="account-use-password"
                                    .checked=${!state.locked}
                                    @change=${() => change("locked", false)} />
                                ${_("Use password")}
                            </label>
                            <label class="pf-v6-u-mb-xs">
                                <input type="checkbox" id="accounts-create-force-password-change"
                                    .checked=${state.change_passw_force as boolean}
                                    @change=${(e: Event) => change("change_passw_force", (e.target as HTMLInputElement).checked)} />
                                ${_("Require password change on first login")}
                            </label>
                            <div class="pf-v6-l-flex pf-m-space-items-sm pf-m-align-items-center">
                                <label>
                                    <input type="radio" id="accounts-create-locked"
                                        .checked=${state.locked as boolean}
                                        @change=${() => change("locked", true)} />
                                    ${_("Disallow password authentication")}
                                </label>
                                <pf-v6-popover>
                                    <pf-v6-button slot="trigger" variant="plain">
                                        <pf-v6-icon icon="question-circle" set="fas"></pf-v6-icon>
                                    </pf-v6-button>
                                    ${_("Other authentication methods are still available even when interactive password authentication is not allowed.")}
                                </pf-v6-popover>
                            </div>
                        </div>
                    </div>

                    <cockpit-password-input
                        .password_label=${_("Password")}
                        .password_confirm_label=${_("Confirm password")}
                        .error_password=${errors?.password || ''}
                        .error_password_confirm=${dynamic_password_confirm_error || errors?.password_confirm || ''}
                        .idPrefix=${"accounts-create-password"}
                        @change=${handlePasswordChange}>
                    </cockpit-password-input>
                </form>`;
        }

        const footer: { actions: Array<{ caption: string; style: string; clicked: () => Promise<unknown>; disabled?: boolean }> } = {
            actions: [
                {
                    caption: _("Create"),
                    style: "primary",
                    clicked: () => passwd_check(
                        false, false, false,
                        state.real_name as string, state.user_name as string,
                        state.password as string, state.password_confirm as string,
                        state.locked as boolean, state.home_dir as string,
                        state.change_passw_force as boolean, String(state.uid),
                        accounts, state.min_uid as number, state.max_uid as number, change
                    ),
                    disabled: !!(state.confirm_weak || state.uid_exists || state.home_dir_exists || state.home_dir_is_file)
                }
            ]
        };
        if (state.home_dir_exists) {
            footer.actions.push({
                caption: _("Create and change ownership of home directory"),
                style: "warning",
                clicked: () => passwd_check(
                    false, true, false,
                    state.real_name as string, state.user_name as string,
                    state.password as string, state.password_confirm as string,
                    state.locked as boolean, state.home_dir as string,
                    state.change_passw_force as boolean, String(state.uid),
                    accounts, state.min_uid as number, state.max_uid as number, change
                ),
            });
        }
        if (state.confirm_weak) {
            footer.actions.push({
                caption: _("Create account with weak password"),
                style: "warning",
                clicked: () => passwd_check(
                    true, false, false,
                    state.real_name as string, state.user_name as string,
                    state.password as string, state.password_confirm as string,
                    state.locked as boolean, state.home_dir as string,
                    state.change_passw_force as boolean, String(state.uid),
                    accounts, state.min_uid as number, state.max_uid as number, change
                ),
            });
        }
        if (state.uid_exists) {
            footer.actions.push({
                caption: _("Create account with non-unique UID"),
                style: "warning",
                clicked: () => passwd_check(
                    false, false, true,
                    state.real_name as string, state.user_name as string,
                    state.password as string, state.password_confirm as string,
                    state.locked as boolean, state.home_dir as string,
                    state.change_passw_force as boolean, String(state.uid),
                    accounts, state.min_uid as number, state.max_uid as number, change
                ),
            });
        }

        if (!dlg)
            dlg = show_modal_dialog(props, footer);
        else {
            dlg.setProps(props);
            dlg.setFooterProps(footer);
        }
    }

    update();
    get_defaults();
}
