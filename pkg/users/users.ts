/*
 * Copyright (C) 2013 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import '../lib/patternfly/patternfly-6-cockpit.scss';
import 'polyfills'; // once per application
import 'cockpit-dark-theme'; // once per page

import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import { debounce } from 'throttle-debounce';

import cockpit from 'cockpit';
import { superuser } from "superuser";
import { getLastlog2 } from "logins";
import { PageLocationController, LoggedInUserController, FileController } from "hooks.ts";
import { etc_passwd_syntax, etc_group_syntax, etc_shells_syntax, type PasswdUserInfo, type EtcGroupInfo } from "pam_user_parser.ts";

import "cockpit-components-empty-state.ts";
import "./accounts-list.ts";
import "./account-details.ts";

import "./users.scss";
import { fsinfo } from 'cockpit/fsinfo';

superuser.reload_page_on_change();

export const admins = ['sudo', 'root', 'wheel'];

const sortGroups = (groups: GroupExtraInfo[]) => {
    return groups.sort((a, b) => {
        if (a.isAdmin)
            return -1;
        if (b.isAdmin)
            return 1;
        if (a.members === b.members)
            return a.name.localeCompare(b.name);
        else
            return b.members - a.members;
    });
};

interface AccountDetails {
    loggedIn?: boolean;
    isLocked?: boolean;
    lastLogin?: number;
}

interface AccountInfoMerged extends PasswdUserInfo {
    loggedIn?: boolean;
    isLocked?: boolean;
    lastLogin?: number;
}

interface GroupExtraInfo extends EtcGroupInfo {
    userlistPrimary: string[];
    members: number;
    isAdmin: boolean;
    isUserCreatedGroup: boolean;
}

async function getLoginDetails(logind_client: cockpit.DBusClient): Promise<Record<string, AccountDetails>> {
    const details: Record<string, AccountDetails> = {};

    // currently logged in
    try {
        const [users] = await logind_client.call(
            "/org/freedesktop/login1", "org.freedesktop.login1.Manager", "ListUsers",
            null, { type: "", flags: "", timeout: 5000 });
        await Promise.all((users as Array<[number, string, string]>).map(async ([_, name, objpath]) => {
            const [active] = await logind_client.call(
                objpath, "org.freedesktop.DBus.Properties", "Get",
                ["org.freedesktop.login1.User", "State"],
                { type: "ss", flags: "", timeout: 5000 });
            if ((active as { v: string }).v !== "closing")
                details[name] = { ...details[name], loggedIn: true };
        }));
    } catch (err) {
        console.warn("Unexpected error when getting logged in accounts", err);
    }

    // locked password
    try {
        const locked_statuses = await cockpit.spawn(["passwd", "-S", "--all"], { superuser: "require", err: "message", environ: ["LC_ALL=C"] });
        for (const line of locked_statuses.trim().split('\n')) {
            const name = line.split(" ")[0];
            const status = line.split(" ")[1];
            details[name] = { ...details[name], isLocked: status === "L" };
        }
    } catch (err) {
        if ((err as Error).message?.includes("bad argument --all")) {
            try {
                const shadow = await cockpit.file("/etc/shadow", { superuser: "require", err: "message" }).read();
                for (const line of (shadow || '').split('\n')) {
                    const [name, hash] = line.split(":");
                    if (name && hash)
                        details[name] = { ...details[name], isLocked: hash.startsWith("!") };
                }
            } catch (err2) {
                console.warn("Unexpected error when getting locked accounts from /etc/shadow:", String(err2));
            }
        } else {
            console.warn("Unexpected error when getting locked account information:", String(err));
        }
    }

    // last logged in
    try {
        for (const [name, last] of Object.entries(await getLastlog2()))
            details[name] = { ...details[name], lastLogin: last.time * 1000 };
    } catch (_err) {
        try {
            const out = await cockpit.spawn(["lastlog"], { environ: ["LC_ALL=C"] });
            await Promise.all(out.split('\n').slice(1, -1).map(async line => {
                if (line.includes('**Never logged in**'))
                    return;

                const splitLine = line.trim().split(/[ \t]+/);
                const name = splitLine[0];
                const date_fields = splitLine.slice(-5);
                try {
                    const out = await cockpit.spawn(["date", "+%s", "-d", date_fields.join(' ')],
                        { environ: ["LC_ALL=C"], err: "out" });
                    details[name] = { ...details[name], lastLogin: parseInt(out) * 1000 };
                } catch (e) {
                    console.warn(`Failed to parse date from lastlog line '${line}': ${String(e)}`);
                }
            }));
        } catch (ex) {
            console.warn(`Failed to run lastlog: ${String(ex)}`);
        }
    }

    return details;
}

@customElement('cockpit-accounts-page')
export class AccountsPage extends LitElement {
    #location = new PageLocationController(this);
    #currentUser = new LoggedInUserController(this);
    #passwdFile = new FileController(this, "/etc/passwd");
    #groupFile = new FileController(this, "/etc/group");
    #shellsFile = new FileController(this, "/etc/shells");

    @state() accessor #isGroupsExpanded = false;
    @state() accessor #min_gid = 500;
    @state() accessor #max_gid = 60000;
    @state() accessor #min_uid = 500;
    @state() accessor #max_uid = 60000;
    @state() accessor #details: Record<string, AccountDetails> | null = null;

    #logind_client: cockpit.DBusClient | null = null;
    #handleShadow: ReturnType<typeof cockpit.file> | null = null;
    #handleLogindef: ReturnType<typeof cockpit.file> | null = null;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        document.body.removeAttribute("hidden");
        this.#init();
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.#logind_client?.close();
        this.#handleShadow?.close();
        this.#handleLogindef?.close();
    }

    async #init() {
        this.#logind_client = cockpit.dbus("org.freedesktop.login1");

        const debouncedGetLoginDetails = debounce(100, () => {
            getLoginDetails(this.#logind_client!).then(d => { this.#details = d });
        });

        this.#logind_client.subscribe({
            interface: "org.freedesktop.login1.Manager",
            path: "/org/freedesktop/login1",
        }, debouncedGetLoginDetails);

        this.#handleShadow = cockpit.file("/etc/shadow", { superuser: "try" });
        this.#handleShadow.watch(() => debouncedGetLoginDetails(), { read: false });

        try {
            await fsinfo("/etc/login.defs", []);
            this.#handleLogindef = cockpit.file("/etc/login.defs");
        } catch (_ex) {
            this.#handleLogindef = cockpit.file("/usr/etc/login.defs");
        }

        this.#handleLogindef.watch((logindef: string | null) => {
            if (logindef === null)
                return;

            const minGid = parseInt(logindef.match(/^GID_MIN\s+(\d+)/m)?.[1] || '');
            const maxGid = parseInt(logindef.match(/^GID_MAX\s+(\d+)/m)?.[1] || '');
            const minUid = parseInt(logindef.match(/^UID_MIN\s+(\d+)/m)?.[1] || '');
            const maxUid = parseInt(logindef.match(/^UID_MAX\s+(\d+)/m)?.[1] || '');

            if (minGid) this.#min_gid = minGid;
            if (maxGid) this.#max_gid = maxGid;
            if (minUid) this.#min_uid = minUid;
            if (maxUid) this.#max_uid = maxUid;
        });

        // Initial fetch
        debouncedGetLoginDetails();
    }

    get #accounts(): PasswdUserInfo[] {
        const content = this.#passwdFile.content;
        if (content && typeof content === 'string')
            return etc_passwd_syntax.parse(content);
        return [];
    }

    get #groups(): EtcGroupInfo[] {
        const content = this.#groupFile.content;
        if (content && typeof content === 'string')
            return etc_group_syntax.parse(content);
        return [];
    }

    get #shells(): string[] {
        const content = this.#shellsFile.content;
        if (content && typeof content === 'string')
            return etc_shells_syntax.parse(content);
        return [];
    }

    get #accountsInfo(): AccountInfoMerged[] {
        const accounts = this.#accounts;
        const details = this.#details;
        if (accounts.length && details) {
            return accounts.map(account => ({
                ...account,
                ...details[account.name],
            }));
        }
        return [];
    }

    get #groupsExtraInfo(): GroupExtraInfo[] {
        const groups = this.#groups;
        const accountsInfo = this.#accountsInfo;
        return sortGroups(
            groups.map(group => {
                const userlistPrimary = accountsInfo.filter(account => account.gid === group.gid).map(account => account.name);
                const userlist = group.userlist.filter(el => el !== "");
                return {
                    ...group,
                    userlistPrimary,
                    userlist,
                    members: userlist.length + userlistPrimary.length,
                    isAdmin: admins.includes(group.name),
                    isUserCreatedGroup: group.gid >= this.#min_gid && group.gid <= this.#max_gid
                };
            })
        );
    }

    override render() {
        const groupsExtraInfo = this.#groupsExtraInfo;
        const accountsInfo = this.#accountsInfo;
        const { path } = this.#location.value;

        if (groupsExtraInfo.length == 0 || accountsInfo.length == 0) {
            return html`<cockpit-empty-state loading></cockpit-empty-state>`;
        } else if (path.length === 0) {
            return html`
                <cockpit-accounts-main
                    .accountsInfo=${accountsInfo}
                    .current_user=${this.#currentUser.value?.name || ''}
                    .groups=${groupsExtraInfo}
                    .isGroupsExpanded=${this.#isGroupsExpanded}
                    .setIsGroupsExpanded=${(expanded: boolean) => { this.#isGroupsExpanded = expanded }}
                    .min_gid=${this.#min_gid}
                    .max_gid=${this.#max_gid}
                    .min_uid=${this.#min_uid}
                    .max_uid=${this.#max_uid}
                    .shells=${this.#shells}>
                </cockpit-accounts-main>`;
        } else if (path.length === 1) {
            const account = accountsInfo.find(a => a.name === path[0]);
            if (!account)
                return html`<cockpit-account-not-found></cockpit-account-not-found>`;
            return html`
                <cockpit-account-details
                    .account=${account}
                    .isLoading=${accountsInfo.length === 0}
                    .groups=${groupsExtraInfo}
                    .current_user=${this.#currentUser.value?.name || ''}
                    .shells=${this.#shells}>
                </cockpit-account-details>`;
        } else return nothing;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-accounts-page': AccountsPage;
    }
}
