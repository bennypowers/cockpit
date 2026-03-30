// SPDX-License-Identifier: LGPL-2.1-or-later
import cockpit from 'cockpit';

export const get_locked = (name: string): Promise<boolean | undefined> =>
    cockpit.spawn(["passwd", "-S", name], { environ: ["LC_ALL=C"], superuser: "require" })
        .then(content => {
            const status = content.split(" ")[1];
            // libuser uses "LK", shadow-utils use "L".
            return status == "LK" || status == "L";
        })
        .catch(exc => {
            if ((exc as cockpit.BasicError).problem !== "access-denied") {
                console.warn(`Failed to obtain account lock information for ${name}`, exc);
            }
            return undefined;
        });
