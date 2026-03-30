/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";

import "cockpit-components-file-autocomplete.ts";
import { upload } from "cockpit-upload-helper";

const _ = cockpit.gettext;

interface UploadFileInfo {
    file: File;
    progress: number;
    cancel: () => void;
}

@customElement('playground-upload-button')
export class UploadButton extends LitElement {
    @state() accessor #files: Record<string, UploadFileInfo> = {};
    @state() accessor #alert: { variant: "warning" | "danger"; title: string; message: string } | null = null;
    @state() accessor #dest = "/home/admin/";
    #inputRef: HTMLInputElement | null = null;
    #next_progress = 0;

    override createRenderRoot() {
        return this;
    }

    #handleClick() {
        if (this.#inputRef) {
            this.#inputRef.click();
        }
    }

    async #onUpload(event: Event) {
        const input = event.target as HTMLInputElement;
        cockpit.assert(input.files, "not an <input type='file'>?");
        this.#alert = null;
        await Promise.allSettled(Array.from(input.files).map(async (file: File) => {
            const destination = `${this.#dest}${file.name}`;
            const abort = new AbortController();

            this.#files = {
                [file.name]: { file, progress: 0, cancel: () => abort.abort() },
                ...this.#files,
            };

            try {
                await upload(destination, file, (progress: number) => {
                    const now = performance.now();
                    if (now < this.#next_progress)
                        return;
                    this.#next_progress = now + 200;
                    const oldFile = this.#files[file.name];
                    this.#files = {
                        ...this.#files,
                        [file.name]: { ...oldFile, progress },
                    };
                }, abort.signal);
            } catch (exc) {
                cockpit.assert(exc instanceof Error, "Unknown exception type");
                if (exc instanceof DOMException && exc.name == 'AbortError') {
                    this.#alert = { variant: "warning", title: 'Aborted', message: '' };
                } else {
                    this.#alert = { variant: "danger", title: 'Upload Error', message: exc.message };
                }
            } finally {
                const copy = { ...this.#files };
                delete copy[file.name];
                this.#files = copy;
            }
        }));

        // Reset input field in the case a download was cancelled and has to be re-uploaded
        input.value = "";
    }

    #onDestChange(e: CustomEvent) {
        this.#dest = e.detail.value ?? e.detail;
    }

    override firstUpdated() {
        this.#inputRef = this.querySelector('input[type="file"]');
    }

    override render() {
        const hasFiles = Object.keys(this.#files).length !== 0;

        return html`
            <div class="pf-v6-l-flex pf-m-column">
                <cockpit-file-autocomplete class="upload-file-dest"
                    .value=${this.#dest}
                    @change=${this.#onDestChange}></cockpit-file-autocomplete>
                <pf-v6-button
                  id="upload-file-btn"
                  variant="secondary"
                  ?disabled=${hasFiles}
                  ?loading=${hasFiles}
                  @click=${this.#handleClick}>
                    <pf-v6-icon icon="upload" set="fas" slot="icon"></pf-v6-icon>
                    ${_("Upload")}
                </pf-v6-button>
                <input type="file" hidden multiple @change=${this.#onUpload} />
            </div>
            ${this.#alert !== null
                ? html`
                    <pf-v6-alert variant=${this.#alert.variant} title=${this.#alert.title}
                        @close=${() => { this.#alert = null }}>
                        <p>${this.#alert.message}</p>
                    </pf-v6-alert>`
                : nothing}
            ${Object.keys(this.#files).map((key, index) => {
                const file = this.#files[key];
                return html`
                    <div class="pf-v6-c-progress upload-progress-${index}">
                        <div class="pf-v6-c-progress__description">${file.file.name}</div>
                        <div class="pf-v6-c-progress__bar" role="progressbar"
                             aria-valuemin="0" aria-valuemax=${file.file.size} aria-valuenow=${file.progress}>
                            <div class="pf-v6-c-progress__indicator" style="width:${(file.progress / file.file.size) * 100}%"></div>
                        </div>
                    </div>
                    <pf-v6-button class="cancel-button-${index}" variant="plain" @click=${file.cancel}>
                        <pf-v6-icon icon="times" set="fas"></pf-v6-icon>
                    </pf-v6-button>`;
            })}`;
    }
}

export const showUploadDemo = (rootElement: HTMLElement) => {
    rootElement.innerHTML = '';
    rootElement.appendChild(document.createElement('playground-upload-button'));
};

declare global {
    interface HTMLElementTagNameMap {
        'playground-upload-button': UploadButton;
    }
}
