/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, nothing, type TemplateResult } from 'lit';

import stable_stringify from "json-stable-stringify-without-jsonify";

const _ = cockpit.gettext;

async function digest(text: string, hash: string) {
    const encoder = new TextEncoder();
    const data = encoder.encode(text);
    const digest = await window.crypto.subtle.digest(hash, data);
    return [...new Uint8Array(digest)];
}

export function validate_url(url: string) {
    if (url.length === 0)
        return _("Address cannot be empty");
    if (!parse_url(url))
        return _("Address is not a valid URL");
}

export function get_tang_adv(url: string) {
    return cockpit.spawn(["curl", "-sSf", url + "/adv"], { err: "message" })
            .then(JSON.parse)
            .catch((error: any) => {
                return Promise.reject(error.toString().replace(/^curl: \([0-9]+\) /, ""));
            });
}

function parse_url(url: string) {
    // clevis-encrypt-tang defaults to "http://" (via curl), so we do the same here.
    if (!/^[a-zA-Z]+:\/\//.test(url))
        url = "http://" + url;
    try {
        return new URL(url);
    } catch (e) {
        if (e instanceof TypeError)
            return null;
        throw e;
    }
}

function tang_adv_payload(adv: any) {
    return JSON.parse(window.atob(adv.payload));
}

function jwk_b64_encode(bytes: number[]) {
    // Use the urlsafe character set, and strip the padding.
    return cockpit.base64_encode(bytes).replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, '');
}

async function compute_thp(jwk: any) {
    const REQUIRED_ATTRS: Record<string, string[]> = {
        RSA: ['kty', 'p', 'd', 'q', 'dp', 'dq', 'qi', 'oth'],
        EC: ['kty', 'crv', 'x', 'y'],
        oct: ['kty', 'k'],
    };

    if (!jwk.kty)
        return { sha256: "(no key type attribute)", sha1: "(no key type attribute)" };
    if (!REQUIRED_ATTRS[jwk.kty])
        return {
            sha256: cockpit.format("(unknown keytype $0)", jwk.kty),
            sha1: cockpit.format("(unknown keytype $0)", jwk.kty),
        };

    const req = REQUIRED_ATTRS[jwk.kty];
    const norm: Record<string, any> = { };
    req.forEach(k => { if (k in jwk) norm[k] = jwk[k]; });

    const hashes: Record<string, string> = {};
    try {
        const sha256 = jwk_b64_encode(await digest(stable_stringify(norm), "SHA-256"));
        hashes.sha256 = sha256;
    } catch (err) {
        console.warn("Unable to create a sha256 hash", err);
    }

    try {
        const sha1 = jwk_b64_encode(await digest(stable_stringify(norm), "SHA-1"));
        hashes.sha1 = sha1;
    } catch (err) {
        console.warn("Unable to create a sha1 hash", err);
    }

    return hashes;
}

function compute_sigkey_thps(adv: any) {
    function is_signing_key(jwk: any) {
        if (!jwk.use && !jwk.key_ops)
            return true;
        if (jwk.use == "sig")
            return true;
        if (jwk.key_ops && jwk.key_ops.indexOf("verify") >= 0)
            return true;
        return false;
    }

    return adv.keys.filter(is_signing_key).map(compute_thp);
}

export async function TangKeyVerification({ url, adv }: { url: string; adv: any }): Promise<TemplateResult | symbol> {
    const parsed = parse_url(url);
    if (!parsed)
        return nothing;

    const cmd = cockpit.format("ssh $0 tang-show-keys $1", parsed.hostname, parsed.port);
    const sigkey_thps = await Promise.all(compute_sigkey_thps(tang_adv_payload(adv)));

    if (sigkey_thps.length === 0)
        return nothing;

    return html`
        <p>${_("Check the key hash with the Tang server.")}</p>

        <h3>${_("How to check")}</h3>
        <span>${_("In a terminal, run: ")}</span>
        <code>${cmd}</code>
        <p>
            ${_("Check that the SHA-256 or SHA-1 hash from the command matches this dialog.")}
        </p>

        <h3>${_("SHA-256")}</h3>
        ${sigkey_thps.map((s: any) => html`<pre>${s.sha256}</pre>`)}

        <h3>${_("SHA-1")}</h3>
        ${sigkey_thps.map((s: any) => html`<pre>${s.sha1}</pre>`)}
    `;
}
