import type { Application } from "express";
import type { Utils } from "@/index";
import { AuthHeaderSchema, requireAuth } from "@/utils/auth";
import { RouteConfig } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

export const endpoint = {
    method: "post",
    path: "/api/v1/misc/markPrivacyPolicyAsRead",
    summary: "Mark privacy policy as read",
    tags: ["Account"],
    request: { headers: AuthHeaderSchema },
    responses: {
        200: {
            content: {
                "application/json": {
                    schema: z.object({
                        success: z.literal(true),
                    }),
                },
            },
        },
    },
    security: [{ login: ["token"] }],
} satisfies RouteConfig;

export default function (app: Application, utils: Utils): void {
    app.post(
        endpoint.path,
        ...requireAuth(utils.manager.auth),
        async function (_, res) {
            await utils.manager.users.markPrivacyPolicyAsRead(
                res.locals.login.id,
            );

            res.status(200).json({ success: true });
        },
    );
}
