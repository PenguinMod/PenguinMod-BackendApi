import type { Application } from "express";
import type { Utils } from "@/index";
import { maybeAuth, MaybeAuthHeaderSchema } from "@/utils/auth";
import { RouteConfig } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

export const endpoint = {
    method: "get",
    path: "/api/v1/misc/getStats",
    summary: "Get stats",
    tags: ["Meta"],
    request: { headers: MaybeAuthHeaderSchema },
    responses: {
        200: {
            content: {
                "application/json": {
                    schema: z.record(z.string(), z.any()),
                },
            },
        },
    },
    security: [{ login: ["token"], clearance: ["mod"] }, {}],
} satisfies RouteConfig;

export default function (app: Application, utils: Utils): void {
    app.get(
        endpoint.path,
        maybeAuth(utils.manager.auth),
        async function (_, res) {
            const stats: Record<string, unknown> =
                await utils.manager.misc.getStats();

            if (res.locals.login && res.locals.login.isMod) {
                // TODO: allow to get arbitrary months back
                stats.accountsOverTime =
                    await utils.manager.misc.getAccountsOverTime(12);
            }

            res.status(200).json(stats);
        },
    );
}
