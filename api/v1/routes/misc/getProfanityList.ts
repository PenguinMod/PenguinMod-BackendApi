import type { Application } from "express";
import type { Utils } from "../../../../index";
import { AuthHeaderSchema, requireAuth } from "../../../../utils/auth";
import { ProfanityList, ProfanityListSchema } from "../../db/types";
import { RouteConfig } from "@asteasolutions/zod-to-openapi";

export const endpoint = {
    method: "get",
    path: "/api/v1/misc/getProfanityList",
    summary: "Get the profanity list",
    tags: ["Misc"],
    request: { headers: AuthHeaderSchema },
    responses: {
        200: {
            content: {
                "application/json": {
                    schema: ProfanityListSchema,
                },
            },
        },
    },
    security: [{ login: ["token"], clearance: ["admin"] }],
} satisfies RouteConfig;

export default function (app: Application, utils: Utils): void {
    app.get(
        endpoint.path,
        ...requireAuth(utils.manager.auth, { require_admin: true }),
        async function (req, res) {
            const illegalWords: ProfanityList =
                await utils.manager.misc.getIllegalWords();

            res.status(200).json(illegalWords);
        },
    );
}
