import type { Application } from "express";
import type { Utils } from "../../../../../../index";
import { requireAuth } from "../../../../../../utils/auth";
import { makeUsername } from "../../../../db/new-types";

export default function (app: Application, utils: Utils): void {
    app.get(
        "/api/v1/users/getuserdata",
        ...requireAuth(utils.manager.auth, { require_admin: true }),
        async function (req, res) {
            const packet = req.query;

            const target = makeUsername(String(packet.target));

            const meta = await utils.manager.users.getUserData(target);
            if (!meta) {
                return res.status(404).json({ error: "UserNotFound" });
            }

            // TODO: read page size from env
            async function get_paginated<T>(
                fn: (page: number) => Promise<T[]> | T[],
                page_size: number,
            ): Promise<T[]> {
                const result = [];
                for (let page = 0; ; page++) {
                    const new_items = await fn(page);
                    result.push(...new_items);

                    if (new_items.length < page_size) {
                        return result;
                    }
                }
            }

            const PAGE_SIZE = 100;
            const [
                reports,
                ips,
                following,
                blocked,
                projectInteractions,
                oauthMethods,
                projectData,
                messages,
            ] = await Promise.all([
                get_paginated(
                    async (page) =>
                        await utils.manager.reports.getReportsByReporter(
                            meta.id,
                            page,
                            PAGE_SIZE,
                        ),
                    PAGE_SIZE,
                ),
                utils.manager.users.getIpsByID(meta.id),
                get_paginated(
                    async (page) =>
                        await utils.manager.users.getFollowing(
                            meta.id,
                            page,
                            PAGE_SIZE,
                        ),
                    PAGE_SIZE,
                ),
                utils.manager.users.getAllBlocked(meta.id),
                utils.manager.projects.getAllInteractions(meta.id),
                utils.manager.auth.getOAuthMethodData(meta.id),
                get_paginated(
                    async (page) =>
                        await utils.manager.projects.getProjectsByAuthor(
                            meta.id,
                            page,
                            PAGE_SIZE,
                            true,
                            true,
                            true,
                        ),
                    PAGE_SIZE,
                ),
                get_paginated(
                    async (page) =>
                        await utils.manager.messages.getMessages(
                            meta.id,
                            page,
                            PAGE_SIZE,
                        ),
                    PAGE_SIZE,
                ),
            ]);

            meta.password = "[hash - excluded]";
            meta.token = "[excluded]";

            res.status(200);
            res.header("Content-type", "application/json");
            res.send({
                meta,
                reports,
                ips,
                following,
                blocked,
                projectInteractions,
                oauthMethods,
                projectData,
                messages,
            });
        },
    );
}
