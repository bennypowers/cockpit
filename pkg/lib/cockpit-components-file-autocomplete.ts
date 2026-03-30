/*
 * Copyright (C) 2017 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { debounce } from 'throttle-debounce';

const _ = cockpit.gettext;

interface DisplayFile {
    type: string;
    path: string;
}

@customElement('cockpit-file-autocomplete')
export class FileAutoComplete extends LitElement {
    @property() accessor id = '';
    @property() accessor placeholder = '';
    @property() accessor superuser = '';
    @property({ type: Boolean }) accessor isOptionCreatable = false;
    @property({ type: Boolean }) accessor onlyDirectories = false;
    @property() accessor value: string | null = null;

    @state() accessor #directory = '';
    @state() accessor #displayFiles: DisplayFile[] = [];
    @state() accessor #internalValue: string | null = null;
    @state() accessor #error: string | null = null;

    #allowFilesUpdate = true;
    #debouncedChange = debounce(300, (value: string) => this.#onPathChange(value));

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#internalValue = this.value || null;
        this.#allowFilesUpdate = true;
        this.#onPathChange(this.#internalValue || '');
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.#allowFilesUpdate = false;
    }

    #emitChange(value: string, error: string | null) {
        this.dispatchEvent(new CustomEvent('change', {
            detail: { value, error },
            bubbles: true,
            composed: true,
        }));
    }

    #onPathChange(value: string) {
        if (!value) {
            this.#clearSelection();
            return;
        }

        const cb = (dirPath: string) => this.#updateFiles(dirPath === '' ? '/' : dirPath);

        let path = value;
        if (value.lastIndexOf('/') === value.length - 1)
            path = value.slice(0, value.length - 1);

        const match = this.#displayFiles
            .find(entry => (entry.type === 'directory' && entry.path === path + '/') || (entry.type === 'file' && entry.path === path));

        if (match) {
            const isPrefix = this.#displayFiles.filter(entry => entry.path.startsWith(value)).length > 1;
            if (match.type === 'directory' && !isPrefix)
                cb(match.path);
            else
                this.#internalValue = match.path;
        } else {
            const parentDir = value.slice(0, value.lastIndexOf('/'));

            if (parentDir + '/' !== this.#directory) {
                this.#updateFiles(parentDir + '/');
            }
        }
    }

    #updateFiles(path: string) {
        if (this.#directory === path)
            return;

        const channel = cockpit.channel({
            payload: "fslist1",
            path,
            superuser: this.superuser || undefined,
            watch: false,
        });
        const results: any[] = [];

        channel.addEventListener("ready", () => {
            this.#finishUpdate(results, null, path);
        });

        channel.addEventListener("close", (_ev: any, data: any) => {
            this.#finishUpdate(results, data.message, path);
        });

        channel.addEventListener("message", (_ev: any, data: string) => {
            const item = JSON.parse(data);
            if (item && item.path && item.event === 'present' &&
                (!this.onlyDirectories || item.type === 'directory')) {
                item.path = item.path + (item.type === 'directory' ? '/' : '');
                results.push(item);
            }
        });
    }

    #finishUpdate(results: any[], error: string | null, directory: string) {
        if (!this.#allowFilesUpdate)
            return;
        results = results.sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: 'base' }));

        const listItems: DisplayFile[] = results.map(file => ({
            type: file.type,
            path: (directory === '' ? '/' : directory) + file.path
        }));

        if (directory) {
            listItems.unshift({
                type: "directory",
                path: directory
            });
        }

        if (error || !this.#internalValue)
            this.#emitChange('', error);

        if (!error) {
            this.#displayFiles = listItems;
            this.#directory = directory;
        }
        this.#error = error;
    }

    #clearSelection() {
        this.#updateFiles("/");
        this.#internalValue = null;
        this.#emitChange('', null);
    }

    #onSelect(value: string) {
        this.#internalValue = value;
        this.#onPathChange(value);
        this.#emitChange(value || '', null);
    }

    override render() {
        const placeholderText = this.placeholder || _("Path to file");

        const selectOptions = this.#displayFiles.map(option => ({
            value: option.path,
            content: option.path,
            className: option.type,
        }));

        /* This renders a typeahead-style select using cockpit-typeahead-select
         * if available, or falls back to a simple input + datalist. */
        return html`
            <cockpit-typeahead-select
                .toggleProps=${{ id: this.id }}
                scrollable
                .placeholder=${placeholderText}
                .noOptionsAvailableMessage=${this.#error || _("No such file or directory")}
                .noOptionsFoundMessage=${this.#error || _("No such file or directory")}
                .selected=${this.#internalValue}
                selectedIsTrusted
                ?isCreatable=${this.isOptionCreatable}
                .createOptionMessage=${(val: string) => cockpit.format(_("Create $0"), val)}
                .selectOptions=${selectOptions}
                @input-change=${(e: CustomEvent) => this.#debouncedChange(e.detail.value)}
                @toggle=${(e: CustomEvent) => {
                    if (e.detail.isOpen)
                        this.#onPathChange(this.#internalValue || '');
                }}
                @select=${(e: CustomEvent) => this.#onSelect(e.detail.value)}
                @clear=${() => this.#clearSelection()}
            ></cockpit-typeahead-select>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-file-autocomplete': FileAutoComplete;
    }
}
